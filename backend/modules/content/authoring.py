from django.db import transaction
from django.db.models import Max
from shared.errors import require

from .domain import COPYABLE, valid_content
from .models import Block, BlockRevision, Material


def create_material(
    student_id: int, title: str, published: bool = False, outline: list[str] | None = None
) -> Material:
    return Material.objects.create(
        student_id=student_id, title=title, published=published, outline=outline or []
    )


def append_revision(
    block: Block,
    author_id: int | None,
    *,
    kind: str,
    prompt: str,
    answer_key: list[str | int],
    options: list[dict[str, object]],
    hint: str,
    skill: str,
    url: str,
) -> BlockRevision:
    require(
        valid_content(kind, prompt, options, answer_key, url), 422, "block.invalid", "Проверьте блок"
    )
    rev = BlockRevision.objects.create(
        block=block,
        number=block.current_revision.number + 1 if block.current_revision else 1,
        author_id=author_id,
        kind=kind,
        prompt=prompt,
        answer_key=answer_key,
        options=options,
        hint=hint,
        skill=skill,
        url=url,
    )
    block.current_revision = rev
    block.save(update_fields=["current_revision"])
    return rev


def bump(material: Material) -> None:
    material.version += 1
    material.save(update_fields=["version"])


@transaction.atomic
def add_block(
    material: Material,
    author_id: int | None,
    *,
    kind: str,
    prompt: str,
    answer_key: list[str | int] | None = None,
    options: list[dict[str, object]] | None = None,
    hint: str = "",
    skill: str = "",
    url: str = "",
    visible: bool = False,
    warmup: bool = False,
    minutes: int = 0,
) -> Block:
    """The caller holds the material lock and selects the issuing lesson separately."""
    last = Block.objects.filter(material=material, archived=False).aggregate(last=Max("position"))[
        "last"
    ]
    block = Block.objects.create(
        material=material, position=(last or 0) + 1, visible=visible, minutes=minutes, warmup=warmup
    )
    append_revision(
        block,
        author_id,
        kind=kind,
        prompt=prompt,
        answer_key=answer_key or [],
        options=options or [],
        hint=hint,
        skill=skill,
        url=url,
    )
    bump(material)
    return block


def set_visible(block: Block, visible: bool) -> None:
    if block.visible != visible:
        block.visible = visible
        block.version += 1
        block.save(update_fields=["visible", "version"])
        bump(block.material)


def copyable_blocks(material_id: int) -> list[Block]:
    return list(
        Block.objects.filter(
            material_id=material_id,
            archived=False,
            current_revision__kind__in=COPYABLE,
            current_revision__url="",
        )
        .select_related("current_revision")
        .order_by("position")
    )


def snapshot(block: Block) -> dict[str, object]:
    rev = block.current_revision
    if rev is None or rev.kind not in COPYABLE or rev.url:
        raise ValueError("Этот блок нельзя копировать")
    return {
        "kind": rev.kind,
        "prompt": rev.prompt,
        "skill": rev.skill,
        "hint": rev.hint,
        "options": rev.options,
        "answer_key": rev.answer_key,
        "minutes": block.minutes,
        "warmup": block.warmup,
    }


@transaction.atomic
def copy_material(
    source: Material,
    student_id: int,
    block_ids: list[int],
    author_id: int | None = None,
    include_outline: bool = False,
    title: str | None = None,
    outline: list[str] | None = None,
) -> Material:
    selected = [b for b in copyable_blocks(source.pk) if b.pk in block_ids]
    require(len(selected) == len(block_ids), 409, "copy.changed", "Изменился состав блоков")
    target = create_material(
        student_id,
        title or source.title,
        outline=(source.outline if outline is None else outline) if include_outline else None,
    )
    for block in selected:
        rev = block.current_revision
        if rev is not None:
            add_block(
                target,
                author_id,
                kind=rev.kind,
                prompt=rev.prompt,
                skill=rev.skill,
                hint=rev.hint,
                options=rev.options,
                answer_key=rev.answer_key,
                minutes=block.minutes,
                warmup=block.warmup,
            )
    return target

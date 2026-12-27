from shared.errors import Problem, check_version, require
from shared.events import changed

from modules.content.public import Block, set_visible, valid_content
from modules.media.public import Upload, attach
from modules.planning.public import active_lessons

from .commands import Homework, UpdateWork
from .domain import EDITABLE, normalize
from .dto import Branch
from .issuance import current, issue
from .models import Adaptation, AnswerDraft, Assignment


def notify(work: Assignment) -> None:
    for lesson in active_lessons(work.student_id, work.material_id):
        changed(lesson.pk)


def priority(work: Assignment, value: bool, previous: int | None) -> None:
    selected = (
        Assignment.objects.select_for_update()
        .filter(material_id=work.material_id, priority=True, retired_at=None)
        .first()
    )
    require(
        (selected.pk if selected else None) == previous,
        409,
        "priority.changed",
        "Главное задание изменилось",
    )
    if selected and selected.pk != work.pk and value:
        selected.priority = False
        selected.version += 1
        selected.save(update_fields=["priority", "version"])
    work.priority = value


def edit_homework(work: Assignment, data: UpdateWork) -> None:
    check_version(data.expected_version, work.version)
    require(work.mode == "homework", 409, "assignment.mode", "Выберите домашнюю работу")
    if "priority" in data.model_fields_set:
        if data.priority is None or "previous_priority" not in data.model_fields_set:
            raise Problem(422, "priority.previous", "Подтвердите прежний приоритет")
        priority(work, data.priority, data.previous_priority)
    if "due" in data.model_fields_set:
        work.due = data.due
    work.version += 1
    work.save(update_fields=["version", "due", "priority"])
    notify(work)


def carry(previous: Assignment, work: Assignment, adaptation: Branch | None) -> None:
    require(previous.status in EDITABLE, 409, "assignment.finished", "Начните домашнюю работу заново")
    draft = previous.drafts.filter(step=0).first()
    latest = previous.attempts.filter(step=0).order_by("-number").first()
    if draft:
        AnswerDraft.objects.create(assignment=work, author_id=draft.author_id, answer=draft.answer)
    elif latest and latest.answer["type"] != "voice":
        AnswerDraft.objects.create(assignment=work, author_id=latest.author_id, answer=latest.answer)
    work.carried_assistance = previous.hint_released or previous.carried_assistance
    work.hint_released = previous.hint_released and not adaptation


def branch_spec(work: Assignment) -> Branch | None:
    branch: Adaptation | None = getattr(work, "adaptation", None)
    if not branch:
        return None
    return Branch.model_validate(
        {
            "hint": branch.hint,
            "explanation": branch.explanation,
            "steps": branch.steps,
            "warmup": branch.warmup,
        }
    )


def add_adaptation(work: Assignment, data: Branch) -> None:
    require(
        work.block_revision.kind in {"choice", "gap"}, 422, "adaptation.kind", "Проверьте тип упражнения"
    )
    prompts = {normalize(work.block_revision.prompt)}
    for example in [*data.steps, data.warmup]:
        if example is None:
            continue
        prompt = normalize(example.prompt)
        require(
            prompt not in prompts
            and valid_content(
                example.kind,
                example.prompt,
                [o.model_dump() for o in example.options],
                example.answer_key,
                "",
            ),
            422,
            "adaptation.invalid",
            "Проверьте примеры закрепления",
        )
        prompts.add(prompt)
    Adaptation.objects.create(assignment=work, **data.model_dump())


def assign(data: Homework, block: Block, uploads: list[Upload]) -> dict[str, object]:
    check_version(data.expected_version, block.version)
    require(
        block.visible == data.previous_visible and block.current_revision_id == data.block_revision_id,
        409,
        "block.changed",
        "Блок изменился",
    )
    require(
        block.visible or data.confirm_reveal, 409, "assignment.reveal", "Подтвердите раскрытие блока"
    )
    source = current(block)
    if source:
        require(
            source.mode == "classwork"
            and source.pk == data.source_assignment_id
            and source.version == data.source_version
            and source.block_revision_id == block.current_revision_id,
            409,
            "assignment.changed",
            "Работа изменилась",
        )
    else:
        require(
            data.mode == "fresh" and data.source_assignment_id is None and data.source_version is None,
            409,
            "assignment.classwork",
            "Проверьте классное назначение",
        )
    set_visible(block, True)
    work = issue(data.lesson_id, block, "homework", due=data.due, previous=source)
    if source and data.mode == "continue":
        carry(source, work, data.adaptation)
    if data.skill is not None:
        work.skill = data.skill
    if data.priority:
        priority(work, True, data.previous_priority)
    if data.adaptation:
        add_adaptation(work, data.adaptation)
    work.save()
    attach(uploads, assignment_id=work.pk)
    notify(work)
    return {"id": work.pk, "version": work.version, "status": work.status}

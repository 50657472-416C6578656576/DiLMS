from datetime import datetime
from typing import Literal, Self

from ninja import Schema
from pydantic import Field, model_validator
from shared.schemas import Input

from modules.media.public import AssetView
from modules.practice.public import AssignmentView, Branch, Option

from ..domain import Kind


class LessonContext(Input):
    lesson_id: int
    lesson_version: int = Field(ge=0)
    expected_version: int = Field(ge=0)


class NoteIn(Input):
    material_id: int
    field: Literal["private_note", "summary", "continuation", "revision"]
    previous: str | None
    value: str = Field(max_length=32000)
    expected_profile_version: int | None = None


class NoteValue(Schema):
    value: str
    version: int | None


class NoteResult(NoteValue):
    profile_value: str | None = None
    profile_version: int | None = None


class ProfileProgress(Schema):
    continuation: NoteValue
    revision: NoteValue


class MaterialIn(LessonContext):
    title: str | None = Field(default=None, min_length=1, max_length=250)
    outline: list[str] | None = Field(default=None, max_length=100)


class BlockSnapshot(Input):
    id: int
    version: int
    revision_id: int


class Publication(LessonContext):
    published: bool
    visible_blocks: list[BlockSnapshot]


class OrderIn(LessonContext):
    block_ids: list[int]


class ContentOption(Option):
    # V1 stores all cells of a table row as one escaped JSON string.
    text: str = Field(min_length=1, max_length=12000)


class ContentIn(Input):
    kind: Kind
    prompt: str = Field(min_length=1, max_length=16000)
    skill: str = Field(default="", max_length=120)
    hint: str = Field(default="", max_length=4000)
    options: list[ContentOption] = Field(default_factory=list, max_length=100)
    answer_key: list[str | int] = Field(default_factory=list, max_length=100)
    url: str = Field(default="", max_length=2048)
    minutes: int = Field(default=0, ge=0, le=120)
    warmup: bool = False

    @model_validator(mode="after")
    def validate_option_length(self) -> Self:
        if self.kind != "table" and any(len(option.text) > 2000 for option in self.options):
            raise ValueError("Вариант ответа не должен превышать 2000 символов")
        return self


class NewBlock(LessonContext, ContentIn):
    visible: bool = False


class BlockContext(LessonContext):
    material_id: int
    previous_visible: bool


class RevisionIn(BlockContext, ContentIn):
    adaptation: Branch | None = None
    assignment_version: int | None = None


class ToggleIn(BlockContext):
    visible: bool


class ChangeResult(Schema):
    id: int
    version: int


class BlockResult(ChangeResult):
    revision_id: int
    material_version: int


class RoomLesson(Schema):
    id: int
    student_id: int
    material_id: int
    version: int
    title: str
    start: datetime
    duration: int
    status: str
    published: bool


class LiveLesson(RoomLesson):
    call_url: str


class TeacherRoomLesson(LiveLesson):
    material_version: int


class ClassroomState(Schema):
    relay: bool
    open: bool
    epoch: int
    until: datetime | None


class RoomBlock(Schema):
    id: int
    revision_id: int
    kind: Kind
    prompt: str
    url: str
    options: list[ContentOption]
    assets: list[AssetView]
    assignment: AssignmentView | None


class TeacherBlock(RoomBlock):
    adaptation: Branch | None = None
    version: int
    visible: bool
    minutes: int
    warmup: bool
    answer_key: list[str | int]
    hint: str
    skill: str


class StudentRoom(Schema):
    role: Literal["student"]
    lesson: LiveLesson
    summary: str
    blocks: list[RoomBlock]
    classroom: ClassroomState


class PreviewRoom(Schema):
    role: Literal["preview"]
    student_timezone: str
    lesson: RoomLesson
    summary: str
    blocks: list[RoomBlock]


class TeacherRoom(Schema):
    student_name: str | None = None
    role: Literal["teacher"]
    lesson: TeacherRoomLesson
    summary: str
    blocks: list[TeacherBlock]
    classroom: ClassroomState
    outline: list[str]
    private_note: str
    continuation: str
    revision: str
    profile_progress: ProfileProgress


class LibraryIn(Input):
    title: str = Field(min_length=1, max_length=250)
    category: Literal["lesson", "exercise"]
    level: str = Field(default="", max_length=50)
    folder: str = Field(default="", max_length=100)
    tags: list[str] = Field(default_factory=list, max_length=20)


class LibraryCreate(LibraryIn):
    material_id: int
    blocks: list[BlockSnapshot] = Field(min_length=1, max_length=100)


class LibraryChange(LibraryIn):
    expected_version: int


class LibraryItemView(LibraryIn):
    id: int
    version: int
    blocks: list[ContentIn]


class LibraryPage(Schema):
    items: list[LibraryItemView]
    next_cursor: str | None


class LibraryCopy(LessonContext):
    material_id: int
    item_id: int
    item_version: int
    indices: list[int] = Field(min_length=1, max_length=100)

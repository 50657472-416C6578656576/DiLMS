from datetime import datetime
from typing import Annotated, Literal, Self

from django.core.exceptions import ValidationError
from django.core.validators import URLValidator
from ninja import Schema
from pydantic import AfterValidator, Field, StringConstraints, model_validator
from shared.language import Language
from shared.schemas import Input

from ..domain import zone


def secure_url(value: str) -> str:
    if value:
        try:
            URLValidator(schemes=["https"])(value)
        except ValidationError as error:
            raise ValueError("Нужна ссылка HTTPS") from error
    return value


type Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
type Text = Annotated[str, Field(max_length=4000)]
type Zone = Annotated[str, Field(max_length=64), AfterValidator(zone)]
type Link = Annotated[str, Field(max_length=2048), AfterValidator(secure_url)]
type Version = Annotated[int, Field(ge=0)]
type Password = Annotated[str, Field(min_length=1, max_length=256)]


class LanguageChoice(Input):
    language: Language | None


class Credentials(Input):
    language: Language | None = None
    username: Name
    password: Password


class InvitationCredentials(Credentials):
    token: Annotated[str, Field(min_length=1, max_length=512)]


class Redeem(InvitationCredentials):
    timezone: Zone | None = None


class TeacherSetup(InvitationCredentials):
    name: Name
    studio_name: Name = "DiLMS"
    timezone: Zone = "UTC"


class PasswordChange(Input):
    current_password: Password
    new_password: Password


class SessionInfo(Schema):
    language: Language = "ru"
    default_language: Language = "ru"
    authenticated: bool
    setup_required: bool
    support_setup_required: bool
    name: str
    slogan: str
    mascot: bool
    csrf_token: str


class SetupCode(Schema):
    code: str


class Invite(Schema):
    token: str
    expires_at: datetime


class StudioInfo(Schema):
    default_language: Language = "ru"
    name: str
    teacher: str
    timezone: str
    messenger_url: str
    slogan: str
    duration: int
    voice_minutes: int
    mascot: bool
    version: int


class Me(Schema):
    language: Language | None = None
    username: str | None = None
    id: int
    role: Literal["teacher", "support", "student"]
    name: str
    timezone: str
    student_id: int | None
    version: int


class StudentMe(Me):
    voice_minutes: int
    role: Literal["student"] = "student"
    messenger_url: str


class TeacherMe(Me):
    role: Literal["teacher"] = "teacher"
    studio: StudioInfo


class Account(Schema):
    id: int
    username: str
    role: str
    active: bool
    last_login: datetime | None
    session_count: int


class Accounts(Schema):
    items: list[Account]
    next_cursor: str | None
    lesson_count: int
    student_count: int
    events_backend: Literal["memory", "redis"]


class Expected(Input):
    expected_version: Version


class Patch(Expected):
    @model_validator(mode="after")
    def check_fields(self) -> Self:
        fields = self.model_fields_set - {"expected_version"}
        if not fields or any(getattr(self, name) is None for name in fields):
            raise ValueError("Укажите значения изменяемых полей")
        return self


class StudioPatch(Patch):
    default_language: Language | None = None
    name: Name | None = None
    teacher: Name | None = None
    timezone: Zone | None = None
    messenger_url: Link | None = None
    slogan: Annotated[str, Field(max_length=250)] | None = None
    duration: Annotated[int, Field(ge=1, le=120)] | None = None
    voice_minutes: Annotated[int, Field(ge=1, le=10)] | None = None
    mascot: bool | None = None


class NewStudent(Input):
    name: Name
    notes: Text = ""
    timezone: Zone = "UTC"
    level: Annotated[str, Field(max_length=80)] = ""
    goal: Text = ""
    profession: Text = ""
    interests: Text = ""
    preferences: Text = ""
    call_url: Link = ""


class ProfilePatch(Patch):
    name: Name | None = None
    timezone: Zone | None = None


class NotePatch(Input):
    value: Text
    expected_version: Version | None


class StudentPatch(ProfilePatch):
    level: Annotated[str, Field(max_length=80)] | None = None
    goal: Text | None = None
    profession: Text | None = None
    interests: Text | None = None
    preferences: Text | None = None
    call_url: Link | None = None
    notes: NotePatch | None = None
    continuation: NotePatch | None = None
    revision: NotePatch | None = None


class ProfileNote(Schema):
    value: str = ""
    version: int | None = None


class StudentInfo(Schema):
    id: int
    name: str
    timezone: str
    level: str
    goal: str
    version: int


class TeacherCard(StudentInfo):
    archived: bool
    linked: bool
    profession: str
    interests: str
    preferences: str
    call_url: str
    notes: ProfileNote
    continuation: ProfileNote
    revision: ProfileNote


class Students(Schema):
    items: list[TeacherCard]
    next_cursor: str | None

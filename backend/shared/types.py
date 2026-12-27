from dataclasses import dataclass
from typing import Literal, NewType

UserId = NewType("UserId", int)
StudentId = NewType("StudentId", int)

type Role = Literal["teacher", "student", "support"]


@dataclass(frozen=True, slots=True)
class Actor:
    user_id: UserId
    role: Role
    student_id: StudentId | None = None

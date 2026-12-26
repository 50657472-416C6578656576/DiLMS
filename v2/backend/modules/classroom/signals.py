"""Strict allow list for the signalling channel. Never log frame bodies."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError


class Frame(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    peer: str = Field(pattern="^[0-9a-f]{32}$")


class Description(Frame):
    type: Literal["offer", "answer"]
    sdp: str = Field(pattern="^v=0")


class Candidate(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    candidate: str = Field(pattern="^candidate:", max_length=2048)
    sdpMid: str | None = Field(default=None, max_length=256)
    sdpMLineIndex: int | None = Field(default=None, ge=0, le=65535)
    usernameFragment: str | None = Field(default=None, max_length=256)


class Ice(Frame):
    type: Literal["ice"]
    candidate: Candidate


class Media(Frame):
    type: Literal["media"]
    mic: bool
    camera: bool
    screen: bool
    sound: bool


adapter = TypeAdapter(Description | Ice | Media)


def valid_signal(data: dict[str, object], role: str) -> bool:
    try:
        frame = adapter.validate_python(data)
    except ValidationError:
        return False
    if isinstance(frame, Description):
        return "\x00" not in frame.sdp and (frame.type == "offer") == (role == "teacher")
    if isinstance(frame, Ice):
        return frame.candidate.sdpMid is not None or frame.candidate.sdpMLineIndex is not None
    return True

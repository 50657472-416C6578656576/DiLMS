from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


@dataclass(frozen=True, slots=True)
class Slot:
    start: datetime
    duration: int

    @property
    def end(self) -> datetime:
        return self.start + timedelta(minutes=self.duration)


def disjoint(slots: list[Slot]) -> bool:
    ordered = sorted(slots, key=lambda slot: slot.start)
    return all(a.end <= b.start for a, b in zip(ordered, ordered[1:], strict=False))


def valid_zone(name: str) -> str:
    try:
        ZoneInfo(name)
    except (ValueError, ZoneInfoNotFoundError) as error:
        raise ValueError("Неизвестный часовой пояс") from error
    return name


def calendar_instant(value: datetime, zone: str) -> bool:
    """A local time must exist in the declared zone, with exactly one possible offset."""
    local = value.replace(tzinfo=ZoneInfo(zone))
    return (
        local.utcoffset() == value.utcoffset()
        and local.replace(fold=0).utcoffset() == local.replace(fold=1).utcoffset()
    )


def parse_instant(value: object) -> datetime:
    if not isinstance(value, str) or "T" not in value:
        raise ValueError("Используйте дату и время со смещением")
    result = datetime.fromisoformat(value)
    if result.tzinfo is None or not 1 < result.year < 9999:
        raise ValueError("Требуется смещение")
    return result


def utc(value: datetime) -> datetime:
    return value.astimezone(UTC)


def month_start(value: str) -> date:
    result = date.fromisoformat(f"{value}-01")
    if result.isoformat()[:7] != value:
        raise ValueError("Нужен месяц ГГГГ-ММ")
    return result

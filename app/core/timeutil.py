"""Timestamps are stored as naive UTC and displayed in India Standard Time."""

from datetime import date, datetime, time, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30), "IST")


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def to_local(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc).astimezone(IST)


def local_now() -> datetime:
    return to_local(utcnow())


def local_today() -> date:
    return local_now().date()


def local_day_start_utc(d: date) -> datetime:
    return datetime.combine(d, time.min, IST).astimezone(timezone.utc).replace(tzinfo=None)


def local_day_bounds_utc(d: date) -> tuple[datetime, datetime]:
    start = local_day_start_utc(d)
    return start, start + timedelta(days=1)


def local_date_of(dt: datetime) -> date:
    return to_local(dt).date()


def iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    return dt.replace(microsecond=0).isoformat() + "Z"


def parse_client_datetime(value: str | None) -> datetime | None:
    """Accepts ISO strings (with or without offset). Naive values are treated as IST."""
    if not value:
        return None
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=IST)
    return dt.astimezone(timezone.utc).replace(tzinfo=None)

from __future__ import annotations

from datetime import datetime

from agent.process_runner import next_schedule_time, parse_schedule


def test_parse_and_next_interval() -> None:
    p = parse_schedule("every:30m")
    assert p is not None and p["mode"] == "interval" and p["seconds"] == 1800
    now = datetime(2026, 12, 30, 10, 0, 0)
    assert next_schedule_time(p, now) == datetime(2026, 12, 30, 10, 30, 0)


def test_parse_and_next_daily() -> None:
    p = parse_schedule("daily:09:30")
    assert p is not None and p["mode"] == "daily"
    # Before 09:30 -> fires today
    assert next_schedule_time(p, datetime(2026, 12, 30, 8, 15, 0)) == datetime(2026, 12, 30, 9, 30, 0)
    # Exactly at or after 09:30 -> fires tomorrow
    assert next_schedule_time(p, datetime(2026, 12, 30, 9, 30, 0)) == datetime(2026, 12, 31, 9, 30, 0)
    assert next_schedule_time(p, datetime(2026, 12, 30, 18, 0, 0)) == datetime(2026, 12, 31, 9, 30, 0)


def test_parse_and_next_weekly() -> None:
    # 2026-12-30 is Wednesday (isoweekday = 3)
    p = parse_schedule("weekly:1,3,5@09:30")
    assert p is not None and p["mode"] == "weekly" and p["days"] == [1, 3, 5]
    # Wednesday 08:00 -> fires Wednesday 09:30
    assert next_schedule_time(p, datetime(2026, 12, 30, 8, 0, 0)) == datetime(2026, 12, 30, 9, 30, 0)
    # Wednesday 10:00 -> fires Friday 2027-01-01 09:30
    assert next_schedule_time(p, datetime(2026, 12, 30, 10, 0, 0)) == datetime(2027, 1, 1, 9, 30, 0)
    # Friday 10:00 -> wraps to Monday 2027-01-04 09:30
    assert next_schedule_time(p, datetime(2027, 1, 1, 10, 0, 0)) == datetime(2027, 1, 4, 9, 30, 0)


def test_invalid_schedule_returns_none() -> None:
    assert parse_schedule("") is None
    assert parse_schedule("daily:25:99") is None
    assert parse_schedule("weekly:9@10:00") is None
    assert parse_schedule("garbage") is None

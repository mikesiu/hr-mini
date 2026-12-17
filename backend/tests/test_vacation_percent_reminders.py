"""Vacation percent reminders for Sage. No database required."""
from datetime import date, timedelta

from services.vacation_percent_reminder import (
    date_at_years,
    select_vacation_reminders,
)
from services.vacation_percent_service import BC_ESA_DEFAULT_TIERS, CA_DEFAULT_TIERS, years_of_service


def _tiers(schedule):
    return [{"min_years": mn, "max_years": mx, "percent": pct} for mn, mx, pct in schedule]


BC = _tiers(BC_ESA_DEFAULT_TIERS)
CA = _tiers(CA_DEFAULT_TIERS)


def test_five_year_date_is_the_first_day_the_higher_rate_applies():
    start = date(2020, 1, 15)
    reached = date_at_years(start, 5)
    assert years_of_service(start, reached) >= 5
    assert years_of_service(start, reached - timedelta(days=1)) < 5


def test_a_change_that_already_happened_is_not_listed():
    start = date(2020, 1, 1)
    reached = date_at_years(start, 5)
    rows = select_vacation_reminders(
        service_start=start,
        union_member=False,
        stored_percent=4,
        tiers=BC,
        as_of=reached + timedelta(days=10),
    )
    assert rows == []


def test_upcoming_change_shows_the_ledger_percent_and_the_new_rate():
    start = date(2015, 3, 1)
    reached = date_at_years(start, 11)
    rows = select_vacation_reminders(
        service_start=start,
        union_member=True,
        stored_percent=6,
        tiers=CA,
        as_of=reached - timedelta(days=20),
    )
    assert [row["kind"] for row in rows] == ["upcoming"]
    assert rows[0]["plan_name"] == "Collective agreement"
    assert rows[0]["current_percent"] == 6
    assert rows[0]["target_percent"] == 8


def test_override_percent_is_the_vacation_percent_shown():
    start = date(2015, 3, 1)
    reached = date_at_years(start, 11)
    rows = select_vacation_reminders(
        service_start=start,
        union_member=True,
        stored_percent=7,
        tiers=CA,
        as_of=reached - timedelta(days=20),
        override=True,
    )
    assert rows[0]["current_percent"] == 7
    assert rows[0]["override"] is True


def test_confirmed_upcoming_change_is_hidden():
    start = date(2015, 3, 1)
    reached = date_at_years(start, 11)
    rows = select_vacation_reminders(
        service_start=start,
        union_member=True,
        stored_percent=6,
        tiers=CA,
        as_of=reached - timedelta(days=20),
        acked={("upcoming", reached.isoformat(), "8.000")},
    )
    assert rows == []


def test_no_reminder_when_the_next_change_is_further_away():
    rows = select_vacation_reminders(
        service_start=date(2024, 1, 1),
        union_member=False,
        stored_percent=None,
        tiers=BC,
        as_of=date(2026, 12, 17),
    )
    assert rows == []

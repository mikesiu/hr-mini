"""
Staff whose vacation pay percent should change in Sage.

Canada law (non-union) and the collective agreement (union) use the vacation
percent tiers saved on the company.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal, ROUND_CEILING
from typing import Optional, Sequence

from sqlalchemy import select

from models.base import SessionLocal, engine
from models.company import Company
from models.employee import Employee
from models.employment import Employment
from models.vacation_percent_tier import VacationPercentTier
from models.vacation_sage_ack import VacationSageAck
from services.vacation_percent_service import (
    BC_ESA_DEFAULT_TIERS,
    resolve_vacation_percent_from_tiers,
    years_of_service,
)

LOOKAHEAD_DAYS = 90
ACTIVE_STATUSES = {"active", "on leave", "probation"}


def plan_name(union_member: bool) -> str:
    return "Collective agreement" if union_member else "Canada law"


def date_at_years(start: date, years: float) -> date:
    """First day years-of-service reaches `years`, using the same 365.25 count."""
    if years <= 0:
        return start
    days = int((Decimal(str(years)) * Decimal("365.25")).to_integral_value(rounding=ROUND_CEILING))
    return start + timedelta(days=days)


def _percent(value) -> Optional[Decimal]:
    if value is None or value == "":
        return None
    return Decimal(str(value)).quantize(Decimal("0.001"))


def _same_percent(left, right) -> bool:
    a = _percent(left)
    b = _percent(right)
    if a is None or b is None:
        return a is None and b is None
    return abs(a - b) <= Decimal("0.001")


def _tier_rows(tiers: Sequence) -> list[tuple[float, Optional[float], Decimal]]:
    rows = []
    for tier in tiers:
        if isinstance(tier, dict):
            minimum = float(tier["min_years"])
            maximum = float(tier["max_years"]) if tier.get("max_years") is not None else None
            percent = _percent(tier["percent"])
        else:
            minimum = float(tier.min_years)
            maximum = float(tier.max_years) if tier.max_years is not None else None
            percent = _percent(tier.percent)
        rows.append((minimum, maximum, percent))
    rows.sort(key=lambda item: item[0])
    return rows


def _ack_key(kind: str, effective: date, percent) -> tuple:
    return (kind, effective.isoformat(), str(_percent(percent)))


def select_vacation_reminders(
    *,
    service_start: Optional[date],
    union_member: bool,
    stored_percent,
    tiers: Sequence,
    as_of: date,
    acked: set[tuple] | None = None,
    override: bool = False,
    lookahead_days: int = LOOKAHEAD_DAYS,
) -> list[dict]:
    """Upcoming plan changes that have not been confirmed in Sage."""
    acked = acked or set()
    schedule = _tier_rows(tiers)
    if not schedule:
        schedule = _tier_rows(
            [{"min_years": mn, "max_years": mx, "percent": pct} for mn, mx, pct in BC_ESA_DEFAULT_TIERS]
        )
    plan = plan_name(union_member)
    if service_start is None:
        return []

    years = years_of_service(service_start, as_of)
    required = resolve_vacation_percent_from_tiers(
        [{"min_years": mn, "max_years": mx, "percent": pct} for mn, mx, pct in schedule],
        years,
    )
    if required is None:
        return []

    stored = _percent(stored_percent)
    # Ledger report uses the override percent when that box is checked.
    current_percent = stored if override and stored is not None else required
    reminders: list[dict] = []

    next_tier = None
    for row in schedule:
        if row[0] > years and not _same_percent(row[2], required):
            next_tier = row
            break
    if next_tier is not None:
        next_date = date_at_years(service_start, next_tier[0])
        if as_of < next_date <= as_of + timedelta(days=lookahead_days):
            key = _ack_key("upcoming", next_date, next_tier[2])
            if key not in acked:
                reminders.append(
                    {
                        "kind": "upcoming",
                        "plan_name": plan,
                        "years_of_service": round(years, 2),
                        "stored_percent": float(stored) if stored is not None else None,
                        "current_percent": float(current_percent),
                        "target_percent": float(next_tier[2]),
                        "effective_date": next_date,
                        "override": override,
                        "detail": (
                            f"Vacation % is {_format_percent(current_percent)}%"
                            f"{' (ledger override)' if override else ''}. "
                            f"On {next_date.isoformat()} the {plan.lower()} plan becomes "
                            f"{_format_percent(next_tier[2])}% ({_format_years(next_tier[0])})."
                        ),
                    }
                )
    return reminders


def _format_percent(value: Decimal) -> str:
    number = format(value.normalize(), "f")
    if "." in number:
        number = number.rstrip("0").rstrip(".")
    return number


def _format_years(years: float) -> str:
    number = f"{years:g}"
    label = "year" if years == 1 else "years"
    return f"{number} {label}"


def ensure_vacation_sage_ack_schema() -> None:
    VacationSageAck.__table__.create(bind=engine, checkfirst=True)


def _current_employment(rows: Sequence[Employment], as_of: date) -> Optional[Employment]:
    current = []
    for row in rows:
        if row.start_date and row.start_date > as_of:
            continue
        if row.end_date and row.end_date < as_of:
            continue
        current.append(row)
    if not current:
        return None
    return max(current, key=lambda row: (row.start_date or date.min, row.id or 0))


def list_vacation_percent_reminders(
    company_id: Optional[str] = None,
    as_of: Optional[date] = None,
) -> list[dict]:
    as_of = as_of or date.today()
    ensure_vacation_sage_ack_schema()
    with SessionLocal() as session:
        employees = session.execute(select(Employee)).scalars().all()
        employments = session.execute(select(Employment)).scalars().all()
        companies = {row.id: row for row in session.execute(select(Company)).scalars()}
        tier_rows = session.execute(select(VacationPercentTier)).scalars().all()
        acks = session.execute(select(VacationSageAck)).scalars().all()

        by_employee: dict[str, list[Employment]] = {}
        for row in employments:
            by_employee.setdefault(row.employee_id, []).append(row)

        tiers_by_key: dict[tuple[str, bool], list] = {}
        for tier in tier_rows:
            tiers_by_key.setdefault((tier.company_id, bool(tier.union_member)), []).append(tier)

        acked_by_employee: dict[str, set[tuple]] = {}
        for row in acks:
            acked_by_employee.setdefault(row.employee_id, set()).add(
                _ack_key(row.kind, row.effective_date, row.percent)
            )

        reminders = []
        for employee in employees:
            status = (employee.status or "Active").strip().lower()
            if status not in ACTIVE_STATUSES:
                continue
            employment = _current_employment(by_employee.get(employee.id, []), as_of)
            if employment is None:
                continue
            if company_id and employment.company_id != company_id:
                continue
            company = companies.get(employment.company_id)
            union = bool(employee.union_member)
            tiers = tiers_by_key.get((employment.company_id, union), [])
            selected = select_vacation_reminders(
                service_start=employee.seniority_start_date or employee.hire_date,
                union_member=union,
                stored_percent=employee.vacation_percent,
                tiers=tiers,
                as_of=as_of,
                acked=acked_by_employee.get(employee.id, set()),
                override=bool(employee.vacation_percent_override),
            )
            for item in selected:
                reminders.append(
                    {
                        "employee_id": employee.id,
                        "employee_name": employee.full_name,
                        "company_id": employment.company_id,
                        "company_name": (company.legal_name if company else None) or employment.company_id,
                        "union_member": union,
                        **item,
                    }
                )

    kind_order = {"due": 0, "recent": 1, "upcoming": 2}
    reminders.sort(
        key=lambda item: (
            kind_order.get(item["kind"], 9),
            item["effective_date"],
            item["employee_name"].lower(),
        )
    )
    return reminders


def acknowledge_vacation_reminder(
    employee_id: str,
    kind: str,
    effective_date: date,
    percent: float,
    acknowledged_by: Optional[str] = None,
) -> None:
    if kind not in {"due", "recent", "upcoming"}:
        raise ValueError("Unknown reminder type.")
    ensure_vacation_sage_ack_schema()
    stored_percent = _percent(percent)
    with SessionLocal() as session:
        existing = session.execute(
            select(VacationSageAck)
            .where(VacationSageAck.employee_id == employee_id)
            .where(VacationSageAck.kind == kind)
            .where(VacationSageAck.effective_date == effective_date)
            .where(VacationSageAck.percent == stored_percent)
        ).scalar_one_or_none()
        if existing:
            return
        session.add(
            VacationSageAck(
                employee_id=employee_id,
                kind=kind,
                effective_date=effective_date,
                percent=stored_percent,
                acknowledged_by=acknowledged_by,
            )
        )
        session.commit()

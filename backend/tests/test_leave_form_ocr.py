"""Parser for scanned leave forms. OCR itself is not required here."""
from datetime import date
from pathlib import Path

from services.leave_form_ocr import (
    LeaveTypeRecord,
    NameRecord,
    list_scan_files,
    parse_leave_form,
)

EMPLOYEES = [
    NameRecord("E1", "Jane Smith", "Jane", "Smith"),
    NameRecord("E2", "John Smith", "John", "Smith"),
    NameRecord("E3", "Ada Lovelace", "Ada", "Lovelace"),
]
TYPES = [
    LeaveTypeRecord(1, "VAC", "Vacation"),
    LeaveTypeRecord(2, "SICK", "Sick Leave"),
    LeaveTypeRecord(3, "UNPAIDSICK", "Unpaid Sick Leave"),
    LeaveTypeRecord(4, "UNPAID", "Unpaid Leave"),
]


def test_month_span_sick_leave_and_reason():
    text = """
    Employee Name: Ada Lovelace
    Leave Type: Sick Leave
    Period: March 3-7, 2026
    Reason: Doctor appointment
    Signature: Manager
    """
    parsed = parse_leave_form(text, EMPLOYEES, TYPES)
    assert parsed.employee is not None
    assert parsed.employee.id == "E3"
    assert parsed.leave_type is not None
    assert parsed.leave_type.code == "SICK"
    assert parsed.start_date == date(2026, 3, 3)
    assert parsed.end_date == date(2026, 3, 7)
    assert parsed.reason == "Doctor appointment"


def test_unpaid_sick_wins_over_sick():
    text = "Type of Leave: Unpaid sick\nDate: March 3, 2026\nReason: Flu"
    parsed = parse_leave_form(text, EMPLOYEES, TYPES)
    assert parsed.leave_type is not None
    assert parsed.leave_type.code == "UNPAIDSICK"
    assert parsed.start_date == date(2026, 3, 3)
    assert parsed.end_date == date(2026, 3, 3)


def test_iso_range_and_ambiguous_employee():
    text = """
    Employee Name: Jane Smith
    Approved by John Smith
    From: 2026-03-03
    End Date: 2026-03-07
    Leave Type: Vacation
    Reason: Family vacation
    """
    parsed = parse_leave_form(text, EMPLOYEES, TYPES)
    assert parsed.employee is None
    assert {match.id for match, _score in parsed.employee_matches} >= {"E1", "E2"}
    assert parsed.start_date == date(2026, 3, 3)
    assert parsed.end_date == date(2026, 3, 7)
    assert parsed.leave_type is not None
    assert parsed.leave_type.code == "VAC"
    assert any("employee" in warning.lower() for warning in parsed.warnings)


def test_numeric_dates_warn_about_order():
    text = "Period: 03/03/2026 to 03/07/2026\nReason: Appointment"
    parsed = parse_leave_form(text, [], TYPES)
    assert parsed.start_date == date(2026, 3, 3)
    assert parsed.end_date == date(2026, 3, 7)
    assert any("month/day/year" in warning for warning in parsed.warnings)


def test_day_first_numeric_date_when_unambiguous():
    text = "Period: 15/03/2026 to 18/03/2026"
    parsed = parse_leave_form(text, [], TYPES)
    assert parsed.start_date == date(2026, 3, 15)
    assert parsed.end_date == date(2026, 3, 18)
    assert not any("month/day/year" in warning for warning in parsed.warnings)


def test_empty_text_asks_for_details():
    parsed = parse_leave_form("   ", EMPLOYEES, TYPES)
    assert parsed.employee is None
    assert parsed.start_date is None
    assert parsed.warnings == ["No text could be read from the form. Enter the leave details."]


def test_preview_png(tmp_path: Path):
    from PIL import Image

    from services.leave_form_ocr import preview_bytes

    path = tmp_path / "form.png"
    Image.new("RGB", (8, 8), "white").save(path)
    data, media, name = preview_bytes(str(path))
    assert media == "image/png"
    assert name == "form.png"
    assert data.startswith(b"\x89PNG")


def test_list_scan_files_keeps_images_and_pdfs(tmp_path: Path):
    (tmp_path / "form.pdf").write_bytes(b"%PDF")
    (tmp_path / "scan.JPG").write_bytes(b"jpg")
    (tmp_path / "notes.txt").write_text("nope")
    nested = tmp_path / "nested"
    nested.mkdir()
    (nested / "hidden.png").write_bytes(b"png")

    folder, files = list_scan_files(str(tmp_path))
    assert Path(folder) == tmp_path
    assert [item["name"] for item in files] == ["form.pdf", "scan.JPG"]

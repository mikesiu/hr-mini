"""Read a scanned leave form and pull out the fields a person should confirm."""
from __future__ import annotations

import os
import re
import shutil
import subprocess
from dataclasses import dataclass, field
from datetime import date
from difflib import SequenceMatcher
from pathlib import Path

SCAN_EXTENSIONS = {".pdf", ".jpg", ".jpeg", ".png", ".tif", ".tiff", ".bmp", ".webp"}
MAX_SCAN_BYTES = 25 * 1024 * 1024

_MONTHS = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}
_MONTH = (
    r"jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|"
    r"jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?"
)
_MONTH_SPAN = re.compile(
    rf"\b({_MONTH})\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?\s*(?:-|–|—|to)\s*"
    rf"(\d{{1,2}})(?:st|nd|rd|th)?(?:,)?\s+(\d{{4}})\b",
    re.I,
)
_MONTH_DAY = re.compile(
    rf"\b({_MONTH})\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?(?:,)?\s+(\d{{4}})\b",
    re.I,
)
_DAY_MONTH = re.compile(
    rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+({_MONTH})\.?,?\s+(\d{{4}})\b",
    re.I,
)
_ISO_DATE = re.compile(r"\b(\d{4})-(\d{1,2})-(\d{1,2})\b")
_NUMERIC_DATE = re.compile(r"\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b")
_DATE_CONNECTOR = re.compile(r"\b(?:to|through|thru|end\s*date|until)\b|[-–—]", re.I)
_PERIOD_LABEL = re.compile(
    r"(?:start\s*date|end\s*date|leave\s*dates|period|date\s*of\s*leave|from)\s*[:\-]?",
    re.I,
)
_NAME_LABEL = re.compile(
    r"(?:employee\s*name|applicant(?:\s*name)?|staff\s*name|name)\s*[:\-]\s*"
    r"([A-Za-z][A-Za-z'’.-]*(?:\s+[A-Za-z][A-Za-z'’.-]*){1,3})",
    re.I,
)
_TYPE_LABEL = re.compile(
    r"(?:type\s*of\s*leave|leave\s*type)\s*[:\-]?\s*([^\n\r]{1,80})",
    re.I,
)
_REASON_LABEL = re.compile(
    r"(?:reason\s*for\s*leave|reason\s*for\s*absence|remarks|purpose|comments|comment|reason)"
    r"\s*[:\-]\s*(.+)",
    re.I | re.S,
)
_REASON_STOP = re.compile(
    r"\n\s*(?:employee\s*name|employee|leave\s*type|type\s*of\s*leave|signature|"
    r"supervisor|approved\s*by|department|position|start\s*date|end\s*date|date)\b",
    re.I,
)
# Longer phrases are listed first so "unpaid sick" wins over "sick".
_TYPE_KEYWORDS = (
    ("unpaid sick", "UNPAIDSICK"),
    ("sick leave unpaid", "UNPAIDSICK"),
    ("leave without pay", "UNPAID"),
    ("unpaid leave", "UNPAID"),
    ("without pay", "UNPAID"),
    ("bereavement", "BEREAVEMENT"),
    ("funeral", "FUNERAL"),
    ("maternity", "MATERNITY"),
    ("paternity", "PATERNITY"),
    ("jury duty", "JURY"),
    ("jury", "JURY"),
    ("military", "MILITARY"),
    ("education", "EDUCATION"),
    ("personal", "PERSONAL"),
    ("annual leave", "VAC"),
    ("vacation", "VAC"),
    ("sick leave", "SICK"),
    ("illness", "SICK"),
    ("sick", "SICK"),
)
_TESSERACT_CANDIDATES = (
    r"C:\Program Files\Tesseract-OCR\tesseract.exe",
    r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe",
)
_FOLDER_PICKER = r"""
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.Opacity = 0
$owner.Show()
$owner.Activate()
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = "Select the folder that contains the scanned leave form"
$dialog.ShowNewFolderButton = $false
$start = $env:HR_MINI_LEAVE_FOLDER
if ($start -and (Test-Path -LiteralPath $start -PathType Container)) {
    if ($start -notlike '\\*') {
        $dialog.RootFolder = [System.Environment+SpecialFolder]::MyComputer
    }
    # Set twice. Windows only keeps the second assignment as the starting folder.
    $dialog.SelectedPath = $start
    $dialog.SelectedPath = $start
}
$result = $dialog.ShowDialog($owner)
$owner.Close()
if ($result -eq [System.Windows.Forms.DialogResult]::OK -and $dialog.SelectedPath) {
    [Console]::Out.WriteLine($dialog.SelectedPath)
}
"""

_FILE_PICKER = r"""
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.Opacity = 0
$owner.Show()
$owner.Activate()
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = "Select the scanned leave form"
$dialog.Filter = "Scanned forms|*.pdf;*.jpg;*.jpeg;*.png;*.tif;*.tiff;*.bmp;*.webp"
$dialog.CheckFileExists = $true
$start = $env:HR_MINI_LEAVE_FOLDER
if ($start) {
    if (Test-Path -LiteralPath $start -PathType Leaf) {
        $dialog.InitialDirectory = Split-Path -LiteralPath $start -Parent
        $dialog.FileName = Split-Path -LiteralPath $start -Leaf
    } elseif (Test-Path -LiteralPath $start -PathType Container) {
        $dialog.InitialDirectory = $start
    } else {
        $parent = Split-Path -LiteralPath $start -Parent
        if ($parent -and (Test-Path -LiteralPath $parent -PathType Container)) {
            $dialog.InitialDirectory = $parent
            $dialog.FileName = Split-Path -LiteralPath $start -Leaf
        }
    }
}
$result = $dialog.ShowDialog($owner)
$owner.Close()
if ($result -eq [System.Windows.Forms.DialogResult]::OK -and $dialog.FileName) {
    [Console]::Out.WriteLine($dialog.FileName)
}
"""


class LeaveFormOcrError(Exception):
    """The scan could not be listed or read."""


@dataclass(frozen=True)
class NameRecord:
    id: str
    full_name: str
    first_name: str = ""
    last_name: str = ""


@dataclass(frozen=True)
class LeaveTypeRecord:
    id: int
    code: str
    name: str


@dataclass
class ParsedLeaveForm:
    employee: NameRecord | None = None
    employee_matches: list[tuple[NameRecord, float]] = field(default_factory=list)
    employee_name_on_form: str | None = None
    leave_type: LeaveTypeRecord | None = None
    leave_type_on_form: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    reason: str | None = None
    warnings: list[str] = field(default_factory=list)


def list_scan_files(folder_path: str) -> tuple[str, list[dict]]:
    """Return the folder and the PDF or image files sitting directly inside it."""
    folder = Path(folder_path).expanduser()
    if not folder.is_dir():
        raise LeaveFormOcrError("That folder was not found.")
    files = []
    for path in folder.iterdir():
        if path.is_file() and path.suffix.lower() in SCAN_EXTENSIONS:
            files.append({
                "name": path.name,
                "path": str(path),
                "size": path.stat().st_size,
            })
    files.sort(key=lambda item: item["name"].lower())
    return str(folder), files


def pick_folder(initial: str | None = None) -> str | None:
    """Open the Windows folder picker. None means the person cancelled."""
    if os.name != "nt":
        raise LeaveFormOcrError("The folder picker is available on Windows. Enter the folder path instead.")
    start = ""
    if initial:
        candidate = Path(initial).expanduser()
        if candidate.is_dir():
            start = str(candidate)
    # A hidden console still lets the folder window appear. CREATE_NO_WINDOW
    # keeps that window from showing on this PC.
    startupinfo = subprocess.STARTUPINFO()
    startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    env = os.environ.copy()
    env["HR_MINI_LEAVE_FOLDER"] = start
    try:
        completed = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-Command", _FOLDER_PICKER],
            capture_output=True,
            text=True,
            timeout=180,
            startupinfo=startupinfo,
            env=env,
        )
    except subprocess.TimeoutExpired as exc:
        raise LeaveFormOcrError(
            "The folder picker took too long. Paste the folder path and click Show files."
        ) from exc
    if completed.returncode != 0:
        detail = (completed.stderr or "").strip()
        if detail:
            print(f"Folder picker failed: {detail}")
        raise LeaveFormOcrError(
            "The folder picker could not open. Paste the folder path and click Show files."
        )
    selected = completed.stdout.strip()
    return selected or None


def pick_file(initial: str | None = None) -> str | None:
    """Open the Windows file picker. None means the person cancelled."""
    if os.name != "nt":
        raise LeaveFormOcrError("The file picker is available on Windows. Enter the file path instead.")
    startupinfo = subprocess.STARTUPINFO()
    startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    env = os.environ.copy()
    env["HR_MINI_LEAVE_FOLDER"] = (initial or "").strip()
    try:
        completed = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-Command", _FILE_PICKER],
            capture_output=True,
            text=True,
            timeout=180,
            startupinfo=startupinfo,
            env=env,
        )
    except subprocess.TimeoutExpired as exc:
        raise LeaveFormOcrError(
            "The file picker took too long. Paste the new file path instead."
        ) from exc
    if completed.returncode != 0:
        detail = (completed.stderr or "").strip()
        if detail:
            print(f"File picker failed: {detail}")
        raise LeaveFormOcrError(
            "The file picker could not open. Paste the new file path instead."
        )
    selected = completed.stdout.strip()
    return selected or None


_PREVIEW_TYPES = {
    ".pdf": "application/pdf",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".gif": "image/gif",
}


def preview_bytes(file_path: str) -> tuple[bytes, str, str]:
    """Return file bytes the browser can show beside the review fields."""
    path = resolve_scan_file(file_path)
    suffix = path.suffix.lower()
    if suffix in {".tif", ".tiff"}:
        return _tiff_preview_png(path), "image/png", f"{path.stem}.png"
    media = _PREVIEW_TYPES.get(suffix)
    if media is None:
        raise LeaveFormOcrError("Choose a PDF or image of the leave form.")
    return path.read_bytes(), media, path.name


def _tiff_preview_png(path: Path) -> bytes:
    """Browsers cannot show TIFF, so stack the pages into one PNG."""
    import io

    from PIL import Image

    frames: list = []
    with Image.open(path) as image:
        index = 0
        while index < 5:
            frames.append(image.convert("RGB").copy())
            index += 1
            try:
                image.seek(index)
            except EOFError:
                break
    if not frames:
        raise LeaveFormOcrError("The scanned form has no pages to preview.")
    if len(frames) == 1:
        sheet = frames[0]
    else:
        width = max(frame.width for frame in frames)
        gap = 12
        height = sum(frame.height for frame in frames) + gap * (len(frames) - 1)
        sheet = Image.new("RGB", (width, height), "white")
        top = 0
        for frame in frames:
            sheet.paste(frame, (0, top))
            top += frame.height + gap
    buffer = io.BytesIO()
    sheet.save(buffer, format="PNG")
    return buffer.getvalue()


def resolve_scan_file(file_path: str) -> Path:
    """Confirm the path is a scan the reader can open."""
    path = Path(file_path).expanduser()
    if not path.is_file():
        raise LeaveFormOcrError("The scanned form was not found at that path.")
    if path.suffix.lower() not in SCAN_EXTENSIONS:
        raise LeaveFormOcrError("Choose a PDF or image of the leave form.")
    if path.stat().st_size > MAX_SCAN_BYTES:
        raise LeaveFormOcrError("That file is larger than 25 MB.")
    return path


def extract_text(file_path: str) -> str:
    """OCR a PDF or image. Raises LeaveFormOcrError when the reader is unavailable."""
    path = resolve_scan_file(file_path)
    _configure_tesseract()
    if path.suffix.lower() == ".pdf":
        return _pdf_to_text(path)
    return _image_file_to_text(path)


def parse_leave_form(
    text: str,
    employees: list[NameRecord],
    leave_types: list[LeaveTypeRecord],
) -> ParsedLeaveForm:
    """Turn OCR text into a draft. Unclear fields stay empty for the person to fill."""
    parsed = ParsedLeaveForm()
    if not text or not text.strip():
        parsed.warnings.append("No text could be read from the form. Enter the leave details.")
        return parsed

    employee, matches, name_on_form = _match_employees(text, employees)
    parsed.employee = employee
    parsed.employee_matches = matches
    parsed.employee_name_on_form = name_on_form
    if employee is None:
        if matches:
            parsed.warnings.append("More than one employee name was found. Choose the right person.")
        else:
            parsed.warnings.append("The employee name was not matched. Choose the employee.")

    leave_type, type_on_form = _match_leave_type(text, leave_types)
    parsed.leave_type = leave_type
    parsed.leave_type_on_form = type_on_form
    if leave_type is None:
        parsed.warnings.append("The leave type was not recognized. Choose the type.")

    start, end, date_warnings = _extract_period(text)
    parsed.start_date = start
    parsed.end_date = end
    parsed.warnings.extend(date_warnings)
    if start is None or end is None:
        parsed.warnings.append("The leave dates were not found. Enter the period.")

    parsed.reason = _extract_reason(text)
    if not parsed.reason:
        parsed.warnings.append("The reason was not found. Add it if the form includes one.")
    return parsed


def _configure_tesseract() -> None:
    import pytesseract

    found = shutil.which("tesseract")
    if found:
        pytesseract.pytesseract.tesseract_cmd = found
        return
    for candidate in _TESSERACT_CANDIDATES:
        if Path(candidate).is_file():
            pytesseract.pytesseract.tesseract_cmd = candidate
            return
    raise LeaveFormOcrError(
        "Tesseract OCR is not installed. Install it, then restart the app, and try the form again."
    )


def _image_to_text(image) -> str:
    import pytesseract

    return pytesseract.image_to_string(image) or ""


def _pdf_to_text(path: Path) -> str:
    try:
        import pypdfium2 as pdfium
    except ImportError as exc:
        raise LeaveFormOcrError("PDF reading is not available. Install pypdfium2 and try again.") from exc

    pdf = pdfium.PdfDocument(str(path))
    parts: list[str] = []
    try:
        for index in range(len(pdf)):
            page = pdf[index]
            bitmap = page.render(scale=2)
            try:
                parts.append(_image_to_text(bitmap.to_pil()))
            finally:
                bitmap.close()
                page.close()
    finally:
        pdf.close()
    return "\n".join(parts)


def _image_file_to_text(path: Path) -> str:
    try:
        from PIL import Image
    except ImportError as exc:
        raise LeaveFormOcrError("Image reading is not available. Install Pillow and try again.") from exc

    parts: list[str] = []
    with Image.open(path) as image:
        frame = 0
        while True:
            parts.append(_image_to_text(image.convert("RGB")))
            frame += 1
            try:
                image.seek(frame)
            except EOFError:
                break
    return "\n".join(parts)


def _norm(value: str | None) -> str:
    text = (value or "").lower().replace("'", "").replace("’", "")
    text = re.sub(r"[^a-z0-9\s]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def _match_employees(
    text: str,
    employees: list[NameRecord],
) -> tuple[NameRecord | None, list[tuple[NameRecord, float]], str | None]:
    label = _NAME_LABEL.search(text)
    extracted = label.group(1).strip() if label else None
    extracted_norm = _norm(extracted)
    norm_text = _norm(text)
    tokens = set(norm_text.split())
    scored: list[tuple[NameRecord, float]] = []

    for employee in employees:
        full = _norm(employee.full_name) or _norm(f"{employee.first_name} {employee.last_name}")
        first = _norm(employee.first_name)
        last = _norm(employee.last_name)
        score = 0.0
        if full and len(full.split()) >= 2 and full in norm_text:
            score = 1.0
        elif first and last and len(first) >= 2 and len(last) >= 2 and first in tokens and last in tokens:
            score = 0.94
        elif extracted_norm and full:
            flipped = _norm(f"{employee.last_name} {employee.first_name}")
            score = max(
                SequenceMatcher(None, extracted_norm, full).ratio(),
                SequenceMatcher(None, extracted_norm, flipped).ratio() if flipped else 0.0,
            )
        if score >= 0.72:
            scored.append((employee, round(score, 3)))

    scored.sort(key=lambda item: item[1], reverse=True)
    top = scored[:5]
    chosen = None
    if top:
        best_score = top[0][1]
        second = top[1][1] if len(top) > 1 else 0.0
        if best_score >= 0.92 and best_score - second >= 0.05:
            chosen = top[0][0]
    return chosen, top, extracted


def _match_leave_type(
    text: str,
    leave_types: list[LeaveTypeRecord],
) -> tuple[LeaveTypeRecord | None, str | None]:
    label = _TYPE_LABEL.search(text)
    on_form = re.sub(r"\s+", " ", label.group(1)).strip(" :-") if label else None
    if on_form:
        found = _match_type_text(on_form, leave_types)
        if found is not None:
            return found, on_form
    return _match_type_text(text, leave_types), on_form


def _match_type_text(text: str, leave_types: list[LeaveTypeRecord]) -> LeaveTypeRecord | None:
    folded = _norm(text)
    if not folded:
        return None
    by_code = {item.code.upper(): item for item in leave_types}
    phrases: list[tuple[str, LeaveTypeRecord]] = []
    for item in leave_types:
        name = _norm(item.name)
        if len(name) >= 3:
            phrases.append((name, item))
    for phrase, code in _TYPE_KEYWORDS:
        item = by_code.get(code)
        if item is not None:
            phrases.append((_norm(phrase), item))

    best: tuple[tuple[int, int], LeaveTypeRecord] | None = None
    for phrase, item in phrases:
        match = re.search(rf"\b{re.escape(phrase)}\b", folded)
        if match is None:
            continue
        rank = (match.start(), -len(phrase))
        if best is None or rank < best[0]:
            best = (rank, item)
    if best is not None:
        return best[1]

    for item in leave_types:
        code = _norm(item.code)
        if len(code) >= 3 and re.search(rf"\b{re.escape(code)}\b", folded):
            return item
    return None


def _extract_reason(text: str) -> str | None:
    match = _REASON_LABEL.search(text)
    if match is None:
        return None
    chunk = match.group(1)
    stop = _REASON_STOP.search(chunk)
    if stop is not None:
        chunk = chunk[:stop.start()]
    cleaned = re.sub(r"\s+", " ", chunk).strip(" -:\n\t")
    if not cleaned:
        return None
    return cleaned[:500]


def _extract_period(text: str) -> tuple[date | None, date | None, list[str]]:
    label = _PERIOD_LABEL.search(text)
    window_result = (None, None, [])
    if label is not None:
        window = text[label.end():label.end() + 140]
        window_result = _period_in_text(window)
    full_result = _period_in_text(text)
    window_start, window_end, window_warnings = window_result
    full_start, full_end, full_warnings = full_result
    if window_start is not None and window_end is not None and window_start != window_end:
        return window_start, window_end, window_warnings
    if full_start is not None and full_end is not None and full_start != full_end:
        return full_start, full_end, full_warnings
    if window_start is not None and window_end is not None:
        return window_start, window_end, window_warnings
    return full_start, full_end, full_warnings


def _period_in_text(text: str) -> tuple[date | None, date | None, list[str]]:
    warnings: list[str] = []
    span = _MONTH_SPAN.search(text)
    if span is not None:
        month = _month_number(span.group(1))
        start = _safe_date(int(span.group(4)), month, int(span.group(2)))
        end = _safe_date(int(span.group(4)), month, int(span.group(3)))
        if start is not None and end is not None:
            if start > end:
                start, end = end, start
            return start, end, warnings

    tokens, ambiguous = _date_tokens(text)
    if ambiguous:
        warnings.append("Numeric dates were read as month/day/year. Confirm the start and end dates.")
    if not tokens:
        return None, None, warnings
    if len(tokens) == 1:
        found = tokens[0][2]
        return found, found, warnings

    for index in range(len(tokens) - 1):
        between = text[tokens[index][1]:tokens[index + 1][0]]
        if len(between) <= 24 and _DATE_CONNECTOR.search(between):
            start, end = _ordered(tokens[index][2], tokens[index + 1][2], warnings)
            if len(tokens) > 2:
                warnings.append("Several dates were found. Confirm the period.")
            return start, end, warnings

    start, end = _ordered(tokens[0][2], tokens[1][2], warnings)
    warnings.append("Several dates were found. Confirm the period.")
    return start, end, warnings


def _date_tokens(text: str) -> tuple[list[tuple[int, int, date]], bool]:
    occupied: list[tuple[int, int]] = []
    tokens: list[tuple[int, int, date]] = []
    ambiguous = False

    def claim(match: re.Match, found: date | None) -> None:
        if found is None or _overlaps(match.start(), match.end(), occupied):
            return
        occupied.append((match.start(), match.end()))
        tokens.append((match.start(), match.end(), found))

    for match in _MONTH_DAY.finditer(text):
        claim(match, _safe_date(int(match.group(3)), _month_number(match.group(1)), int(match.group(2))))
    for match in _DAY_MONTH.finditer(text):
        claim(match, _safe_date(int(match.group(3)), _month_number(match.group(2)), int(match.group(1))))
    for match in _ISO_DATE.finditer(text):
        claim(match, _safe_date(int(match.group(1)), int(match.group(2)), int(match.group(3))))
    for match in _NUMERIC_DATE.finditer(text):
        found, was_ambiguous = _numeric_date(match.group(1), match.group(2), match.group(3))
        ambiguous = ambiguous or was_ambiguous
        claim(match, found)

    tokens.sort(key=lambda item: item[0])
    return tokens, ambiguous


def _numeric_date(first: str, second: str, year: str) -> tuple[date | None, bool]:
    left = int(first)
    right = int(second)
    full_year = int(year)
    if full_year < 100:
        full_year = 2000 + full_year if full_year < 70 else 1900 + full_year
    if left > 12 and right <= 12:
        return _safe_date(full_year, right, left), False
    if right > 12 and left <= 12:
        return _safe_date(full_year, left, right), False
    if left > 12 or right > 12:
        return None, False
    return _safe_date(full_year, left, right), True


def _ordered(start: date, end: date, warnings: list[str]) -> tuple[date, date]:
    if start > end:
        warnings.append("The dates were out of order and were swapped. Confirm the period.")
        return end, start
    return start, end


def _month_number(name: str) -> int:
    key = name.lower().rstrip(".")
    if key.startswith("sep"):
        return 9
    return _MONTHS[key[:3]]


def _safe_date(year: int, month: int, day: int) -> date | None:
    try:
        return date(year, month, day)
    except ValueError:
        return None


def _overlaps(start: int, end: int, occupied: list[tuple[int, int]]) -> bool:
    return any(start < existing_end and end > existing_start for existing_start, existing_end in occupied)

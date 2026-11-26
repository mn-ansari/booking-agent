import csv
import io
from datetime import datetime, time
from zipfile import ZipFile, BadZipFile
from fastapi import APIRouter, Depends, File, UploadFile, HTTPException
from openpyxl import load_workbook
from pydantic import ValidationError
from pypdf import PdfReader
from .auth import member, manager
from .uploads import retain
from .db import db, deny
from .models import Catalog, Service, Staff, ExceptionWindow, Shift

router = APIRouter(prefix="/api/admin/import")
columns = {
    "services": [
        "id",
        "name",
        "urdu",
        "aliases",
        "description",
        "price",
        "starting_price",
        "duration",
        "prep",
        "cleanup",
        "branches",
        "staff",
        "resource",
    ],
    "staff": ["id", "name", "branches", "calendar_id"],
    "schedules": ["staff", "branch", "day", "start", "end", "kind"],
    "exceptions": ["id", "branch", "staff", "date", "start", "end", "kind", "note"],
}


@router.post("/{kind}")
def preview(kind: str, file: UploadFile = File(...), user=Depends(member)):
    manager(user)
    data = file.file.read(5 * 1024 * 1024 + 1)
    if len(data) > 5 * 1024 * 1024:
        deny(413, "Upload a file smaller than 5 MB.")
    name = (file.filename or "").lower()
    if kind == "pdf":
        if not name.endswith(".pdf") or not data.startswith(b"%PDF-"):
            deny(422, "Choose a PDF document.")
        try:
            pdf = PdfReader(io.BytesIO(data))
            if len(pdf.pages) > 80:
                deny(422, "Choose a PDF with at most 80 pages.")
            pages = [(page.extract_text() or "")[:12000] for page in pdf.pages]
        except HTTPException:
            raise
        except Exception:
            deny(422, "This PDF could not be read.")
        retain(user, file.filename, data)
        return {"pages": [p for p in pages if p.strip()]}
    if kind not in columns:
        deny(404, "Unknown import type.")
    try:
        if name.endswith(".csv"):
            reader = csv.reader(io.StringIO(data.decode("utf-8-sig")))
        elif name.endswith(".xlsx"):
            with ZipFile(io.BytesIO(data)) as archive:
                if sum(i.file_size for i in archive.infolist()) > 25 * 1024 * 1024:
                    deny(413, "Expanded workbook exceeds 25 MB.")
            workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
            reader = iter(workbook.active.values)
        else:
            deny(422, "Choose a UTF-8 CSV or XLSX workbook.")
        headers = [str(x).strip() for x in next(reader)]
        if set(headers) != set(columns[kind]) or len(headers) != len(columns[kind]):
            deny(422, "Use the column names from the template.")
        rows = []
        for row in reader:
            if len(rows) >= 2000:
                deny(422, "Import at most 2,000 rows at a time.")
            if any(x is not None and x != "" for x in row):
                fields = {}
                for key, value in zip(headers, row):
                    if key in ("start", "end") and isinstance(value, (time, datetime)):
                        value = value.strftime("%H:%M")
                    elif key == "date" and isinstance(value, datetime):
                        value = value.date().isoformat()
                    fields[key] = str(value if value is not None else "").strip()
                rows.append(fields)
    except (UnicodeError, ValueError, BadZipFile, StopIteration, csv.Error):
        deny(422, "Unable to read the uploaded spreadsheet.")
    with db() as c:
        row = c.execute(
            "SELECT draft,revision FROM salons WHERE id=%s", (user["salon"],)
        ).fetchone()
    draft = row["draft"]
    results = []
    seen = set()
    for number, raw in enumerate(rows, 2):
        try:
            fields = raw.copy()
            if kind == "services":
                for key in ("prep", "cleanup", "starting_price"):
                    if not fields.get(key):
                        fields.pop(key, None)
            if kind == "schedules":
                ident = (
                    fields["staff"],
                    fields["branch"],
                    fields["day"],
                    fields["start"],
                    fields["kind"],
                )
            else:
                ident = fields["id"]
            if ident in seen:
                raise ValueError("Duplicate identifier or shift in this upload")
            seen.add(ident)
            if kind == "schedules":
                if fields["kind"] not in ("shifts", "breaks"):
                    raise ValueError("Use shifts or breaks")
                staff = next(
                    (s for s in draft["staff"] if s["id"] == fields["staff"]), None
                )
                if not staff or fields["branch"] not in staff["branches"]:
                    raise ValueError("Unknown staff or branch")
                shift = Shift.model_validate(
                    {k: fields[k] for k in ("branch", "day", "start", "end")}
                ).model_dump()
                target = staff[fields["kind"]]
                ix = next(
                    (
                        i
                        for i, s in enumerate(target)
                        if all(s[k] == shift[k] for k in ("branch", "day", "start"))
                    ),
                    None,
                )
                obj = shift
            else:
                target = draft[kind]
                ix = next((i for i, s in enumerate(target) if s["id"] == ident), None)
                for k in (
                    ("branches", "staff")
                    if kind == "services"
                    else ("branches",)
                    if kind == "staff"
                    else ()
                ):
                    fields[k] = [x.strip() for x in fields[k].split("|") if x.strip()]
                if kind == "staff" and ix is not None:
                    fields = {**target[ix], **fields}
                obj = (
                    {
                        "services": Service,
                        "staff": Staff,
                        "exceptions": ExceptionWindow,
                    }[kind]
                    .model_validate(fields)
                    .model_dump(mode="json")
                )
            previous = target[ix] if ix is not None else None
            if ix is None:
                target.append(obj)
            else:
                target[ix] = obj
            try:
                Catalog.model_validate(draft)
            except ValidationError:
                if ix is None:
                    target.pop()
                else:
                    target[ix] = previous
                raise
            results.append(
                {
                    "row": number,
                    "id": str(ident),
                    "action": "create" if ix is None else "update",
                }
            )
        except (ValueError, KeyError) as err:
            results.append(
                {"row": number, "id": str(raw.get("id", "")), "error": str(err)[:360]}
            )
    retain(user, file.filename, data)
    return {"rows": results, "draft": draft, "revision": row["revision"]}


@router.get("/{kind}/template")
def template(kind: str, user=Depends(member)):
    from fastapi.responses import PlainTextResponse

    manager(user)
    if kind not in columns:
        deny(404, "Unknown template.")
    return PlainTextResponse(
        ",".join(columns[kind]) + "\r\n",
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{kind}.csv"'},
    )

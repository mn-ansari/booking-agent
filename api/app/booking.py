import base64
import hmac
import json
import os
import secrets
import time
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo
import httpx
import phonenumbers
from psycopg.types.json import Jsonb
from psycopg.types.range import Range
from pydantic import EmailStr, Field, AwareDatetime
from .db import audit, deny, digest
from .models import Catalog, Key, Label, Model

UTC = timezone.utc


class BookingContact(Model):
    name: Label
    phone: str = Field(max_length=40)
    email: EmailStr | None = None
    whatsapp_opt_in: bool = False


class Selection(BookingContact):
    branch: Key
    service: Key
    staff: Key
    starts: AwareDatetime


class Confirm(Model):
    quote: str = Field(max_length=12000)
    key: UUID
    approved: bool


def catalog(c, slug, *, lock=False, preview=False):
    query = "SELECT * FROM salons WHERE slug=%s" + (" FOR UPDATE" if lock else "")
    row = c.execute(query, (slug,)).fetchone()
    if not row or not (row["draft"] if preview else row["live"]):
        deny(404, "Booking page is unpublished or unavailable.")
    return row, Catalog.model_validate(row["draft"] if preview else row["live"])


def public_data(cfg, slug):
    data = cfg.model_dump(mode="json")
    data["staff"] = [
        {"id": s.id, "name": s.name, "branches": s.branches} for s in cfg.staff
    ]
    del data["exceptions"]
    zones = {b.id: ZoneInfo(b.timezone) for b in cfg.branches}
    data["knowledge"] = [
        k.model_dump(mode="json")
        for k in cfg.knowledge
        if not k.expires
        or k.expires
        >= datetime.now(zones.get(k.branch, next(iter(zones.values()), UTC))).date()
    ]
    data["slug"] = slug
    return data


def normalized_phone(value, region):
    try:
        number = phonenumbers.parse(value, region)
        if phonenumbers.is_valid_number(number):
            return phonenumbers.format_number(
                number, phonenumbers.PhoneNumberFormat.E164
            )
    except phonenumbers.NumberParseException:
        pass
    deny(422, "Enter a valid customer phone number with its country code.")


def external_busy(slug, calendar_ids, lo, hi):
    if not calendar_ids:
        return {}
    try:
        from google.oauth2.service_account import Credentials
        from google.auth.transport.requests import Request

        allowed = json.loads(os.environ.get("GOOGLE_CALENDARS", "{}")).get(slug, [])
        if not set(calendar_ids).issubset(allowed):
            raise ValueError("Calendar not provisioned")
        creds = Credentials.from_service_account_file(
            os.environ["GOOGLE_APPLICATION_CREDENTIALS"],
            scopes=["https://www.googleapis.com/auth/calendar.readonly"],
        )
        creds.refresh(Request())
        response = httpx.post(
            "https://www.googleapis.com/calendar/v3/freeBusy",
            headers={"Authorization": "Bearer " + creds.token},
            timeout=8,
            json={
                "timeMin": lo.isoformat(),
                "timeMax": hi.isoformat(),
                "items": [{"id": i} for i in calendar_ids],
            },
        )
        response.raise_for_status()
        result = {}
        for key in calendar_ids:
            record = response.json()["calendars"][key]
            if record.get("errors"):
                raise ValueError("Calendar unavailable")
            result[key] = [
                (datetime.fromisoformat(x["start"]), datetime.fromisoformat(x["end"]))
                for x in record["busy"]
            ]
        return result
    except Exception:
        deny(503, "Staff must verify the external calendar. Please request a callback.")


def bounds(day, clock, zone):
    return datetime.fromisoformat(f"{day}T{clock}").replace(tzinfo=zone).astimezone(UTC)


def lookup(cfg, branch, service):
    b = next((b for b in cfg.branches if b.id == branch), None)
    s = next(
        (s for s in cfg.services if s.id == service and branch in s.branches), None
    )
    if not b or not s:
        deny(422, "Select a service available at this branch.")
    return b, s


def slots(c, row, cfg, branch, service, day, staff=None, ignore=None):
    b, s = lookup(cfg, branch, service)
    zone = ZoneInfo(b.timezone)
    today = datetime.now(zone)
    if not today.date() <= day <= today.date() + timedelta(days=cfg.agent.horizon_days):
        return []
    employees = [
        p
        for p in cfg.staff
        if p.id in s.staff and branch in p.branches and (not staff or p.id == staff)
    ]
    lo, hi = bounds(day, "00:00", zone), bounds(day + timedelta(days=1), "00:00", zone)
    taken = c.execute(
        """SELECT staff, resource, branch, lower(occupied) AS lo, upper(occupied) AS hi FROM appointments
        WHERE salon=%s AND status='confirmed' AND occupied && tstzrange(%s,%s,'[)') AND id IS DISTINCT FROM %s""",
        (row["id"], lo, hi, ignore),
    ).fetchall()
    external = external_busy(
        row["slug"], {p.calendar_id for p in employees if p.calendar_id}, lo, hi
    )
    exceptions = [e for e in cfg.exceptions if e.branch == branch and e.date == day]

    def periods(windows):
        return [(bounds(day, w.start, zone), bounds(day, w.end, zone)) for w in windows]

    def contains(windows, start, end):
        return any(a <= start and end <= b for a, b in windows)

    branch_open = periods(
        [w for w in b.hours if w.day == day.weekday()]
        + [e for e in exceptions if not e.staff and e.kind == "open"]
    )
    result = []
    minimum = today.astimezone(UTC) + timedelta(minutes=cfg.agent.lead_minutes)
    for p in employees:
        shifts = periods(
            [w for w in p.shifts if w.branch == branch and w.day == day.weekday()]
            + [e for e in exceptions if e.staff == p.id and e.kind == "open"]
        )
        busy = periods(
            [w for w in p.breaks if w.branch == branch and w.day == day.weekday()]
            + [e for e in exceptions if e.kind == "closed" and e.staff in ("", p.id)]
        )
        busy += [
            (r["lo"], r["hi"])
            for r in taken
            if r["staff"] == p.id
            or (s.resource and r["branch"] == branch and r["resource"] == s.resource)
        ]
        busy += external.get(p.calendar_id, [])
        start = lo
        while start < hi:
            a = start - timedelta(minutes=s.prep)
            end = start + timedelta(minutes=s.duration)
            z = end + timedelta(minutes=s.cleanup)
            if (
                start >= minimum
                and contains(branch_open, a, z)
                and contains(shifts, a, z)
                and not any(x < z and y > a for x, y in busy)
            ):
                result.append(
                    {
                        "starts": start.isoformat(),
                        "local": start.astimezone(zone).isoformat(),
                        "staff": p.id,
                        "stylist": p.name,
                    }
                )
            start += timedelta(minutes=15)
    return sorted(result, key=lambda x: (x["starts"], x["stylist"]))


def check(c, row, cfg, sel, ignore=None):
    b, s = lookup(cfg, sel.branch, sel.service)
    day = sel.starts.astimezone(ZoneInfo(b.timezone)).date()
    options = slots(c, row, cfg, b.id, s.id, day, sel.staff, ignore)
    if not any(datetime.fromisoformat(x["starts"]) == sel.starts for x in options):
        deny(
            409,
            {
                "message": "That slot is unavailable. Choose another time.",
                "alternatives": options[:3],
            },
        )
    stylist = next(x.name for x in cfg.staff if x.id == sel.staff)
    return {
        "service": s.name,
        "branch": b.name,
        "stylist": stylist,
        "price": format(s.price, "f"),
        "currency": b.currency,
        "starting_price": s.starting_price,
        "minutes": s.duration,
        "local": sel.starts.astimezone(ZoneInfo(b.timezone)).isoformat(),
        "timezone": b.timezone,
        "terms": b.terms,
        "cancellation_hours": cfg.agent.cancellation_hours,
        "prep": s.prep,
        "cleanup": s.cleanup,
        "resource": s.resource,
    }


def secret():
    key = os.getenv("APP_SECRET", "")
    if len(key) < 32:
        raise RuntimeError(
            "Set APP_SECRET to a random secret of at least 32 characters."
        )
    return key.encode()


def signed(payload):
    body = base64.urlsafe_b64encode(json.dumps(payload, default=str).encode()).decode()
    return body + "." + hmac.new(secret(), body.encode(), "sha256").hexdigest()


def unsigned(token):
    try:
        body, sig = token.split(".")
        if not hmac.compare_digest(
            sig, hmac.new(secret(), body.encode(), "sha256").hexdigest()
        ):
            raise ValueError()
        return json.loads(base64.urlsafe_b64decode(body))
    except (ValueError, UnicodeError):
        deny(403, "Invalid confirmation. Review the appointment again.")


def quote(c, row, cfg, sel, channel, old=None):
    snap = check(c, row, cfg, sel, old["id"] if old else None)
    snap["whatsapp_opt_in"] = sel.whatsapp_opt_in
    b, _ = lookup(cfg, sel.branch, sel.service)
    sel = sel.model_copy(update={"phone": normalized_phone(sel.phone, b.country)})
    payload = {
        "salon": str(row["id"]),
        "selection": sel.model_dump(mode="json"),
        "summary": snap,
        "channel": channel,
        "old": str(old["id"]) if old else None,
        "version": old["version"] if old else None,
        "exp": int(time.time()) + 600,
    }
    return {"quote": signed(payload), "summary": snap, "customer": sel.name}


def policy(old):
    if old["status"] != "confirmed" or old["starts"] <= datetime.now(UTC) + timedelta(
        hours=old["snapshot"]["cancellation_hours"]
    ):
        deny(
            409,
            "This appointment is outside its change window. Please contact reception.",
        )


def receipt(row):
    return {
        "reference": row["reference"],
        "status": row["status"],
        "summary": row["snapshot"],
        "version": row["version"],
    }


def enqueue(c, row):
    for kind, due in [
        ("update", datetime.now(UTC)),
        ("reminder", row["starts"] - timedelta(hours=24)),
    ]:
        if kind == "reminder" and (
            row["status"] != "confirmed" or due <= datetime.now(UTC)
        ):
            continue
        c.execute(
            "INSERT INTO outbox(id,salon,appointment,version,kind,due) VALUES(%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING",
            (uuid4(), row["salon"], row["id"], row["version"], kind, due),
        )


def commit(c, row, cfg, form, channel, old=None, actor="customer"):
    p = unsigned(form.quote)
    if (
        not form.approved
        or p["salon"] != str(row["id"])
        or p["channel"] != channel
        or p["old"] != (str(old["id"]) if old else None)
    ):
        deny(403, "Review and confirm this appointment.")
    fingerprint = digest(form.quote)
    prev = c.execute(
        "SELECT * FROM changes WHERE salon=%s AND key=%s", (row["id"], form.key)
    ).fetchone()
    if prev:
        if prev["fingerprint"] != fingerprint:
            deny(409, "This request key was already used.")
        return prev["result"]
    if p["exp"] < time.time():
        deny(409, "The quote expired. Review a fresh one.")
    if old:
        policy(old)
        if old["version"] != p["version"]:
            deny(409, "The appointment changed. Refresh its details.")
    sel = Selection.model_validate(p["selection"])
    snap = check(c, row, cfg, sel, old["id"] if old else None)
    snap["whatsapp_opt_in"] = sel.whatsapp_opt_in
    if p["summary"] != snap:
        deny(409, "The salon updated its terms. Please review a fresh quote.")
    end = sel.starts + timedelta(minutes=snap["minutes"])
    occupied = Range(
        sel.starts - timedelta(minutes=snap["prep"]),
        end + timedelta(minutes=snap["cleanup"]),
        "[)",
    )
    args = (
        sel.branch,
        sel.service,
        sel.staff,
        snap["resource"] or None,
        sel.starts,
        end,
        occupied,
        Jsonb(snap),
    )
    if old:
        saved = c.execute(
            """UPDATE appointments SET branch=%s,service=%s,staff=%s,resource=%s,starts=%s,ends=%s,occupied=%s,
            snapshot=%s,version=version+1 WHERE id=%s AND salon=%s RETURNING *""",
            (*args, old["id"], row["id"]),
        ).fetchone()
    else:
        saved = c.execute(
            """INSERT INTO appointments(branch,service,staff,resource,starts,ends,occupied,snapshot,
            id,salon,reference,name,phone,email,channel,request_key,request_hash,status)
            VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'confirmed') RETURNING *""",
            (
                *args,
                uuid4(),
                row["id"],
                "SL-" + secrets.token_hex(5).upper(),
                sel.name,
                sel.phone,
                sel.email or "",
                channel,
                form.key,
                fingerprint,
            ),
        ).fetchone()
    enqueue(c, saved)
    result = receipt(saved)
    c.execute(
        "INSERT INTO changes VALUES(%s,%s,%s,%s)",
        (row["id"], form.key, fingerprint, Jsonb(result)),
    )
    audit(c, row["id"], actor, "rescheduled" if old else "booked", saved["reference"])
    return result


def cancel(c, old, actor):
    if old["status"] == "cancelled":
        return receipt(old)
    policy(old)
    row = c.execute(
        "UPDATE appointments SET status='cancelled',version=version+1 WHERE id=%s AND salon=%s RETURNING *",
        (old["id"], old["salon"]),
    ).fetchone()
    enqueue(c, row)
    audit(c, row["salon"], actor, "cancelled", row["reference"])
    return receipt(row)

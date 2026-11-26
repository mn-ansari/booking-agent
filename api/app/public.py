from datetime import date
from uuid import uuid4
from fastapi import APIRouter, Request
from pydantic import Field
from .auth import rate, member, manager
from .booking import (
    catalog,
    slots,
    public_data,
    quote,
    commit,
    cancel,
    receipt,
    Selection,
    Confirm,
    normalized_phone,
)
from .db import db, deny, digest
from .models import Model


class AccessRequest(Model):
    reference: str = Field(min_length=5, max_length=40)
    contact: str = Field(min_length=5, max_length=320)


def send_access(c, row, body):
    existing = c.execute(
        """SELECT * FROM appointments WHERE salon=%s AND reference=%s
        AND (lower(email)=lower(%s) OR phone=%s) FOR UPDATE""",
        (row["id"], body.reference.upper(), body.contact, body.contact),
    ).fetchone()
    if existing:
        c.execute(
            """INSERT INTO outbox(id,salon,appointment,version,kind) VALUES(%s,%s,%s,%s,'access')
            ON CONFLICT(appointment,version,kind) DO UPDATE SET state='waiting',tries=0,due=now(),error=NULL
            WHERE outbox.due<now()-interval '15 minutes'""",
            (uuid4(), row["id"], existing["id"], existing["version"]),
        )
    return {
        "message": "If the contact matches and delivery is enabled, reception will send a private link."
    }


router = APIRouter(prefix="/api/book")


def managed(c, tenant, request, required=False):
    token = request.headers.get("X-Booking-Access", "")
    if not token and not required:
        return None
    row = c.execute(
        "SELECT * FROM appointments WHERE salon=%s AND manage_hash=%s FOR UPDATE",
        (tenant, digest(token)),
    ).fetchone()
    if not row:
        deny(403, "Open the private link sent to your booking contact.")
    return row


@router.get("/{slug}")
def page(slug: str, request: Request, preview: bool = False):
    if preview:
        u = member(request)
        manager(u)
        if u["slug"] != slug:
            deny(403, "Preview access denied.")
    with db() as c:
        row, cfg = catalog(c, slug, preview=preview)
        data = public_data(cfg, slug)
        from .admin import capabilities

        caps = capabilities(slug, cfg.agent.voice, c)
        data["agent"]["browser_voice"] = caps["voice_preview"] if preview else (cfg.agent.browser_voice and caps["voice"])
        data["agent"]["voice_provider"] = caps["voice_provider"]
        if preview:
            data["published"] = row["live"] is not None
            data["agent"]["voice_tested"] = caps["voice_tested"]
            data["agent"]["voice_approved"] = caps["voice"]
        data["agent"]["chat"] &= caps["chat"][cfg.agent.chat_provider]
        data["email_enabled"] = caps["email"]
        return data


def preview_access(request, slug, preview):
    if preview:
        user = member(request)
        manager(user)
        if user["slug"] != slug:
            deny(403, "Preview access denied.")


@router.get("/{slug}/slots")
def times(
    slug: str,
    branch: str,
    service: str,
    day: date,
    request: Request,
    staff: str = "",
    preview: bool = False,
):
    rate(request, "slots", 200)
    preview_access(request, slug, preview)
    with db() as c:
        row, cfg = catalog(c, slug, preview=preview)
        old = managed(c, row["id"], request)
        return slots(
            c, row, cfg, branch, service, day, staff, old["id"] if old else None
        )


@router.post("/{slug}/quote")
def recap(slug: str, body: Selection, request: Request, preview: bool = False):
    rate(request, "booking", 80)
    preview_access(request, slug, preview)
    with db() as c:
        row, cfg = catalog(c, slug, preview=preview)
        old = managed(c, row["id"], request)
        if old:
            body = body.model_copy(
                update={
                    "phone": old["phone"],
                    "email": old["email"] or None,
                    "name": old["name"],
                }
            )
        return quote(c, row, cfg, body, "preview" if preview else "web", old)


@router.post("/{slug}/confirm")
def confirm(slug: str, body: Confirm, request: Request):
    rate(request, "booking", 80)
    with db() as c:
        row, cfg = catalog(c, slug, lock=True)
        return commit(c, row, cfg, body, "web", managed(c, row["id"], request))


@router.get("/{slug}/manage")
def details(slug: str, request: Request):
    rate(request, "manage", 60)
    with db() as c:
        row, _ = catalog(c, slug)
        old = managed(c, row["id"], request, True)
        return {
            **receipt(old),
            **{
                k: old[k]
                for k in ("branch", "service", "staff", "name", "phone", "email")
            },
        }


@router.post("/{slug}/access")
def request_access(slug: str, body: AccessRequest, request: Request):
    rate(request, "private-link", 8)
    with db() as c:
        row, _ = catalog(c, slug)
        return send_access(c, row, body)


@router.post("/{slug}/cancel")
def remove(slug: str, request: Request):
    rate(request, "manage", 60)
    with db() as c:
        row, _ = catalog(c, slug, lock=True)
        return cancel(c, managed(c, row["id"], request, True), "customer")


class Callback(Model):
    branch: str
    contact: str = Field(min_length=5, max_length=120)
    summary: str = Field(min_length=1, max_length=1000)
    consent: bool


def handoff(c, row, cfg, body):
    b = next((b for b in cfg.branches if b.id == body.branch), None)
    if not b or not body.consent or not cfg.agent.callbacks:
        deny(422, "Callback consent and an available branch are required.")
    number = normalized_phone(body.contact, b.country)
    c.execute(
        "INSERT INTO handoffs(id,salon,branch,contact,summary) VALUES(%s,%s,%s,%s,%s)",
        (uuid4(), row["id"], b.id, number, body.summary),
    )
    return {"status": "requested"}


@router.post("/{slug}/callback")
def callback(slug: str, body: Callback, request: Request):
    rate(request, "callback", 12)
    with db() as c:
        row, cfg = catalog(c, slug)
        return handoff(c, row, cfg, body)

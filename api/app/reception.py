"""Branch-scoped, opt-in live text handoff with a renewable staff presence."""

import secrets
from datetime import datetime
from zoneinfo import ZoneInfo
from uuid import UUID, uuid4
from fastapi import APIRouter, Depends, Request
from pydantic import Field
from .auth import member, branch_access, rate
from .booking import catalog
from .db import db, deny, digest, audit
from .models import Model, Key
from psycopg.types.json import Jsonb

router = APIRouter(prefix="/api")


class Presence(Model):
    branch: Key
    available: bool


class Start(Model):
    branch: Key
    text: str = Field(min_length=1, max_length=1000)
    consent: bool


class Text(Model):
    text: str = Field(min_length=1, max_length=2000)
    key: UUID


def staffed(c, tenant, cfg, branch):
    b = next((b for b in cfg.branches if b.id == branch), None)
    if not b:
        return False
    now = datetime.now(ZoneInfo(b.timezone))
    t = now.strftime("%H:%M")
    exceptions = [
        x
        for x in cfg.exceptions
        if x.branch == branch
        and not x.staff
        and x.date == now.date()
        and x.start <= t < x.end
    ]
    open_now = any(
        w.day == now.weekday() and w.start <= t < w.end for w in b.hours
    ) or any(e.kind == "open" for e in exceptions)
    if not open_now or any(e.kind == "closed" for e in exceptions):
        return False
    return bool(
        c.execute(
            """SELECT 1 FROM presence WHERE salon=%s AND branch=%s AND expires>now() LIMIT 1""",
            (tenant, branch),
        ).fetchone()
    )


@router.post("/admin/presence")
def presence(body: Presence, user=Depends(member)):
    branch_access(user, body.branch)
    with db() as c:
        _, cfg = catalog(c, user["slug"], preview=True)
        if body.branch not in [b.id for b in cfg.branches]:
            deny(422, "Unknown branch.")
        if body.available:
            c.execute(
                """INSERT INTO presence VALUES(%s,%s,%s,now()+interval '80 seconds') ON CONFLICT(member,branch)
                     DO UPDATE SET expires=excluded.expires""",
                (user["id"], user["salon"], body.branch),
            )
        else:
            c.execute(
                "DELETE FROM presence WHERE member=%s AND branch=%s",
                (user["id"], body.branch),
            )
    return {"saved": True}


@router.get("/book/{slug}/reception/{branch}")
def available(slug: str, branch: str):
    with db() as c:
        row, cfg = catalog(c, slug)
        return {"available": staffed(c, row["id"], cfg, branch)}


@router.post("/book/{slug}/handoff")
def begin(slug: str, body: Start, request: Request):
    rate(request, "live-handoff", 10)
    with db() as c:
        row, cfg = catalog(c, slug)
        if not body.consent:
            deny(422, "Agree to share your message with reception.")
        if not staffed(c, row["id"], cfg, body.branch):
            deny(409, "Reception is unavailable. Please request a callback.")
        token = secrets.token_urlsafe(32)
        uid = uuid4()
        c.execute(
            """INSERT INTO live_threads(id,salon,branch,access_hash,items,expires) VALUES(%s,%s,%s,%s,%s,now()+interval '1 hour')""",
            (
                uid,
                row["id"],
                body.branch,
                digest(token),
                Jsonb([{"by": "customer", "text": body.text}]),
            ),
        )
        return {"access": token, "id": uid}


def read_thread(c, slug, uid, request):
    row, _ = catalog(c, slug)
    r = c.execute(
        "SELECT * FROM live_threads WHERE id=%s AND salon=%s AND access_hash=%s AND expires>now() FOR UPDATE",
        (uid, row["id"], digest(request.headers.get("X-Reception-Access", ""))),
    ).fetchone()
    if not r:
        deny(404, "Conversation is unavailable or expired.")
    return r


@router.get("/book/{slug}/handoff/{uid}")
def messages(slug: str, uid: UUID, request: Request):
    with db() as c:
        r = read_thread(c, slug, uid, request)
        return {"items": r["items"], "closed": r["closed"]}


def append(c, r, body, who):
    if r["closed"]:
        deny(409, "This handoff is closed.")
    if not any(m.get("key") == str(body.key) for m in r["items"]):
        if len(r["items"]) >= 120:
            deny(409, "Conversation limit reached. Request a callback.")
        r["items"].append({"text": body.text, "key": str(body.key), "by": who})
        c.execute(
            "UPDATE live_threads SET items=%s,expires=now()+interval '1 hour' WHERE id=%s",
            (Jsonb(r["items"]), r["id"]),
        )
    return {"items": r["items"], "closed": False}


@router.post("/book/{slug}/handoff/{uid}")
def reply(slug: str, uid: UUID, body: Text, request: Request):
    rate(request, "reception-message", 80)
    with db() as c:
        return append(c, read_thread(c, slug, uid, request), body, "customer")


@router.get("/admin/handoffs")
def queue(user=Depends(member)):
    with db() as c:
        return c.execute(
            """SELECT id,branch,items,closed FROM live_threads WHERE salon=%s AND expires>now()
            AND (%s OR branch=ANY(%s)) ORDER BY expires DESC LIMIT 100""",
            (user["salon"], user["role"] in ("owner", "manager"), user["branches"]),
        ).fetchall()


def staff_thread(c, user, uid):
    r = c.execute(
        "SELECT * FROM live_threads WHERE id=%s AND salon=%s AND expires>now() FOR UPDATE",
        (uid, user["salon"]),
    ).fetchone()
    if not r:
        deny(404, "Handoff not found.")
    branch_access(user, r["branch"])
    return r


@router.post("/admin/handoffs/{uid}")
def staff_reply(uid: UUID, body: Text, user=Depends(member)):
    with db() as c:
        return append(c, staff_thread(c, user, uid), body, "reception")


@router.post("/admin/handoffs/{uid}/close")
def close(uid: UUID, user=Depends(member)):
    with db() as c:
        staff_thread(c, user, uid)
        c.execute("UPDATE live_threads SET closed=true WHERE id=%s", (uid,))
        audit(c, user["salon"], user["id"], "closed handoff", uid)
    return {"closed": True}

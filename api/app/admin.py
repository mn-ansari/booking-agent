import os
from uuid import UUID, uuid4
from fastapi import APIRouter, Depends
from psycopg.types.json import Jsonb
from pydantic import EmailStr, Field
from typing import Literal
from .auth import member, manager, branch_access, hash_password
from .booking import (
    catalog,
    quote,
    commit,
    cancel,
    slots,
    Selection,
    Confirm,
    public_data,
)
from .db import db, deny, audit
from .models import Catalog, Model
from .models import ExceptionWindow
from datetime import date

router = APIRouter(prefix="/api/admin")


@router.post("/block")
def block_time(body: ExceptionWindow, user=Depends(member)):
    branch_access(user, body.branch)
    if body.kind != "closed":
        deny(403, "Use an availability block.")
    with db() as c:
        row, _ = catalog(c, user["slug"], lock=True)
        for cfg in (row["draft"], row["live"]):
            if any(e["id"] == body.id for e in cfg["exceptions"]):
                deny(409, "This block already exists.")
            cfg["exceptions"].append(body.model_dump(mode="json"))
            try:
                Catalog.model_validate(cfg)
            except ValueError:
                deny(422, "Check branch and stylist for this block.")
        c.execute(
            "UPDATE salons SET draft=%s,live=%s,revision=revision+1 WHERE id=%s",
            (Jsonb(row["draft"]), Jsonb(row["live"]), row["id"]),
        )
        audit(c, row["id"], user["id"], "blocked time", body.id)
        affected = c.execute(
            """SELECT reference FROM appointments WHERE salon=%s AND branch=%s AND status='confirmed'
            AND (starts AT TIME ZONE (snapshot->>'timezone'))::date=%s AND (%s='' OR staff=%s)""",
            (row["id"], body.branch, body.date, body.staff, body.staff),
        ).fetchall()
        for a in affected:
            audit(
                c, row["id"], user["id"], "review after schedule change", a["reference"]
            )
    return {"saved": True}


@router.get("/transcripts")
def transcripts(user=Depends(member)):
    manager(user)
    with db() as c:
        return c.execute(
            """SELECT id,route,expires,context->'messages' AS messages FROM chats
            WHERE salon=%s AND retain AND expires>now() ORDER BY expires DESC LIMIT 100""",
            (user["salon"],),
        ).fetchall()


@router.delete("/transcripts/{uid}")
def delete_transcript(uid: UUID, user=Depends(member)):
    manager(user)
    with db() as c:
        c.execute(
            "DELETE FROM chats WHERE id=%s AND salon=%s AND retain",
            (uid, user["salon"]),
        )
        audit(c, user["salon"], user["id"], "deleted transcript", uid)
    return {"deleted": True}


class Update(Model):
    revision: int
    draft: Catalog


def capabilities(slug, voice=None, connection=None):
    from contextlib import nullcontext
    from .providers import browser_voice_provider, configured, provision, gemini_voice_route

    provider = browser_voice_provider()
    pilot = None
    if provider == "gemini":
        with (nullcontext(connection) if connection is not None else db()) as c:
            tenant = c.execute("SELECT id,draft->'agent'->>'voice' AS voice FROM salons WHERE slug=%s",(slug,)).fetchone()
            if tenant:
                pilot = c.execute("SELECT approved_at FROM voice_pilots WHERE salon=%s AND route=%s",
                    (tenant["id"],gemini_voice_route(voice or tenant["voice"] or "marin"))).fetchone()

    return {
        "chat": {k: configured(k) for k in ("openai", "gemini", "groq")},
        "voice_provider": provider,
        "voice_preview": provider == "gemini" and configured("gemini"),
        "voice_tested": bool(pilot),
        "voice": (provider == "openai" and configured("openai") and slug in os.getenv("VOICE_VERIFIED_SALONS", "").split(","))
        or (provider == "gemini" and configured("gemini") and bool(pilot and pilot["approved_at"])),
        "whatsapp": bool(
            provision(slug).get("whatsapp_id")
            and os.getenv("META_APP_SECRET")
            and os.getenv("META_TOKEN")
        ),
        "phone": bool(
            provision(slug).get("sip_to")
            and os.getenv("OPENAI_WEBHOOK_SECRET")
            and configured("openai")
        ),
        "email": bool(os.getenv("SMTP_HOST")),
    }


@router.get("")
def home(user=Depends(member)):
    privileged = user["role"] in ("owner", "manager")
    with db() as c:
        salon = c.execute(
            "SELECT * FROM salons WHERE id=%s", (user["salon"],)
        ).fetchone()
        params = (user["salon"], privileged, user["branches"])
        bookings = c.execute(
            """SELECT id,reference,name,branch,staff,service,starts,status,channel,snapshot,phone,email,version
             FROM appointments WHERE salon=%s AND (%s OR branch=ANY(%s)) ORDER BY starts DESC LIMIT 2000""",
            params,
        ).fetchall()
        inbox = c.execute(
            """SELECT id,branch,summary,contact,status,created_at FROM handoffs WHERE salon=%s AND (%s OR branch=ANY(%s))
             ORDER BY created_at DESC LIMIT 500""",
            params,
        ).fetchall()
        errors = c.execute(
            """SELECT a.reference, o.kind, o.state,o.error,a.branch FROM outbox o JOIN appointments a ON a.id=o.appointment
              WHERE o.salon=%s AND (%s OR a.branch=ANY(%s)) AND o.state IN ('failed','unavailable') ORDER BY o.due DESC LIMIT 100""",
            params,
        ).fetchall()
        logs = (
            c.execute(
                "SELECT actor,action,item,created_at FROM audit WHERE salon=%s ORDER BY id DESC LIMIT 100",
                (user["salon"],),
            ).fetchall()
            if privileged
            else []
        )
        team = (
            c.execute(
                "SELECT id,email,role,branches FROM members WHERE salon=%s ORDER BY email",
                (user["salon"],),
            ).fetchall()
            if privileged
            else []
        )
    view = (
        salon["draft"]
        if privileged
        else public_data(
            Catalog.model_validate(salon["live"] or salon["draft"]), user["slug"]
        )
    )
    if not privileged:
        view["branches"] = [b for b in view["branches"] if b["id"] in user["branches"]]
        for k in ("staff", "services"):
            view[k] = [v for v in view[k] if set(v["branches"]) & set(user["branches"])]
        view["knowledge"] = [
            v
            for v in view["knowledge"]
            if not v["branch"] or v["branch"] in user["branches"]
        ]
    live = (
        public_data(Catalog.model_validate(salon["live"]), user["slug"])
        if salon["live"]
        else None
    )
    if live and not privileged:
        live["branches"] = [b for b in live["branches"] if b["id"] in user["branches"]]
        for k in ("staff", "services"):
            live[k] = [v for v in live[k] if set(v["branches"]) & set(user["branches"])]
    return {
        "user": user,
        "draft": view,
        "live": live,
        "revision": salon["revision"],
        "published_at": salon["published_at"],
        "bookings": bookings,
        "inbox": inbox,
        "failures": errors,
        "audit": logs,
        "team": team,
        "capabilities": capabilities(user["slug"]),
    }


@router.put("/catalog")
def save(form: Update, user=Depends(member)):
    manager(user)
    with db() as c:
        row = c.execute(
            "SELECT * FROM salons WHERE id=%s FOR UPDATE", (user["salon"],)
        ).fetchone()
        if form.revision != row["revision"]:
            deny(409, "Another editor saved changes. Reload before editing.")
        draft = form.draft.model_dump(mode="json")
        live = row["live"]
        changed = [k for k in draft if row["draft"].get(k) != draft[k]]
        schedule_changed = False
        if live:
            for group, attrs in (
                ("branches", ["hours"]),
                ("staff", ["shifts", "breaks", "calendar_id"]),
            ):
                for current in live[group]:
                    new = next(
                        (x for x in draft[group] if x["id"] == current["id"]), None
                    )
                    if not new:
                        continue
                    for k in attrs:
                        if current[k] != new[k]:
                            current[k] = new[k]
                            schedule_changed = True
            branch_ids = {b["id"] for b in live["branches"]}
            staff_ids = {s["id"] for s in live["staff"]}
            exceptions = [
                e
                for e in draft["exceptions"]
                if e["branch"] in branch_ids
                and (not e["staff"] or e["staff"] in staff_ids)
            ]
            if live["exceptions"] != exceptions:
                live["exceptions"] = exceptions
                schedule_changed = True
            # Pausing channels takes effect immediately.
            for key in ("chat", "browser_voice", "phone", "whatsapp", "callbacks"):
                if not draft["agent"][key]:
                    live["agent"][key] = False
        if schedule_changed:
            affected = c.execute(
                "SELECT reference FROM appointments WHERE salon=%s AND status='confirmed' AND starts>now()",
                (user["salon"],),
            ).fetchall()
            for item in affected:
                audit(
                    c,
                    user["salon"],
                    user["id"],
                    "review after schedule change",
                    item["reference"],
                )
        c.execute(
            "UPDATE salons SET draft=%s,live=%s,revision=revision+1 WHERE id=%s",
            (Jsonb(draft), Jsonb(live) if live else None, user["salon"]),
        )
        audit(c, user["salon"], user["id"], "updated settings", ", ".join(changed))
    return {"saved": True}


@router.post("/publish/{revision}")
def publish(revision: int, user=Depends(member)):
    manager(user)
    with db() as c:
        row, cfg = catalog(c, user["slug"], lock=True, preview=True)
        if row["revision"] != revision:
            deny(409, "Reload before publishing the latest draft.")
        if (
            not cfg.services
            or not any(b.hours for b in cfg.branches)
            or not any(s.shifts for s in cfg.staff)
        ):
            deny(
                422,
                "Add branch hours, a working stylist, and a service before publishing.",
            )
        caps = capabilities(row["slug"], cfg.agent.voice, c)
        for enabled, key in [
            (cfg.agent.browser_voice, "voice"),
            (cfg.agent.phone, "phone"),
            (cfg.agent.whatsapp, "whatsapp"),
        ]:
            if enabled and not caps[key]:
                deny(422, f"The {key} route requires verified provider setup.")
        c.execute(
            "UPDATE salons SET live=draft,published_at=now(),revision=revision+1 WHERE id=%s",
            (user["salon"],),
        )
        audit(c, user["salon"], user["id"], "published booking page", row["slug"])
    return {"published": True}


@router.post("/inbox/{item}/resolve")
def resolve(item: UUID, user=Depends(member)):
    with db() as c:
        record = c.execute(
            "SELECT branch FROM handoffs WHERE id=%s AND salon=%s",
            (item, user["salon"]),
        ).fetchone()
        if not record:
            deny(404, "Request not found.")
        branch_access(user, record["branch"])
        c.execute("UPDATE handoffs SET status='resolved' WHERE id=%s", (item,))
        audit(c, user["salon"], user["id"], "resolved callback", item)
    return {"ok": True}


class TeamMember(Model):
    email: EmailStr
    password: str = Field(default="", max_length=200)
    role: Literal["manager", "reception", "staff"]
    branches: list[str]


@router.post("/team")
def add_member(body: TeamMember, user=Depends(member)):
    if user["role"] != "owner":
        deny(403, "Owner access required.")
    with db() as c:
        _, cfg = catalog(c, user["slug"], preview=True)
        if set(body.branches) - {b.id for b in cfg.branches}:
            deny(422, "Unknown branch.")
        if body.role != "manager" and not body.branches:
            deny(422, "Assign at least one branch.")
        hashed = None
        if os.getenv("AUTH_MODE", "local") == "local":
            if len(body.password) < 10:
                deny(422, "Use a password of at least 10 characters.")
            hashed = hash_password(body.password)
        c.execute(
            "INSERT INTO members VALUES(%s,%s,%s,%s,%s,%s)",
            (
                uuid4(),
                user["salon"],
                body.email.lower(),
                hashed,
                body.role,
                body.branches,
            ),
        )
        audit(c, user["salon"], user["id"], "added team member", body.role)
    return {"ok": True}


@router.delete("/team/{uid}")
def remove_member(uid: UUID, user=Depends(member)):
    if user["role"] != "owner":
        deny(403, "Owner access required.")
    with db() as c:
        c.execute(
            "DELETE FROM members WHERE salon=%s AND id=%s AND role!='owner'",
            (user["salon"], uid),
        )
        audit(c, user["salon"], user["id"], "removed team member", uid)
    return {"ok": True}


def old_record(c, user, uid):
    if not uid:
        return None
    rec = c.execute(
        "SELECT * FROM appointments WHERE id=%s AND salon=%s FOR UPDATE",
        (uid, user["salon"]),
    ).fetchone()
    if not rec:
        deny(404, "Appointment not found.")
    branch_access(user, rec["branch"])
    return rec


@router.get("/slots")
def desk_slots(
    branch: str,
    service: str,
    day: date,
    staff: str = "",
    appointment: UUID | None = None,
    user=Depends(member),
):
    branch_access(user, branch)
    with db() as c:
        row, cfg = catalog(c, user["slug"])
        old = old_record(c, user, appointment)
        return slots(
            c, row, cfg, branch, service, day, staff, old["id"] if old else None
        )


@router.post("/quote")
def desk_quote(body: Selection, appointment: UUID | None = None, user=Depends(member)):
    branch_access(user, body.branch)
    with db() as c:
        row, cfg = catalog(c, user["slug"])
        return quote(c, row, cfg, body, "reception", old_record(c, user, appointment))


@router.post("/confirm")
def desk_confirm(body: Confirm, appointment: UUID | None = None, user=Depends(member)):
    from .booking import unsigned

    with db() as c:
        row, cfg = catalog(c, user["slug"], lock=True)
        branch_access(user, unsigned(body.quote)["selection"]["branch"])
        return commit(
            c, row, cfg, body, "reception", old_record(c, user, appointment), user["id"]
        )


@router.post("/appointments/{uid}/cancel")
def desk_cancel(uid: UUID, user=Depends(member)):
    with db() as c:
        catalog(c, user["slug"], lock=True)
        return cancel(c, old_record(c, user, uid), user["id"])

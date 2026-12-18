import hmac
import json
import os
import threading
from datetime import datetime
import httpx
from fastapi import APIRouter, Request, HTTPException
from fastapi.responses import PlainTextResponse
from openai import OpenAI
from pydantic import Field
from websockets.sync.client import connect
from .agent import instructions, tool, TOOLS, approve, YES
from .auth import rate
from .booking import catalog
from .db import db, deny, audit
from .models import Model
from .providers import OpenAIVoice, provision

router = APIRouter(prefix="/api")


def routes():
    return json.loads(os.getenv("CHANNEL_ROUTES", "{}"))


@router.get("/hooks/whatsapp")
def challenge(request: Request):
    q = request.query_params
    expected = os.getenv("META_VERIFY_TOKEN", "")
    if (
        not expected
        or q.get("hub.mode") != "subscribe"
        or not hmac.compare_digest(q.get("hub.verify_token", ""), expected)
    ):
        deny(403, "Invalid verification.")
    return PlainTextResponse(q.get("hub.challenge", ""))


@router.post("/hooks/whatsapp")
async def whatsapp(request: Request):
    data = await request.body()
    secret = os.getenv("META_APP_SECRET", "")
    if not secret or not hmac.compare_digest(
        "sha256=" + hmac.new(secret.encode(), data, "sha256").hexdigest(),
        request.headers.get("X-Hub-Signature-256", ""),
    ):
        deny(403, "Invalid signature.")
    with db() as c:
        for entry in json.loads(data).get("entry", []):
            for change in entry.get("changes", []):
                v = change.get("value", {})
                dest = v.get("metadata", {}).get("phone_number_id")
                slug = next(
                    (
                        s
                        for s, r in routes().items()
                        if dest and r.get("whatsapp_id") == dest
                    ),
                    None,
                )
                if not slug:
                    continue
                business = c.execute(
                    "SELECT id,live FROM salons WHERE slug=%s", (slug,)
                ).fetchone()
                if not business or not (business["live"] or {}).get("agent", {}).get(
                    "whatsapp"
                ):
                    continue
                for m in v.get("messages", []):
                    if m.get("type") != "text":
                        continue
                    c.execute(
                        """INSERT INTO channel_messages(id,salon,sender,body,source_time) VALUES(%s,%s,%s,%s,%s)
                        ON CONFLICT(id) DO NOTHING""",
                        (
                            m["id"],
                            business["id"],
                            m["from"],
                            m["text"]["body"][:2000],
                            int(m["timestamp"]),
                        ),
                    )
    return {"ok": True}


class Offer(Model):
    sdp: str = Field(min_length=8, max_length=96000)


def voice_session(cfg, slug, route):
    tools = list(TOOLS)
    if route == "phone" and provision(slug).get("transfer"):
        tools.append(
            {
                "type": "function",
                "name": "transfer_to_reception",
                "description": "Request a live transfer when the customer asks for reception.",
                "parameters": {"type": "object", "properties": {}},
            }
        )
    return {
        "type": "realtime",
        "model": os.getenv("OPENAI_VOICE_MODEL", "gpt-realtime"),
        "instructions": instructions(cfg, slug, route),
        "audio": {
            "input": {
                "transcription": {"model": "gpt-4o-mini-transcribe"},
                "turn_detection": {"type": "server_vad", "interrupt_response": True},
            },
            "output": {"voice": cfg.agent.voice},
        },
        "tools": tools,
    }


def sideband(call_id, slug, route, ready=None):
    import urllib.parse

    headers = {"Authorization": "Bearer " + os.environ["OPENAI_API_KEY"]}
    pending = None
    offers = []
    heard_recap = False
    interrupted = False
    try:
        with connect(
            "wss://api.openai.com/v1/realtime?"
            + urllib.parse.urlencode({"call_id": call_id}),
            additional_headers=headers,
            open_timeout=10,
        ) as ws:
            send = lambda msg: ws.send(json.dumps(msg, default=str))
            send(
                {
                    "type": "response.create",
                    "response": {
                        "instructions": "Introduce yourself as the business's AI receptionist and use its greeting preference or ask how you may help."
                    },
                }
            )
            if ready:
                ready.set()
            for raw in ws:
                event = json.loads(raw)
                kind = event["type"]
                if kind == "response.function_call_arguments.done":
                    try:
                        with db() as c:
                            row, cfg = catalog(c, slug)
                            if not getattr(
                                cfg.agent,
                                "phone" if route == "phone" else "browser_voice",
                            ):
                                break
                            if (
                                event["name"] == "transfer_to_reception"
                                and route == "phone"
                            ):
                                from zoneinfo import ZoneInfo

                                route_cfg = provision(slug)
                                branch = next(
                                    (
                                        b
                                        for b in cfg.branches
                                        if b.id == route_cfg.get("transfer_branch")
                                    ),
                                    None,
                                )
                                now = (
                                    datetime.now(ZoneInfo(branch.timezone))
                                    if branch
                                    else None
                                )
                                if not now or not any(
                                    h.day == now.weekday()
                                    and h.start <= now.strftime("%H:%M") < h.end
                                    for h in branch.hours
                                ):
                                    deny(409, "Reception is closed. Offer a callback.")
                                if any(
                                    e.branch == branch.id
                                    and not e.staff
                                    and e.kind == "closed"
                                    and e.date == now.date()
                                    and e.start <= now.strftime("%H:%M") < e.end
                                    for e in cfg.exceptions
                                ):
                                    deny(409, "Reception is closed. Offer a callback.")
                                r = httpx.post(
                                    f"https://api.openai.com/v1/realtime/calls/{call_id}/refer",
                                    headers=headers,
                                    json={"target_uri": route_cfg["transfer"]},
                                    timeout=10,
                                )
                                r.raise_for_status()
                                value = {"status": "transfer initiated"}
                            else:
                                value, p = tool(
                                    c,
                                    row,
                                    cfg,
                                    event["name"],
                                    json.loads(event["arguments"]),
                                    route,
                                    offers,
                                )
                                if p:
                                    pending = p
                                    heard_recap = False
                                    interrupted = False
                    except Exception as err:
                        value = {
                            "error": str(err)[:500]
                            if isinstance(err, HTTPException)
                            else "Operation unavailable. Offer staff help."
                        }
                    send(
                        {
                            "type": "conversation.item.create",
                            "item": {
                                "type": "function_call_output",
                                "call_id": event["call_id"],
                                "output": json.dumps(value, default=str),
                            },
                        }
                    )
                    send({"type": "response.create"})
                elif kind == "output_audio_buffer.cleared":
                    pending = None
                    interrupted = True
                elif kind == "output_audio_buffer.stopped" and pending:
                    heard_recap = True
                elif (
                    kind == "conversation.item.input_audio_transcription.completed"
                    and pending
                    and heard_recap
                ):
                    heard = event.get("transcript", "").casefold().strip().strip(".!۔")
                    if heard in YES and not interrupted:
                        try:
                            with db() as c:
                                row, cfg = catalog(c, slug, lock=True)
                                result = approve(c, row, cfg, pending, route)
                        except HTTPException as err:
                            result = {"error": err.detail}
                        send(
                            {
                                "type": "conversation.item.create",
                                "item": {
                                    "type": "message",
                                    "role": "system",
                                    "content": [
                                        {
                                            "type": "input_text",
                                            "text": "Server appointment or callback outcome: "
                                            + json.dumps(result, default=str),
                                        }
                                    ],
                                },
                            }
                        )
                        send({"type": "response.create"})
                    pending = None
                    heard_recap = False
    except Exception:
        with db() as c:
            row = c.execute("SELECT id FROM salons WHERE slug=%s", (slug,)).fetchone()
            if row:
                audit(
                    c, row["id"], route, "voice disconnected", "Offer chat or reception"
                )
    finally:
        try:
            httpx.post(
                f"https://api.openai.com/v1/realtime/calls/{call_id}/hangup",
                headers=headers,
                timeout=4,
            )
        except httpx.HTTPError:
            pass


@router.post("/book/{slug}/voice")
def browser_voice(slug: str, body: Offer, request: Request):
    from .admin import capabilities

    rate(request, "voice", 8)
    with db() as c:
        row, cfg = catalog(c, slug)
    caps = capabilities(slug, cfg.agent.voice)
    if caps["voice_provider"] != "openai" or not cfg.agent.browser_voice or not caps["voice"]:
        deny(503, "Voice is unavailable. Please use chat.")
    try:
        answer, call = OpenAIVoice().connect(
            body.sdp, voice_session(cfg, slug, "voice")
        )
    except httpx.HTTPError:
        deny(503, "Voice could not connect. Please use chat.")
    ready = threading.Event()
    threading.Thread(
        target=sideband, args=(call, slug, "voice", ready), daemon=True
    ).start()
    if not ready.wait(12):
        deny(503, "Voice could not connect. Please use chat.")
    return {"sdp": answer}


@router.post("/hooks/sip")
async def sip(request: Request):
    from email.utils import parseaddr

    if not os.getenv("OPENAI_WEBHOOK_SECRET"):
        deny(503, "Phone routing is unavailable.")
    raw = await request.body()
    try:
        e = OpenAI().webhooks.unwrap(
            raw.decode(),
            dict(request.headers),
            secret=os.environ["OPENAI_WEBHOOK_SECRET"],
        )
    except Exception:
        deny(403, "Invalid signature.")
    if e.type != "realtime.call.incoming":
        return {"ok": True}
    to = next((h.value for h in e.data.sip_headers if h.name.lower() == "to"), "")
    target = parseaddr(to)[1] or to
    target = target.strip("<>").split(";")[0]
    slug = next((s for s, r in routes().items() if r.get("sip_to") == target), None)
    if not slug:
        deny(404, "No verified route.")
    with db() as c:
        row, cfg = catalog(c, slug)
        if not cfg.agent.phone:
            deny(403, "Phone is paused.")
        seen = c.execute(
            "INSERT INTO events VALUES('sip',%s,now()) ON CONFLICT DO NOTHING RETURNING event_id",
            (e.data.call_id,),
        ).fetchone()
        if not seen:
            return {"ok": True}
        cfg_data = voice_session(cfg, slug, "phone")
        r = httpx.post(
            f"https://api.openai.com/v1/realtime/calls/{e.data.call_id}/accept",
            headers={"Authorization": "Bearer " + os.environ["OPENAI_API_KEY"]},
            json=cfg_data,
            timeout=12,
        )
        if not r.is_success:
            deny(503, "Carrier connection failed.")
    threading.Thread(
        target=sideband, args=(e.data.call_id, slug, "phone"), daemon=True
    ).start()
    return {"ok": True}

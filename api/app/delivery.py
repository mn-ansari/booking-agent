import hmac
import json
import os
import smtplib
import ssl
import time
from datetime import datetime, timezone
from email.message import EmailMessage
from uuid import uuid5, NAMESPACE_URL
import httpx
from redis import Redis
from rq import Queue
from rq.exceptions import DuplicateJobError
from .booking import catalog, secret
from .db import db, digest, start
from .providers import provision


def whatsapp(slug, body):
    ident = provision(slug)["whatsapp_id"]
    version = os.environ["META_GRAPH_VERSION"]
    r = httpx.post(
        f"https://graph.facebook.com/{version}/{ident}/messages",
        headers={"Authorization": "Bearer " + os.environ["META_TOKEN"]},
        json={"messaging_product": "whatsapp", **body},
        timeout=12,
    )
    r.raise_for_status()


def notify(uid):
    with db() as c:
        o = c.execute("SELECT * FROM outbox WHERE id=%s FOR UPDATE", (uid,)).fetchone()
        if not o or o["state"] != "waiting" or o["due"] > datetime.now(timezone.utc):
            return
        a = c.execute(
            "SELECT * FROM appointments WHERE id=%s AND salon=%s",
            (o["appointment"], o["salon"]),
        ).fetchone()
        salon = c.execute(
            "SELECT slug,live FROM salons WHERE id=%s", (o["salon"],)
        ).fetchone()
        if o["version"] != a["version"] or (
            o["kind"] == "reminder" and a["starts"] <= datetime.now(timezone.utc)
        ):
            c.execute("UPDATE outbox SET state='superseded' WHERE id=%s", (uid,))
            return
        token = hmac.new(
            secret(), ("manage:" + str(a["id"])).encode(), "sha256"
        ).hexdigest()
        url = (
            os.environ["PUBLIC_ORIGIN"].rstrip("/")
            + "/book/"
            + salon["slug"]
            + "#manage="
            + token
        )
        c.execute(
            "UPDATE appointments SET manage_hash=%s WHERE id=%s",
            (digest(token), a["id"]),
        )
        snap = a["snapshot"]
        template_kind = "update" if o["kind"] == "access" else o["kind"]
        subject = f"{salon['live']['name']} · {a['reference']} · " + (
            "reminder" if o["kind"] == "reminder" else a["status"]
        )
        msg = f"{a['name']}, your {snap['service']} appointment at {snap['branch']} is {a['status']}.\n{snap['local']} ({snap['timezone']})\nReference {a['reference']}\nYour private booking link: {url}"
        try:
            if a["email"] and os.getenv("SMTP_HOST"):
                mail = EmailMessage()
                mail["From"] = os.environ["SMTP_FROM"]
                mail["To"] = a["email"]
                mail["Subject"] = subject
                mail["Message-ID"] = (
                    "<" + str(uid) + "@" + os.environ["SMTP_FROM"].split("@")[-1] + ">"
                )
                mail.set_content(msg)
                with smtplib.SMTP(
                    os.environ["SMTP_HOST"],
                    int(os.getenv("SMTP_PORT", "587")),
                    timeout=12,
                ) as smtp:
                    if os.getenv("SMTP_STARTTLS", "true") == "true":
                        smtp.starttls(context=ssl.create_default_context())
                    if os.getenv("SMTP_USER"):
                        smtp.login(os.environ["SMTP_USER"], os.environ["SMTP_PASSWORD"])
                    smtp.send_message(mail)
            elif (
                snap.get("whatsapp_opt_in")
                and salon["live"]["agent"]["whatsapp"]
                and provision(salon["slug"]).get(template_kind + "_template")
            ):
                whatsapp(
                    salon["slug"],
                    {
                        "to": a["phone"].lstrip("+"),
                        "type": "template",
                        "template": {
                            "name": provision(salon["slug"])[
                                template_kind + "_template"
                            ],
                            "language": {
                                "code": provision(salon["slug"]).get(
                                    "template_language", "en"
                                )
                            },
                            "components": [
                                {
                                    "type": "body",
                                    "parameters": [
                                        {"type": "text", "text": x}
                                        for x in [
                                            a["reference"],
                                            a["status"],
                                            snap["local"],
                                            url,
                                        ]
                                    ],
                                }
                            ],
                        },
                    },
                )
            else:
                c.execute(
                    "UPDATE outbox SET state='unavailable',error='No enabled delivery method for this booking' WHERE id=%s",
                    (uid,),
                )
                return
            c.execute("UPDATE outbox SET state='sent',error=NULL WHERE id=%s", (uid,))
        except Exception as err:
            retry(c, "outbox", uid, o["tries"], type(err).__name__)


def retry(c, table, uid, tries, error):
    from psycopg import sql

    c.execute(
        sql.SQL(
            "UPDATE {} SET tries=tries+1,state=%s,error=%s,due=now()+%s * interval '1 minute' WHERE id=%s"
        ).format(sql.Identifier(table)),
        ("failed" if tries >= 4 else "waiting", error, 2**tries, uid),
    )


def inbound(uid):
    from .agent import run_chat, Message

    with db() as c:
        m = c.execute(
            "SELECT * FROM channel_messages WHERE id=%s FOR UPDATE", (uid,)
        ).fetchone()
        if not m or m["state"] != "waiting" or m["due"] > datetime.now(timezone.utc):
            return
        salon = c.execute(
            "SELECT slug FROM salons WHERE id=%s", (m["salon"],)
        ).fetchone()
        row, cfg = catalog(c, salon["slug"], lock=True)
        if not cfg.agent.whatsapp:
            c.execute("UPDATE channel_messages SET state='paused' WHERE id=%s", (uid,))
            return
        try:
            if not m["reply"]:
                last = c.execute(
                    """SELECT session,source_time FROM channel_messages WHERE salon=%s AND sender=%s AND session IS NOT NULL
                  ORDER BY source_time DESC LIMIT 1""",
                    (m["salon"], m["sender"]),
                ).fetchone()
                if last and last["source_time"] > m["source_time"]:
                    c.execute(
                        "UPDATE channel_messages SET state='superseded' WHERE id=%s",
                        (uid,),
                    )
                    return
                sid = (
                    last["session"]
                    if last
                    and c.execute(
                        "SELECT 1 FROM chats WHERE id=%s AND expires>now()",
                        (last["session"],),
                    ).fetchone()
                    else None
                )
                with c.transaction():
                    outcome = run_chat(
                        c,
                        row,
                        cfg,
                        Message(
                            session=sid,
                            text=m["body"],
                            request_id=uuid5(NAMESPACE_URL, uid),
                        ),
                        "whatsapp",
                    )
                reply = outcome.get("reply") or json.dumps(
                    outcome.get("outcome"), ensure_ascii=False
                )
                if outcome.get("review"):
                    reply += "\nReply YES / جی ہاں to confirm."
                c.execute(
                    "UPDATE channel_messages SET reply=%s,session=%s WHERE id=%s",
                    (reply, outcome["session"], uid),
                )
                return  # deliver only after booking and reply commit
            whatsapp(
                salon["slug"],
                {
                    "to": m["sender"],
                    "type": "text",
                    "text": {"body": m["reply"][:4096]},
                },
            )
            c.execute("UPDATE channel_messages SET state='sent' WHERE id=%s", (uid,))
        except Exception as err:
            retry(c, "channel_messages", uid, m["tries"], type(err).__name__)


def dispatch(local=False):
    start()
    q = (
        None
        if local
        else Queue("salon", connection=Redis.from_url(os.environ["REDIS_URL"]))
    )
    while True:
        try:
            with db() as c:
                for table, fn in [("outbox", notify), ("channel_messages", inbound)]:
                    from psycopg import sql

                    rows = c.execute(
                        sql.SQL(
                            "SELECT id FROM {} WHERE state='waiting' AND due<=now() ORDER BY due LIMIT 100"
                        ).format(sql.Identifier(table))
                    ).fetchall()
                    for item in rows:
                        if local:
                            fn(str(item["id"]))
                            continue
                        try:
                            q.enqueue(
                                fn,
                                str(item["id"]),
                                job_id=table + "-" + digest(str(item["id"]))[:24],
                                unique=True,
                                result_ttl=0,
                                failure_ttl=30,
                            )
                        except DuplicateJobError:
                            continue
                c.execute("DELETE FROM chats WHERE expires<=now()")
                c.execute("DELETE FROM sessions WHERE expires<=now()")
                c.execute("DELETE FROM live_threads WHERE expires<=now()")
                c.execute("DELETE FROM presence WHERE expires<=now()")
                c.execute(
                    "DELETE FROM channel_messages WHERE to_timestamp(source_time)<now()-interval '24 hours' AND state!='waiting'"
                )
        except Exception as err:
            print("Dispatcher retry:", type(err).__name__, flush=True)
        time.sleep(4)

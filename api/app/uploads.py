"""Tenant-private source documents. Local installations keep bytes in PostgreSQL."""

import hashlib
import os
from uuid import UUID, uuid4
from urllib.parse import quote
import httpx
from fastapi import APIRouter, Depends, Response
from .auth import member, manager
from .db import db, deny

router = APIRouter(prefix="/api/admin/uploads")


def storage():
    base = os.environ["SUPABASE_URL"].rstrip("/") + "/storage/v1"
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    headers = {"apikey": key, "Authorization": "Bearer " + key}
    bucket = os.environ.get("SUPABASE_UPLOAD_BUCKET", "salon-imports")
    r = httpx.get(
        base + "/bucket/" + quote(bucket, safe=""), headers=headers, timeout=8
    )
    if not r.is_success or r.json().get("public", True):
        deny(503, "Configure a private salon upload bucket.")
    return base + "/object/" + quote(bucket, safe="") + "/", headers


def retain(user, name, data):
    checksum = hashlib.sha256(data).hexdigest()
    filename = name.replace("\\", "/").rsplit("/", 1)[-1][:180]
    with db() as c:
        uid = uuid4()
        mode = os.getenv("UPLOAD_STORE", "database")
        row = c.execute(
            """INSERT INTO uploads(id,salon,name,digest,provider,content) VALUES(%s,%s,%s,%s,%s,%s)
            ON CONFLICT(salon,digest) DO NOTHING RETURNING id""",
            (
                uid,
                user["salon"],
                filename,
                checksum,
                mode,
                data if mode == "database" else None,
            ),
        ).fetchone()
        if row and mode == "supabase":
            root, headers = storage()
            r = httpx.post(
                root + str(user["salon"]) + "/" + checksum,
                headers={
                    **headers,
                    "Content-Type": "application/octet-stream",
                    "x-upsert": "true",
                },
                content=data,
                timeout=15,
            )
            if not r.is_success:
                deny(503, "Private upload storage is unavailable.")
        elif mode not in ("database", "supabase"):
            deny(503, "Unknown upload storage provider.")


@router.get("")
def records(user=Depends(member)):
    manager(user)
    with db() as c:
        return c.execute(
            "SELECT id,name,created_at FROM uploads WHERE salon=%s ORDER BY created_at DESC LIMIT 200",
            (user["salon"],),
        ).fetchall()


@router.get("/{uid}")
def download(uid: UUID, user=Depends(member)):
    manager(user)
    with db() as c:
        row = c.execute(
            "SELECT * FROM uploads WHERE id=%s AND salon=%s", (uid, user["salon"])
        ).fetchone()
        if not row:
            deny(404, "Upload not found.")
        data = row["content"]
        if row["provider"] == "supabase":
            root, headers = storage()
            r = httpx.get(
                root + str(user["salon"]) + "/" + row["digest"],
                headers=headers,
                timeout=15,
            )
            if not r.is_success:
                deny(503, "Private upload storage is unavailable.")
            data = r.content
        return Response(
            bytes(data),
            media_type="application/octet-stream",
            headers={
                "Content-Disposition": "attachment; filename*=UTF-8''"
                + quote(row["name"], safe="")
            },
        )

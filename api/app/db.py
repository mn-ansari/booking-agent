import hashlib
import json
import os
from contextlib import contextmanager
from .migrate import hosted_database, migrate, use_private_schema
from fastapi import HTTPException
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool
from .settings import load_settings

load_settings()
database_url = os.getenv("DATABASE_URL") or "postgresql://salon@localhost/salon"
hosted = hosted_database(database_url)
pool = ConnectionPool(
    database_url,
    min_size=1,
    max_size=5 if hosted else 16,
    open=False,
    kwargs={"row_factory": dict_row, **({"sslmode":"require"} if hosted else {})},
    configure=use_private_schema if hosted else None,
    timeout=8,
)


def start():
    pool.open(wait=True, timeout=30)
    with pool.connection() as c:
        migrate(c, hosted)


@contextmanager
def db():
    with pool.connection() as c:
        yield c


def digest(data):
    if not isinstance(data, str):
        data = json.dumps(data, sort_keys=True, default=str)
    return hashlib.sha256(data.encode()).hexdigest()


def deny(status, message):
    raise HTTPException(status, message)


def audit(c, salon, actor, action, item):
    c.execute(
        "INSERT INTO audit(salon,actor,action,item) VALUES(%s,%s,%s,%s)",
        (salon, str(actor), action, str(item)),
    )


def limit(key, maximum, seconds):
    import time

    bucket = int(time.time()) // seconds
    with db() as c:
        used = c.execute(
            """INSERT INTO limits VALUES(%s,%s,1) ON CONFLICT(key) DO UPDATE
            SET count=CASE WHEN limits.bucket=excluded.bucket THEN limits.count+1 ELSE 1 END,bucket=excluded.bucket
            RETURNING count""",
            (digest(key), bucket),
        ).fetchone()["count"]
    if used > maximum:
        deny(429, "Please wait before trying again.")

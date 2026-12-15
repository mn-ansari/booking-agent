"""Apply ordered SQL migrations using the same connection settings as the API."""
import hashlib
import os
from pathlib import Path
from urllib.parse import urlsplit

import psycopg
from psycopg.rows import dict_row

FILES = Path(__file__).with_name("migrations")


def hosted_database(url):
    host = (urlsplit(url).hostname or "").lower()
    return host.endswith((".supabase.co", ".supabase.com"))


def use_private_schema(connection):
    connection.execute("SET search_path TO salon_desk, extensions")
    connection.commit()


def migrate(connection, hosted):
    """Commit the database changes and their history entry together."""
    with connection.transaction():
        connection.execute("SELECT pg_advisory_xact_lock(654281)")
        if hosted:
            connection.execute("CREATE SCHEMA IF NOT EXISTS salon_desk")
            connection.execute("REVOKE ALL ON SCHEMA salon_desk FROM PUBLIC, anon, authenticated")
            connection.execute("SET LOCAL search_path TO salon_desk, extensions")
            connection.execute("CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions")
        else:
            connection.execute("SET LOCAL search_path TO public")
        connection.execute("""CREATE TABLE IF NOT EXISTS salon_schema_migrations (
            version text PRIMARY KEY, checksum text NOT NULL,
            applied_at timestamptz NOT NULL DEFAULT now()
        )""")
        history = {r["version"]: r["checksum"] for r in connection.execute(
            "SELECT version, checksum FROM salon_schema_migrations")}
        files = sorted(FILES.glob("[0-9]*.sql"))
        if not files or history.keys() - {f.name for f in files}:
            raise RuntimeError("Migration history and application version disagree.")
        applied = []
        for file in files:
            sql = file.read_text(encoding="utf-8")
            checksum = hashlib.sha256(sql.encode()).hexdigest()
            if file.name in history:
                accepted = {checksum}
                if file.name == "0001_initial.sql":
                    # The original baseline had one extra blank line at EOF.
                    original = sql.rstrip("\n") + "\n\n"
                    accepted.add(hashlib.sha256(original.encode()).hexdigest())
                if history[file.name] not in accepted:
                    raise RuntimeError(f"Previously applied migration changed: {file.name}")
                continue
            connection.execute(sql)
            connection.execute("INSERT INTO salon_schema_migrations(version,checksum) VALUES (%s,%s)", (file.name,checksum))
            applied.append(file.name)
        return applied


def main():
    from .settings import load_settings
    load_settings()
    url = os.getenv("DATABASE_URL")
    if not url:
        raise SystemExit("Set DATABASE_URL or start the native database first.")
    hosted = hosted_database(url)
    try:
        with psycopg.connect(url, connect_timeout=12, row_factory=dict_row,
                             **({"sslmode": "require"} if hosted else {})) as conn:
            applied = migrate(conn, hosted)
        print("Applied: " + ", ".join(applied) if applied else "Database migrations are up to date.")
    except psycopg.Error as exc:
        raise SystemExit(f"Database migration failed (SQLSTATE {exc.sqlstate or 'connection error'}).") from None


if __name__ == "__main__":
    main()

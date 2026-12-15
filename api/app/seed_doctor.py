"""Seed Dr Sana's clinic with python -m app.seed_doctor."""
import os
from getpass import getpass
from uuid import UUID

from psycopg.errors import UniqueViolation
from psycopg.types.json import Jsonb

from .auth import DOCTOR_DEMO_EMAIL, LocalLogin, create_workspace, hash_password
from .booking import catalog
from .db import audit, db, pool, start
from .models import Catalog

TENANT = UUID("f21bd091-83eb-4aba-a0c8-a9a1ce932a5d")
SLUG = "dr-sana"
NAME = "Dr Sana's Clinic"


def seed(c, password):
    c.execute("SELECT pg_advisory_xact_lock(654282)")
    existing = c.execute("SELECT id FROM salons WHERE slug=%s", (SLUG,)).fetchone()
    if existing:
        if existing["id"] != TENANT:
            raise ValueError("The dr-sana booking address belongs to another workspace.")
        return False

    credentials = LocalLogin(email=DOCTOR_DEMO_EMAIL, password=password)
    owner = create_workspace(c, NAME, SLUG, DOCTOR_DEMO_EMAIL, hash_password(credentials.password), tenant=TENANT)
    _, draft = catalog(c, SLUG, preview=True)
    hours = [dict(day=day, start="09:00", end="17:00") for day in range(5)]
    clinic = Catalog(
        name=NAME,
        agent=draft.agent,
        branches=[dict(id="main", name=NAME, timezone="Asia/Karachi", hours=hours)],
        staff=[dict(id=SLUG, name="Dr Sana", branches=["main"],
                    shifts=[dict(branch="main", **window) for window in hours])],
        services=[dict(id="consultation", name="General consultation", price=1500,
                       duration=30, branches=["main"], staff=[SLUG])],
    )
    document = Jsonb(clinic.model_dump(mode="json"))
    c.execute("""UPDATE salons SET draft=%s, live=%s, published_at=now(), revision=revision+1
                 WHERE id=%s""", (document, document, TENANT))
    audit(c, TENANT, owner, "seeded clinic", SLUG)
    return True


def main():
    if os.getenv("AUTH_MODE", "local") != "local":
        raise SystemExit("Dr Sana's password seed requires local sign-in mode.")
    password = os.getenv("SEED_DOCTOR_PASSWORD") or getpass("Dr Sana's password: ")
    try:
        start()
        with db() as c:
            created = seed(c, password)
    except UniqueViolation:
        raise SystemExit("The clinic email or booking address is already in use.") from None
    finally:
        pool.close()
    print(f"{'Created' if created else 'Already seeded'} /book/{SLUG} ({DOCTOR_DEMO_EMAIL})")


if __name__ == "__main__":
    main()

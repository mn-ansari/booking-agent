"""Create the published demo salon once. Run from api with python -m app.seed."""
import os
import secrets
from datetime import datetime, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from psycopg.errors import UniqueViolation
from psycopg.types.json import Jsonb
from pydantic import EmailStr, TypeAdapter

from .auth import create_workspace, hash_password
from .booking import Confirm, Selection, catalog, commit, quote, slots
from .db import audit, db, pool, start
from .models import Catalog

SLUG = "salon-demo"
TENANT = UUID("7f750048-31cb-4c63-8f17-d186d18ce250")


def demo_catalog(agent):
    hours = [dict(day=day, start="10:00", end="19:00") for day in range(7)]
    shifts = [dict(branch="main", **window) for window in hours]
    return Catalog(
        name="Salon Desk Demo", agent=agent,
        branches=[dict(id="main", name="Karachi studio", timezone="Asia/Karachi",
                       address="Demo studio, Karachi", currency="PKR", hours=hours,
                       payment="Cash or card", terms="Please arrive five minutes early.")],
        staff=[dict(id=key, name=name, branches=["main"], shifts=shifts)
               for key, name in (("sana", "Sana"), ("ali", "Ali"))],
        services=[
            dict(id="haircut", name="Haircut", price=1500, duration=45, branches=["main"], staff=["sana","ali"]),
            dict(id="blow-dry", name="Blow-dry", price=1200, duration=30, branches=["main"], staff=["ali"]),
            dict(id="colour", name="Colour consultation", price=800, duration=30, branches=["main"], staff=["sana"]),
        ],
        knowledge=[
            dict(id="payment", title="How can I pay?", answer="The Karachi studio accepts cash and cards."),
            dict(id="arrival", kind="Policy", title="When should I arrive?", answer="Please arrive five minutes before your appointment."),
        ],
    )


def seed(c, email, password):
    c.execute("SELECT pg_advisory_xact_lock(654282)")
    existing = c.execute("SELECT id FROM salons WHERE slug=%s", (SLUG,)).fetchone()
    if existing:
        if existing["id"] != TENANT:
            raise ValueError("The salon-demo address belongs to another workspace.")
        return False
    owner = create_workspace(c, "Salon Desk Demo", SLUG, email,
                             hash_password(password) if password else None, tenant=TENANT)
    row, draft = catalog(c, SLUG, preview=True)
    cfg = demo_catalog(draft.agent)
    document = Jsonb(cfg.model_dump(mode="json"))
    c.execute("""UPDATE salons SET draft=%s,live=%s,published_at=now(),revision=revision+1
                 WHERE id=%s""", (document, document, TENANT))
    tomorrow = datetime.now(ZoneInfo(cfg.branches[0].timezone)).date() + timedelta(days=1)
    opening = slots(c, row, cfg, "main", "haircut", tomorrow, "sana")[0]
    customer = Selection(branch="main", service="haircut", staff="sana", starts=opening["starts"],
                         name="Demo customer", phone="+12025550123")
    review = quote(c, row, cfg, customer, "seed")
    receipt = commit(c, row, cfg, Confirm(quote=review["quote"], key=uuid4(), approved=True), "seed", actor="seed")
    c.execute("""UPDATE outbox SET state='skipped' WHERE appointment=(
                 SELECT id FROM appointments WHERE salon=%s AND reference=%s)""", (TENANT, receipt["reference"]))
    c.execute("""INSERT INTO handoffs(id,salon,branch,contact,summary) VALUES(%s,%s,'main',%s,%s)""",
              (uuid4(), TENANT, customer.phone, "Demo enquiry about a colour consultation."))
    audit(c, TENANT, owner, "seeded demo salon", SLUG)
    return True


def main():
    local = os.getenv("AUTH_MODE", "local") == "local"
    email = os.getenv("SEED_OWNER_EMAIL") or ("owner@salon-demo.example.org" if local else "")
    if not email:
        raise SystemExit("Set SEED_OWNER_EMAIL to your verified Supabase sign-in address.")
    email = TypeAdapter(EmailStr).validate_python(email).lower()
    password = secrets.token_urlsafe(24) if local else None
    try:
        start()
        with db() as c:
            created = seed(c, email, password)
    except UniqueViolation:
        raise SystemExit("Demo owner or booking address already belongs to a workspace.") from None
    finally:
        pool.close()
    if created:
        print(f"Created /book/{SLUG}\nOwner: {email}")
        if local:
            print(f"Password: {password}")
    else:
        print(f"/book/{SLUG} is already seeded.")


if __name__ == "__main__":
    main()

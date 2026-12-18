import hashlib
import hmac
import os
import secrets
from uuid import uuid4
import httpx
from fastapi import APIRouter, Request, Response
from psycopg.errors import UniqueViolation
from psycopg.types.json import Jsonb
from pydantic import EmailStr, Field, ValidationInfo, field_validator
from .db import audit, db, deny, digest, limit
from .models import Branch, BusinessType, Catalog, Label, Model

router = APIRouter(prefix="/api/auth")
COOKIE = "salon_session"
DOCTOR_DEMO_EMAIL = "dr.sana@example.org"
GREETINGS: dict[BusinessType, str] = {
    "salon": "Which salon service would you like to book?",
    "gym": "When would you like to book a training session?",
    "clinic": "When would you like to schedule your appointment?",
    "bakery": "When would you like to pick up your order?",
    "restaurant": "How many people would you like a table for?",
    "other": "What would you like to book today?",
}


class Credentials(Model):
    email: EmailStr
    password: str = Field(min_length=10, max_length=200)


class LocalLogin(Credentials):
    password: str = Field(min_length=6, max_length=200)

    @field_validator("password")
    @classmethod
    def check_length(cls, value: str, info: ValidationInfo):
        if len(value) < 10 and str(info.data.get("email", "")).lower() != DOCTOR_DEMO_EMAIL:
            raise ValueError("Password must contain at least 10 characters.")
        return value


class Register(Credentials):
    name: Label
    business_type: BusinessType | None = None
    slug: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$")


def hash_password(password, salt=None):
    salt = salt or secrets.token_hex(16)
    return (
        salt
        + "."
        + hashlib.scrypt(
            password.encode(),
            salt=salt.encode(),
            n=2**15,
            r=8,
            p=1,
            maxmem=64 * 1024 * 1024,
        ).hex()
    )


def session(c, response, user):
    raw = secrets.token_urlsafe(40)
    c.execute(
        "INSERT INTO sessions VALUES(%s,%s,now()+interval '12 hours')",
        (digest(raw), user),
    )
    response.set_cookie(
        COOKIE,
        raw,
        max_age=43200,
        httponly=True,
        samesite="lax",
        secure=os.getenv("COOKIE_SECURE", "true") == "true",
        path="/",
    )
    return {"ok": True}


def member(request: Request):
    with db() as c:
        user = c.execute(
            """SELECT m.id,m.salon,m.role,m.branches,m.email,s.slug FROM sessions q JOIN members m ON m.id=q.member
          JOIN salons s ON s.id=m.salon WHERE q.digest=%s AND q.expires>now()""",
            (digest(request.cookies.get(COOKIE, "")),),
        ).fetchone()
    if not user:
        deny(401, "Sign in to your booking workspace.")
    return user


def manager(user):
    if user["role"] not in ("manager", "owner"):
        deny(403, "An owner or manager account is required.")


def branch_access(user, branch):
    if user["role"] not in ("owner", "manager") and branch not in user["branches"]:
        deny(403, "This branch is outside your assignment.")


def create_workspace(c, name, slug, email, password, *, tenant=None, business_type=None):
    from .providers import configured
    tenant, uid = tenant or uuid4(), uuid4()
    cfg = Catalog(
        name=name,
        business_type=business_type,
        branches=[Branch(id="main", name="Main branch")],
    )
    if business_type:
        cfg.agent.greeting = GREETINGS[business_type]
    cfg.agent.chat_provider = next((p for p in ("openai","gemini","groq") if configured(p)), "openai")
    c.execute(
        "INSERT INTO salons(id,slug,draft) VALUES(%s,%s,%s)",
        (tenant, slug, Jsonb(cfg.model_dump(mode="json"))),
    )
    c.execute(
        "INSERT INTO members VALUES(%s,%s,%s,%s,'owner','{}')",
        (uid, tenant, email, password),
    )
    audit(c, tenant, uid, "created workspace", slug)
    return uid


def rate(request, route, n):
    limit(route + ":" + request.client.host, n, 300)


@router.post("/register")
def register(body: Register, request: Request, response: Response):
    rate(request, "signup", 10)
    if os.getenv("AUTH_MODE", "local") != "local":
        deny(403, "Use this workspace’s Supabase sign-in.")
    try:
        with db() as c:
            uid = create_workspace(
                c,
                body.name,
                body.slug,
                body.email.lower(),
                hash_password(body.password),
                business_type=body.business_type,
            )
            return session(c, response, uid)
    except UniqueViolation:
        deny(409, "The email or booking address is already registered.")


@router.post("/login")
def login(body: LocalLogin, request: Request, response: Response):
    rate(request, "login", 25)
    if os.getenv("AUTH_MODE", "local") != "local":
        deny(403, "Use this workspace’s Supabase sign-in.")
    with db() as c:
        user = c.execute(
            "SELECT id,password FROM members WHERE email=%s", (body.email.lower(),)
        ).fetchone()
        stored = (user or {}).get("password") or "0" * 32 + "." + "0" * 128
        if (
            not hmac.compare_digest(
                stored, hash_password(body.password, stored.split(".")[0])
            )
            or not user
        ):
            deny(401, "Email or password is incorrect.")
        return session(c, response, user["id"])


@router.post("/logout")
def logout(request: Request, response: Response):
    with db() as c:
        c.execute(
            "DELETE FROM sessions WHERE digest=%s",
            (digest(request.cookies.get(COOKIE, "")),),
        )
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@router.get("/config")
def config():
    return {"mode": os.getenv("AUTH_MODE", "local"), "greetings": GREETINGS}


class CloudLogin(Credentials):
    name: str = ""
    business_type: BusinessType | None = None
    setup: bool = False
    slug: str = Field(default="", pattern=r"^(|[a-z0-9][a-z0-9-]{1,58}[a-z0-9])$")


@router.post("/supabase")
def cloud(body: CloudLogin, request: Request, response: Response):
    rate(request, "supabase", 25)
    if os.getenv("AUTH_MODE") != "supabase":
        deny(404, "This sign-in method is unavailable.")
    root = os.environ["SUPABASE_URL"].rstrip("/") + "/auth/v1"
    headers = {"apikey": os.environ["SUPABASE_ANON_KEY"]}
    action = "/signup" if body.name and not body.setup else "/token?grant_type=password"
    auth = httpx.post(
        root + action,
        headers=headers,
        json={"email": body.email, "password": body.password},
        timeout=12,
    )
    if not auth.is_success:
        deny(401, "Unable to authenticate. Check your email and password.")
    token = auth.json().get("access_token")
    if not token:
        return {"verification": True}
    verified = httpx.get(
        root + "/user",
        headers={**headers, "Authorization": "Bearer " + token},
        timeout=12,
    )
    if not verified.is_success or not verified.json().get("email_confirmed_at"):
        deny(403, "Verify your account email first.")
    email = verified.json()["email"].lower()
    with db() as c:
        user = c.execute("SELECT id FROM members WHERE email=%s", (email,)).fetchone()
        if not user and not (body.name and body.slug):
            return {"setup": True}
        uid = (
            user["id"]
            if user
            else create_workspace(
                c, body.name, body.slug, email, None, business_type=body.business_type
            )
        )
        return session(c, response, uid)

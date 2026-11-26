import os
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from psycopg.errors import ExclusionViolation, UniqueViolation
from . import admin, agent, auth, channels, gemini_live, imports, public, reception, uploads
from .booking import secret
from .db import start, pool, db


@asynccontextmanager
async def lifespan(app):
    secret()
    start()
    yield
    pool.close()


app = FastAPI(title="Salon Desk", docs_url=None, redoc_url=None, lifespan=lifespan)


@app.middleware("http")
async def boundary(request: Request, handler):
    origin = request.headers.get("origin")
    if (
        request.method not in ("GET", "HEAD", "OPTIONS")
        and origin
        and origin.rstrip("/")
        != os.getenv("PUBLIC_ORIGIN", "http://localhost:3000").rstrip("/")
    ):
        return JSONResponse({"detail": "Unrecognized request origin."}, 403)
    if int(request.headers.get("content-length", "0")) > 6 * 1024 * 1024:
        return JSONResponse({"detail": "Request is too large."}, 413)
    response = await handler(request)
    parts = request.url.path.strip("/").split("/")
    if (
        len(parts) >= 4
        and parts[:2] == ["api", "book"]
        and parts[-1] in ("quote", "confirm", "slots", "voice", "chat")
        and response.status_code in (409, 503)
    ):
        from .db import audit

        with db() as c:
            salon = c.execute(
                "SELECT id FROM salons WHERE slug=%s", (parts[2],)
            ).fetchone()
            if salon:
                audit(
                    c,
                    salon["id"],
                    "system",
                    "booking conflict"
                    if response.status_code == 409
                    else "channel unavailable",
                    parts[-1],
                )
    response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(ExclusionViolation)
async def overlap(request, exc):
    return JSONResponse(
        {"detail": "This slot has just been reserved. Choose another time."}, 409
    )


@app.exception_handler(UniqueViolation)
async def duplicate(request, exc):
    return JSONResponse(
        {"detail": "A record with that identifier already exists."}, 409
    )


@app.get("/api/health")
def health():
    with db() as c:
        c.execute("SELECT 1")
    return {"status": "ready"}


for module in (auth, admin, imports, public, agent, channels, gemini_live, reception, uploads):
    app.include_router(module.router)

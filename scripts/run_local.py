"""Run the native, loopback-only workspace after installing the dependencies."""

import os
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from dotenv import dotenv_values
from psycopg import connect

ROOT = Path(__file__).resolve().parents[1]
os.chdir(ROOT)
subprocess.run([sys.executable, str(ROOT / "scripts/configure.py")], check=True)
env = {
    **{k: v for k, v in dotenv_values(".env").items() if v is not None},
    **os.environ,
}
env.setdefault("PUBLIC_ORIGIN", "http://localhost:3000")
env.setdefault("COOKIE_SECURE", "false")
env["NEXT_TELEMETRY_DISABLED"] = "1"
children = []


def start(cmd, directory=ROOT):
    process = subprocess.Popen(cmd, cwd=directory, env=env)
    children.append(process)
    return process


def ready(url):
    try:
        with urllib.request.urlopen(url, timeout=2) as response:
            return response.status == 200
    except OSError:
        return False


def wait(check, process):
    for _ in range(90):
        if process.poll() is not None:
            raise RuntimeError("A service exited during startup.")
        if check():
            return
        time.sleep(1)
    raise RuntimeError("Service startup timed out.")


def database_ready():
    values = dotenv_values(".local/runtime.env")
    if not values.get("DATABASE_URL"):
        return False
    try:
        with connect(values["DATABASE_URL"], connect_timeout=1):
            pass
        env["DATABASE_URL"] = values["DATABASE_URL"]
        return True
    except Exception:
        return False


try:
    if env.get("DATABASE_URL"):
        if ready("http://127.0.0.1:8000/api/health"):
            raise SystemExit("Stop the running Salon Desk API and launcher before starting with a configured DATABASE_URL.")
    elif not database_ready():
        pg = start(["node", "scripts/database.mjs"])
        wait(database_ready, pg)
    if not ready("http://127.0.0.1:8000/api/health"):
        api = start(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "app.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                "8000",
                "--no-access-log",
            ],
            ROOT / "api",
        )
        wait(lambda: ready("http://127.0.0.1:8000/api/health"), api)
    if env.get("REDIS_URL"):
        start([sys.executable, "-m", "app.worker"], ROOT / "api")
        start(
            [sys.executable, "-c", "from app.delivery import dispatch;dispatch()"],
            ROOT / "api",
        )
    else:
        start(
            [
                sys.executable,
                "-c",
                "from app.delivery import dispatch;dispatch(local=True)",
            ],
            ROOT / "api",
        )
    if not ready("http://localhost:3000"):
        build = ROOT / "web" / ".next"
        standalone = build / "standalone"
        shutil.copytree(build / "static", standalone / ".next" / "static", dirs_exist_ok=True)
        shutil.copytree(ROOT / "web" / "public", standalone / "public", dirs_exist_ok=True)
        env.update(HOSTNAME="127.0.0.1", PORT="3000")
        web = start(
            ["node", "server.js"], standalone,
        )
        wait(lambda: ready("http://localhost:3000"), web)
    print("Salon Desk is ready at http://localhost:3000/admin", flush=True)
    while all(p.poll() is None for p in children):
        time.sleep(2)
except KeyboardInterrupt:
    pass
finally:
    for p in reversed(children):
        if p.poll() is None:
            p.terminate()

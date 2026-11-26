"""Resolve native and container settings before any database clients are created."""
import os
from pathlib import Path

from dotenv import dotenv_values, load_dotenv


def load_settings():
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=False)
    if not os.getenv("DATABASE_URL"):
        native_url = dotenv_values(root / ".local" / "runtime.env").get("DATABASE_URL")
        if native_url:
            os.environ["DATABASE_URL"] = native_url

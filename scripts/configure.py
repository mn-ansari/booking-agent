"""Create a new installation environment with random credentials."""

from pathlib import Path
import re
import secrets

root = Path(__file__).resolve().parents[1]
target = root / ".env"
content = (
    (root / ".env.example")
    .read_text("utf-8")
    .replace("APP_SECRET=\n", "APP_SECRET=" + secrets.token_hex(48) + "\n")
    .replace(
        "POSTGRES_PASSWORD=\n", "POSTGRES_PASSWORD=" + secrets.token_hex(32) + "\n"
    )
)
try:
    with target.open("x", encoding="utf-8") as env:
        env.write(content)
    print(
        "Created .env. Configure provider credentials before enabling their channels."
    )
except FileExistsError:
    original = target.read_text("utf-8")
    updated = original
    for name, size in (("APP_SECRET", 48), ("POSTGRES_PASSWORD", 32)):
        empty_assignment = rf"(?m)^{name}=[ \t]*(?:\"\"|'')?[ \t]*$"
        if re.search(empty_assignment, updated):
            updated = re.sub(empty_assignment, lambda _: f"{name}={secrets.token_hex(size)}", updated, count=1)
        elif not re.search(rf"(?m)^{name}=", updated):
            updated += f"\n{name}={secrets.token_hex(size)}\n"
    if updated != original:
        target.write_text(updated, encoding="utf-8")
    print("Using the existing .env.")

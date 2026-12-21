# /// script
# requires-python = ">=3.10"
# dependencies = ["psycopg[binary]>=3.2"]
# ///
"""One-off: adds the orgs.default_workplace column to a database made before it
existed. Safe to run twice. Standalone, it imports nothing from backend/.

    uv run scripts/add_default_workplace.py
Connection details come from the .env in the repo root (see .env_example).
"""

from pathlib import Path

import psycopg

here = Path(__file__).resolve().parent
env = {}
for line in (here.parent / ".env").read_text().splitlines():
    key, sep, value = line.partition("=")
    if sep and not line.lstrip().startswith("#"):
        env[key.strip()] = value.strip().strip("'\"")

with psycopg.connect(
    dbname=env["DB_NAME"],
    host=env.get("HOST"),
    port=env.get("PORT"),
    user=env.get("PG_USER"),
    password=env.get("PG_PASSWORD"),
) as con:
    con.execute("ALTER TABLE orgs ADD COLUMN IF NOT EXISTS default_workplace TEXT")
print("orgs.default_workplace is there")

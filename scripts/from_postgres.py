"""One-off: copy your old Postgres data into data/sonar.db, then delete this file.
From backend/:

    uv run --with "psycopg[binary]" ../scripts/from_postgres.py

Reads the old connection details from the .env in the repo root. Rows already in
the SQLite database are left alone. jobs_clean is rebuilt when the server starts.
"""

import psycopg
from backend.config import ROOT_DIR

from backend import database

env = {}
for line in (ROOT_DIR / ".env").read_text(encoding="utf-8").splitlines():
    key, sep, value = line.partition("=")
    if sep and not line.lstrip().startswith("#"):
        env[key.strip()] = value.strip().strip("'\"")

database.setup()
with (
    psycopg.connect(
        dbname=env["DB_NAME"],
        host=env.get("HOST"),
        port=env.get("PORT"),
        user=env.get("PG_USER"),
        password=env.get("PG_PASSWORD"),
    ) as old,
    database.connect() as new,
):
    for table in ("orgs", "filters", "settings", "jobs_raw"):
        cur = old.execute(f"SELECT * FROM {table}")
        columns = [c.name for c in cur.description]
        rows = cur.fetchall()
        new.executemany(
            f"INSERT OR IGNORE INTO {table} ({', '.join(columns)}) "
            f"VALUES ({', '.join('?' * len(columns))})",
            rows,
        )
        print(f"{table}: {len(rows)} rows read")

"""Run once from the project folder, with Sonar stopped: python3 migrate.py"""

import sqlite3
from pathlib import Path

db = Path(__file__).parent / "data" / "sonar.db"
if not db.exists():
    raise SystemExit(f"No database at {db}")

con = sqlite3.connect(db)
if "last_pulled" in [row[1] for row in con.execute("PRAGMA table_info(orgs)")]:
    raise SystemExit("Already done, nothing to change.")

backup = sqlite3.connect(db.with_name("sonar-backup.db"))
con.backup(backup)
backup.close()

with con:
    con.execute("ALTER TABLE orgs ADD COLUMN last_pulled TIMESTAMP")
    # start from the last time each company gave us a new job
    con.execute(
        "UPDATE orgs SET last_pulled ="
        " (SELECT MAX(seen) FROM jobs_raw WHERE org_name = orgs.name)"
    )
con.close()
print("Done. Backup saved next to the database as sonar-backup.db")

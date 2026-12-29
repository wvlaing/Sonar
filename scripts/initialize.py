#!/usr/bin/env python3
"""First-time setup from a starter file made by export_starter.py.

ASSUMES THE DATABASE DOES NOT EXIST YET, AND CREATES IT (file, tables and starter
rows). An installer only needs to call this; don't create the database there too.
If the database already exists, nothing is touched, so running it again is safe.
Run it before the app's first start: starting the app creates an empty database.

From a shell:  python3 scripts/initialize.py [STARTER_FILE]   (default scripts/starter.json)
From Python:   from initialize import initialize               (with scripts/ on sys.path)
               initialize("path/to/starter.json")
"""

import json
import sqlite3
import sys
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS.parent / "backend" / "src"))

from backend.models import Org  # noqa: E402

from backend import config, database  # noqa: E402


def initialize(starter: str | Path = SCRIPTS / "starter.json") -> bool:
    """True if the database was set up, False if there already was one."""
    if config.DB_PATH.exists():
        return False
    # read the whole file first, so a bad one leaves no half-made database
    data = json.loads(Path(starter).read_text(encoding="utf-8"))
    orgs = [
        Org(
            name=o["name"],
            ats=o["ats"],
            uri=o["uri"],
            enabled=o["enabled"],
            default_workplace=o["default_workplace"],
        )
        for o in data["orgs"]
    ]
    filters = [(f["kind"], f["keyword"]) for f in data["filters"]]
    try:
        database.setup()
        for org in orgs:
            database.add_org(org)
            database.set_default_workplace(org["name"], org["default_workplace"])
        for kind, keyword in filters:
            database.add_filter("", kind, keyword)
    except BaseException:
        config.DB_PATH.unlink(missing_ok=True)  # so the next run starts over
        raise
    return True


def main() -> None:
    try:
        created = initialize(*sys.argv[1:2])
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error) as e:
        sys.exit(f"Setup failed: {type(e).__name__}: {e}")
    if created:
        print(f"Created {config.DB_PATH}")
    else:
        print(f"{config.DB_PATH} already exists, nothing changed.")


if __name__ == "__main__":
    main()

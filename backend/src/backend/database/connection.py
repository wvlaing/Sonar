"""Opening the SQLite database, setting up its tables, and loading the .sql files."""

import json
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import NamedTuple

from backend.config import DB_PATH

DB_DIR = Path(__file__).parent


def _save_time(value: datetime) -> str:
    """Always UTC in one format, so comparing the text compares the times."""
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat(" ", "microseconds")


# SQLite has no time, list or true/false types. These convert them, going by the
# column types in tables.sql.
sqlite3.register_adapter(datetime, _save_time)
sqlite3.register_adapter(list, json.dumps)
sqlite3.register_converter("TIMESTAMP", lambda b: datetime.fromisoformat(b.decode()))
sqlite3.register_converter("LIST", json.loads)
sqlite3.register_converter("BOOLEAN", lambda b: b != b"0")


def query(name: str) -> str:
    """The text of <name>.sql inside database/, e.g. query("raw/save")."""
    return (DB_DIR / f"{name}.sql").read_text(encoding="utf-8")


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    """Use as `with connect() as con:`, which commits (or rolls back) and closes."""
    con = sqlite3.connect(DB_PATH, timeout=30, detect_types=sqlite3.PARSE_DECLTYPES)
    try:
        with con:
            yield con
    finally:
        con.close()


def setup() -> bool:
    """Create the database file and any missing tables. True if the file is new."""
    created = not DB_PATH.exists()
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with connect() as con:
        # lets the page keep reading while a pull is writing
        con.execute("PRAGMA journal_mode=WAL")
        con.executescript(query("tables"))
    return created


class Result(NamedTuple):
    """What one SQL statement gave back."""

    columns: list[str]  # empty when it returned no rows (INSERT, UPDATE, CREATE...)
    rows: list[tuple]
    rowcount: int  # rows changed, -1 when that doesn't apply


def _statements(text: str) -> Iterator[str]:
    """Split into single statements (SQLite runs only one at a time). A ';' inside
    quotes or a comment doesn't split."""
    buffer = ""
    for piece in text.split(";"):
        buffer += piece + ";"
        if sqlite3.complete_statement(buffer):
            if buffer.strip() != ";":
                yield buffer
            buffer = ""
    if buffer.strip() not in ("", ";"):
        yield buffer  # unfinished, so SQLite reports what is wrong with it


def run_sql(text: str) -> list[Result]:
    """Run the statements in `text`, one Result each. They share one transaction, so
    if any fails none of them stick."""
    results: list[Result] = []
    with connect() as con:
        con.execute("BEGIN")
        for statement in _statements(text):
            cur = con.execute(statement)
            columns = [col[0] for col in cur.description or []]
            rows = cur.fetchall()
            results.append(Result(columns, rows, cur.rowcount))
    return results

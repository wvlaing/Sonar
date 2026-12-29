"""What jobs_raw can do. The SQL is in this folder."""

from collections import defaultdict
from collections.abc import Iterable
from datetime import datetime

from backend.database.connection import connect, query
from backend.models import RawJob
from backend.utils.dates import fill_posted, now


def _by_org(rows: Iterable[tuple[str, str]]) -> dict[str, set[str]]:
    """[(org name, role_id), ...] -> {org name: {role_id, ...}}"""
    grouped: defaultdict[str, set[str]] = defaultdict(set)
    for org, role_id in rows:
        grouped[org].add(role_id)
    return grouped


def count_raw() -> int:
    with connect() as con:
        return con.execute(query("raw/count")).fetchone()[0]


def raw_counts() -> dict[str, int]:
    """{org name: how many jobs we have saved}"""
    with connect() as con:
        return dict(con.execute(query("raw/counts")).fetchall())


def known_ids() -> dict[str, set[str]]:
    """{org name: the role_ids we already have}"""
    with connect() as con:
        return _by_org(con.execute(query("raw/known_ids")).fetchall())


def delete_raw_for(org_name: str) -> int:
    """Delete one org's raw jobs, returning how many went. The org stays."""
    with connect() as con:
        return con.execute(query("raw/delete_org"), (org_name,)).rowcount


def prune_older_than(cutoff: datetime) -> int:
    """Delete raw jobs posted before `cutoff`. Returns how many went. jobs_clean is
    rebuilt from jobs_raw right after, so it follows."""
    with connect() as con:
        return con.execute(query("raw/prune"), (cutoff,)).rowcount


def save_raw(jobs: list[RawJob], org_name: str, began: datetime) -> None:
    """Insert new jobs and update ones we have (save.sql says what never changes).
    `began` is when this pull of the org started, kept for the next one."""
    seen = now()
    with connect() as con:
        row = con.execute(
            "SELECT last_pulled FROM orgs WHERE name = ?", (org_name,)
        ).fetchone()
        checked = row[0] if row else None
        rows = [
            (j.ats, j.org_name, j.role_id, j.title, j.url, j.locations,
             fill_posted(j.posted, seen, checked), seen, j.workplace)
            for j in jobs
        ]  # fmt: skip
        con.executemany(query("raw/save"), rows)
        con.execute("UPDATE orgs SET last_pulled = ? WHERE name = ?", (began, org_name))


def load_raw() -> list[RawJob]:
    with connect() as con:
        rows = con.execute(query("raw/load")).fetchall()
    return [RawJob(*row) for row in rows]


def load_raw_for(org_name: str) -> list[RawJob]:
    with connect() as con:
        rows = con.execute(query("raw/load_org"), (org_name,)).fetchall()
    return [RawJob(*row) for row in rows]


def job_versions() -> dict[str, int]:
    """{org name: a number that changes whenever its raw or clean jobs do}"""
    with connect() as con:
        return dict(con.execute(query("raw/versions")).fetchall())

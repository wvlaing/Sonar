"""The per-company options behind "Advanced" on the Orgs tab. Only Workday has any:
filters that are sent with its job search."""

import asyncio

import httpx

from backend import database
from backend.adapters.workday import Workday, parse_filters, with_filters
from backend.models import Org
from backend.pipeline.add import AddError
from backend.pipeline.pull import HEADERS


async def _count(org: Org) -> int:
    async with httpx.AsyncClient(
        headers=HEADERS, timeout=30, follow_redirects=True
    ) as client:
        return await Workday(org).count(client)


def set_workday_filters(name: str, text: str) -> str:
    """Try the filters on the board, then save them. The company's saved jobs are
    cleared, so the next refresh loads only what matches. Returns the line the page
    shows."""
    org = next((o for o in database.load_orgs() if o["name"] == name), None)
    if not org or org["ats"] != "workday":
        raise AddError(f"{name!r} is not a Workday company")
    try:
        uri = with_filters(org["uri"], parse_filters(text, org["uri"]))
    except ValueError as e:
        raise AddError(str(e)) from e
    if uri == org["uri"]:
        return f"{name}: filters unchanged."
    try:
        total = asyncio.run(_count(Org(**{**org, "uri": uri})))
    except httpx.HTTPStatusError as e:
        if e.response.status_code == 400:
            raise AddError(f"{name}: Workday doesn't recognize these filters") from e
        raise AddError(f"{name}: Workday answered {e.response.status_code}") from e
    except (httpx.HTTPError, KeyError, ValueError) as e:
        raise AddError(f"{name}: couldn't test the filters on Workday") from e
    database.set_uri(name, uri)
    return f"{name}: {total} jobs match. Refresh to load them."

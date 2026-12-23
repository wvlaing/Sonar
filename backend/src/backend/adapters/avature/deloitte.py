"""
Deloitte's servers are embarrassingly slow. Genuinely, a Commodore 64 on dial-up would run laps around whatever goodwill parts-bin special this site is deployed on.

Measured performance: job pages take approximately 1.4 seconds each, regardless of concurrency. Running 8 requests concurrently produced essentially the same total runtime as 2, with individual requests taking around 5 seconds and timing out. Keep `DETAILS_AT_ONCE` at 2.
"""

import asyncio
from collections.abc import Set
from urllib.parse import parse_qsl, urlsplit

import httpx

from backend.adapters._base import Adapter
from backend.adapters.avature import BROWSER
from backend.adapters.avature._avature import (
    Listing,
    non_us,
    parse_list,
    parse_locations,
)
from backend.models import Org, RawJob
from backend.utils import net

URL = "https://apply.deloitte.com/en_US/careers/SearchJobs/"
PAGE_SIZE = 10  # the site's page size, a bigger one is untested
DETAILS_AT_ONCE = 2
OPEN_MULTIPLE = (
    True  # False = no per-job requests: "Multiple Locations" is saved as it is
)
MAX_LISTED = 150  # jobs read in one run; a refresh usually stops sooner, at saved jobs
HEADERS = {**BROWSER, "Accept": "text/html"}


class Deloitte(Adapter):
    """Deloitte's Avature pages: 10 jobs a page as HTML, newest first. Its posted dates
    are wrong, so there are none: `posted` is None and a job ages from the day we first
    saw it (like KPMG). A job's own page is opened only for the places, when the list
    says "Multiple Locations". The first run reads at most MAX_LISTED jobs; a refresh
    stops at the first saved jobs (KNOWN_JOB_BUFFER in config.py)."""

    def __init__(self, org: Org) -> None:
        super().__init__(org)
        self.gate = asyncio.Semaphore(DETAILS_AT_ONCE)
        # Any ?filters on the saved link (a US-only location, say) go on every request
        self.query = dict(parse_qsl(urlsplit(org["uri"]).query))

    async def _rows(self, client: httpx.AsyncClient, page: int) -> list[Listing]:
        # httpx drops any ?query written into URL when params are given, so the sort
        # goes here. The first page takes `sort`; its "next" links use `jobSort`.
        params = {
            **self.query,
            "sort": "date",
            "jobSort": "date",
            "jobRecordsPerPage": PAGE_SIZE,
            "jobOffset": page * PAGE_SIZE,
        }
        r = await net.get(client, URL, params=params, headers=HEADERS)
        rows = parse_list(r.text, URL)
        if page == 0 and not rows:
            raise ValueError("no jobs found in Deloitte's search page")
        return rows

    async def _job(self, client: httpx.AsyncClient, row: Listing) -> RawJob | None:
        places = [row.location]
        if OPEN_MULTIPLE and row.location == "Multiple Locations":
            try:
                async with self.gate:
                    r = await net.get(client, row.url, headers=HEADERS)
            except httpx.HTTPError as e:
                print(f"Deloitte: job {row.id} failed ({e!r})")
                return None
            places = parse_locations(r.text)
            if not places:
                print(f"Deloitte: no locations read for {row.url}")
        return self.job(row.id, row.title, row.url, places)

    async def fetch_jobs(
        self, client: httpx.AsyncClient, known: Set[str]
    ) -> list[RawJob]:
        # Saved jobs are left out: the database keeps them as they are.
        # The list is read first, then every job page that is needed is opened at
        # once (DETAILS_AT_ONCE at a time), not one list page's worth after another.
        rows: list[Listing] = []
        listed = 0
        pages = self.newest_first(
            lambda page: self._rows(client, page), lambda r: r.id, known
        )
        async for page in pages:
            listed += len(page)
            rows += [r for r in page if r.id not in known and not non_us(r)]
            if listed >= MAX_LISTED:
                break
        opened = await asyncio.gather(*(self._job(client, r) for r in rows))
        return [job for job in opened if job]

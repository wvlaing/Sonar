import asyncio
import re
from collections.abc import Set
from datetime import date, timedelta
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

import httpx

from backend.adapters._base import Adapter, split_locations
from backend.models import Org, Raw, RawJob
from backend.utils import net, places
from backend.utils.dates import today

LIMIT = 20  # Typical workday page limit
# Country id for the United States of America (not every board has it)
US = "bc33aa3152ec42d4995f4791a106ed09"
# The country filter, tried in this order. A board that doesn't know a filter name
# answers 400, and the next one is tried; after the last, no country filter at all.
US_FACETS: list[Raw] = [{"Country": [US]}, {"locationCountry": [US]}]
_LOCALE = re.compile(r"^[a-z]{2}(?:-[A-Z]{2})?$")  # the 'en-US' in /en-US/Site
# What the list says when a job has several places and names none: '2 Locations'
_SEVERAL = re.compile(r"(?:\d+|multiple)\s+locations?", re.I)


def endpoints(uri: str) -> tuple[str, str]:
    """-> (jobs api address, public site address). Takes the page people visit,
    with or without the locale, or the api address itself:

    'https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite'
    -> ('https://nvidia.wd5.myworkdayjobs.com/wday/cxs/nvidia/NVIDIAExternalCareerSite/jobs',
        'https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite')"""
    parts = urlparse(uri)
    host = f"{parts.scheme}://{parts.netloc}"
    segments = [s for s in parts.path.split("/") if s]
    if segments[:2] == ["wday", "cxs"] and len(segments) >= 4:
        tenant, site = segments[2], segments[3]
    else:
        tenant = (parts.hostname or "").split(".")[0]
        site = next((s for s in segments if not _LOCALE.match(s)), "")
    if not (parts.scheme and parts.netloc and tenant and site):
        raise ValueError(f"no Workday site in {uri!r}")
    return f"{host}/wday/cxs/{tenant}/{site}/jobs", f"{host}/{site}"


def parse_filters(text: str, uri: str) -> str:
    """What was typed under Advanced -> the query to keep on the company's link.
    Takes a whole address from the company's Workday site, or just its query, with
    the brackets encoded or not:

    'location_type%5B%5D=Remote' and '?location_type[]=Remote'
    -> 'location_type=Remote'"""
    text = "".join(line.strip() for line in text.splitlines())
    if "://" in text:
        parts = urlparse(text)
        host = urlparse(uri).netloc
        if parts.netloc.casefold() != host.casefold():
            raise ValueError(
                f"That link is from {parts.netloc}. Filters have to come from {host}"
            )
        if not parts.query:
            raise ValueError("That link has no filters on it")
        text = parts.query
    pairs = []
    for key, value in parse_qsl(text.lstrip("?")):
        key = key.removesuffix("[]")
        # where a visitor came from, not a filter
        if key != "source" and not key.startswith("utm_"):
            pairs.append((key, value))
    if text and not pairs:
        raise ValueError("No filters found. They look like name=value")
    return urlencode(pairs)


def with_filters(uri: str, query: str) -> str:
    """The company's link with its query swapped for `query` ("" = none)."""
    return urlunparse(urlparse(uri)._replace(query=query))


def posted_date(text: str | None) -> date | None:
    """'Posted 5 Days Ago' -> the date 5 days back. 'Posted 30+ Days Ago' counts as 30."""
    if not text:
        return None
    text = text.lower()
    if "today" in text:
        return today()
    if "yesterday" in text:
        return today() - timedelta(days=1)
    if m := re.search(r"\d+", text):
        return today() - timedelta(days=int(m.group()))
    return None


class Workday(Adapter):
    def __init__(self, org: Org) -> None:
        super().__init__(org)
        self.gate = asyncio.Semaphore(4)  # at most 4 pages in flight per company
        self.portal, self.job_base = endpoints(org["uri"])
        self.api_base = self.portal.removesuffix("/jobs")  # + externalPath = one job
        self.host = self.job_base.rsplit("/", 1)[0]
        self.failed = 0  # job pages that didn't answer, this pull
        # your own filters, from the query on the link (see parse_filters)
        self.search = ""
        self.chosen: dict[str, list[str]] = {}
        for key, value in parse_qsl(urlparse(org["uri"]).query):
            if key == "q":
                self.search = value
            else:
                self.chosen.setdefault(key, []).append(value)
        self.facets: Raw = {}  # whatever _first_page settles on

    def _headers(self) -> dict[str, str]:
        return {
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36",
            "Origin": self.host,
            "Referer": self.job_base,
            "Accept-Language": "en-US",
        }

    async def _page(
        self, client: httpx.AsyncClient, offset: int, facets: Raw | None = None
    ) -> Raw:
        async with self.gate:
            r = await net.post(
                client,
                self.portal,
                headers=self._headers(),
                json={
                    "appliedFacets": self.facets if facets is None else facets,
                    "limit": LIMIT,
                    "offset": offset,
                    "searchText": self.search,
                },
            )
        return r.json()

    async def _detail(self, client: httpx.AsyncClient, path: str) -> Raw:
        """One job's own page, for the places the list leaves out."""
        async with self.gate:
            r = await net.get(client, f"{self.api_base}{path}", headers=self._headers())
        return r.json()["jobPostingInfo"]

    async def _postings(self, client: httpx.AsyncClient, offset: int) -> list[Raw]:
        return (await self._page(client, offset))["jobPostings"]

    async def _workplaces(
        self, client: httpx.AsyncClient, first: Raw
    ) -> dict[str, str]:
        """{externalPath: "Remote" / "Hybrid" / "Onsite"}. Many boards leave the
        remote type off the list and only offer it as a filter, so the list is read
        once more per remote type. A type that fails is skipped; the titles and
        locations still get read by cleanup."""

        async def read(value: Raw) -> dict[str, str]:
            mode = places.workplace(value.get("descriptor") or "")
            # a type you filtered out under Advanced stays out
            chosen = self.chosen.get("remoteType")
            if not mode or (chosen and value["id"] not in chosen):
                return {}
            facets = {**self.facets, "remoteType": [value["id"]]}
            try:
                pages = await asyncio.gather(
                    *(
                        self._page(client, offset, facets)
                        for offset in range(0, value["count"], LIMIT)
                    )
                )
                return {
                    raw["externalPath"]: mode
                    for page in pages
                    for raw in page["jobPostings"]
                    if raw.get("externalPath")
                }
            except (httpx.HTTPError, KeyError, ValueError) as e:
                print(f"{self.org['name']}: couldn't read the {mode} jobs ({e!r})")
                return {}

        found = await asyncio.gather(
            *(
                read(value)
                for facet in first.get("facets") or []
                if facet.get("facetParameter") == "remoteType"
                for value in facet.get("values") or []
            )
        )
        return {path: mode for one in found for path, mode in one.items()}

    async def _first_page(self, client: httpx.AsyncClient) -> Raw:
        """Page 0 with the first country filter the board accepts, else with none.
        Your own filters are always sent, so a board that rejects them fails rather
        than quietly returning everything."""
        picked_country = {"Country", "locationCountry"} & self.chosen.keys()
        for us in [] if picked_country else US_FACETS:
            self.facets = {**us, **self.chosen}
            try:
                return await self._page(client, 0)
            except httpx.HTTPStatusError as e:
                if e.response.status_code != 400:
                    raise
        self.facets = self.chosen  # try again with no country filter of ours
        return await self._page(client, 0)

    async def count(self, client: httpx.AsyncClient) -> int:
        """How many jobs the board lists with these filters."""
        return (await self._first_page(client))["total"]

    async def fetch_jobs(
        self, client: httpx.AsyncClient, known: Set[str]
    ) -> list[RawJob]:
        """Every posting: page 0 says how many there are, the rest are read together."""
        first = await self._first_page(client)
        rest = await net.gather_lists(
            self._postings(client, offset)
            for offset in range(LIMIT, first["total"], LIMIT)
        )
        postings = [
            raw for raw in first["jobPostings"] + rest if raw.get("externalPath")
        ]
        # only ask by remote type if the list itself doesn't say
        if not all(raw.get("remoteType") for raw in postings):
            modes = await self._workplaces(client, first)
            for raw in postings:
                if not raw.get("remoteType"):
                    raw["remoteType"] = modes.get(raw["externalPath"], "")
        self.failed = 0
        jobs = await asyncio.gather(
            *(self._job(client, raw, known) for raw in postings)
        )
        if self.failed:
            print(
                f"{self.org['name']}: {self.failed} jobs left out because their page "
                "failed, the next refresh tries them again"
            )
        return [job for job in jobs if job]

    async def _job(
        self, client: httpx.AsyncClient, raw: Raw, known: Set[str]
    ) -> RawJob | None:
        """The job. When the list only says '2 Locations', the places come from the
        job's own page. That costs a request per job, so it is done only for jobs we
        don't have yet: one we already hold is left out (a refresh keeps its saved
        places) and a full pull reads them all again. None if the page failed; the
        job isn't saved, so it counts as new again on the next refresh."""
        job = self._parse(raw)
        if not _SEVERAL.fullmatch((raw.get("locationsText") or "").strip()):
            return job
        if job.role_id in known:
            return None
        try:
            info = await self._detail(client, raw["externalPath"])
        except httpx.HTTPError, KeyError, ValueError:
            self.failed += 1
            return None
        found = [
            p
            for loc in [info.get("location"), *(info.get("additionalLocations") or [])]
            for p in split_locations(loc)
        ]
        return self.job(
            job.role_id,
            job.title,
            job.url,
            found or job.locations,
            job.posted,
            job.workplace,
        )

    def _parse(self, raw: Raw) -> RawJob:
        path = raw["externalPath"]
        fields = raw.get("bulletFields") or []  # [job id, location, ...]
        # Without locationsText, every field after the id is a location, kept whole
        # ('Boston, 888 Boylston, Corp' is one place with commas in it).
        places = split_locations(raw.get("locationsText")) or [
            f.strip() for f in fields[1:] if f and f.strip()
        ]
        return self.job(
            fields[0] if fields else path,
            raw["title"],
            f"{self.job_base}{path}",
            places,
            posted_date(raw.get("postedOn")),
            raw.get("remoteType") or "",
        )

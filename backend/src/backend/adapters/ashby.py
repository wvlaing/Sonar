from collections.abc import Set

import httpx

from backend.adapters._base import Adapter, board_name
from backend.models import RawJob
from backend.utils import net
from backend.utils.dates import parse_posted

BASE_URL = "https://api.ashbyhq.com/posting-api/job-board"


class Ashby(Adapter):
    async def fetch_jobs(
        self, client: httpx.AsyncClient, known: Set[str]
    ) -> list[RawJob]:
        r: httpx.Response = await net.get(
            client, f"{BASE_URL}/{board_name(self.org['uri'], 'ashby')}"
        )
        return [
            self.job(
                raw["id"],
                raw["title"],
                raw.get("jobUrl"),
                [
                    raw.get("location"),
                    *(s["location"] for s in raw.get("secondaryLocations") or []),
                ],
                parse_posted(raw.get("publishedAt")),
                workplace=raw.get("workplaceType") or "",
            )
            for raw in r.json()["jobs"]
            if raw.get("isListed", True)
        ]

"""Adding a company from the Orgs tab: test the link first, then save what the test
found."""

from urllib.parse import urlparse

import httpx

from backend import database
from backend.adapters._base import board_name
from backend.models import Org
from backend.pipeline.detect import APIS, BOARDS, detect


class AddError(ValueError):
    """The message is shown on the page."""


def test(name: str, url: str) -> tuple[str, str]:
    """Work out how to read the company's jobs: (ats, address to save). Nothing is
    saved. The name helps when the link alone doesn't say which ATS it is."""
    name, url = name.strip(), url.strip()
    if not name or not url:
        raise AddError("Fill in both a name and a link")
    if not (found := detect(url, name)):
        raise AddError(f"Don't know how to read {urlparse(url).hostname or url!r} yet")
    ats, uri = found
    if ats in APIS:  # these can cheaply be asked whether the board exists
        try:
            api = APIS[ats].format(board_name(uri, ats))
            httpx.get(api, timeout=15).raise_for_status()
        except ValueError as e:
            raise AddError(str(e)) from e
        except httpx.HTTPError as e:
            raise AddError(f"Found {ats}, but its job list didn't answer") from e
    return ats, uri


def add(name: str, ats: str, uri: str) -> str:
    """Save a tested company and return the line the page shows. Its jobs arrive with
    the next refresh."""
    name = name.strip()
    if not name:
        raise AddError("Name is empty")
    if ats not in BOARDS:
        raise AddError(f"Unknown ATS {ats!r}")
    if name.casefold() in {o["name"].casefold() for o in database.load_orgs()}:
        raise AddError(f"{name} is already there")
    database.add_org(
        Org(name=name, ats=ats, uri=uri, enabled=True, default_workplace="")
    )
    return f"Added {name} ({ats}). Its jobs arrive with the next refresh."

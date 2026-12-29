"""Step 2: jobs_raw -> jobs_clean.

First, jobs older than MAX_AGE_KEPT_DAYS (config.py) are deleted from jobs_raw. Then
jobs_clean is rebuilt from what is left, so it loses them too.

Then it tidies titles and locations and throws out what nobody here wants: outside the US,
contract/temporary, part-time, language-specific, intern/new grad. Sales territories
move from the title to the location (utils/regions.py). Personal
preferences belong in the page's filters (later), not here.
"""

import re

from backend import config, database
from backend.models import CleanJob, RawJob
from backend.utils import places, regions
from backend.utils.dates import days_ago

# why a job is thrown out (see `explain`)
NON_US = "non_us"
JUNK = "junk"

# --- what gets thrown out (matched against the original title) ---------------
JUNK_TITLES = {
    "contract": r"\bcontractor\b|\bcontract\b(?!s|[\s-]+(?:manage|special|analyst|admin"
    r"|negotia|attorney|counsel|lifecycle|review|operations|coordinat|compliance))",
    "temporary": r"\btemporary\b|\btemp\b|\bseasonal\b|\bfixed[\s-]term\b",
    "part-time": r"\bpart[\s-]?time\b|\b[1-3]\d\+?[\s-]*(?:hours\b|hrs\b|hour[\s-]+(?:per[\s-]+)?week)",
    "language": r"\bbilingual\b|\bspanish\b|\b(?:portuguese|french|german|italian|dutch|mandarin"
    r"|cantonese|japanese|korean|arabic|hindi|polish|hebrew)[\s-]*speak(?:ing|er)\b",
    "intern / new grad": r"\bintern(?:s|ship)?\b|\bco-op\b|\bapprentice(?:ship)?\b|\bundergrad"
    r"|\b(?:recent|new|university|college)[\s-]+grad(?:uate)?s?\b|\bgraduate program",
}
_JUNK = {why: re.compile(p, re.I) for why, p in JUNK_TITLES.items()}

# A title naming one of these is abroad, unless the locations say it's in the US.
_ABROAD_TITLE = re.compile(
    r"\b(?:india|bangalore|bengaluru|hyderabad|pune|gurgaon|gurugram|noida|chennai|mumbai)\b",
    re.I,
)

# --- title tidying -----------------------------------------------------------
_MODE = (
    r"(?:fully[\s-]+)?(?:remote|hybrid|on-?site|in[\s-]?office|work[\s-]from[\s-]home|wfh"
    rf"|{places.VIRTUAL})"
)
_MODE_RE = re.compile(rf"\b{_MODE}\b", re.I)
# words that may sit next to a work mode without meaning anything
_FILLER = re.compile(
    r"\b(?:us|usa|u\.s\.|united states|only|position|role|based|eligible|opportunity"
    r"|work|schedule|or|and|in|\d+\s*days?(?:\s*(?:a|per)\s*week)?)\b",
    re.I,
)
_BRACKETS = re.compile(r"\s*[(\[]([^()\[\]]*)[)\]]")
_SEPARATOR = re.compile(r"(\s+[-\u2013\u2014|]\s+|\s*\|\s*|\s*,\s+)")


# a work mode left on the end with no real separator: "Rep Remote", "Rep - Remote/Virtual"
_END_WORD = rf"(?:fully remote|remote|hybrid|on-?site|{places.VIRTUAL})"
_END_MODE = rf"\s+-?\s*\b{_END_WORD}(?:\s*/\s*{_END_WORD})*$"


_NOTE_SPLIT = re.compile(r"\s+[-\u2013\u2014]\s+|[/;&|\u2013\u2014]")


def _note_places(text: str, dash_ok: bool = True) -> list[str] | None:
    """What a note in a title (the inside of a bracket, or a piece between dashes)
    names, when it holds nothing but a work mode and/or places; None if it holds
    anything else ('Hybrid Cloud', 'Sales').
    'Hybrid, Austin TX' -> ['Austin TX'], 'Seattle' -> ['Seattle'], 'Hybrid' -> [].
    A note with no work mode is a place note, and those must name a real place;
    `dash_ok` False leaves them alone (the piece after a comma is too often a
    title, 'Manager, Reading')."""
    has_mode = bool(_MODE_RE.search(text))
    rest = _FILLER.sub("/", _MODE_RE.sub("/", text))
    found = [p for p in (x.strip(" .:+,") for x in _NOTE_SPLIT.split(rest)) if p]
    if not all(
        places.is_known_place(q)
        for p in found
        for q in (x.strip(" .:+") for x in p.split(","))
        if q
    ):
        return None
    if not has_mode and (
        not dash_ok or not found or (len(found) == 1 and len(found[0]) == 2)
    ):
        return None  # a lone "PA" or "OK" is as likely a job as a state
    return found


def _is_state(text: str) -> bool:
    """A two-letter state code in capitals, as in 'Seattle, WA'."""
    return text.strip(" .") in places.CODE_TO_NAME


def _tidy_title(title: str) -> tuple[str, list[str]]:
    """The title without its work mode and place notes, and those places.
    'Analyst (Hybrid)' / 'Remote - Analyst' / 'Analyst | Onsite' -> 'Analyst';
    'garbage man (Seattle)' -> 'garbage man', ['Seattle']"""
    found: list[str] = []

    def take(note: str, dash_ok: bool = True) -> bool:
        if (noted := _note_places(note, dash_ok)) is None:
            return False
        found.extend(noted)
        return True

    text = _BRACKETS.sub(lambda m: "" if take(m[1]) else m[0], title)
    parts = _SEPARATOR.split(text)  # [text, separator, text, ...]
    # drop notes from the two ends only, never out of the middle of a name
    while len(parts) > 1:
        # "Analyst - Seattle, WA" splits at the comma; put the place back together
        if (
            len(parts) >= 5
            and parts[-2].strip() == ","
            and _is_state(parts[-1])
            and take(f"{parts[-3]}, {parts[-1].strip()}")
        ):
            del parts[-4:]
            continue
        if not take(parts[-1], parts[-2].strip() != ","):
            break
        del parts[-2:]
    while len(parts) > 1:
        if (
            len(parts) >= 5
            and parts[1].strip() == ","
            and _is_state(parts[2])
            and take(f"{parts[0]}, {parts[2].strip()}")
        ):
            del parts[:4]
            continue
        if not take(parts[0], parts[1].strip() != ","):
            break
        del parts[:2]
    text = "".join(parts)
    text = re.sub(
        rf"^{_MODE}\s*:\s*|{_END_MODE}",
        "",
        text,
        flags=re.I,
    )
    text = " ".join(text.split()).strip(" -|,:")
    return (text, found) if text else (title, [])


def clean_job(job: RawJob, org_declares: bool = False) -> CleanJob | None:
    """The cleaned job, or None to throw it out. `org_declares`: some job from this
    company has a workplace from the ATS, see `declaring_orgs`."""
    return explain(job, org_declares)[0]


def explain(
    job: RawJob, org_declares: bool = False
) -> tuple[CleanJob | None, str, str]:
    """clean_job, plus why a thrown-out job went: (job, kind, reason). `kind` is
    NON_US or JUNK for a thrown-out job and "" for one that stays."""
    for why, rx in _JUNK.items():
        if rx.search(job.title):
            return None, JUNK, f"title looks {why}"

    title, title_places = _tidy_title(job.title)
    title, territories = regions.strip_title(title)
    if territories:  # a note that sat before the territory is at the end now
        title, more_places = _tidy_title(title)
        title_places += more_places
    # a place named in the title ("Analyst (Seattle)") joins the job's locations
    found = places.normalize_locations(
        [*job.locations, *title_places], f"{job.title} {job.workplace}"
    )
    in_us = [p for p in found.places if not places.is_non_us(p)]
    if found.places and not in_us:
        return None, NON_US, f"every location is outside the US: {found.places}"
    confirmed_us = any(
        p.endswith(places.US) or places.is_country_wide_us(p) for p in in_us
    )
    if _ABROAD_TITLE.search(job.title) and not confirmed_us:
        return None, NON_US, "title names an Indian city and no location says US"

    cleaned = _build(job, title, in_us, found.workplace, org_declares)
    # after _build, so naming a territory never changes the guessed workplace
    cleaned.places = regions.apply(
        cleaned.places, territories | regions.from_locations(job.locations)
    )
    return cleaned, "", ""


def declaring_orgs(jobs: list[RawJob]) -> set[str]:
    """Companies with at least one job whose ATS data states Remote / Hybrid / Onsite.
    Only job.workplace counts here; a mode parsed out of a title or location doesn't."""
    return {job.org_name for job in jobs if places.workplace(job.workplace)}


def _build(
    job: RawJob,
    title: str,
    in_us: list[str],
    found_mode: str,
    org_declares: bool = False,
) -> CleanJob:
    # ATS data first, then what the title/locations say. A job with neither is "Omitted"
    # if its company states it on other jobs (so we know it matters), else left blank.
    mode = places.workplace(job.workplace) or found_mode
    # "US" / "United States" and nothing more specific counts as remote
    if not mode and in_us and all(places.is_country_wide_us(p) for p in in_us):
        mode = "Remote"
    if not mode and org_declares:
        mode = places.OMITTED
    return CleanJob(
        ats=job.ats,
        org_name=job.org_name,
        role_id=job.role_id,
        title=title,
        posted=job.posted,  # jobs from jobs_raw always have both times; CleanJob
        seen=job.seen,  # turns them into Eastern
        url=job.url,
        places=in_us,
        workplace=mode,
    )


def rebuild() -> int:
    """Step 1: drop jobs older than MAX_AGE_KEPT_DAYS from jobs_raw. Step 2: redo
    jobs_clean from what is left, so rule changes reach old jobs too and the dropped
    ones are gone from clean as well. Returns how many clean jobs there are.

    Known flaw (see README.MD): nothing remembers a dropped job, so one that its board
    refreshes and re-dates comes back as new on the next pull. Accepted."""
    dropped = database.prune_older_than(days_ago(config.MAX_AGE_KEPT_DAYS))
    if dropped:
        print(f"Dropped {dropped} jobs older than {config.MAX_AGE_KEPT_DAYS} days")
    raw = database.load_raw()
    declaring = declaring_orgs(raw)
    jobs = [c for job in raw if (c := clean_job(job, job.org_name in declaring))]
    database.replace_clean(jobs)
    return len(jobs)

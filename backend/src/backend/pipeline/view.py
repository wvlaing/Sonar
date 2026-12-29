"""Step 3: jobs_clean + your filters -> what the page shows.

The filters live in the filters table and are edited on the page's Filters tab.
Each has an `applies_to`: '' for every company, or one org's name. A company's own
filters add to the ones for every company.

Results are remembered per company, under a key made of what they depend on: the
company's jobs, its filters, the "days shown" setting and today's date. A company is
only worked out again when its key changes, so editing one company's filters leaves
the others alone.
"""

from collections.abc import Callable, Hashable, Iterable
from dataclasses import dataclass, replace
from datetime import date
from functools import partial

from backend import database
from backend.models import CleanJob
from backend.pipeline import clean, settings
from backend.utils.dates import to_eastern, to_utc, today

ALL = "All Companies"  # what the page calls the filters for every company
KINDS = ("title", "exact", "location")  # also the order the page lists them in


class FilterError(ValueError):
    """A bad edit; the message is shown on the page."""


def _norm(s: str) -> str:
    return " ".join(s.casefold().split())


@dataclass(frozen=True, slots=True)
class Rules:
    """What one company's jobs are judged by."""

    locations: frozenset[str] = frozenset()  # normalized places to drop
    words: tuple[str, ...] = ()  # casefolded; any one in a title drops the job
    titles: frozenset[str] = frozenset()  # normalized whole titles to drop


@dataclass(frozen=True, slots=True)
class Filters:
    default: Rules
    by_org: dict[str, Rules]  # keyed by normalized org name

    def for_org(self, name: str) -> Rules:
        return self.by_org.get(_norm(name), self.default)


def _rules(rows: Iterable[tuple[str, str, str]]) -> Rules:
    rows = list(rows)
    return Rules(
        locations=frozenset(_norm(k) for _, kind, k in rows if kind == "location"),
        words=tuple(
            sorted(k.casefold() for _, kind, k in rows if kind == "title" and k.strip())
        ),
        titles=frozenset(_norm(k) for _, kind, k in rows if kind == "exact"),
    )


def load_filters() -> Filters:
    rows = database.load_filters()
    everyone = [r for r in rows if not r[0]]
    # by normalized name, so "Acme" and "acme" filters both count
    names = {_norm(r[0]) for r in rows if r[0]}
    by_org = {
        name: _rules([*everyone, *(r for r in rows if _norm(r[0]) == name)])
        for name in names
    }
    return Filters(_rules(everyone), by_org)


def age_days(job: CleanJob) -> int:
    return (today() - job.posted.date()).days  # clean times are already Eastern


def apply_rules(job: CleanJob, rules: Rules) -> CleanJob | None:
    """The job as it should be shown, its places trimmed to the ones worth showing,
    or None if a filter drops it. `job` itself is left alone."""
    places = [p for p in job.places if _norm(p) not in rules.locations]
    if job.places and not places:
        return None
    if {_norm(job.title), _norm(job.original_title)} & rules.titles:
        return None
    # the original title, so a filter like "(Hybrid)" still works after tidying
    titles = (
        (job.original_title or job.title).casefold(),
        job.title.casefold(),  # the page's X button saves this tidied form
    )
    if any(word in t for word in rules.words for t in titles):
        return None
    return job if len(places) == len(job.places) else replace(job, places=places)


@dataclass(slots=True)
class Tally:
    """Where one company's saved jobs went. The four parts add up to `found`."""

    found: int = 0  # every job in jobs_raw
    too_old: int = 0  # posted more than the "days shown" setting ago
    non_us: int = 0  # cleanup: every location (or the title) is outside the US
    filtered: int = 0  # cleanup's junk titles (contract, intern...) plus your filters
    eligible: int = 0  # what the Jobs tab can show


@dataclass(frozen=True, slots=True)
class _Shown:
    """One company's clean jobs after your filters."""

    jobs: list[CleanJob]
    excluded: int  # recent enough, but dropped by a filter


# one saved job after cleanup: (day posted, the clean job or None, why it was dropped)
type _Cleaned = tuple[date, CleanJob | None, str]
type _Cache[V] = dict[str, tuple[Hashable, V]]  # {org name: (key, value)}

_shown_cache: _Cache[_Shown] = {}
_cleanup_cache: _Cache[list[_Cleaned]] = {}
_tally_cache: _Cache[Tally] = {}


def _cached[V](cache: _Cache[V], org: str, key: Hashable, build: Callable[[], V]) -> V:
    """The remembered value for `org`, built again only if `key` has changed."""
    hit = cache.get(org)
    if hit is None or hit[0] != key:
        hit = cache[org] = (key, build())
    return hit[1]


def _filter_org(org: str, _version: int, rules: Rules, max_age_days: int) -> _Shown:
    recent = [j for j in database.load_clean_for(org) if age_days(j) <= max_age_days]
    jobs = [shown for j in recent if (shown := apply_rules(j, rules))]
    return _Shown(jobs, len(recent) - len(jobs))


def _per_org[V](
    cache: _Cache[V], build: Callable[[str, int, Rules, int], V]
) -> dict[str, V]:
    """{org name: build(org, version, rules, max_age_days)} for every company with
    jobs, only calling `build` for the ones whose key has changed."""
    filters = load_filters()
    max_age = settings.days_shown()
    day = today()
    out = {}
    for org, version in database.job_versions().items():
        rules = filters.for_org(org)
        key = (version, rules, max_age, day)
        out[org] = _cached(
            cache, org, key, partial(build, org, version, rules, max_age)
        )
    return out


def _shown_by_org() -> dict[str, _Shown]:
    return _per_org(_shown_cache, _filter_org)


def _switched_off() -> set[str]:
    return {o["name"] for o in database.load_orgs() if not o["enabled"]}


def load_view(include_hidden: bool = False) -> list[CleanJob]:
    """The jobs to show, newest first. include_hidden keeps switched-off companies."""
    hidden = set() if include_hidden else _switched_off()
    kept = [
        j
        for org, shown in _shown_by_org().items()
        if org not in hidden
        for j in shown.jobs
    ]
    # Newest first. Jobs posted on the same day (the page only shows the day) go by
    # when we first saw them, then by the exact posted time. The ids at the end only
    # make the order the same on every load, so pages don't shuffle.
    kept.sort(
        key=lambda j: (j.posted, j.seen, j.org_name, j.role_id),
        reverse=True,
    )
    return kept


def excluded_count() -> int:
    """How many jobs your filters are keeping off the Jobs tab right now."""
    hidden = _switched_off()
    return sum(s.excluded for org, s in _shown_by_org().items() if org not in hidden)


def _clean_org(org: str) -> list[_Cleaned]:
    """Cleanup for one company's saved jobs. The slow part of a tally, and it doesn't
    depend on your filters."""
    raw = database.load_raw_for(org)
    declares = org in clean.declaring_orgs(raw)
    out = []
    for job in raw:
        assert job.posted is not None  # jobs from jobs_raw always have a posted time
        cleaned, kind, _ = clean.explain(job, declares)
        if cleaned:
            cleaned.original_title = job.title  # as load_clean_for sets it
        out.append((to_eastern(to_utc(job.posted)).date(), cleaned, kind))
    return out


def _tally_org(org: str, version: int, rules: Rules, max_age_days: int) -> Tally:
    t = Tally()
    jobs = _cached(_cleanup_cache, org, version, partial(_clean_org, org))
    for posted, job, kind in jobs:
        t.found += 1
        if (today() - posted).days > max_age_days:  # same count as `age_days`
            t.too_old += 1
        elif job is None and kind == clean.NON_US:
            t.non_us += 1
        elif job and apply_rules(job, rules):
            t.eligible += 1
        else:
            t.filtered += 1
    return t


def tally_by_org() -> dict[str, Tally]:
    """Run every saved job through the same steps as the Jobs tab and count where it
    stops. A job is counted once, at the first step that removes it, in this order:
    too old, outside the US, filtered out. So the columns add up."""
    return _per_org(_tally_cache, _tally_org)


def filter_rows(org_names: Iterable[str]) -> dict[str, object]:
    """The filters as flat rows for the Filters table: every company first, then
    each org alphabetically. `companies` is every name "Applies to" can take, and
    `unused` is the ones not in orgs, so their filters do nothing."""
    org_names = list(org_names)
    rows = database.load_filters()
    # one line per company; the spelling in orgs wins
    names = {_norm(n): n for n in [*(r[0] for r in rows if r[0]), *org_names]}
    order = sorted(names.values(), key=str.casefold)
    table = [
        {"applies_to": who or ALL, "type": kind, "keyword": word}
        for who in ["", *order]
        for kind in KINDS
        for word in sorted(
            (r[2] for r in rows if _norm(r[0]) == _norm(who) and r[1] == kind),
            key=lambda w: (w.strip().casefold(), w),
        )
    ]
    known = {_norm(n) for n in org_names}
    unused = [n for n in order if _norm(n) not in known]
    return {"rows": table, "companies": order, "unused": unused}


def edit_filter(action: str, applies_to: str, kind: str, keyword: str) -> None:
    """Add or delete one filter. Raises FilterError if the edit makes no sense.
    `applies_to` needn't be in orgs: a filter can outlive its company."""
    if kind not in KINDS:
        raise FilterError(f"Unknown type {kind!r}")
    if action not in {"add", "delete"}:
        raise FilterError(f"Unknown action {action!r}")
    if not keyword.strip():  # (not stripped: " Speaking" is a real filter)
        raise FilterError("Keyword is empty")

    who = "" if _norm(applies_to) in {_norm(ALL), "global"} else applies_to

    if action == "add":
        if not database.add_filter(who, kind, keyword):
            raise FilterError("That filter is already there")
    elif not database.remove_filter(who, kind, keyword):
        raise FilterError("That filter is no longer there")

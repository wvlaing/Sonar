"""Sales territories ("West", "Midwest", "Pacific Time"): taken out of job titles and
locations, and shown as "United States (East / Central)". clean.py uses this.

Edit BUCKETS to change which label a word lands in.
"""

import re
from collections.abc import Iterable

from backend.utils import places

# label -> the words that mean it. The order here is the order labels are shown in.
BUCKETS = {
    "East": ("east", "northeast", "southeast", "new england"),
    "Central": ("central", "midwest", "north central", "south central"),
    "Mountain": ("mountain", "mountain west"),
    "West": ("west", "northwest", "southwest", "pacific", "pacific northwest",
             "pacific southwest", "pacific nw", "pacific sw"),
    "North": ("north",),
    "South": ("south",),
}  # fmt: skip
_ZONES = {"ET": "East", "CT": "Central", "MT": "Mountain", "PT": "West"}


def _squash(word: str) -> str:
    """'Mid-West' / 'midwest' -> 'midwest'."""
    return re.sub(r"[\s-]", "", word.lower())


_LABEL = {_squash(w): label for label, words in BUCKETS.items() for w in words}


def _words(words: Iterable[str]) -> str:
    """A pattern for any of them, longest first, so 'North Central' beats 'North'."""
    pats = []
    for w in sorted(words, key=len, reverse=True):
        w = re.sub(r"^(north|south|mid)(east|west)$", r"\1[\\s-]?\2", w)
        pats.append(w.replace(" ", r"[\s-]"))
    return "|".join(pats)


_ALL_WORDS = [w for words in BUCKETS.values() for w in words]
_DIR = rf"\b(?:{_words(_ALL_WORDS)})(?:ern)?\b"
# words that are too often part of a name ("Stone Mountain") to strip without a
# separator or bracket around them
_STRICT = _words(
    w for w in _ALL_WORDS if w not in {"north", "south", "mountain", "pacific"}
)
_PREFIX = (
    r"(?:\b(?:US|U\.S\.|AMER|Americas|United States)(?![a-z])[\s\-\u2013\u2014]*)?"
)
_ONE = rf"{_DIR}(?:\s+coast\b)?"
_MORE = rf"(?:\s*(?:/|&|,|\band\b|\bor\b)\s*(?:US\s+)?{_ONE})*"
_TAIL = r"(?:\s+(?:region|territory|market|accounts|time(?:\s*zone)?)\b)?"
_PHRASE = rf"{_PREFIX}{_ONE}{_MORE}{_TAIL}"

_WORD_RE = re.compile(_DIR, re.I)
_PHRASE_RE = re.compile(_PHRASE, re.I)
_FILLER_RE = re.compile(
    r"\b(?:remote(?:ly)?|virtual(?:ly)?|hybrid|on-?site|US|U\.S\.|AMER|Americas|United States|only|or|and)\b"
    r"|[\s,/&|:.\-\u2013\u2014]",
    re.I,
)
_BRACKET_RE = re.compile(r"\s*[(\[]([^()\[\]]*)[)\]]")

_DASH = r"(?:\s+[-\u2013\u2014]\s*|\s*[-\u2013\u2014]\s+)"
_SEP = rf"(?:{_DASH}|\s*[|,:]\s*)"
_END = rf"(?=\s*(?:$|[|,(\[]|{_DASH}))"
# words a direction can follow without being a territory ("Business Central")
_NOT_AFTER = "".join(
    rf"(?<!\b{w})"
    for w in ("business", "employee", "artifact", "key", "middle", "far",
              "canada", "emea", "apac", "asia", "europe", "uk", "dach", "of")
)  # fmt: skip

_TITLE_RULES = [
    re.compile(p, re.I)
    for p in (
        rf"{_SEP}{_PHRASE}{_END}",  # "Analyst - US West", "Analyst, Midwest"
        rf"^{_PHRASE}{_SEP}",  # "West - Analyst"
        # "Architect - East Enterprise team" (the separator stays)
        rf"(?:(?<=[-\u2013\u2014,|] ))(?:{_PHRASE})\s+(?=(?:enterprise|smb|majors|sled|"
        r"mid[\s-]?market|public sector)\b)",
        # "Enterprise West", "Architect-North Central"
        rf"{_NOT_AFTER}[\s-]+{_PREFIX}\b(?:{_STRICT})(?:ern)?\b{_MORE}{_TAIL}{_END}",
    )
]


def _labels(text: str) -> set[str]:
    return {
        _LABEL.get(_squash(w)) or _LABEL[_squash(w.lower().removesuffix("ern"))]
        for w in _WORD_RE.findall(text)
    }


def _only_territory(text: str) -> bool:
    """Nothing in `text` but territories, work modes and 'US'."""
    return bool(
        _WORD_RE.search(text) and _PHRASE_RE.search(text)
    ) and not _FILLER_RE.sub("", _PHRASE_RE.sub(" ", text))


def strip_title(title: str) -> tuple[str, set[str]]:
    """'Account Executive (East/Central)' -> ('Account Executive', {'East', 'Central'})"""
    if not _WORD_RE.search(title):  # most titles; skips the slower rules
        return title, set()
    found: set[str] = set()

    def drop(m: re.Match[str]) -> str:
        found.update(_labels(m[0]))
        return ""

    text = _BRACKET_RE.sub(lambda m: drop(m) if _only_territory(m[1]) else m[0], title)
    for rule in _TITLE_RULES:
        text = rule.sub(drop, text)
    text = " ".join(text.split()).strip(" -\u2013\u2014|,:")
    return (text, found) if text else (title, set())


def from_locations(raw: Iterable[str]) -> set[str]:
    """The territories a job's raw locations name. Read from the raw text because a
    remote job's places are collapsed to plain 'United States'."""
    found: set[str] = set()
    for chunk in (c for loc in raw for c in loc.split(";")):
        parts = [p.strip() for p in chunk.split(",")]
        if any(places._state(p) for p in parts):  # "West, TX" is a town
            continue
        for part in (p for x in parts for p in re.split(r"\s*[/|]\s*|\s+-\s+", x)):
            if _only_territory(part):
                found |= _labels(part)
    return found


def apply(job_places: list[str], found: set[str]) -> list[str]:
    """Fold territories into one 'United States (East / West)' entry. Real cities
    stay as they are; a territory from the title adds nothing next to them."""
    found = set(found)
    others: list[str] = []
    country_wide = False
    for place in job_places:
        head = place.removesuffix(f", {places.US}")
        zones = place.removeprefix(places.US).split()
        if place == places.US:
            country_wide = True
        elif places.is_country_wide_us(place) and all(z in _ZONES for z in zones):
            found.update(_ZONES[z] for z in zones)
            country_wide = True
        elif _only_territory(head):
            found |= _labels(head)
            country_wide = True
        else:
            others.append(place)
    if not found:
        return job_places
    if others and not country_wide:
        return others
    label = " / ".join(name for name in BUCKETS if name in found)
    return [f"{places.US} ({label})", *others]

"""Splits an Act or a set of regulations into passages by section (docs/todo.md, M.06).

passages.py splits Marathi GRs at their headings; an Act is numbered sections instead
("63. Matters to be provided for by the Corporation.— ..."), and regulations are numbered
in levels ("6.2.1 ..."). A passage never crosses a section, and its section reads
"Section 63: Matters to be provided for...", so a citation names it. The contents list at
the front is left out: it repeats every heading and says nothing.
"""
import re
from collections.abc import Iterator

from passages import Block, Line, MAX_CHARS, TARGET_CHARS, Passage, _join_blocks, _lines, _split_big

_ENACTED = re.compile(r"\bit\s+(?:is\s+)?(?:hereby\s+)?enacted\b", re.I)
_LONE_NUMBER = re.compile(r"^(?:\d{1,3}\[)?\d{1,3}(?:[A-Z]{1,3}|(?:\.\d{1,2}){1,3})?\.?[\s*#]*$")
_SECTION = re.compile(r"^(?:\d{1,3}\[)?(?P<n>\d{1,3})(?P<letter>[A-Z]{0,3})\.\s*(?P<rest>\S.*)$")
_REGULATION = re.compile(r"^(?P<n>\d{1,2}(?:\.\d{1,2}){1,3})\.?[\s*#]+(?P<rest>[A-Z(].*)$")
_TITLE = re.compile(r"^(?P<title>[^—–]{3,220}?)\s*\.?\s*(?:[—–]|\.\s*-|:-|:—)")
_PART = re.compile(r"^(?:\d{1,3}\[)?(?:(?:THE\s+)?(?:FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH)?\s*SCHEDULE\b|APPENDIX\b|ANNEXURE\b).{0,60}$")
_SUB = re.compile(r"^(?:\d{1,3}\[)?\((?:\d{1,3}[A-Z]?|[a-z]{1,3}|[ivx]{1,5})\)\s*\S")
_LEADERS = re.compile(r"[.\-–_]{6,}\s*\d*\s*$")  # "Definitions ........ 12": a contents line
_FOOTNOTE = re.compile(r"^\d{1,3}\.?\s+(?:Ins\.|Subs\.|Added|Deleted|Omitted|These|This|The words?|Clauses?|Sub-sections?|Sections?)\b.*\b(?:Mah\.|Act|Bom\.|ibid|Schedule|w\.e\.f)", re.I)
LONGEST_GAP = 25  # section numbers may skip repealed sections, but not more than this


def _joined(lines: list[Line | None]) -> list[Line | None]:
    """A number printed on its own line goes back in front of its text."""
    out: list[Line | None] = []
    for line in lines:
        previous = next((x for x in reversed(out[-2:]) if x), None)
        # A bare number is a table's cell or a contents page number, never a section's ("63.", "6.2.1").
        if line and previous and _LONE_NUMBER.match(previous.text) and not previous.text.isdigit() and previous.page == line.page:
            while out[-1] is not previous:
                out.pop()
            out[-1] = Line(line.page, f"{previous.text} {line.text}")
        else:
            out.append(line)
    return out


def _headings(lines: list[Line | None]) -> Iterator[tuple[int, str]]:
    """(line index, section label), in order. Numbers must keep rising, so a footnote's or a
    list item's number is not taken for a section's."""
    texts = [line.text if line else "" for line in lines]
    regulations = [(i, m) for i, t in enumerate(texts) if (m := _REGULATION.match(t)) and not _LEADERS.search(t)]
    found: list[tuple[int, tuple[int, str], str, str | None]] = []
    for i, text in enumerate(texts):
        m = _SECTION.match(text)
        if not m or _FOOTNOTE.match(text):
            continue
        following = " ".join([m["rest"], *texts[i + 1:i + 4]])
        found.append((i, (int(m["n"]), m["letter"]), f"{m['n']}{m['letter']}", _title(following)))
    titled = [f for f in found if f[3]]
    if len(regulations) > max(40, len(titled)):
        yield from ((i, f"Regulation {m['n']}: {_short(m['rest'])}") for i, m in _regulation_run(regulations))
        return
    if len(titled) < 8:  # an Act printed without section titles (the RTI Act)
        yield from ((i, f"Section {name}") for i, _, name, _ in _rising(found, (0, "")))
        return
    kept = list(_rising(titled, (0, "")))
    for n, (i, number, name, title) in enumerate(kept):
        yield i, f"Section {name}: {_short(title)}"
        # Sections in between whose title was not recognised, e.g. printed with no dash
        until, below = (kept[n + 1][0], kept[n + 1][1]) if n + 1 < len(kept) else (i, number)
        between = [f for f in found if i < f[0] < until and number < f[1] < below]
        yield from ((k, f"Section {name}") for k, _, name, _ in _rising(between, number, gap=1))


def _regulation_run(found: list) -> list:
    """The regulations in order. The contents list has the same numbers, so of the runs that
    start at 1.0 or 1.1 this takes the last one that is about as long as the longest."""
    runs = []
    for start, (_, m) in enumerate(found):
        if _levels(m) > (1, 1):
            continue
        run, last = [], (0,)
        for i, m in found[start:]:
            number = _levels(m)
            if number > last and number[0] - last[0] <= 1:
                last = number
                run.append((i, m))
        runs.append(run)
    longest = max(map(len, runs), default=0)
    return next((run for run in reversed(runs) if len(run) >= 0.6 * longest), [])


def _levels(m: re.Match) -> tuple[int, ...]:
    return tuple(int(x) for x in m["n"].split("."))


def _rising(found: list, last: tuple[int, str], gap: int = LONGEST_GAP) -> Iterator[tuple]:
    for item in found:
        if item[1] > last and item[1][0] - last[0] <= gap:
            last = item[1]
            yield item


def _title(text: str) -> str | None:
    """The title before the dash; None if what comes before it is already the section's text."""
    m = _TITLE.match(text)
    if not m or m["title"].startswith("(") or re.search(r"\.\s*\(?\d|\b(?:shall|unless)\b", m["title"]):
        return None
    return m["title"].strip(" .")


def _short(title: str) -> str:
    title = re.sub(r"\d{1,3}\[|\]", "", " ".join(title.split()))
    return title if len(title) <= 120 else title[:117].rsplit(" ", 1)[0] + "..."


def split(pages: list[tuple[int, str]]) -> list[Passage]:
    """Passages by section, or [] if the text is not numbered like an Act (then use passages.split)."""
    # Soft hyphens mark where a word was broken at a line end: they are not part of the text.
    pages = [(no, re.sub(r"\u00ad\s*", "", text)) for no, text in pages]
    lines = _joined(_lines(pages))
    start = next((i for i, line in enumerate(lines) if line and _ENACTED.search(
        " ".join(x.text for x in lines[i:i + 3] if x))), None)
    # Regulations have no enacting words; _regulation_run finds where their text begins.
    start = start or 0
    lines = lines[start:]
    heads = dict(_headings(lines))
    if len(heads) < 5:
        return []
    if next(iter(heads.values())).startswith("Regulation"):  # what comes before is the contents list
        first = min(heads)
        lines, heads = lines[first:], {i - first: label for i, label in heads.items()}
    sections: list[tuple[str, list[Line | None]]] = [("Opening", [])]
    after = max(heads)
    for i, line in enumerate(lines):
        if i in heads:
            sections.append((heads[i], []))
        elif line and i > after and _PART.match(line.text):
            sections.append((re.sub(r"^\d{1,3}\[", "", line.text).strip(" .]0123456789"), []))
        sections[-1][1].append(line)
    out: list[Passage] = []
    for label, body in sections:
        for group in _groups(body):
            text = "\n".join(_join_blocks(group)).strip()
            used = [line for block in group for line in block.lines]
            if text:
                # Schedules and appendices hold numbered rules of their own: keep which one
                rule = None if label.startswith(("Section", "Regulation")) else _SECTION.match(used[0].text)
                out.append(Passage(len(out), used[0].page, used[-1].page, label, f"{rule['n']}{rule['letter']}" if rule else None, text))
    return out


def _groups(body: list[Line | None]) -> list[list[Block]]:
    blocks: list[Block] = []
    current: list[Line] = []
    for line in body:
        if current and (line is None or _SUB.match(line.text)):
            blocks.append(Block(current, None, starts_clause=True))
            current = []
        if line:
            current.append(line)
    if current:
        blocks.append(Block(current, None, starts_clause=True))
    groups: list[list[Block]] = []
    size = 0
    for block in (part for b in blocks for part in _split_big(b)):
        if groups and size < TARGET_CHARS and size + block.size <= MAX_CHARS:
            groups[-1].append(block)
            size += block.size
        else:
            groups.append([block])
            size = block.size
    return groups

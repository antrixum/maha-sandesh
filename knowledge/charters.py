"""Splits a citizen charter (नागरिकांची सनद) into passages by service.

A charter is one form after another, often in one scan: each names a service in its
"विषय" row, then its documents, time limit, officers and fee. Read as one text, the time
limit of one service passes for another's. So a passage never crosses a service, and its
section names the service ("सेवा: नविन नळ जोड देणेबाबत"), which search, the answer and
the citation all show.
"""
import re

from passages import Block, Line, MAX_CHARS, Passage, _join_blocks, _join_short, _lines, _split_big

_SUBJECT_ROW = re.compile(r"^\W*[0-9०-९]{0,2}\W*(?:विषय|सेवेचे\s+नाव|सेवा|subject|name\s+of\s+(?:the\s+)?service)\s*(?:\||:-|:|-)[\s|:-]*(?P<name>\S.*)$", re.I)
_FORM_TITLE = re.compile(r"नागरिकांची\s+सनद|citizen'?s?'?\s+charter", re.I)
_NEXT = re.compile(r"^\W*[0-9०-९]{1,2}\s*[.)|]|खात्याचे\s+नाव|संदर्भ|department", re.I)  # the form's next row
_FORM = re.compile(r"खात्याचे\s+नाव|आवश्यक.{0,25}कागदपत्रे|documents\s+required", re.I)  # what a form has and a letter does not
_NUMBER = re.compile(r"^\W*(\d{1,2})\W")
_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
NAME_CHARS = 200
HEAD_LINES = 6  # lines above the subject that may belong to its form (its title, the department)
FORM_LINES = 8  # lines below the subject in which a form names its department or documents


def _number(text: str) -> int | None:
    found = _NUMBER.match(text.translate(_DIGITS))
    return int(found[1]) if found else None


def _name(lines: list[Line | None], at: int, first: str) -> str:
    """The service's name, with the lines it runs on to."""
    parts = [first]
    for line in lines[at + 1:at + 4]:
        if line is None or _NEXT.search(line.text) or "|" in line.text or _FORM_TITLE.search(line.text):
            break
        parts.append(line.text)
    return re.sub(r"\s+", " ", " ".join(parts)).strip(" |:-")[:NAME_CHARS]


def _is_form(lines: list[Line | None], at: int) -> bool:
    return any(x and _FORM.search(x.text) for x in lines[max(0, at - 2):at + 1 + FORM_LINES])


def _form_start(lines: list[Line | None], at: int, after: int) -> int:
    """Where the form of the subject row begins: its title or the row numbered before it
    ("१. | खात्याचे नाव" above "२. | विषय"), never a row of the form before."""
    start, number = at, _number(lines[at].text)
    for back in range(at - 1, max(after, at - 1 - HEAD_LINES), -1):
        if not lines[back]:
            continue
        if _FORM_TITLE.search(lines[back].text):
            return back
        own = _number(lines[back].text)
        if own is not None and (number is None or own != number - 1):
            break
        if own is not None:
            start, number = back, own
    return start


def split(pages: list[tuple[int, str]]) -> list[Passage]:
    """Passages in reading order; [] when no service is named, so the caller splits it as any document."""
    lines = _lines(pages)
    starts: list[tuple[int, str]] = []
    for i, line in enumerate(lines):
        if line and (found := _SUBJECT_ROW.match(line.text)) and _is_form(lines, i):
            starts.append((_form_start(lines, i, starts[-1][0] if starts else -1), _name(lines, i, found["name"])))
    if not starts:
        return []
    spans = [("शीर्षक", lines[:starts[0][0]])]
    for n, (start, name) in enumerate(starts):
        spans.append((f"सेवा: {name}", lines[start:starts[n + 1][0] if n + 1 < len(starts) else len(lines)]))
    out: list[Passage] = []
    for section, span in spans:
        for group in _join_short(_groups(span)):
            own = [line for block in group for line in block.lines]
            text = "\n".join(_join_blocks(group)).strip()
            if text:
                out.append(Passage(len(out), own[0].page, own[-1].page, section, None, text))
    return out


def _groups(lines: list[Line | None]) -> list[list[Block]]:
    """A service's lines packed into passages, each at most MAX_CHARS."""
    groups, current, size = [], [], 0
    for line in lines:
        if line is None:
            continue
        # Rows are not a table with column names here, so nothing is repeated on a split.
        for block in _split_big(Block([line], None)):
            if current and size + block.size > MAX_CHARS:
                groups.append([Block([x for b in current for x in b.lines], None)])
                current, size = [], 0
            current.append(block)
            size += block.size
    if current:
        groups.append([Block([x for b in current for x in b.lines], None)])
    return groups

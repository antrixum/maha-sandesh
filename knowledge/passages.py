"""Splits a document's pages into the passages that are searched and cited (task C.05).

A GR is: a title and header block, references (वाचा / संदर्भ), a preamble (प्रस्तावना),
the decision itself (शासन निर्णय) in numbered clauses, sometimes annexures (परिशिष्ट),
and a distribution list (प्रत). Pages 2 onwards repeat a header line ("शासन निर्णय
क्रमांक: ...") and end with "पृष्ठ N पैकी M".

So: drop running headers and footers, cut the text into sections at those headings,
cut sections into blocks at clauses, bullets, blank lines and tables, then pack
blocks into passages. A passage never crosses a section, prefers to end where a
numbered clause ends, and remembers the pages it came from, its section and the
clause it starts in. Text is never changed, only grouped.
"""
import re
from collections import Counter
from dataclasses import dataclass, field

TARGET_CHARS = 900  # a passage closes at a clause boundary once it is this long
MAX_CHARS = 1500  # and is never longer, unless one line is
MIN_CHARS = 200  # a shorter last passage joins the one before it

DIGITS = "०१२३४५६७८९"
_NUM = rf"[0-9{DIGITS}]"
_ASCII_DIGITS = str.maketrans(DIGITS, "0123456789")

# Section headings, as printed. The label kept is the first name of each group.
SECTIONS = [
    ("संदर्भ", r"वाचा|संदर्भ|पहा|संदर्भाधीन|read|references?"),
    ("प्रस्तावना", r"प्रस्तावना|पार्श्वभूमी|preamble|introduction|background"),
    ("निर्णय", r"शासन\s+निर्णय|शासन\s+परिपत्रक|शासन\s+आदेश|परिपत्रक|आदेश|शासन\s+शुद्धिपत्रक|शुद्धिपत्रक|government\s+resolution|government\s+decision|resolution|order"),
    ("अधिसूचना", r"अधिसूचना|notification"),
    # "परिशिष्ट-अ", "विवरणपत्र “ब” (पुरुष)", "Annexure II"
    ("परिशिष्ट", rf"(?:परिशिष्ट|प्रपत्र|जोडपत्र|विवरणपत्र|annexure|appendix|schedule|statement)"
                 rf"(?:\s*[-–—:]?\s*[\"“”'‘’]?(?:[ivx]{{1,4}}|[a-z]|[अ-ह]|{_NUM}{{1,2}})[\"“”'‘’]?)?(?:\s*\([^)]{{1,25}}\))?"),
    ("प्रत", r"प्रत\s+माहिती\s+व\s+आवश्यक\s+कार्यवाहीसाठी|प्रत\s+माहितीसाठी|प्रति|प्रत|copy\s+forwarded\s+to|copy\s+to"),
]
# The name must end there: "प्रतिनिधी" is not the heading "प्रति", "आदेशानुसार" not "आदेश".
_HEADING = [(label, re.compile(rf"^\s*(?P<name>{pattern})(?![\u0900-\u0963\u0966-\u097f])\s*(?P<sep>:-|:|-|–|—|\.)?\s*(?P<rest>.*)$", re.I))
            for label, pattern in SECTIONS]

# "पृष्ठ ३ पैकी १", "Page 2 of 7": a footer wherever OCR put it. "2/7" only at a page's edge.
_FOOTER = re.compile(rf"^\s*(?:पृष्ठ|पान|page)\s*(?:क्र\.?\s*)?{_NUM}+\s*(?:पैकी|of|/)\s*{_NUM}+\s*$", re.I)
_EDGE_FOOTER = re.compile(rf"^\s*{_NUM}+\s*/\s*{_NUM}+\s*$")
_LONE_NUMBER = re.compile(rf"^\s*[-–]?\s*({_NUM}{{1,4}})\s*[-–]?\s*$")
# A digital signature's stamp in the text layer: "Digitally signed by", "DN: c=IN, o=...",
# "ou=...", "2.5.4.20=<hex>", hex lines, ", cn=...", "Date: 2026.12.17 10:48:26 +05'30'".
_SIGNATURE = re.compile(
    r"digitally signed by|^\s*dn\s*:\s*\w+\s*=|^\s*signature not verified|^\s*,?\s*2\.5\.4\.\d+\s*="
    r"|\d\d:\d\d:\d\d\s*[+-]\d\d'\d\d'\s*$", re.I)
# Lines that belong to a stamp only when they stand right beside one: a GR has its own
# "Date: 12/05/2026 is the last day to apply".
_BESIDE_SIGNATURE = re.compile(
    r"^\s*(?:date|reason|location)\s*:"
    r"|^\s*,?\s*(?:c|o|ou|cn|st|l|postalcode|serialnumber|pseudonym|title)\s*=|^\s*[0-9a-f]{16,},?\s*$", re.I)
SIGNATURE_REACH = 3  # lines
_CLAUSE = re.compile(rf"^\s*(?P<label>{_NUM}{{1,3}}(?:\.{_NUM}{{1,2}})*)\s*[.)]\s*\S|^\s*\((?P<label2>{_NUM}{{1,3}})\)\s*\S")
_SUBITEM = re.compile(rf"^\s*(?:\((?:[अ-ह]|[a-z]|[ivx]{{1,4}}|एक|दोन|तीन|चार|पाच|सहा|सात|आठ|नऊ|दहा)\)|(?:[अ-ह]|[a-z])\)|[•·▪●◦\-–]\s)", re.I)
_LETTER = re.compile(r"^\s*\(?(?P<letter>[अ-ह]|[a-hj-uw-z])\)\s*\S", re.I)  # "अ) ...", "(ब) ...", "c) ..." (not i, v, x)
_TABLE_ROW = re.compile(r"\S\s*\|\s*\S|^\s*\|")


@dataclass
class Line:
    page: int
    text: str


@dataclass
class Block:
    lines: list[Line]
    clause: str | None  # the numbered clause it is in
    starts_clause: bool = False
    table: bool = False

    @property
    def size(self) -> int:
        return sum(len(line.text) + 1 for line in self.lines)


@dataclass
class Passage:
    chunk_no: int
    page_from: int
    page_to: int
    section: str
    para: str | None
    text: str


@dataclass
class _Section:
    label: str
    blocks: list[Block] = field(default_factory=list)


def _number(text: str) -> int:
    return int(text.translate(_ASCII_DIGITS))


def _keys(text: str, page: int) -> set[str]:
    """The line as a running header: as printed, and once for each number in it with that
    number counted from the page's own, so "... Page 2" and "... Page 3" are the same line but
    "Total 5000" and "Total 7000" are not."""
    flat = re.sub(r"\s+", "", text).casefold()
    if len(re.sub(_NUM, "", flat)) < 6:
        return set()
    return {flat} | {f"{flat[:m.start()]}<{_number(m[0]) - page}>{flat[m.end():]}" for m in re.finditer(rf"{_NUM}{{1,4}}", flat)}


def _stamped(texts: list[str]) -> set[int]:
    """The lines (indexes) that are a digital signature's stamp."""
    stamp = {i for i, text in enumerate(texts) if _SIGNATURE.search(text)}
    grew = bool(stamp)
    while grew:
        near = {i for i, text in enumerate(texts) if i not in stamp and _BESIDE_SIGNATURE.match(text)
                and any(abs(i - s) <= SIGNATURE_REACH for s in stamp)}
        stamp |= near
        grew = bool(near)
    return stamp


def _lines(pages: list[tuple[int, str]]) -> list[Line | None]:
    """All lines in order, without running headers, page footers and signature stamps.
    None stands for a blank line (a paragraph break).

    Only the first and last two lines of a page can be a running header or a page number, and
    a table row never is: a total or a column heading repeated on two pages is content."""
    split = [(no, [line.rstrip() for line in text.split("\n")]) for no, text in pages]
    repeats: Counter[str] = Counter()
    offsets: Counter[int] = Counter()  # a lone number at an edge, counted from the page's own
    edges: dict[int, set[int]] = {}
    for at, (no, lines) in enumerate(split):
        filled = [i for i, line in enumerate(lines) if line.strip()]
        edges[at] = set(filled[:2] + filled[-2:])
        repeats.update({key for i in edges[at] if not _TABLE_ROW.search(lines[i]) for key in _keys(lines[i], no)})
        offsets.update({_number(m[1]) - no for i in edges[at] if (m := _LONE_NUMBER.match(lines[i]))})
    # In a document of one or two pages nothing can be told from a repeat.
    needed = max(2, len(pages) // 2) if len(pages) > 2 else None

    def is_edge_matter(text: str, page: int) -> bool:
        if _TABLE_ROW.search(text):
            return False
        if lone := _LONE_NUMBER.match(text):
            offset = _number(lone[1]) - page
            return offset == 0 or bool(needed and offsets[offset] >= needed)
        return bool(_EDGE_FOOTER.match(text)) or bool(needed and any(repeats[key] >= needed for key in _keys(text, page)))

    out: list[Line | None] = []
    for at, (no, lines) in enumerate(split):
        filled = [i for i, line in enumerate(lines) if line.strip()]
        stamped = {filled[n] for n in _stamped([lines[i] for i in filled])}
        for i, line in enumerate(lines):
            if not line.strip():
                out.append(None)
            elif i in stamped or _FOOTER.match(line) or (i in edges[at] and is_edge_matter(line, no)):
                continue
            else:
                out.append(Line(no, line.strip()))
        out.append(None)  # a page break ends a paragraph
    return out


def _heading(text: str) -> tuple[str, str] | None:
    """(section label, text after the heading on the same line), or None."""
    if len(text) > 90:
        return None
    for label, pattern in _HEADING:
        found = pattern.match(text)
        if not found:
            continue
        rest = found["rest"].strip().lstrip(",.;:-–— ").strip()
        if label == "प्रत":  # "प्रत," / "प्रत:-" / "प्रति," starts the list; "प्रति वर्ष" does not
            if not (found["sep"] or text.strip().startswith(("प्रत,", "प्रति,")) or not rest):
                return None
        elif rest and not found["sep"]:
            return None  # "शासन निर्णय क्रमांक ..." is the GR number, not a heading
        if label == "परिशिष्ट":  # keep which one: "परिशिष्ट-अ", "Annexure II"
            return re.sub(r"\s+", " ", found["name"].strip()), rest
        return label, rest
    return None


class _Clauses:
    """Names numbered clauses. A number that continues the top level is a clause ("९");
    a list that restarts at 1 inside a clause is its sub-items ("८.३")."""

    def __init__(self) -> None:
        self.top: int | None = None
        self.top_label = ""
        self.letter = ""  # "(अ)" while inside a lettered part of the clause
        self.sub: int | None = None

    def lettered(self, letter: str) -> str:
        """"अ) ..." inside clause ४: the numbered list after it is "४(अ).१, ४(अ).२..."."""
        self.letter, self.sub = f"({letter})", None
        return f"{self.top_label}{self.letter}" if self.top_label else self.letter

    def name(self, label: str) -> str:
        if "." in label:
            return label  # already "२.१"
        n = _number(label)
        if self.top is not None and (n == 1 and self.top >= 1 or self.sub is not None and n == self.sub + 1):
            self.sub = n  # a list inside the current clause, or the next item of one
            return f"{self.top_label}{self.letter}.{label}"
        if self.top is None or n == self.top + 1 or n > self.top:
            self.top, self.top_label, self.letter, self.sub = n, label, "", None
            return label
        self.top, self.top_label, self.letter, self.sub = n, label, "", None  # numbering we cannot follow: start again
        return label


def _sections(lines: list[Line | None]) -> list[_Section]:
    sections = [_Section("शीर्षक")]  # the title and header block
    current: list[Line] = []
    clause: str | None = None
    names = _Clauses()
    table = False

    def close() -> None:
        nonlocal current
        if current:
            first = current[0].text
            numbered = _CLAUSE.match(first)
            sections[-1].blocks.append(Block(current, clause, starts_clause=bool(numbered) and not table, table=table))
        current = []

    for line in lines:
        if line is None:
            close()
            continue
        heading = _heading(line.text)
        if heading:
            close()
            label, rest = heading
            if sections[-1].blocks or current:  # an English notification and its Marathi version are two sections
                close()
                sections.append(_Section(label))
            else:
                sections[-1].label = label
            clause, table, names = None, False, _Clauses()
            if not rest:
                continue
            line = Line(line.page, rest)
        is_row = bool(_TABLE_ROW.search(line.text))
        if is_row != table:
            close()
            table = is_row
        numbered = None if table else _CLAUSE.match(line.text)
        if numbered or (not table and _SUBITEM.match(line.text)):
            close()
            if numbered:
                clause = names.name(numbered["label"] or numbered["label2"])
            elif (letter := _LETTER.match(line.text)) and names.top is not None:
                clause = names.lettered(letter["letter"])
        current.append(line)
    close()
    return [s for s in sections if s.blocks]


def _short_lines(line: Line) -> list[Line]:
    """A line longer than MAX_CHARS (OCR can give a whole paragraph as one), cut where a
    sentence ends, else at a space."""
    out, text = [], line.text
    while len(text) > MAX_CHARS:
        reach = text[:MAX_CHARS]
        ends = [m.end() for m in re.finditer(r"[।.;:]\s", reach)]
        cut = ends[-1] if ends and ends[-1] > MAX_CHARS // 3 else reach.rfind(" ") + 1 or MAX_CHARS
        out.append(Line(line.page, text[:cut].rstrip()))
        text = text[cut:].lstrip()
    return out + [Line(line.page, text)] if text else out


def _split_big(block: Block) -> list[Block]:
    """A block longer than MAX_CHARS: tables by rows (repeating the header row), text at
    the last line in reach that ends a sentence."""
    if block.size <= MAX_CHARS:
        return [block]
    lines = [part for line in block.lines for part in _short_lines(line)]
    header = lines[:1] if block.table and len(lines[0].text) <= MAX_CHARS // 2 else []
    parts, current = [], list(header)
    for i, line in enumerate(lines[len(header):], start=len(header)):
        if current and sum(len(x.text) + 1 for x in current) + len(line.text) > MAX_CHARS:
            cut = len(current)
            if not block.table:  # step back to a line that ends a sentence, if one is close
                for j in range(len(current) - 1, max(len(header), len(current) - 6), -1):
                    if re.search(r"[.।:;]\s*$", current[j].text):
                        cut = j + 1
                        break
            parts.append(current[:cut])
            current = list(header) + current[cut:]
        current.append(line)
    if len(current) > len(header):
        parts.append(current)
    return [Block(part, block.clause, block.starts_clause and n == 0, block.table) for n, part in enumerate(parts)]


def split(pages: list[tuple[int, str]]) -> list[Passage]:
    """pages: (page number, text) in order. Returns the passages in reading order."""
    passages: list[Passage] = []
    for section in _sections(_lines(pages)):
        groups: list[list[Block]] = []
        current: list[Block] = []
        size = 0
        for block in (part for b in section.blocks for part in _split_big(b)):
            if current and (size + block.size > MAX_CHARS or (size >= TARGET_CHARS and block.starts_clause)):
                groups.append(current)
                current, size = [], 0
            current.append(block)
            size += block.size
        if current:
            groups.append(current)
        for group in _join_short(groups):
            lines = [line for block in group for line in block.lines]
            text = "\n".join(_join_blocks(group)).strip()
            if text:
                passages.append(Passage(len(passages), lines[0].page, lines[-1].page, section.label, group[0].clause, text))
    return passages


def _join_short(groups: list[list[Block]]) -> list[list[Block]]:
    """A passage shorter than MIN_CHARS joins the next one (an annexure's heading joins
    its table), or the one before it if it is the last, when they fit together."""
    size = lambda group: sum(b.size for b in group)  # noqa: E731
    out: list[list[Block]] = []
    pending: list[Block] = []
    for i, group in enumerate(groups):
        group = pending + group
        pending = []
        if size(group) < MIN_CHARS and i < len(groups) - 1:
            pending = group
            continue
        out.append(group)
    if len(out) > 1 and size(out[-1]) < MIN_CHARS and size(out[-2]) + size(out[-1]) <= MAX_CHARS + MIN_CHARS:
        last = out.pop()
        out[-1] = out[-1] + last
    return out


def _join_blocks(blocks: list[Block]) -> list[str]:
    """Blocks' lines, with a blank line between paragraphs (not between table rows)."""
    out: list[str] = []
    for i, block in enumerate(blocks):
        if i and not (block.table and blocks[i - 1].table):
            out.append("")
        out.extend(line.text for line in block.lines)
    return out


_SUBJECT = re.compile(r"बाबत|संदर्भात|विषयी|विषय\s*[:-]|regarding|in respect of", re.I)
_LETTERHEAD = re.compile(r"^(महाराष्ट्र\s+शासन|government\s+of\s+maharashtra|शासन\s+(निर्णय|परिपत्रक)\s+क्र|मंत्रालय|दिनांक|क्रमांक)", re.I)


def title_of(passages: list[Passage]) -> str | None:
    """The document's subject from its title block ("...बाबत."), as one line, or None."""
    head = next((p for p in passages if p.section == "शीर्षक"), None)
    if not head:
        return None
    paragraphs = [" ".join(par.split()) for par in head.text.split("\n\n") if par.strip()]
    paragraphs = [par for par in paragraphs if not _LETTERHEAD.match(par)] or paragraphs
    found = next((par for par in paragraphs if _SUBJECT.search(par)), None) or max(paragraphs, key=len, default=None)
    return re.sub(r"^विषय\s*[:-]+\s*", "", found)[:300] if found else None

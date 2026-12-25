"""Leaves named employees' pay out of what we index (task M.11a).

Section 4 of the RTI Act has every department publish what each employee is paid, so PMC's
disclosures print pay bills: name, employee number, pay, deductions and retirement date. They
are public, but Ask has no reason to quote them. The pipeline runs strip() on the pages of a
city source before it stores or splits them, so the rows reach neither Postgres nor the index.

Only the tables go. Staff lists without pay (names, posts, office phones), budgets, pay scales
of posts, and all prose stay.

  python paylists.py          which indexed documents still hold pay lists
  python paylists.py apply    take them out, from the stored pages (no OCR; embedding only)
"""
import re
import sys
from dataclasses import replace

_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
# A table heading with a column for the person and one for their pay.
_PERSON = re.compile(r"(?:कर्मचा|सेवका|अधिका)\S*\s*(?:चे\s*)?(?:नाव|नांव)|(?:employee|officer|staff)\S*\s+name|name\s+of\s+(?:the\s+)?(?:employee|officer|staff)", re.I)
_PAY = re.compile(r"वेतन|नेट\s*पे|पगार|मानधन|salary|remuneration|net\s*pay|gross|basic\s*pay", re.I)
_SERIAL = re.compile(r"^\W*(?:अ\.?\s*क्र|क्र\b|sr\.?\s*no|serial\s*no)", re.I)
# "(Xi) Particulars", "11) The budget", "X The monthly": the next item of the disclosure.
_SECTION = re.compile(r"^\s*(?:\(?\s*(?:[ivx]+|\d{1,2})\s*\)|[IVX]+\s+[A-Z])", re.I)
# Rows that are a person's pay whatever stands above them (a heading can be lost in OCR):
# an employee number and a name, then money and a retirement date, or a post and a pay range.
_NAME = r"[^|\d]*[^\W\d][^|\d]*"
_BILL_ROW = re.compile(rf"\|?\s*\d+\W*\|\s*\d{{3,6}}\s*\|{_NAME}\|.*\d{{4,6}}\.\d\d\b.*\d{{1,2}}/\d{{1,2}}/(?:19|20)\d\d")
_RANGE_ROW = re.compile(rf"\|?\s*\d+\W*\|\s*\d{{3,6}}\s*\|{_NAME}\|{_NAME}\|\s*\d{{4,6}}\s*-\s*\d{{4,6}}\s*\|?\s*$")


def _pay_heading(line: str) -> bool:
    return line.count("|") >= 2 and bool(_PERSON.search(line)) and bool(_PAY.search(line))


def strip(pages: list) -> tuple[list, int]:
    """The pages (extract.Page, in order) without their pay tables, and how many rows were taken out."""
    out, removed, in_table = [], 0, False
    for page in pages:
        kept = []
        for line in page.text.split("\n"):
            plain = line.translate(_DIGITS)
            row = "|" in line
            if _pay_heading(line):
                in_table = True
                continue
            if row and (_BILL_ROW.match(plain) or _RANGE_ROW.match(plain)):
                removed += 1
                continue
            if in_table and (_SERIAL.match(line) if row else _SECTION.match(line)):
                in_table = False  # another table, or the next section
            if in_table and row:
                removed += 1
                continue
            kept.append(line)
        text = "\n".join(kept).strip()
        out.append(page if len(kept) == page.text.count("\n") + 1 else replace(page, text=text))
    return out, removed


def looks_like_one(text: str) -> bool:
    """A page of a PDF's own text that names employees and their pay. strip() needs the table's rows,
    which that text does not keep (one cell to a line), so such a page is read from its image."""
    return bool(_PERSON.search(text) and _PAY.search(text)) and len(re.findall(r"(?m)^\s*\d{4,7}(?:\.\d\d)?\s*$", text.translate(_DIGITS))) >= 5


def applies_to(doc: dict) -> bool:
    return doc["source_id"].startswith("pmc-")


def clean_indexed(apply: bool = False, say=print) -> int:
    """Finds (and with apply, re-indexes without them) the indexed documents that hold pay lists."""
    import db
    import embedding
    import extract
    import pipeline
    found = 0
    with db.connection() as conn, conn.cursor(row_factory=db.dict_row) as cur:
        docs = cur.execute("SELECT * FROM kb_documents WHERE source_id LIKE 'pmc-%' AND index_status = 'indexed' "
                           "AND removed_at IS NULL ORDER BY external_id").fetchall()
    for doc in docs:
        doc["id"] = str(doc["id"])
        with db.connection() as conn:
            rows = conn.execute("SELECT page_no, text, method FROM kb_pages WHERE doc_id = %s ORDER BY page_no", (doc["id"],)).fetchall()
        before = [extract.Page(*row) for row in rows]
        pages, removed = strip(before)
        if pages == before:
            continue
        found += 1
        changed = sum(a != b for a, b in zip(before, pages))
        say(f"{doc['external_id']}: {removed} pay rows on {changed} pages")
        if apply:
            parts = pipeline.split(doc, pages)
            vectors = embedding.passages([embedding.passage_text(doc["title"], p.section, p.text) for p in parts], ref=doc["external_id"])
            replaced = pipeline.store(doc, pages, parts, vectors, title=doc["title"], url=doc["url"],
                                      path=doc["storage_path"], checksum=doc["checksum"])
            say(f"  indexed again: {replaced} passages before, {len(parts)} now")
    say(f"{found} document(s) {'cleaned' if apply else 'with pay lists'}")
    return found


if __name__ == "__main__":
    if sys.argv[1:] not in ([], ["apply"]):
        sys.exit(__doc__)
    clean_indexed(apply=sys.argv[1:] == ["apply"])

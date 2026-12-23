"""Pune Municipal Corporation's own site (docs/municipal-sources.md).

The site's pages are filled from an open JSON listing, webadmin.pmc.gov.in/api/listing-api/<type>,
which gives each document's title (English and Marathi), date, department and PDF. We read it
slowly, 50 entries at a time, once a day.

Left out, and counted as skipped:
  - orders about individual employees (promotions, leave, seniority lists...): most of General
    Administration's circulars. They name people and would crowd out useful answers
  - documents of departments not in the setting knowledge.pmc_departments (empty = every one)
  - circulars, committee papers and routine lists (budgets, tenders, fines) before knowledge.pmc_since
"""
import hashlib
import html
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from collections.abc import Iterator
from datetime import date, datetime
from html.parser import HTMLParser

import extract
import graph
import pipeline

from . import Item, Listing, source

API = "https://webadmin.pmc.gov.in"
SITE = "https://www.pmc.gov.in/en"
ISSUER = "Pune Municipal Corporation"
PAGE_SIZE = 50
PAUSE_SECONDS = 1.0
MAX_FAILURES = 8  # requests of one page of a list
MAX_LIST_PAGES = 400  # a stop, should the listing ever repeat itself

# Orders about individual employees, by title.
_STAFFING = re.compile(
    r"promotion|seniority|resignation|reliev(?:ing|ed)|leave period|(?:voluntary|premature) retirement|compassionate|suspension of m|provisional suspension"
    r"|appointment (?:order|letter|to the post)|appointments? by|temporary appointment|lad[ /-]*page|additional charge|selection list|transfer(?:s)? of (?:officer|employee|staff|m[rs])"
    r"|(?:duties|work|functioning|discharge)[\w\s]*\b(?:of|for) the (?:post|office)|work(?:ing)? arrangements?|operational arrangements? for the post"
    r"|(?:operational|administrative|functional) arrangements? for the (?:posts?|dut(?:y|ies)|office|head)\b|duties of the position held"
    r"|transfers? and posting|periodic transfer|termination of service|retirement from\b.*\bservice|probation(?:ary)? period|joining reports?"
    r"|filling of the post|direct recruitment|class[- ]?(?:[1-4]|i{1,3}v?)\b"
    r"|पदोन्नती|सेवाज्येष्ठता|ज्येष्ठता\s*यादी|राजीनामा|कार्यमुक्त|रजा\s*कालावधी|स्वेच्छानिवृत्ती|अनुकंपा|निलंबन|नियुक्ती\s*(?:आदेश|बाबत|देणे)|लाड\s*/?\s*पागे|अतिरिक्त\s*पदभार|बदली\s*(?:आदेश|व\s*पदस्थापना)|सेवानिवृत्त\s*होणा|परिविक्षा", re.I)
# Routine lists among the reports: only recent ones are worth reading; project reports and audits are, whatever their age.
_ROUTINE = re.compile(r"\bbudget\b|\btender\b|work order|office survey|\bfine\b|trees? .*docket", re.I)
_AGENDA = re.compile(r"agenda|kar[yi]+a?pat?r[ai]*k[ae]|karyaptrika|कार्यपत्रिका", re.I)
_DEVANAGARI = re.compile(r"[\u0900-\u097f]")


def is_staffing(*titles: str | None) -> bool:
    return any(_STAFFING.search(t) for t in titles if t)


# ---- reading the listing -----------------------------------------------------------

def get_json(path: str, tries: int = 3, timeout: int = 60) -> dict:
    for attempt in range(1, tries + 1):
        try:
            request = urllib.request.Request(API + path, headers={"User-Agent": extract.USER_AGENT, "Accept": "application/json"})
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return json.loads(response.read())
        except urllib.error.HTTPError as err:
            if err.code < 500 or attempt == tries:
                raise
        except (urllib.error.URLError, TimeoutError, OSError):
            if attempt == tries:
                raise
        time.sleep(5 * attempt)
    raise AssertionError("unreachable")


def _entries(kind: str, lang: str, page: int, size: int = PAGE_SIZE, failures: list | None = None) -> tuple[list[dict], int, int]:
    """(entries, pages in all, entries left out) of one page of a list. A broken entry makes the site
    hang on the page that holds it, so a page that fails is read in smaller pieces and only that
    entry is left out. Many failures mean the site is down: then the check fails."""
    failures = [] if failures is None else failures
    try:
        data = get_json(f"/api/listing-api/{kind}?page_no={page}&limit={size}&order=desc&lang={lang}", tries=1, timeout=30 if size == PAGE_SIZE else 12)
        return data.get("data", {}).get("nodes") or [], int(data.get("meta", {}).get("total_pages") or 0), 0
    except (urllib.error.URLError, TimeoutError, OSError) as err:  # HTTPError is a URLError
        failures.append(err)
        if len(failures) > MAX_FAILURES or (isinstance(err, urllib.error.HTTPError) and err.code < 500):
            raise
    if size == 1:
        return [], 0, 1
    smaller = 10 if size > 10 else 1
    parts, nodes, total, lost = size // smaller, [], 0, 0
    for part in range((page - 1) * parts + 1, page * parts + 1):
        time.sleep(PAUSE_SECONDS)
        found, pages, missing = _entries(kind, lang, part, smaller, failures)
        nodes += found
        total, lost = max(total, -(-pages // parts)), lost + missing
    return nodes, total, lost


def listing(kind: str, skipped: Counter | None = None) -> Iterator[dict]:
    """Every entry of one type, newest first, with its Marathi title added as title_mr."""
    seen: set[str] = set()
    for page in range(1, MAX_LIST_PAGES + 1):
        nodes, total, lost = _entries(kind, "en", page)
        nodes = [n for n in nodes if n.get("nid")]
        if lost and skipped is not None:
            skipped["the site did not answer"] += lost
        fresh = [n for n in nodes if n["nid"] not in seen]
        if not fresh:
            return
        time.sleep(PAUSE_SECONDS)
        marathi = {n.get("nid"): n.get("title") for n in _entries(kind, "mr", page)[0]}
        for node in fresh:
            seen.add(node["nid"])
            yield {**node, "title_mr": marathi.get(node["nid"])}
        if page >= total:
            return
        time.sleep(PAUSE_SECONDS)


def file_url(value: str | None) -> str | None:
    """A PDF on PMC's own server, escaped; None for anything else."""
    if not value:
        return None
    url = urllib.parse.quote(value.strip(), safe="%/:=&?~#+!$,;'@()*")
    parts = urllib.parse.urlsplit(url)
    return url if parts.scheme == "https" and parts.netloc == "webadmin.pmc.gov.in" and parts.path.lower().endswith(".pdf") else None


def when(value: str | None) -> date | None:
    for form in ("%d %B %Y", "%B %d, %Y"):
        try:
            return datetime.strptime((value or "").strip(), form).date()
        except ValueError:
            continue
    return None


def wanted_departments() -> set[str]:
    return set(pipeline.setting("knowledge.pmc_departments", []) or [])


def _title(node: dict) -> tuple[str, str | None]:
    """(title for the index, English title): Marathi first, as for GRs."""
    english, marathi = (" ".join((node.get(k) or "").split()) for k in ("title", "title_mr"))
    title = marathi if _DEVANAGARI.search(marathi) else english
    return (title or english)[:500], (english[:500] or None) if not _DEVANAGARI.search(english) else None


def _documents(kinds: dict[str, tuple[str, int]], *, dated: bool = False, by_department: bool = True) -> Listing:
    """Items for the listing types in `kinds`: type -> (doc_type, authority level)."""
    out = Listing(())
    wanted, since = wanted_departments(), pipeline.setting("knowledge.pmc_since")
    oldest = date.fromisoformat(since) if dated and since else None

    def items() -> Iterator[Item]:
        for kind, (doc_type, authority) in kinds.items():
            for node in listing(kind, out.skipped):
                published = when(node.get("display_date"))
                if oldest and published and published < oldest:
                    out.skipped["older than the start date"] += 1
                    if published.year < oldest.year:
                        break  # newest first: the rest of this list is older still
                    continue
                if kind == "reports_and_dpr" and since and published and published < date.fromisoformat(since) and _ROUTINE.search(node.get("title") or ""):
                    out.skipped["old routine lists"] += 1
                    continue
                url = file_url(node.get("file"))
                if not url:
                    out.skipped["no PDF"] += 1
                    continue
                if kind == "circular" and is_staffing(node.get("title"), node.get("title_mr")):
                    out.skipped["about individual employees"] += 1
                    continue
                department = graph.department("pmc", node.get("department"))
                if by_department and wanted and department not in wanted:
                    out.skipped["other departments"] += 1
                    continue
                title, english = _title(node)
                if kind in ("rti_act", "mmc_act", "citizen_charter"):  # titled with only the department's name
                    label = {"rti_act": "RTI Act section 4 disclosure", "mmc_act": "MMC Act section 60A disclosure", "citizen_charter": "Citizen charter"}[kind]
                    english = f"{label}: {node.get('department') or english}"
                    title = f"{label}: {title}"
                yield Item(
                    external_id=f"PMC-{node['nid']}", title=title, title_en=english, url=url, published_at=published,
                    # An agenda lists what will be proposed, not what was decided: never call it a decision.
                    doc_type="agenda" if doc_type == "decision" and _AGENDA.search(f"{node.get('title')} {url}") else doc_type,
                    issuer=f"{ISSUER}, {node['department']}" if node.get("department") else ISSUER,
                    authority_level=authority, changed=node.get("changed"), meta={"department": node.get("department")},
                    nodes=[("pmc", "issued_by")] + ([(department, "issued_by")] if department else []))
    out.items = items()
    return out


@source("pmc-circular")
def circulars() -> Listing:
    return _documents({"circular": ("circular", 3)}, dated=True)


@source("pmc-decision")
def decisions() -> Listing:
    return _documents({"committee_decisions": ("decision", 3)}, dated=True, by_department=False)


@source("pmc-disclosure")
def disclosures() -> Listing:
    return _documents({"rti_act": ("disclosure", 3), "mmc_act": ("disclosure", 3), "citizen_charter": ("charter", 3)})


@source("pmc-report")
def reports() -> Listing:
    return _documents({"reports_and_dpr": ("report", 4)})


# ---- Acts and rules ------------------------------------------------------------------

# Words in the link's text -> (our number, graph node, kind, language, title)
ACTS = [
    ("maharashtra municipal corporation", "mmc-1949", "act/mmc-1949", "act", "en", "Maharashtra Municipal Corporations Act, 1949"),
    ("udcpr", "udcpr-2020", "act/udcpr-2020", "rule", "en", "Unified Development Control and Promotion Regulations for Maharashtra (UDCPR), 2020"),
    ("land acquisition", "land-acquisition", "act/land-acquisition", "act", "en", "Land Acquisition Act"),
    ("arbitration", "arbitration-1996", "act/arbitration-1996", "act", "en", "Arbitration and Conciliation Act, 1996"),
    ("land revenue", "mlrc-1966", "act/mlrc-1966", "act", "en", "Maharashtra Land Revenue Code, 1966"),
    ("sexual harassment", "posh-2013", "act/posh-2013", "act", "en", "Sexual Harassment of Women at Workplace (Prevention, Prohibition and Redressal) Act, 2013"),
    ("right to information", "rti-2005", "act/rti-2005", "act", "en", "Right to Information Act, 2005"),
    ("pcpndt", "pcpndt-1994", "act/pcpndt-1994", "act", "en", "Pre-Conception and Pre-Natal Diagnostic Techniques (Prohibition of Sex Selection) Act, 1994"),
    ("recruitment and classification", "pmc-service-rules-2014", None, "rule", "mr", "पुणे महानगरपालिका सेवा (सेवा प्रवेश व सेवांचे वर्गीकरण) नियम, २०१४"),
]
# PMC's copy of the MRTP Act is PRS Legislative Research's, with its own disclaimer: the
# permission does not cover other publishers' files. Upload an official copy instead.
NOT_OURS = ("mrtp",)


@source("pmc-law")
def acts() -> Listing:
    page = get_json("/api/basic-page/important-acts?lang=en")
    out, items = Listing(()), []
    for href, inner in re.findall(r'<a\b[^>]*href="([^"]+)"[^>]*>(.*?)</a>', "".join(page.get("summary") or []), re.S | re.I):
        text = " ".join(html.unescape(re.sub(r"<[^>]+>", " ", inner)).split())
        url = file_url(html.unescape(href))
        known = next((a for a in ACTS if a[0] in text.lower()), None)
        if not url:
            out.skipped["no PDF"] += 1
        elif any(word in text.lower() for word in NOT_OURS):
            out.skipped["another publisher's copy"] += 1
        elif not known:
            out.skipped[f"not recognised: {text.split(' File Format')[0][:60]}"] += 1
        else:
            _, number, node, kind, lang, title = known
            items.append(Item(external_id=number, title=title, title_en=title if lang == "en" else "PMC Services (Recruitment and Classification of Services) Rules, 2014",
                              doc_type=kind, url=url, lang=lang, issuer="Government of Maharashtra" if number != "pmc-service-rules-2014" else ISSUER,
                              authority_level=1, changed=url, nodes=[(node, "about")] if node else [("pmc", "issued_by")]))
    if not items:
        raise ValueError("No Act was found on PMC's page: its layout may have changed.")
    out.items = items
    return out


# ---- projects: web pages, not PDFs ------------------------------------------------------

@source("pmc-project")
def projects() -> Listing:
    out, wanted = Listing(()), wanted_departments()

    def items() -> Iterator[Item]:
        for node in listing("projects_initiatives", out.skipped):
            department = graph.department("pmc", node.get("department"))
            slug = (node.get("url") or "").strip("/")
            if wanted and department not in wanted:
                out.skipped["other departments"] += 1
            elif not re.fullmatch(r"[A-Za-z0-9_-]+", slug):
                out.skipped["no page"] += 1
            else:
                title, english = _title(node)
                yield Item(external_id=f"PMC-{node['nid']}", title=title, title_en=english, doc_type="project", lang="en",
                           url=f"{SITE}/project/{slug}", issuer=f"{ISSUER}, {node.get('department')}", authority_level=4,
                           changed=node.get("changed"), meta={"page": slug, "department": node.get("department")},
                           nodes=[("pmc", "issued_by")] + ([(department, "issued_by")] if department else []))
    out.items = items()
    return out


class _Text(HTMLParser):
    """A page's text: a line per paragraph, table cells separated by " | "."""
    BLOCKS = {"p", "div", "li", "br", "h1", "h2", "h3", "h4", "h5", "h6", "table", "ul", "ol", "section"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out: list[str] = []
        self.hidden = self.cells = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.hidden += 1
        elif tag == "tr":
            self.out.append("\n")
            self.cells = 0
        elif tag in ("td", "th"):
            self.out.append(" | " if self.cells else "")
            self.cells += 1
        elif tag in self.BLOCKS and not self.cells:
            self.out.append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self.hidden = max(0, self.hidden - 1)
        elif tag == "tr":
            self.cells = 0
        elif tag in self.BLOCKS and not self.cells:
            self.out.append("\n")

    def handle_data(self, data):
        if not self.hidden:
            self.out.append(re.sub(r"\s+", " ", data))


def page_text(markup: str) -> str:
    parser = _Text()
    parser.feed(markup)
    lines = [" ".join(line.split()) for line in "".join(parser.out).split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def read_page(slug: str) -> tuple[str, str]:
    """(text, sha256) of a project's page."""
    data = get_json(f"/api/project-initiative-detail-page/{urllib.parse.quote(slug)}?lang=en")
    parts = [data.get("title"), data.get("department") and f"Department: {data['department']}"]
    parts += [page_text(data[k]) for k in ("long_description", "other_details") if isinstance(data.get(k), str) and data[k].strip()]
    text = "\n\n".join(p for p in parts if p)
    if len(text) < 200:
        raise extract.ExtractError("the page has almost no text")
    return text, hashlib.sha256(text.encode()).hexdigest()

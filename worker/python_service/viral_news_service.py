"""
MahaGR Autonomous Viral News Card Service
Integrates into the gov-server scraping and classification lifecycle.
- Evaluates newly indexed GRs for public / viral impact using Gemini 3.5 Flash-Lite.
- Idempotency tracking: records evaluated & posted GRs to prevent duplicate broadcasts.
- Automatic free unwatermarked photo matching with curated sector fallbacks.
- Publication-grade 1080x1080 social media news card rendering via Playwright Chromium.
- Dispatches breaking news graphics & embeds to Discord.
- Fully isolated with error boundaries so scraping & DB sync are never blocked.
"""

import os
import sys
import re
import json
import time
import uuid
import ssl
import urllib.request
import urllib.parse
from pathlib import Path
from typing import Dict, Any, Optional

from dotenv import load_dotenv

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

# Base directory paths
SERVICE_DIR = Path(__file__).resolve().parent
GOV_SERVER_DIR = SERVICE_DIR.parent
ASSETS_DIR = SERVICE_DIR / "assets" / "sectors"
DATA_DIR = GOV_SERVER_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
OUTPUT_CARDS_DIR = GOV_SERVER_DIR / "dist" / "news_cards"
OUTPUT_CARDS_DIR.mkdir(parents=True, exist_ok=True)

TRACKING_FILE = DATA_DIR / "viral_news_tracking.json"

# Load environment
load_dotenv()
load_dotenv(GOV_SERVER_DIR / ".env")

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
DISCORD_NEWS_WEBHOOK = (
    os.getenv("DISCORD_NEWS_CARD_WEBHOOK_URL", "") or
    os.getenv("DISCORD_PROCESSED_GR_WEBHOOK_URL", "")
).strip().rstrip(">")

# Fallback sector images
SECTOR_FALLBACK_IMAGES = {
    "STUDENTS_EDUCATION": str(ASSETS_DIR / "students_education.jpg"),
    "INFRASTRUCTURE_ROADS": str(ASSETS_DIR / "students_education.jpg"),
    "FARMERS_AGRICULTURE": str(ASSETS_DIR / "students_education.jpg"),
    "HEALTH_MEDICAL": str(ASSETS_DIR / "students_education.jpg"),
    "GENERAL_ADMIN": str(ASSETS_DIR / "students_education.jpg"),
}

MARATHI_WORD_NUMBERS = [
    (r'शंभर\s*कोटीं?चा?', '₹१०० कोटींचा'),
    (r'शंभर\s*कोटी', '₹१०० कोटी'),
    (r'दोनशे\s*कोटीं?चा?', '₹२०० कोटींचा'),
    (r'दोनशे\s*कोटी', '₹२०० कोटी'),
    (r'तीनशे\s*कोटी', '₹३०० कोटी'),
    (r'पाचशे\s*कोटी', '₹५०० कोटी'),
    (r'हजार\s*कोटी', '₹१,००० कोटी'),
    (r'पन्नास\s*कोटी', '₹५० कोटी'),
    (r'वीस\s*कोटी', '₹२० कोटी'),
    (r'दहा\s*कोटी', '₹१० कोटी'),
    (r'ऐंशी\s*हजार', '₹८०,०००'),
    (r'पन्नास\s*हजार', '₹५०,०००'),
    (r'शंभर', '१००'),
]

VIRAL_EVALUATOR_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "is_viral": {"type": "BOOLEAN"},
        "viral_score": {"type": "INTEGER"},
        "sector_theme": {"type": "STRING"},
        "urgency_tag": {"type": "STRING"},
        "headline_marathi": {"type": "STRING"},
        "headline_english": {"type": "STRING"},
        "takeaways_marathi": {
            "type": "ARRAY",
            "items": {"type": "STRING"}
        },
        "image_search_query": {"type": "STRING"},
        "department_name": {"type": "STRING"},
        "gr_number": {"type": "STRING"},
        "gr_date": {"type": "STRING"}
    },
    "required": [
        "is_viral", "viral_score", "urgency_tag",
        "headline_marathi", "headline_english",
        "takeaways_marathi", "image_search_query"
    ]
}


# -------------------------------------------------------------
# 1. State Tracking & Idempotency (Prevents Duplicate Posts)
# -------------------------------------------------------------
def _load_tracking_data() -> Dict[str, Any]:
    if not TRACKING_FILE.exists():
        return {}
    try:
        with open(TRACKING_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def _save_tracking_data(data: Dict[str, Any]) -> None:
    try:
        with open(TRACKING_FILE, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
    except Exception as e:
        print(f"[ViralNews] Error saving tracking data: {e}", file=sys.stderr)


def is_already_processed(ref_id: str) -> bool:
    """Checks whether this GR was already evaluated / posted to Discord."""
    tracking = _load_tracking_data()
    return str(ref_id) in tracking


def record_gr_processing(ref_id: str, record: Dict[str, Any]) -> None:
    """Saves processing record with timestamp to prevent duplicate posts."""
    tracking = _load_tracking_data()
    tracking[str(ref_id)] = {
        **record,
        "processed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    }
    _save_tracking_data(tracking)


# -------------------------------------------------------------
# 2. Devanagari Unicode Normalization
# -------------------------------------------------------------
def sanitize_devanagari_unicode(text: str) -> str:
    """Fixes broken Devanagari ligatures and malformed OCR combining marks
    (e.g. heals dangling viramas before vowel matras and known OCR quirks like 'मोघर्ाडा' -> 'मोघरपाडा')."""
    # Known government gazette OCR quirks
    text = re.sub(r'मोघ[र्ा]+डा|मोघ:?+र्ाडा', 'मोघरपाडा', text)
    # Remove illegal dangling virama immediately followed by vowel matra
    text = re.sub(r'्([ािीुूृेैोौ])', r'\1', text)
    # Remove literal dotted circles
    text = text.replace('\u25cc', '')
    return text


def normalize_marathi_digits(text: str) -> str:
    """Converts written Marathi number words ('शंभर कोटी') to numeric digits ('₹१०० कोटी')
    and heals broken combining marks."""
    text = sanitize_devanagari_unicode(text)
    for pat, rep in MARATHI_WORD_NUMBERS:
        text = re.sub(pat, rep, text)
    # Ensure ₹ before bare numbers preceding कोटी/लाख if not already present
    text = re.sub(r'(?<![₹\d०-९])([०-९\d]+(?:\.[०-९\d]+)?)\s*(कोटी|लाख)', r'₹\1 \2', text)
    return text


# -------------------------------------------------------------
# 3. LLM Newsworthiness & Headline Synthesis
# -------------------------------------------------------------
def evaluate_gr_newsworthiness(marathi_text: str, gr_title: str = "") -> Dict[str, Any]:
    """Evaluates whether the GR has significant public impact and generates editorial copy."""
    from google import genai
    from google.genai import types

    from genai_client import make_genai_client
    client = make_genai_client(GEMINI_API_KEY)

    prompt = f"""You are the Chief News Editor for a top Maharashtra Regional News Network (like ABP Majha, Lokmat, Maharashtra Times).
Analyze this official Maharashtra Government Resolution (GR) and generate a natural, professional breaking news post.

Title: {gr_title}

Official GR Text:
{marathi_text[:3500]}

Editorial Guidelines:
1. Is this of high public/media interest (e.g. scholarship increase, loan waiver, welfare fund sanction, recruitment, big policy change)?
   - If YES: is_viral: true, viral_score: between 7 and 10.
   - If routine administrative (e.g. minor committee extension): is_viral: false, viral_score: 1-5.

2. Tone & Phrasing (Must look natural and human, NOT robotic/AI-generated):
   - urgency_tag: Clean, normal official news tag like "शासन निर्णय" or "मंत्रिमंडळ निर्णय" or "मोठा निर्णय". (Strictly NO emojis like 🚨, 🔴, and NO slashes).
   - headline_marathi: Crisp, punchy journalistic headline in Marathi (6-10 words). Must be high-impact, e.g. 'स्वाधार योजनेच्या वार्षिक अनुदानात भरघोस वाढ!'.
   - headline_english: A clean, informative 1-sentence English subtitle placed right below the Marathi heading, e.g. 'Annual financial aid increased up to ₹80,000 for students under Dr. Ambedkar Swadhar Scheme'.
   - takeaways_marathi: Exactly 3 crisp, natural bullet points highlighting the real figures (₹८०,०००, ₹६८,०००, etc.) and eligibility criteria in natural, fluent Marathi. Strictly no robotic phrasing and no English words.
   - image_search_query: A 3-5 word English search query for finding an authentic, relevant, high-resolution unwatermarked photo from free libraries (e.g. 'students classroom India', 'farmers field agriculture Maharashtra', 'metro rail construction Mumbai').
   - sector_theme: one of ["STUDENTS_EDUCATION", "FARMERS_AGRICULTURE", "INFRASTRUCTURE_ROADS", "WOMEN_CHILD", "HEALTH_MEDICAL", "RECRUITMENT_JOBS", "GENERAL_ADMIN"].

3. Numerical Digits Rule (CRITICAL):
   - NEVER spell out numbers or amounts in words (e.g. NEVER write 'शंभर कोटी', 'दोनशे कोटी', 'पन्नास लाख', 'ऐंशी हजार').
   - ALWAYS write exact numeric digits with ₹ symbol where applicable (e.g. '₹१०० कोटी', '₹२०० कोटी', '₹५० लाख', '₹८०,०००', '१६७ शेतकरी').
   - Numeric figures MUST be in actual digits in both headline_marathi and takeaways_marathi for high-impact journalism.
"""

    candidate_models = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.5-flash"]
    for model in candidate_models:
        try:
            print(f"[ViralNews] Evaluating newsworthiness with {model}...")
            resp = client.models.generate_content(
                model=model,
                contents=[prompt],
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=VIRAL_EVALUATOR_SCHEMA,
                    temperature=0.1
                )
            )
            return json.loads(resp.text)
        except Exception as e:
            print(f"[ViralNews] Model {model} note: {e}")

    # Fallback default evaluation if API is unreachable
    return {
        "is_viral": False,
        "viral_score": 5,
        "sector_theme": "GENERAL_ADMIN",
        "urgency_tag": "शासन निर्णय",
        "headline_marathi": gr_title[:80],
        "headline_english": "Official Maharashtra Government Resolution",
        "takeaways_marathi": [],
        "image_search_query": "Maharashtra Mantralaya Mumbai",
        "department_name": "महाराष्ट्र शासन",
        "gr_number": "",
        "gr_date": ""
    }


# -------------------------------------------------------------
# 4. Free Unwatermarked Photo Search with Sector Fallback
# -------------------------------------------------------------
def fetch_free_background_photo(query: str, sector_theme: str = "GENERAL_ADMIN") -> str:
    """Queries free photo libraries (Wikimedia Commons) or falls back to curated sector images."""
    clean_query = query.strip()
    fallback_path = SECTOR_FALLBACK_IMAGES.get(sector_theme, str(ASSETS_DIR / "students_education.jpg"))

    if not clean_query:
        return fallback_path if os.path.exists(fallback_path) else ""

    print(f"[ViralNews] 🔍 Searching photo library for: '{clean_query}'...")
    try:
        encoded_q = urllib.parse.quote(clean_query)
        w_url = f"https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch={encoded_q}&gsrnamespace=6&gsrlimit=8&prop=imageinfo&iiprop=url|mime|size&format=json"
        w_req = urllib.request.Request(w_url, headers={"User-Agent": "MahaGRNewsDesk/1.0 (contact@mahagr.info)"})
        
        with urllib.request.urlopen(w_req, timeout=10) as resp:
            data = json.loads(resp.read().decode())
            pages = data.get("query", {}).get("pages", {})
            for pid, p in pages.items():
                infos = p.get("imageinfo", [])
                if not infos:
                    continue
                info = infos[0]
                mime = info.get("mime", "")
                width = info.get("width", 0)
                height = info.get("height", 0)
                img_url = info.get("url", "")

                # Valid high-res landscape/square photo
                if mime in ("image/jpeg", "image/png", "image/jpg") and width >= 800 and height >= 500:
                    out_p = OUTPUT_CARDS_DIR / f"bg_{int(time.time())}_{uuid.uuid4().hex[:6]}.jpg"
                    dl_req = urllib.request.Request(img_url, headers={"User-Agent": "Mozilla/5.0"})
                    with urllib.request.urlopen(dl_req, timeout=15) as dl_resp:
                        img_bytes = dl_resp.read()
                        if len(img_bytes) > 20000:
                            with open(out_p, "wb") as f:
                                f.write(img_bytes)
                            print(f"[ViralNews] ✓ Fetched photo from Wikimedia: {p.get('title')} ({width}x{height})")
                            return str(out_p)
    except Exception as e:
        print(f"[ViralNews] Photo search note ({e}), using sector fallback.")

    if os.path.exists(fallback_path):
        return fallback_path
    return ""


# -------------------------------------------------------------
# 5. Playwright News Card Renderer
# -------------------------------------------------------------
def render_gr_news_card(bg_image_path: str, data: Dict[str, Any], output_png_path: str) -> str:
    """Renders a 1080x1080 publication-grade editorial news card."""
    out_path = Path(output_png_path).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    from playwright.sync_api import sync_playwright
    bg_abs = Path(bg_image_path).resolve().as_posix() if bg_image_path else ""

    urgency_tag = data.get("urgency_tag", "शासन निर्णय")
    urgency_tag = urgency_tag.replace("🚨", "").replace("🔴", "").split("/")[0].strip() or "शासन निर्णय"

    headline_mr = normalize_marathi_digits(data.get("headline_marathi", "महत्त्वाचा शासन निर्णय"))
    headline_en = data.get("headline_english", "Important Government Resolution")

    takeaways = data.get("takeaways_marathi", [])
    bullets_html = ""
    for item in takeaways[:3]:
        clean_item = normalize_marathi_digits(item)
        clean_item = clean_item.replace("शिक्षand च्या", "शिक्षणाच्या").replace(" and ", " आणि ").strip()
        highlighted = re.sub(
            r'(₹[०-९\d,]+(?:\s*(?:कोटीं?चा?|कोटींचे|कोटींच्या|कोटींना|कोटी|लाखां?चा?|लाखांचे|लाखांच्या|लाख|हजार))?|[०-९\d,]+\s*(?:कोटीं?चा?|कोटींचे|कोटींच्या|कोटी|लाखां?चा?|लाख|शेतकरी|पदे))',
            r'<strong>\1</strong>',
            clean_item
        )
        bullets_html += f"""
        <div class="pointer-row">
            <div class="pointer-bullet"></div>
            <div class="pointer-text">{highlighted}</div>
        </div>
        """

    dept = data.get("department_name", "महाराष्ट्र शासन")
    gr_num = data.get("gr_number", "")
    gr_date = data.get("gr_date", "")

    html_content = f"""<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
@import url('https://fonts.googleapis.com/css2?family=Mukta:wght@400;500;600;700;800&family=Inter:wght@400;500;600;700&display=swap');

* {{ box-sizing: border-box; margin: 0; padding: 0; }}

body {{
    width: 1080px;
    height: 1080px;
    overflow: hidden;
    font-family: 'Mukta', sans-serif;
    position: relative;
    background-color: #090d16;
}}

.bg-image {{
    position: absolute;
    top: 0;
    left: 0;
    width: 1080px;
    height: 1080px;
    object-fit: cover;
    z-index: 1;
}}

.editorial-gradient {{
    position: absolute;
    inset: 0;
    z-index: 2;
    background: linear-gradient(
        180deg,
        rgba(9, 13, 22, 0.75) 0%,
        rgba(9, 13, 22, 0.20) 22%,
        rgba(9, 13, 22, 0.50) 40%,
        rgba(9, 13, 22, 0.88) 60%,
        rgba(9, 13, 22, 0.98) 85%,
        rgba(6, 9, 15, 1.0) 100%
    );
}}

.content-container {{
    position: absolute;
    inset: 0;
    z-index: 3;
    padding: 56px 60px 48px 60px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
}}

.header-row {{
    display: flex;
    justify-content: space-between;
    align-items: center;
}}

.news-tag {{
    background: #dc2626;
    color: #ffffff;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: 0.5px;
    padding: 6px 18px;
    border-radius: 4px;
    text-transform: uppercase;
    box-shadow: 0 4px 14px rgba(220, 38, 38, 0.35);
}}

.brand-badge {{
    font-family: 'Inter', sans-serif;
    font-size: 19px;
    font-weight: 700;
    color: #f1f5f9;
    letter-spacing: 0.5px;
    background: rgba(15, 23, 42, 0.75);
    padding: 6px 16px;
    border-radius: 4px;
    border: 1px solid rgba(255, 255, 255, 0.15);
}}

.brand-badge span {{
    color: #38bdf8;
}}

.headline-section {{
    margin-top: auto;
    margin-bottom: 28px;
}}

.accent-bar {{
    width: 52px;
    height: 5px;
    background: #dc2626;
    border-radius: 2px;
    margin-bottom: 14px;
}}

.headline-marathi {{
    font-size: 50px;
    font-weight: 800;
    line-height: 1.22;
    color: #ffffff;
    text-shadow: 0 3px 12px rgba(0, 0, 0, 0.85);
    margin-bottom: 10px;
}}

.headline-english {{
    font-family: 'Inter', sans-serif;
    font-size: 21px;
    font-weight: 500;
    line-height: 1.4;
    color: #cbd5e1;
    text-shadow: 0 2px 8px rgba(0, 0, 0, 0.75);
}}

.editorial-pointers {{
    border-top: 1px solid rgba(255, 255, 255, 0.15);
    padding-top: 24px;
    display: flex;
    flex-direction: column;
    gap: 16px;
}}

.pointer-row {{
    display: flex;
    align-items: flex-start;
    gap: 16px;
}}

.pointer-bullet {{
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #dc2626;
    margin-top: 14px;
    flex-shrink: 0;
}}

.pointer-text {{
    font-size: 24px;
    font-weight: 500;
    color: #f8fafc;
    line-height: 1.45;
}}

.pointer-text strong {{
    font-weight: 800;
    color: #fef08a;
}}

.footer-row {{
    margin-top: 24px;
    padding-top: 16px;
    border-top: 1px solid rgba(255, 255, 255, 0.1);
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 17px;
    color: #94a3b8;
}}

.footer-dept {{
    font-weight: 600;
    color: #cbd5e1;
}}

.footer-meta {{
    font-family: 'Inter', sans-serif;
    font-size: 15px;
    font-weight: 500;
    color: #94a3b8;
    letter-spacing: 0.3px;
}}
</style>
</head>
<body>

<img class="bg-image" src="file:///{bg_abs}" />
<div class="editorial-gradient"></div>

<div class="content-container">
    <div class="header-row">
        <div class="news-tag">{urgency_tag}</div>
        <div class="brand-badge">MahaGR<span>Info</span></div>
    </div>

    <div class="headline-section">
        <div class="accent-bar"></div>
        <div class="headline-marathi">{headline_mr}</div>
        <div class="headline-english">{headline_en}</div>
    </div>

    <div class="editorial-pointers">
        {bullets_html}
    </div>

    <div class="footer-row">
        <div class="footer-dept">{dept}</div>
        <div class="footer-meta">GR No: {gr_num}  •  {gr_date}</div>
    </div>
</div>

</body>
</html>
"""

    temp_id = uuid.uuid4().hex[:8]
    temp_html_path = out_path.parent / f"_temp_{out_path.stem}_{temp_id}.html"
    temp_html_path.write_text(html_content, encoding="utf-8")

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            page = browser.new_page(viewport={"width": 1080, "height": 1080})
            page.goto(f"file:///{temp_html_path.resolve().as_posix()}", wait_until="networkidle")
            page.screenshot(path=str(out_path))
            browser.close()
    finally:
        if temp_html_path.exists():
            temp_html_path.unlink()

    print(f"[ViralNews] ✓ Rendered 1080x1080 Card to: {out_path}")
    return str(out_path)


# -------------------------------------------------------------
# 6. Discord Webhook Multipart Dispatcher
# -------------------------------------------------------------
def dispatch_news_card_to_discord(data: Dict[str, Any], image_path: str, webhook_url: Optional[str] = None) -> bool:
    """Uploads the news card PNG as a native attachment embed to Discord."""
    target_url = webhook_url or DISCORD_NEWS_WEBHOOK
    if not target_url:
        print("[ViralNews] No Discord webhook configured.")
        return False

    boundary = "----MahaGRNewsBoundary" + str(int(time.time()))

    with open(image_path, "rb") as f:
        img_bytes = f.read()

    filename = Path(image_path).name
    tag = data.get("urgency_tag", "शासन निर्णय").replace("🚨", "").replace("🔴", "").strip()
    headline_clean = normalize_marathi_digits(data.get("headline_marathi", ""))

    embed = {
        "title": f"[{tag}] {headline_clean}",
        "description": f"*{data.get('headline_english', '')}*",
        "color": 0xdc2626, # Editorial Crimson
        "image": {"url": f"attachment://{filename}"},
        "fields": [
            {
                "name": "📌 महत्त्वाचे मुद्दे",
                "value": "\n".join([f"• {normalize_marathi_digits(t)}" for t in data.get("takeaways_marathi", [])]),
                "inline": False
            },
            {
                "name": "🏛️ विभाग",
                "value": data.get("department_name", "N/A"),
                "inline": True
            },
            {
                "name": "📄 शासन निर्णय सांकेतांक",
                "value": f"`{data.get('gr_number', '')}`",
                "inline": True
            }
        ],
        "footer": {
            "text": "MahaGRInfo • Official Gazette Intelligence",
            "icon_url": "https://raw.githubusercontent.com/Apex37/GR-Portal/main/mitra-emblem-clean.png"
        },
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    }

    payload_json = {
        "username": "MahaGR News Desk",
        "avatar_url": "https://raw.githubusercontent.com/Apex37/GR-Portal/main/mitra-emblem-clean.png",
        "embeds": [embed]
    }

    body = bytearray()
    body.extend(f"--{boundary}\r\n".encode("utf-8"))
    body.extend(b'Content-Disposition: form-data; name="payload_json"\r\n')
    body.extend(b'Content-Type: application/json\r\n\r\n')
    body.extend(json.dumps(payload_json).encode("utf-8"))
    body.extend(b"\r\n")

    body.extend(f"--{boundary}\r\n".encode("utf-8"))
    body.extend(f'Content-Disposition: form-data; name="files[0]"; filename="{filename}"\r\n'.encode("utf-8"))
    body.extend(b'Content-Type: image/png\r\n\r\n')
    body.extend(img_bytes)
    body.extend(b"\r\n")
    body.extend(f"--{boundary}--\r\n".encode("utf-8"))

    req = urllib.request.Request(
        target_url,
        data=bytes(body),
        headers={
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "User-Agent": "MahaGR-NewsDesk/1.0"
        }
    )

    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE

    try:
        with urllib.request.urlopen(req, context=ctx, timeout=15) as res:
            if res.status in (200, 204):
                print(f"[ViralNews] ✓ Successfully broadcasted News Card to Discord! (Status {res.status})")
                return True
    except Exception as e:
        print(f"[ViralNews] Discord broadcast failed: {e}", file=sys.stderr)
        return False
    return False


# -------------------------------------------------------------
# 7. Main Integration Entry Point for scraper / classifier
# -------------------------------------------------------------
def process_gr_for_viral_news(gr: Dict[str, Any], classification: Optional[Dict[str, Any]] = None) -> Optional[Dict[str, Any]]:
    """
    Main hook called by classifier.py or scraper.py.
    Checks idempotency, evaluates viral score, renders card, and broadcasts.
    Wrapped in error handling so it NEVER crashes the main scraper run.
    """
    ref_id = str(gr.get("referenceNumber") or gr.get("reference_id") or "")
    if not ref_id:
        return None

    # 1. Idempotency Check
    if is_already_processed(ref_id):
        return None

    title = gr.get("title", "")
    dept = gr.get("departmentName") or gr.get("department") or ""
    date_str = gr.get("grDate") or gr.get("date") or ""
    pdf_url = gr.get("pdfLink") or gr.get("url") or ""

    # 2. Fast Pre-Filter (skip obvious low-impact administrative items)
    if classification:
        intent = classification.get("intent", "")
        audience = classification.get("audience_scope", "")
        if intent in ("GENERAL_ADMINISTRATIVE", "TRANSFER_AND_POSTING", "SERVICE_RULES_AND_CADRE", "COMMITTEE_AND_INQUIRY") and audience != "CITIZEN_PUBLIC":
            record_gr_processing(ref_id, {"is_viral": False, "reason": "fast_filter_administrative"})
            return None

    try:
        # 3. Extract text from PDF if available
        full_text = title
        if pdf_url:
            try:
                import pymupdf
                pdf_cache_path = DATA_DIR / f"{ref_id}.pdf"
                if not pdf_cache_path.exists():
                    ctx = ssl.create_default_context()
                    ctx.check_hostname = False
                    ctx.verify_mode = ssl.CERT_NONE
                    dl_req = urllib.request.Request(pdf_url, headers={"User-Agent": "Mozilla/5.0"})
                    with urllib.request.urlopen(dl_req, context=ctx, timeout=12) as r:
                        with open(pdf_cache_path, "wb") as pf:
                            pf.write(r.read())

                if pdf_cache_path.exists():
                    doc = pymupdf.open(str(pdf_cache_path))
                    pdf_text = ""
                    for p in doc[:3]: # first 3 pages
                        pdf_text += p.get_text() + "\n"
                    if len(pdf_text.strip()) > 50:
                        full_text = pdf_text
            except Exception as pe:
                print(f"[ViralNews] PDF extract notice ({pe}), using title.")

        # 4. LLM Evaluation
        eval_result = evaluate_gr_newsworthiness(full_text, title)
        eval_result["gr_number"] = ref_id
        eval_result["department_name"] = dept or eval_result.get("department_name", "")
        eval_result["gr_date"] = date_str or eval_result.get("gr_date", "")

        is_viral = eval_result.get("is_viral", False)
        viral_score = eval_result.get("viral_score", 0)

        # 5. Check Threshold
        if not is_viral or viral_score < 7:
            record_gr_processing(ref_id, {"is_viral": False, "viral_score": viral_score})
            return None

        print(f"\n[ViralNews] 🔥 High-Impact GR Detected! Ref: {ref_id} (Score: {viral_score}/10)")
        print(f"            Headline: {eval_result.get('headline_marathi')}")

        # 6. Fetch Background Photo
        search_q = eval_result.get("image_search_query", "Maharashtra Mantralaya")
        sector_theme = eval_result.get("sector_theme", "GENERAL_ADMIN")
        bg_photo = fetch_free_background_photo(search_q, sector_theme=sector_theme)

        # 7. Render 1080x1080 News Card
        card_path = str(OUTPUT_CARDS_DIR / f"news_card_{ref_id}.png")
        rendered_card = render_gr_news_card(bg_photo, eval_result, card_path)

        # 8. Dispatch to Discord
        delivered = dispatch_news_card_to_discord(eval_result, rendered_card)

        # 9. Record Success
        record_gr_processing(ref_id, {
            "is_viral": True,
            "viral_score": viral_score,
            "card_path": rendered_card,
            "discord_delivered": delivered,
            "headline_marathi": eval_result.get("headline_marathi"),
            "headline_english": eval_result.get("headline_english")
        })

        return {
            "ref_id": ref_id,
            "is_viral": True,
            "viral_score": viral_score,
            "card_path": rendered_card,
            "discord_delivered": delivered
        }
    except Exception as e:
        print(f"[ViralNews] Error processing GR {ref_id}: {e}", file=sys.stderr)
        return None


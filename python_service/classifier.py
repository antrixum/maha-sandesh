"""
GR 5D Waterfall Classifier Module
Handles Phase 0 Regex Bypass, Phase 1 Gemini Flash Structured Classification,
Maharashtra District validation, and Discord 5D Webhook dispatch.
"""

import os
import sys
import re
import json
import warnings
import urllib.request
from typing import List, Literal, Optional, Dict, Any
from pydantic import BaseModel, Field
from dotenv import load_dotenv

warnings.filterwarnings("ignore", message=".*automatic function calling.*")

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

from pathlib import Path

# Ensure environment variables are loaded
load_dotenv()
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
DISCORD_PROCESSED_WEBHOOK = os.getenv("DISCORD_PROCESSED_GR_WEBHOOK_URL")

from geography import (
    MAHARASHTRA_DIVISIONS,
    MAHARASHTRA_DISTRICTS,
    MAHARASHTRA_REGIONS,
    normalize_district,
    normalize_division,
    normalize_region,
    detect_geography_from_text,
    DIVISIONS,
    DISTRICTS,
    REGIONS
)

# -------------------------------------------------------------
# 1. Structured Output Schema for Gemini
# -------------------------------------------------------------
class GeographyOutput(BaseModel):
    level: Literal["STATEWIDE", "REGION", "DIVISIONAL", "DISTRICT", "NOT_SPECIFIED"]
    regions: List[str] = Field(
        default_factory=list,
        description="Macro-regions if mentioned: VIDARBHA, MARATHWADA, KHANDESH, WESTERN_MAHARASHTRA, KONKAN_REGION, MMR"
    )
    divisions: List[str] = Field(
        default_factory=list,
        description="Maharashtra administrative division(s) if mentioned: Konkan, Pune, Nashik, Chhatrapati Sambhajinagar, Amravati, Nagpur"
    )
    districts: List[str] = Field(
        default_factory=list,
        description="Standard Maharashtra district names mentioned (e.g. Pune, Nashik, Nagpur, Ahilyanagar, Chhatrapati Sambhajinagar, Dharashiv, etc.)"
    )

class ClassificationOutput(BaseModel):
    intent: Literal[
        "WELFARE_AND_SUBSIDY",
        "FUND_SANCTION_AND_BUDGET",
        "BANKING_AND_FINANCE",
        "POLICY_AND_REGULATION",
        "TENDER_AND_PROCUREMENT",
        "RECRUITMENT_AND_VACANCY",
        "SERVICE_RULES_AND_CADRE",
        "TRANSFER_AND_POSTING",
        "COMMITTEE_AND_INQUIRY",
        "INFRASTRUCTURE_PROJECT",
        "GENERAL_ADMINISTRATIVE"
    ]
    audience_scope: Literal[
        "POLITICAL_LEADERSHIP",
        "BUREAUCRACY_OFFICIALS",
        "COMMERCIAL_VENDOR",
        "CITIZEN_PUBLIC"
    ] = Field(
        description="Target audience: POLITICAL_LEADERSHIP for fund sanctions/major welfare/high-level transfers; BUREAUCRACY_OFFICIALS for routine service rules/cadre seniority/internal HR; COMMERCIAL_VENDOR for tenders; CITIZEN_PUBLIC for general public welfare."
    )
    beneficiaries: List[str] = Field(
        description="Target groups: FARMERS, STUDENTS, TEACHERS, WOMEN, TRIBAL, CONTRACTORS, GOVT_EMPLOYEES, NOT_APPLICABLE"
    )
    geography: GeographyOutput
    is_amendment: bool = Field(description="True if Corrigendum (शुद्धीपत्रक), extension (मुदतवाढ), or amendment.")
    status: Literal["COMPLETE", "AMBIGUOUS_NEEDS_CONTEXT"] = "COMPLETE"
    confidence_score: float = Field(default=0.95, ge=0.0, le=1.0)
    summary_en: str = Field(
        description=(
            "Authoritative and engaging English executive summary (1–2 punchy sentences) explaining the key decision, operational mandate, and real-world ground impact. "
            "TONE: High-impact, authoritative, and engaging. Lead directly with decisive active power verbs (e.g., 'Sanctions ₹X Cr', 'Mandates', 'Disburses', 'Establishes', 'Restructures', 'Directs', 'Deploys'). "
            "STRICT RULES: DO NOT repeat, translate, or paraphrase the title. "
            "NEVER start with 'Regarding the...', 'In connection with...', 'Government resolution regarding...', 'Approval granted for...', 'This resolution...', or 'The government has...'. "
            "Focus on tangible impact: Include exact figures and scheme names, who benefits or complies, and what changes immediately in practice."
        )
    )

class BatchItemClassification(ClassificationOutput):
    ref_id: str = Field(description="The exact referenceNumber or reference_id provided in the input prompt")

class BatchClassificationResponse(BaseModel):
    items: List[BatchItemClassification]



# -------------------------------------------------------------
# 2. Classification Telemetry Tracker
# -------------------------------------------------------------
class ClassificationTelemetry:
    def __init__(self):
        self.llm_calls_count = 0
        self.regex_bypass_count = 0
        self.failed_calls_count = 0
        self.models_used: Dict[str, int] = {}
        self.audience_counts: Dict[str, int] = {}

    def record_regex_bypass(self):
        self.regex_bypass_count += 1

    def record_llm_call(self, model: str, success: bool = True):
        self.llm_calls_count += 1
        self.models_used[model] = self.models_used.get(model, 0) + 1
        if not success:
            self.failed_calls_count += 1

    def record_classification(self, classification: Dict[str, Any]):
        scope = classification.get("audience_scope", "UNKNOWN")
        self.audience_counts[scope] = self.audience_counts.get(scope, 0) + 1

    def to_dict(self) -> Dict[str, Any]:
        return {
            "llm_calls_count": self.llm_calls_count,
            "regex_bypass_count": self.regex_bypass_count,
            "failed_calls_count": self.failed_calls_count,
            "models_used": self.models_used,
            "audience_counts": self.audience_counts,
        }


# -------------------------------------------------------------
# 3. Phase 0 Regex Bypass
# -------------------------------------------------------------
def check_phase_0_regex(title: str) -> Optional[Dict[str, Any]]:
    is_seniority = bool(re.search(r'(?:seniority\s*list|सेवाज्येष्ठता|ज्येष्ठता\s*सूची|हजेरी|कालबद्ध\s*पदोन्नती)', title, re.IGNORECASE))
    is_amendment = bool(re.search(r'(?:शुद्धीपत्रक|िुद्धीपिक|सुधारित|मुदतवाढ)', title, re.IGNORECASE))

    if is_seniority:
        return {
            "intent": "SERVICE_RULES_AND_CADRE",
            "audience_scope": "BUREAUCRACY_OFFICIALS",
            "beneficiaries": ["GOVT_EMPLOYEES"],
            "geography": {
                "level": "STATEWIDE",
                "regions": [],
                "divisions": [],
                "districts": []
            },
            "is_amendment": is_amendment,
            "status": "COMPLETE",
            "confidence_score": 0.99,
            "summary_en": "Publishes updated cadre seniority list to regulate civil service promotions and administrative postings.",
            "source": "PHASE_0_REGEX"
        }
    return None


# -------------------------------------------------------------
# 4. Gemini Flash Calling with Model Fallback & Telemetry
# -------------------------------------------------------------
_genai_client = None

def get_genai_client():
    global _genai_client
    if _genai_client is None:
        from google import genai
        key = GEMINI_API_KEY or os.getenv("GEMINI_API_KEY")
        if not key:
            raise ValueError("GEMINI_API_KEY is not configured in environment")
        _genai_client = genai.Client(api_key=key)
    return _genai_client

def classify_with_gemini(
    title: str,
    dept_name: str,
    telemetry: Optional[ClassificationTelemetry] = None
) -> Dict[str, Any]:
    client = get_genai_client()
    prompt = f"""You are an expert administrative intelligence agent classifying Maharashtra Government Resolutions (GRs).

Department: {dept_name}
Title: {title}

Classify the document according to the JSON schema.
- For constituency fund allocations, district funds (DPDC), and major public schemes, set audience_scope = 'POLITICAL_LEADERSHIP'.
- For routine employee matters, set audience_scope = 'BUREAUCRACY_OFFICIALS'.
- For tenders/contracts, set audience_scope = 'COMMERCIAL_VENDOR'.
- For public welfare/subsidies, set audience_scope = 'CITIZEN_PUBLIC'.
- For Intent:
  - If related to banking, cooperative banks (DCCB, MSC Bank), credit societies (पतसंस्था), NABARD, crop loans (पीक कर्ज), loan waivers (कर्जमाफी/कर्जमुक्ती), interest subventions (व्याज परतावा), bank guarantees (बँक हमी), institutional finance, or SLBC meetings, set intent = 'BANKING_AND_FINANCE'.
- For Geography:
  - If statewide, level = 'STATEWIDE'.
  - If a macro-region is mentioned (e.g. विदर्भ, मराठवाडा, खान्देश, MMR), set regions = ['VIDARBHA', 'MARATHWADA', etc.].
  - If an administrative division is mentioned (e.g. कोकण विभाग, पुणे विभाग, नाशिक विभाग, छत्रपती संभाजीनगर विभाग, अमरावती विभाग, नागपूर विभाग), set divisions = ['Konkan', 'Pune', etc.].
  - If specific districts are mentioned (e.g. पुणे, सातारा, अहिल्यानगर/अहमदनगर, छत्रपती संभाजीनगर/औरंगाबाद, धाराशिव/उस्मानाबाद, ठाणे, नागपूर), set districts = ['Pune', 'Ahilyanagar', etc.].
- Summary Rules (MANDATORY & STRICT):
  - TONE MUST BE AUTHORITATIVE & ENGAGING: Write in a commanding, high-impact executive tone that hooks the reader. Avoid passive bureaucratic paperwork speak.
  - LEAD WITH ACTIVE POWER VERBS: Begin directly with decisive verbs (e.g. 'Sanctions ₹192.30 Cr for...', 'Mandates statewide adoption of...', 'Disburses relief to...', 'Restructures committee overseeing...', 'Directs immediate deployment of...').
  - CITE EXACT METRICS & SCHEMES: Mention exact monetary figures (in Lakhs/Crores), hectares, capacities, quotas, and official scheme names (e.g. PoCRA, e-Office, DPDC) instead of vague generalities.
  - DO NOT repeat, rephrase, or translate the document title! The user already reads the title.
  - NEVER start with 'Regarding...', 'In connection with...', 'Approval granted for...', 'Government resolution regarding...', 'This resolution...', or 'The government has...'.
  - ENGAGING GROUND IMPACT: Provide 1–2 punchy, authoritative sentences explaining the operational reality:
    * What decisive administrative decree is enacted? (e.g. Releases ₹192.30 Cr under Phase-2 PoCRA; dissolves the Nashik Kumbh Mela 2027 preparatory committee; diverts 233.00 ha forest land for 3,000 MW hydro project).
    * Who is affected and what changes immediately? (e.g. Subsidies directly credited to farmers via DBT; paper correspondence shifts fully to e-Office; promotion lists take effect).
"""
    candidate_models = ["gemini-3.5-flash-lite", "gemini-3.5-flash"]
    last_err = None
    for model_name in candidate_models:
        try:
            if telemetry:
                telemetry.record_llm_call(model_name, success=True)
            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config={
                    "response_mime_type": "application/json",
                    "response_schema": ClassificationOutput,
                    "temperature": 0.1,
                }
            )
            result = json.loads(response.text)
            result["source"] = f"PHASE_1_{model_name.upper()}"
            return result
        except Exception as e:
            if telemetry:
                telemetry.record_llm_call(model_name, success=False)
            last_err = e
            print(f"    (Model {model_name} failed: {e}. Trying fallback...)", flush=True)

    raise last_err or RuntimeError("All Gemini candidate models failed.")


def classify_batch_with_gemini(
    gr_batch: List[Dict[str, Any]],
    telemetry: Optional[ClassificationTelemetry] = None
) -> Dict[str, Dict[str, Any]]:
    client = get_genai_client()
    prompt = f"""You are an expert administrative intelligence agent classifying Maharashtra Government Resolutions (GRs).
Classify each resolution in this batch into the structured schema.
- For constituency fund allocations, district funds (DPDC), and major public schemes, set audience_scope = 'POLITICAL_LEADERSHIP'.
- For routine employee matters, set audience_scope = 'BUREAUCRACY_OFFICIALS'.
- For tenders/contracts, set audience_scope = 'COMMERCIAL_VENDOR'.
- For public welfare/subsidies, set audience_scope = 'CITIZEN_PUBLIC'.
- For Intent:
  - If related to banking, cooperative banks (DCCB, MSC Bank), credit societies (पतसंस्था), NABARD, crop loans (पीक कर्ज), loan waivers (कर्जमाफी/कर्जमुक्ती), interest subventions (व्याज परतावा), bank guarantees (बँक हमी), institutional finance, or SLBC meetings, set intent = 'BANKING_AND_FINANCE'.
- For Geography:
  - If statewide, level = 'STATEWIDE'.
  - If a macro-region is mentioned (e.g. विदर्भ, मराठवाडा, खान्देश, MMR), set regions = ['VIDARBHA', 'MARATHWADA', etc.].
  - If an administrative division is mentioned (e.g. कोकण विभाग, पुणे विभाग, नाशिक विभाग, छत्रपती संभाजीनगर विभाग, अमरावती विभाग, नागपूर विभाग), set divisions = ['Konkan', 'Pune', etc.].
  - If specific districts are mentioned (e.g. पुणे, सातारा, अहिल्यानगर/अहमदनगर, छत्रपती संभाजीनगर/औरंगाबाद, धाराशिव/उस्मानाबाद, ठाणे, नागपूर), set districts = ['Pune', 'Ahilyanagar', etc.].
- Summary Rules (MANDATORY & STRICT):
  - TONE MUST BE AUTHORITATIVE & ENGAGING: Write in a commanding, high-impact executive tone that hooks the reader. Avoid passive bureaucratic paperwork speak.
  - LEAD WITH ACTIVE POWER VERBS: Begin directly with decisive verbs (e.g. 'Sanctions ₹192.30 Cr for...', 'Mandates statewide adoption of...', 'Disburses relief to...', 'Restructures committee overseeing...', 'Directs immediate deployment of...').
  - CITE EXACT METRICS & SCHEMES: Mention exact monetary figures (in Lakhs/Crores), hectares, capacities, quotas, and official scheme names (e.g. PoCRA, e-Office, DPDC) instead of vague generalities.
  - DO NOT repeat, rephrase, or translate the document title! The user already reads the title.
  - NEVER start with 'Regarding...', 'In connection with...', 'Approval granted for...', 'Government resolution regarding...', 'This resolution...', or 'The government has...'.
  - ENGAGING GROUND IMPACT: Provide 1–2 punchy, authoritative sentences explaining the operational reality:
    * What decisive administrative decree is enacted? (e.g. Releases ₹192.30 Cr under Phase-2 PoCRA; dissolves the Nashik Kumbh Mela 2027 preparatory committee; diverts 233.00 ha forest land for 3,000 MW hydro project).
    * Who is affected and what changes immediately? (e.g. Subsidies directly credited to farmers via DBT; paper correspondence shifts fully to e-Office; promotion lists take effect).

Resolutions to classify in this batch:
"""
    for i, gr in enumerate(gr_batch, 1):
        ref_id = gr.get("referenceNumber") or gr.get("reference_id") or f"row-{i}"
        dept = gr.get("departmentName") or gr.get("department") or "Unknown"
        title = gr.get("title", "")
        prompt += f"\n[{i}] Ref ID: {ref_id}\nDepartment: {dept}\nTitle: {title}\n"

    candidate_models = ["gemini-3.5-flash-lite", "gemini-3.5-flash"]
    last_err = None
    for model_name in candidate_models:
        try:
            if telemetry:
                telemetry.record_llm_call(model_name, success=True)
            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config={
                    "response_mime_type": "application/json",
                    "response_schema": BatchClassificationResponse,
                    "temperature": 0.1,
                }
            )
            result = json.loads(response.text)
            classified_map = {}
            for item in result.get("items", []):
                item_dict = dict(item)
                item_ref_id = item_dict.pop("ref_id", None)
                if item_ref_id:
                    item_dict["source"] = f"PHASE_1_BATCH_{model_name.upper()}"
                    classified_map[str(item_ref_id)] = item_dict

            return classified_map
        except Exception as e:
            if telemetry:
                telemetry.record_llm_call(model_name, success=False)
            last_err = e
            print(f"    (Batch call with {model_name} failed: {e}. Trying fallback...)", flush=True)

    raise last_err or RuntimeError("All Gemini candidate models failed for batch.")



# -------------------------------------------------------------
# 4. Invariant Validation (Guardrails)
# -------------------------------------------------------------
def apply_invariants(title: str, classification: Dict[str, Any]) -> Dict[str, Any]:
    # Invariant 1: Seniority lists CANNOT be political
    if re.search(r'(?:seniority\s*list|सेवाज्येष्ठता|ज्येष्ठता\s*सूची)', title, re.IGNORECASE):
        classification["audience_scope"] = "BUREAUCRACY_OFFICIALS"
        classification["intent"] = "SERVICE_RULES_AND_CADRE"

    # Invariant 2: Direct crore/fund sanction keywords elevation
    if any(k in title for k in ["निधी मंजूर", "कोटी", "अंदाजपत्रकीय तरतूद"]):
        classification["intent"] = "FUND_SANCTION_AND_BUDGET"
        if classification["audience_scope"] != "COMMERCIAL_VENDOR":
            classification["audience_scope"] = "POLITICAL_LEADERSHIP"

    # Invariant 2b: Banking & Credit Resolution Tagging
    banking_pattern = r'(?:बँक|बँका|नाबार्ड|NABARD|DCCB|पतसंस्था|पीक\s*कर्ज|कर्जमाफी|कर्जमुक्ती|व्याज\s*परतावा|व्याज\s*सवलत|बँक\s*हमी|संस्थात्मक\s*वित्त|SLBC|राज्यस्तरीय\s*बँकर्स|शेतकरी\s*सन्मान\s*योजना)'
    if re.search(banking_pattern, title, re.IGNORECASE):
        if classification.get("intent") not in ["SERVICE_RULES_AND_CADRE", "COMMITTEE_AND_INQUIRY"]:
            classification["intent"] = "BANKING_AND_FINANCE"

    # Invariant 3: Sanitize, normalize, and extract Geography
    geo = classification.get("geography", {})

    # 1. Normalize and canonicalize Gemini's output
    raw_districts = geo.get("districts", [])
    valid_districts: Set[str] = set()
    for d in raw_districts:
        norm = normalize_district(d)
        if norm:
            valid_districts.add(norm)

    raw_divisions = geo.get("divisions", [])
    valid_divisions: Set[str] = set()
    for div in raw_divisions:
        norm = normalize_division(div)
        if norm:
            valid_divisions.add(norm)

    raw_regions = geo.get("regions", [])
    valid_regions: Set[str] = set()
    for reg in raw_regions:
        norm = normalize_region(reg)
        if norm:
            valid_regions.add(norm)

    # 2. Deterministic Regex scan on Marathi title to catch any missed geography
    detected = detect_geography_from_text(title)
    valid_districts.update(detected["districts"])
    valid_divisions.update(detected["divisions"])
    valid_regions.update(detected["regions"])

    final_districts = sorted(list(valid_districts))
    final_divisions = sorted(list(valid_divisions))
    final_regions = sorted(list(valid_regions))

    geo["districts"] = final_districts
    geo["divisions"] = final_divisions
    geo["regions"] = final_regions

    # 3. Accurately set geographic level hierarchy
    if final_districts:
        geo["level"] = "DISTRICT"
    elif final_divisions:
        geo["level"] = "DIVISIONAL"
    elif final_regions:
        geo["level"] = "REGION"
    elif geo.get("level") not in ["STATEWIDE", "NOT_SPECIFIED"]:
        geo["level"] = "STATEWIDE"

    classification["geography"] = geo

    # 4. Polish summary_en to remove repetitive bureaucratic boilerplate
    raw_summary = classification.get("summary_en", "").strip()
    if raw_summary:
        cleaned_summary = re.sub(
            r'^(?:regarding\s+(?:the\s+)?|in\s+connection\s+with\s+(?:the\s+)?|government\s+resolution\s+(?:regarding|about)\s+(?:the\s+)?|approval\s+granted\s+for\s+(?:the\s+)?|this\s+resolution\s+(?:states|mandates|approves|is\s+about)?\s*(?:that\s+)?|the\s+government\s+has\s+(?:decided\s+to\s+|approved\s+)?)',
            '',
            raw_summary,
            flags=re.IGNORECASE
        ).strip()
        if cleaned_summary and len(cleaned_summary) > 10:
            classification["summary_en"] = cleaned_summary[0].upper() + cleaned_summary[1:]

    return classification


# -------------------------------------------------------------
# 5. Discord Webhook Card Dispatcher
# -------------------------------------------------------------
def send_discord_card(gr: Dict[str, Any], classification: Dict[str, Any]) -> Optional[int]:
    webhook_url = DISCORD_PROCESSED_WEBHOOK or os.getenv("DISCORD_PROCESSED_GR_WEBHOOK_URL")
    if not webhook_url:
        return None

    color_map = {
        "POLITICAL_LEADERSHIP": 0xE74C3C,  # Crimson Red
        "CITIZEN_PUBLIC": 0x2ECC71,        # Emerald Green
        "COMMERCIAL_VENDOR": 0xF39C12,     # Amber Orange
        "BUREAUCRACY_OFFICIALS": 0x3498DB  # Blue
    }
    color = color_map.get(classification["audience_scope"], 0x95A5A6)

    geo = classification.get("geography", {})
    districts = geo.get("districts", [])
    divisions = geo.get("divisions", [])
    regions = geo.get("regions", [])

    geo_parts = []
    if regions:
        geo_parts.append(f"Region: {', '.join(regions)}")
    if divisions:
        geo_parts.append(f"Div: {', '.join(divisions)}")
    if districts:
        geo_parts.append(f"Dist: {', '.join(districts)}")

    dist_str = " | ".join(geo_parts) if geo_parts else geo.get("level", "STATEWIDE")

    ref_id = gr.get("referenceNumber") or gr.get("reference_id") or "N/A"
    dept = gr.get("departmentName") or gr.get("department") or "Government Resolution"
    date_str = gr.get("grDate") or gr.get("date") or "Today"
    pdf_url = gr.get("pdfLink") or gr.get("url") or ""
    title_text = gr.get("title", "")

    def format_pipeline_lineage(src: str) -> str:
        s = (src or "").upper()
        if "REGEX" in s:
            return "⚡ `Portal Table` ➔ `Phase 0 Regex Fast-Bypass` *(0 tokens, 0ms)*"
        elif "VISION" in s or "OCR" in s:
            return "👁️ `Ambiguous Title` ➔ `HTTP 206 Peek (128KB)` ➔ `Gemini Vision OCR`"
        elif "BATCH" in s:
            model = "Gemini 3.5 Flash-Lite" if "LITE" in s else "Gemini 3.5 Flash"
            return f"🤖 `Portal Table` ➔ `Phase 1 Batch (3 GRs)` ➔ `{model}`"
        else:
            model = "Gemini 3.5 Flash-Lite" if "LITE" in s else "Gemini 3.5 Flash"
            return f"🤖 `Portal Table` ➔ `Phase 1 Direct` ➔ `{model}`"

    def format_pipeline_short(src: str) -> str:
        s = (src or "").upper()
        if "REGEX" in s:
            return "Phase 0 (Regex 0-Token)"
        elif "VISION" in s or "OCR" in s:
            return "Phase 2 (Vision OCR)"
        elif "BATCH" in s:
            return "Phase 1 (Table Batch ➔ Flash)"
        else:
            return "Phase 1 (Table Text ➔ Flash)"

    raw_source = classification.get("source", "AUTO")
    pipeline_lineage = format_pipeline_lineage(raw_source)
    pipeline_short = format_pipeline_short(raw_source)

    conf = classification.get("confidence_score", 0.95)
    fields = [
        {"name": "🏛️ Audience", "value": f"`{classification.get('audience_scope', 'CITIZEN_PUBLIC')}`", "inline": True},
        {"name": "⚡ Intent", "value": f"`{classification.get('intent', 'GENERAL_ADMINISTRATIVE')}`", "inline": True},
        {"name": "👥 Beneficiary", "value": ", ".join(classification.get("beneficiaries", [])) or "None", "inline": True},
        {"name": "📍 Geography", "value": dist_str, "inline": True},
        {"name": "🏷️ Confidence", "value": f"{conf*100:.0f}%", "inline": True},
        {"name": "⚙️ Processing Pipeline", "value": pipeline_lineage, "inline": False},
        {"name": "📝 Summary", "value": classification.get("summary_en", "N/A"), "inline": False}
    ]

    payload = {
        "embeds": [{
            "title": f"📄 {dept[:80]}",
            "description": f"**Ref ID:** `{ref_id}` | **Date:** {date_str}\n\n**Subject:**\n{title_text[:280]}...",
            "url": pdf_url,
            "color": color,
            "fields": fields,
            "footer": {"text": f"Pipeline: {pipeline_short} • Maharashtra GR Intelligence"}
        }]
    }

    req = urllib.request.Request(
        webhook_url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": "Mozilla/5.0"}
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status
    except Exception as e:
        print(f"Error posting to Discord: {e}", flush=True)
        return None


# -------------------------------------------------------------
# 6. Unified Classification & Broadcast Function
# -------------------------------------------------------------
def classify_and_broadcast_resolution(
    gr: Dict[str, Any],
    telemetry: Optional[ClassificationTelemetry] = None
) -> Dict[str, Any]:
    title = gr.get("title", "")
    dept = gr.get("departmentName") or gr.get("department") or ""

    # Phase 0: Regex
    classification = check_phase_0_regex(title)
    if classification:
        if telemetry:
            telemetry.record_regex_bypass()
    else:
        # Phase 1: Gemini
        classification = classify_with_gemini(title, dept, telemetry=telemetry)

    # Invariant guardrails
    classification = apply_invariants(title, classification)

    if telemetry:
        telemetry.record_classification(classification)

    # Dispatch to Discord
    send_discord_card(gr, classification)

    # Attach classification metadata to GR dictionary
    enriched_gr = {**gr, "classification": classification}
    return enriched_gr


def process_resolution_batch(
    resolutions: List[Dict[str, Any]],
    telemetry: Optional[ClassificationTelemetry] = None,
    batch_size: int = 3
) -> List[Dict[str, Any]]:
    if telemetry is None:
        telemetry = ClassificationTelemetry()

    print(f"\n[Classifier] Starting 5D Waterfall processing for {len(resolutions)} resolution(s)...", flush=True)

    results_by_ref: Dict[str, Dict[str, Any]] = {}
    needs_llm: List[Dict[str, Any]] = []

    # 1. Phase 0: Instant Regex Bypass on all incoming GRs (0 tokens, 0ms)
    for gr in resolutions:
        ref_id = str(gr.get("referenceNumber") or gr.get("reference_id") or "")
        title = gr.get("title", "")
        regex_class = check_phase_0_regex(title)
        if regex_class:
            if telemetry:
                telemetry.record_regex_bypass()
                telemetry.record_classification(regex_class)
            enriched = {**gr, "classification": regex_class}
            send_discord_card(gr, regex_class)
            results_by_ref[ref_id] = enriched
            print(f"    [Phase 0 Regex Bypass] GR {ref_id} -> {regex_class['audience_scope']} (0 tokens)", flush=True)
        else:
            needs_llm.append(gr)

    # 2. Phase 1: True LLM Batching for all remaining GRs
    if needs_llm:
        print(f"[Classifier] Batch-classifying {len(needs_llm)} resolution(s) with Gemini in batches of {batch_size}...", flush=True)
        for i in range(0, len(needs_llm), batch_size):
            chunk = needs_llm[i:i + batch_size]
            try:
                classified_map = classify_batch_with_gemini(chunk, telemetry=telemetry)
                for gr in chunk:
                    ref_id = str(gr.get("referenceNumber") or gr.get("reference_id") or "")
                    classification = classified_map.get(ref_id)
                    if not classification:
                        # Fallback to single if not in batch map
                        classification = classify_with_gemini(
                            gr.get("title", ""),
                            gr.get("departmentName") or gr.get("department") or "",
                            telemetry=telemetry
                        )
                    classification = apply_invariants(gr.get("title", ""), classification)
                    if telemetry:
                        telemetry.record_classification(classification)
                    enriched = {**gr, "classification": classification}
                    send_discord_card(gr, classification)
                    results_by_ref[ref_id] = enriched
                    print(f"    -> GR {ref_id} tagged as `{classification['audience_scope']}` ({classification['intent']})", flush=True)
            except Exception as batch_err:
                print(f"[!] Batch classification failed: {batch_err}. Falling back to 1-by-1...", flush=True)
                for gr in chunk:
                    ref_id = str(gr.get("referenceNumber") or gr.get("reference_id") or "")
                    try:
                        enriched = classify_and_broadcast_resolution(gr, telemetry=telemetry)
                        results_by_ref[ref_id] = enriched
                    except Exception as err:
                        print(f"    [!] Failed to classify GR {ref_id}: {err}", flush=True)
                        results_by_ref[ref_id] = gr

    # Maintain original order
    ordered_results = []
    for gr in resolutions:
        ref_id = str(gr.get("referenceNumber") or gr.get("reference_id") or "")
        ordered_results.append(results_by_ref.get(ref_id, gr))

    print(f"[Classifier] Completed 5D processing for {len(ordered_results)} resolution(s).\n", flush=True)

    # -------------------------------------------------------------
    # Phase 7: Autonomous Viral News Card Generator & Broadcast
    # -------------------------------------------------------------
    try:
        from viral_news_service import process_gr_for_viral_news
        for item in ordered_results:
            process_gr_for_viral_news(item, classification=item.get("classification"))
    except Exception as v_err:
        print(f"[Classifier] Viral news generation notice: {v_err}", flush=True)

    return ordered_results


# -------------------------------------------------------------
# 7. Heartbeat Telemetry Dispatcher (for Python standalone runs)
# -------------------------------------------------------------
def send_discord_heartbeat(stats: Dict[str, Any]) -> Optional[int]:
    webhook_url = os.getenv("DISCORD_HEARTBEAT_WEBHOOK_URL")
    if not webhook_url:
        return None

    total_scraped = stats.get("total_scraped", 0)
    pages_visited = stats.get("pages_visited", 1)
    new_count = stats.get("new_count", 0)
    llm_calls = stats.get("llm_calls_count", 0)
    regex_bypasses = stats.get("regex_bypass_count", 0)
    models_used = stats.get("models_used", {})
    audience_counts = stats.get("audience_counts", {})

    models_str = ", ".join(f"{m} ({c})" for m, c in models_used.items()) if models_used else "Gemini Flash"

    audience_parts = []
    if audience_counts:
        if audience_counts.get("POLITICAL_LEADERSHIP"):
            audience_parts.append(f"🏛️ Political: **{audience_counts['POLITICAL_LEADERSHIP']}**")
        if audience_counts.get("BUREAUCRACY_OFFICIALS"):
            audience_parts.append(f"👔 Bureaucracy: **{audience_counts['BUREAUCRACY_OFFICIALS']}**")
        if audience_counts.get("CITIZEN_PUBLIC"):
            audience_parts.append(f"👥 Citizen: **{audience_counts['CITIZEN_PUBLIC']}**")
        if audience_counts.get("COMMERCIAL_VENDOR"):
            audience_parts.append(f"💼 Commercial: **{audience_counts['COMMERCIAL_VENDOR']}**")

    fields = [
        {
            "name": "📋 Portal Scan",
            "value": f"• **{total_scraped}** total GR(s) on portal\n• **{pages_visited}** page(s) checked",
            "inline": True
        },
        {
            "name": "🆕 New Resolutions",
            "value": f"• **{new_count}** new GR(s) processed" if new_count > 0 else "• **0** new (all already indexed)",
            "inline": True
        },
        {
            "name": "🤖 LLM Telemetry",
            "value": f"• **{llm_calls}** call(s) made\n• Model: `{models_str}`" if llm_calls > 0 else "• **0** calls (100% saved by DB cache)",
            "inline": True
        },
        {
            "name": "⚡ Phase 0 Regex",
            "value": f"• **{regex_bypasses}** GR(s) bypassed LLM (0 tokens)" if regex_bypasses > 0 else "• **0** bypasses",
            "inline": True
        }
    ]

    if audience_parts:
        fields.append({
            "name": "🎯 5D Audience Breakdown",
            "value": " | ".join(audience_parts),
            "inline": False
        })

    try:
        from database import is_supabase_configured
        from config import SUPABASE_GOVT_RES_TABLE
        db_status_text = f"✅ Synced to Supabase (`{SUPABASE_GOVT_RES_TABLE}`)" if is_supabase_configured() else "⚠️ Supabase NOT configured"
    except Exception:
        db_status_text = "Supabase check skipped"

    fields.append({
        "name": "🗄️ Database Sync",
        "value": db_status_text,
        "inline": False
    })

    color = 0x2ECC71 if new_count > 0 else 0x3498DB
    import datetime
    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
    now_ts = int(datetime.datetime.now(datetime.timezone.utc).timestamp())

    payload = {
        "content": f"💓 **Scraper Heartbeat:** {new_count} new GR(s) found | 🤖 `{llm_calls}` LLM call(s) made | ⚡ `{regex_bypasses}` Phase 0 bypass(es)",
        "embeds": [{
            "title": "💓 Maharashtra GR Scraper Heartbeat",
            "description": f"Scrape cycle completed at <t:{now_ts}:f> (<t:{now_ts}:R>)",
            "color": color,
            "fields": fields,
            "footer": {"text": "Maharashtra GR Intelligence • 5D Waterfall Engine"},
            "timestamp": now_iso
        }]
    }

    req = urllib.request.Request(
        webhook_url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": "Mozilla/5.0"}
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status
    except Exception as e:
        print(f"Error posting heartbeat to Discord: {e}", flush=True)
        return None

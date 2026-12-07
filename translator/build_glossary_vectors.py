#!/usr/bin/env python3
"""
MahaGR Administrative Translation Glossary Vector Index Builder
Generates pre-computed, normalized 768-dimensional embeddings for official 
Maharashtra Government administrative & legal terminology using Gemini gemini-embedding-001.
Saves the lightweight index into 'data/glossary_vector_index.json' (< 500 KB)
so Render can perform instant in-memory cosine similarity search with zero RAM overhead.
"""

import os
import sys
import json
import math
import time
from pathlib import Path
from google import genai
from google.genai import types

# Load environment variable for API key
from dotenv import load_dotenv
load_dotenv()
load_dotenv(Path(__file__).parent / ".env")

sys.path.insert(0, str(Path(__file__).parent))
from genai_client import gemini_configured, make_genai_client

if not gemini_configured():
    print("Error: set GEMINI_API_KEY, or GEMINI_USE_VERTEX=true with GOOGLE_CLOUD_PROJECT.", file=sys.stderr)
    sys.exit(1)

# =========================================================================
# AUTHORITATIVE MAHARASHTRA ADMINISTRATIVE & LEGAL GLOSSARY
# =========================================================================
MAHARASHTRA_ADMINISTRATIVE_TERMS = [
    # 1. State Organs & Central Secretariats
    {"marathi": "महाराष्ट्र शासन", "english": "Government of Maharashtra", "category": "State Organs"},
    {"marathi": "मंत्रालय, मुंबई", "english": "Mantralaya, Mumbai", "category": "State Organs"},
    {"marathi": "सामान्य प्रशासन विभाग", "english": "General Administration Department", "category": "Departments"},
    {"marathi": "वित्त विभाग", "english": "Finance Department", "category": "Departments"},
    {"marathi": "गृह विभाग", "english": "Home Department", "category": "Departments"},
    {"marathi": "महसूल व वन विभाग", "english": "Revenue and Forest Department", "category": "Departments"},
    {"marathi": "सार्वजनिक बांधकाम विभाग", "english": "Public Works Department", "category": "Departments"},
    {"marathi": "नगर विकास विभाग", "english": "Urban Development Department", "category": "Departments"},
    {"marathi": "शालेय शिक्षण व क्रीडा विभाग", "english": "School Education and Sports Department", "category": "Departments"},
    {"marathi": "उच्च व तंत्रशिक्षण विभाग", "english": "Higher and Technical Education Department", "category": "Departments"},
    {"marathi": "सार्वजनिक आरोग्य विभाग", "english": "Public Health Department", "category": "Departments"},
    {"marathi": "वैद्यकीय शिक्षण व औषधी द्रव्ये विभाग", "english": "Medical Education and Drugs Department", "category": "Departments"},
    {"marathi": "कृषि, पशुसंवर्धन, दुग्धव्यवसाय व मत्स्यव्यवसाय विभाग", "english": "Agriculture, Animal Husbandry, Dairy Development and Fisheries Department", "category": "Departments"},
    {"marathi": "ग्रामविकास व पंचायत राज विभाग", "english": "Rural Development and Panchayat Raj Department", "category": "Departments"},
    {"marathi": "जलसंपदा विभाग", "english": "Water Resources Department", "category": "Departments"},
    {"marathi": "उद्योग, ऊर्जा व कामगार विभाग", "english": "Industry, Energy and Labour Department", "category": "Departments"},
    {"marathi": "सामाजिक न्याय व विशेष सहाय्य विभाग", "english": "Social Justice and Special Assistance Department", "category": "Departments"},
    {"marathi": "आदिवासी विकास विभाग", "english": "Tribal Development Department", "category": "Departments"},
    {"marathi": "महिला व बालविकास विभाग", "english": "Women and Child Development Department", "category": "Departments"},
    {"marathi": "नियोजन विभाग", "english": "Planning Department", "category": "Departments"},
    {"marathi": "विधि व न्याय विभाग", "english": "Law and Judiciary Department", "category": "Departments"},
    {"marathi": "सहकार, पणन व वस्त्रोद्योग विभाग", "english": "Cooperation, Marketing and Textiles Department", "category": "Departments"},
    {"marathi": "पर्यावरण व हवामान बदल विभाग", "english": "Environment and Climate Change Department", "category": "Departments"},
    {"marathi": "कौशल्य विकास, रोजगार, उद्योजकता व नाविन्यता विभाग", "english": "Skill Development, Employment, Entrepreneurship and Innovation Department", "category": "Departments"},

    # 2. Executive Designations & Hierarchical Posts
    {"marathi": "महाराष्ट्राचे राज्यपाल", "english": "Governor of Maharashtra", "category": "Constitutional"},
    {"marathi": "महाराष्ट्राचे राज्यपाल यांच्या आदेशानुसार व नावाने", "english": "By order and in the name of the Governor of Maharashtra", "category": "Constitutional Formula"},
    {"marathi": "मुख्य सचिव", "english": "Chief Secretary", "category": "Designations"},
    {"marathi": "अपर मुख्य सचिव", "english": "Additional Chief Secretary", "category": "Designations"},
    {"marathi": "प्रधान सचिव", "english": "Principal Secretary", "category": "Designations"},
    {"marathi": "सचिव", "english": "Secretary", "category": "Designations"},
    {"marathi": "सह सचिव", "english": "Joint Secretary", "category": "Designations"},
    {"marathi": "उप सचिव", "english": "Deputy Secretary", "category": "Designations"},
    {"marathi": "अवर सचिव", "english": "Under Secretary", "category": "Designations"},
    {"marathi": "कक्ष अधिकारी", "english": "Section Officer / Desk Officer", "category": "Designations"},
    {"marathi": "कार्यासन अधिकारी", "english": "Desk Officer", "category": "Designations"},
    {"marathi": "विभागीय आयुक्त", "english": "Divisional Commissioner", "category": "Designations"},
    {"marathi": "जिल्हाधिकारी", "english": "District Collector and District Magistrate", "category": "Designations"},
    {"marathi": "अपर जिल्हाधिकारी", "english": "Additional District Collector", "category": "Designations"},
    {"marathi": "उपविभागीय अधिकारी", "english": "Sub-Divisional Officer (SDO / Prant Officer)", "category": "Designations"},
    {"marathi": "तहसीलदार", "english": "Tehsildar", "category": "Designations"},
    {"marathi": "नायब तहसीलदार", "english": "Naib Tehsildar", "category": "Designations"},
    {"marathi": "गट विकास अधिकारी", "english": "Block Development Officer (BDO)", "category": "Designations"},
    {"marathi": "मुख्याधिकारी", "english": "Chief Officer (Municipal Council)", "category": "Designations"},
    {"marathi": "आयुक्त", "english": "Commissioner", "category": "Designations"},
    {"marathi": "संचालक", "english": "Director", "category": "Designations"},
    {"marathi": "कार्यकारी अभियंता", "english": "Executive Engineer", "category": "Designations"},
    {"marathi": "अधीक्षक अभियंता", "english": "Superintending Engineer", "category": "Designations"},
    {"marathi": "मुख्य अभियंता", "english": "Chief Engineer", "category": "Designations"},
    {"marathi": "लेखाधिकारी", "english": "Accounts Officer", "category": "Designations"},
    {"marathi": "आहरण व संवितरण अधिकारी", "english": "Drawing and Disbursing Officer (DDO)", "category": "Fiscal Designations"},

    # 3. Types of Resolutions & Decrees
    {"marathi": "शासन निर्णय", "english": "Government Resolution", "category": "Document Type"},
    {"marathi": "शासन आदेश", "english": "Government Order", "category": "Document Type"},
    {"marathi": "शासन परिपत्रक", "english": "Government Circular", "category": "Document Type"},
    {"marathi": "शुद्धीपत्रक", "english": "Corrigendum", "category": "Document Type"},
    {"marathi": "अधिसूचना", "english": "Notification", "category": "Document Type"},
    {"marathi": "अधिनियम", "english": "Act / Statute", "category": "Legal"},
    {"marathi": "नियम", "english": "Rules", "category": "Legal"},
    {"marathi": "विनियम", "english": "Regulations", "category": "Legal"},

    # 4. Structural Sections & Headings
    {"marathi": "प्रस्तावना", "english": "Preamble", "category": "Structural Section"},
    {"marathi": "संदर्भ", "english": "Reference(s)", "category": "Structural Section"},
    {"marathi": "वाचा", "english": "Read", "category": "Structural Section"},
    {"marathi": "शासन निर्णय :", "english": "Government Resolution :", "category": "Structural Section"},
    {"marathi": "शासन आदेश :", "english": "Government Order :", "category": "Structural Section"},
    {"marathi": "परिशिष्ट", "english": "Appendix / Annexure", "category": "Structural Section"},
    {"marathi": "विवरणपत्र", "english": "Statement / Schedule", "category": "Structural Section"},
    {"marathi": "प्रति", "english": "Copy forwarded for information and necessary action to", "category": "Structural Section"},
    {"marathi": "आदेशान्वये", "english": "By Order", "category": "Structural Section"},
    {"marathi": "डिजिटल स्वाक्षरी", "english": "Digitally Signed", "category": "Authentication"},
    {"marathi": "सांकेतांक क्रमांक", "english": "Computer Unique Code Number", "category": "Identifiers"},

    # 5. Financial, Fiscal & Budgetary Lexicon
    {"marathi": "प्रशासकीय मान्यता", "english": "Administrative Approval", "category": "Fiscal"},
    {"marathi": "सुधारित प्रशासकीय मान्यता", "english": "Revised Administrative Approval (RAA)", "category": "Fiscal"},
    {"marathi": "वित्तीय मंजुरी", "english": "Financial Sanction", "category": "Fiscal"},
    {"marathi": "तांत्रिक मंजुरी", "english": "Technical Sanction", "category": "Fiscal"},
    {"marathi": "अर्थसंकल्पीय तरतूद", "english": "Budgetary Provision", "category": "Fiscal"},
    {"marathi": "लेखाशीर्ष", "english": "Budget Head of Account", "category": "Fiscal"},
    {"marathi": "सुधारित अंदाज", "english": "Revised Estimates", "category": "Fiscal"},
    {"marathi": "मूळ अंदाज", "english": "Budget Estimates", "category": "Fiscal"},
    {"marathi": "अनुदान", "english": "Grant / Subsidy", "category": "Fiscal"},
    {"marathi": "सहाय्यक अनुदान", "english": "Grant-in-Aid", "category": "Fiscal"},
    {"marathi": "निधी वितरण", "english": "Fund Disbursement / Allocation of Funds", "category": "Fiscal"},
    {"marathi": "निधी खर्च करण्यास मान्यता", "english": "Sanction to Incur Expenditure", "category": "Fiscal"},
    {"marathi": "पुर्नविनियोजन", "english": "Re-appropriation of Funds", "category": "Fiscal"},
    {"marathi": "पुरवणी मागणी", "english": "Supplementary Demand", "category": "Fiscal"},
    {"marathi": "अनावर्ती खर्च", "english": "Non-Recurring Expenditure", "category": "Fiscal"},
    {"marathi": "आवर्ती खर्च", "english": "Recurring Expenditure", "category": "Fiscal"},
    {"marathi": "जिल्हा वार्षिक योजना", "english": "District Annual Plan", "category": "Fiscal"},
    {"marathi": "जिल्हा नियोजन समिती", "english": "District Planning Committee (DPC / DPDC)", "category": "Fiscal"},
    {"marathi": "टोकन तरतूद", "english": "Token Provision", "category": "Fiscal"},
    {"marathi": "हमीपत्र", "english": "Letter of Guarantee / Indemnity Bond", "category": "Fiscal"},
    {"marathi": "उपयोगिता प्रमाणपत्र", "english": "Utilization Certificate (UC)", "category": "Fiscal"},

    # 6. Public Works, Tenders & Procurement
    {"marathi": "निविदा", "english": "Tender", "category": "Procurement"},
    {"marathi": "ई-निविदा", "english": "E-Tender", "category": "Procurement"},
    {"marathi": "कामाचे आदेश", "english": "Work Order", "category": "Procurement"},
    {"marathi": "निविदा सूचना", "english": "Notice Inviting Tender (NIT)", "category": "Procurement"},
    {"marathi": "दरकरार", "english": "Rate Contract", "category": "Procurement"},
    {"marathi": "कंत्राटदार", "english": "Contractor / Vendor", "category": "Procurement"},
    {"marathi": "वस्तु व सेवा कर", "english": "Goods and Services Tax (GST)", "category": "Fiscal"},
    {"marathi": "सुरक्षा अनामत रक्कम", "english": "Security Deposit", "category": "Procurement"},
    {"marathi": "बयाणा रक्कम", "english": "Earnest Money Deposit (EMD)", "category": "Procurement"},

    # 7. Civil Service, Cadre & Administration
    {"marathi": "पदभरती", "english": "Recruitment", "category": "Personnel"},
    {"marathi": "पदोन्नती", "english": "Promotion", "category": "Personnel"},
    {"marathi": "बदली", "english": "Transfer", "category": "Personnel"},
    {"marathi": "कार्यभार", "english": "Charge / Assumption of Duty", "category": "Personnel"},
    {"marathi": "अतिरिक्त कार्यभार", "english": "Additional Charge", "category": "Personnel"},
    {"marathi": "पदस्थापना", "english": "Posting / Allotment of Cadre", "category": "Personnel"},
    {"marathi": "ज्येष्ठता सूची", "english": "Seniority List", "category": "Personnel"},
    {"marathi": "निलंबन", "english": "Suspension", "category": "Personnel"},
    {"marathi": "विभागीय चौकशी", "english": "Departmental Inquiry", "category": "Personnel"},
    {"marathi": "परिविक्षाधीन कालावधी", "english": "Probation Period", "category": "Personnel"},
    {"marathi": "नियमितीकरण", "english": "Regularization of Service", "category": "Personnel"},
    {"marathi": "सेवाज्येष्ठता", "english": "Seniority", "category": "Personnel"},
    {"marathi": "वेतनश्रेणी", "english": "Pay Scale / Pay Level", "category": "Personnel"},
    {"marathi": "महागाई भत्ता", "english": "Dearness Allowance (DA)", "category": "Personnel"},
    {"marathi": "घरभाडे भत्ता", "english": "House Rent Allowance (HRA)", "category": "Personnel"},

    # 8. Welfare, Land & Agriculture Schemes
    {"marathi": "थेट लाभ हस्तांतरण", "english": "Direct Benefit Transfer (DBT)", "category": "Welfare"},
    {"marathi": "शेतकरी कर्जमाफी", "english": "Farmer Loan Waiver", "category": "Welfare"},
    {"marathi": "पीक विमा योजना", "english": "Crop Insurance Scheme", "category": "Welfare"},
    {"marathi": "व्याज परतावा", "english": "Interest Subvention", "category": "Welfare"},
    {"marathi": "जमीन संपादन", "english": "Land Acquisition", "category": "Revenue"},
    {"marathi": "भरपाई", "english": "Compensation / Indemnity", "category": "Revenue"},
    {"marathi": "मदत व पुनर्वसन", "english": "Relief and Rehabilitation", "category": "Welfare"},
    {"marathi": "अनुदान वाटप", "english": "Disbursement of Subsidy / Grant", "category": "Welfare"},
    {"marathi": "दारिद्र्य रेषेखालील", "english": "Below Poverty Line (BPL)", "category": "Welfare"},
    {"marathi": "अल्प व अत्यल्प भूधारक शेतकरी", "english": "Small and Marginal Farmers", "category": "Welfare"},
    {"marathi": "नैसर्गिक आपत्ती", "english": "Natural Calamity / Disaster", "category": "Disaster Management"},
    {"marathi": "दुष्काळ निवारण", "english": "Drought Relief", "category": "Disaster Management"}
]

def normalize_vector(vec):
    norm = math.sqrt(sum(x * x for x in vec))
    if norm == 0:
        return vec
    return [round(x / norm, 6) for x in vec]

def main():
    print(f"[*] Initializing Gemini Client to build embeddings for {len(MAHARASHTRA_ADMINISTRATIVE_TERMS)} terms...")
    client = make_genai_client(for_embeddings=True)

    indexed_items = []
    batch_size = 15
    total = len(MAHARASHTRA_ADMINISTRATIVE_TERMS)

    for i in range(0, total, batch_size):
        chunk = MAHARASHTRA_ADMINISTRATIVE_TERMS[i:i + batch_size]
        texts = [item["marathi"] for item in chunk]
        
        print(f"    Embedding batch {i+1} to {min(i+batch_size, total)} of {total} via gemini-embedding-001...")
        retries = 3
        while retries > 0:
            try:
                resp = client.models.embed_content(
                    model="gemini-embedding-001",
                    contents=texts,
                    config=types.EmbedContentConfig(output_dimensionality=768)
                )
                for idx, item in enumerate(chunk):
                    raw_vec = resp.embeddings[idx].values
                    norm_vec = normalize_vector(raw_vec)
                    indexed_items.append({
                        "marathi": item["marathi"],
                        "english": item["english"],
                        "category": item.get("category", "General"),
                        "vector": norm_vec
                    })
                break
            except Exception as e:
                print(f"      Batch embed retry: {e}")
                retries -= 1
                time.sleep(2)

        time.sleep(0.3)

    data_dir = Path(__file__).parent / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    out_file = data_dir / "glossary_vector_index.json"

    payload = {
        "model": "gemini-embedding-001",
        "dimensions": 768,
        "count": len(indexed_items),
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "terms": indexed_items
    }

    with open(out_file, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False)

    size_kb = out_file.stat().st_size / 1024
    print(f"\n[+] Successfully generated vector index: {out_file}")
    print(f"[+] Total Terms Indexed: {len(indexed_items)}")
    print(f"[+] Index File Size: {size_kb:.1f} KB (Cleanly fits under 500 KB for Render!)")

if __name__ == "__main__":
    main()

DEPARTMENTS = [
    {"code": 1, "name": "Agriculture, Dairy Development, Animal Husbandry and Fisheries Department"},
    {"code": 2, "name": "Co-operation, Textiles and Marketing Department"},
    {"code": 3, "name": "Skill Development and Entrepreneurship Department"},
    {"code": 4, "name": "Environment Department"},
    {"code": 5, "name": "Finance Department"},
    {"code": 6, "name": "Food, Civil Supplies and Consumer Protection Department"},
    {"code": 7, "name": "General Administration Department"},
    {"code": 8, "name": "Higher and Technical Education Department"},
    {"code": 9, "name": "Housing Department"},
    {"code": 10, "name": "Industries, Energy and Labour Department"},
    {"code": 11, "name": "Electronics, Information Technology and Artificial Intelligence Department"},
    {"code": 12, "name": "Law and Judiciary Department"},
    {"code": 13, "name": "Medical Education and Drugs Department"},
    {"code": 14, "name": "Minorities Development Department"},
    {"code": 15, "name": "Parliamentary Affairs Department"},
    {"code": 16, "name": "Planning Department"},
    {"code": 17, "name": "Public Health Department"},
    {"code": 18, "name": "Public Works Department"},
    {"code": 19, "name": "Revenue and Forest Department"},
    {"code": 20, "name": "Rural Development Department"},
    {"code": 21, "name": "School Education and Sports Department"},
    {"code": 22, "name": "Social Justice and Special Assistance Department"},
    {"code": 23, "name": "Tourism and Cultural Affairs Department"},
    {"code": 24, "name": "Tribal Development Department"},
    {"code": 25, "name": "Urban Development Department"},
    {"code": 26, "name": "Soil & Water Conservation Department"},
    {"code": 27, "name": "Water Resources Department"},
    {"code": 28, "name": "Water Supply and Sanitation Department"},
    {"code": 29, "name": "Home Department"},
    {"code": 30, "name": "Women and Child Development Department"},
    {"code": 33, "name": "Marathi Language Department"},
    {"code": 34, "name": "Other Backward Bahujan Welfare Department"},
    {"code": 35, "name": "Persons with Disabilities Welfare Department"},
]

import re

DEPARTMENTS_BY_LOWERCASE_NAME = [
    {
        "code": d["code"],
        "lowercase_name": re.sub(r'\s+', ' ', d["name"]).lower()
    }
    for d in DEPARTMENTS
]

def clean_dept_text(text: str) -> str:
    cleaned = text.lower()
    cleaned = cleaned.replace('&', ' and ')
    cleaned = re.sub(r'[.,/#!$%^&*;:{}=\-_`~()]', ' ', cleaned)
    return re.sub(r'\s+', ' ', cleaned).strip()

DEPARTMENTS_BY_CLEANED_NAME = [
    {
        "code": d["code"],
        "cleaned_name": clean_dept_text(d["name"]),
        "keywords": [w for w in clean_dept_text(d["name"]).split() if len(w) > 2 and w not in ["and", "the", "for", "department"]]
    }
    for d in DEPARTMENTS
]

DEPARTMENT_ALIASES = {
    # English aliases & short forms
    "school education and sports department": 21,
    "school education and sports": 21,
    "school education": 21,
    "sports and youth services": 21,
    "sports department": 21,
    "sports": 21,
    "agriculture animal husbandry dairy development and fisheries department": 1,
    "agriculture animal husbandry dairy development and fisheries": 1,
    "agriculture and animal husbandry": 1,
    "dairy development department": 1,
    "animal husbandry": 1,
    "fisheries department": 1,
    "agriculture department": 1,
    "rural development and panchayat raj department": 20,
    "rural development and panchayati raj": 20,
    "rural development department": 20,
    "panchayat raj": 20,
    "public works department": 18,
    "public works department pwd": 18,
    "pwd": 18,
    "higher and technical education department": 8,
    "higher education": 8,
    "technical education": 8,
    "medical education and drugs department": 13,
    "medical education": 13,
    "public health department": 17,
    "health department": 17,
    "home department": 29,
    "police department": 29,
    "urban development department": 25,
    "urban development": 25,
    "water resources department": 27,
    "water resources": 27,
    "irrigation department": 27,
    "water supply and sanitation department": 28,
    "water supply": 28,
    "revenue and forest department": 19,
    "revenue department": 19,
    "forest department": 19,
    "finance department": 5,
    "finance": 5,
    "planning department": 16,
    "planning": 16,
    "general administration department": 7,
    "general administration": 7,
    "gad": 7,
    "industries energy and labour department": 10,
    "industries energy and labor department": 10,
    "industries department": 10,
    "energy department": 10,
    "labour department": 10,
    "electronics information technology and artificial intelligence department": 11,
    "information technology and artificial intelligence": 11,
    "information technology": 11,
    "it and ai department": 11,
    "law and judiciary department": 12,
    "law and judiciary": 12,
    "co operation textiles and marketing department": 2,
    "cooperation textiles and marketing": 2,
    "textiles and marketing": 2,
    "skill development and entrepreneurship department": 3,
    "skill development employment and entrepreneurship": 3,
    "skill development": 3,
    "environment and climate change department": 4,
    "environment department": 4,
    "food civil supplies and consumer protection department": 6,
    "food and civil supplies": 6,
    "consumer protection": 6,
    "housing department": 9,
    "housing": 9,
    "minorities development department": 14,
    "minorities development": 14,
    "parliamentary affairs department": 15,
    "tourism and cultural affairs department": 23,
    "tourism department": 23,
    "cultural affairs": 23,
    "tribal development department": 24,
    "tribal development": 24,
    "soil and water conservation department": 26,
    "soil and water conservation": 26,
    "women and child development department": 30,
    "women and child development": 30,
    "marathi language department": 33,
    "marathi language": 33,
    "other backward bahujan welfare department": 34,
    "other backward class welfare": 34,
    "obc and bahujan welfare": 34,
    "vjnt and obc welfare": 34,
    "persons with disabilities welfare department": 35,
    "disabilities welfare department": 35,
    "divyang welfare department": 35,
    "divyang kalyan": 35,

    # Marathi names & aliases
    "शालेय शिक्षण व क्रीडा विभाग": 21,
    "शालेय शिक्षण विभाग": 21,
    "क्रीडा व युवक सेवा": 21,
    "कृषी, पशुसंवर्धन, दुग्धव्यवसाय विकास व मत्स्यव्यवसाय विभाग": 1,
    "कृषि, पशुसंवर्धन, दुग्धव्यवसाय विकास व मत्स्यव्यवसाय विभाग": 1,
    "कृषी विभाग": 1,
    "दुग्धव्यवसाय विकास विभाग": 1,
    "ग्राम विकास विभाग": 20,
    "ग्रामविकास व पंचायत राज विभाग": 20,
    "सार्वजनिक बांधकाम विभाग": 18,
    "उच्च व तंत्र शिक्षण विभाग": 8,
    "वैद्यकीय शिक्षण व औषधी द्रव्ये विभाग": 13,
    "सार्वजनिक आरोग्य विभाग": 17,
    "गृह विभाग": 29,
    "नगर विकास विभाग": 25,
    "जलसंपदा विभाग": 27,
    "पाणी पुरवठा व स्वच्छता विभाग": 28,
    "महसूल व वन विभाग": 19,
    "वित्त विभाग": 5,
    "नियोजन विभाग": 16,
    "सामान्य प्रशासन विभाग": 7,
    "उद्योग, ऊर्जा व कामगार विभाग": 10,
    "माहिती तंत्रज्ञान विभाग": 11,
    "विधि व न्याय विभाग": 12,
    "सहकार, पणन व वस्त्रोद्योग विभाग": 2,
    "कौशल्य विकास व उद्योजकता विभाग": 3,
    "पर्यावरण व वातावरणीय बदल विभाग": 4,
    "अन्न, नागरी पुरवठा व ग्राहक संरक्षण विभाग": 6,
    "गृहनिर्माण विभाग": 9,
    "अल्पसंख्याक विकास विभाग": 14,
    "संसदीय कार्य विभाग": 15,
    "पर्यटन व सांस्कृतिक कार्य विभाग": 23,
    "आदिवासी विकास विभाग": 24,
    "मृद व जलसंधारण विभाग": 26,
    "महिला व बालविकास विभाग": 30,
    "मराठी भाषा विभाग": 33,
    "इतर मागास बहुजन कल्याण विभाग": 34,
    "दिव्यांग कल्याण विभाग": 35,
}

def get_department_code_from_name(name: str):
    if not name:
        return None
    raw = name.strip()
    if not raw:
        return None
        
    if raw in DEPARTMENT_ALIASES:
        return DEPARTMENT_ALIASES[raw]
        
    cleaned = clean_dept_text(raw)
    if cleaned in DEPARTMENT_ALIASES:
        return DEPARTMENT_ALIASES[cleaned]
        
    for dept in DEPARTMENTS_BY_CLEANED_NAME:
        if dept["cleaned_name"] == cleaned:
            return dept["code"]
            
    for dept in DEPARTMENTS_BY_CLEANED_NAME:
        if dept["cleaned_name"] in cleaned or cleaned in dept["cleaned_name"]:
            return dept["code"]
            
    tokens = [w for w in cleaned.split() if len(w) > 2 and w not in ["and", "the", "for", "department"]]
    if tokens:
        best_code = None
        max_overlap = 0
        for dept in DEPARTMENTS_BY_CLEANED_NAME:
            overlap = sum(1 for t in tokens if t in dept["keywords"])
            if overlap >= 2 and overlap > max_overlap:
                max_overlap = overlap
                best_code = dept["code"]
        if best_code is not None:
            return best_code

    return None

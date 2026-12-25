"""
Maharashtra Administrative Geography & Aliasing Module
Provides 100% exhaustive mapping of:
- 6 Administrative Divisions (प्रशासकीय विभाग)
- 36 Official Districts (जिल्हे) with English/Marathi legacy & contemporary aliases
- Macro-Regions (विदर्भ, मराठवाडा, खान्देश, कोकण, पश्चिम महाराष्ट्र, MMR)
- Division-to-District & Region-to-District hierarchies
- Text normalization and deterministic extraction utilities
"""

import re
from typing import Dict, List, Optional, Set, Tuple

# -------------------------------------------------------------
# 1. The 6 Administrative Divisions (प्रशासकीय विभाग)
# -------------------------------------------------------------
DIVISIONS: Dict[str, Dict[str, any]] = {
    "Konkan": {
        "marathi": "कोकण",
        "aliases": ["कोकण", "कोकण विभाग", "Konkan", "Konkan Division", "कोकण प्रशासकीय विभाग"],
        "districts": ["Mumbai City", "Mumbai Suburban", "Thane", "Palghar", "Raigad", "Ratnagiri", "Sindhudurg"]
    },
    "Pune": {
        "marathi": "पुणे",
        "aliases": ["पुणे", "पुणे विभाग", "Pune", "Pune Division", "पुणे प्रशासकीय विभाग"],
        "districts": ["Pune", "Satara", "Sangli", "Solapur", "Kolhapur"]
    },
    "Nashik": {
        "marathi": "नाशिक",
        "aliases": ["नाशिक", "नासिक", "नाशिक विभाग", "Nashik", "Nasik", "Nashik Division", "नाशिक प्रशासकीय विभाग"],
        "districts": ["Nashik", "Dhule", "Nandurbar", "Jalgaon", "Ahilyanagar"]
    },
    "Chhatrapati Sambhajinagar": {
        "marathi": "छत्रपती संभाजीनगर",
        "aliases": [
            "छत्रपती संभाजीनगर", "छत्रपती संभाजी नगर", "संभाजीनगर", "औरंगाबाद",
            "छत्रपती संभाजीनगर विभाग", "संभाजीनगर विभाग", "औरंगाबाद विभाग",
            "Chhatrapati Sambhajinagar", "Aurangabad", "Chh. Sambhajinagar",
            "Chhatrapati Sambhajinagar Division", "Aurangabad Division"
        ],
        "districts": ["Chhatrapati Sambhajinagar", "Jalna", "Beed", "Latur", "Dharashiv", "Nanded", "Parbhani", "Hingoli"]
    },
    "Amravati": {
        "marathi": "अमरावती",
        "aliases": ["अमरावती", "अमरावती विभाग", "Amravati", "Amraoti", "Amravati Division", "अमरावती प्रशासकीय विभाग"],
        "districts": ["Amravati", "Akola", "Washim", "Buldhana", "Yavatmal"]
    },
    "Nagpur": {
        "marathi": "नागपूर",
        "aliases": ["नागपूर", "नागपूर विभाग", "Nagpur", "Nagpur Division", "नागपूर प्रशासकीय विभाग"],
        "districts": ["Nagpur", "Wardha", "Chandrapur", "Gadchiroli", "Gondia", "Bhandara"]
    }
}

MAHARASHTRA_DIVISIONS: Set[str] = set(DIVISIONS.keys())

# -------------------------------------------------------------
# 2. Macro-Regions Frequently Used in GRs & Budget Allocations
# -------------------------------------------------------------
REGIONS: Dict[str, Dict[str, any]] = {
    "VIDARBHA": {
        "marathi": "विदर्भ",
        "aliases": ["विदर्भ", "विदर्भातील", "विदर्भ विभाग", "Vidarbha", "नागपूर व अमरावती विभाग"],
        "divisions": ["Amravati", "Nagpur"],
        "districts": [
            "Nagpur", "Wardha", "Chandrapur", "Gadchiroli", "Gondia", "Bhandara",
            "Amravati", "Akola", "Washim", "Buldhana", "Yavatmal"
        ]
    },
    "MARATHWADA": {
        "marathi": "मराठवाडा",
        "aliases": ["मराठवाडा", "मराठवाड्यातील", "मराठवाडा विभाग", "Marathwada"],
        "divisions": ["Chhatrapati Sambhajinagar"],
        "districts": ["Chhatrapati Sambhajinagar", "Jalna", "Beed", "Latur", "Dharashiv", "Nanded", "Parbhani", "Hingoli"]
    },
    "KHANDESH": {
        "marathi": "खान्देश",
        "aliases": ["खान्देश", "खानदेश", "उत्तर महाराष्ट्र", "Khandesh", "North Maharashtra"],
        "divisions": ["Nashik"],
        "districts": ["Dhule", "Nandurbar", "Jalgaon", "Nashik"]
    },
    "WESTERN_MAHARASHTRA": {
        "marathi": "पश्चिम महाराष्ट्र",
        "aliases": ["पश्चिम महाराष्ट्र", "पश्चिम महाराष्ट्रातील", "Western Maharashtra"],
        "divisions": ["Pune"],
        "districts": ["Pune", "Satara", "Sangli", "Solapur", "Kolhapur"]
    },
    "KONKAN_REGION": {
        "marathi": "कोकण प्रदेश",
        "aliases": ["कोकण किनारपट्टी", "कोकण पट्टी", "Konkan Region", "Coastal Konkan"],
        "divisions": ["Konkan"],
        "districts": ["Mumbai City", "Mumbai Suburban", "Thane", "Palghar", "Raigad", "Ratnagiri", "Sindhudurg"]
    },
    "MMR": {
        "marathi": "मुंबई महानगर प्रदेश",
        "aliases": ["मुंबई महानगर प्रदेश", "MMR", "Mumbai Metropolitan Region", "एमएमआरडीए", "MMRDA"],
        "divisions": ["Konkan"],
        "districts": ["Mumbai City", "Mumbai Suburban", "Thane", "Palghar", "Raigad"]
    }
}

MAHARASHTRA_REGIONS: Set[str] = set(REGIONS.keys())

# -------------------------------------------------------------
# 3. All 36 Official Districts & Aliases (with inflections)
# -------------------------------------------------------------
DISTRICTS: Dict[str, Dict[str, any]] = {
    # --- Konkan Division (7) ---
    "Mumbai City": {
        "marathi": "मुंबई शहर",
        "division": "Konkan",
        "aliases": [
            "मुंबई शहर", "मुंबई", "मुंबईतील", "मुंबईत", "मुंबईमध्ये",
            "Mumbai City", "Mumbai", "Bombay", "बॉम्बे",
            "बृहन्मुंबई", "MCGM", "BMC"
        ],
        "stem_pattern": r"(?:मुंबई\s*शहर|मुंबई(?:तील|त|मध्ये)?|बृहन्मुंबई|mumbai(?:\s*city)?|bombay)"
    },
    "Mumbai Suburban": {
        "marathi": "मुंबई उपनगर",
        "division": "Konkan",
        "aliases": [
            "मुंबई उपनगर", "मुंबई उपनगरे", "उपनगरी मुंबई", "उपनगरातील",
            "Mumbai Suburban", "Suburban Mumbai", "वांद्रे"
        ],
        "stem_pattern": r"(?:मुंबई\s*उपनगर[ेां]?|mumbai\s*suburban|suburban\s*mumbai)"
    },
    "Thane": {
        "marathi": "ठाणे",
        "division": "Konkan",
        "aliases": ["ठाणे", "ठाण्यातील", "ठाण्यात", "ठाण्याच्या", "Thane", "Thana"],
        "stem_pattern": r"(?:ठाणे|ठाण्या(?:तील|त|च्या|स)?|thane|thana)"
    },
    "Palghar": {
        "marathi": "पालघर",
        "division": "Konkan",
        "aliases": ["पालघर", "पालघरमधील", "पालघरच्या", "Palghar"],
        "stem_pattern": r"(?:पालघर(?:मधील|च्या|स)?|palghar)"
    },
    "Raigad": {
        "marathi": "रायगड",
        "division": "Konkan",
        "aliases": ["रायगड", "रायगडमधील", "रायगडच्या", "Raigad", "Raigarh"],
        "stem_pattern": r"(?:रायगड(?:मधील|च्या|स)?|raigad|raigarh)"
    },
    "Ratnagiri": {
        "marathi": "रत्नागिरी",
        "division": "Konkan",
        "aliases": ["रत्नागिरी", "रत्नागिरीतील", "रत्नागिरीच्या", "Ratnagiri"],
        "stem_pattern": r"(?:रत्नागिरी(?:तील|च्या|स)?|ratnagiri)"
    },
    "Sindhudurg": {
        "marathi": "सिंधुदुर्ग",
        "division": "Konkan",
        "aliases": ["सिंधुदुर्ग", "सिंधुदुर्गातील", "सिंधुदुर्गच्या", "Sindhudurg", "Sindhudurg Nagari"],
        "stem_pattern": r"(?:सिंधुदुर्ग(?:ातील|च्या|स)?|sindhudurg)"
    },

    # --- Pune Division (5) ---
    "Pune": {
        "marathi": "पुणे",
        "division": "Pune",
        "aliases": ["पुणे", "पुण्यातील", "पुण्यात", "पुण्याच्या", "Pune", "Poona"],
        "stem_pattern": r"(?:पुणे|पुण्या(?:तील|त|च्या|स)?|pune|poona)"
    },
    "Satara": {
        "marathi": "सातारा",
        "division": "Pune",
        "aliases": ["सातारा", "साताऱ्यातील", "साताऱ्यात", "साताऱ्याच्या", "Satara"],
        "stem_pattern": r"(?:सातारा|साताऱ्या(?:तील|त|च्या|स)?|satara)"
    },
    "Sangli": {
        "marathi": "सांगली",
        "division": "Pune",
        "aliases": ["सांगली", "सांगलीतील", "सांगलीत", "सांगलीच्या", "Sangli"],
        "stem_pattern": r"(?:सांगली(?:तील|त|च्या|स)?|sangli)"
    },
    "Solapur": {
        "marathi": "सोलापूर",
        "division": "Pune",
        "aliases": ["सोलापूर", "सोलापूरमधील", "सोलापुरात", "सोलापूरच्या", "Solapur", "Sholapur"],
        "stem_pattern": r"(?:सोलापूर(?:मधील|च्या|स)?|सोलापुरात|solapur|sholapur)"
    },
    "Kolhapur": {
        "marathi": "कोल्हापूर",
        "division": "Pune",
        "aliases": ["कोल्हापूर", "कोल्हापुरातील", "कोल्हापुरात", "कोल्हापूरच्या", "Kolhapur"],
        "stem_pattern": r"(?:कोल्हापूर(?:च्या|स)?|कोल्हापुरात(?:ील)?|kolhapur)"
    },

    # --- Nashik Division (5) ---
    "Nashik": {
        "marathi": "नाशिक",
        "division": "Nashik",
        "aliases": ["नाशिक", "नासिक", "नाशिकमधील", "नाशिकच्या", "Nashik", "Nasik"],
        "stem_pattern": r"(?:नाशिक(?:मधील|च्या|स)?|नासिक|nashik|nasik)"
    },
    "Dhule": {
        "marathi": "धुळे",
        "division": "Nashik",
        "aliases": ["धुळे", "धुळ्यातील", "धुळ्यात", "धुळ्याच्या", "Dhule", "Dhulia"],
        "stem_pattern": r"(?:धुळे|धुळ्या(?:तील|त|च्या|स)?|dhule|dhulia)"
    },
    "Nandurbar": {
        "marathi": "नंदुरबार",
        "division": "Nashik",
        "aliases": ["नंदुरबार", "नंदुरबारमधील", "नंदुरबारच्या", "Nandurbar"],
        "stem_pattern": r"(?:नंदुरबार(?:मधील|च्या|स)?|nandurbar)"
    },
    "Jalgaon": {
        "marathi": "जळगाव",
        "division": "Nashik",
        "aliases": ["जळगाव", "जळगावातील", "जळगावात", "जळगावच्या", "Jalgaon"],
        "stem_pattern": r"(?:जळगाव(?:च्या|स)?|जळगावात(?:ील)?|jalgaon)"
    },
    "Ahilyanagar": {
        "marathi": "अहिल्यानगर",
        "division": "Nashik",
        "aliases": [
            "अहिल्यानगर", "अहमदनगर", "अहिल्यानगरमधील", "अहमदनगरमधील",
            "अ.नगर", "Ahilyanagar", "Ahmednagar", "A.Nagar", "A'nagar"
        ],
        "stem_pattern": r"(?:अहिल्यानगर(?:मधील|च्या|स)?|अहमदनगर(?:मधील|च्या|स)?|अ\.नगर|ahilyanagar|ahmednagar|a\.nagar)"
    },

    # --- Chhatrapati Sambhajinagar Division (8) ---
    "Chhatrapati Sambhajinagar": {
        "marathi": "छत्रपती संभाजीनगर",
        "division": "Chhatrapati Sambhajinagar",
        "aliases": [
            "छत्रपती संभाजीनगर", "छत्रपती संभाजी नगर", "संभाजीनगर", "औरंगाबाद",
            "छत्रपती संभाजीनगरमधील", "संभाजीनगरमधील", "औरंगाबादमधील",
            "Chhatrapati Sambhajinagar", "Aurangabad", "Sambhaji Nagar", "Chh. Sambhajinagar"
        ],
        "stem_pattern": r"(?:छत्रपती\s*संभाजी\s*नगर(?:मधील|च्या|स)?|संभाजी\s*नगर(?:मधील|च्या|स)?|औरंगाबाद(?:मधील|च्या|स)?|chhatrapati\s*sambhajinagar|aurangabad|chh\.\s*sambhajinagar)"
    },
    "Jalna": {
        "marathi": "जालना",
        "division": "Chhatrapati Sambhajinagar",
        "aliases": ["जालना", "जालन्यातील", "जालन्यात", "जालन्याच्या", "Jalna"],
        "stem_pattern": r"(?:जालना|जालन्या(?:तील|त|च्या|स)?|jalna)"
    },
    "Beed": {
        "marathi": "बीड",
        "division": "Chhatrapati Sambhajinagar",
        "aliases": ["बीड", "बीडमधील", "बीडच्या", "बीडमध्ये", "Beed", "Bid"],
        "stem_pattern": r"(?:बीड(?:मधील|च्या|मध्ये|स)?|beed|bid)"
    },
    "Latur": {
        "marathi": "लातूर",
        "division": "Chhatrapati Sambhajinagar",
        "aliases": ["लातूर", "लातुरातील", "लातुरात", "लातूरच्या", "लातूरमध्ये", "Latur"],
        "stem_pattern": r"(?:लातूर(?:च्या|मध्ये|स)?|लातुरात(?:ील)?|latur)"
    },
    "Dharashiv": {
        "marathi": "धाराशिव",
        "division": "Chhatrapati Sambhajinagar",
        "aliases": [
            "धाराशिव", "उस्मानाबाद", "धाराशिवमधील", "उस्मानाबादमधील",
            "धाराशिवच्या", "उस्मानाबादच्या", "Dharashiv", "Osmanabad"
        ],
        "stem_pattern": r"(?:धाराशिव(?:मधील|च्या|स)?|उस्मानाबाद(?:मधील|च्या|स)?|dharashiv|osmanabad)"
    },
    "Nanded": {
        "marathi": "नांदेड",
        "division": "Chhatrapati Sambhajinagar",
        "aliases": ["नांदेड", "नांदेडमधील", "नांदेडच्या", "नांदेडमध्ये", "Nanded"],
        "stem_pattern": r"(?:नांदेड(?:मधील|च्या|मध्ये|स)?|nanded)"
    },
    "Parbhani": {
        "marathi": "परभणी",
        "division": "Chhatrapati Sambhajinagar",
        "aliases": ["परभणी", "परभणीमधील", "परभणीच्या", "Parbhani"],
        "stem_pattern": r"(?:परभणी(?:मधील|च्या|स)?|parbhani)"
    },
    "Hingoli": {
        "marathi": "हिंगोली",
        "division": "Chhatrapati Sambhajinagar",
        "aliases": ["हिंगोली", "हिंगोलीमधील", "हिंगोलीच्या", "Hingoli"],
        "stem_pattern": r"(?:हिंगोली(?:मधील|च्या|स)?|hingoli)"
    },

    # --- Amravati Division (5) ---
    "Amravati": {
        "marathi": "अमरावती",
        "division": "Amravati",
        "aliases": ["अमरावती", "अमरावतीमधील", "अमरावतीच्या", "Amravati", "Amraoti"],
        "stem_pattern": r"(?:अमरावती(?:मधील|च्या|स)?|amravati|amraoti)"
    },
    "Akola": {
        "marathi": "अकोला",
        "division": "Amravati",
        "aliases": ["अकोला", "अकोल्यातील", "अकोल्यात", "अकोल्याच्या", "Akola"],
        "stem_pattern": r"(?:अकोला|अकोल्या(?:तील|त|च्या|स)?|akola)"
    },
    "Washim": {
        "marathi": "वाशिम",
        "division": "Amravati",
        "aliases": ["वाशिम", "वाशिममधील", "वाशिमच्या", "Washim", "Basim"],
        "stem_pattern": r"(?:वाशिम(?:मधील|च्या|स)?|washim|basim)"
    },
    "Buldhana": {
        "marathi": "बुलढाणा",
        "division": "Amravati",
        "aliases": [
            "बुलढाणा", "बुलडाणा", "बुलढाण्यातील", "बुलढाण्यात", "बुलढाण्याच्या",
            "Buldhana", "Buldana"
        ],
        "stem_pattern": r"(?:बुलढाणा|बुलडाणा|बुलढाण्या(?:तील|त|च्या|स)?|buldhana|buldana)"
    },
    "Yavatmal": {
        "marathi": "यवतमाळ",
        "division": "Amravati",
        "aliases": ["यवतमाळ", "यवतमाळमधील", "यवतमाळच्या", "Yavatmal", "Yeotmal"],
        "stem_pattern": r"(?:यवतमाळ(?:मधील|च्या|स)?|yavatmal|yeotmal)"
    },

    # --- Nagpur Division (6) ---
    "Nagpur": {
        "marathi": "नागपूर",
        "division": "Nagpur",
        "aliases": ["नागपूर", "नागपूरमधील", "नागपूरच्या", "Nagpur"],
        "stem_pattern": r"(?:नागपूर(?:मधील|च्या|स)?|nagpur)"
    },
    "Wardha": {
        "marathi": "वर्धा",
        "division": "Nagpur",
        "aliases": ["वर्धा", "वर्ध्यातील", "वर्ध्यात", "वर्ध्याच्या", "Wardha"],
        "stem_pattern": r"(?:वर्धा|वर्ध्या(?:तील|त|च्या|स)?|wardha)"
    },
    "Chandrapur": {
        "marathi": "चंद्रपूर",
        "division": "Nagpur",
        "aliases": ["चंद्रपूर", "चंद्रपूरमधील", "चंद्रपूरच्या", "Chandrapur", "Chanda"],
        "stem_pattern": r"(?:चंद्रपूर(?:मधील|च्या|स)?|chandrapur|chanda)"
    },
    "Gadchiroli": {
        "marathi": "गडचिरोली",
        "division": "Nagpur",
        "aliases": ["गडचिरोली", "गडचिरोलीमधील", "गडचिरोलीच्या", "Gadchiroli"],
        "stem_pattern": r"(?:गडचिरोली(?:मधील|च्या|स)?|gadchiroli)"
    },
    "Gondia": {
        "marathi": "गोंदिया",
        "division": "Nagpur",
        "aliases": ["गोंदिया", "गोंदियातील", "गोंदियाच्या", "Gondia", "Gondiya"],
        "stem_pattern": r"(?:गोंदिया(?:तील|च्या|स)?|gondia|gondiya)"
    },
    "Bhandara": {
        "marathi": "भंडारा",
        "division": "Nagpur",
        "aliases": ["भंडारा", "भंडाऱ्यातील", "भंडाऱ्यात", "भंडाऱ्याच्या", "Bhandara"],
        "stem_pattern": r"(?:भंडारा|भंडाऱ्या(?:तील|त|च्या|स)?|bhandara)"
    }
}

MAHARASHTRA_DISTRICTS: Set[str] = set(DISTRICTS.keys())

# -------------------------------------------------------------
# 4. Inverted Alias Lookup Maps
# -------------------------------------------------------------
_DISTRICT_ALIAS_MAP: Dict[str, str] = {}
for canonical, meta in DISTRICTS.items():
    _DISTRICT_ALIAS_MAP[canonical.lower()] = canonical
    for alias in meta["aliases"]:
        _DISTRICT_ALIAS_MAP[alias.lower()] = canonical

_DIVISION_ALIAS_MAP: Dict[str, str] = {}
for canonical, meta in DIVISIONS.items():
    _DIVISION_ALIAS_MAP[canonical.lower()] = canonical
    for alias in meta["aliases"]:
        _DIVISION_ALIAS_MAP[alias.lower()] = canonical

_REGION_ALIAS_MAP: Dict[str, str] = {}
for canonical, meta in REGIONS.items():
    _REGION_ALIAS_MAP[canonical.lower()] = canonical
    for alias in meta["aliases"]:
        _REGION_ALIAS_MAP[alias.lower()] = canonical


# -------------------------------------------------------------
# 5. Normalization & Extraction Functions
# -------------------------------------------------------------
def normalize_district(name: str) -> Optional[str]:
    """Canonicalizes any district alias, old name, or Marathi name to official English."""
    if not name:
        return None
    cleaned = re.sub(r'[\s\-_]+', ' ', name.strip()).lower()
    return _DISTRICT_ALIAS_MAP.get(cleaned)


def normalize_division(name: str) -> Optional[str]:
    """Canonicalizes any division alias to official English division name."""
    if not name:
        return None
    cleaned = re.sub(r'[\s\-_]+', ' ', name.strip()).lower()
    return _DIVISION_ALIAS_MAP.get(cleaned)


def normalize_region(name: str) -> Optional[str]:
    """Canonicalizes any region alias to official region code (e.g. VIDARBHA)."""
    if not name:
        return None
    cleaned = re.sub(r'[\s\-_]+', ' ', name.strip()).lower()
    return _REGION_ALIAS_MAP.get(cleaned)


# Places in a title that say nothing about where the GR applies: the seat of a state office
# ("कृषी आयुक्त, पुणे"; a police or municipal commissioner is local), a High Court and its
# benches, and old Acts named after Mumbai.
_NOT_WHERE_IT_APPLIES = [
    r"(?<!पोलीस )(?<!महानगरपालिका )(?<!मनपा )(?<!विभागीय )"
    r"(?:आयुक्त|आयुक्तालय|संचालक|महासंचालक|संचालनालय|महासंचालनालय|महामंडळ),\s*"
    r"(?:(?:महाराष्ट्र\s*राज्य|म\.?\s*रा\.?),?\s*)?(?:पुणे|मुंबई|नागपूर|नाशिक|ठाणे|छत्रपती\s*संभाजीनगर|औरंगाबाद)(?=$|[\s,.\-)/])",
    r"\S+\s+उच्च\s*न्यायालय\S*(?:,?\s*(?:मुंबई|नागपूर|छत्रपती\s*संभाजीनगर|संभाजीनगर|औरंगाबाद))?(?:\s*खंडपीठ\S*)?",
    r"उच्च\s*न्यायालय,?\s*(?:मुंबई|नागपूर|छत्रपती\s*संभाजीनगर|संभाजीनगर|औरंगाबाद)",
    r"(?:मुंबई|नागपूर|छत्रपती\s*संभाजीनगर|संभाजीनगर|औरंगाबाद)\s*खंडपीठ\S*",
    r"मुंबई\s+(?!महानगरपालिका)(?:[^\s,]+\s+){0,3}(?:अधिनियम|नियम|कायद)\S*",
]

_PLACE_ENDINGS = r"(?:मधील|मध्ये|येथील|येथे|साठी|करिता|च्या|चे|चा|ची|तील|त|स)?"
_CERTAIN_ENDINGS = r"(?:मधील|मध्ये|येथील|येथे|ातील|ात|तील|त)"
_DISTRICT_WORD = r"(?:जिल्ह\S*|जि\.)"


def _place_pattern(meta: Dict[str, any]) -> str:
    name = meta["marathi"].split(" (")[0]
    forms = [meta["stem_pattern"] + _PLACE_ENDINGS]
    if name.endswith("पूर"):  # नागपूर -> नागपुरात, नागपुरातील, नागपुराच्या
        forms.append(name[:-3] + r"पुरा(?:तील|त|च्या|स|साठी)")
    return "(?:" + "|".join(forms) + ")"


def detect_geography_from_text(text: str, certain_only: bool = False) -> Dict[str, any]:
    """Districts, divisions and regions named in a Marathi or English title as the place it is for.

    certain_only: a district counts only with a district word beside it ("पुणे जिल्हा", "जि. पुणे")
    or in the locative ("नागपुरातील", "in Nagpur"), not as a bare name."""
    if not text:
        return {"regions": [], "divisions": [], "districts": []}
    for pattern in _NOT_WHERE_IT_APPLIES:
        text = re.sub(pattern, " ", text)

    found_districts: Set[str] = set()
    found_divisions: Set[str] = set()
    found_regions: Set[str] = set()
    before, after = r"(?:^|[\s,.\-(/])", r"(?=$|[\s,.\-)/])"

    for canonical, meta in DISTRICTS.items():
        place = _place_pattern(meta)
        for match in re.finditer(rf"(?i){before}({place}){after}", text):
            if canonical == "Mumbai City" and re.match(r"\s*उपनगर", text[match.end():]):
                continue  # Mumbai Suburban
            if certain_only:
                near = text[max(0, match.start() - 12):match.start() + 1], text[match.end():match.end() + 12]
                district_word = re.search(rf"{_DISTRICT_WORD}\s*$", near[0]) or re.match(rf"\s*{_DISTRICT_WORD}", near[1])
                if not (district_word or re.search(rf"{_CERTAIN_ENDINGS}$", match.group(1)) or re.search(r"\bin\s*$", near[0], re.I)):
                    continue
            found_districts.add(canonical)
            break

    # Macro-regions, with the usual Marathi endings
    marathi_suffixes = r"(?:ातील|ात|ाच्या|ामध्ये|ासाठी|निहाय|तील|च्या|मध्ये)?"
    for canonical, meta in REGIONS.items():
        for alias in meta["aliases"]:
            if re.search(rf"(?i){before}{re.escape(alias)}{marathi_suffixes}{after}", text):
                found_regions.add(canonical)
                break

    # Divisions, only with विभाग or Division in the name
    for canonical, meta in DIVISIONS.items():
        for alias in meta["aliases"]:
            if ("विभाग" in alias or "Division" in alias) and re.search(rf"(?i){before}{re.escape(alias)}{marathi_suffixes}{after}", text):
                found_divisions.add(canonical)
                break

    return {
        "regions": sorted(found_regions),
        "divisions": sorted(found_divisions),
        "districts": sorted(found_districts),
    }

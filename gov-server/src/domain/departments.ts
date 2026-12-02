export type Department = {
  code: number;
  name: string;
};

export const DEPARTMENTS: readonly Department[] = [
  { code: 1, name: "Agriculture, Dairy Development, Animal Husbandry and Fisheries Department" },
  { code: 2, name: "Co-operation, Textiles and Marketing Department" },
  { code: 3, name: "Skill Development and Entrepreneurship Department" },
  { code: 4, name: "Environment Department" },
  { code: 5, name: "Finance Department" },
  { code: 6, name: "Food, Civil Supplies and Consumer Protection Department" },
  { code: 7, name: "General Administration Department (From 24-June-2026)" },
  { code: 8, name: "Higher and Technical Education Department" },
  { code: 9, name: "Housing Department" },
  { code: 10, name: "Industries, Energy and Labour Department" },
  { code: 11, name: "Electronics, Information Technology and Artificial Intelligence Department" },
  { code: 12, name: "Law and Judiciary Department" },
  { code: 13, name: "Medical Education and Drugs Department" },
  { code: 14, name: "Minorities Development Department" },
  { code: 15, name: "Parliamentary Affairs Department" },
  { code: 16, name: "Planning Department" },
  { code: 17, name: "Public Health Department" },
  { code: 18, name: "Public Works Department" },
  { code: 19, name: "Revenue and Forest Department" },
  { code: 20, name: "Rural Development Department" },
  { code: 21, name: "School Education and Sports Department" },
  { code: 22, name: "Social Justice and Special Assistance Department" },
  { code: 23, name: "Tourism and Cultural Affairs Department" },
  { code: 24, name: "Tribal Development Department" },
  { code: 25, name: "Urban Development Department" },
  { code: 26, name: "Soil and Water Conservation Department (From 24-June-2026)" },
  { code: 27, name: "Water Resources Department" },
  { code: 28, name: "Water Supply and Sanitation Department" },
  { code: 29, name: "Home Department (From 24-June-2026)" },
  { code: 30, name: "Women and Child Development Department" },
  { code: 33, name: "Marathi Language Department" },
  { code: 34, name: "Other Backward Bahujan Welfare Department" },
  { code: 35, name: "Persons with Disabilities Welfare Department" },
  { code: 36, name: "Textiles Department (From 24-June-2026)" },
  { code: 37, name: "Protocol Department (From 24-June-2026)" },
  { code: 38, name: "Information and Public Relations Department (From 24-June-2026)" },
  { code: 39, name: "Transport Department (From 24-June-2026)" },
  { code: 40, name: "Forest Department (From 24-June-2026)" },
  { code: 41, name: "Relief and Rehabilitation Department(From 24-June-2026)" },
  { code: 42, name: "Sports Department (From 24-June-2026)" },
  { code: 43, name: "Cultural Affairs Department (From 24-June-2026)" },
  { code: 45, name: "Animal Husbandry, Dairy Development & Fisheries Department (From 24-June-2026)" },
  { code: 46, name: "Agriculture Department (From 24-June-2026)" },
  { code: 47, name: "Co-operation Department (From 24-June-2026)" },
  { code: 48, name: "Revenue Department (From 24-June-2026)" },
  { code: 49, name: "School Education Department (From 24-June-2026)" },
  { code: 50, name: "Tourism Department (From 24-June-2026)" },
  { code: 51, name: "Medical Education Department (From 24-June-2026)" },
  { code: 52, name: "Industries and Mining Department (From 24-June-2026)" },
  { code: 53, name: "Energy Department (From 24-June-2026)" },
  { code: 54, name: "Labour Department (From 24-June-2026)" },
  { code: 55, name: "Food and Drug Administration Department (From 24-June-2026)" },
  { code: 56, name: "Marketing Department (From 24-June-2026)" }
];

export const DEPARTMENT_RELATED_CODES: Record<number, number[]> = {
  1: [1, 45, 46],
  45: [1, 45],
  46: [1, 46],
  2: [2, 36, 47, 56],
  36: [2, 36],
  47: [2, 47],
  56: [2, 56],
  10: [10, 52, 53, 54],
  52: [10, 52],
  53: [10, 53],
  54: [10, 54],
  13: [13, 51, 55],
  51: [13, 51],
  55: [13, 55],
  19: [19, 40, 48],
  40: [19, 40],
  48: [19, 48],
  21: [21, 42, 49],
  42: [21, 42],
  49: [21, 49],
  23: [23, 43, 50],
  43: [23, 43],
  50: [23, 50],
};

export function getRelatedDepartmentCodes(code: number): number[] {
  return DEPARTMENT_RELATED_CODES[code] ?? [code];
}

const DEPARTMENTS_BY_LOWERCASE_NAME = DEPARTMENTS.map((department) => ({
  code: department.code,
  lowercaseName: department.name.replace(/\s+/g, " ").toLowerCase(),
}));

function cleanDeptText(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[.,/#!$%^&*;:{}=\-_`~()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const DEPARTMENTS_BY_CLEANED_NAME = DEPARTMENTS.map((department) => ({
  code: department.code,
  cleanedName: cleanDeptText(department.name),
  keywords: cleanDeptText(department.name)
    .split(" ")
    .filter((w) => w.length > 2 && !["and", "the", "for", "department", "from", "june", "2026", "24"].includes(w)),
}));

const DEPARTMENT_ALIASES: Record<string, number> = {
  // English aliases & short forms
  "school education and sports department": 21,
  "school education and sports": 21,
  "school education": 49,
  "school education department": 49,
  "school education department from 24 june 2026": 49,
  "sports and youth services": 42,
  "sports department": 42,
  "sports department from 24 june 2026": 42,
  "sports": 42,
  "agriculture animal husbandry dairy development and fisheries department": 1,
  "agriculture animal husbandry dairy development and fisheries": 1,
  "agriculture and animal husbandry": 1,
  "dairy development department": 45,
  "animal husbandry": 45,
  "animal husbandry dairy development and fisheries": 45,
  "animal husbandry dairy development and fisheries department from 24 june 2026": 45,
  "fisheries department": 45,
  "agriculture department": 46,
  "agriculture department from 24 june 2026": 46,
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
  "medical education": 51,
  "medical education department": 51,
  "medical education department from 24 june 2026": 51,
  "food and drug administration": 55,
  "food and drug administration department": 55,
  "food and drug administration department from 24 june 2026": 55,
  "fda": 55,
  "public health department": 17,
  "health department": 17,
  "home department": 29,
  "home department from 24 june 2026": 29,
  "police department": 29,
  "urban development department": 25,
  "urban development": 25,
  "water resources department": 27,
  "water resources": 27,
  "irrigation department": 27,
  "water supply and sanitation department": 28,
  "water supply": 28,
  "revenue and forest department": 19,
  "revenue department": 48,
  "revenue department from 24 june 2026": 48,
  "revenue department land acquisition": 48,
  "forest department": 40,
  "forest department from 24 june 2026": 40,
  "finance department": 5,
  "finance": 5,
  "planning department": 16,
  "planning": 16,
  "general administration department": 7,
  "general administration department from 24 june 2026": 7,
  "general administration": 7,
  "gad": 7,
  "industries energy and labour department": 10,
  "industries energy and labor department": 10,
  "industries department": 52,
  "industries and mining department": 52,
  "industries and mining department from 24 june 2026": 52,
  "mining department": 52,
  "energy department": 53,
  "energy department from 24 june 2026": 53,
  "labour department": 54,
  "labour department from 24 june 2026": 54,
  "electronics information technology and artificial intelligence department": 11,
  "information technology and artificial intelligence": 11,
  "information technology": 11,
  "it and ai department": 11,
  "law and judiciary department": 12,
  "law and judiciary": 12,
  "co operation textiles and marketing department": 2,
  "cooperation textiles and marketing": 2,
  "co operation department": 47,
  "co operation department from 24 june 2026": 47,
  "cooperation department": 47,
  "textiles department": 36,
  "textiles department from 24 june 2026": 36,
  "marketing department": 56,
  "marketing department from 24 june 2026": 56,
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
  "tourism department": 50,
  "tourism department from 24 june 2026": 50,
  "cultural affairs department": 43,
  "cultural affairs department from 24 june 2026": 43,
  "cultural affairs": 43,
  "tribal development department": 24,
  "tribal development": 24,
  "soil and water conservation department": 26,
  "soil and water conservation department from 24 june 2026": 26,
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
  "protocol department": 37,
  "protocol department from 24 june 2026": 37,
  "information and public relations department": 38,
  "information and public relations department from 24 june 2026": 38,
  "transport department": 39,
  "transport department from 24 june 2026": 39,
  "relief and rehabilitation department": 41,
  "relief and rehabilitation department from 24 june 2026": 41,

  // Marathi names & aliases
  "शालेय शिक्षण व क्रीडा विभाग": 21,
  "शालेय शिक्षण विभाग": 49,
  "शालेय शिक्षण विभाग (पासुन २४-जून-२०२६)": 49,
  "क्रीडा विभाग": 42,
  "क्रीडा विभाग (पासुन २४-जून-२०२६)": 42,
  "क्रीडा व युवक सेवा": 42,
  "कृषी, पशुसंवर्धन, दुग्धव्यवसाय विकास व मत्स्यव्यवसाय विभाग": 1,
  "कृषि, पशुसंवर्धन, दुग्धव्यवसाय विकास व मत्स्यव्यवसाय विभाग": 1,
  "कृषी विभाग": 46,
  "कृषी विभाग (पासुन २४-जून-२०२६)": 46,
  "पशुसंवर्धन, दुग्‍धव्‍यवसाय विकास व मत्‍स्‍यव्‍यवसाय विभाग (पासुन २४-जून-२०२६)": 45,
  "दुग्धव्यवसाय विकास विभाग": 45,
  "ग्राम विकास विभाग": 20,
  "ग्रामविकास व पंचायत राज विभाग": 20,
  "सार्वजनिक बांधकाम विभाग": 18,
  "उच्च व तंत्र शिक्षण विभाग": 8,
  "वैद्यकीय शिक्षण व औषधी द्रव्ये विभाग": 13,
  "वैद्यकीय शिक्षण विभाग": 51,
  "वैद्यकीय शिक्षण विभाग (पासुन २४-जून-२०२६)": 51,
  "अन्न व औषध प्रशासन": 55,
  "अन्न व औषध प्रशासन (पासुन २४-जून-२०२६)": 55,
  "सार्वजनिक आरोग्य विभाग": 17,
  "गृह विभाग": 29,
  "गृह विभाग (पासुन २४-जून-२०२६)": 29,
  "नगर विकास विभाग": 25,
  "जलसंपदा विभाग": 27,
  "पाणी पुरवठा व स्वच्छता विभाग": 28,
  "पाणीपुरवठा व स्वच्छता विभाग": 28,
  "महसूल व वन विभाग": 19,
  "महसूल विभाग": 48,
  "महसूल विभाग(भूसंपादन सह)विभाग": 48,
  "महसूल विभाग(भूसंपादन सह)विभाग (पासुन २४-जून-२०२६)": 48,
  "वन विभाग": 40,
  "वन विभाग (पासुन २४-जून-२०२६)": 40,
  "वित्त विभाग": 5,
  "नियोजन विभाग": 16,
  "सामान्य प्रशासन विभाग": 7,
  "सामान्य प्रशासन विभाग (पासुन २४-जून-२०२६)": 7,
  "उद्योग, ऊर्जा व कामगार विभाग": 10,
  "उद्योग व खनिकर्म विभाग": 52,
  "उद्योग व खनिकर्म विभाग (पासुन २४-जून-२०२६)": 52,
  "ऊर्जा विभाग": 53,
  "ऊर्जा विभाग (पासुन २४-जून-२०२६)": 53,
  "कामगार विभाग": 54,
  "कामगार विभाग (पासुन २४-जून-२०२६)": 54,
  "माहिती तंत्रज्ञान विभाग": 11,
  "इलेक्ट्रॉनिक्स, माहिती तंत्रज्ञान व कृत्रिम बुद्धिमत्ता विभाग": 11,
  "विधि व न्याय विभाग": 12,
  "विधी व न्याय विभाग": 12,
  "सहकार, पणन व वस्त्रोद्योग विभाग": 2,
  "सहकार विभाग": 47,
  "सहकार विभाग (पासुन २४-जून-२०२६)": 47,
  "पणन विभाग": 56,
  "पणन विभाग (पासुन २४-जून-२०२६)": 56,
  "वस्‍त्रोद्योग विभाग": 36,
  "वस्त्रोद्योग विभाग": 36,
  "वस्‍त्रोद्योग विभाग (पासुन २४-जून-२०२६)": 36,
  "कौशल्य विकास व उद्योजकता विभाग": 3,
  "कौशल्य विकास व उदयोजकता विभाग": 3,
  "पर्यावरण विभाग": 4,
  "पर्यावरण व वातावरणीय बदल विभाग": 4,
  "अन्न, नागरी पुरवठा व ग्राहक संरक्षण विभाग": 6,
  "अन्‍न, नागरी पुरवठा व ग्राहक संरक्षण विभाग": 6,
  "गृहनिर्माण विभाग": 9,
  "अल्पसंख्याक विकास विभाग": 14,
  "संसदीय कार्य विभाग": 15,
  "पर्यटन व सांस्कृतिक कार्य विभाग": 23,
  "पर्यटन विभाग": 50,
  "पर्यटन विभाग (पासुन २४-जून-२०२६)": 50,
  "सांस्कृतिक कार्य विभाग": 43,
  "सांस्कृतिक कार्य विभाग (पासुन २४-जून-२०२६)": 43,
  "आदिवासी विकास विभाग": 24,
  "मृद व जलसंधारण विभाग": 26,
  "मृद व जलसंधारण विभाग (पासुन २४-जून-२०२६)": 26,
  "महिला व बालविकास विभाग": 30,
  "महिला व बाल विकास विभाग": 30,
  "मराठी भाषा विभाग": 33,
  "इतर मागास बहुजन कल्याण विभाग": 34,
  "दिव्यांग कल्याण विभाग": 35,
  "राजशिष्टाचार विभाग (पासुन २४-जून-२०२६)": 37,
  "माहिती व जनसंपर्क विभाग (पासुन २४-जून-२०२६)": 38,
  "परिवहन विभाग (पासुन २४-जून-२०२६)": 39,
  "मदत व पुनर्वसन विभाग (पासुन २४-जून-२०२६)": 41,
};

export function getDepartmentCodeFromName(name: string): number | null {
  if (!name) return null;
  const raw = name.trim();
  if (!raw) return null;

  // 1. Direct alias match (raw or cleaned)
  if (DEPARTMENT_ALIASES[raw]) {
    return DEPARTMENT_ALIASES[raw];
  }

  const cleaned = cleanDeptText(raw);
  if (DEPARTMENT_ALIASES[cleaned]) {
    return DEPARTMENT_ALIASES[cleaned];
  }

  // 2. Exact match with canonical list
  for (const dept of DEPARTMENTS_BY_CLEANED_NAME) {
    if (dept.cleanedName === cleaned) {
      return dept.code;
    }
  }

  // 3. Substring match (either cleaned contains canonical or canonical contains cleaned)
  for (const dept of DEPARTMENTS_BY_CLEANED_NAME) {
    if (
      dept.cleanedName.includes(cleaned) ||
      cleaned.includes(dept.cleanedName)
    ) {
      return dept.code;
    }
  }

  // 4. Token overlap matching for word reordering
  const tokens = cleaned
    .split(" ")
    .filter((w) => w.length > 2 && !["and", "the", "for", "department", "from", "june", "2026", "24"].includes(w));

  if (tokens.length > 0) {
    let bestDeptCode: number | null = null;
    let maxOverlap = 0;

    for (const dept of DEPARTMENTS_BY_CLEANED_NAME) {
      let overlap = 0;
      for (const t of tokens) {
        if (dept.keywords.includes(t)) {
          overlap++;
        }
      }
      if (overlap >= 2 && overlap > maxOverlap) {
        maxOverlap = overlap;
        bestDeptCode = dept.code;
      }
    }

    if (bestDeptCode != null) {
      return bestDeptCode;
    }
  }

  return null;
}

export function getDepartmentNameFromCode(code: number): string | null {
  return DEPARTMENTS.find((department) => department.code === code)?.name ?? null;
}

export function formatInterestCodes(codes: number[]): string {
  return (
    codes.map((code) => String(code).padStart(2, "0")).join("|") +
    (codes.length ? "|" : "")
  );
}

export function parseInterestCodes(raw: string | null | undefined): number[] {
  if (!raw?.trim()) return [];
  return raw
    .split("|")
    .map((segment) => parseInt(segment.trim(), 10))
    .filter((code) => !Number.isNaN(code) && code > 0);
}

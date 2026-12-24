// Departments, topics, roles and places, shared by the portal and the admin console.
// Ids and codes must match worker/src/domain and worker/src/services/resolutionNotifier.ts.

export interface Department { code: number; name: string; mr: string }
export interface Role {
  id: string;
  name: string;
  desc: string;
  est: string;
  departments: number[];
  intents: string[];
  audiences: string[];
  beneficiaries: string[];
  sample: { summary: string; title: string; dept: string; date: string; code: string };
}

export const TOPICS: readonly (readonly [id: string, name: string])[] = [
  ["WELFARE_AND_SUBSIDY", "Welfare and subsidies"],
  ["FUND_SANCTION_AND_BUDGET", "Funds and budgets"],
  ["INFRASTRUCTURE_PROJECT", "Infrastructure projects"],
  ["RECRUITMENT_AND_VACANCY", "Recruitment"],
  ["TRANSFER_AND_POSTING", "Transfers and postings"],
  ["SERVICE_RULES_AND_CADRE", "Service rules"],
  ["TENDER_AND_PROCUREMENT", "Tenders"],
  ["POLICY_AND_REGULATION", "Policy and regulation"],
  ["COMMITTEE_AND_INQUIRY", "Committees and inquiries"],
  ["BANKING_AND_FINANCE", "Banking and finance"],
  ["GENERAL_ADMINISTRATIVE", "General administration"],
];
export const TOPIC_IDS: readonly string[] = TOPICS.map(([id]) => id);
export const TOPIC_NAME: Readonly<Record<string, string>> = Object.fromEntries(TOPICS);

export const ROLES: readonly Role[] = [
  { id: "CITIZEN_PUBLIC", name: "Citizen or farmer", desc: "Farm and welfare schemes, public services", est: "4–8",
    departments: [1, 46, 45, 20, 27, 26, 22, 35, 30, 17, 28, 41, 39, 6, 48, 43], intents: ["WELFARE_AND_SUBSIDY", "FUND_SANCTION_AND_BUDGET", "POLICY_AND_REGULATION"],
    audiences: ["CITIZEN_PUBLIC"], beneficiaries: ["FARMERS", "WOMEN_AND_CHILDREN", "GENERAL_PUBLIC"],
    sample: { summary: "Administrative approval for upgrading rural roads in Buldana district under phase 3 of the Chief Minister’s Rural Road Scheme.", title: "मुख्यमंत्री ग्रामसडक योजना टप्पा-३ अंतर्गत बुलढाणा जिल्ह्यातील रस्त्यांच्या दर्जोन्नतीस प्रशासकीय मान्यता देणेबाबत", dept: "Rural Development", date: "04-12-2026", code: "202612041048238320" } },
  { id: "BUREAUCRACY_OFFICIALS", name: "Government official", desc: "Service rules, transfers, cadre", est: "2–5",
    departments: [7, 5, 12, 16, 48, 29, 38, 33, 15, 37], intents: ["TRANSFER_AND_POSTING", "SERVICE_RULES_AND_CADRE", "RECRUITMENT_AND_VACANCY", "GENERAL_ADMINISTRATIVE"],
    audiences: ["BUREAUCRACY_OFFICIALS"], beneficiaries: ["GOVT_EMPLOYEES"],
    sample: { summary: "Transfer of Inspection Officer (Supplies), Group B (Gazetted), with immediate effect.", title: "निरीक्षण अधिकारी (पुरवठा), गट-ब (राजपत्रित) यांची बदली", dept: "Food, Civil Supplies and Consumer Protection", date: "04-12-2026", code: "202612041810458306" } },
  { id: "CONSULTANTS_ADVISORY", name: "Consultant or adviser", desc: "Policy, regulation, committees", est: "2–5",
    departments: [16, 7, 5, 18, 25, 11, 8, 4, 40, 48, 29], intents: ["COMMITTEE_AND_INQUIRY", "POLICY_AND_REGULATION", "TENDER_AND_PROCUREMENT", "GENERAL_ADMINISTRATIVE"],
    audiences: ["BUREAUCRACY_OFFICIALS", "COMMERCIAL_VENDOR"], beneficiaries: [],
    sample: { summary: "Special Investigation Team set up to inquire into illegal transactions at a scheduled bank.", title: "शेड्युल्ड बँकेतील बेकायदेशीर व्यवहारांच्या चौकशीसाठी विशेष तपास पथक", dept: "Revenue", date: "07-12-2026", code: "202612071118176248" } },
  { id: "STUDENTS_EDUCATION", name: "Student or teacher", desc: "Education, recruitment, scholarships", est: "3–6",
    departments: [21, 49, 42, 8, 24, 14, 3, 34, 51, 33], intents: ["RECRUITMENT_AND_VACANCY", "WELFARE_AND_SUBSIDY", "POLICY_AND_REGULATION"],
    audiences: [], beneficiaries: ["STUDENTS_AND_YOUTH"],
    sample: { summary: "Budget approval for building the Government ITI at Dhule.", title: "शासकीय औद्योगिक प्रशिक्षण संस्था, धुळे इमारत बांधकामास अंदाजपत्रकीय मान्यता", dept: "Skill Development and Entrepreneurship", date: "04-12-2026", code: "202612041158591703" } },
  { id: "COMMERCIAL_VENDOR", name: "Contractor or business", desc: "Tenders, works, procurement", est: "5–10",
    departments: [18, 25, 10, 52, 53, 54, 8, 9, 27, 28, 39, 17, 51, 55, 50, 40, 4], intents: ["TENDER_AND_PROCUREMENT", "INFRASTRUCTURE_PROJECT", "FUND_SANCTION_AND_BUDGET"],
    audiences: ["COMMERCIAL_VENDOR"], beneficiaries: [],
    sample: { summary: "Funds for notified urban services and amenities in urban local bodies.", title: "नागरी स्थानिक स्वराज्य संस्थांच्या क्षेत्रातील अधिसूचित नागरी सेवा व सुविधांसाठी निधी उपलब्ध करून देण्याबाबत", dept: "Planning", date: "07-12-2026", code: "202612071153183116" } },
  { id: "BANKING_FINANCE", name: "Banking and finance", desc: "Budgets, sanctions, loans", est: "3–7",
    departments: [5, 2, 47, 56, 16, 12], intents: ["BANKING_AND_FINANCE", "FUND_SANCTION_AND_BUDGET", "POLICY_AND_REGULATION"],
    audiences: [], beneficiaries: [],
    sample: { summary: "Funds for notified urban services and amenities in urban local bodies.", title: "नागरी स्थानिक स्वराज्य संस्थांच्या क्षेत्रातील अधिसूचित नागरी सेवा व सुविधांसाठी निधी उपलब्ध करून देण्याबाबत", dept: "Planning", date: "07-12-2026", code: "202612071153183116" } },
];
export const ROLE_BY_ID: Readonly<Record<string, Role | undefined>> = Object.fromEntries(ROLES.map((r) => [r.id, r]));

// Role names in the admin console, including ids that have no card on the portal.
export const ROLE_NAMES: Readonly<Record<string, string | undefined>> = {
  ...Object.fromEntries(ROLES.map((r) => [r.id, r.name])),
  POLITICAL_LEADERSHIP: "Political leadership (old role)",
  ALL_RESOLUTIONS: "Every GR",
  CUSTOM: "Custom selection",
};

export const DEPARTMENTS: readonly Department[] = ([
  [1, "Agriculture, Dairy Development, Animal Husbandry and Fisheries", "कृषी, पशुसंवर्धन, दुग्‍धव्‍यवसाय विकास व मत्‍स्‍यव्‍यवसाय विभाग"],
  [2, "Co-operation, Textiles and Marketing", "सहकार, पणन व वस्‍त्रोद्योग विभाग"],
  [3, "Skill Development and Entrepreneurship", "कौशल्य विकास व उद्योजकता विभाग"],
  [4, "Environment", "पर्यावरण विभाग"],
  [5, "Finance", "वित्त विभाग"],
  [6, "Food, Civil Supplies and Consumer Protection", "अन्‍न, नागरी पुरवठा व ग्राहक संरक्षण विभाग"],
  [7, "General Administration", "सामान्य प्रशासन विभाग"],
  [8, "Higher and Technical Education", "उच्च व तंत्र शिक्षण विभाग"],
  [9, "Housing", "गृहनिर्माण विभाग"],
  [10, "Industries, Energy and Labour", "उद्योग, उर्जा व कामगार विभाग"],
  [11, "Electronics, Information Technology and Artificial Intelligence", "इलेक्ट्रॉनिक्स, माहिती तंत्रज्ञान व कृत्रिम बुद्धिमत्ता विभाग"],
  [12, "Law and Judiciary", "विधी व न्याय विभाग"],
  [13, "Medical Education and Drugs", "वैद्यकीय शिक्षण व औषधी द्रव्‍ये विभाग"],
  [14, "Minorities Development", "अल्पसंख्याक विकास विभाग"],
  [15, "Parliamentary Affairs", "संसदीय कार्य विभाग"],
  [16, "Planning", "नियोजन विभाग"],
  [17, "Public Health", "सार्वजनिक आरोग्य विभाग"],
  [18, "Public Works", "सार्वजनिक बांधकाम विभाग"],
  [19, "Revenue and Forest", "महसूल व वन विभाग"],
  [20, "Rural Development", "ग्राम विकास विभाग"],
  [21, "School Education and Sports", "शालेय शिक्षण व क्रीडा विभाग"],
  [22, "Social Justice and Special Assistance", "सामाजिक न्‍याय व विशेष सहाय्य विभाग"],
  [23, "Tourism and Cultural Affairs", "पर्यटन व सांस्कृतिक कार्य विभाग"],
  [24, "Tribal Development", "आदिवासी विकास विभाग"],
  [25, "Urban Development", "नगर विकास विभाग"],
  [26, "Soil and Water Conservation", "मृद व जलसंधारण विभाग"],
  [27, "Water Resources", "जलसंपदा विभाग"],
  [28, "Water Supply and Sanitation", "पाणीपुरवठा व स्वच्छता विभाग"],
  [29, "Home", "गृह विभाग"],
  [30, "Women and Child Development", "महिला व बाल विकास विभाग"],
  [33, "Marathi Language", "मराठी भाषा विभाग"],
  [34, "Other Backward Bahujan Welfare", "इतर मागास बहुजन कल्याण विभाग"],
  [35, "Persons with Disabilities Welfare", "दिव्यांग कल्याण विभाग"],
  [36, "Textiles", "वस्‍त्रोद्योग विभाग"],
  [37, "Protocol", "राजशिष्टाचार विभाग"],
  [38, "Information and Public Relations", "माहिती व जनसंपर्क विभाग"],
  [39, "Transport", "परिवहन विभाग"],
  [40, "Forest", "वन विभाग"],
  [41, "Relief and Rehabilitation", "मदत व पुनर्वसन विभाग"],
  [42, "Sports", "क्रीडा विभाग"],
  [43, "Cultural Affairs", "सांस्कृतिक कार्य विभाग"],
  [45, "Animal Husbandry, Dairy Development and Fisheries", "पशुसंवर्धन, दुग्‍धव्‍यवसाय विकास व मत्‍स्‍यव्‍यवसाय विभाग"],
  [46, "Agriculture", "कृषी विभाग"],
  [47, "Co-operation", "सहकार विभाग"],
  [48, "Revenue", "महसूल विभाग"],
  [49, "School Education", "शालेय शिक्षण विभाग"],
  [50, "Tourism", "पर्यटन विभाग"],
  [51, "Medical Education", "वैद्यकीय शिक्षण विभाग"],
  [52, "Industries and Mining", "उद्योग व खनिकर्म विभाग"],
  [53, "Energy", "ऊर्जा विभाग"],
  [54, "Labour", "कामगार विभाग"],
  [55, "Food and Drug Administration", "अन्न व औषध प्रशासन विभाग"],
  [56, "Marketing", "पणन विभाग"],
] as [number, string, string][]).map(([code, name, mr]) => ({ code, name, mr }));
export const DEPT_BY_CODE: Readonly<Record<number, Department | undefined>> = Object.fromEntries(DEPARTMENTS.map((d) => [d.code, d]));

export const DIVISIONS: Readonly<Record<string, readonly string[]>> = {
  Konkan: ["Mumbai City", "Mumbai Suburban", "Thane", "Palghar", "Raigad", "Ratnagiri", "Sindhudurg"],
  Pune: ["Pune", "Satara", "Sangli", "Kolhapur", "Solapur"],
  Nashik: ["Nashik", "Ahmednagar", "Dhule", "Nandurbar", "Jalgaon"],
  "Chhatrapati Sambhajinagar": ["Chhatrapati Sambhajinagar", "Jalna", "Beed", "Dharashiv", "Latur", "Nanded", "Parbhani", "Hingoli"],
  Amravati: ["Amravati", "Akola", "Washim", "Buldhana", "Yavatmal"],
  Nagpur: ["Nagpur", "Wardha", "Bhandara", "Gondia", "Chandrapur", "Gadchiroli"],
};
export const DIVISION_OF: Readonly<Record<string, string | undefined>> = {
  ...Object.fromEntries(Object.entries(DIVISIONS).flatMap(([div, list]) => list.map((d) => [d, div]))),
  Ahilyanagar: "Nashik", // new name of Ahmednagar; some saved profiles have it
};

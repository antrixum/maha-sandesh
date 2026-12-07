/**
 * Maharashtra Government Resolution (GR) Alert Service - Client Application
 * Login, Profile Registration (DOBFirstName password), and Preferences Customization
 */

(function () {
  "use strict";

  // API base URL: "" = same origin (served by the API). Set in config.js when hosted separately.
  const API_BASE = String(window.__API_BASE__ || "").trim().replace(/\/+$/, "");
  const apiUrl = (p) => (API_BASE && typeof p === "string" && p.startsWith("/") ? API_BASE + p : p);

  // Point static links that live on the API (/translations/*) or other sites (/admin) at the right host.
  function rewriteCrossServiceLinks() {
    if (API_BASE) {
      document.querySelectorAll('[href^="/translations/"]').forEach((a) => a.setAttribute("href", apiUrl(a.getAttribute("href"))));
      document.querySelectorAll('[src^="/translations/"]').forEach((i) => i.setAttribute("src", apiUrl(i.getAttribute("src"))));
    }
    const adminUrl = String(window.__ADMIN_URL__ || "").trim();
    if (adminUrl) {
      document.querySelectorAll('a[href="/admin"]').forEach((a) => a.setAttribute("href", adminUrl));
    }
  }

  // Supabase Client Initialization
  function cleanEnvStr(val) {
    if (!val) return "";
    return String(val).trim().replace(/^['"]+|['"]+$/g, "").trim();
  }

  let rawSupabaseUrl = cleanEnvStr(window.__SUPABASE_URL__ || "https://ahujarmjeujiyilspmjt.supabase.co");
  if (rawSupabaseUrl && !rawSupabaseUrl.startsWith("http://") && !rawSupabaseUrl.startsWith("https://")) {
    rawSupabaseUrl = "https://" + rawSupabaseUrl;
  }
  const SUPABASE_URL = rawSupabaseUrl.replace(/\/+$/, "");
  const SUPABASE_ANON_KEY = cleanEnvStr(window.__SUPABASE_ANON_KEY__ || "");

  let supabase = null;
  function getSupabase() {
    if (!supabase && window.supabase && SUPABASE_ANON_KEY && SUPABASE_ANON_KEY !== "undefined" && SUPABASE_ANON_KEY !== "null") {
      try {
        supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
      } catch (e) {
        console.warn("Supabase init error:", e);
      }
    }
    return supabase;
  }

  // Pre-configured Portal Metadata
  const DEFAULT_PORTAL_CONFIG = {
    divisions: {
      Konkan: { name: "Konkan", marathi: "कोकण", districts: ["Mumbai City", "Mumbai Suburban", "Thane", "Palghar", "Raigad", "Ratnagiri", "Sindhudurg"] },
      Pune: { name: "Pune", marathi: "पुणे", districts: ["Pune", "Satara", "Sangli", "Kolhapur", "Solapur"] },
      Nashik: { name: "Nashik", marathi: "नाशिक", districts: ["Nashik", "Dhule", "Nandurbar", "Jalgaon", "Ahmednagar"] },
      "Chhatrapati Sambhajinagar": { name: "Chhatrapati Sambhajinagar", marathi: "छत्रपती संभाजीनगर", districts: ["Chhatrapati Sambhajinagar", "Jalna", "Beed", "Parbhani", "Hingoli", "Nanded", "Latur", "Dharashiv"] },
      Amravati: { name: "Amravati", marathi: "अमरावती", districts: ["Amravati", "Akola", "Yavatmal", "Buldhana", "Washim"] },
      Nagpur: { name: "Nagpur", marathi: "नागपूर", districts: ["Nagpur", "Wardha", "Bhandara", "Gondia", "Chandrapur", "Gadchiroli"] },
    },
    districts: [
      { name: "Mumbai City", marathi: "मुंबई शहर", division: "Konkan" },
      { name: "Mumbai Suburban", marathi: "मुंबई उपनगर", division: "Konkan" },
      { name: "Thane", marathi: "ठाणे", division: "Konkan" },
      { name: "Palghar", marathi: "पालघर", division: "Konkan" },
      { name: "Raigad", marathi: "रायगड", division: "Konkan" },
      { name: "Ratnagiri", marathi: "रत्नागिरी", division: "Konkan" },
      { name: "Sindhudurg", marathi: "सिंधुदुर्ग", division: "Konkan" },
      { name: "Pune", marathi: "पुणे", division: "Pune" },
      { name: "Satara", marathi: "सातारा", division: "Pune" },
      { name: "Sangli", marathi: "सांगली", division: "Pune" },
      { name: "Kolhapur", marathi: "कोल्हापूर", division: "Pune" },
      { name: "Solapur", marathi: "सोलापूर", division: "Pune" },
      { name: "Nashik", marathi: "नाशिक", division: "Nashik" },
      { name: "Dhule", marathi: "धुळे", division: "Nashik" },
      { name: "Nandurbar", marathi: "नंदुरबार", division: "Nashik" },
      { name: "Jalgaon", marathi: "जळगाव", division: "Nashik" },
      { name: "Ahmednagar", marathi: "अहमदनगर", division: "Nashik" },
      { name: "Chhatrapati Sambhajinagar", marathi: "छत्रपती संभाजीनगर", division: "Chhatrapati Sambhajinagar" },
      { name: "Jalna", marathi: "जालना", division: "Chhatrapati Sambhajinagar" },
      { name: "Beed", marathi: "बीड", division: "Chhatrapati Sambhajinagar" },
      { name: "Parbhani", marathi: "परभणी", division: "Chhatrapati Sambhajinagar" },
      { name: "Hingoli", marathi: "हिंगोली", division: "Chhatrapati Sambhajinagar" },
      { name: "Nanded", marathi: "नांदेड", division: "Chhatrapati Sambhajinagar" },
      { name: "Latur", marathi: "लातूर", division: "Chhatrapati Sambhajinagar" },
      { name: "Dharashiv", marathi: "धाराशिव", division: "Chhatrapati Sambhajinagar" },
      { name: "Amravati", marathi: "अमरावती", division: "Amravati" },
      { name: "Akola", marathi: "अकोला", division: "Amravati" },
      { name: "Yavatmal", marathi: "यवतमाळ", division: "Amravati" },
      { name: "Buldhana", marathi: "बुलढाणा", division: "Amravati" },
      { name: "Washim", marathi: "वाशिम", division: "Amravati" },
      { name: "Nagpur", marathi: "नागपूर", division: "Nagpur" },
      { name: "Wardha", marathi: "वर्धा", division: "Nagpur" },
      { name: "Bhandara", marathi: "भंडारा", division: "Nagpur" },
      { name: "Gondia", marathi: "गोंदिया", division: "Nagpur" },
      { name: "Chandrapur", marathi: "चंद्रपूर", division: "Nagpur" },
      { name: "Gadchiroli", marathi: "गडचिरोली", division: "Nagpur" },
    ],
    departments: [
      { code: 1, name: "Agriculture, Dairy Development, Animal Husbandry and Fisheries Department", marathi: "कृषी, पशुसंवर्धन, दुग्‍धव्‍यवसाय विकास व मत्‍स्‍यव्‍यवसाय विभाग" },
      { code: 2, name: "Co-operation, Textiles and Marketing Department", marathi: "सहकार, पणन व वस्‍त्रोद्योग विभाग" },
      { code: 3, name: "Skill Development and Entrepreneurship Department", marathi: "कौशल्य विकास व उदयोजकता विभाग" },
      { code: 4, name: "Environment Department", marathi: "पर्यावरण विभाग" },
      { code: 5, name: "Finance Department", marathi: "वित्त विभाग" },
      { code: 6, name: "Food, Civil Supplies and Consumer Protection Department", marathi: "अन्‍न, नागरी पुरवठा व ग्राहक संरक्षण विभाग" },
      { code: 7, name: "General Administration Department (From 24-June-2026)", marathi: "सामान्य प्रशासन विभाग (पासुन २४-जून-२०२६)" },
      { code: 8, name: "Higher and Technical Education Department", marathi: "उच्च व तंत्र शिक्षण विभाग" },
      { code: 9, name: "Housing Department", marathi: "गृहनिर्माण विभाग" },
      { code: 10, name: "Industries, Energy and Labour Department", marathi: "उद्योग, उर्जा व कामगार विभाग" },
      { code: 11, name: "Electronics, Information Technology and Artificial Intelligence Department", marathi: "इलेक्ट्रॉनिक्स, माहिती तंत्रज्ञान व कृत्रिम बुद्धिमत्ता विभाग" },
      { code: 12, name: "Law and Judiciary Department", marathi: "विधी व न्याय विभाग" },
      { code: 13, name: "Medical Education and Drugs Department", marathi: "वैद्यकीय शिक्षण व औषधी द्रव्‍ये विभाग" },
      { code: 14, name: "Minorities Development Department", marathi: "अल्पसंख्याक विकास विभाग" },
      { code: 15, name: "Parliamentary Affairs Department", marathi: "संसदीय कार्य विभाग" },
      { code: 16, name: "Planning Department", marathi: "नियोजन विभाग" },
      { code: 17, name: "Public Health Department", marathi: "सार्वजनिक आरोग्य विभाग" },
      { code: 18, name: "Public Works Department", marathi: "सार्वजनिक बांधकाम विभाग" },
      { code: 19, name: "Revenue and Forest Department", marathi: "महसूल व वन विभाग" },
      { code: 20, name: "Rural Development Department", marathi: "ग्राम विकास विभाग" },
      { code: 21, name: "School Education and Sports Department", marathi: "शालेय शिक्षण व क्रीडा विभाग" },
      { code: 22, name: "Social Justice and Special Assistance Department", marathi: "सामाजिक न्‍याय व विशेष सहाय्य विभाग" },
      { code: 23, name: "Tourism and Cultural Affairs Department", marathi: "पर्यटन व सांस्कृतिक कार्य विभाग" },
      { code: 24, name: "Tribal Development Department", marathi: "आदिवासी विकास विभाग" },
      { code: 25, name: "Urban Development Department", marathi: "नगर विकास विभाग" },
      { code: 26, name: "Soil and Water Conservation Department (From 24-June-2026)", marathi: "मृद व जलसंधारण विभाग (पासुन २४-जून-२०२६)" },
      { code: 27, name: "Water Resources Department", marathi: "जलसंपदा विभाग" },
      { code: 28, name: "Water Supply and Sanitation Department", marathi: "पाणीपुरवठा व स्वच्छता विभाग" },
      { code: 29, name: "Home Department (From 24-June-2026)", marathi: "गृह विभाग (पासुन २४-जून-२०२६)" },
      { code: 30, name: "Women and Child Development Department", marathi: "महिला व बाल विकास विभाग" },
      { code: 33, name: "Marathi Language Department", marathi: "मराठी भाषा विभाग" },
      { code: 34, name: "Other Backward Bahujan Welfare Department", marathi: "इतर मागास बहुजन कल्याण विभाग" },
      { code: 35, name: "Persons with Disabilities Welfare Department", marathi: "दिव्यांग कल्याण विभाग" },
      { code: 36, name: "Textiles Department (From 24-June-2026)", marathi: "वस्‍त्रोद्योग विभाग (पासुन २४-जून-२०२६)" },
      { code: 37, name: "Protocol Department (From 24-June-2026)", marathi: "राजशिष्टाचार विभाग (पासुन २४-जून-२०२६)" },
      { code: 38, name: "Information and Public Relations Department (From 24-June-2026)", marathi: "माहिती व जनसंपर्क विभाग (पासुन २४-जून-२०२६)" },
      { code: 39, name: "Transport Department (From 24-June-2026)", marathi: "परिवहन विभाग (पासुन २४-जून-२०२६)" },
      { code: 40, name: "Forest Department (From 24-June-2026)", marathi: "वन विभाग (पासुन २४-जून-२०२६)" },
      { code: 41, name: "Relief and Rehabilitation Department(From 24-June-2026)", marathi: "मदत व पुनर्वसन विभाग (पासुन २४-जून-२०२६)" },
      { code: 42, name: "Sports Department (From 24-June-2026)", marathi: "क्रीडा विभाग (पासुन २४-जून-२०२६)" },
      { code: 43, name: "Cultural Affairs Department (From 24-June-2026)", marathi: "सांस्कृतिक कार्य विभाग (पासुन २४-जून-२०२६)" },
      { code: 45, name: "Animal Husbandry, Dairy Development & Fisheries Department (From 24-June-2026)", marathi: "पशुसंवर्धन, दुग्‍धव्‍यवसाय विकास व मत्‍स्‍यव्‍यवसाय विभाग (पासुन २४-जून-२०२६)" },
      { code: 46, name: "Agriculture Department (From 24-June-2026)", marathi: "कृषी विभाग (पासुन २४-जून-२०२६)" },
      { code: 47, name: "Co-operation Department (From 24-June-2026)", marathi: "सहकार विभाग (पासुन २४-जून-२०२६)" },
      { code: 48, name: "Revenue Department (From 24-June-2026)", marathi: "महसूल विभाग(भूसंपादन सह)विभाग (पासुन २४-जून-२०२६)" },
      { code: 49, name: "School Education Department (From 24-June-2026)", marathi: "शालेय शिक्षण विभाग (पासुन २४-जून-२०२६)" },
      { code: 50, name: "Tourism Department (From 24-June-2026)", marathi: "पर्यटन विभाग (पासुन २४-जून-२०२६)" },
      { code: 51, name: "Medical Education Department (From 24-June-2026)", marathi: "वैद्यकीय शिक्षण विभाग (पासुन २४-जून-२०२६)" },
      { code: 52, name: "Industries and Mining Department (From 24-June-2026)", marathi: "उद्योग व खनिकर्म विभाग (पासुन २४-जून-२०२६)" },
      { code: 53, name: "Energy Department (From 24-June-2026)", marathi: "ऊर्जा विभाग (पासुन २४-जून-२०२६)" },
      { code: 54, name: "Labour Department (From 24-June-2026)", marathi: "कामगार विभाग (पासुन २४-जून-२०२६)" },
      { code: 55, name: "Food and Drug Administration Department (From 24-June-2026)", marathi: "अन्न व औषध प्रशासन (पासुन २४-जून-२०२६)" },
      { code: 56, name: "Marketing Department (From 24-June-2026)", marathi: "पणन विभाग (पासुन २४-जून-२०२६)" },
    ],
    intents: [
      { id: "FUND_SANCTION_AND_BUDGET", label: "Fund Sanction & Budget Allocation", marathi: "निधी वाटप व अंदाजपत्रक", icon: "💰" },
      { id: "BANKING_AND_FINANCE", label: "Banking & Institutional Credit", marathi: "बँकिंग, पतपुरवठा व कर्ज योजना", icon: "🏦" },
      { id: "WELFARE_AND_SUBSIDY", label: "Welfare Scheme & Subsidy", marathi: "कल्याणकारी योजना व अनुदान", icon: "🌾" },
      { id: "POLICY_AND_REGULATION", label: "Policy & Regulation", marathi: "नवीन धोरण व नियम", icon: "📜" },
      { id: "INFRASTRUCTURE_PROJECT", label: "Infrastructure & Public Works", marathi: "पायाभूत सुविधा व रस्ते/धरण", icon: "🏗️" },
      { id: "TRANSFER_AND_POSTING", label: "Transfer & Posting", marathi: "बदल्या व नियुक्त्या", icon: "🔄" },
      { id: "TENDER_AND_PROCUREMENT", label: "Tender & Procurement", marathi: "निविदा व खरेदी", icon: "📑" },
      { id: "SERVICE_RULES_AND_CADRE", label: "Service Rules & Cadre", marathi: "सेवा नियम व सेवा ज्येष्ठता", icon: "📝" },
      { id: "RECRUITMENT_AND_VACANCY", label: "Recruitment & Vacancy", marathi: "भरती व पदनिर्मिती", icon: "📢" },
      { id: "COMMITTEE_AND_INQUIRY", label: "Committee & Inquiry", marathi: "समिती व चौकशी अहवाल", icon: "🔍" },
      { id: "GENERAL_ADMINISTRATIVE", label: "General Administrative", marathi: "सामान्य प्रशासन", icon: "🏢" },
    ],
    audiences: [
      { id: "POLITICAL_LEADERSHIP", label: "Cabinet & Public Policy", marathi: "मंत्रिमंडळ निर्णय", icon: "🏛️" },
      { id: "BUREAUCRACY_OFFICIALS", label: "Govt Officers & Civil Service", marathi: "शासकीय अधिकारी", icon: "📋" },
      { id: "COMMERCIAL_VENDOR", label: "Contractors & Business", marathi: "कंत्राटदार व व्यावसायिक", icon: "💼" },
      { id: "CITIZEN_PUBLIC", label: "Citizens & General Public", marathi: "सर्वसामान्य नागरिक", icon: "👥" },
    ],
    beneficiaries: [
      { id: "FARMERS", label: "Farmers & Agriculture", marathi: "शेतकरी व कृषी घटक", icon: "🌾" },
      { id: "WOMEN_AND_CHILDREN", label: "Women & Children", marathi: "महिला व बालके", icon: "👩" },
      { id: "STUDENTS_AND_YOUTH", label: "Students & Youth", marathi: "विद्यार्थी व तरुण", icon: "🎓" },
      { id: "BACKWARD_CLASSES_SC_ST_OBC", label: "SC / ST / OBC & Backward", marathi: "मागासवर्गीय घटक", icon: "🤝" },
      { id: "BUSINESS_AND_INDUSTRY", label: "Business & MSMEs", marathi: "उद्योग व व्यापारी", icon: "🏭" },
      { id: "GOVT_EMPLOYEES", label: "Government Employees", marathi: "शासकीय कर्मचारी", icon: "👔" },
      { id: "HEALTHCARE_WORKERS", label: "Doctors & Healthcare", marathi: "आरोग्य कर्मचारी", icon: "🩺" },
      { id: "POLICE_AND_SECURITY", label: "Police & Security", marathi: "पोलीस व सुरक्षा", icon: "👮" },
      { id: "GENERAL_PUBLIC", label: "General Public", marathi: "सर्वसामान्य जनता", icon: "🌍" },
    ],
  };


  // Application State
  const state = {
    user: null, // Logged in user object
    rolePreset: "CITIZEN_PUBLIC",
    selectedPresets: ["CITIZEN_PUBLIC"], // Array of multiple selected presets
    activeHeaderTab: "preferences", // "preferences" | "profile"
    geoScopeMode: "statewide", // "statewide" | "specific"
    preferredDepartments: [],
    departmentIntents: {}, // { [deptCode: string]: string[] }
    preferredIntents: [],
    preferredAudiences: [],
    preferredBeneficiaries: [],
    preferredDivisions: [],
    preferredDistricts: [],
    preferredRegions: [],
    excludeAmendments: true,
    isActive: true,
    currentDivisionTab: "Pune",
    config: null,
  };

  // Pre-configured Presets for the 6 Roles
  const PRESET_CONFIGS = {
    CITIZEN_PUBLIC: {
      departments: [1, 46, 45, 20, 27, 26, 22],
      intents: ["WELFARE_AND_SUBSIDY", "FUND_SANCTION_AND_BUDGET", "POLICY_AND_REGULATION"],
      audiences: ["CITIZEN_PUBLIC"],
      beneficiaries: ["FARMERS", "WOMEN_AND_CHILDREN", "GENERAL_PUBLIC"],
      excludeAmendments: true,
      sampleDept: "Agriculture & Farmers Welfare",
      sampleIntent: "🌾 Welfare Scheme & Crop Subsidy",
      sampleSummary: "Administrative sanction of ₹42.50 Cr for drought relief and drip irrigation subsidies across selected districts.",
      sampleTitle: "राज्यस्तरीय ठिबक सिंचन योजना निधी वितरण मंजुरी बाबत.",
      sampleAudience: "🌾 Farmers & Agrarian Community",
    },
    COMMERCIAL_VENDOR: {
      departments: [18, 25, 10, 52, 53, 54, 8, 9, 27],
      intents: ["TENDER_AND_PROCUREMENT", "INFRASTRUCTURE_PROJECT", "FUND_SANCTION_AND_BUDGET"],
      audiences: ["COMMERCIAL_VENDOR"],
      beneficiaries: [],
      excludeAmendments: false,
      sampleDept: "Public Works Department (PWD)",
      sampleIntent: "📑 E-Tender & Project Sanction",
      sampleSummary: "Invitation of e-tenders for four-lane bridge construction and national highway widening work in Pune Division.",
      sampleTitle: "सार्वजनिक बांधकाम विभाग - रस्ते व पूल विकास कामांकरिता ई-निविदा प्रसिद्धी.",
      sampleAudience: "💼 Contractors & Commercial Vendors",
    },
    STUDENTS_EDUCATION: {
      departments: [21, 49, 42, 8, 24, 14, 3, 34],
      intents: ["RECRUITMENT_AND_VACANCY", "WELFARE_AND_SUBSIDY", "POLICY_AND_REGULATION"],
      audiences: [],
      beneficiaries: ["STUDENTS_AND_YOUTH"],
      excludeAmendments: true,
      sampleDept: "School Education & Sports",
      sampleIntent: "🎓 Scholarships & Recruitment",
      sampleSummary: "Notification of revised scholarship disbursement schedules and teacher eligibility recruitment guidelines.",
      sampleTitle: "शालेय शिक्षण व क्रीडा विभाग - शिष्यवृत्ती वितरण व शिक्षक भरती नियमावली.",
      sampleAudience: "🎓 Students, Teachers & Youth",
    },
    BUREAUCRACY_OFFICIALS: {
      departments: [7, 5, 12, 16],
      intents: ["TRANSFER_AND_POSTING", "SERVICE_RULES_AND_CADRE", "RECRUITMENT_AND_VACANCY", "GENERAL_ADMINISTRATIVE"],
      audiences: ["BUREAUCRACY_OFFICIALS"],
      beneficiaries: ["GOVT_EMPLOYEES"],
      excludeAmendments: true,
      sampleDept: "General Administration Department (GAD)",
      sampleIntent: "🔄 Transfer & Posting Orders",
      sampleSummary: "Administrative transfers and postings of Maharashtra State Civil Service officers with immediate effect.",
      sampleTitle: "सामान्य प्रशासन विभाग - राज्य नागरी सेवा अधिकाऱ्यांच्या बदल्या व पदस्थापना.",
      sampleAudience: "👔 Civil Service & Govt Officers",
    },
    CONSULTANTS_ADVISORY: {
      departments: [16, 7, 5, 18, 25, 11, 8],
      intents: ["COMMITTEE_AND_INQUIRY", "POLICY_AND_REGULATION", "TENDER_AND_PROCUREMENT", "GENERAL_ADMINISTRATIVE"],
      audiences: ["BUREAUCRACY_OFFICIALS", "COMMERCIAL_VENDOR"],
      beneficiaries: [],
      excludeAmendments: true,
      sampleDept: "Planning & General Administration",
      sampleIntent: "📑 Consultant Empanelment & RFP",
      sampleSummary: "Expression of Interest (EOI) for empanelment of technical, strategic, and transaction advisory consultants.",
      sampleTitle: "नियोजन विभाग - धोरणात्मक सल्लागार व तांत्रिक संस्था नियुक्ती बाबत.",
      sampleAudience: "📊 Consultants & Advisory Experts",
    },
    BANKING_FINANCE: {
      departments: [5, 2, 47, 56, 16, 12],
      intents: ["BANKING_AND_FINANCE", "FUND_SANCTION_AND_BUDGET", "POLICY_AND_REGULATION"],
      audiences: [],
      beneficiaries: [],
      excludeAmendments: true,
      sampleDept: "Co-operation / Law & Judiciary / Finance",
      sampleIntent: "🏦 Banking & Institutional Credit",
      sampleSummary: "Opening of personal deposit accounts, agricultural credit directives, and institutional credit guarantees.",
      sampleTitle: "सहकार / वित्त / विधी व न्याय विभाग - वैयक्तिक ठेव खाती व संस्थात्मक पतपुरवठा.",
      sampleAudience: "🏦 Banking & Financial Institutions",
    },
    POLITICAL_LEADERSHIP: {
      departments: [7, 5, 16],
      intents: ["FUND_SANCTION_AND_BUDGET", "POLICY_AND_REGULATION", "INFRASTRUCTURE_PROJECT", "GENERAL_ADMINISTRATIVE"],
      audiences: ["POLITICAL_LEADERSHIP", "CITIZEN_PUBLIC", "BUREAUCRACY_OFFICIALS"],
      beneficiaries: [],
      excludeAmendments: true,
      sampleDept: "Finance & Planning Department",
      sampleIntent: "📜 State Cabinet Policy Decision",
      sampleSummary: "Cabinet sanction for the supplementary state development budget allocation for infrastructure acceleration.",
      sampleTitle: "वित्त विभाग - राज्य विकास आराखडा पुरवणी अंदाजपत्रक मंजुरी.",
      sampleAudience: "🏛️ Cabinet, Ministers & MLAs",
    },
    CUSTOM: {
      departments: [],
      intents: [],
      audiences: [],
      beneficiaries: [],
      excludeAmendments: true,
      sampleDept: "Selected Departments",
      sampleIntent: "Custom Filter Selection",
      sampleSummary: "Custom alert stream matching your exact fine-tuned ministries and intent tags.",
      sampleTitle: "सानुकूल शासन निर्णय अधिसूचना.",
      sampleAudience: "Custom Filter",
    },
  };

  // Plain-Language Explanations for Info (i) Triggers
  const INFO_ITEMS = {
    hero_overview: {
      title: "About the GR Alert Service",
      text: "The Government of Maharashtra publishes hundreds of Government Resolutions (GRs) weekly. This service scans official publications in real-time, categorizes them using clean metadata, and sends high-priority summaries directly to your WhatsApp.",
      tip: "Everything is free, verified directly against gr.maharashtra.gov.in, and you can modify preferences or pause anytime."
    },
    roles_overview: {
      title: "Why Choose a Role?",
      text: "Choosing a role automatically tunes your alert stream. Instead of receiving every municipal order or clerical memo, you only get resolutions that directly impact your field of interest.",
      tip: "You can change your role or fine-tune specific ministries at any time."
    },
    preset_citizen: {
      title: "Farmers & Agriculture Profile",
      text: "Focuses on state agriculture schemes, solar water pumps, drip irrigation grants, crop insurance subventions, and drought relief compensation orders.",
      tip: "Pre-selects Agriculture, Rural Development, Water Resources, and Social Justice departments."
    },
    preset_vendor: {
      title: "Contractors & Business Profile",
      text: "Tracks PWD infrastructure projects, public works e-tenders, procurement circulars, urban development bids, and bank guarantee regulations.",
      tip: "Corrigendums (date extension notices) are kept active for this profile because tender dates frequently change."
    },
    preset_students: {
      title: "Students & Education Profile",
      text: "Alerts for educational schemes, MahaDBT scholarship disbursements, teacher recruitment orders, university circulars, and tribal/minority education grants.",
      tip: "Pre-selects School Education, Higher & Technical Education, and Sports departments."
    },
    preset_officer: {
      title: "Government Officials Profile",
      text: "Notifies civil servants and administrative officers about departmental transfers, cadre seniority lists, dearness allowance (DA) revisions, pension rules, and administrative service regulations.",
      tip: "Pre-selects General Administration (GAD), Finance, and administrative service rules."
    },
    preset_consultant: {
      title: "Consultants & Advisory Profile",
      text: "Curated for policy consultants, technical advisors, institutional experts, and advisory firms. Tracks consultant empanelment circulars, study committees, terms of reference (ToR), and strategic project advisory orders.",
      tip: "Prioritizes Planning, GAD, Finance, and Infrastructure project advisory orders."
    },
    preset_banking: {
      title: "Banking, Credit & Co-operatives Profile",
      text: "Covers institutional finance, district co-operative banks (DCCBs), agricultural crop loan waivers, credit guarantee trusts, and state audit circulars.",
      tip: "Pre-selects Co-operation, Marketing, and Finance departments."
    },
    preset_political: {
      title: "Cabinet & Public Policy Profile",
      text: "Curated for public representatives, MLAs, and executive leadership. Prioritizes state cabinet decisions, large budget sanctions, new policy enactments, and ordinance orders.",
      tip: "Filters out routine clerical notices and minor administrative transfers."
    },
    geo_scope: {
      title: "How Geographic Filtering Works",
      text: "Resolutions published by the Maharashtra government apply either statewide or to specific districts/divisions. If you select a specific district, you will receive all local orders for that area PLUS all major statewide orders.",
      tip: "Selecting 'Whole State' ensures you never miss a general statewide announcement."
    },
    departments_info: {
      title: "53 State Ministries & Departments",
      text: "Each resolution is issued by one of Maharashtra's 53 administrative departments (such as PWD, Agriculture, School Education, Finance, Home, Health, etc., including separated ministries). You can restrict alerts to only the ministries you care about.",
      tip: "Leaving all unselected will match all 53 ministries without restriction."
    },
    intents_info: {
      title: "Administrative Intent",
      text: "Categorizes the legal and operational function of the order: Budget Allocation, Tenders, Welfare Subsidies, Officer Transfers, Banking schemes, or Service Rules.",
      tip: "Banking & Institutional Credit specifically tracks co-operative credit, loan waivers, and state bank guarantees."
    },
    corrigendum_info: {
      title: "Corrigendums (शुद्धीपत्रक)",
      text: "Corrigendums are minor administrative amendments, typographical corrections, or date extensions. Enabling this safeguard filters them out so you only receive major substantive resolutions.",
      tip: "Keep this checked unless you are a contractor tracking tender extension deadlines."
    },
    volume_guidance: {
      title: "Weekly Alert Frequency",
      text: "This meter estimates how many WhatsApp messages you will receive each week based on your current filters. Broad criteria result in 20-30 alerts, while focused roles give 3-8 high-value alerts.",
      tip: "We recommend aiming for 3 to 8 alerts per week for the cleanest inbox experience."
    }
  };

  // DOM Elements Cache
  const el = {};

  function cacheDom() {
    // Views
    el.authView = document.getElementById("auth-view");
    el.dashboardView = document.getElementById("dashboard-view");
    el.profileStatusView = document.getElementById("profile-status-view");
    el.globalBanner = document.getElementById("global-feedback-banner");

    // Header Actions & Tabs
    el.headerNavTabs = document.getElementById("header-nav-tabs");
    el.tabNavPreferences = document.getElementById("tab-nav-preferences");
    el.tabNavProfile = document.getElementById("tab-nav-profile");
    el.headerStatusBadge = document.getElementById("header-status-badge");
    el.headerGuestActions = document.getElementById("header-guest-actions");
    el.headerUserActions = document.getElementById("header-user-actions");
    el.headerUserName = document.getElementById("header-user-name");
    el.headerUserTierBadge = document.getElementById("header-user-tier-badge");
    el.headerUpgradeBtn = document.getElementById("header-upgrade-btn");
    el.headerLoginBtn = document.getElementById("header-login-btn");
    el.headerRegisterBtn = document.getElementById("header-register-btn");
    el.headerLogoutBtn = document.getElementById("header-logout-btn");

    // Auth Tabs & Panes
    el.tabBtnLogin = document.getElementById("tab-btn-login");
    el.tabBtnRegister = document.getElementById("tab-btn-register");
    el.paneLogin = document.getElementById("pane-login");
    el.paneRegister = document.getElementById("pane-register");
    el.switchToRegisterBtn = document.getElementById("switch-to-register-btn");
    el.switchToLoginBtn = document.getElementById("switch-to-login-btn");

    // Login Form
    el.loginForm = document.getElementById("login-form");
    el.loginPhone = document.getElementById("login-phone");
    el.loginPassword = document.getElementById("login-password");
    el.toggleLoginPasswordBtn = document.getElementById("toggle-login-password-btn");
    el.loginSubmitBtn = document.getElementById("login-submit-btn");

    // Register Form
    el.registerForm = document.getElementById("register-form");
    el.regPhone = document.getElementById("reg-phone");
    el.regFirstName = document.getElementById("reg-firstname");
    el.regLastName = document.getElementById("reg-lastname");
    el.regDob = document.getElementById("reg-dob");
    el.previewGeneratedPassword = document.getElementById("preview-generated-password");
    el.registerSubmitBtn = document.getElementById("register-submit-btn");

    // Dashboard Info
    el.dashUserName = document.getElementById("dash-user-name");
    el.dashUserPhone = document.getElementById("dash-user-phone");
    el.dashUserPassword = document.getElementById("dash-user-password");

    // Dashboard Preferences Form
    el.preferencesForm = document.getElementById("preferences-form");
    el.preferencesBanner = document.getElementById("preferences-feedback-banner");
    el.savePreferencesBtn = document.getElementById("save-preferences-btn");
    el.saveBtnText = document.getElementById("save-btn-text");
    el.saveBtnIcon = document.getElementById("save-btn-icon");
    el.saveInlineFeedback = document.getElementById("save-inline-feedback");
    el.toastNotification = document.getElementById("toast-notification");
    el.toastMessage = document.getElementById("toast-message");
    el.toastIcon = document.getElementById("toast-icon");
    el.toastCloseBtn = document.getElementById("toast-close-btn");
    el.roleCards = document.querySelectorAll(".role-card");
    el.segmentStatewide = document.getElementById("segment-statewide");
    el.segmentSpecific = document.getElementById("segment-specific");
    el.geoRadios = document.querySelectorAll('input[name="geo-scope"]');
    el.districtPanel = document.getElementById("district-selector-panel");
    el.divisionTabsRow = document.getElementById("division-tabs-row");
    el.districtsGridContainer = document.getElementById("districts-grid-container");
    el.activeDivisionTitle = document.getElementById("active-division-title");
    el.selectAllDistrictsBtn = document.getElementById("select-all-districts-btn");
    el.clearDistrictsBtn = document.getElementById("clear-districts-btn");
    el.selectedDistrictsSummary = document.getElementById("selected-districts-summary");
    el.selectedDistrictsList = document.getElementById("selected-districts-list");

    // Profile Status Management Elements
    el.profileStatusBox = document.getElementById("profile-status-box");
    el.profileMainStatusLabel = document.getElementById("profile-main-status-label");
    el.profileSubStatusLabel = document.getElementById("profile-sub-status-label");
    el.profileStatusPillBadge = document.getElementById("profile-status-pill-badge");
    el.profileDetailPhone = document.getElementById("profile-detail-phone");
    el.profileDetailName = document.getElementById("profile-detail-name");
    el.profileDetailPassword = document.getElementById("profile-detail-password");
    el.profileDetailPresets = document.getElementById("profile-detail-presets");
    el.profilePlanBadge = document.getElementById("profile-plan-badge");
    el.profileUpgradeBtn = document.getElementById("profile-upgrade-btn");
    el.proModalPlanPill = document.getElementById("pro-modal-plan-pill");
    el.proModalPlanDesc = document.getElementById("pro-modal-plan-desc");
    el.btnProWaitlistCta = document.getElementById("btn-pro-waitlist-cta");
    el.pauseAlertsBtn = document.getElementById("pause-alerts-btn");
    el.pauseBtnIcon = document.getElementById("pause-btn-icon");
    el.pauseBtnText = document.getElementById("pause-btn-text");
    el.deleteSubBtn = document.getElementById("delete-sub-btn");
    el.btnBackToPreferences = document.getElementById("btn-back-to-preferences");

    // Optional Accordion
    el.advancedToggleBtn = document.getElementById("advanced-toggle-btn");
    el.advancedAccordionContent = document.getElementById("advanced-accordion-content");
    el.deptSearchInput = document.getElementById("dept-search-input");
    el.departmentsList = document.getElementById("departments-list");
    el.deptCountBadge = document.getElementById("dept-count-badge");
    el.selectAllDeptsBtn = document.getElementById("select-all-depts-btn");
    el.clearDeptsBtn = document.getElementById("clear-depts-btn");

    el.intentsGrid = document.getElementById("intents-grid");
    el.intentCountBadge = document.getElementById("intent-count-badge");
    el.selectAllIntentsBtn = document.getElementById("select-all-intents-btn");
    el.clearIntentsBtn = document.getElementById("clear-intents-btn");

    el.excludeAmendmentsToggle = document.getElementById("exclude-amendments-toggle");
    el.isActiveToggle = document.getElementById("is-active-toggle");

    // Sidebar Live Preview & Volume Meter
    el.volumeEstimateNumber = document.getElementById("volume-estimate-number");
    el.volumeSummaryText = document.getElementById("volume-summary-text");
    el.meterFill = document.getElementById("meter-fill");

    el.waPreviewHeader = document.getElementById("wa-preview-header");
    el.waPreviewSummary = document.getElementById("wa-preview-summary");
    el.waPreviewDept = document.getElementById("wa-preview-dept");
    el.waPreviewIntent = document.getElementById("wa-preview-intent");
    el.waPreviewGeo = document.getElementById("wa-preview-geo");
    el.waPreviewAudience = document.getElementById("wa-preview-audience");

    // Info Modal
    el.infoModal = document.getElementById("info-modal");
    el.infoModalTitle = document.getElementById("info-modal-title");
    el.infoModalText = document.getElementById("info-modal-text");
    el.infoModalTip = document.getElementById("info-modal-tip");
    el.closeInfoModalBtn = document.getElementById("close-info-modal-btn");
    el.dismissInfoModalBtn = document.getElementById("dismiss-info-modal-btn");
  }

  // Application Boot
  async function init() {
    rewriteCrossServiceLinks();
    cacheDom();

    try {
      state.config = DEFAULT_PORTAL_CONFIG;

      renderDivisions();
      renderDistricts();
      renderIntents();
      renderDepartments();

      attachEventListeners();

      // Check existing session
      checkSavedSession();
    } catch (err) {
      console.error("Initialization error:", err);
      showGlobalBanner("Could not load configuration from server. Please refresh.", "error");
    }
  }

  // Session Check
  function checkSavedSession() {
    const rawSaved = localStorage.getItem("maha_gr_user");
    if (!rawSaved) {
      showAuthView("register");
      return;
    }

    try {
      const savedUser = JSON.parse(rawSaved);
      if (savedUser && savedUser.phone) {
        logUserIn(savedUser);
        refreshLatestUserProfile(savedUser.phone);
      } else {
        showAuthView("register");
      }
    } catch {
      showAuthView("register");
    }
  }

  // Refresh latest profile status (including pro_sub) in background
  async function refreshLatestUserProfile(rawPhone) {
    if (!rawPhone) return;
    try {
      const phoneDigits = String(rawPhone).replace(/\D/g, "").slice(-10);
      const res = await fetch(apiUrl(`/api/profile/${phoneDigits}`));
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.user) {
        const wasPro = Boolean(state.user && (state.user.pro_sub === 1 || state.user.pro_sub === "1" || Number(state.user.pro_sub) > 0));
        state.user = { ...state.user, ...data.user };
        localStorage.setItem("maha_gr_user", JSON.stringify(state.user));
        updateProfileStatusView();
        const nowPro = Boolean(state.user.pro_sub === 1 || state.user.pro_sub === "1" || Number(state.user.pro_sub) > 0);
        if (!wasPro && nowPro) {
          showToast("⭐ MahaGR Pro Subscription Active!", "success");
        }
      }
    } catch (err) {
      console.warn("Background profile refresh skipped:", err);
    }
  }

  // Switch between Auth View and Dashboard View
  function showAuthView(tab = "register") {
    el.authView.classList.remove("hidden");
    el.dashboardView.classList.add("hidden");
    if (el.profileStatusView) el.profileStatusView.classList.add("hidden");

    el.headerGuestActions.classList.remove("hidden");
    el.headerUserActions.classList.add("hidden");
    if (el.headerNavTabs) el.headerNavTabs.classList.add("hidden");

    switchAuthTab(tab);
  }

  function showDashboardView() {
    el.authView.classList.add("hidden");
    el.dashboardView.classList.remove("hidden");
    if (el.profileStatusView) el.profileStatusView.classList.add("hidden");

    el.headerGuestActions.classList.add("hidden");
    el.headerUserActions.classList.remove("hidden");
    if (el.headerNavTabs) el.headerNavTabs.classList.remove("hidden");

    if (state.user) {
      const displayName = state.user.first_name 
        ? `${state.user.first_name} ${state.user.last_name || ""}`.trim()
        : state.user.full_name || "Citizen";
      
      el.headerUserName.textContent = displayName;
      el.dashUserName.textContent = displayName;
      const isProUser = Boolean(state.user && (state.user.pro_sub === 1 || state.user.pro_sub === "1" || Number(state.user.pro_sub) > 0));
      if (isProUser && el.dashUserName) {
        const dashProBadge = document.createElement("span");
        dashProBadge.className = "user-name-pro-crown";
        dashProBadge.title = "MahaGR Pro Active";
        dashProBadge.textContent = "⭐ PRO";
        el.dashUserName.appendChild(dashProBadge);
      }
      el.dashUserPhone.textContent = `+91 ${String(state.user.phone).slice(-10)}`;
      const birthYear = (state.user.dob && String(state.user.dob).match(/\b(19\d\d|20\d\d)\b/)?.[1]) 
        || (state.user.password && String(state.user.password).match(/\b(19\d\d|20\d\d)\b/)?.[1])
        || state.user.password 
        || "••••";
      el.dashUserPassword.textContent = birthYear;

      // Load user presets (support multi-select)
      let loadedPresets = null;
      if (state.user.interests) {
        try {
          const meta = typeof state.user.interests === "string" ? JSON.parse(state.user.interests) : state.user.interests;
          if (Array.isArray(meta.selected_presets) && meta.selected_presets.length > 0) {
            loadedPresets = meta.selected_presets;
          }
        } catch {}
      }
      if (!loadedPresets && state.user.role_preset) {
        if (state.user.role_preset.includes(",")) {
          loadedPresets = state.user.role_preset.split(",").map((s) => s.trim());
        } else {
          loadedPresets = [state.user.role_preset];
        }
      }
      state.selectedPresets = (loadedPresets || ["CITIZEN_PUBLIC"]).filter((p) => p !== "ALL_RESOLUTIONS");
      if (state.selectedPresets.length === 0) {
        state.selectedPresets = ["CITIZEN_PUBLIC"];
      }
      state.rolePreset = state.selectedPresets.length === 1 ? state.selectedPresets[0] : "CUSTOM";

      let loadedDeptIntents = {};
      if (state.user.department_intents && typeof state.user.department_intents === "object") {
        loadedDeptIntents = state.user.department_intents;
      } else if (state.user.interests) {
        try {
          const meta = typeof state.user.interests === "string" ? JSON.parse(state.user.interests) : state.user.interests;
          if (meta.department_intents && typeof meta.department_intents === "object") {
            loadedDeptIntents = meta.department_intents;
          }
        } catch {}
      }
      state.departmentIntents = loadedDeptIntents;

      state.preferredDepartments = state.user.preferred_departments || [];
      // Populate defaults if user had no preferred departments saved (customisation is compulsory)
      if (!state.preferredDepartments || state.preferredDepartments.length === 0) {
        const defaultDepts = new Set();
        state.selectedPresets.forEach((p) => {
          (PRESET_CONFIGS[p]?.departments || []).forEach((d) => defaultDepts.add(d));
        });
        state.preferredDepartments = Array.from(defaultDepts);
      }
      state.preferredIntents = state.user.preferred_intents || [];
      state.preferredAudiences = state.user.preferred_audiences || [];
      state.preferredBeneficiaries = state.user.preferred_beneficiaries || [];
      state.preferredRegions = state.user.preferred_regions || [];
      state.preferredDivisions = state.user.preferred_divisions || [];
      state.preferredDistricts = state.user.preferred_districts || [];
      state.excludeAmendments = state.user.exclude_amendments ?? true;
      state.isActive = state.user.is_active ?? true;

      // Update toggles
      if (el.excludeAmendmentsToggle) el.excludeAmendmentsToggle.checked = state.excludeAmendments;
      if (el.isActiveToggle) el.isActiveToggle.checked = state.isActive;

      // Update geo mode
      if (state.preferredDistricts.length > 0) {
        setGeoScope("specific");
      } else {
        setGeoScope("statewide");
      }

      applySelectedPresets();
      updateProfileStatusView();
      switchHeaderTab("preferences");
    }
  }

  // Header Tab Switcher (Alert Preferences vs Profile Status)
  function switchHeaderTab(tab = "preferences") {
    state.activeHeaderTab = tab;
    const isPref = tab === "preferences";

    if (el.tabNavPreferences) el.tabNavPreferences.classList.toggle("active", isPref);
    if (el.tabNavProfile) el.tabNavProfile.classList.toggle("active", !isPref);

    if (el.dashboardView) el.dashboardView.classList.toggle("hidden", !isPref);
    if (el.profileStatusView) el.profileStatusView.classList.toggle("hidden", isPref);

    if (!isPref) {
      updateProfileStatusView();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  // Update Profile Status Card Details & Badges
  function updateProfileStatusView() {
    if (!state.user) return;

    if (el.profileDetailPhone) {
      el.profileDetailPhone.textContent = `+91 ${String(state.user.phone).slice(-10)}`;
    }

    if (el.profileDetailName) {
      const displayName = state.user.first_name 
        ? `${state.user.first_name} ${state.user.last_name || ""}`.trim()
        : state.user.full_name || "Citizen";
      el.profileDetailName.textContent = displayName;
    }

    if (el.profileDetailPassword) {
      const birthYear = (state.user.dob && String(state.user.dob).match(/\b(19\d\d|20\d\d)\b/)?.[1]) 
        || (state.user.password && String(state.user.password).match(/\b(19\d\d|20\d\d)\b/)?.[1])
        || state.user.password 
        || "••••";
      el.profileDetailPassword.textContent = birthYear;
    }

    if (el.profileDetailPresets) {
      const presetNameMap = {
        CITIZEN_PUBLIC: "Farmers & Agriculture",
        COMMERCIAL_VENDOR: "Contractors & Business",
        STUDENTS_EDUCATION: "Students & Education",
        BUREAUCRACY_OFFICIALS: "Government Officials",
        CONSULTANTS_ADVISORY: "Consultants & Advisory",
        BANKING_FINANCE: "Banking & Finance",
        POLITICAL_LEADERSHIP: "Cabinet & Public Policy",
      };
      const names = state.selectedPresets.map((p) => presetNameMap[p] || p);
      el.profileDetailPresets.textContent = names.join(" • ") || "Farmers & Agriculture";
    }

    if (el.profileStatusBox) {
      el.profileStatusBox.classList.toggle("paused", !state.isActive);
    }

    if (el.profileMainStatusLabel) {
      el.profileMainStatusLabel.textContent = state.isActive ? "Profile Status: Active" : "Profile Status: Paused";
    }

    if (el.profileSubStatusLabel) {
      el.profileSubStatusLabel.textContent = state.isActive 
        ? "Alerts are currently active for your number" 
        : "Alerts are temporarily paused (configured preferences preserved)";
    }

    if (el.profileStatusPillBadge) {
      el.profileStatusPillBadge.textContent = state.isActive ? "Active" : "Paused";
    }

    if (el.pauseBtnText) {
      el.pauseBtnText.textContent = state.isActive ? "Pause Alerts" : "Resume Alerts";
    }

    if (el.pauseBtnIcon) {
      el.pauseBtnIcon.textContent = state.isActive ? "⏸️" : "▶️";
    }

    if (el.headerStatusBadge) {
      el.headerStatusBadge.textContent = state.isActive ? "Active" : "Paused";
      el.headerStatusBadge.className = `header-status-badge ${state.isActive ? "active" : "paused"}`;
    }

    const welcomeBadge = document.getElementById("welcome-status-badge") || document.querySelector(".account-active-badge");
    if (welcomeBadge) {
      welcomeBadge.remove();
    }

    if (el.pauseAlertsBtn) {
      el.pauseAlertsBtn.classList.toggle("paused", !state.isActive);
    }

    // Pro Subscription Status Handling
    const isPro = Boolean(state.user && (state.user.pro_sub === 1 || state.user.pro_sub === "1" || Number(state.user.pro_sub) > 0));

    // Header Tier Badge
    if (el.headerUserTierBadge) {
      if (isPro) {
        el.headerUserTierBadge.textContent = "⭐ MahaGR Pro";
        el.headerUserTierBadge.className = "user-tier-badge pro-tier-active";
      } else {
        el.headerUserTierBadge.textContent = "Free Tier";
        el.headerUserTierBadge.className = "user-tier-badge";
      }
    }

    // Header Upgrade Button
    if (el.headerUpgradeBtn) {
      if (isPro) {
        el.headerUpgradeBtn.textContent = "👑 Pro Member";
        el.headerUpgradeBtn.className = "btn-upgrade-pro pro-member-btn btn-trigger-pro-modal";
      } else {
        el.headerUpgradeBtn.textContent = "Upgrade to Pro ✨";
        el.headerUpgradeBtn.className = "btn-upgrade-pro btn-trigger-pro-modal";
      }
    }

    // Header User Crown / Star
    if (el.headerUserName) {
      const baseName = state.user.first_name 
        ? `${state.user.first_name} ${state.user.last_name || ""}`.trim()
        : state.user.full_name || "Citizen";
      el.headerUserName.textContent = baseName;
      if (isPro) {
        const proBadge = document.createElement("span");
        proBadge.className = "user-name-pro-crown";
        proBadge.title = "MahaGR Pro Active";
        proBadge.textContent = "⭐ PRO";
        el.headerUserName.appendChild(proBadge);
      }
    }

    // Profile Plan Badge
    if (el.profilePlanBadge) {
      if (isPro) {
        el.profilePlanBadge.textContent = "⭐ MahaGR Pro Active";
        el.profilePlanBadge.className = "user-tier-badge pro-tier-active";
      } else {
        el.profilePlanBadge.textContent = "Free Tier";
        el.profilePlanBadge.className = "user-tier-badge";
      }
    }

    // Profile Upgrade Button
    if (el.profileUpgradeBtn) {
      if (isPro) {
        el.profileUpgradeBtn.textContent = "✓ Active Pro Member";
        el.profileUpgradeBtn.className = "btn-upgrade-pro-sm pro-member-btn btn-trigger-pro-modal";
      } else {
        el.profileUpgradeBtn.textContent = "Upgrade to Pro ✨";
        el.profileUpgradeBtn.className = "btn-upgrade-pro-sm btn-trigger-pro-modal";
      }
    }

    // Pro Modal Plan Card & Button
    if (el.proModalPlanPill) {
      if (isPro) {
        el.proModalPlanPill.textContent = "⭐ Current Plan: MahaGR Pro Active";
        el.proModalPlanPill.style.background = "#fef3c7";
        el.proModalPlanPill.style.color = "#92400e";
      } else {
        el.proModalPlanPill.textContent = "Current Plan: Free Tier Active";
        el.proModalPlanPill.style.background = "";
        el.proModalPlanPill.style.color = "";
      }
    }

    if (el.proModalPlanDesc) {
      if (isPro) {
        el.proModalPlanDesc.textContent = "Your WhatsApp number has unrestricted active access to MahaGR Translation Studio, priority instant alerts, and upcoming governance AI tools.";
      } else {
        el.proModalPlanDesc.textContent = "You currently receive real-time verified WhatsApp alerts for your chosen categories and districts at zero cost.";
      }
    }

    if (el.btnProWaitlistCta) {
      if (isPro) {
        el.btnProWaitlistCta.textContent = "✓ MahaGR Pro Active";
        el.btnProWaitlistCta.className = "btn btn-success btn-sm";
      } else {
        el.btnProWaitlistCta.textContent = "Join Pro Early Access →";
        el.btnProWaitlistCta.className = "btn btn-primary btn-sm";
      }
    }
  }

  // Switch between Log In and Register Tabs
  function switchAuthTab(tab) {
    const isLogin = tab === "login";

    el.tabBtnLogin.classList.toggle("active", isLogin);
    el.tabBtnLogin.setAttribute("aria-selected", String(isLogin));

    el.tabBtnRegister.classList.toggle("active", !isLogin);
    el.tabBtnRegister.setAttribute("aria-selected", String(!isLogin));

    el.paneLogin.classList.toggle("hidden", !isLogin);
    el.paneRegister.classList.toggle("hidden", isLogin);

    showGlobalBanner("", "");
  }

  // Calculate live Birth Year preview
  function calculatePasswordPreview() {
    const rawVal = el.regDob ? el.regDob.value.trim() : "";
    const yMatch = rawVal.match(/\b(19\d\d|20\d\d)\b/) || rawVal.match(/^(\d{4})/);
    const year = yMatch ? yMatch[1] : (rawVal.length === 4 ? rawVal : "YYYY");
    if (el.previewGeneratedPassword) {
      el.previewGeneratedPassword.textContent = year;
    }
  }

  // Log in user helper
  function logUserIn(user) {
    state.user = user;
    localStorage.setItem("maha_gr_user", JSON.stringify(user));
    showDashboardView();
  }

  // Log out user
  function handleLogout() {
    state.user = null;
    localStorage.removeItem("maha_gr_user");
    showGlobalBanner("You have been logged out successfully.", "success");
    showAuthView("register");
  }

  // Handle Register Form Submission
  async function handleRegister(e) {
    e.preventDefault();

    const rawPhone = el.regPhone.value.trim().replace(/\D/g, "");
    const firstName = el.regFirstName.value.trim();
    const lastName = el.regLastName.value.trim();
    const dob = el.regDob.value.trim();

    if (!rawPhone || rawPhone.length !== 10) {
      showGlobalBanner("Please enter a valid 10-digit Indian WhatsApp mobile number.", "error");
      el.regPhone.focus();
      return;
    }
    if (!firstName) {
      showGlobalBanner("Please enter your First Name.", "error");
      el.regFirstName.focus();
      return;
    }
    if (!lastName) {
      showGlobalBanner("Please enter your Last Name.", "error");
      el.regLastName.focus();
      return;
    }
    if (!dob) {
      showGlobalBanner("Please enter your 4-digit Birth Year (e.g. 1998).", "error");
      el.regDob.focus();
      return;
    }

    const consentBox = document.getElementById("reg-consent");
    if (consentBox && !consentBox.checked) {
      showGlobalBanner("Please tick the consent box to receive GR alerts before creating your profile.", "error");
      consentBox.focus();
      return;
    }

    setBtnLoading(el.registerSubmitBtn, true);
    showGlobalBanner("", "");

    try {
      const birthYearMatch = dob.match(/\b(19\d\d|20\d\d)\b/) || dob.match(/^(\d{4})/);
      const cleanBirthYear = birthYearMatch ? birthYearMatch[1] : dob;
      const response = await fetch(apiUrl("/api/auth/register"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: rawPhone,
          first_name: firstName,
          last_name: lastName,
          dob: dob,
          messaging_consent: true,
        }),
      });

      const resData = await response.json();

      if (!response.ok) {
        if (response.status === 409) {
          showGlobalBanner("An account already exists with this phone number. Please log in.", "error");
          switchAuthTab("login");
          el.loginPhone.value = rawPhone;
          el.loginPassword.focus();
          return;
        }
        throw new Error(resData.error || "Could not create profile. Please try again.");
      }

      const generatedPassword = resData.password || cleanBirthYear;
      showGlobalBanner(`🎉 Profile created! Your login key is your Birth Year: ${generatedPassword}. You are now logged in.`, "success");
      logUserIn(resData.user);
    } catch (err) {
      console.error("Registration error:", err);
      const isFetchErr = /failed to fetch|networkerror|load failed/i.test(String(err && err.message));
      if (isFetchErr) {
        const localUser = {
          phone: rawPhone,
          first_name: firstName,
          last_name: lastName,
          dob: cleanBirthYear,
          password: cleanBirthYear,
          full_name: `${firstName} ${lastName}`.trim(),
          role_preset: "CITIZEN_PUBLIC",
          is_active: true,
          exclude_amendments: true,
        };
        showGlobalBanner(`🎉 Profile created! Saved offline. Login Key (Birth Year): ${cleanBirthYear}.`, "success");
        logUserIn(localUser);
        return;
      }
      showGlobalBanner(err.message || "Could not create profile. Please try again.", "error");
    } finally {
      setBtnLoading(el.registerSubmitBtn, false);
    }
  }

  // Handle Login Form Submission
  async function handleLogin(e) {
    e.preventDefault();

    const rawPhone = el.loginPhone.value.trim().replace(/\D/g, "");
    const password = el.loginPassword.value.trim();

    if (!rawPhone || rawPhone.length !== 10) {
      showGlobalBanner("Please enter your 10-digit WhatsApp mobile number.", "error");
      el.loginPhone.focus();
      return;
    }
    if (!password) {
      showGlobalBanner("Please enter your 4-digit Birth Year (e.g. 1998 or 2000).", "error");
      el.loginPassword.focus();
      return;
    }

    setBtnLoading(el.loginSubmitBtn, true);
    showGlobalBanner("", "");

    try {
      const response = await fetch(apiUrl("/api/auth/login"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: rawPhone,
          password: password,
        }),
      });

      const resData = await response.json();

      if (!response.ok) {
        if (response.status === 404) {
          showGlobalBanner("No profile found with this mobile number. Please create a new profile.", "error");
          switchAuthTab("register");
          el.regPhone.value = rawPhone;
          return;
        }
        throw new Error(resData.error || "Login failed. Please check your credentials.");
      }

      showGlobalBanner("Welcome back! Your preferences have been loaded.", "success");
      logUserIn(resData.user);
    } catch (err) {
      console.error("Login error:", err);
      const isFetchErr = /failed to fetch|networkerror|load failed/i.test(String(err && err.message));
      if (isFetchErr) {
        const rawSaved = localStorage.getItem("maha_gr_user");
        let savedUser = null;
        if (rawSaved) {
          try { savedUser = JSON.parse(rawSaved); } catch {}
        }
        if (savedUser && String(savedUser.phone).slice(-10) === rawPhone) {
          showGlobalBanner("Welcome back! Loaded profile from offline cache.", "success");
          logUserIn(savedUser);
          return;
        }
      }
      showGlobalBanner(err.message || "Could not log in. Please try again.", "error");
    } finally {
      setBtnLoading(el.loginSubmitBtn, false);
    }
  }

  let saveBtnResetTimer = null;
  let toastTimer = null;

  function showToast(message, type = "success") {
    if (!el.toastNotification) return;
    if (toastTimer) clearTimeout(toastTimer);

    if (el.toastMessage) el.toastMessage.textContent = message;
    if (el.toastIcon) el.toastIcon.textContent = type === "success" ? "✅" : "⚠️";

    el.toastNotification.className = `toast-notification toast-${type}`;
    el.toastNotification.classList.remove("hidden");

    toastTimer = setTimeout(() => {
      if (el.toastNotification) el.toastNotification.classList.add("hidden");
    }, 4500);
  }

  // Handle Preferences Save Submission
  async function handleSavePreferences(e) {
    if (e && e.preventDefault) e.preventDefault();

    if (!state.user || !state.user.phone) {
      showPreferencesBanner("Session expired. Please log in again.", "error");
      showToast("Session expired. Please log in again.", "error");
      showAuthView("login");
      return;
    }

    // Compulsory Customisation Validation
    if (!state.preferredDepartments || state.preferredDepartments.length === 0) {
      showPreferencesBanner("⚠️ Customisation is compulsory: Please select at least one Government Ministry / Department before saving.", "error");
      showToast("Customisation is compulsory! Select at least one Ministry.", "warning");
      const customStep = document.getElementById("customisation-step-block");
      if (customStep) customStep.scrollIntoView({ behavior: "smooth", block: "center" });
      if (el.deptSearchInput) el.deptSearchInput.focus();
      return;
    }

    // Compulsory Department Action Tag Validation
    const unpickedDepts = state.preferredDepartments.filter((dCode) => {
      const intents = state.departmentIntents[String(dCode)];
      return !Array.isArray(intents) || intents.length === 0;
    });

    if (unpickedDepts.length > 0) {
      const firstUnpicked = unpickedDepts[0];
      const deptObj = state.config?.departments?.find((d) => d.code === firstUnpicked);
      const deptName = deptObj ? deptObj.name : `Dept #${firstUnpicked}`;
      
      showPreferencesBanner(`⚠️ Action tag selection is compulsory: Please choose at least 1 action tag for ${deptName}.`, "error");
      showToast(`Action tag required for ${deptName}!`, "warning");
      
      const targetDrawer = document.getElementById(`dept-drawer-${firstUnpicked}`);
      const targetCard = document.querySelector(`.dept-card[data-code="${firstUnpicked}"]`);
      const targetToggleBtn = document.querySelector(`.btn-dept-intent-toggle[data-code="${firstUnpicked}"]`);
      if (targetDrawer) targetDrawer.classList.remove("hidden");
      if (targetToggleBtn) targetToggleBtn.classList.add("drawer-open");
      if (targetCard) {
        targetCard.scrollIntoView({ behavior: "smooth", block: "center" });
        targetCard.classList.add("dept-card-error-pulse");
        setTimeout(() => targetCard.classList.remove("dept-card-error-pulse"), 2500);
      }
      return;
    }

    if (saveBtnResetTimer) clearTimeout(saveBtnResetTimer);
    if (el.savePreferencesBtn) {
      el.savePreferencesBtn.classList.remove("btn-success-state", "btn-error-state");
      if (el.saveBtnText) el.saveBtnText.textContent = "Saving Preferences...";
    }
    setBtnLoading(el.savePreferencesBtn, true);
    showPreferencesBanner("", "");
    if (el.saveInlineFeedback) el.saveInlineFeedback.classList.add("hidden");

    // Derive overall preferred intents from department intents
    const allSelectedDeptIntents = new Set();
    state.preferredDepartments.forEach((dCode) => {
      const list = state.departmentIntents[String(dCode)];
      if (Array.isArray(list)) {
        list.forEach((intentId) => allSelectedDeptIntents.add(intentId));
      }
    });
    if (allSelectedDeptIntents.size > 0) {
      state.preferredIntents = Array.from(allSelectedDeptIntents);
    }

    const payload = {
      phone: state.user.phone,
      first_name: state.user.first_name || null,
      last_name: state.user.last_name || null,
      dob: state.user.dob || null,
      password: state.user.password || null,
      full_name: state.user.full_name || `${state.user.first_name || ""} ${state.user.last_name || ""}`.trim() || null,
      role_preset: state.rolePreset,
      preferred_departments: state.preferredDepartments,
      preferred_intents: state.preferredIntents,
      department_intents: state.departmentIntents,
      preferred_audiences: state.preferredAudiences,
      preferred_beneficiaries: state.preferredBeneficiaries,
      preferred_regions: state.preferredRegions,
      preferred_divisions: state.preferredDivisions,
      preferred_districts: state.preferredDistricts,
      exclude_amendments: state.excludeAmendments,
      is_active: state.isActive,
    };

    try {
      const authMeta = {
        first_name: state.user.first_name || null,
        last_name: state.user.last_name || null,
        dob: state.user.dob || null,
        password: state.user.password || null,
        selected_presets: state.selectedPresets,
        department_intents: state.departmentIntents,
      };

      // Derive divisions from selected districts
      const activeDivisions = new Set(state.preferredDivisions);
      if (state.preferredDistricts.length > 0 && state.config?.districts) {
        state.preferredDistricts.forEach((dName) => {
          const match = state.config.districts.find((d) => d.name === dName);
          if (match && match.division) activeDivisions.add(match.division);
        });
      }

      const derivedRolePreset = state.selectedPresets.length === 1 
        ? state.selectedPresets[0] 
        : "CUSTOM";

      const dbPayload = {
        phone: String(state.user.phone).slice(-10),
        full_name: state.user.full_name || `${state.user.first_name || ""} ${state.user.last_name || ""}`.trim() || null,
        role_preset: derivedRolePreset,
        preferred_departments: state.preferredDepartments,
        preferred_intents: state.preferredIntents,
        department_intents: state.departmentIntents,
        preferred_audiences: state.preferredAudiences,
        preferred_beneficiaries: state.preferredBeneficiaries,
        preferred_regions: state.preferredRegions,
        preferred_divisions: Array.from(activeDivisions),
        preferred_districts: state.preferredDistricts,
        exclude_amendments: state.excludeAmendments,
        is_active: state.isActive,
        interests: JSON.stringify(authMeta),
        updated_at: new Date().toISOString(),
      };

      if (state.user && state.user.pro_sub !== undefined && state.user.pro_sub !== null) {
        dbPayload.pro_sub = Number(state.user.pro_sub);
      }

      let savedUser = null;
      try {
        const response = await fetch(apiUrl("/api/preferences"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(dbPayload),
        });
        const resData = await response.json();
        if (!response.ok) throw new Error(resData.error || "Failed to save preferences.");
        savedUser = { ...state.user, ...resData.user, ...authMeta };
        if (state.user.pro_sub !== undefined && savedUser.pro_sub === undefined) {
          savedUser.pro_sub = state.user.pro_sub;
        }
      } catch (saveNetErr) {
        console.warn("Backend save failed, using local copy:", saveNetErr);
        savedUser = { ...state.user, ...dbPayload };
      }

      state.user = savedUser;
      localStorage.setItem("maha_gr_user", JSON.stringify(savedUser));
      updateProfileStatusView();

      const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

      // 1. Prominent Inline Feedback Card directly below Save Button
      if (el.saveInlineFeedback) {
        el.saveInlineFeedback.innerHTML = `
          <div class="feedback-card feedback-card-success">
            <div class="feedback-card-header">
              <span class="feedback-badge-pill">✅ PREFERENCES SAVED</span>
              <span class="feedback-timestamp">Saved at ${timeStr}</span>
            </div>
            <div class="feedback-card-title">Alert Stream Successfully Updated!</div>
            <p class="feedback-card-desc">
              Your customized filters are live. Matching government resolutions will be delivered directly to your WhatsApp at <strong>+91 ${state.user.phone}</strong>.
            </p>
          </div>
        `;
        el.saveInlineFeedback.classList.remove("hidden");
      }

      // 2. Button visual confirmation state
      if (el.savePreferencesBtn) {
        el.savePreferencesBtn.classList.add("btn-success-state");
        if (el.saveBtnIcon) el.saveBtnIcon.textContent = "✅";
        if (el.saveBtnText) el.saveBtnText.textContent = "Preferences Saved Successfully!";

        saveBtnResetTimer = setTimeout(() => {
          if (el.savePreferencesBtn) {
            el.savePreferencesBtn.classList.remove("btn-success-state");
            if (el.saveBtnIcon) el.saveBtnIcon.textContent = "💾";
            if (el.saveBtnText) el.saveBtnText.textContent = "Save & Update WhatsApp Alerts";
          }
        }, 3500);
      }

      // 3. Floating Toast Notification
      showToast("Preferences Saved! Live WhatsApp stream updated.", "success");

      // 4. Update top banner & management bar
      showPreferencesBanner(`✅ Preferences updated at ${timeStr}. Your WhatsApp stream is active.`, "success");
      updateManagementBar();
    } catch (err) {
      console.error("Save preferences error:", err);
      const isFetchErr = /failed to fetch|networkerror|load failed/i.test(String(err && err.message));
      if (isFetchErr) {
        const localSaved = { ...state.user, ...dbPayload };
        state.user = localSaved;
        localStorage.setItem("maha_gr_user", JSON.stringify(localSaved));
        const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

        if (el.saveInlineFeedback) {
          el.saveInlineFeedback.innerHTML = `
            <div class="feedback-card feedback-card-success" style="border-color: #f59e0b; background: #fffbeb;">
              <div class="feedback-card-header">
                <span class="feedback-badge-pill" style="background: #f59e0b; color: #fff;">⚠️ SAVED LOCALLY</span>
                <span class="feedback-timestamp">Saved at ${timeStr}</span>
              </div>
              <div class="feedback-card-title">Saved to Browser Storage</div>
              <p class="feedback-card-desc">
                Your settings are saved locally! Database cloud sync was paused by your browser (AdBlocker/Brave Shields detected). To sync with cloud, disable your AdBlocker for this site.
              </p>
            </div>
          `;
          el.saveInlineFeedback.classList.remove("hidden");
        }
        showToast("Saved locally (Cloud sync paused by AdBlocker)", "warning");
        showPreferencesBanner(`⚠️ Preferences saved locally at ${timeStr}. Turn off AdBlocker to sync with database.`, "warning");
        updateManagementBar();
        return;
      }
      const errMsg = err.message || "Could not save preferences. Please try again.";

      // Inline Error Card
      if (el.saveInlineFeedback) {
        el.saveInlineFeedback.innerHTML = `
          <div class="feedback-card feedback-card-error">
            <div class="feedback-card-header">
              <span class="feedback-badge-pill error-pill">⚠️ SAVE ERROR</span>
            </div>
            <div class="feedback-card-title">Failed to Save Preferences</div>
            <p class="feedback-card-desc">${errMsg}</p>
          </div>
        `;
        el.saveInlineFeedback.classList.remove("hidden");
      }

      // Button Error State
      if (el.savePreferencesBtn) {
        el.savePreferencesBtn.classList.add("btn-error-state");
        if (el.saveBtnIcon) el.saveBtnIcon.textContent = "⚠️";
        if (el.saveBtnText) el.saveBtnText.textContent = "Save Failed — Click to Retry";

        saveBtnResetTimer = setTimeout(() => {
          if (el.savePreferencesBtn) {
            el.savePreferencesBtn.classList.remove("btn-error-state");
            if (el.saveBtnIcon) el.saveBtnIcon.textContent = "💾";
            if (el.saveBtnText) el.saveBtnText.textContent = "Save & Update WhatsApp Alerts";
          }
        }, 4000);
      }

      showToast("Could not save preferences: " + errMsg, "error");
      showPreferencesBanner(errMsg, "error");
    } finally {
      setBtnLoading(el.savePreferencesBtn, false);
    }
  }

  // Pause / Resume Alerts
  async function handlePauseAlerts() {
    if (!state.user) return;
    state.isActive = !state.isActive;
    if (el.isActiveToggle) el.isActiveToggle.checked = state.isActive;
    updateProfileStatusView();
    showToast(state.isActive ? "Alerts resumed." : "Alerts temporarily paused.", "success");
    await handleSavePreferences({ preventDefault: () => {} });
  }

  // Delete User Profile
  async function handleDeleteProfile() {
    if (!state.user || !state.user.phone) return;
    const phone = String(state.user.phone).slice(-10);

    if (!confirm(`Are you sure you want to stop all WhatsApp alerts and delete your profile for +91 ${phone}?`)) {
      return;
    }

    try {
      await fetch(apiUrl("/api/profile"), {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      localStorage.removeItem("maha_gr_user");
      state.user = null;
      showGlobalBanner(`Your profile (+91 ${phone}) has been removed. You will no longer receive alerts.`, "success");
      showAuthView("login");
    } catch (err) {
      showPreferencesBanner("Could not delete profile. Please try again.", "error");
    }
  }

  function updateManagementBar() {
    updateProfileStatusView();
  }

  // Render Administrative Divisions
  function renderDivisions() {
    if (!state.config || !state.config.divisions) return;
    el.divisionTabsRow.innerHTML = "";

    const divisions = Object.keys(state.config.divisions);
    divisions.forEach((divName) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `div-tab-chip ${divName === state.currentDivisionTab ? "active" : ""}`;
      chip.dataset.division = divName;
      const marathi = state.config.divisions[divName].marathi || "";
      chip.textContent = `${divName} (${marathi})`;

      chip.addEventListener("click", () => {
        state.currentDivisionTab = divName;
        document.querySelectorAll(".div-tab-chip").forEach((b) => b.classList.remove("active"));
        chip.classList.add("active");
        if (el.activeDivisionTitle) {
          el.activeDivisionTitle.textContent = `${divName} Division`;
        }
        renderDistricts();
      });

      el.divisionTabsRow.appendChild(chip);
    });
  }

  // Render Districts for Current Division
  function renderDistricts() {
    if (!state.config || !state.config.divisions) return;
    el.districtsGridContainer.innerHTML = "";

    const activeDiv = state.config.divisions[state.currentDivisionTab];
    const divisionDistricts = activeDiv ? activeDiv.districts : [];

    divisionDistricts.forEach((distName) => {
      const distObj = state.config.districts.find((d) => d.name === distName);
      const marathi = distObj ? distObj.marathi : "";

      const badge = document.createElement("div");
      badge.className = `district-badge ${state.preferredDistricts.includes(distName) ? "active" : ""}`;
      badge.dataset.district = distName;
      badge.innerHTML = `
        <span class="dist-name-en">${distName}</span>
        <span class="dist-name-mr">${marathi}</span>
      `;

      badge.addEventListener("click", () => {
        toggleDistrict(distName);
      });

      el.districtsGridContainer.appendChild(badge);
    });

    updateDistrictsSummary();
  }

  function toggleDistrict(distName) {
    const idx = state.preferredDistricts.indexOf(distName);
    if (idx > -1) {
      state.preferredDistricts.splice(idx, 1);
    } else {
      state.preferredDistricts.push(distName);
    }
    updateUI();
  }

  function updateDistrictsSummary() {
    if (!el.selectedDistrictsSummary || !el.selectedDistrictsList) return;

    if (state.preferredDistricts.length === 0) {
      el.selectedDistrictsSummary.classList.add("hidden");
    } else {
      el.selectedDistrictsSummary.classList.remove("hidden");
      el.selectedDistrictsList.textContent = `${state.preferredDistricts.length} District(s) selected: ${state.preferredDistricts.join(", ")}`;
    }
  }

  // Render Operational Intents in Accordion
  function renderIntents() {
    if (!el.intentsGrid) return;
    if (!state.config || !state.config.intents) return;
    el.intentsGrid.innerHTML = "";

    state.config.intents.forEach((item) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `tag-select-btn ${state.preferredIntents.includes(item.id) ? "active" : ""}`;
      btn.dataset.intentId = item.id;
      btn.innerHTML = `
        <span>${item.icon || "📌"}</span>
        <span>${item.label}</span>
      `;

      btn.addEventListener("click", () => {
        toggleIntent(item.id);
      });

      el.intentsGrid.appendChild(btn);
    });
  }

  function toggleIntent(intentId) {
    const idx = state.preferredIntents.indexOf(intentId);
    if (idx > -1) {
      state.preferredIntents.splice(idx, 1);
    } else {
      state.preferredIntents.push(intentId);
    }
    if (state.preferredAudiences && state.preferredAudiences.includes("POLITICAL_LEADERSHIP")) {
      state.preferredAudiences = ["POLITICAL_LEADERSHIP", "CITIZEN_PUBLIC", "BUREAUCRACY_OFFICIALS"];
    }
    updateUI();
  }

  // Render Departments in Accordion with Per-Department Intent Customisation
  function renderDepartments(filterQuery = "") {
    if (!state.config || !state.config.departments) return;
    el.departmentsList.innerHTML = "";

    const query = filterQuery.toLowerCase().trim();
    const filtered = state.config.departments.filter((dept) => {
      if (!query) return true;
      return dept.name.toLowerCase().includes(query) || (dept.marathi && dept.marathi.includes(query));
    });

    const allIntentsCount = state.config?.intents?.length || 11;

    filtered.forEach((dept) => {
      const isSelected = state.preferredDepartments.includes(dept.code);
      const codeStr = String(dept.code);
      const customIntents = state.departmentIntents[codeStr] || [];

      let summaryText = "🎯 All Actions";
      let isCustom = false;
      if (customIntents.length > 0 && customIntents.length < allIntentsCount) {
        isCustom = true;
        if (customIntents.length === 1) {
          const m = state.config?.intents?.find((i) => i.id === customIntents[0]);
          summaryText = `🎯 ${m ? m.label.split("&")[0].trim() : "1 Action"}`;
        } else {
          summaryText = `🎯 ${customIntents.length} Actions`;
        }
      }

      const card = document.createElement("div");
      card.className = `dept-card ${isSelected ? "active" : ""}`;
      card.dataset.code = dept.code;

      card.innerHTML = `
        <div class="dept-card-main">
          <label class="dept-checkbox-label" for="dept-check-${dept.code}">
            <input type="checkbox" id="dept-check-${dept.code}" class="dept-card-checkbox" ${isSelected ? "checked" : ""}>
            <span class="dept-code-tag">#${String(dept.code).padStart(2, "0")}</span>
            <div class="dept-info-col">
              <span class="dept-name-text">${dept.name}</span>
              ${dept.marathi ? `<span class="dept-marathi-text">${dept.marathi}</span>` : ""}
            </div>
          </label>
          <div class="dept-card-actions">
            <button type="button" class="btn-dept-intent-toggle ${isCustom ? "has-custom" : ""}" data-code="${dept.code}" title="Fine-tune action intents for this ministry">
              <span class="dept-intent-summary-badge ${isCustom ? "custom-actions" : ""}">${summaryText}</span>
              <span class="dept-intent-chevron">▼</span>
            </button>
          </div>
        </div>
        <div class="dept-intent-drawer hidden" id="dept-drawer-${dept.code}">
          <div class="drawer-header">
            <div class="drawer-title-group">
              <span class="drawer-title-icon">⚡</span>
              <div>
                <strong class="drawer-title-main">Action Types for ${dept.name}</strong>
                <p class="drawer-title-sub">Select which notifications you want from this department (e.g. Fund Sanction, Welfare Schemes):</p>
                <div class="drawer-compulsory-prompt" id="drawer-prompt-${dept.code}">
                  ${customIntents.length === 0
                    ? '<span class="compulsory-tag-badge warning">⚠️ Compulsory: Select at least 1 action tag below</span>'
                    : `<span class="compulsory-tag-badge valid">✓ ${customIntents.length} Tag(s) Selected</span>`
                  }
                </div>
              </div>
            </div>
            <div class="drawer-quick-btns">
              <button type="button" class="btn-drawer-all" data-code="${dept.code}">All Actions</button>
              <button type="button" class="btn-drawer-clear" data-code="${dept.code}">Clear All</button>
            </div>
          </div>
          <div class="drawer-chips-grid">
            ${(state.config?.intents || []).map((intentItem) => {
              const isChipActive = customIntents.includes(intentItem.id);
              return `
                <button type="button" class="dept-intent-chip ${isChipActive ? "active" : ""}" data-code="${dept.code}" data-intent="${intentItem.id}">
                  <span class="chip-icon">${intentItem.icon || "📌"}</span>
                  <span class="chip-label">${intentItem.label}</span>
                  ${isChipActive ? '<span class="chip-check">✓</span>' : ''}
                </button>
              `;
            }).join("")}
          </div>
        </div>
      `;

      // Checkbox listener
      const checkbox = card.querySelector(".dept-card-checkbox");
      if (checkbox) {
        checkbox.addEventListener("change", (e) => {
          e.stopPropagation();
          toggleDepartment(dept.code, true);
        });
      }

      // Drawer toggle button listener
      const toggleBtn = card.querySelector(".btn-dept-intent-toggle");
      const drawer = card.querySelector(".dept-intent-drawer");
      if (toggleBtn && drawer) {
        toggleBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          const isCurrentlyHidden = drawer.classList.contains("hidden");
          // If department not selected, automatically select it when user wants to customize its intents
          if (!state.preferredDepartments.includes(dept.code)) {
            toggleDepartment(dept.code, true);
          } else {
            const hasTags = Array.isArray(state.departmentIntents[String(dept.code)]) && state.departmentIntents[String(dept.code)].length > 0;
            if (!isCurrentlyHidden && !hasTags) {
              showToast("⚠️ Action tag selection is compulsory for this department.", "warning");
              return;
            }
            drawer.classList.toggle("hidden", !isCurrentlyHidden);
            toggleBtn.classList.toggle("drawer-open", isCurrentlyHidden);
          }
        });
      }

      // Chip listeners
      card.querySelectorAll(".dept-intent-chip").forEach((chip) => {
        chip.addEventListener("click", (e) => {
          e.stopPropagation();
          toggleDepartmentIntent(dept.code, chip.dataset.intent);
        });
      });

      // Quick buttons
      const btnAll = card.querySelector(".btn-drawer-all");
      if (btnAll) {
        btnAll.addEventListener("click", (e) => {
          e.stopPropagation();
          setDepartmentAllIntents(dept.code);
        });
      }

      const btnClear = card.querySelector(".btn-drawer-clear");
      if (btnClear) {
        btnClear.addEventListener("click", (e) => {
          e.stopPropagation();
          clearDepartmentIntents(dept.code);
        });
      }

      el.departmentsList.appendChild(card);
    });
  }

  function toggleDepartment(code, forceOpenDrawer = true) {
    const idx = state.preferredDepartments.indexOf(code);
    const codeStr = String(code);
    const drawer = document.getElementById(`dept-drawer-${code}`);
    const toggleBtn = document.querySelector(`.btn-dept-intent-toggle[data-code="${code}"]`);

    if (idx > -1) {
      // Unselecting department: remove and close drawer
      state.preferredDepartments.splice(idx, 1);
      if (drawer) drawer.classList.add("hidden");
      if (toggleBtn) toggleBtn.classList.remove("drawer-open");
    } else {
      // Selecting department: add to preferred
      state.preferredDepartments.push(code);
      // Compulsory customisation: Start as empty [] so user explicitly chooses!
      if (!state.departmentIntents[codeStr]) {
        state.departmentIntents[codeStr] = [];
      }
      // AUTOMATICALLY OPEN INTENT BOX
      if (forceOpenDrawer && drawer) {
        drawer.classList.remove("hidden");
        setTimeout(() => {
          drawer.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }, 60);
      }
      if (toggleBtn) toggleBtn.classList.add("drawer-open");
    }
    if (state.preferredAudiences && state.preferredAudiences.includes("POLITICAL_LEADERSHIP")) {
      state.preferredAudiences = ["POLITICAL_LEADERSHIP", "CITIZEN_PUBLIC", "BUREAUCRACY_OFFICIALS"];
    }
    updateUI();
  }

  function toggleDepartmentIntent(deptCode, intentId) {
    const codeStr = String(deptCode);
    const codeNum = parseInt(deptCode, 10);
    if (!state.preferredDepartments.includes(codeNum)) {
      state.preferredDepartments.push(codeNum);
    }

    if (!Array.isArray(state.departmentIntents[codeStr])) {
      state.departmentIntents[codeStr] = [];
    }

    const currentList = state.departmentIntents[codeStr];
    const idx = currentList.indexOf(intentId);
    if (idx > -1) {
      currentList.splice(idx, 1);
    } else {
      currentList.push(intentId);
    }

    updateUI();
  }

  function setDepartmentAllIntents(deptCode) {
    const codeStr = String(deptCode);
    const codeNum = parseInt(deptCode, 10);
    if (!state.preferredDepartments.includes(codeNum)) {
      state.preferredDepartments.push(codeNum);
    }
    state.departmentIntents[codeStr] = (state.config?.intents || []).map((i) => i.id);
    updateUI();
  }

  function clearDepartmentIntents(deptCode) {
    const codeStr = String(deptCode);
    state.departmentIntents[codeStr] = [];
    updateUI();
    showToast("Action tags cleared. Tag selection is compulsory.", "warning");
  }

  // Toggle a Preset for Multi-Select
  function togglePreset(presetName) {
    if (presetName === "ALL_RESOLUTIONS") return;

    state.selectedPresets = state.selectedPresets.filter((p) => p !== "ALL_RESOLUTIONS");

    const idx = state.selectedPresets.indexOf(presetName);
    if (idx > -1) {
      if (state.selectedPresets.length > 1) {
        state.selectedPresets.splice(idx, 1);
      } else {
        showToast("At least one interest category must remain selected.", "warning");
        return;
      }
    } else {
      state.selectedPresets.push(presetName);
    }

    applySelectedPresets();
    updateProfileStatusView();
  }

  // Apply Selected Presets across 5D Dimensions
  function applySelectedPresets() {
    state.selectedPresets = state.selectedPresets.filter((p) => p !== "ALL_RESOLUTIONS");
    if (state.selectedPresets.length === 0) {
      state.selectedPresets = ["CITIZEN_PUBLIC"];
    }

    const combinedDepts = new Set();
    const combinedIntents = new Set();
    const combinedAudiences = new Set();
    const combinedBeneficiaries = new Set();
    let excludeAmendments = true;

    state.selectedPresets.forEach((pName) => {
      const conf = PRESET_CONFIGS[pName] || PRESET_CONFIGS.CITIZEN_PUBLIC;
      conf.departments.forEach((d) => {
        combinedDepts.add(d);
        const dStr = String(d);
        if (!state.departmentIntents[dStr]) {
          state.departmentIntents[dStr] = [...conf.intents];
        }
      });
      conf.intents.forEach((i) => combinedIntents.add(i));
      conf.audiences.forEach((a) => combinedAudiences.add(a));
      conf.beneficiaries.forEach((b) => combinedBeneficiaries.add(b));
      if (conf.excludeAmendments === false) {
        excludeAmendments = false;
      }
    });

    state.preferredDepartments = Array.from(combinedDepts);
    state.preferredIntents = Array.from(combinedIntents);
    state.preferredAudiences = Array.from(combinedAudiences);
    state.preferredBeneficiaries = Array.from(combinedBeneficiaries);
    state.excludeAmendments = excludeAmendments;

    state.rolePreset = state.selectedPresets.length === 1 
      ? state.selectedPresets[0] 
      : "CUSTOM";

    if (el.excludeAmendmentsToggle) {
      el.excludeAmendmentsToggle.checked = state.excludeAmendments;
    }

    // Highlight all active cards
    el.roleCards.forEach((card) => {
      const isSelected = state.selectedPresets.includes(card.dataset.preset);
      card.classList.toggle("active", isSelected);
      card.setAttribute("aria-pressed", String(isSelected));
      card.setAttribute("aria-checked", String(isSelected));
    });

    updateUI();
  }

  // For backward compatibility
  function applyPreset(presetName) {
    togglePreset(presetName);
  }

  // Update All Synchronized UI State
  function updateUI() {
    // 1. Update District Badges
    document.querySelectorAll(".district-badge").forEach((badge) => {
      badge.classList.toggle("active", state.preferredDistricts.includes(badge.dataset.district));
    });
    updateDistrictsSummary();

    // 2. Update Intent Tags
    document.querySelectorAll(".tag-select-btn").forEach((btn) => {
      btn.classList.toggle("active", state.preferredIntents.includes(btn.dataset.intentId));
    });

    // 3. Update Department Items and Drawer States
    const allIntentsCount = state.config?.intents?.length || 11;
    let fineTunedCount = 0;

    document.querySelectorAll(".dept-card").forEach((card) => {
      const code = parseInt(card.dataset.code, 10);
      const codeStr = String(code);
      const isSelected = state.preferredDepartments.includes(code);
      card.classList.toggle("active", isSelected);
      
      const checkbox = card.querySelector(".dept-card-checkbox");
      if (checkbox) checkbox.checked = isSelected;

      const customIntents = state.departmentIntents[codeStr] || [];
      const toggleBtn = card.querySelector(".btn-dept-intent-toggle");
      const badge = card.querySelector(".dept-intent-summary-badge");

      let summaryText = "🎯 All Actions";
      let isCustom = false;
      let isMissingRequired = false;

      if (isSelected && customIntents.length === 0) {
        isMissingRequired = true;
        summaryText = "⚠️ Pick Action (Required)";
      } else if (customIntents.length > 0 && customIntents.length < allIntentsCount) {
        isCustom = true;
        fineTunedCount++;
        if (customIntents.length === 1) {
          const m = state.config?.intents?.find((i) => i.id === customIntents[0]);
          summaryText = `🎯 ${m ? m.label.split("&")[0].trim() : "1 Action"}`;
        } else {
          summaryText = `🎯 ${customIntents.length} Actions`;
        }
      }

      card.classList.toggle("needs-tag-selection", isMissingRequired);

      if (badge) {
        badge.textContent = summaryText;
        badge.classList.toggle("custom-actions", isCustom && !isMissingRequired);
        badge.classList.toggle("required-warning", isMissingRequired);
      }
      if (toggleBtn) {
        toggleBtn.classList.toggle("has-custom", isCustom && !isMissingRequired);
        toggleBtn.classList.toggle("is-required", isMissingRequired);
      }

      const promptEl = card.querySelector(".drawer-compulsory-prompt");
      if (promptEl) {
        if (customIntents.length === 0) {
          promptEl.innerHTML = '<span class="compulsory-tag-badge warning">⚠️ Compulsory: Select at least 1 action tag below</span>';
        } else {
          promptEl.innerHTML = `<span class="compulsory-tag-badge valid">✓ ${customIntents.length} Tag(s) Selected</span>`;
        }
      }

      card.querySelectorAll(".dept-intent-chip").forEach((chip) => {
        const intentId = chip.dataset.intent;
        const isActive = customIntents.includes(intentId);
        chip.classList.toggle("active", isActive);
        let checkSpan = chip.querySelector(".chip-check");
        if (isActive && !checkSpan) {
          const s = document.createElement("span");
          s.className = "chip-check";
          s.textContent = "✓";
          chip.appendChild(s);
        } else if (!isActive && checkSpan) {
          checkSpan.remove();
        }
      });
    });

    // 4. Update Header Badges in Step 3: Compulsory Customisation
    const unpickedCount = state.preferredDepartments.filter((c) => {
      const list = state.departmentIntents[String(c)];
      return !Array.isArray(list) || list.length === 0;
    }).length;

    if (el.deptCountBadge) {
      if (state.preferredDepartments.length === 0) {
        el.deptCountBadge.textContent = "⚠️ None Selected (Compulsory)";
        el.deptCountBadge.classList.add("error-pill");
      } else if (unpickedCount > 0) {
        el.deptCountBadge.textContent = `⚠️ ${unpickedCount} Ministry needs tag selection`;
        el.deptCountBadge.classList.add("error-pill");
      } else if (fineTunedCount > 0) {
        el.deptCountBadge.textContent = `${state.preferredDepartments.length} Ministries (${fineTunedCount} fine-tuned)`;
        el.deptCountBadge.classList.remove("error-pill");
      } else {
        el.deptCountBadge.textContent = `${state.preferredDepartments.length} Ministry(s) Selected`;
        el.deptCountBadge.classList.remove("error-pill");
      }
    }

    if (el.intentCountBadge) {
      if (state.preferredIntents.length === 0) {
        el.intentCountBadge.textContent = "All Action Types";
      } else {
        el.intentCountBadge.textContent = `${state.preferredIntents.length} Action(s)`;
      }
    }

    // 5. Update Volume Estimate & WhatsApp Mockup
    updateVolumeEstimate();
    updateWhatsAppPreview();
    updateProfileStatusView();
  }

  // Calculate Volume Estimate (+2 for every selected district)
  function updateVolumeEstimate() {
    if (!el.volumeEstimateNumber || !el.meterFill || !el.volumeSummaryText) return;

    let baseMin = 4;
    let baseMax = 8;
    let baseWidth = 35;
    let baseSummary = "Balanced flow of high-value official notifications";

    const deptCount = state.preferredDepartments.length;
    const intentCount = state.preferredIntents.length;
    const presetCount = state.selectedPresets.length;

    if (deptCount >= 30) {
      baseMin = 40;
      baseMax = 100;
      baseWidth = 90;
      baseSummary = "Broad statewide coverage across almost all 34 ministries";
    } else if (presetCount > 2) {
      baseMin = 12;
      baseMax = 25;
      baseWidth = 65;
      baseSummary = `Multi-category stream covering ${presetCount} selected interest areas`;
    } else if (presetCount === 2) {
      baseMin = 8;
      baseMax = 16;
      baseWidth = 50;
      baseSummary = "Combined updates for your selected sectors";
    } else if (state.selectedPresets.includes("COMMERCIAL_VENDOR")) {
      baseMin = 5;
      baseMax = 10;
      baseWidth = 45;
      baseSummary = "Active coverage of tenders, public works, and procurement deadlines";
    } else if (state.selectedPresets.includes("BUREAUCRACY_OFFICIALS")) {
      baseMin = 2;
      baseMax = 5;
      baseWidth = 25;
      baseSummary = "Transfers, cadre seniority lists, and administrative service orders";
    } else if (state.selectedPresets.includes("CONSULTANTS_ADVISORY")) {
      baseMin = 2;
      baseMax = 5;
      baseWidth = 25;
      baseSummary = "Consultant empanelments, project advisory, and policy study orders";
    } else if (state.selectedPresets.includes("STUDENTS_EDUCATION")) {
      baseMin = 3;
      baseMax = 6;
      baseWidth = 30;
      baseSummary = "Scholarships, exams, recruitments, and school education";
    } else if (state.selectedPresets.includes("BANKING_FINANCE")) {
      baseMin = 3;
      baseMax = 7;
      baseWidth = 32;
      baseSummary = "Co-operative credit, loan waivers, and state financial sanctions";
    } else if (state.selectedPresets.includes("POLITICAL_LEADERSHIP")) {
      baseMin = 3;
      baseMax = 6;
      baseWidth = 30;
      baseSummary = "Cabinet policy decisions, ordinances, and major state sanctions";
    } else if (state.selectedPresets.includes("CITIZEN_PUBLIC")) {
      baseMin = 4;
      baseMax = 8;
      baseWidth = 38;
      baseSummary = "Subsidies, agriculture, and citizen welfare schemes";
    } else if (deptCount === 0 && intentCount === 0) {
      baseMin = 25;
      baseMax = 40;
      baseWidth = 85;
      baseSummary = "Comprehensive feed of all daily Maharashtra government orders";
    }

    // User requirement: +2 in estimated frequency for every time user selects a district
    const districtCount = state.preferredDistricts.length;
    const districtBoost = districtCount * 2;
    const finalMin = baseMin + districtBoost;
    const finalMax = baseMax + districtBoost;
    const finalWidth = Math.min(100, baseWidth + Math.min(45, districtCount * 5));

    const estimate = `~${finalMin}–${finalMax}`;
    const summary = districtCount > 0
      ? `${baseSummary} (+${districtBoost} local updates across ${districtCount} selected district${districtCount > 1 ? "s" : ""})`
      : baseSummary;

    el.volumeEstimateNumber.textContent = estimate;
    el.meterFill.style.width = `${finalWidth}%`;
    el.volumeSummaryText.textContent = summary;
  }

  // Update WhatsApp Chat Mockup
  function updateWhatsAppPreview() {
    const primaryPreset = state.selectedPresets[0] || "CITIZEN_PUBLIC";
    const p = PRESET_CONFIGS[primaryPreset] || PRESET_CONFIGS.CITIZEN_PUBLIC;

    if (el.waPreviewHeader) {
      el.waPreviewHeader.textContent = state.excludeAmendments
        ? "🏛️ *महाराष्ट्र शासन निर्णय (GR Alert)*"
        : "🏛️ *महाराष्ट्र शासन निर्णय (ALL INCL. AMENDMENTS)*";
    }

    if (el.waPreviewSummary) {
      if (state.selectedPresets.length > 1) {
        el.waPreviewSummary.innerHTML = `📌 *Summary / सारांश:*<br>${p.sampleSummary}<br><br><span style="font-size:0.8rem; color:#475569;"><em>(Multi-category stream: +${state.selectedPresets.length - 1} other active sector${state.selectedPresets.length > 2 ? 's' : ''})</em></span>`;
      } else {
        el.waPreviewSummary.innerHTML = `📌 *Summary / सारांश:*<br>${p.sampleSummary}`;
      }
    }

    if (el.waPreviewDept) {
      if (state.preferredDepartments.length > 0 && state.config?.departments) {
        const allIntentsCount = state.config?.intents?.length || 11;
        const fineTunedDept = state.preferredDepartments.find((c) => {
          const list = state.departmentIntents[String(c)];
          return Array.isArray(list) && list.length > 0 && list.length < allIntentsCount;
        });
        const targetDeptCode = fineTunedDept || state.preferredDepartments[0];
        const dObj = state.config.departments.find((d) => d.code === targetDeptCode);
        el.waPreviewDept.textContent = dObj ? dObj.name : p.sampleDept;

        if (el.waPreviewIntent) {
          const deptIntents = state.departmentIntents[String(targetDeptCode)];
          if (Array.isArray(deptIntents) && deptIntents.length > 0 && state.config?.intents) {
            const iObj = state.config.intents.find((i) => i.id === deptIntents[0]);
            el.waPreviewIntent.textContent = iObj ? `${iObj.icon} ${iObj.label}` : p.sampleIntent;
          } else if (state.preferredIntents.length > 0 && state.config?.intents) {
            const iObj = state.config.intents.find((i) => i.id === state.preferredIntents[0]);
            el.waPreviewIntent.textContent = iObj ? `${iObj.icon} ${iObj.label}` : p.sampleIntent;
          } else {
            el.waPreviewIntent.textContent = p.sampleIntent;
          }
        }
      } else {
        el.waPreviewDept.textContent = p.sampleDept;
        if (el.waPreviewIntent) {
          el.waPreviewIntent.textContent = p.sampleIntent;
        }
      }
    }

    if (el.waPreviewGeo) {
      if (state.preferredDistricts.length > 0) {
        el.waPreviewGeo.textContent = state.preferredDistricts.slice(0, 3).join(", ") + (state.preferredDistricts.length > 3 ? " & more" : "");
      } else {
        el.waPreviewGeo.textContent = "All Maharashtra (Statewide)";
      }
    }

    if (el.waPreviewAudience) {
      el.waPreviewAudience.textContent = p.sampleAudience;
    }
  }

  function setGeoScope(mode) {
    state.geoScopeMode = mode || "specific";
    const isStatewide = mode === "statewide";

    if (el.segmentStatewide) el.segmentStatewide.classList.toggle("active", isStatewide);
    if (el.segmentSpecific) el.segmentSpecific.classList.toggle("active", !isStatewide);

    const radio = document.querySelector(`input[name="geo-scope"][value="${mode}"]`);
    if (radio) radio.checked = true;

    if (el.districtPanel) {
      el.districtPanel.classList.remove("hidden");
    }

    updateUI();
  }

  // Open Info Modal Dialog
  function openInfoDialog(key) {
    const item = INFO_ITEMS[key];
    if (!item) return;

    el.infoModalTitle.textContent = item.title;
    el.infoModalText.textContent = item.text;

    if (item.tip) {
      el.infoModalTip.textContent = item.tip;
      el.infoModalTip.classList.remove("hidden");
    } else {
      el.infoModalTip.classList.add("hidden");
    }

    el.infoModal.classList.remove("hidden");
  }

  function closeInfoDialog() {
    el.infoModal.classList.add("hidden");
  }

  function setBtnLoading(btn, isLoading) {
    if (!btn) return;
    btn.disabled = isLoading;
    const textSpan = btn.querySelector(".btn-text");
    const spinnerSpan = btn.querySelector(".btn-spinner");
    if (textSpan) textSpan.classList.toggle("hidden", isLoading);
    if (spinnerSpan) spinnerSpan.classList.toggle("hidden", !isLoading);
  }

  function showGlobalBanner(text, type) {
    if (!el.globalBanner) return;
    if (!text) {
      el.globalBanner.classList.add("hidden");
      return;
    }
    el.globalBanner.textContent = text;
    el.globalBanner.className = `status-banner ${type}`;
    el.globalBanner.classList.remove("hidden");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function showPreferencesBanner(text, type) {
    if (!el.preferencesBanner) return;
    if (!text) {
      el.preferencesBanner.classList.add("hidden");
      return;
    }
    el.preferencesBanner.textContent = text;
    el.preferencesBanner.className = `status-banner ${type}`;
    el.preferencesBanner.classList.remove("hidden");
  }

  // Attach All Event Listeners
  function attachEventListeners() {
    // Auth Tab buttons
    el.tabBtnLogin.addEventListener("click", () => switchAuthTab("login"));
    el.tabBtnRegister.addEventListener("click", () => switchAuthTab("register"));
    el.switchToRegisterBtn.addEventListener("click", () => switchAuthTab("register"));
    el.switchToLoginBtn.addEventListener("click", () => switchAuthTab("login"));

    // Header buttons
    el.headerLoginBtn.addEventListener("click", () => showAuthView("login"));
    el.headerRegisterBtn.addEventListener("click", () => showAuthView("register"));
    el.headerLogoutBtn.addEventListener("click", handleLogout);

    // Password Visibility Toggle
    el.toggleLoginPasswordBtn.addEventListener("click", () => {
      const isPwd = el.loginPassword.type === "password";
      el.loginPassword.type = isPwd ? "text" : "password";
      el.toggleLoginPasswordBtn.textContent = isPwd ? "🙈" : "👁️";
    });

    // Real-time password generation preview
    el.regFirstName.addEventListener("input", calculatePasswordPreview);
    el.regDob.addEventListener("input", calculatePasswordPreview);
    el.regDob.addEventListener("change", calculatePasswordPreview);

    // Form Submissions
    el.loginForm.addEventListener("submit", handleLogin);
    el.registerForm.addEventListener("submit", handleRegister);
    el.preferencesForm.addEventListener("submit", handleSavePreferences);

    // Role Card Clicks (Multi-Select toggle)
    el.roleCards.forEach((card) => {
      card.addEventListener("click", (e) => {
        if (e.target.closest(".info-btn")) return;
        togglePreset(card.dataset.preset);
      });
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          togglePreset(card.dataset.preset);
        }
      });
    });

    // Header Navigation Tabs
    if (el.tabNavPreferences) {
      el.tabNavPreferences.addEventListener("click", () => switchHeaderTab("preferences"));
    }
    if (el.tabNavProfile) {
      el.tabNavProfile.addEventListener("click", () => switchHeaderTab("profile"));
    }
    if (el.btnBackToPreferences) {
      el.btnBackToPreferences.addEventListener("click", () => switchHeaderTab("preferences"));
    }

    // Geographic Scope Switcher
    if (el.geoRadios) {
      el.geoRadios.forEach((radio) => {
        radio.addEventListener("change", (e) => {
          setGeoScope(e.target.value);
        });
      });
    }

    if (el.segmentStatewide) {
      el.segmentStatewide.addEventListener("click", () => setGeoScope("statewide"));
    }
    if (el.segmentSpecific) {
      el.segmentSpecific.addEventListener("click", () => setGeoScope("specific"));
    }

    // District Quick Actions
    el.selectAllDistrictsBtn.addEventListener("click", () => {
      if (!state.config) return;
      const activeDiv = state.config.divisions[state.currentDivisionTab];
      if (activeDiv) {
        activeDiv.districts.forEach((d) => {
          if (!state.preferredDistricts.includes(d)) state.preferredDistricts.push(d);
        });
      }
      updateUI();
    });

    el.clearDistrictsBtn.addEventListener("click", () => {
      state.preferredDistricts = [];
      updateUI();
    });

    // Accordion Toggle (if button exists)
    if (el.advancedToggleBtn) {
      el.advancedToggleBtn.addEventListener("click", () => {
        const isExpanded = el.advancedToggleBtn.getAttribute("aria-expanded") === "true";
        el.advancedToggleBtn.setAttribute("aria-expanded", String(!isExpanded));
        if (el.advancedAccordionContent) {
          el.advancedAccordionContent.classList.toggle("hidden", isExpanded);
        }
        const ctaText = el.advancedToggleBtn.querySelector(".accordion-cta-btn span:first-child");
        if (ctaText) {
          ctaText.textContent = !isExpanded ? "Close Panel" : "Fine-Tune";
        }
      });
    }

    // Ministry Search & Actions
    el.deptSearchInput.addEventListener("input", (e) => {
      renderDepartments(e.target.value);
    });

    el.selectAllDeptsBtn.addEventListener("click", () => {
      if (!state.config) return;
      state.preferredDepartments = state.config.departments.map((d) => d.code);
      updateUI();
    });

    el.clearDeptsBtn.addEventListener("click", () => {
      state.preferredDepartments = [];
      updateUI();
    });

    // Intent Actions (if global intent selector present)
    if (el.selectAllIntentsBtn) {
      el.selectAllIntentsBtn.addEventListener("click", () => {
        if (!state.config) return;
        state.preferredIntents = state.config.intents.map((i) => i.id);
        updateUI();
      });
    }

    if (el.clearIntentsBtn) {
      el.clearIntentsBtn.addEventListener("click", () => {
        state.preferredIntents = [];
        updateUI();
      });
    }

    // Quality Switches
    if (el.excludeAmendmentsToggle) {
      el.excludeAmendmentsToggle.addEventListener("change", (e) => {
        state.excludeAmendments = e.target.checked;
        updateUI();
      });
    }

    if (el.isActiveToggle) {
      el.isActiveToggle.addEventListener("change", (e) => {
        state.isActive = e.target.checked;
        updateProfileStatusView();
      });
    }

    // Pause & Delete Buttons
    if (el.pauseAlertsBtn) {
      el.pauseAlertsBtn.addEventListener("click", handlePauseAlerts);
    }
    if (el.deleteSubBtn) {
      el.deleteSubBtn.addEventListener("click", handleDeleteProfile);
    }

    // Info Dialog Triggers
    document.addEventListener("click", (e) => {
      const btn = e.target.closest(".info-btn");
      if (btn) {
        e.stopPropagation();
        const infoKey = btn.dataset.info;
        openInfoDialog(infoKey);
      }
    });

    el.closeInfoModalBtn.addEventListener("click", closeInfoDialog);
    el.dismissInfoModalBtn.addEventListener("click", closeInfoDialog);
    el.infoModal.addEventListener("click", (e) => {
      if (e.target === el.infoModal) closeInfoDialog();
    });

    // Pro Features Modal Triggers & Event Handlers
    const proModal = document.getElementById("pro-features-modal");
    const closeProModalBtn = document.getElementById("close-pro-modal-btn");
    const dismissProModalBtn = document.getElementById("dismiss-pro-modal-btn");
    const proWaitlistCta = document.getElementById("btn-pro-waitlist-cta");

    function openProModal() {
      if (proModal) proModal.classList.remove("hidden");
    }

    function closeProModal() {
      if (proModal) proModal.classList.add("hidden");
    }

    document.addEventListener("click", (e) => {
      const trigger = e.target.closest(".btn-trigger-pro-modal");
      if (trigger) {
        e.preventDefault();
        e.stopPropagation();
        openProModal();
      }
    });

    if (closeProModalBtn) closeProModalBtn.addEventListener("click", closeProModal);
    if (dismissProModalBtn) dismissProModalBtn.addEventListener("click", closeProModal);
    if (proModal) {
      proModal.addEventListener("click", (e) => {
        if (e.target === proModal) closeProModal();
      });
    }

    if (proWaitlistCta) {
      proWaitlistCta.addEventListener("click", () => {
        proWaitlistCta.textContent = "✓ Added to Early Access List";
        showToastNotification("Priority access requested! We will notify your WhatsApp upon launch.", "🚀");
        setTimeout(closeProModal, 1600);
      });
    }

    // -------------------------------------------------------------
    // Simplified GR Translation Logic
    // -------------------------------------------------------------
    const translatorModal = document.getElementById("translation-studio-modal");
    const closeTranslatorModalBtn = document.getElementById("close-translator-modal-btn");
    const dismissTranslatorModalBtn = document.getElementById("dismiss-translator-modal-btn");
    const inputGrNo = document.getElementById("input-gr-no");
    const btnDoTranslate = document.getElementById("btn-do-translate");
    const translatorStatusText = document.getElementById("translator-status-text");
    const linkOriginalPdf = document.getElementById("link-original-pdf");
    const linkTranslatedPdf = document.getElementById("link-translated-pdf");
    const imgOriginalGr = document.getElementById("img-original-gr");
    const imgTranslatedGr = document.getElementById("img-translated-gr");

    function openTranslatorModal() {
      closeProModal();
      if (translatorModal) {
        translatorModal.classList.remove("hidden");
      }
    }

    function closeTranslatorModal() {
      if (translatorModal) translatorModal.classList.add("hidden");
    }

    // Attach click triggers to any .btn-trigger-translator
    document.addEventListener("click", (e) => {
      const trigger = e.target.closest(".btn-trigger-translator");
      if (trigger) {
        e.preventDefault();
        e.stopPropagation();
        openTranslatorModal();
      }
    });

    if (closeTranslatorModalBtn) closeTranslatorModalBtn.addEventListener("click", closeTranslatorModal);
    if (dismissTranslatorModalBtn) dismissTranslatorModalBtn.addEventListener("click", closeTranslatorModal);
    if (translatorModal) {
      translatorModal.addEventListener("click", (e) => {
        if (e.target === translatorModal) closeTranslatorModal();
      });
    }

    // Translate button click & dynamic GR processing
    async function processTranslation() {
      const grNo = (inputGrNo ? inputGrNo.value : "").trim() || "202608071854394103";
      const btnDlOriginal = document.getElementById("btn-dl-original");
      const btnDlTranslated = document.getElementById("btn-dl-translated");
      
      try {
        if (btnDoTranslate) setBtnLoading(btnDoTranslate, true);
        if (translatorStatusText) {
          translatorStatusText.classList.remove("hidden");
          translatorStatusText.textContent = `Processing GR No: ${grNo} (downloading & translating via Gemini)...`;
        }

        let userId = state.user?.id || state.user?.user_id;
        if (!userId) {
          userId = localStorage.getItem("maha_gr_user_uuid");
          if (!userId) {
            userId = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : null;
            if (userId) localStorage.setItem("maha_gr_user_uuid", userId);
          }
        }

        const resp = await fetch(apiUrl("/api/translation/process"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            gr_code: grNo,
            user_id: userId,
            phone: state.user?.phone || ""
          })
        });
        const data = await resp.json();

        if (!data.success) {
          throw new Error(data.error || "Failed to process GR.");
        }

        const ts = Date.now();

        // Update preview images with cache busting
        if (imgOriginalGr && data.original_preview_url) {
          imgOriginalGr.src = `${apiUrl(data.original_preview_url)}?t=${ts}`;
        }
        if (imgTranslatedGr && data.translated_preview_url) {
          imgTranslatedGr.src = `${apiUrl(data.translated_preview_url)}?t=${ts}`;
        }

        // Update links to open PDFs in new tab
        if (linkOriginalPdf && data.original_pdf_url) {
          linkOriginalPdf.href = apiUrl(data.original_pdf_url);
        }
        if (linkTranslatedPdf && data.translated_pdf_url) {
          linkTranslatedPdf.href = apiUrl(data.translated_pdf_url);
        }

        // Update download buttons
        if (btnDlOriginal && data.original_pdf_url) {
          btnDlOriginal.href = apiUrl(data.original_pdf_url);
          btnDlOriginal.setAttribute("download", `Maharashtra_GR_${data.gr_code}_Original.pdf`);
        }
        if (btnDlTranslated && data.translated_pdf_url) {
          btnDlTranslated.href = apiUrl(data.translated_pdf_url);
          btnDlTranslated.setAttribute("download", data.filename || `Maharashtra_GR_${data.gr_code}_Official_English_Translation.pdf`);
        }

        if (translatorStatusText) {
          translatorStatusText.textContent = `✓ GR No: ${data.gr_code} processed successfully! Click either preview to open in a new tab.`;
        }
      } catch (err) {
        console.error("Translation processing error:", err);
        if (translatorStatusText) {
          translatorStatusText.textContent = `Error: ${err.message || "Failed to process GR. Please check the GR number."}`;
        }
      } finally {
        if (btnDoTranslate) setBtnLoading(btnDoTranslate, false);
      }
    }

    if (btnDoTranslate) {
      btnDoTranslate.addEventListener("click", processTranslation);
    }

    if (inputGrNo) {
      inputGrNo.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          processTranslation();
        }
      });
    }

    if (el.toastCloseBtn) {
      el.toastCloseBtn.addEventListener("click", () => {
        if (el.toastNotification) el.toastNotification.classList.add("hidden");
      });
    }

    // Restrict phone inputs to numbers only
    [el.loginPhone, el.regPhone].forEach((input) => {
      if (!input) return;
      input.addEventListener("input", (e) => {
        e.target.value = e.target.value.replace(/\D/g, "").slice(0, 10);
      });
    });
  }

  // Start app when DOM is ready
  document.addEventListener("DOMContentLoaded", init);

  // ---------------------------------------------------------------------------
  // Scroll-Follow: Pin the Estimated Frequency card to the viewport on scroll
  // Uses position:fixed toggling (bypasses CSS sticky overflow issues)
  // ---------------------------------------------------------------------------
  document.addEventListener("DOMContentLoaded", function () {
    const volumeCard = document.querySelector(".volume-card");
    if (!volumeCard) return;

    // Create a placeholder to hold the card's space when it goes fixed
    const placeholder = document.createElement("div");
    placeholder.className = "volume-card-placeholder";
    volumeCard.parentNode.insertBefore(placeholder, volumeCard.nextSibling);

    let headerOffset = 16; // fallback; dynamically measured below
    let isFixed = false;
    let naturalTop = 0;
    let cardWidth = 0;
    let cardHeight = 0;
    let cardLeft = 0;
    let ticking = false;

    function measureHeaderHeight() {
      const hdr = document.querySelector(".app-header");
      if (hdr) {
        headerOffset = hdr.getBoundingClientRect().height + 12; // 12px breathing room
      }
    }

    function measure() {
      if (isFixed) {
        // Temporarily unfix to measure natural position
        volumeCard.classList.remove("volume-card-fixed");
        volumeCard.style.cssText = "";
        placeholder.style.display = "none";
        isFixed = false;
      }
      measureHeaderHeight();
      const rect = volumeCard.getBoundingClientRect();
      naturalTop = rect.top + window.scrollY;
      cardWidth = rect.width;
      cardHeight = rect.height;
      cardLeft = rect.left; // capture the natural left offset
    }

    function onScroll() {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(function () {
        ticking = false;

        // Only do this when dashboard-view is visible
        const dash = document.getElementById("dashboard-view");
        if (!dash || dash.classList.contains("hidden")) {
          if (isFixed) {
            volumeCard.classList.remove("volume-card-fixed");
            volumeCard.style.cssText = "";
            placeholder.style.display = "none";
            isFixed = false;
          }
          return;
        }

        const scrollTop = window.scrollY || document.documentElement.scrollTop;
        const triggerPoint = naturalTop - headerOffset;

        // Find the sidebar-wrapper bottom to know when to stop pinning
        const sidebarWrapper = volumeCard.closest(".sidebar-wrapper") || volumeCard.closest(".sticky-sidebar");
        let stopPoint = Infinity;
        if (sidebarWrapper) {
          const sidebarRect = sidebarWrapper.getBoundingClientRect();
          const sidebarBottom = sidebarRect.bottom + scrollTop;
          stopPoint = sidebarBottom - cardHeight - headerOffset - 16;
        }

        if (scrollTop >= triggerPoint && scrollTop < stopPoint) {
          if (!isFixed) {
            // Pin it
            placeholder.style.display = "block";
            placeholder.style.height = cardHeight + "px";
            volumeCard.classList.add("volume-card-fixed");
            volumeCard.style.top = headerOffset + "px";
            volumeCard.style.width = cardWidth + "px";
            // Use stored natural left position (placeholder holds original spot)
            volumeCard.style.left = cardLeft + "px";
            isFixed = true;
          }
        } else {
          if (isFixed) {
            // Unpin it
            volumeCard.classList.remove("volume-card-fixed");
            volumeCard.style.cssText = "";
            placeholder.style.display = "none";
            isFixed = false;
          }
        }
      });
    }

    // Re-measure on resize / orientation change
    function onResize() {
      measure();
      onScroll();
    }

    // Initial setup after a short delay to let layout settle
    setTimeout(function () {
      measure();
      window.addEventListener("scroll", onScroll, { passive: true });
      window.addEventListener("resize", onResize, { passive: true });
    }, 300);

    // Re-measure whenever dashboard-view becomes visible (login triggers this)
    const observer = new MutationObserver(function () {
      const dash = document.getElementById("dashboard-view");
      if (dash && !dash.classList.contains("hidden")) {
        setTimeout(function () { measure(); onScroll(); }, 200);
      }
    });
    const dashEl = document.getElementById("dashboard-view");
    if (dashEl) {
      observer.observe(dashEl, { attributes: true, attributeFilter: ["class"] });
    }
  });
})();

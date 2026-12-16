/**
 * MahaSandesh citizen portal (redesign, v2).
 * Hash routes: #/ home, #/choose, #/sign-in, #/my-alerts, #/translate, #/how.
 * Sign-in is a 6-digit code sent on WhatsApp; the API returns a session token
 * that every profile call sends as "Authorization: Bearer <token>".
 */
(function () {
  "use strict";

  // API base: "" = same origin. Set window.__API_BASE__ in config.js when hosted separately.
  const API_BASE = String(window.__API_BASE__ || "").trim().replace(/\/+$/, "");
  const apiUrl = (p) => (API_BASE && typeof p === "string" && p.startsWith("/") ? API_BASE + p : p);

  // ---------------------------------------------------------------- data
  const ICONS = {
    list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
    translate: "M4 5h8M8 3v2M10 5c-.7 3.5-3 6.3-6 8M6 9c1 1.8 2.6 3.2 4.5 4M13 21l4-9 4 9M14.5 18h5",
    help: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01",
    login: "M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3",
    logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
    shield: "M12 3l8 3v6c0 4.5-3.4 8.3-8 9c-4.6-.7-8-4.5-8-9V6zM8.5 12l2.5 2.5 4.5-5",
    filter: "M4 5h16l-6 8v5l-4 2v-7z",
    pause: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM10 9v6M14 9v6",
    play: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM10 8.5v7l6-3.5z",
    bell: "M6 9a6 6 0 0 1 12 0c0 6 3 8 3 8H3s3-2 3-8M10 21h4",
    phone: "M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2",
    msg: "M4 5h16v11H9l-5 4zM8 9h8M8 12h5",
    file: "M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 13h6M9 17h6",
    clock: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 7v5l3 2",
    download: "M12 4v11M7 10l5 5 5-5M5 20h14",
    arrow: "M5 12h14M13 6l6 6-6 6",
    arrowL: "M19 12H5M11 6l-6 6 6 6",
    scan: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 10h8M8 14h5",
    target: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM12 12h.01",
    info: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 11v5M12 8h.01",
    check: "M5 12.5l4.5 4.5L19 7",
    user: "M12 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM4 21c0-4 3.6-6 8-6s8 2 8 6",
    tag: "M3 12V4h8l10 10-8 8zM7.5 7.5h.01",
    building: "M4 21V4h11v17M15 9h5v12M2 21h20M8 8h3M8 12h3M8 16h3",
    search: "M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM20 20l-4-4",
    pin: "M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 7a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5z",
    x: "M6 6l12 12M18 6L6 18",
    plus: "M12 5v14M5 12h14",
    chevron: "M6 9l6 6 6-6",
    edit: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
    lock: "M6 11h12v10H6zM8.5 11V7.5a3.5 3.5 0 0 1 7 0V11",
    alert: "M12 3l10 18H2zM12 10v5M12 18h.01",
    external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  };
  const ROLE_ICONS = {
    CITIZEN_PUBLIC: "M12 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM4 21c0-4 3.6-6 8-6s8 2 8 6",
    BUREAUCRACY_OFFICIALS: "M3 21h18M5 21v-9M10 21v-9M14 21v-9M19 21v-9M3 10l9-6 9 6z",
    CONSULTANTS_ADVISORY: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z",
    STUDENTS_EDUCATION: "M2 9l10-5 10 5-10 5zM6 11v5c3 2.5 9 2.5 12 0v-5M22 9v6",
    COMMERCIAL_VENDOR: "M3 8h18v12H3zM9 8V5h6v3M3 13h18",
    BANKING_FINANCE: "M2 7h20v10H2zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5zM6 12h.01M18 12h.01",
  };
  const TOPIC_ICONS = {
    WELFARE_AND_SUBSIDY: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z",
    FUND_SANCTION_AND_BUDGET: "M6 3h12M6 8h12M14 21L6 13h3c3.5 0 6-2 6-5s-2.5-5-6-5",
    INFRASTRUCTURE_PROJECT: "M5 20L9 4M19 20L15 4M12 5v2M12 11v2M12 17v2",
    RECRUITMENT_AND_VACANCY: "M10 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM3 21c0-4 3-6 7-6s7 2 7 6M19 8v6M16 11h6",
    TRANSFER_AND_POSTING: "M4 8h14l-4-4M20 16H6l4 4",
    SERVICE_RULES_AND_CADRE: "M4 4h6a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4zM20 4h-6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z",
    TENDER_AND_PROCUREMENT: "M9 3h6v3H9zM7 4H5v17h14V4h-2M9 12h6M9 16h4",
    POLICY_AND_REGULATION: "M12 3v18M7 21h10M4 7h16M7 7l-3 7a3 3 0 0 0 6 0zM17 7l-3 7a3 3 0 0 0 6 0z",
    COMMITTEE_AND_INQUIRY: "M9 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM2 21c0-3.5 3-5.5 7-5.5s7 2 7 5.5M16 4.5a4 4 0 0 1 0 7M18 15.5c2.4.6 4 2.4 4 5.5",
    BANKING_AND_FINANCE: "M2 7h20v10H2zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5zM6 12h.01M18 12h.01",
    GENERAL_ADMINISTRATIVE: "M4 21V4h11v17M15 9h5v12M2 21h20M8 8h3M8 12h3M8 16h3",
  };

  const TOPICS = [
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
  const TOPIC_NAME = Object.fromEntries(TOPICS);

  // Roles: each sets departments, topics, audiences and beneficiaries (same presets as before the redesign).
  const ROLES = [
    { id: "CITIZEN_PUBLIC", name: "Citizen or farmer", desc: "Farm and welfare schemes, public services", est: "4–8",
      departments: [1, 46, 45, 20, 27, 26, 22], intents: ["WELFARE_AND_SUBSIDY", "FUND_SANCTION_AND_BUDGET", "POLICY_AND_REGULATION"],
      audiences: ["CITIZEN_PUBLIC"], beneficiaries: ["FARMERS", "WOMEN_AND_CHILDREN", "GENERAL_PUBLIC"],
      sample: { summary: "Administrative approval for upgrading rural roads in Buldana district under phase 3 of the Chief Minister’s Rural Road Scheme.", title: "मुख्यमंत्री ग्रामसडक योजना टप्पा-३ अंतर्गत बुलढाणा जिल्ह्यातील रस्त्यांच्या दर्जोन्नतीस प्रशासकीय मान्यता देणेबाबत", dept: "Rural Development", date: "04-12-2026", code: "202612041048238320" } },
    { id: "BUREAUCRACY_OFFICIALS", name: "Government official", desc: "Service rules, transfers, cadre", est: "2–5",
      departments: [7, 5, 12, 16], intents: ["TRANSFER_AND_POSTING", "SERVICE_RULES_AND_CADRE", "RECRUITMENT_AND_VACANCY", "GENERAL_ADMINISTRATIVE"],
      audiences: ["BUREAUCRACY_OFFICIALS"], beneficiaries: ["GOVT_EMPLOYEES"],
      sample: { summary: "Transfer of Inspection Officer (Supplies), Group B (Gazetted), with immediate effect.", title: "निरीक्षण अधिकारी (पुरवठा), गट-ब (राजपत्रित) यांची बदली", dept: "Food, Civil Supplies and Consumer Protection", date: "04-12-2026", code: "202612041810458306" } },
    { id: "CONSULTANTS_ADVISORY", name: "Consultant or adviser", desc: "Policy, regulation, committees", est: "2–5",
      departments: [16, 7, 5, 18, 25, 11, 8], intents: ["COMMITTEE_AND_INQUIRY", "POLICY_AND_REGULATION", "TENDER_AND_PROCUREMENT", "GENERAL_ADMINISTRATIVE"],
      audiences: ["BUREAUCRACY_OFFICIALS", "COMMERCIAL_VENDOR"], beneficiaries: [],
      sample: { summary: "Special Investigation Team set up to inquire into illegal transactions at a scheduled bank.", title: "शेड्युल्ड बँकेतील बेकायदेशीर व्यवहारांच्या चौकशीसाठी विशेष तपास पथक", dept: "Revenue", date: "07-12-2026", code: "202612071118176248" } },
    { id: "STUDENTS_EDUCATION", name: "Student or teacher", desc: "Education, recruitment, scholarships", est: "3–6",
      departments: [21, 49, 42, 8, 24, 14, 3, 34], intents: ["RECRUITMENT_AND_VACANCY", "WELFARE_AND_SUBSIDY", "POLICY_AND_REGULATION"],
      audiences: [], beneficiaries: ["STUDENTS_AND_YOUTH"],
      sample: { summary: "Budget approval for building the Government ITI at Dhule.", title: "शासकीय औद्योगिक प्रशिक्षण संस्था, धुळे इमारत बांधकामास अंदाजपत्रकीय मान्यता", dept: "Skill Development and Entrepreneurship", date: "04-12-2026", code: "202612041158591703" } },
    { id: "COMMERCIAL_VENDOR", name: "Contractor or business", desc: "Tenders, works, procurement", est: "5–10",
      departments: [18, 25, 10, 52, 53, 54, 8, 9, 27], intents: ["TENDER_AND_PROCUREMENT", "INFRASTRUCTURE_PROJECT", "FUND_SANCTION_AND_BUDGET"],
      audiences: ["COMMERCIAL_VENDOR"], beneficiaries: [],
      sample: { summary: "Funds for notified urban services and amenities in urban local bodies.", title: "नागरी स्थानिक स्वराज्य संस्थांच्या क्षेत्रातील अधिसूचित नागरी सेवा व सुविधांसाठी निधी उपलब्ध करून देण्याबाबत", dept: "Planning", date: "07-12-2026", code: "202612071153183116" } },
    { id: "BANKING_FINANCE", name: "Banking and finance", desc: "Budgets, sanctions, loans", est: "3–7",
      departments: [5, 2, 47, 56, 16, 12], intents: ["BANKING_AND_FINANCE", "FUND_SANCTION_AND_BUDGET", "POLICY_AND_REGULATION"],
      audiences: [], beneficiaries: [],
      sample: { summary: "Funds for notified urban services and amenities in urban local bodies.", title: "नागरी स्थानिक स्वराज्य संस्थांच्या क्षेत्रातील अधिसूचित नागरी सेवा व सुविधांसाठी निधी उपलब्ध करून देण्याबाबत", dept: "Planning", date: "07-12-2026", code: "202612071153183116" } },
  ];
  const ROLE_BY_ID = Object.fromEntries(ROLES.map((r) => [r.id, r]));
  // Roles from before the redesign that have no card any more; kept if a profile has them.
  const LEGACY_ROLES = { POLITICAL_LEADERSHIP: { audiences: ["POLITICAL_LEADERSHIP", "CITIZEN_PUBLIC", "BUREAUCRACY_OFFICIALS"], beneficiaries: [] } };

  const DEPARTMENTS = [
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
  ].map(([code, name, mr]) => ({ code, name, mr }));
  const DEPT_BY_CODE = Object.fromEntries(DEPARTMENTS.map((d) => [d.code, d]));
  const deptName = (code) => (DEPT_BY_CODE[code] ? DEPT_BY_CODE[code].name : "Other department");

  const DIVISIONS = {
    Konkan: ["Mumbai City", "Mumbai Suburban", "Thane", "Palghar", "Raigad", "Ratnagiri", "Sindhudurg"],
    Pune: ["Pune", "Satara", "Sangli", "Kolhapur", "Solapur"],
    Nashik: ["Nashik", "Ahmednagar", "Dhule", "Nandurbar", "Jalgaon"],
    "Chhatrapati Sambhajinagar": ["Chhatrapati Sambhajinagar", "Jalna", "Beed", "Dharashiv", "Latur", "Nanded", "Parbhani", "Hingoli"],
    Amravati: ["Amravati", "Akola", "Washim", "Buldhana", "Yavatmal"],
    Nagpur: ["Nagpur", "Wardha", "Bhandara", "Gondia", "Chandrapur", "Gadchiroli"],
  };
  const DIVISION_OF = {};
  Object.entries(DIVISIONS).forEach(([div, list]) => list.forEach((d) => { DIVISION_OF[d] = div; }));

  const HOW_STEPS = [
    ["Your alerts are on", "Your profile is active and not paused. If you chose to skip corrigendums, typo fixes and date extensions stop here.", "An original GR, not a corrigendum, so it carries on."],
    ["Department", "A strict filter. A GR from a department you did not choose never reaches you, whatever else matches.", "Only people who chose Industry, Energy and Labour carry on."],
    ["Action type", "The kind of decision: funds, welfare, tenders, transfers and so on. If you narrowed a department to some action types, only those pass; otherwise your topics apply.", "Welfare and subsidies. People who chose only transfers for this department stop here."],
    ["Who it is for", "Public schemes go to citizens; service rules and postings go to officials. Your role decides which you get.", "For citizens and workers, so officials-only profiles stop here."],
    ["Place", "Statewide GRs reach everyone. A GR for one district or division reaches only people who chose it.", "Pune district only, so it reaches people who chose Pune."],
  ];
  const HOW_CASES = [
    ["Sent", "ok", "Mine worker in Pune", "Industry, Energy and Labour; welfare and subsidies; Pune", "Passes all five checks."],
    ["Not sent: stopped at check 2", "neutral", "Contractor in Nashik", "Public Works, tenders", "The GR is from Industry, Energy and Labour, a department this person did not choose."],
    ["Not sent: stopped at check 3", "neutral", "Official in the mining directorate", "Industry, Energy and Labour, transfers only", "Right department, but this person asked for transfers and postings only."],
  ];

  // ---------------------------------------------------------------- helpers
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function svg(path, size, extra) {
    return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra || ""}><path d="${path}"></path></svg>`;
  }
  const icon = (name, size = 16) => svg(ICONS[name] || "", size);
  function hydrateIcons(root) {
    (root || document).querySelectorAll("i[data-icon]").forEach((el) => {
      const size = Number(el.dataset.size) || 16;
      const tmp = document.createElement("span");
      tmp.innerHTML = icon(el.dataset.icon, size);
      const node = tmp.firstChild;
      if (el.getAttribute("style")) node.setAttribute("style", el.getAttribute("style"));
      el.replaceWith(node);
    });
  }
  const digits10 = (v) => String(v || "").replace(/\D/g, "").slice(-10);
  const mask = (p10) => `+91 ${p10.slice(0, 2)}XXX XX${p10.slice(-3)}`;
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function grDate(ddmmyyyy) {
    const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(ddmmyyyy || ""));
    return m ? `${Number(m[1])} ${MONTHS[Number(m[2]) - 1]} ${m[3]}` : String(ddmmyyyy || "");
  }
  function clock(d) {
    return d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  }
  function listText(items) {
    if (items.length <= 1) return items.join("");
    return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  }

  let toastTimer = null;
  function toast(text) {
    const t = $("toast");
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
  }
  function showError(el, text) {
    el.textContent = text || "";
    el.hidden = !text;
  }
  function busy(btn, on) {
    btn.disabled = on;
    btn.setAttribute("aria-busy", on ? "true" : "false");
  }
  function confirmDialog(title, text, okLabel) {
    const dlg = $("confirm-dialog");
    $("dlg-title").textContent = title;
    $("dlg-text").textContent = text;
    $("dlg-ok").textContent = okLabel;
    $("dlg-ok").className = "btn btn-primary" + (/delete/i.test(okLabel) ? " btn-danger" : "");
    return new Promise((resolve) => {
      const done = (v) => { dlg.close(); $("dlg-ok").onclick = $("dlg-cancel").onclick = null; resolve(v); };
      $("dlg-ok").onclick = () => done(true);
      $("dlg-cancel").onclick = () => done(false);
      dlg.oncancel = () => done(false);
      dlg.showModal();
    });
  }

  // ---------------------------------------------------------------- session + API
  const SESSION_KEY = "ms_session";
  const SIGNUP_KEY = "ms_signup";
  let session = null;
  try { session = JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch { session = null; }
  localStorage.removeItem("maha_gr_user"); // pre-redesign session (birth-year sign-in)

  function saveSession(s) {
    session = s;
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
    renderHeader();
  }
  function pendingSignup() {
    try { return JSON.parse(sessionStorage.getItem(SIGNUP_KEY) || "null"); } catch { return null; }
  }
  function setPendingSignup(v) {
    if (v) sessionStorage.setItem(SIGNUP_KEY, JSON.stringify(v));
    else sessionStorage.removeItem(SIGNUP_KEY);
  }

  class ApiError extends Error {
    constructor(status, data) {
      super((data && data.error) || "Something went wrong. Please try again.");
      this.status = status;
      this.data = data || {};
    }
  }
  async function api(path, { method = "GET", body, auth = false } = {}) {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (auth && session) headers.Authorization = `Bearer ${session.token}`;
    let res;
    try {
      res = await fetch(apiUrl(path), { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new ApiError(0, { error: "No connection. Check your internet and try again." });
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && auth) {
      saveSession(null);
      toast("Please sign in again.");
      go("#/sign-in");
    }
    if (!res.ok) throw new ApiError(res.status, data);
    return data;
  }

  // ---------------------------------------------------------------- header + routing
  function renderHeader() {
    const signedIn = Boolean(session);
    $("nav-signin").hidden = signedIn;
    $("nav-my").hidden = !signedIn;
    $("nav-signout").hidden = !signedIn;
    const who = $("who");
    if (signedIn && session.user) {
      who.textContent = session.user.first_name ? `Signed in as ${session.user.first_name}` : "Signed in";
      who.hidden = false;
    } else {
      who.hidden = true;
    }
  }

  function go(hash) {
    if (location.hash === hash) route();
    else location.hash = hash;
  }

  function parseHash() {
    const raw = location.hash.replace(/^#/, "") || "/";
    const [path, query] = raw.split("?");
    return { path: path.replace(/\/+$/, "") || "/", params: new URLSearchParams(query || "") };
  }

  const VIEWS = {
    "/": "home",
    "/choose": "choose",
    "/sign-in": "sign-in",
    "/my-alerts": "my-alerts",
    "/translate": "translate",
    "/how": "how",
  };
  const TITLES = {
    home: "MahaSandesh: Maharashtra GR alerts on WhatsApp",
    choose: "Choose your alerts · MahaSandesh",
    "sign-in": "Sign in · MahaSandesh",
    "my-alerts": "My alerts · MahaSandesh",
    translate: "Read a GR in English · MahaSandesh",
    how: "How matching works · MahaSandesh",
  };
  let currentView = null;

  function route() {
    const { path, params } = parseHash();
    let view = VIEWS[path];
    if (path === "/latest") view = "home";
    if (!view) { go("#/"); return; }
    if (view === "my-alerts" && !session) { go("#/sign-in"); return; }
    if (view === "choose" && !session && !pendingSignup()) { go("#/"); return; }
    if (view === "sign-in" && session) { go("#/my-alerts"); return; }

    document.querySelectorAll("[data-view]").forEach((el) => { el.hidden = el.dataset.view !== view; });
    document.querySelectorAll("[data-nav]").forEach((a) => {
      if (a.dataset.nav === view) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    document.title = TITLES[view];
    const changed = currentView !== view;
    currentView = view;
    if (changed) {
      window.scrollTo(0, 0);
      $("main").focus({ preventScroll: true });
    }
    ({ home: enterHome, choose: enterChoose, "sign-in": enterSignIn, "my-alerts": enterMyAlerts, translate: () => enterTranslate(params), how: enterHow })[view]();
    if (path === "/latest") $("latest").scrollIntoView();
  }

  // ---------------------------------------------------------------- Home
  let grLimit = 20;
  let grDept = "";
  let homeReady = false;

  function enterHome() {
    if (!homeReady) {
      homeReady = true;
      const sel = $("gr-dept");
      [...DEPARTMENTS].sort((a, b) => a.name.localeCompare(b.name)).forEach((d) => {
        const o = document.createElement("option");
        o.value = d.code;
        o.textContent = d.name;
        sel.appendChild(o);
      });
      sel.addEventListener("change", () => { grDept = sel.value; grLimit = 20; loadGrs(); });
      $("gr-more").addEventListener("click", () => { grLimit = Math.min(100, grLimit + 20); loadGrs(); });
      loadGrs();
    }
    const p = pendingSignup();
    if (p && !$("su-phone").value) {
      $("su-phone").value = p.phone;
      $("su-first").value = p.first_name || "";
      $("su-last").value = p.last_name || "";
    }
  }

  async function loadGrs() {
    const rows = $("gr-rows");
    $("gr-status").textContent = "";
    if (!rows.children.length || rows.dataset.state !== "ok") {
      rows.innerHTML = Array.from({ length: 6 }, () => `<tr><td class="date"><div class="skeleton" style="width:80px"></div></td><td class="dept"><div class="skeleton" style="width:140px"></div></td><td class="subject"><div class="skeleton"></div><div class="skeleton" style="width:60%;margin-top:8px"></div></td><td class="read"><div class="skeleton" style="width:100px;margin-left:auto"></div></td></tr>`).join("");
    }
    try {
      const q = new URLSearchParams({ limit: String(grLimit) });
      if (grDept) q.set("departments", grDept);
      const data = await api(`/api/grs?${q}`);
      const grs = data.grs || [];
      rows.dataset.state = "ok";
      if (!grs.length) {
        rows.innerHTML = `<tr><td colspan="4" class="empty" style="text-align:center">No GRs found${grDept ? " for this department yet" : ""}.</td></tr>`;
      } else {
        rows.innerHTML = grs.map(grRow).join("");
      }
      $("gr-more").hidden = grs.length < grLimit || grLimit >= 100;
    } catch (err) {
      rows.dataset.state = "error";
      rows.innerHTML = `<tr><td colspan="4" class="empty" style="text-align:center">We couldn't load the latest GRs. <button type="button" class="link-btn" data-retry>Try again</button></td></tr>`;
      rows.querySelector("[data-retry]").addEventListener("click", loadGrs);
      $("gr-more").hidden = true;
    }
  }

  function grRow(g) {
    const pdf = g.pdf ? `<a href="${esc(g.pdf)}" target="_blank" rel="noopener">${icon("download")}PDF</a>` : "";
    return `<tr>
      <td class="date">${esc(grDate(g.date))}</td>
      <td class="dept"><span class="chip">${esc(deptName(g.department))}</span></td>
      <td class="subject">${esc(g.title)}<div class="gr-code">GR ${esc(g.code)}</div></td>
      <td class="read">${pdf}<a href="#/translate?code=${encodeURIComponent(g.code)}">${icon("translate")}English</a></td>
    </tr>`;
  }

  async function onSignupSubmit(e) {
    e.preventDefault();
    const err = $("su-error");
    const phone = digits10($("su-phone").value);
    const first = $("su-first").value.trim();
    const last = $("su-last").value.trim();
    if (phone.length !== 10) return showError(err, "Enter your 10-digit WhatsApp mobile number.");
    if (!first) return showError(err, "Enter your first name.");
    if (!$("su-consent").checked) return showError(err, "Tick the box to agree to receive alerts on WhatsApp and SMS.");
    showError(err, "");
    const btn = $("su-submit");
    busy(btn, true);
    try {
      const data = await api("/api/auth/request-code", { method: "POST", body: { phone, purpose: "signup", first_name: first, last_name: last, messaging_consent: true } });
      setPendingSignup({ phone, first_name: first, last_name: last, sent_to: data.sent_to, sent_at: Date.now(), resend_in: data.resend_in || 60 });
      choiceState = null; // fresh choices for a new profile
      go("#/choose");
    } catch (ex) {
      if (ex.data.code === "exists") {
        showError(err, "");
        err.innerHTML = `This number already has an alert profile. <a href="#/sign-in">Sign in to change it</a>.`;
        err.hidden = false;
      } else if (ex.data.code === "too_soon") {
        // A code was sent a moment ago: carry on to step 2 with it.
        setPendingSignup({ phone, first_name: first, last_name: last, sent_to: mask(phone), sent_at: Date.now(), resend_in: ex.data.resend_in || 60 });
        go("#/choose");
      } else {
        showError(err, ex.message);
      }
    } finally {
      busy(btn, false);
    }
  }

  // ---------------------------------------------------------------- Choose alerts
  // choiceState: { roles:Set, topics:Set, depts:number[], deptIntents:{code:string[]}, districts:Set, skip, div, open }
  let choiceState = null;
  let chooseReady = false;

  function stateFromUser(u) {
    const presets = (u.selected_presets && u.selected_presets.length ? u.selected_presets : [u.role_preset])
      .filter((p) => p && p !== "CUSTOM" && p !== "ALL_RESOLUTIONS");
    const deptIntents = {};
    Object.entries(u.department_intents || {}).forEach(([k, v]) => {
      if (Array.isArray(v) && v.length) deptIntents[k] = v.filter((i) => TOPIC_NAME[i]);
    });
    return {
      roles: new Set(presets),
      topics: new Set((u.preferred_intents || []).filter((i) => TOPIC_NAME[i])),
      depts: (u.preferred_departments || []).map(Number).filter((c) => DEPT_BY_CODE[c]),
      deptIntents,
      districts: new Set(u.preferred_districts || []),
      skip: u.exclude_amendments !== false,
      div: "Pune",
      open: null,
    };
  }
  function freshState() {
    const s = { roles: new Set(), topics: new Set(), depts: [], deptIntents: {}, districts: new Set(), skip: true, div: "Pune", open: null };
    addRole(s, "CITIZEN_PUBLIC");
    return s;
  }
  function addRole(s, id) {
    const r = ROLE_BY_ID[id];
    if (!r) return;
    s.roles.add(id);
    r.intents.forEach((i) => s.topics.add(i));
    r.departments.forEach((c) => { if (!s.depts.includes(c)) s.depts.push(c); });
  }
  function removeRole(s, id) {
    const r = ROLE_BY_ID[id];
    s.roles.delete(id);
    if (!r) return;
    const keepD = new Set();
    const keepT = new Set();
    s.roles.forEach((o) => { const x = ROLE_BY_ID[o]; if (x) { x.departments.forEach((c) => keepD.add(c)); x.intents.forEach((i) => keepT.add(i)); } });
    // Take away what only this role added; anything the person picked by hand from search stays if another role has it.
    s.depts = s.depts.filter((c) => !r.departments.includes(c) || keepD.has(c));
    r.intents.forEach((i) => { if (!keepT.has(i)) s.topics.delete(i); });
  }

  function enterChoose() {
    if (!chooseReady) { chooseReady = true; bindChoose(); }
    const pending = pendingSignup();
    const signup = !session && pending;
    $("confirm-block").hidden = !signup;
    $("choose-title").textContent = signup ? "Choose your alerts" : "Change your alerts";
    $("save-choices").querySelector("span").textContent = signup ? "Save and start alerts" : "Save changes";
    $("choose-back").setAttribute("href", signup ? "#/" : "#/my-alerts");
    showError($("save-error"), "");
    if (signup) {
      $("su-sent-to").textContent = pending.sent_to || mask(pending.phone);
      $("su-confirmed").hidden = true;
      $("su-code").disabled = false;
      $("su-verify").hidden = false;
      startResendTimer("su", pending.sent_at, pending.resend_in || 60);
      if (!choiceState) choiceState = freshState();
    } else if (session) {
      choiceState = stateFromUser(session.user || {});
      if (!choiceState.depts.length) { const keep = choiceState; choiceState = freshState(); choiceState.districts = keep.districts; choiceState.skip = keep.skip; }
      refreshMe(); // pick up admin changes; re-renders if the profile changed
    }
    renderChoose();
  }

  function bindChoose() {
    $("su-verify").addEventListener("click", verifySignupCode);
    $("su-code").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); verifySignupCode(); } });
    $("su-resend").addEventListener("click", resendSignupCode);
    $("dept-search").addEventListener("input", renderDeptResults);
    $("dept-all").addEventListener("click", () => { choiceState.depts = DEPARTMENTS.map((d) => d.code); renderChoose(); });
    $("dept-clear").addEventListener("click", () => { choiceState.depts = []; choiceState.open = null; renderChoose(); });
    $("div-all").addEventListener("click", () => { DIVISIONS[choiceState.div].forEach((d) => choiceState.districts.add(d)); renderChoose(); });
    $("dist-clear").addEventListener("click", () => { choiceState.districts.clear(); renderChoose(); });
    $("skip-amend").addEventListener("change", (e) => { choiceState.skip = e.target.checked; renderEstimate(); });
    $("save-choices").addEventListener("click", saveChoices);

    // Delegated clicks for the generated lists
    $("roles").addEventListener("click", (e) => {
      const b = e.target.closest("[data-role]");
      if (!b) return;
      const id = b.dataset.role;
      if (choiceState.roles.has(id)) removeRole(choiceState, id); else addRole(choiceState, id);
      renderChoose();
    });
    $("topics").addEventListener("click", (e) => {
      const b = e.target.closest("[data-topic]");
      if (!b) return;
      const id = b.dataset.topic;
      if (choiceState.topics.has(id)) choiceState.topics.delete(id); else choiceState.topics.add(id);
      renderChoose();
    });
    $("dept-list").addEventListener("click", (e) => {
      const t = e.target.closest("[data-act]");
      if (!t) return;
      const code = Number(t.dataset.code);
      if (t.dataset.act === "open") {
        choiceState.open = choiceState.open === code ? null : code;
      } else if (t.dataset.act === "remove") {
        choiceState.depts = choiceState.depts.filter((c) => c !== code);
        delete choiceState.deptIntents[code];
        if (choiceState.open === code) choiceState.open = null;
      } else if (t.dataset.act === "follow") {
        delete choiceState.deptIntents[code];
      } else if (t.dataset.act === "all") {
        choiceState.deptIntents[code] = TOPICS.map(([id]) => id);
      } else {
        return;
      }
      renderChoose();
    });
    $("dept-list").addEventListener("change", (e) => {
      const cb = e.target.closest("input[data-intent]");
      if (!cb) return;
      const code = Number(cb.dataset.code);
      const current = new Set(effectiveIntents(code));
      if (cb.checked) current.add(cb.dataset.intent); else current.delete(cb.dataset.intent);
      choiceState.deptIntents[code] = TOPICS.map(([id]) => id).filter((id) => current.has(id));
      renderChoose();
    });
    $("dept-results").addEventListener("click", (e) => {
      const b = e.target.closest("[data-add]");
      if (!b) return;
      const code = Number(b.dataset.add);
      if (!choiceState.depts.includes(code)) choiceState.depts.push(code);
      $("dept-search").value = "";
      renderChoose();
      $("dept-search").focus();
    });
    $("divisions").addEventListener("click", (e) => {
      const b = e.target.closest("[data-div]");
      if (!b) return;
      choiceState.div = b.dataset.div;
      renderChoose();
    });
    $("districts").addEventListener("click", (e) => {
      const b = e.target.closest("[data-district]");
      if (!b) return;
      const d = b.dataset.district;
      if (choiceState.districts.has(d)) choiceState.districts.delete(d); else choiceState.districts.add(d);
      renderChoose();
    });
  }

  // Action types that apply to a department: its own list, else the topics, else all.
  function effectiveIntents(code) {
    const own = choiceState.deptIntents[code];
    if (Array.isArray(own) && own.length) return own;
    if (choiceState.topics.size) return [...choiceState.topics];
    return TOPICS.map(([id]) => id);
  }

  function renderChoose() {
    const s = choiceState;
    $("roles").innerHTML = ROLES.map((r) => {
      const on = s.roles.has(r.id);
      return `<button type="button" class="role" data-role="${r.id}" aria-pressed="${on}">
        <span class="role-tile">${svg(ROLE_ICONS[r.id], 18)}</span>
        <span class="role-name">${esc(r.name)}</span>
        <span class="role-desc">${esc(r.desc)}</span>
        <span class="role-est">About ${r.est} alerts a week</span>
      </button>`;
    }).join("");

    $("topics").innerHTML = TOPICS.map(([id, name]) =>
      `<button type="button" class="toggle" data-topic="${id}" aria-pressed="${s.topics.has(id)}">${svg(TOPIC_ICONS[id], 16)}${esc(name)}</button>`).join("");

    $("dept-count").textContent = `${s.depts.length} of ${DEPARTMENTS.length} chosen`;
    const list = $("dept-list");
    if (!s.depts.length) {
      list.innerHTML = `<div class="empty">No departments yet. Search above, pick a role, or select all.</div>`;
    } else {
      list.innerHTML = s.depts.map((code) => {
        const d = DEPT_BY_CODE[code];
        const open = s.open === code;
        const own = s.deptIntents[code];
        const eff = new Set(effectiveIntents(code));
        let summary;
        if (Array.isArray(own) && own.length) summary = own.length === TOPICS.length ? "All action types" : `${own.length} of ${TOPICS.length} action types`;
        else summary = s.topics.size ? "Follows your topics" : "All action types";
        const drawer = open ? `<div class="dept-drawer">
            <span class="tiny muted">Only these action types from ${esc(d.name)} will reach you.${Array.isArray(own) && own.length ? "" : " Ticking or unticking one sets this department's own list."}</span>
            <div class="intent-grid">${TOPICS.map(([id, name]) => `<label><input type="checkbox" data-code="${code}" data-intent="${id}" ${eff.has(id) ? "checked" : ""}>${esc(name)}</label>`).join("")}</div>
            <div class="actions" style="gap:8px">
              <button type="button" class="btn btn-sm" data-act="all" data-code="${code}">Tick all</button>
              ${Array.isArray(own) && own.length ? `<button type="button" class="btn btn-sm" data-act="follow" data-code="${code}">Use my topics instead</button>` : ""}
            </div>
          </div>` : "";
        return `<div class="dept-row${open ? " open" : ""}">
          <div class="dept-main">
            <span class="dept-name"><b>${esc(d.name)}</b><span lang="mr">${esc(d.mr)}</span></span>
            <span class="dept-sum">${esc(summary)}</span>
            <button type="button" class="btn btn-sm" data-act="open" data-code="${code}" aria-expanded="${open}">${icon("chevron")}Action types</button>
            <button type="button" class="btn btn-sm btn-icon" data-act="remove" data-code="${code}" aria-label="Remove ${esc(d.name)}">${icon("x")}</button>
          </div>${drawer}
        </div>`;
      }).join("");
    }
    renderDeptResults();

    $("divisions").innerHTML = Object.keys(DIVISIONS).map((name) => {
      const n = DIVISIONS[name].filter((d) => s.districts.has(d)).length;
      return `<button type="button" class="toggle" role="tab" data-div="${esc(name)}" aria-selected="${name === s.div}">${esc(name)}${n ? `<span class="count-dot">${n}</span>` : ""}</button>`;
    }).join("");
    $("div-name").textContent = `${s.div} division`;
    $("districts").innerHTML = DIVISIONS[s.div].map((d) =>
      `<button type="button" class="district" data-district="${esc(d)}" aria-pressed="${s.districts.has(d)}">${esc(d)}</button>`).join("");
    const chosen = [...s.districts];
    $("dist-chosen").textContent = chosen.length ? chosen.join(", ") : "None yet: statewide GRs only";
    $("skip-amend").checked = s.skip;
    renderEstimate();
    renderPreview();
  }

  function renderDeptResults() {
    const box = $("dept-results");
    const q = $("dept-search").value.trim().toLowerCase();
    if (!q) { box.hidden = true; box.innerHTML = ""; return; }
    const hits = DEPARTMENTS.filter((d) => !choiceState.depts.includes(d.code) && (d.name.toLowerCase().includes(q) || d.mr.includes(q)));
    box.hidden = false;
    box.innerHTML = hits.length
      ? hits.map((d) => `<button type="button" class="result" data-add="${d.code}"><span class="dept-name"><b>${esc(d.name)}</b><span lang="mr">${esc(d.mr)}</span></span><span class="add">${icon("plus")}Add</span></button>`).join("")
      : `<div class="empty">No other department matches “${esc(q)}”.</div>`;
  }

  // Illustrative estimate (same formula as the design); not from real match counts yet.
  function estimate(s) {
    const nRoles = s.roles.size;
    const nTopics = s.topics.size;
    const nDist = s.districts.size;
    const deptBoost = Math.max(0, Math.round((s.depts.length - 6) / 4));
    const lo = Math.max(1, nRoles * 2 + Math.round(nTopics / 2) + nDist * 2 + deptBoost - (s.skip ? 1 : 0));
    const hi = lo + 3 + nRoles;
    const band = hi <= 8 ? 1 : hi <= 18 ? 2 : 3;
    return { lo, hi, band };
  }
  function renderEstimate() {
    const e = estimate(choiceState);
    $("est-range").textContent = `${e.lo}–${e.hi}`;
    const label = ["", "Very focused", "Balanced", "High volume"][e.band];
    const meter = $("est-meter");
    meter.setAttribute("aria-label", label);
    [...meter.children].forEach((sp, i) => sp.classList.toggle("on", i < e.band));
    $("est-note").textContent = e.band === 1
      ? "Very focused. You will hear only about GRs close to your work."
      : e.band === 2 ? "Balanced. Each extra district adds about 2 alerts a week."
      : "High volume. Remove a role, topic or district to get fewer messages.";
  }
  function renderPreview() {
    const s = choiceState;
    const first = [...s.roles].map((id) => ROLE_BY_ID[id]).find(Boolean) || ROLES[0];
    const sm = first.sample;
    $("wa-head").textContent = s.skip ? "NEW GOVERNMENT RESOLUTION" : "NEW GOVERNMENT RESOLUTION (corrigendums included)";
    $("wa-summary").textContent = sm.summary;
    $("wa-title").textContent = sm.title;
    $("wa-dept").textContent = sm.dept;
    $("wa-date").textContent = sm.date;
    $("wa-code").textContent = sm.code;
  }

  let resendTimers = {};
  function startResendTimer(prefix, sentAt, seconds) {
    clearInterval(resendTimers[prefix]);
    const btn = $(`${prefix}-resend`);
    const wait = $(`${prefix}-resend-wait`);
    const tick = () => {
      const left = Math.ceil((sentAt + seconds * 1000 - Date.now()) / 1000);
      if (left > 0) {
        btn.disabled = true;
        wait.textContent = `in 0:${String(left).padStart(2, "0")}`;
      } else {
        btn.disabled = false;
        wait.textContent = "";
        clearInterval(resendTimers[prefix]);
      }
    };
    tick();
    resendTimers[prefix] = setInterval(tick, 1000);
  }

  async function verifySignupCode() {
    const p = pendingSignup();
    if (!p) { go("#/"); return; }
    const code = $("su-code").value.replace(/\D/g, "");
    const msg = $("su-code-msg");
    if (code.length !== 6) { $("su-code").setAttribute("aria-invalid", "true"); return showError(msg, "Enter the 6-digit code from WhatsApp."); }
    const btn = $("su-verify");
    busy(btn, true);
    try {
      const data = await api("/api/auth/verify-code", { method: "POST", body: { phone: p.phone, code } });
      setPendingSignup(null);
      saveSession({ token: data.token, user: data.user });
      $("su-code").removeAttribute("aria-invalid");
      showError(msg, "");
      $("su-confirmed").hidden = false;
      $("su-code").disabled = true;
      $("su-verify").hidden = true;
      clearInterval(resendTimers.su);
      $("su-resend").disabled = true;
      $("su-resend-wait").textContent = "";
      toast("Number confirmed. Now save your choices to start alerts.");
      $("save-choices").focus();
    } catch (ex) {
      $("su-code").setAttribute("aria-invalid", "true");
      if (ex.data.code === "locked") {
        setPendingSignup(null);
        showLocked(ex.data.locked_until);
        go("#/sign-in");
        return;
      }
      showError(msg, ex.message);
    } finally {
      busy(btn, false);
    }
  }

  async function resendSignupCode() {
    const p = pendingSignup();
    if (!p) return;
    const msg = $("su-code-msg");
    try {
      const data = await api("/api/auth/request-code", { method: "POST", body: { phone: p.phone, purpose: "signup", first_name: p.first_name, last_name: p.last_name, messaging_consent: true } });
      setPendingSignup({ ...p, sent_at: Date.now(), resend_in: data.resend_in || 60 });
      startResendTimer("su", Date.now(), data.resend_in || 60);
      showError(msg, "");
      toast("A new code is on its way on WhatsApp.");
    } catch (ex) {
      showError(msg, ex.message);
    }
  }

  async function saveChoices() {
    const s = choiceState;
    const err = $("save-error");
    if (!session) {
      showError(err, "Confirm your number with the WhatsApp code first.");
      $("su-code").focus();
      return;
    }
    if (!s.depts.length) {
      showError($("dept-error"), "Choose at least one department.");
      $("dept-block").scrollIntoView({ behavior: "smooth", block: "start" });
      $("dept-search").focus({ preventScroll: true });
      return;
    }
    showError($("dept-error"), "");
    showError(err, "");

    const audiences = new Set();
    const beneficiaries = new Set();
    s.roles.forEach((id) => {
      const r = ROLE_BY_ID[id] || LEGACY_ROLES[id];
      if (r) { r.audiences.forEach((a) => audiences.add(a)); r.beneficiaries.forEach((b) => beneficiaries.add(b)); }
    });
    const deptIntents = {};
    s.depts.forEach((c) => { const own = s.deptIntents[c]; if (Array.isArray(own) && own.length) deptIntents[String(c)] = own; });
    const divisions = new Set([...s.districts].map((d) => DIVISION_OF[d]).filter(Boolean));
    const roles = [...s.roles];
    const body = {
      role_preset: roles.length === 1 ? roles[0] : "CUSTOM",
      preferred_departments: s.depts,
      preferred_intents: [...s.topics],
      department_intents: deptIntents,
      preferred_audiences: [...audiences],
      preferred_beneficiaries: [...beneficiaries],
      preferred_districts: [...s.districts],
      preferred_divisions: [...divisions],
      exclude_amendments: s.skip,
      interests: { selected_presets: roles, department_intents: deptIntents },
    };
    const btn = $("save-choices");
    busy(btn, true);
    try {
      const data = await api("/api/preferences", { method: "POST", auth: true, body });
      saveSession({ ...session, user: data.user });
      toast("Saved. Your alerts follow these choices from now on.");
      go("#/my-alerts");
    } catch (ex) {
      if (ex.status !== 401) showError(err, ex.message);
    } finally {
      busy(btn, false);
    }
  }

  // ---------------------------------------------------------------- Sign in
  let signInPhone = "";
  let signInReady = false;

  function showLocked(untilIso) {
    const until = untilIso ? new Date(untilIso) : new Date(Date.now() + 15 * 60 * 1000);
    $("si-locked-text").textContent = `Sign-in paused until ${clock(until)}. Your alerts keep arriving as usual.`;
    sessionStorage.setItem("ms_locked", JSON.stringify({ until: until.getTime() }));
  }
  function siStep(which) {
    $("si-step1").hidden = which !== 1;
    $("si-step2").hidden = which !== 2;
    $("si-locked").hidden = which !== 3;
  }

  function enterSignIn() {
    if (!signInReady) {
      signInReady = true;
      $("si-form").addEventListener("submit", requestSignInCode);
      $("si-code-form").addEventListener("submit", verifySignInCode);
      $("si-change").addEventListener("click", () => { siStep(1); $("si-phone").focus(); });
      $("si-resend").addEventListener("click", () => requestSignInCode(null, true));
    }
    let locked = null;
    try { locked = JSON.parse(sessionStorage.getItem("ms_locked") || "null"); } catch {}
    if (locked && locked.until > Date.now()) {
      $("si-locked-text").textContent = `Sign-in paused until ${clock(new Date(locked.until))}. Your alerts keep arriving as usual.`;
      siStep(3);
      return;
    }
    sessionStorage.removeItem("ms_locked");
    siStep(signInPhone && !$("si-step2").hidden ? 2 : 1);
  }

  async function requestSignInCode(e, isResend) {
    if (e) e.preventDefault();
    const err = isResend ? $("si-code-msg") : $("si-error");
    const phone = isResend ? signInPhone : digits10($("si-phone").value);
    if (phone.length !== 10) return showError(err, "Enter your 10-digit WhatsApp mobile number.");
    const btn = isResend ? $("si-resend") : $("si-send");
    busy(btn, true);
    try {
      const data = await api("/api/auth/request-code", { method: "POST", body: { phone, purpose: "login" } });
      signInPhone = phone;
      showError(err, "");
      $("si-sent-to").textContent = data.sent_to || mask(phone);
      $("si-code").value = "";
      $("si-code").removeAttribute("aria-invalid");
      showError($("si-code-msg"), "");
      siStep(2);
      startResendTimer("si", Date.now(), data.resend_in || 60);
      $("si-code").focus();
      if (isResend) toast("A new code is on its way on WhatsApp.");
    } catch (ex) {
      if (ex.data.code === "locked") { showLocked(ex.data.locked_until); siStep(3); return; }
      if (ex.data.code === "too_soon" && !isResend) {
        signInPhone = phone;
        $("si-sent-to").textContent = mask(phone);
        siStep(2);
        startResendTimer("si", Date.now(), ex.data.resend_in || 60);
        $("si-code").focus();
        return;
      }
      if (ex.data.code === "not_found") {
        err.innerHTML = `No alert profile uses this number. <a href="#/">Create one</a>.`;
        err.hidden = false;
        return;
      }
      showError(err, ex.message);
    } finally {
      busy(btn, false);
      if (isResend && !$("si-resend-wait").textContent) btn.disabled = false;
    }
  }

  async function verifySignInCode(e) {
    e.preventDefault();
    const code = $("si-code").value.replace(/\D/g, "");
    const msg = $("si-code-msg");
    if (code.length !== 6) { $("si-code").setAttribute("aria-invalid", "true"); return showError(msg, "Enter the 6-digit code from WhatsApp."); }
    const btn = $("si-verify");
    busy(btn, true);
    try {
      const data = await api("/api/auth/verify-code", { method: "POST", body: { phone: signInPhone, code } });
      saveSession({ token: data.token, user: data.user });
      signInPhone = "";
      siStep(1);
      $("si-phone").value = "";
      go("#/my-alerts");
    } catch (ex) {
      $("si-code").setAttribute("aria-invalid", "true");
      if (ex.data.code === "locked") { showLocked(ex.data.locked_until); siStep(3); return; }
      showError(msg, ex.message);
    } finally {
      busy(btn, false);
    }
  }

  // ---------------------------------------------------------------- My alerts
  let myReady = false;
  async function refreshMe() {
    if (!session) return;
    try {
      const data = await api("/api/me", { auth: true });
      const before = JSON.stringify(session.user);
      saveSession({ ...session, user: data.user });
      if (JSON.stringify(data.user) !== before) {
        if (currentView === "my-alerts") renderMyAlerts();
        if (currentView === "choose") { choiceState = stateFromUser(data.user); renderChoose(); }
      }
    } catch (ex) {
      if (ex.status === 404) { saveSession(null); toast("That profile no longer exists."); go("#/"); }
    }
  }

  function enterMyAlerts() {
    if (!myReady) {
      myReady = true;
      $("my-pause").addEventListener("click", togglePause);
      $("my-delete").addEventListener("click", deleteProfile);
    }
    renderMyAlerts();
    loadMyFeed();
    refreshMe();
  }

  function renderMyAlerts() {
    const u = (session && session.user) || {};
    const s = stateFromUser(u);
    const active = u.is_active !== false;
    $("my-status").innerHTML = active
      ? `<span class="status status-ok">${icon("check")}Alerts on</span>`
      : `<span class="status status-warn">${icon("pause")}Alerts paused</span>`;
    const pause = $("my-pause");
    pause.innerHTML = active ? `${icon("pause")}Pause alerts` : `${icon("play")}Resume alerts`;

    const pro = Number(u.pro_sub) === 1;
    $("st-plan").textContent = pro ? "Pro" : "Free";
    $("st-depts").textContent = `${s.depts.length} chosen`;
    $("st-place").textContent = s.districts.size ? `${s.districts.size} + statewide` : "Statewide";
    const e = estimate(s);
    $("st-est").textContent = active ? `${e.lo}–${e.hi} a week` : "None while paused";

    const roles = [...s.roles].map((id) => (ROLE_BY_ID[id] ? ROLE_BY_ID[id].name : null)).filter(Boolean);
    const depts = s.depts.map((c) => {
      const own = s.deptIntents[c];
      const n = Array.isArray(own) ? own.length : 0;
      const note = n && n < TOPICS.length ? ` (${n} of ${TOPICS.length} action types)` : "";
      return deptName(c) + note;
    });
    const rows = [
      ["I am a", roles.length ? listText(roles) : "Custom selection"],
      ["Topics", s.topics.size ? [...s.topics].map((t) => TOPIC_NAME[t]).join(", ") : "All topics"],
      ["Departments", depts.length ? depts.join(", ") : "None chosen yet. Choose at least one to get alerts."],
      ["Place", s.districts.size ? `${listText([...s.districts])}, plus all statewide GRs` : "All statewide GRs"],
      ["Corrigendums", s.skip ? "Skipped" : "Included"],
    ];
    $("my-choices").innerHTML = rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("");
    $("pro-state").innerHTML = pro ? `<span class="status status-ok">${icon("check")}Active</span>` : `<span class="badge-free">Free plan</span>`;
    $("pro-lead").textContent = pro
      ? "Pro is on for your number. We will contact you on WhatsApp as each Pro feature opens."
      : "You are on the free plan: WhatsApp alerts for your choices. Pro, coming soon, adds:";
  }

  async function loadMyFeed() {
    const feed = $("my-feed");
    const u = (session && session.user) || {};
    const depts = (u.preferred_departments || []).map(Number).filter(Boolean);
    if (!depts.length) {
      feed.innerHTML = `<li class="empty" style="display:block">Choose departments to see their latest GRs here. <a href="#/choose">Choose departments</a></li>`;
      return;
    }
    feed.innerHTML = Array.from({ length: 4 }, () => `<li><div style="flex:1"><div class="skeleton"></div><div class="skeleton" style="width:50%;margin-top:8px"></div></div></li>`).join("");
    try {
      const data = await api(`/api/grs?limit=8&departments=${depts.join(",")}`);
      const grs = data.grs || [];
      feed.innerHTML = grs.length ? grs.map((g) => `<li>
          <span class="tile" style="background:var(--navy-tint)">${icon("file", 18)}</span>
          <div style="min-width:0;flex:1">
            <div class="t">${esc(g.title)}</div>
            <div class="m">${esc(deptName(g.department))} · ${esc(grDate(g.date))} · GR ${esc(g.code)}</div>
          </div>
          <div class="acts">${g.pdf ? `<a href="${esc(g.pdf)}" target="_blank" rel="noopener">PDF</a>` : ""}<a href="#/translate?code=${encodeURIComponent(g.code)}">Read in English</a></div>
        </li>`).join("")
        : `<li class="empty" style="display:block">No GRs from your departments yet.</li>`;
    } catch {
      feed.innerHTML = `<li class="empty" style="display:block">We couldn't load the GRs. <button type="button" class="link-btn" id="feed-retry">Try again</button></li>`;
      $("feed-retry").addEventListener("click", loadMyFeed);
    }
  }

  async function togglePause() {
    const u = session.user || {};
    const active = u.is_active !== false;
    if (active) {
      const ok = await confirmDialog("Pause your alerts?", "We stop sending GR alerts until you resume. Your choices are kept.", "Pause alerts");
      if (!ok) return;
    }
    const btn = $("my-pause");
    busy(btn, true);
    try {
      const data = await api("/api/preferences", { method: "POST", auth: true, body: { is_active: !active } });
      saveSession({ ...session, user: data.user });
      renderMyAlerts();
      toast(active ? "Alerts paused." : "Alerts resumed.");
    } catch (ex) {
      if (ex.status !== 401) toast(ex.message);
    } finally {
      busy(btn, false);
    }
  }

  async function deleteProfile() {
    const ok = await confirmDialog("Delete your profile?", "This removes your number and all your choices. You will get no more alerts. This cannot be undone.", "Delete profile");
    if (!ok) return;
    try {
      await api("/api/profile", { method: "DELETE", auth: true });
      saveSession(null);
      choiceState = null;
      toast("Your profile has been deleted.");
      go("#/");
    } catch (ex) {
      if (ex.status !== 401) toast(ex.message);
    }
  }

  // ---------------------------------------------------------------- Translate
  let trReady = false;
  let trTimer = null;
  function enterTranslate(params) {
    if (!trReady) {
      trReady = true;
      $("tr-form").addEventListener("submit", (e) => { e.preventDefault(); translate(); });
    }
    const code = (params.get("code") || "").replace(/\D/g, "");
    if (code && code !== $("tr-code").dataset.last) {
      $("tr-code").value = code;
      translate();
    }
  }

  async function translate() {
    const input = $("tr-code");
    const code = input.value.replace(/\D/g, "");
    const errBox = $("tr-error");
    errBox.hidden = true;
    if (code.length !== 18) {
      $("tr-error-text").textContent = code
        ? `GR numbers have 18 digits; this one has ${code.length}. Copy it from the GR's page or PDF name on gr.maharashtra.gov.in.`
        : "Enter the 18-digit GR number.";
      errBox.hidden = false;
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    input.removeAttribute("aria-invalid");
    input.dataset.last = code;
    const btn = $("tr-go");
    busy(btn, true);
    $("tr-result").hidden = true;
    $("tr-working").hidden = false;
    const started = Date.now();
    const tick = () => {
      const s = Math.round((Date.now() - started) / 1000);
      $("tr-working-text").textContent = s < 5 ? `Fetching GR ${code}` : `Translating GR ${code}: ${s} s so far`;
    };
    tick();
    clearInterval(trTimer);
    trTimer = setInterval(tick, 1000);
    try {
      const data = await api("/api/translation/process", { method: "POST", body: { gr_code: code } });
      const t = Date.now();
      $("tr-res-code").textContent = data.gr_code;
      $("tr-time").innerHTML = `${icon("check")}Translated in ${Math.max(1, Math.round((t - started) / 1000))} s`;
      $("tr-orig-pdf").href = $("tr-orig-link").href = apiUrl(data.original_pdf_url);
      $("tr-en-pdf").href = $("tr-en-link").href = apiUrl(data.translated_pdf_url);
      $("tr-en-pdf").setAttribute("download", data.filename || `GR_${data.gr_code}_English.pdf`);
      $("tr-orig-img").src = `${apiUrl(data.original_preview_url)}?t=${t}`;
      $("tr-en-img").src = `${apiUrl(data.translated_preview_url)}?t=${t}`;
      $("tr-result").hidden = false;
      $("tr-result").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (ex) {
      let text = ex.message;
      if (ex.status === 404 || /not found|no gr/i.test(text)) text = `No GR with number ${code} on gr.maharashtra.gov.in. Check the number and try again.`;
      else if (ex.status === 429) text = "Many translations are running. Please try again in a minute.";
      else if (ex.status >= 500 || ex.status === 0) text = ex.status === 0 ? ex.message : "The translator is not available right now. Please try again in a few minutes.";
      $("tr-error-text").textContent = text;
      errBox.hidden = false;
    } finally {
      clearInterval(trTimer);
      $("tr-working").hidden = true;
      busy(btn, false);
    }
  }

  // ---------------------------------------------------------------- How
  let howReady = false;
  function enterHow() {
    if (howReady) return;
    howReady = true;
    $("steps").innerHTML = HOW_STEPS.map(([title, what, ex], i) => `<li>
      <span class="step-n">${i + 1}</span>
      <div><div class="step-t">${esc(title)}</div><div class="muted">${esc(what)}</div></div>
      <div class="step-ex"><b>In the example:</b> ${esc(ex)}</div>
    </li>`).join("");
    $("cases").innerHTML = HOW_CASES.map(([result, tone, who, chose, why]) => `<div class="panel case">
      <span class="status status-${tone}" style="align-self:flex-start">${esc(result)}</span>
      <b>${esc(who)}</b>
      <span class="small">Chose: ${esc(chose)}</span>
      <span class="small muted">${esc(why)}</span>
    </div>`).join("");
  }

  // ---------------------------------------------------------------- start
  function init() {
    hydrateIcons();
    renderHeader();
    // Links that live on another host when the frontend is deployed separately
    const adminUrl = String(window.__ADMIN_URL__ || "").trim();
    if (adminUrl) document.querySelectorAll('a[href="/admin"]').forEach((a) => a.setAttribute("href", adminUrl));

    $("signup-form").addEventListener("submit", onSignupSubmit);
    ["su-phone", "si-phone"].forEach((id) => $(id).addEventListener("input", (e) => {
      e.target.value = e.target.value.replace(/\D/g, "").slice(0, 10);
    }));
    ["su-code", "si-code"].forEach((id) => $(id).addEventListener("input", (e) => {
      const d = e.target.value.replace(/\D/g, "").slice(0, 6);
      e.target.value = d.length > 3 ? `${d.slice(0, 3)} ${d.slice(3)}` : d;
      e.target.removeAttribute("aria-invalid");
    }));
    $("nav-signout").addEventListener("click", () => {
      saveSession(null);
      choiceState = null;
      toast("Signed out.");
      go("#/");
    });
    window.addEventListener("hashchange", route);
    route();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

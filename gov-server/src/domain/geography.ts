/**
 * Maharashtra Administrative Geography Definitions & Hierarchies
 * Exhaustive mapping of 6 Divisions, 36 Districts, and Macro-Regions.
 */

export type DivisionInfo = {
  name: string;
  marathi: string;
  districts: string[];
};

export type RegionInfo = {
  name: string;
  marathi: string;
  districts: string[];
  divisions: string[];
};

export type DistrictInfo = {
  name: string;
  marathi: string;
  division: string;
};

export const DIVISIONS: Record<string, DivisionInfo> = {
  Konkan: {
    name: "Konkan",
    marathi: "कोकण",
    districts: ["Mumbai City", "Mumbai Suburban", "Thane", "Palghar", "Raigad", "Ratnagiri", "Sindhudurg"],
  },
  Pune: {
    name: "Pune",
    marathi: "पुणे",
    districts: ["Pune", "Satara", "Sangli", "Solapur", "Kolhapur"],
  },
  Nashik: {
    name: "Nashik",
    marathi: "नाशिक",
    districts: ["Nashik", "Dhule", "Nandurbar", "Jalgaon", "Ahilyanagar"],
  },
  "Chhatrapati Sambhajinagar": {
    name: "Chhatrapati Sambhajinagar",
    marathi: "छत्रपती संभाजीनगर",
    districts: ["Chhatrapati Sambhajinagar", "Jalna", "Beed", "Latur", "Dharashiv", "Nanded", "Parbhani", "Hingoli"],
  },
  Amravati: {
    name: "Amravati",
    marathi: "अमरावती",
    districts: ["Amravati", "Akola", "Washim", "Buldhana", "Yavatmal"],
  },
  Nagpur: {
    name: "Nagpur",
    marathi: "नागपूर",
    districts: ["Nagpur", "Wardha", "Chandrapur", "Gadchiroli", "Gondia", "Bhandara"],
  },
};

export const REGIONS: Record<string, RegionInfo> = {
  VIDARBHA: {
    name: "VIDARBHA",
    marathi: "विदर्भ",
    divisions: ["Amravati", "Nagpur"],
    districts: [
      "Nagpur", "Wardha", "Chandrapur", "Gadchiroli", "Gondia", "Bhandara",
      "Amravati", "Akola", "Washim", "Buldhana", "Yavatmal"
    ],
  },
  MARATHWADA: {
    name: "MARATHWADA",
    marathi: "मराठवाडा",
    divisions: ["Chhatrapati Sambhajinagar"],
    districts: [
      "Chhatrapati Sambhajinagar", "Jalna", "Beed", "Latur", "Dharashiv", "Nanded", "Parbhani", "Hingoli"
    ],
  },
  KHANDESH: {
    name: "KHANDESH",
    marathi: "खान्देश (उत्तर महाराष्ट्र)",
    divisions: ["Nashik"],
    districts: ["Dhule", "Nandurbar", "Jalgaon", "Nashik"],
  },
  WESTERN_MAHARASHTRA: {
    name: "WESTERN_MAHARASHTRA",
    marathi: "पश्चिम महाराष्ट्र",
    divisions: ["Pune"],
    districts: ["Pune", "Satara", "Sangli", "Solapur", "Kolhapur"],
  },
  KONKAN_REGION: {
    name: "KONKAN_REGION",
    marathi: "कोकण किनारपट्टी",
    divisions: ["Konkan"],
    districts: ["Mumbai City", "Mumbai Suburban", "Thane", "Palghar", "Raigad", "Ratnagiri", "Sindhudurg"],
  },
  MMR: {
    name: "MMR",
    marathi: "मुंबई महानगर प्रदेश (MMR)",
    divisions: ["Konkan"],
    districts: ["Mumbai City", "Mumbai Suburban", "Thane", "Palghar", "Raigad"],
  },
};

export const DISTRICTS: DistrictInfo[] = [
  // Konkan
  { name: "Mumbai City", marathi: "मुंबई शहर", division: "Konkan" },
  { name: "Mumbai Suburban", marathi: "मुंबई उपनगर", division: "Konkan" },
  { name: "Thane", marathi: "ठाणे", division: "Konkan" },
  { name: "Palghar", marathi: "पालघर", division: "Konkan" },
  { name: "Raigad", marathi: "रायगड", division: "Konkan" },
  { name: "Ratnagiri", marathi: "रत्नागिरी", division: "Konkan" },
  { name: "Sindhudurg", marathi: "सिंधुदुर्ग", division: "Konkan" },

  // Pune
  { name: "Pune", marathi: "पुणे", division: "Pune" },
  { name: "Satara", marathi: "सातारा", division: "Pune" },
  { name: "Sangli", marathi: "सांगली", division: "Pune" },
  { name: "Solapur", marathi: "सोलापूर", division: "Pune" },
  { name: "Kolhapur", marathi: "कोल्हापूर", division: "Pune" },

  // Nashik
  { name: "Nashik", marathi: "नाशिक", division: "Nashik" },
  { name: "Dhule", marathi: "धुळे", division: "Nashik" },
  { name: "Nandurbar", marathi: "नंदुरबार", division: "Nashik" },
  { name: "Jalgaon", marathi: "जळगाव", division: "Nashik" },
  { name: "Ahilyanagar", marathi: "अहिल्यानगर (अहमदनगर)", division: "Nashik" },

  // Chhatrapati Sambhajinagar
  { name: "Chhatrapati Sambhajinagar", marathi: "छत्रपती संभाजीनगर (औरंगाबाद)", division: "Chhatrapati Sambhajinagar" },
  { name: "Jalna", marathi: "जालना", division: "Chhatrapati Sambhajinagar" },
  { name: "Beed", marathi: "बीड", division: "Chhatrapati Sambhajinagar" },
  { name: "Latur", marathi: "लातूर", division: "Chhatrapati Sambhajinagar" },
  { name: "Dharashiv", marathi: "धाराशिव (उस्मानाबाद)", division: "Chhatrapati Sambhajinagar" },
  { name: "Nanded", marathi: "नांदेड", division: "Chhatrapati Sambhajinagar" },
  { name: "Parbhani", marathi: "परभणी", division: "Chhatrapati Sambhajinagar" },
  { name: "Hingoli", marathi: "हिंगोली", division: "Chhatrapati Sambhajinagar" },

  // Amravati
  { name: "Amravati", marathi: "अमरावती", division: "Amravati" },
  { name: "Akola", marathi: "अकोला", division: "Amravati" },
  { name: "Washim", marathi: "वाशिम", division: "Amravati" },
  { name: "Buldhana", marathi: "बुलढाणा", division: "Amravati" },
  { name: "Yavatmal", marathi: "यवतमाळ", division: "Amravati" },

  // Nagpur
  { name: "Nagpur", marathi: "नागपूर", division: "Nagpur" },
  { name: "Wardha", marathi: "वर्धा", division: "Nagpur" },
  { name: "Chandrapur", marathi: "चंद्रपूर", division: "Nagpur" },
  { name: "Gadchiroli", marathi: "गडचिरोली", division: "Nagpur" },
  { name: "Gondia", marathi: "गोंदिया", division: "Nagpur" },
  { name: "Bhandara", marathi: "भंडारा", division: "Nagpur" },
];

export const DISTRICT_TO_DIVISION: Record<string, string> = {};
for (const d of DISTRICTS) {
  DISTRICT_TO_DIVISION[d.name] = d.division;
}

export function isDistrictInDivision(district: string, division: string): boolean {
  return DISTRICT_TO_DIVISION[district] === division;
}

export function isDistrictInRegion(district: string, region: string): boolean {
  const reg = REGIONS[region];
  return reg ? reg.districts.includes(district) : false;
}

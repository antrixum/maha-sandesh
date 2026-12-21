import { checkUserMatch } from '../dist/services/resolutionNotifier.js';

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    passed++;
    console.log('  PASS:', message);
  } else {
    failed++;
    console.error('  FAIL:', message);
  }
}

const grs = {
  pwdTenderPune: {
    ref_id: '202610051800000018',
    title: 'PWD Bridge Construction Tender',
    department_name: 18,
    classification: {
      intent: 'TENDER_AND_PROCUREMENT',
      audience_scope: 'COMMERCIAL_VENDOR',
      is_amendment: false,
      geography: { level: 'DISTRICT', districts: ['Pune'] }
    }
  },
  pwdTenderNagpur: {
    ref_id: '202610051800000118',
    title: 'PWD Highway Tender Nagpur',
    department_name: 18,
    classification: {
      intent: 'TENDER_AND_PROCUREMENT',
      audience_scope: 'COMMERCIAL_VENDOR',
      is_amendment: false,
      geography: { level: 'DISTRICT', districts: ['Nagpur'] }
    }
  },
  eduRecruitmentStatewide: {
    ref_id: '202610052100000021',
    title: 'Teacher Recruitment State Drive',
    department_name: 21,
    classification: {
      intent: 'RECRUITMENT_AND_VACANCY',
      audience_scope: 'CITIZEN_PUBLIC',
      beneficiaries: ['STUDENTS_AND_YOUTH'],
      is_amendment: false,
      geography: { level: 'STATEWIDE', districts: [] }
    }
  },
  eduCorrigendum: {
    ref_id: '202610052100000121',
    title: 'Corrigendum to Teacher Recruitment',
    department_name: 21,
    classification: {
      intent: 'RECRUITMENT_AND_VACANCY',
      audience_scope: 'CITIZEN_PUBLIC',
      is_amendment: true,
      geography: { level: 'STATEWIDE', districts: [] }
    }
  },
  agriSubsidyNashik: {
    ref_id: '202610050100000001',
    title: 'Drip Irrigation Subsidies',
    department_name: 1,
    classification: {
      intent: 'WELFARE_AND_SUBSIDY',
      audience_scope: 'CITIZEN_PUBLIC',
      beneficiaries: ['FARMERS'],
      is_amendment: false,
      geography: { level: 'DISTRICT', districts: ['Nashik'] }
    }
  },
  officerTransferStatewide: {
    ref_id: '202610050700000007',
    title: 'State Civil Service Transfers',
    department_name: 7,
    classification: {
      intent: 'TRANSFER_AND_POSTING',
      audience_scope: 'BUREAUCRACY_OFFICIALS',
      beneficiaries: ['GOVT_EMPLOYEES'],
      is_amendment: false,
      geography: { level: 'STATEWIDE', districts: [] }
    }
  },
  ministryFundSanction: {
    ref_id: '202610050100000001',
    title: 'General Administration Fund Sanction Order',
    department_name: 1,
    classification: {
      intent: 'FUND_SANCTION_AND_BUDGET',
      audience_scope: 'CITIZEN_PUBLIC',
      is_amendment: false,
      geography: { level: 'STATEWIDE', districts: [] }
    }
  },
  ministryTransfer: {
    ref_id: '202610050100000101',
    title: 'General Administration Cadre Transfer Order',
    department_name: 1,
    classification: {
      intent: 'TRANSFER_AND_POSTING',
      audience_scope: 'BUREAUCRACY_OFFICIALS',
      is_amendment: false,
      geography: { level: 'STATEWIDE', districts: [] }
    }
  },
  miningWelfare: {
    ref_id: '202610051300000013',
    title: 'Mining Labour Welfare Scheme Order',
    department_name: 13,
    classification: {
      intent: 'WELFARE_AND_SUBSIDY',
      audience_scope: 'CITIZEN_PUBLIC',
      beneficiaries: ['GENERAL_PUBLIC'],
      is_amendment: false,
      geography: { level: 'STATEWIDE', districts: [] }
    }
  },
  miningTender: {
    ref_id: '202610051300000113',
    title: 'Mining Lease E-Auction Tender Notice',
    department_name: 13,
    classification: {
      intent: 'TENDER_AND_PROCUREMENT',
      audience_scope: 'COMMERCIAL_VENDOR',
      is_amendment: false,
      geography: { level: 'STATEWIDE', districts: [] }
    }
  }
};

console.log('=== TEST SUITE: ALL-FEED vs SPECIFIC-FILTER ===\n');

// Test 1: User with ALL_RESOLUTIONS preset
console.log('[1] User with ALL_RESOLUTIONS preset:');
const userAll = {
  phone: '919999999991',
  role_preset: 'ALL_RESOLUTIONS',
  preferred_departments: [],
  preferred_intents: [],
  preferred_audiences: [],
  preferred_districts: [],
  exclude_amendments: false,
  is_active: true
};
for (const [key, gr] of Object.entries(grs)) {
  const res = checkUserMatch(userAll, gr);
  assert(res.matched === true, 'ALL_RESOLUTIONS matches ' + key);
}

// Test 2: User with unconstrained filters (empty arrays)
console.log('\n[2] User with unconstrained filters (no filters set):');
const userUnconstrained = {
  phone: '919999999992',
  role_preset: 'CUSTOM',
  preferred_departments: [],
  preferred_intents: [],
  preferred_audiences: [],
  preferred_districts: [],
  exclude_amendments: false,
  is_active: true
};
for (const [key, gr] of Object.entries(grs)) {
  const res = checkUserMatch(userUnconstrained, gr);
  assert(res.matched === true, 'Unconstrained user matches ' + key);
}

// Test 3: Specific Department (PWD Only)
console.log('\n[3] Specific Department User (PWD #18 only):');
const userPwdOnly = {
  phone: '919999999993',
  role_preset: 'COMMERCIAL_VENDOR',
  preferred_departments: [18],
  preferred_intents: [],
  preferred_audiences: [],
  preferred_districts: [],
  exclude_amendments: false,
  is_active: true
};
assert(checkUserMatch(userPwdOnly, grs.pwdTenderPune).matched === true, 'PWD user matches PWD Tender');
assert(checkUserMatch(userPwdOnly, grs.miningTender).matched === false, 'PWD user rejects Mining Tender even though intent matches');
assert(checkUserMatch(userPwdOnly, grs.eduRecruitmentStatewide).matched === false, 'PWD user rejects Education');
assert(checkUserMatch(userPwdOnly, grs.agriSubsidyNashik).matched === false, 'PWD user rejects Agri');

// Test 4: Specific Intent (Recruitment only)
console.log('\n[4] Specific Intent User (RECRUITMENT_AND_VACANCY only):');
const userJobSeeker = {
  phone: '919999999994',
  role_preset: 'STUDENTS_EDUCATION',
  preferred_departments: [],
  preferred_intents: ['RECRUITMENT_AND_VACANCY'],
  preferred_audiences: [],
  preferred_districts: [],
  exclude_amendments: false,
  is_active: true
};
assert(checkUserMatch(userJobSeeker, grs.eduRecruitmentStatewide).matched === true, 'Job seeker matches Recruitment');
assert(checkUserMatch(userJobSeeker, grs.pwdTenderPune).matched === false, 'Job seeker rejects PWD Tender');
assert(checkUserMatch(userJobSeeker, grs.officerTransferStatewide).matched === false, 'Job seeker rejects Transfer');

// Test 5: Specific Geography (Nashik district only)
console.log('\n[5] Specific Geography User (Nashik district only):');
const userNashik = {
  phone: '919999999995',
  role_preset: 'CITIZEN_PUBLIC',
  preferred_departments: [],
  preferred_intents: [],
  preferred_audiences: [],
  preferred_districts: ['Nashik'],
  exclude_amendments: false,
  is_active: true
};
assert(checkUserMatch(userNashik, grs.agriSubsidyNashik).matched === true, 'Nashik user matches Nashik localized GR');
assert(checkUserMatch(userNashik, grs.eduRecruitmentStatewide).matched === true, 'Nashik user matches Statewide GR');
assert(checkUserMatch(userNashik, grs.pwdTenderPune).matched === false, 'Nashik user rejects Pune localized GR');
assert(checkUserMatch(userNashik, grs.pwdTenderNagpur).matched === false, 'Nashik user rejects Nagpur localized GR');

// Test 6: Corrigendum filter
console.log('\n[6] Corrigendum Filter:');
const userNoAmendments = {
  phone: '919999999996',
  role_preset: 'CITIZEN_PUBLIC',
  preferred_departments: [],
  preferred_intents: [],
  preferred_audiences: [],
  preferred_districts: [],
  exclude_amendments: true,
  is_active: true
};
assert(checkUserMatch(userNoAmendments, grs.eduRecruitmentStatewide).matched === true, 'Clean user matches regular GR');
assert(checkUserMatch(userNoAmendments, grs.eduCorrigendum).matched === false, 'Clean user rejects Corrigendum');

// Test 7: Per-Department Intent Customisation (Ministry -> Fund Sanction, Mining -> Welfare)
console.log('\n[7] Per-Department Intent Customisation:');
const userCustomDeptIntents = {
  phone: '919999999997',
  role_preset: 'CUSTOM',
  preferred_departments: [1, 13],
  department_intents: {
    "1": ["FUND_SANCTION_AND_BUDGET"],
    "13": ["WELFARE_AND_SUBSIDY"]
  },
  preferred_intents: [],
  preferred_audiences: [],
  preferred_districts: [],
  exclude_amendments: false,
  is_active: true
};

assert(checkUserMatch(userCustomDeptIntents, grs.ministryFundSanction).matched === true, 'Ministry user matches Fund Sanction (customized for Dept #1)');
assert(checkUserMatch(userCustomDeptIntents, grs.ministryTransfer).matched === false, 'Ministry user rejects Transfer (not in Dept #1 customized intents)');
assert(checkUserMatch(userCustomDeptIntents, grs.miningWelfare).matched === true, 'Mining user matches Welfare Scheme (customized for Dept #13)');
assert(checkUserMatch(userCustomDeptIntents, grs.miningTender).matched === false, 'Mining user rejects Tender (not in Dept #13 customized intents)');
assert(checkUserMatch(userCustomDeptIntents, grs.pwdTenderPune).matched === false, 'User rejects unselected Dept #18 PWD');

// Test 8: Per-Department Intent Customisation via interests JSON string
console.log('\n[8] Per-Department Intent Customisation via interests JSON string:');
const userCustomViaInterests = {
  phone: '919999999998',
  role_preset: 'CUSTOM',
  preferred_departments: [1, 13],
  interests: JSON.stringify({
    department_intents: {
      "1": ["FUND_SANCTION_AND_BUDGET"],
      "13": ["WELFARE_AND_SUBSIDY"]
    }
  }),
  preferred_intents: [],
  preferred_audiences: [],
  preferred_districts: [],
  exclude_amendments: false,
  is_active: true
};

assert(checkUserMatch(userCustomViaInterests, grs.ministryFundSanction).matched === true, 'JSON-hydrated user matches Dept #1 Fund Sanction');
assert(checkUserMatch(userCustomViaInterests, grs.ministryTransfer).matched === false, 'JSON-hydrated user rejects Dept #1 Transfer');
assert(checkUserMatch(userCustomViaInterests, grs.miningWelfare).matched === true, 'JSON-hydrated user matches Dept #13 Welfare');
assert(checkUserMatch(userCustomViaInterests, grs.miningTender).matched === false, 'JSON-hydrated user rejects Dept #13 Tender');

// Test 9: 2026 Restructured Departments & Related Code Matching
console.log('\n[9] Restructured 2026 Departments (e.g. #48 Revenue, #49 School Education):');
const grSchoolEdu2026 = {
  ref_id: '202610151248567449',
  title: 'School Education Transfer of Management',
  department_name: 49,
  classification: {
    intent: 'GENERAL_ADMINISTRATIVE',
    audience_scope: 'BUREAUCRACY_OFFICIALS',
    is_amendment: false,
    geography: { level: 'STATEWIDE', districts: [] }
  }
};

const grSchoolEduSuffixInferred = {
  ref_id: '202610151248567449',
  title: 'School Education Transfer of Management Inferred',
  department_name: null,
  classification: {
    intent: 'GENERAL_ADMINISTRATIVE',
    audience_scope: 'BUREAUCRACY_OFFICIALS',
    is_amendment: false,
    geography: { level: 'STATEWIDE', districts: [] }
  }
};

// User who subscribed to legacy School Education & Sports (Dept #21)
const userLegacyEdu = {
  phone: '919999999999',
  role_preset: 'CUSTOM',
  preferred_departments: [21],
  preferred_intents: [],
  preferred_audiences: [],
  preferred_districts: [],
  exclude_amendments: false,
  is_active: true
};

// User who subscribed specifically to new School Education Department (Dept #49)
const userNewEdu = {
  phone: '919999999990',
  role_preset: 'CUSTOM',
  preferred_departments: [49],
  preferred_intents: [],
  preferred_audiences: [],
  preferred_districts: [],
  exclude_amendments: false,
  is_active: true
};

// User subscribed only to PWD (#18)
const userPwdOther = {
  phone: '919999999991',
  role_preset: 'CUSTOM',
  preferred_departments: [18],
  preferred_intents: [],
  preferred_audiences: [],
  preferred_districts: [],
  exclude_amendments: false,
  is_active: true
};

assert(checkUserMatch(userLegacyEdu, grSchoolEdu2026).matched === true, 'Legacy Dept #21 subscriber matches new Dept #49 GR via related codes');
assert(checkUserMatch(userNewEdu, grSchoolEdu2026).matched === true, 'New Dept #49 subscriber matches new Dept #49 GR');
assert(checkUserMatch(userLegacyEdu, grSchoolEduSuffixInferred).matched === true, 'Infers Dept #49 from 18-digit ref_id suffix when department_name is null');
assert(checkUserMatch(userPwdOther, grSchoolEdu2026).matched === false, 'Dept #18 PWD subscriber rejects Dept #49 GR');

// C.28: a profile made with a password and never confirmed by a code gets no alerts.
console.log('\n[C.28] Unconfirmed numbers:');
const grAny = Object.values(grs)[0];
assert(checkUserMatch({ ...userAll, phone_verified_at: null }, grAny).matched === false, 'Unconfirmed number gets no alerts');
assert(checkUserMatch({ ...userAll, phone_verified_at: '2026-12-21T10:00:00Z' }, grAny).matched === true, 'Confirmed number still matches');

console.log('\n=======================================');
console.log(`TOTAL RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=======================================');

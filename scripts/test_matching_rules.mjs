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

console.log('\n=======================================');
console.log(`TOTAL RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=======================================');

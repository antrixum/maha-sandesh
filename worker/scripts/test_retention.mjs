// GR clean-up against a stubbed Supabase: nothing leaves this machine.
import assert from 'node:assert/strict';

Object.assign(process.env, {
  LOG_LEVEL: 'silent',
  DISCORD_ERROR_WEBHOOK_URL: '',
  SUPABASE_URL: 'http://supabase.test',
  SUPABASE_SERVICE_ROLE_KEY: 'test-key',
  GR_RETENTION_DAYS: '', // set, so a local .env cannot change the test
});

const rows = [
  { ref_id: 'old', gr_date: '01-01-2020' },
  { ref_id: 'new', gr_date: new Date().toISOString().slice(0, 10).split('-').reverse().join('-') },
  { ref_id: 'unreadable', gr_date: 'soon' },
];
let calls = [];
globalThis.fetch = async (url, options) => {
  const method = options?.method ?? 'GET';
  calls.push({ method, url: decodeURIComponent(String(url)) });
  return method === 'DELETE'
    ? new Response(null, { status: 204 })
    : new Response(JSON.stringify(rows), { status: 200, headers: { 'Content-Type': 'application/json' } });
};

const { loadConfig, resetConfigCache } = await import('../dist/config/index.js');
const { deleteExpiredResolutions } = await import('../dist/repositories/resolutionRepository.js');
const run = async (value) => {
  if (value === undefined) delete process.env.GR_RETENTION_DAYS;
  else process.env.GR_RETENTION_DAYS = value;
  resetConfigCache();
  calls = [];
  return { days: loadConfig().resolutionRetentionDays, result: await deleteExpiredResolutions() };
};

// Not set, blank, 0 or nonsense: keep every GR, without touching the database
for (const value of [undefined, '', '0', '-5', 'forever']) {
  const { days, result } = await run(value);
  assert.equal(days, 0, `GR_RETENTION_DAYS=${value}`);
  assert.equal(result.deleted, 0);
  assert.equal(calls.length, 0);
}

// A number of days still deletes only what is older
const { days, result } = await run('30');
assert.equal(days, 30);
assert.deepEqual(result, { scanned: 3, deleted: 1, unparseable: 1 });
const deletes = calls.filter((c) => c.method === 'DELETE');
assert.equal(deletes.length, 1);
assert.match(deletes[0].url, /ref_id=in\.\(old\)/);

console.log('Retention tests passed');

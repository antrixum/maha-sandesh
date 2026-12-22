// Task 1.07: new GRs are saved while the WhatsApp sender is down, and their alerts go out once
// it is back. Needs a throwaway Postgres: TEST_DATABASE_URL (its tables are dropped and made
// again from db/migrations). Twilio is a stubbed fetch: nothing leaves this machine.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';

const url = process.env.TEST_DATABASE_URL;
if (!url) {
  console.log('Pending alerts: skipped (set TEST_DATABASE_URL to a throwaway Postgres to run)');
  process.exit(0);
}

Object.assign(process.env, {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  DISCORD_ERROR_WEBHOOK_URL: '',
  WHATSAPP_PROVIDER: 'twilio',
  TWILIO_ACCOUNT_SID: 'ACtest',
  TWILIO_API_KEY_SID: 'SKtest',
  TWILIO_API_KEY_SECRET: 'secret',
  TWILIO_AUTH_TOKEN: '',
  TWILIO_WHATSAPP_FROM: '+18660000000',
  TWILIO_GR_CONTENT_SID: 'HXgr',
  TWILIO_CODE_CONTENT_SID: '',
  GR_ALERTS_ENABLED: 'true',
});

const admin = new pg.Client({ connectionString: url });
await admin.connect();
await admin.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
for (const file of ['001_core.sql', '004_app_settings.sql', '005_pending_alerts.sql', '010_gr_alerts_flag.sql']) {
  await admin.query(readFileSync(new URL(`../../db/migrations/${file}`, import.meta.url), 'utf8'));
}
await admin.query(`INSERT INTO users (phone, full_name, role_preset, is_active) VALUES ('919800000001', 'Test', 'ALL_RESOLUTIONS', true)`);

let twilioUp = false;
const sent = [];
globalThis.fetch = async (input, options = {}) => {
  const target = String(input);
  if (!twilioUp) return new Response(JSON.stringify({ code: 20003, message: 'Authenticate' }), { status: 401 });
  if (options.method === 'POST' && target.includes('/Messages')) {
    sent.push(new URLSearchParams(options.body).get('To'));
    return new Response(JSON.stringify({ sid: `SM${sent.length}`, status: 'queued' }), { status: 201 });
  }
  return new Response(JSON.stringify({ messages: [], status: 'delivered' }), { status: 200 });
};

const sender = await import('../dist/services/messageSender.js');
const repo = await import('../dist/repositories/resolutionRepository.js');
const gr = (ref) => ({ ref_id: ref, title: `GR ${ref}`, gr_date: '21-12-2026', pdf_link: `https://example.test/${ref}.pdf`, department_name: 20,
  classification: { intent: 'SCHEME', audience: 'CITIZEN_PUBLIC', summary_en: 'Summary' } });

// Sender down: the GR is saved at once and its alert waits.
await assert.rejects(sender.ensureAlertSenderReady());
assert.equal(sender.isAlertSenderReady(), false);
assert.equal(await repo.syncNewResolutionRecords([gr('202612211000000001')]), 1, 'saved although the sender is down');
let { rows } = await admin.query('SELECT ref_id, classification FROM pending_alerts');
assert.deepEqual(rows.map((r) => r.ref_id), ['202612211000000001']);
assert.equal(rows[0].classification.intent, 'SCHEME', 'the classification waits with it');
assert.equal(sent.length, 0);
assert.equal(await repo.sendPendingAlerts(), 0, 'nothing is sent while the sender is down');
assert.equal((await admin.query('SELECT count(*)::int AS n FROM pending_alerts')).rows[0].n, 1);

// An alert that waited too long is dropped rather than sent late.
await repo.syncNewResolutionRecords([gr('202612171000000002')]);
await admin.query(`UPDATE pending_alerts SET queued_at = now() - interval '4 days' WHERE ref_id = '202612171000000002'`);

// Sender back: the waiting alert goes out once, and the list is empty.
twilioUp = true;
await sender.ensureAlertSenderReady();
assert.equal(await repo.sendPendingAlerts(), 1);
assert.deepEqual(sent, ['whatsapp:+919800000001']);
assert.equal((await admin.query('SELECT count(*)::int AS n FROM pending_alerts')).rows[0].n, 0);
assert.equal(await repo.sendPendingAlerts(), 0, 'never sent twice');

// Sender up: a new GR is alerted at once and nothing waits.
assert.equal(await repo.syncNewResolutionRecords([gr('202612211100000003')]), 1);
assert.equal(sent.length, 2);
assert.equal((await admin.query('SELECT count(*)::int AS n FROM pending_alerts')).rows[0].n, 0);
assert.equal((await admin.query('SELECT count(*)::int AS n FROM grs')).rows[0].n, 3);

// The admin switch off (migration 010): the GR is saved, nobody is alerted, and nothing waits.
await admin.query(`UPDATE app_settings SET value = 'false' WHERE key = 'alerts.gr_whatsapp'`);
await repo.refreshAlertsSwitch();
assert.equal(sender.areAlertsEnabled(), false);
assert.deepEqual(sender.getSenderStates().alerts, { enabled: false, switchedOn: false, envEnabled: true, provider: 'twilio', state: 'ready' });
assert.equal(await repo.syncNewResolutionRecords([gr('202612211200000004')]), 1, 'saved with alerts off');
assert.equal(sent.length, 2, 'nobody alerted');
assert.equal((await admin.query('SELECT count(*)::int AS n FROM pending_alerts')).rows[0].n, 0, 'not kept for later');

// On again: the next GR is alerted; the one saved while off never is.
await admin.query(`UPDATE app_settings SET value = 'true' WHERE key = 'alerts.gr_whatsapp'`);
await repo.refreshAlertsSwitch();
assert.equal(sender.areAlertsEnabled(), true);
assert.equal(await repo.sendPendingAlerts(), 0);
assert.equal(await repo.syncNewResolutionRecords([gr('202612211300000005')]), 1);
assert.equal(sent.length, 3);

await admin.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
await admin.end();
console.log('Pending alerts: all checks passed');
process.exit(0);

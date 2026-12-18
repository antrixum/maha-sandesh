// Twilio sender against a stubbed fetch: nothing leaves this machine.
import assert from 'node:assert/strict';

Object.assign(process.env, {
  LOG_LEVEL: 'silent',
  DISCORD_ERROR_WEBHOOK_URL: '',
  WHATSAPP_PROVIDER: '',
  TWILIO_ACCOUNT_SID: 'ACtest',
  TWILIO_API_KEY_SID: 'SKtest',
  TWILIO_API_KEY_SECRET: 'secret',
  TWILIO_AUTH_TOKEN: '',
  TWILIO_WHATSAPP_FROM: '+18660000000',
  TWILIO_GR_CONTENT_SID: 'HXgr',
  TWILIO_CODE_CONTENT_SID: '',
  GR_ALERTS_ENABLED: '',
});

let replies = [];
const calls = [];
globalThis.fetch = async (url, options) => {
  calls.push({ url: String(url), ...options });
  const [status, body] = replies.shift() ?? [500, { message: 'unexpected call' }];
  return new Response(JSON.stringify(body), { status });
};

const { resetConfigCache } = await import('../dist/config/index.js');
const sender = await import('../dist/services/messageSender.js');
const { formatResolutionTemplateVariables } = await import('../dist/services/resolutionNotifier.js');
const reload = (env) => { Object.assign(process.env, env); resetConfigCache(); };

// Provider choice
assert.equal(sender.getAlertProvider(), 'twilio', 'twilio is the default');
assert.equal(sender.getCodeProvider(), 'webjs', 'codes need their own template');
reload({ TWILIO_CODE_CONTENT_SID: 'HXcode' });
assert.equal(sender.getCodeProvider(), 'twilio');
reload({ WHATSAPP_PROVIDER: 'webjs' });
assert.equal(sender.getAlertProvider(), 'webjs');
assert.equal(sender.getCodeProvider(), 'webjs');
reload({ WHATSAPP_PROVIDER: '', TWILIO_API_KEY_SECRET: '' });
assert.equal(sender.getAlertProvider(), 'webjs', 'missing credentials fall back');
reload({ WHATSAPP_PROVIDER: 'typo' });
assert.throws(() => sender.getAlertProvider(), /WHATSAPP_PROVIDER/);
reload({ WHATSAPP_PROVIDER: '', TWILIO_API_KEY_SECRET: 'secret' });

// Not ready until the credentials are accepted
replies = [[401, { code: 20003, message: 'Authenticate' }]];
await assert.rejects(sender.ensureAlertSenderReady());
assert.equal(sender.isAlertSenderReady(), false);
assert.equal(sender.getSenderStates().alerts.state, 'failed');
replies = [[200, { messages: [] }]];
await sender.ensureAlertSenderReady();
assert.equal(sender.isAlertSenderReady(), true);

// Template variables: never empty, no line breaks, within WhatsApp's 1024 characters
const pdf = 'https://gr.maharashtra.gov.in/Site/Upload/Government%20Resolutions/Marathi/202612041048238320.pdf';
const vars = formatResolutionTemplateVariables({
  ref_id: '202612041048238320', title: 'अ '.repeat(400), gr_date: '04-12-2026', pdf_link: pdf, department_name: 20,
  classification: { summary_en: 'Line one\nline two '.repeat(60), is_amendment: true },
});
assert.deepEqual(Object.keys(vars), ['1', '2', '3', '4', '5']);
assert.match(vars['1'], /^Corrigendum/);
assert.equal(vars['5'], pdf);
assert.ok(Object.values(vars).join('').length < 1024 - 302, 'fits mahasandesh_gr_update with its fixed text');
for (const v of Object.values(vars)) assert.ok(v && !/[\n\t]/.test(v));
for (const v of Object.values(formatResolutionTemplateVariables({ ref_id: 'x', title: '', gr_date: '', pdf_link: '', department_name: null }))) assert.ok(v);

// Request shape, and a retry after 429
calls.length = 0;
replies = [[429, { message: 'slow down' }], [201, { sid: 'SM1' }]];
assert.deepEqual(await sender.sendGrAlert('919800000001', { text: 'unused', variables: vars }), { sent: true, sid: 'SM1' });
assert.equal(calls.length, 2);
const form = new URLSearchParams(calls[1].body);
assert.equal(form.get('To'), 'whatsapp:+919800000001');
assert.equal(form.get('From'), 'whatsapp:+18660000000');
assert.equal(form.get('ContentSid'), 'HXgr');
assert.deepEqual(JSON.parse(form.get('ContentVariables')), vars);
assert.equal(calls[1].headers.Authorization, `Basic ${Buffer.from('SKtest:secret').toString('base64')}`);

// No retry when Twilio may already have accepted the message
calls.length = 0;
replies = [[500, { message: 'oops' }]];
assert.deepEqual(await sender.sendGrAlert('919800000001', { text: '', variables: vars }), { sent: false });
assert.equal(calls.length, 1);

// Alerts turned off: nothing is sent, GRs can still be saved, codes still go out
reload({ GR_ALERTS_ENABLED: 'false' });
calls.length = 0;
assert.deepEqual(await sender.sendGrAlert('919800000001', { text: '', variables: vars }), { sent: false });
assert.equal(calls.length, 0);
assert.equal(sender.isAlertSenderReady(), true);
assert.equal(sender.getSenderStates().alerts.enabled, false);
assert.equal(sender.getCodeProvider(), 'twilio');
replies = [[201, { sid: 'SM4' }], [200, { status: 'sent' }]];
assert.equal(await sender.sendSignInCode('919800000001', '123456'), true);
assert.equal(new URLSearchParams(calls[0].body).get('ContentSid'), 'HXcode');
reload({ GR_ALERTS_ENABLED: '' });

// Codes: a failure reported after acceptance counts as not sent
replies = [[201, { sid: 'SM2' }], [200, { status: 'undelivered', error_code: 63024 }]];
assert.equal(await sender.sendSignInCode('919800000001', '123456'), false);
replies = [[201, { sid: 'SM3' }], [200, { status: 'queued' }], [200, { status: 'delivered' }]];
assert.equal(await sender.sendSignInCode('919800000001', '123456'), true);

console.log('Twilio sender: all checks passed');
process.exit(0);

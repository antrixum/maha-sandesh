// Every portal page, signed out and signed in, in a real browser (Playwright's Chromium) against the
// built app (web/dist) and a fake API. It checks what each kind of visitor is offered: a signed-in
// person is never asked to sign in, a signed-out one is where needed, nobody is offered a sign-up, the
// nav works from every page, and no page throws. Run: npm run build && npm test
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const USER = {
  phone: "919876512345", first_name: "Asha", last_name: "Patil", role_preset: "CITIZEN_PUBLIC", preferred_departments: [1, 2],
  preferred_intents: [], preferred_districts: [], department_intents: {}, exclude_amendments: true, is_active: true,
  has_password: true, phone_verified: true,
};
const SESSION = { token: "usr.test.token", user: USER };
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };

// The API answers only what the pages read on load; a signed-in call needs the test token.
function api(req, res) {
  const url = new URL(req.url, "http://x");
  const authed = req.headers.authorization === `Bearer ${SESSION.token}`;
  const json = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  if (url.pathname === "/api/grs") return json(200, { grs: [] });
  // A GR nobody has translated and that is not in our list: only for someone signed in.
  if (url.pathname === "/api/translation/process") return authed
    ? json(200, { success: true, gr_code: GR, original_pdf_url: "/o.pdf", translated_pdf_url: "/t.pdf", original_preview_url: "/o.png", translated_preview_url: "/t.png" })
    : json(401, { code: "signin_required", error: "This GR is not in our list yet. Sign in to have it translated." });
  if (url.pathname === "/api/chat/departments") return json(200, { organisations: [{ id: "pmc", name: "Pune Municipal Corporation", name_mr: "पुणे महानगरपालिका",
    departments: [{ id: "pmc/water", name: "Water Supply Department", name_mr: "पाणीपुरवठा विभाग" }] }] });
  const mine = { "/api/me": { user: USER }, "/api/chat/status": { available: true, code: null, message: null, used: 0, limit: 20, left: 20 },
    "/api/chat/conversations": { conversations: [] } }[url.pathname];
  if (mine) return authed ? json(200, mine) : json(401, { error: "Sign in" });
  return json(404, { error: "Not found" });
}

const GR = "202612071153183116";
// Translate, "Your document": one upload that is working on the first check and done on the next.
const DOC = "55555555-5555-4555-8555-555555555555";
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let uploaded = null, checks = 0;
async function documentApi(req, res) {
  if (req.headers.authorization !== `Bearer ${SESSION.token}`) { res.writeHead(401); return res.end("{}"); }
  if (req.url.endsWith(".pdf") || req.url.endsWith(".png")) {
    res.writeHead(200, { "Content-Type": req.url.endsWith(".pdf") ? "application/pdf" : "image/png" });
    return res.end(req.url.endsWith(".pdf") ? "%PDF-1.4" : PIXEL);
  }
  if (req.method === "POST") {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    uploaded = { name: decodeURIComponent(req.headers["x-file-name"]), body: Buffer.concat(chunks).toString() };
    checks = 0;
  } else if (!req.url.endsWith(DOC)) {
    res.writeHead(404, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "This translation is no longer here." }));
  } else checks++;
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ id: DOC, name: "नोटीस.pdf", status: checks > 1 ? "done" : "working", unit: "page", pages: 3, pages_done: checks, failed_pages: [2],
    error: null, seconds: 9, has_original_preview: true }));
}

let server, base, browser;
before(async () => {
  await readFile(path.join(DIST, "index.html")).catch(() => { throw new Error("Build first: npm run build"); });
  server = http.createServer(async (req, res) => {
    if (req.url.startsWith("/api/translation/documents")) return documentApi(req, res);
    if (req.url.startsWith("/api/")) return api(req, res);
    const file = path.join(DIST, decodeURIComponent(new URL(req.url, "http://x").pathname));
    const data = file.startsWith(DIST) && path.extname(file) ? await readFile(file).catch(() => null) : null;
    res.writeHead(data || !path.extname(file) ? 200 : 404, { "Content-Type": TYPES[path.extname(file)] ?? "text/html" });
    res.end(data ?? (path.extname(file) ? "" : await readFile(path.join(DIST, "index.html"))));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

async function visitor(signedIn) {
  const context = await browser.newContext();
  if (signedIn) await context.addInitScript((s) => localStorage.setItem("ms_session", s), JSON.stringify(SESSION));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  return { page, errors, close: () => context.close() };
}

async function open(page, address) {
  await page.goto(base + address);
  await page.locator("main").first().waitFor();
  await page.waitForLoadState("networkidle");
  return { path: new URL(page.url()).pathname, text: await page.locator("main").first().innerText() };
}

const PAGES = ["/", "/chat", "/alerts", "/latest", "/how", "/translate", "/sign-in", "/settings", "/my-alerts", "/choose"];
const SIGN_UP = /Create (your|an) alert profile|Create a (free )?profile|Create one|Get free alerts|Get WhatsApp alerts/;

test("signed out: asked to sign in, never offered a sign-up, never shown someone's alerts", async () => {
  const { page, errors, close } = await visitor(false);
  const seen = {};
  for (const address of PAGES) seen[address] = await open(page, address);
  assert.match(seen["/"].text, /Ask anything about Maharashtra government decisions[\s\S]*How an answer is made[\s\S]*Sign in to ask/i);
  // A question typed on the landing page goes to sign-in and waits there for the chat.
  await open(page, "/");
  await page.fill("#landing-q", "Which GRs this month sanction funds for school buildings?");
  await page.locator(".ask-box button").click();
  await page.waitForURL((u) => u.pathname === "/sign-in" && u.searchParams.get("next") === "/");
  assert.equal(await page.evaluate(() => sessionStorage.getItem("ms_ask_draft")), "Which GRs this month sanction funds for school buildings?");
  // A GR number opens that GR on Latest GRs, with no sign-in.
  await open(page, "/");
  await page.fill("#landing-q", "GR 202612111602518447");
  await page.locator(".ask-box button").click();
  await page.waitForURL((u) => u.pathname === "/latest" && u.searchParams.get("q") === "202612111602518447");
  // English / मराठी switch, remembered.
  await open(page, "/");
  await page.getByRole("button", { name: "मराठी" }).click();
  assert.match(await page.locator("main").first().innerText(), /महाराष्ट्र शासनाच्या निर्णयांबद्दल काहीही विचारा/);
  await open(page, "/");
  assert.match(await page.locator("main").first().innerText(), /काहीही विचारा/, "the language is remembered");
  await page.getByRole("button", { name: "English" }).click();
  // There is no sign-up: admins add people.
  assert.equal(await page.locator('a[href^="/alerts"]').count(), 0);
  assert.equal(seen["/alerts"].path, "/sign-in");
  assert.match(seen["/sign-in"].text, /Ask your administrator to add your number[\s\S]*By signing in you agree/);
  assert.equal(seen["/settings"].path, "/sign-in");
  assert.equal(seen["/my-alerts"].path, "/sign-in", "the old address still works");
  await open(page, "/latest");
  const header = await page.locator("header").innerText();
  assert.match(header, /Sign in/);
  assert.equal(await page.locator(".account-btn").count(), 0);
  assert.equal(seen["/choose"].path, "/sign-in");
  for (const [address, { text }] of Object.entries(seen)) {
    assert.doesNotMatch(text, /Pause alerts|Delete my profile/, address);
    assert.doesNotMatch(text, SIGN_UP, address);
  }
  assert.deepEqual(errors, []);
  await close();
});

test("signed in: no page offers the sign-up form", async () => {
  const { page, errors, close } = await visitor(true);
  for (const address of PAGES) {
    const { path: landed, text } = await open(page, address);
    assert.doesNotMatch(text, SIGN_UP, `${address} (landed on ${landed}) offers sign-up to a signed-in person`);
    const header = await page.locator("header").innerText();
    assert.match(header, /Asha/, address);
    assert.doesNotMatch(header, /Get WhatsApp alerts|Sign in/, `${address}: the header offers sign-up or sign-in`);
  }
  // The persona is shown but only admins change it.
  assert.match((await open(page, "/choose")).text, /Your persona is Citizen or farmer/);
  assert.doesNotMatch((await open(page, "/choose")).text, /What best describes you/);
  assert.match((await open(page, "/settings")).text, /Citizen or farmer \(set by your administrator\)/);
  assert.equal((await open(page, "/alerts")).path, "/settings");
  assert.equal((await open(page, "/my-alerts")).path, "/settings");
  assert.match((await open(page, "/settings")).text, /Settings[\s\S]*Pause alerts[\s\S]*Your choices/);
  assert.equal((await open(page, "/sign-in")).path, "/settings");
  assert.equal((await open(page, "/sign-in?next=/latest")).path, "/latest");
  assert.equal((await open(page, "/sign-in?next=//evil.test")).path, "/settings");

  // Ask can be limited to a city's department, and Settings asks where they work (M.10, M.10b).
  await open(page, "/");
  assert.deepEqual(await page.locator("#chat-scope option").evaluateAll((o) => o.map((x) => x.value)), ["", "pmc", "pmc/water"]);
  await open(page, "/settings");
  assert.ok(await page.locator('#work-unit option[value="state/27"]').count());

  // The account menu: who is signed in, Settings, Sign out; Escape closes it.
  await open(page, "/latest");
  await page.locator(".account-btn").click();
  const menu = page.locator("#account-menu");
  assert.match(await menu.innerText(), /Signed in as Asha[\s\S]*Settings[\s\S]*Sign out/);
  await page.keyboard.press("Escape");
  assert.equal(await menu.count(), 0);
  await page.locator(".account-btn").click();
  await menu.getByRole("link", { name: "Settings" }).click();
  await page.waitForURL((u) => u.pathname === "/settings");
  await menu.waitFor({ state: "detached", timeout: 2000 });
  assert.match((await open(page, "/")).text, /20 of 20 questions left today/);
  assert.deepEqual(errors, []);
  await close();
});

test("translate: a GR needs no sign-in, your own document does", async () => {
  const out = await visitor(false);
  await open(out.page, "/translate");
  assert.equal(await out.page.locator("#tr-code").count(), 1);
  await out.page.fill("#tr-code", GR);
  await out.page.getByRole("button", { name: "Translate", exact: true }).click();
  await out.page.getByRole("alert").getByRole("link", { name: "Sign in" }).click();
  await out.page.waitForURL((u) => u.pathname === "/sign-in" && u.searchParams.get("next") === `/translate?code=${GR}`);
  await open(out.page, "/translate");
  await out.page.getByRole("button", { name: "Your document" }).click();
  await out.page.locator("main").getByRole("link", { name: "Sign in" }).click();
  await out.page.waitForURL((u) => u.pathname === "/sign-in" && u.searchParams.get("next") === "/translate?doc=new");
  assert.deepEqual(out.errors, []);
  await out.close();

  const { page, errors, close } = await visitor(true);
  await open(page, `/sign-in?next=${encodeURIComponent(`/translate?code=${GR}`)}`);
  await page.getByRole("heading", { name: `GR ${GR}` }).waitFor(); // back at the GR, translated with the session
  assert.equal((await open(page, `/sign-in?next=${encodeURIComponent("/translate?doc=new")}`)).path, "/translate");
  const input = page.locator('input[type="file"]');
  await input.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  assert.match(await page.getByRole("alert").innerText(), /file type/);
  await input.setInputFiles({ name: "नोटीस.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 mr") });
  assert.equal(await page.getByRole("alert").count(), 0);
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await page.waitForURL((u) => u.searchParams.get("doc") === DOC);
  assert.deepEqual(uploaded, { name: "नोटीस.pdf", body: "%PDF-1.4 mr" });
  await page.getByText("1 of 3 pages done").waitFor();
  await page.getByText("Page 2 of the original could not be translated").waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.compare img[src^="blob:"]').length === 2);
  const [saved] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download PDF" }).click()]);
  assert.equal(saved.suggestedFilename(), "नोटीस_English.pdf");
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  await page.getByRole("button", { name: "Translate another document" }).click();
  await input.waitFor({ state: "attached" });
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}.upload.png`, fullPage: true });
  assert.match((await open(page, "/translate?doc=66666666-6666-4666-8666-666666666666")).text, /no longer here/);
  assert.deepEqual(errors, []);
  await close();
});

test("every nav link works from every page, in both states", async () => {
  for (const signedIn of [false, true]) {
    const { page, errors, close } = await visitor(signedIn);
    await open(page, "/");
    const links = await page.locator("header nav a").evaluateAll((as) => as.map((a) => [a.textContent.trim(), a.getAttribute("href")]));
    assert.deepEqual(links.map(([name]) => name), ["Ask", "Latest GRs", "Translate"], "the nav has its links");
    assert.equal(await page.locator("footer a", { hasText: "How matching works" }).getAttribute("href"), "/how");
    for (const from of PAGES) {
      for (const [name, href] of links) {
        await open(page, from);
        await page.locator("header nav a", { hasText: name }).click();
        await page.waitForURL((u) => u.pathname === href);
        // The address changes a moment before React redraws: wait (up to 5 s) for the nav to agree.
        const settled = await page.waitForFunction((want) => {
          const current = [...document.querySelectorAll("header nav a[aria-current=page]")].map((a) => a.textContent.trim());
          return current.length === 1 && current[0] === want;
        }, name, { timeout: 5000 }).then(() => true, () => false);
        const current = await page.locator("header nav a[aria-current=page]").allInnerTexts();
        assert.ok(settled, `only ${name} should be marked current (from ${from}), not ${JSON.stringify(current)}`);
        await page.waitForLoadState("networkidle");
        const text = await page.locator("main").first().innerText();
        assert.ok(text.trim().length > 0, `${name} from ${from} shows a page`);
        if (signedIn) assert.doesNotMatch(text, SIGN_UP, `${name} from ${from} offers sign-up when signed in`);
      }
    }
    assert.deepEqual(errors, [], signedIn ? "signed in" : "signed out");
    await close();
  }
});

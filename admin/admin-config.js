// Runtime config for the admin console. Empty values = same origin (console served by the API).
// When hosting this folder as a standalone static site, `node scripts/build-static.js admin` regenerates this file from env.
window.__API_BASE__ = window.__API_BASE__ || "";
window.__PORTAL_URL__ = window.__PORTAL_URL__ || "";

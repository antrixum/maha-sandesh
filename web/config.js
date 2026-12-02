// Runtime config for the public portal. Empty values = same origin (portal served by the API).
// When hosting this folder as a standalone static site, `node scripts/build-static.js web` regenerates this file from env.
window.__API_BASE__ = window.__API_BASE__ || "";
window.__ADMIN_URL__ = window.__ADMIN_URL__ || "";

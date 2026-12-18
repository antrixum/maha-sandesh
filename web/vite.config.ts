import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// The legal pages are plain HTML in public/. The API serves them without ".html"; do the same in dev.
const LEGAL = /^\/(privacy|terms|sms-consent)(?=$|\?)/;
const legalPages: Plugin = {
  name: "legal-pages",
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      if (req.url) req.url = req.url.replace(LEGAL, "/$1.html");
      next();
    });
  },
};

const api = process.env.API_PROXY || "http://localhost:3000";

export default defineConfig({
  plugins: [react(), legalPages],
  server: {
    port: 5173,
    proxy: { "/api": api, "/translations": api },
  },
});

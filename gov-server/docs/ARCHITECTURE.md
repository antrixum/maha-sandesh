# Source layout

```
src/
  index.ts                 # HTTP server, cron jobs, process lifecycle
  config/
    index.ts               # APP_ENV, tables, cron, logging, WhatsApp settings
  lib/
    logger.ts              # Structured JSON logger
    dateUtils.ts           # GR date parsing / retention helpers
  domain/
    resolution.ts          # ScrapedResolution model + reference-id helpers
    departments.ts         # Department catalog + interest-code helpers
  repositories/
    resolutionRepository.ts  # Supabase reads/writes + retention cleanup
  services/
    resolutionScraper.ts     # Playwright scrape + sync orchestration
    resolutionNotifier.ts    # User↔GR matching + WhatsApp send
    whatsappClient.ts        # whatsapp-web.js / Puppeteer client
```

**Dependency direction:** `index` → `services` → `repositories` → `domain` / `lib` / `config`.  
Services may call other services (notifier → WhatsApp). Repositories call notifier after insert candidates are known.

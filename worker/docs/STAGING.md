# Staging & production setup

This project uses **one Supabase project** with separate tables per environment.

| `APP_ENV` | GR table | Users table |
|-----------|----------|-------------|
| `development` / `staging` | `gov-res-staging` | `gov-users-staging` |
| `production` | `gov-res` | `gov-users` |

Only `APP_ENV=production` writes to live tables.

## 1. Create staging tables

Supabase MCP DDL timed out from this environment, so run the SQL manually:

1. Open [Supabase Dashboard](https://supabase.com/dashboard) → your project
2. **SQL Editor** → New query
3. Paste and run [`sql/001_create_staging_tables.sql`](../sql/001_create_staging_tables.sql)

That script:

- Creates `gov-res-staging` and `gov-users-staging`
- Adds a `gr_date` index on both GR tables (helps cleanup scans)
- Copies all production users into staging for safe WhatsApp testing

## 2. Local / VM `.env`

**Staging (test users + staging GRs):**

```env
APP_ENV=staging
LOG_LEVEL=info
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=...
```

**Production (error logs only):**

```env
APP_ENV=production
# LOG_LEVEL defaults to error when APP_ENV=production
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=...
```

Verify which tables the process will use:

```bash
curl -s http://localhost:3000/health | jq
# → "tables": { "res": "gov-res-staging", "users": "gov-users-staging" }
```

## 3. Testing WhatsApp on staging

1. Set `APP_ENV=staging`
2. Optionally trim `gov-users-staging` to only your test phone numbers in the Table Editor
3. Run a scrape — new GRs land in `gov-res-staging` only
4. Production `gov-res` / `gov-users` stay untouched

## 4. Retention cleanup

Daily cron (`CLEANUP_CRON`, default `0 2 * * *`) deletes GR rows whose `gr_date` is older than `GR_RETENTION_DAYS`. The default, 0, keeps every GR.

`gr_date` is stored as `DD-MM-YYYY` text; cleanup parses that format in app code.

Manual trigger:

```bash
curl -X POST http://localhost:3000/admin/cleanup
```

## 5. Optional: separate Supabase projects

If you later want fully isolated projects (recommended at larger scale):

1. Create a second Supabase project for staging
2. Run the same table DDL (`gov-res`, `gov-users`) there
3. Point staging VM `.env` at the staging project URL + service role key
4. Keep `APP_ENV=staging` or override table names explicitly

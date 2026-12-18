> **Production has moved to Docker on AG1.** The worker now runs as the `mahasandesh-worker` container (image `ghcr.io/antrixum/mahasandesh-worker`, built from `worker/Dockerfile` and deployed by `.github/workflows/build-deploy.yml`; see the repo README). This VM guide is kept for reference only.
>
> **Moving the WhatsApp session from a VM to AG1** (optional; otherwise just scan a new QR):
> 1. On the VM, stop the worker so only one copy ever runs: `pm2 stop gov-server` or `sudo systemctl stop gov-server`, then `tar czf wwebjs.tgz -C ~/workspace/gov/gov-server .wwebjs_auth` (adjust the path).
> 2. Copy `wwebjs.tgz` to AG1, then load it into the volume before the worker first starts:
>    `docker run --rm -v mahasandesh-wwebjs:/dst -v "$PWD":/src alpine sh -c 'tar xzf /src/wwebjs.tgz -C /tmp && cp -a /tmp/.wwebjs_auth/. /dst/ && chown -R 1001:1001 /dst'`
>    (`1001` is `pwuser` in the Playwright image; check with `docker run --rm --entrypoint id ghcr.io/antrixum/mahasandesh-worker:main`.)
> 3. Start or redeploy, then check `docker logs -f mahasandesh-worker`. If a QR code is printed there, scan it with WhatsApp > Linked devices.

# Deploying gov-server on Google Cloud (e2-micro)

> **Monorepo note:** gov-server now lives in the `worker/` folder of the maha-sandesh repo. To deploy from there, clone `https://github.com/antrixum/maha-sandesh.git` and run every command below from `maha-sandesh/worker`, wherever this guide says `gov-server/`. The PM2 app and systemd service keep the name `gov-server`.

Guide for running this app on a small GCP VM. Covers VM setup, Git auth, build, browser dependencies, running in the background, logs, and common errors encountered during deployment.

## What this app does

`gov-server` is a **long-running background worker**, not a typical public web API. See [ARCHITECTURE.md](./ARCHITECTURE.md) for the source folder layout.

- **Express** listens on port 3000 (`/` and `/health`)
- **WhatsApp Web** stays connected via Puppeteer/Chromium (session cached in `.wwebjs_auth/`)
- **Scrape cron** (default every 10 min) scrapes Maharashtra GR website with Playwright, syncs to Supabase, and sends WhatsApp alerts
- **Daily cleanup cron** deletes nothing by default; set `GR_RETENTION_DAYS=N` to delete GR rows older than N days (`gr_date`)
- `APP_ENV` selects staging vs production tables (see [STAGING.md](./STAGING.md))

Both WhatsApp (Puppeteer) and the scraper (Playwright) need Chromium and system libraries on the VM.

## VM sizing


| Machine      | RAM  | Notes                                                  |
| ------------ | ---- | ------------------------------------------------------ |
| **e2-micro** | 1 GB | Works with swap; may OOM during hourly scrape          |
| **e2-small** | 2 GB | Recommended if Chromium crashes or process gets killed |


Rough memory use:

- Node.js: ~80–150 MB
- WhatsApp Chromium (always on): ~250–450 MB
- Playwright Chromium (during scrape): ~200–400 MB

**Add swap on e2-micro** (see [Swap setup](#swap-setup-1-gb-ram)).

e2-micro free tier applies only in `us-central1`, `us-west1`, and `us-east1`.

---



## 1. Create the VM

```bash
gcloud compute instances create gov-vm2 \
  --machine-type=e2-micro \
  --zone=us-central1-a \
  --image-family=ubuntu-2204-lts \
  --image-project=ubuntu-os-cloud \
  --boot-disk-size=20GB \
  --tags=gov-server
```

Allow SSH only (no need to expose port 3000 publicly):

```bash
gcloud compute firewall-rules create allow-ssh-gov-server \
  --allow=tcp:22 \
  --target-tags=gov-server
```

SSH in via GCP Console browser terminal or:

```bash
gcloud compute ssh gov-vm2 --zone=us-central1-a
```

---



## 2. System setup



### Install Node.js 22

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v   # should show v22.x
```



### Install Chromium / Playwright system dependencies

Required for both Playwright (scraper) and Puppeteer (WhatsApp):

```bash
sudo apt update
sudo npx playwright install-deps chromium
```

If that fails, install manually:

```bash
sudo apt install -y \
  libcups2 libnss3 libatk-bridge2.0-0 libdrm2 libxkbcommon0 \
  libgbm1 libasound2 libxshmfence1 fonts-liberation \
  libgtk-3-0 libx11-xcb1 libxcomposite1 libxdamage1 \
  libxfixes3 libxrandr2 libpango-1.0-0 libcairo2 \
  ca-certificates wget xdg-utils
```



### Swap setup (1 GB RAM)

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -h   # verify Swap line shows ~2G
```

---



## 3. Git authentication (SSH)

Cloning with `git@github.com:...` requires an SSH key on the VM.

### Generate a key on the VM

```bash
ssh-keygen -t ed25519 -C "gov-vm2" -f ~/.ssh/id_ed25519 -N ""
cat ~/.ssh/id_ed25519.pub
```

Copy the full public key line.

### Add to GitHub

**Option A — Account SSH key** (access all your repos):

GitHub → **Settings** → **SSH and GPG keys** → **New SSH key**

**Option B — Deploy key** (repo-only, more locked down):

Repo → **Settings** → **Deploy keys** → **Add deploy key**

### Test and clone

```bash
ssh -T git@github.com
# Expected: Hi <username>! You've successfully authenticated...

mkdir -p ~/workspace/gov
cd ~/workspace/gov
git clone git@github.com:antrixum/maha-sandesh.git
cd maha-sandesh/worker   # formerly the standalone GitArya27/gov-server repo
```



### Alternative: HTTPS + Personal Access Token

```bash
git clone https://github.com/antrixum/maha-sandesh.git
# Username: GitHub username
# Password: paste PAT (not your GitHub password)
```

---



## 4. Build and install

**Important:** run all `npm` commands from the directory that contains `package.json` (the cloned `gov-server` folder, not its parent).

```bash
cd ~/workspace/gov/gov-server

# Install all deps (TypeScript is a devDependency — needed for build)
npm ci

npm run build

# Playwright browser binary for the scraper
npx playwright install chromium

# Optional: remove dev deps after build to save disk
npm prune --omit=dev
```

Verify build output:

```bash
ls dist/index.js
```



### Environment file

`.env` is gitignored — create it on the VM manually:

```bash
cp .env.example .env
nano .env
```

Required variables:

```env
APP_ENV=production
PORT=3000
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
```

`APP_ENV=production` → `gov-res` / `gov-users` and **error-only logs** by default.  
For staging VMs use `APP_ENV=staging` after running `sql/001_create_staging_tables.sql` (see [STAGING.md](./STAGING.md)).

See `.env.example` for optional tuning (cron, retention, WhatsApp delays).

---



## 5. First run (foreground — for WhatsApp QR)

Run once in the foreground to scan the WhatsApp QR code:

```bash
cd ~/workspace/gov/gov-server
node dist/index.js
```

On first run, a QR code prints in the terminal (it is only printed to the console, never sent to Discord). Scan it with WhatsApp mobile app. Session is saved to `.wwebjs_auth/` — subsequent restarts skip the QR step.

Stop with `Ctrl+C` after confirming it works, then set up systemd below.

---



## 6. Run in background (survives closing browser SSH)

**Do not** rely on `node dist/index.js` in a foreground terminal — closing the GCP browser SSH tab kills the process.

### Recommended: systemd

Create the service file:

```bash
sudo nano /etc/systemd/system/gov-server.service
```

Paste (adjust `User` and `WorkingDirectory` if your paths differ):

```ini
[Unit]
Description=gov-server scraper + WhatsApp notifier
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=singharya2792
WorkingDirectory=/home/singharya2792/workspace/gov/gov-server
Environment=NODE_ENV=production
Environment=APP_ENV=production
ExecStart=/usr/bin/node dist/index.js
Restart=on-failure
RestartSec=10

[Install]
WantedBy=multi-user.target
```

**Save carefully in nano:** filename must be exactly `/etc/systemd/system/gov-server.service` (not `.servicem-a` or other typos).

Enable and start:

```bash
sudo systemctl daemon-reload
sudo systemctl enable gov-server
sudo systemctl start gov-server
sudo systemctl status gov-server
```

After `active (running)`, you can **close the browser SSH tab** — the server keeps running.

### Quick alternative: tmux

```bash
tmux new -s gov
cd ~/workspace/gov/gov-server
node dist/index.js
# Detach: Ctrl+B, then D
# Reattach later: tmux attach -t gov
```



### Optional install path (`/opt`)

Using `/opt/gov-server` is a convention, not required. Home directory works fine:

```bash
# Optional — only if you prefer /opt
sudo mkdir -p /opt/gov-server
sudo chown $USER:$USER /opt/gov-server
cd /opt/gov-server
```

If you use `/opt`, update `WorkingDirectory` in the systemd unit accordingly.

---



## 7. Logs and monitoring



### View logs (systemd / journald)

```bash
# Live tail — use for WhatsApp QR, scrape output, errors
sudo journalctl -u gov-server -f

# Last 100 lines
sudo journalctl -u gov-server -n 100

# Since today
sudo journalctl -u gov-server --since today

# Last hour
sudo journalctl -u gov-server --since "1 hour ago"
```



### Service status

```bash
sudo systemctl status gov-server
```



### Health check

```bash
curl http://localhost:3000/health
```

Expected response shape:

```json
{
  "status": "ok",
  "whatsapp": "ready",
  "uptime": 123.45,
  "timestamp": "2026-06-06T..."
}
```

`whatsapp` may show `"initialising"` until the client is ready.

### Health check from your laptop (SSH tunnel)

```bash
gcloud compute ssh gov-vm2 --zone=us-central1-a -- -L 3000:localhost:3000
```

Then open `http://localhost:3000/health` locally.

### Service control

```bash
sudo systemctl stop gov-server
sudo systemctl restart gov-server
```



### Optional: Monit

Not required — systemd already restarts on failure. Use Monit if you want a web UI or email alerts.

```bash
sudo apt install -y monit
sudo nano /etc/monit/conf.d/gov-server
```

```conf
check process gov-server matching "node dist/index.js"
  start program = "/bin/systemctl start gov-server"
  stop program  = "/bin/systemctl stop gov-server"
  if does not exist for 2 cycles then restart

check host gov-health with address 127.0.0.1
  if failed port 3000 protocol http
     request "/health"
     status = 200
     for 3 cycles
  then restart
```

```bash
sudo monit reload
sudo monit status
```

---



## 8. WhatsApp session persistence

After first QR scan, back up the session directory:

```bash
tar -czf ~/wwebjs_auth-backup.tgz -C ~/workspace/gov/gov-server .wwebjs_auth
```

Keep `.wwebjs_auth/` on the VM across redeploys. Without it, you must scan the QR again.

---



## 9. Deploying updates

```bash
cd ~/workspace/gov/gov-server
git pull
npm ci
npm run build
npm prune --omit=dev   # optional
sudo systemctl restart gov-server
sudo journalctl -u gov-server -n 30
```

---



## 10. Manual scrape / cleanup (without waiting for cron)

Scrape cron defaults to every 10 minutes (`SCRAPE_CRON`). Cleanup runs daily at 02:00 (`CLEANUP_CRON`).

### Via HTTP (no auth token required)

While the service is running (`systemd` or foreground), trigger jobs with a plain POST. No `ADMIN_TOKEN` or headers needed — port 3000 is local-only on the VM.

```bash
# Full scrape + Supabase sync + WhatsApp notifications
curl -X POST http://localhost:3000/admin/scrape

# Delete GRs older than GR_RETENTION_DAYS (default 0: delete nothing)
curl -X POST http://localhost:3000/admin/cleanup
```

Expected success response:

```json
{ "status": "ok" }
```

Cleanup also returns counts:

```json
{ "status": "ok", "result": { "scanned": 100, "deleted": 12, "unparseable": 0 } }
```

Watch progress in logs:

```bash
sudo journalctl -u gov-server -f
```



### Via CLI (one-off Node process)

```bash
cd ~/workspace/gov/gov-server
node dist/services/resolutionScraper.js           # full scrape + sync
node dist/services/resolutionScraper.js --sync-only   # re-sync existing JSON only
```

---



## Troubleshooting



### `error: src refspec main does not match any` (git push)

No commits exist yet. Commit first, then push:

```bash
git add .
git commit -m "Initial commit"
git push -u origin main
```



### `Permission denied (publickey)` (git clone)

VM has no SSH key registered with GitHub. See [Git authentication](#3-git-authentication-ssh).

### `Could not read package.json` / `ENOENT`

Wrong directory. `cd` into the cloned repo folder:

```bash
cd ~/workspace/gov/gov-server
ls package.json
```



### `tsc: not found` (npm run build)

Dev dependencies not installed. Run `npm ci` (not `npm ci --omit=dev`) before building.

### `libcups.so.2: cannot open shared object file`

Chromium system libraries missing:

```bash
sudo npx playwright install-deps chromium
```



### Process dies when closing browser SSH

App was running in foreground. Use [systemd](#recommended-systemd) or [tmux](#quick-alternative-tmux).

### OOM / Chromium killed during scrape

```bash
dmesg | grep -i "killed process"
free -h
```

Fixes: increase swap to 4 GB, or upgrade to **e2-small**.

### systemd service not found

Check filename is exactly `gov-server.service`:

```bash
ls /etc/systemd/system/gov-server.service
sudo systemctl daemon-reload
```

---



## Quick reference


| Task           | Command                                            |
| -------------- | -------------------------------------------------- |
| Start service  | `sudo systemctl start gov-server`                  |
| Stop service   | `sudo systemctl stop gov-server`                   |
| Restart        | `sudo systemctl restart gov-server`                |
| Status         | `sudo systemctl status gov-server`                 |
| Live logs      | `sudo journalctl -u gov-server -f`                 |
| Health         | `curl http://localhost:3000/health`                |
| Build          | `npm ci && npm run build`                          |
| Manual scrape  | `curl -X POST http://localhost:3000/admin/scrape`  |
| Manual cleanup | `curl -X POST http://localhost:3000/admin/cleanup` |
| CLI scrape     | `node dist/services/resolutionScraper.js`          |


---



## What you do not need

- **Docker** — extra overhead on 1 GB RAM; systemd is simpler
- **Public port 3000** — app is a background workecleanr; SSH + localhost health checks are enough
- `**/opt` directory** — `~/workspace/gov/gov-server` works fine if systemd paths match


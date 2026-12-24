# Shashi Tech Cloud Streaming

Private, single-administrator 24/7 YouTube livestream automation platform. All video storage, FFprobe inspection, playlist looping, server-side scheduling, and FFmpeg RTMP broadcasting run independently on your Linux cloud server — your Mac can stay completely switched off once a stream is started.

## Architecture

- **Frontend (Netlify):** React 19, TypeScript, Vite, Tailwind CSS, Recharts. Communicates with the backend over HTTPS via `VITE_API_BASE_URL` using HTTP-only session cookies and `X-Requested-With` CSRF protection. Netlify never runs FFmpeg or long-lived tasks.
- **Backend (Oracle Cloud Compute):** Node.js 22 LTS, Express, SQLite (`node:sqlite` with WAL mode), persistent block disk storage, FFmpeg, FFprobe, managed by `systemd` (`deploy/shashitech-streaming.service`) behind Caddy HTTPS.
- **Security:** Single admin (`admin@shashitech.com`), bcrypt password hashing (cost 12), HTTP-only cookies, login rate limiting and temporary lockout after 5 failed attempts, AES-256-GCM encryption for stream keys at rest, automatic secret redaction in logs, parameterized SQL queries, path confinement, and injection-safe `spawn(..., { shell: false })` FFmpeg invocations.

## Oracle Cloud Always Free Resources (Verify in Your Region)

Before provisioning, verify current eligibility inside your OCI tenancy console:

- **ARM Ampere A1 Flex (`VM.Standard.A1.Flex`):** Monthly Always Free allowance of 1,500 OCPU-hours and 9,000 GB-hours (equivalent to **2 OCPUs and 12 GB RAM** continuously). Scales network bandwidth at roughly 1 Gbps per OCPU (~2 Gbps at 2 OCPUs). *Note: Some regions experience "Out of capacity" errors on A1.Flex; try another availability domain or choose a different home region before signing up.*
- **AMD Micro (`VM.Standard.E2.1.Micro`):** Up to 2 instances (1/8 OCPU, 1 GB RAM). Too small for real-time 1080p software encoding (`libx264`), though `-c:v copy` passthrough of pre-encoded H.264/AAC files can work for a single stream.
- **Block Storage:** 200 GB total Always Free across boot and attached block volumes. Throughput is bounded by VM network bandwidth (~120 MB/s per 1 Gbps).
- **Outbound Egress:** 10 TB/month free globally across Always Free and paid resources. Example: a continuous 24/7 stream at 4.5 Mbps uses roughly 1.4 TB/month of egress.

> No automated script provisions an Oracle Cloud account or VM for you. Create the tenancy and VM manually in the OCI Console, then run the setup script below on the VM.

## 1. Oracle Cloud Server Setup

1. Create an Ubuntu 22.04/24.04 VM (recommended: `VM.Standard.A1.Flex`, 2 OCPUs / 12 GB RAM, 100–200 GB boot/block volume).
2. In your OCI VCN **Security List**, allow ingress TCP ports **80** and **443** (plus **22** restricted to your IP for SSH).
3. Point a DNS `A` record (e.g., `api.stream.shashitech.com`) to the VM's public IP.
4. Clone this repository into `/opt/shashitech` on the VM and run:
   ```bash
   sudo bash /opt/shashitech/deploy/setup-oracle-cloud.sh
   ```
5. Edit `/opt/shashitech/.env`:
   - Set `APP_URL` and `ALLOWED_ORIGINS` to your Netlify site URL (e.g., `https://your-site.netlify.app`).
   - Optionally set `ADMIN_PASSWORD` for initial bootstrap (or leave blank to claim the account once via the browser UI).
   - Keep the generated `SESSION_SECRET` and `STREAM_KEY_ENCRYPTION_KEY` securely backed up.
6. Copy `deploy/Caddyfile.example` to `/etc/caddy/Caddyfile`, replace the domain name, and reload Caddy:
   ```bash
   sudo systemctl reload caddy
   sudo systemctl restart shashitech-streaming
   ```

## 2. Netlify Frontend Deployment

1. Push this repository to GitHub (`.env` and `data/` are excluded by `.gitignore`).
2. Import the repository in Netlify. `netlify.toml` already configures:
   - Build command: `npm run build`
   - Publish directory: `dist`
   - SPA fallback routing and security headers.
3. In **Netlify Site Settings -> Environment variables**, add:
   - `VITE_API_BASE_URL` = `https://api.stream.shashitech.com` (your Oracle Cloud Caddy HTTPS URL, no trailing slash).
4. Trigger a deploy.

## 3. Initial Administrator Setup

- Default email: `admin@shashitech.com` (override via `ADMIN_EMAIL`).
- Public registration is disabled.
- If `ADMIN_PASSWORD` is unset on first launch, opening the app shows a locked-once **Initial Administrator Setup** form. Once submitted, setup locks permanently.
- Change your password anytime inside **Settings**.

## 4. API Overview

| Route | Auth | Purpose |
| :--- | :--- | :--- |
| `GET /api/system/ping` | Public | Minimal liveness probe |
| `GET /api/auth/status` | Public | Non-sensitive setup/session state |
| `POST /api/auth/setup` | Locked once set | One-time admin account claim |
| `POST /api/auth/login` | Public (rate limited) | Authenticate single admin, sets HTTP-only cookie |
| `POST /api/auth/logout` | Cookie | Revokes session in SQLite |
| `POST /api/auth/change-password` | Admin | Updates bcrypt hash & revokes other sessions |
| `GET /api/dashboard` | Admin | Real counts, CPU/RAM/disk, FFmpeg/FFprobe status |
| `POST /api/uploads/init`, `PUT /api/uploads/:id/chunk`, `POST /api/uploads/:id/complete` | Admin | Chunked resumable video upload + FFprobe + thumbnail |
| `GET/PATCH/DELETE /api/videos/*` | Admin | Search/sort/filter, rename, bulk delete, Range preview |
| `GET/POST/PATCH/DELETE /api/playlists/*` | Admin | Playlist CRUD, add/remove items, drag-and-drop reorder |
| `GET/POST/PATCH/DELETE /api/streams/*` | Admin | Stream configs with AES-256-GCM encrypted keys (masked on read) |
| `POST /api/streams/:id/{start,stop,restart}` | Admin | Manage persistent background FFmpeg jobs |
| `GET /api/streams/:id/events` | Admin | Server-Sent Events stream for live redacted logs |
| `GET/POST/PATCH/DELETE /api/schedules/*` | Admin | Server-side persistent one-time & recurring schedules |
| `GET /api/history`, `/api/analytics`, `/api/storage` | Admin | Real session history, server analytics, disk usage |
| `GET/POST/DELETE /api/system/backups*` | Admin | SQLite hot backup (`VACUUM INTO`), download, restore |
| `GET /api/system/health`, `POST /api/system/test-connection` | Admin | Binary versions, host specs, DB/storage probes |

## 5. Honest Status & Limitations

- **FFmpeg vs RTMP vs YouTube Ingest:** The dashboard separately reports whether the OS FFmpeg process is alive, whether FFmpeg has begun pushing FLV/RTMP frames, and YouTube ingest verification (marked `Unverified` because official YouTube Data API OAuth is not configured).
- **Analytics:** Displays real server, storage, network, and broadcast session metrics only. YouTube views, viewers, and watch time are not fabricated.
- **Unverified Without Live Cloud/YouTube Credentials:** End-to-end live broadcast ingestion to YouTube Studio, OCI VM reboot recovery, and Netlify-to-OCI cross-origin HTTPS cookies must be verified after you deploy to your own Oracle Cloud VM and Netlify site.

## 6. Local Commands

```bash
npm run dev     # Start Express + Vite dev server on port 3000
npm run build   # Build production frontend bundle to dist/
npm run lint    # Run TypeScript type check (tsc --noEmit)
npm test        # Run automated backend unit tests
```

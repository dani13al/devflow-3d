# DevFlow 3D

A full-stack personal productivity platform for developers and students built with React, TypeScript, Express, SQLite (`node:sqlite`), Three.js, and Web Push / PWA support.

## Requirements

- **Node.js 22+** (uses the built-in `node:sqlite` driver)
- **npm 10+** (no `--legacy-peer-deps` required)

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Copy environment template and adjust values
cp .env.example .env

# 3. Start development server (frontend + backend on port 3000)
npm run dev
```

## Production Build & Run

```bash
npm install
npm run build
npm start
```

- `npm run build` compiles the Vite frontend into `dist/` and bundles `server.ts` into `server.js`.
- `npm start` runs `node server.js` on `PORT` (default `3000`).

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `PORT` | No | `3000` | HTTP server port |
| `APP_URL` | Recommended | — | Public origin allowed by CORS and used in links |
| `DATABASE_PATH` | No | `./data/devflow.db` | Path to SQLite database file |
| `UPLOAD_DIR` | No | `./data/uploads` | Directory for uploaded attachments |
| `GEMINI_API_KEY` | Optional | — | Server-side key for AI Productivity Assistant (`/api/ai/*`) |
| `VAPID_PUBLIC_KEY` | Optional | — | Public VAPID key for real Web Push notifications |
| `VAPID_PRIVATE_KEY` | Optional | — | Private VAPID key for real Web Push notifications |
| `VAPID_SUBJECT` | Optional | `mailto:admin@devflow.local` | Contact URI for Web Push VAPID claims |
| `API_RATE_LIMIT_MAX` | No | `300` | Max `/api` requests per minute per user/IP |

### Configuring Real Web Push (VAPID)

Generate a key pair with the built-in script:

```bash
npm run vapid:generate
```

Copy `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` into your `.env` file and restart the server.

- When VAPID keys are **configured**, Settings lets you subscribe the browser Service Worker and click **Send test push**. Expired subscriptions returning HTTP `404` or `410` are deleted automatically.
- Push notifications include **Start Task** (opens `/focus?taskId=...&autostart=1`) and **Snooze (10m)** (calls `POST /api/v1/notifications/snooze`) actions handled by `public/sw-push.js`.
- When VAPID keys are **not configured**, Settings clearly shows **Push not configured** while in-app notifications continue to work normally.

### Configuring Gemini AI Assistant

Set `GEMINI_API_KEY` in `.env` (or your hosting provider's secrets panel). The key is used strictly server-side and never exposed to the client.

## API Versioning & Security

- All REST endpoints are available under both `/api/*` and `/api/v1/*`.
- Security headers (including tuned CSP) are set via `helmet`.
- Global `/api` rate limiting defaults to `300 req/min` per authenticated token or IP (returning `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and HTTP `429` when exceeded). Auth endpoints have a stricter `25 req/min` limit.
- File uploads validate Magic Bytes (PNG, JPG, GIF, PDF, ZIP/DOCX/XLSX, MP4), reject SVG and HTML inline rendering, and sanitize original filenames.
- Task XP anti-cheat ensures XP is awarded at most once per task and only when either a completed focus session meets `min(5 min, 50% estimated)` or a linked report contains at least 20 trimmed characters in its summary.

## Database Notes & Table Roles

DevFlow 3D uses SQLite in WAL mode with persistent migrations in `server/migrations.ts`:

- `users` + `user_settings`: Core account record paired with normalized settings (`user_settings` synced on register/login/profile update).
- `time_entries` + `focus_sessions` + `focus_breaks`: `time_entries` maintains backwards-compatible timer history and active session queries, while `focus_sessions` and `focus_breaks` store normalized session metrics and pause/resume break intervals.
- `attachments` + `file_metadata`: Uploaded file records enriched with sanitized filenames, verified Magic Bytes type, SHA-256 hash, and inline-display safety flag.
- `streak_history`: Daily snapshot of active streak days, total XP, focus minutes, and completed tasks.
- `tasks`: Includes `recurrence` (`none`, `daily`, `weekly`, `monthly`, `yearly`, `custom`), `recurrence_days_json`, `recurrence_parent_id`, `recurrence_dedupe_key` (unique index preventing duplicate spawned tasks), and `xp_awarded` (one-time XP guard).

> `./data/` (database, `-wal`, `-shm`, and uploads) is excluded from Git via `.gitignore`.

## Backup & Restore

### Backup (safe while server is running)

```bash
sqlite3 ./data/devflow.db ".backup './backup-devflow.db'"
tar -czf ./backup-uploads.tar.gz ./data/uploads
```

### Restore

1. Stop the Node server.
2. Replace `./data/devflow.db` (and remove stale `devflow.db-wal` / `devflow.db-shm`).
3. Extract `./backup-uploads.tar.gz` into `./data/uploads`.
4. Start the server again with `npm start`.

## Deployment Checklist

- Run on **Node.js 22+**.
- Mount a **persistent volume** for `./data` (or point `DATABASE_PATH` and `UPLOAD_DIR` to the mounted disk) so tasks, sessions, and uploads survive restarts.
- Serve over **HTTPS** in production so Service Worker installation and Web Push subscriptions work on mobile and desktop browsers.
- Configure `APP_URL`, `GEMINI_API_KEY`, and `VAPID_*` as runtime secrets.

## Testing

Run the automated test suite (`node:test`):

```bash
npm test
```

Tests run against isolated temporary SQLite databases and upload directories under `/tmp` and never modify `./data/devflow.db`.

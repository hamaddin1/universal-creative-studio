# Backend — Phase 3 (implemented, zero dependencies)

Run: `node backend/server.js` → studio + API at `http://localhost:8787`
Data: `backend/data/db.json` (override `UCS_DATA_DIR`), atomic writes, mode 0600.
For multi-server production migrate to PostgreSQL (`schema.sql`).

## Implemented and tested (tests/phase3.test.js, 49 tests)
- **Accounts:** signup/login/logout, scrypt password hashing (salted, timing-safe
  compare), hashed session tokens in HttpOnly SameSite=Lax cookies, profile
  update, password change, email-verification + password-reset token flows
  (hashed, expiring, single-use). First user = admin, others = user.
- **Projects:** CRUD, owner/team permissions, optimistic-concurrency conflict
  detection (409 + serverVersion), revision snapshots (last 50), restore.
- **Teams:** create, invite by email with role (admin/editor/viewer), accept
  invite (email must match), role change, member removal, activity history.
- **Assets:** metadata + image data-URL storage with type/size validation.
- **AI proxy:** text-to-image / image-to-image / design / assistant / variations
  forwarded server-side with `AI_API_KEY` from env only. Not configured →
  **501 configuration-required, never a fake result.** Login + rate limit required.
- **Local assistant:** `/api/assistant/suggest` rule-based prompt improvement,
  explicitly `isAI: false`.
- **Security:** CSRF double-submit on mutations, rate limits (login/signup/AI/API),
  CORS allowlist with credentials, security headers, body-size caps, input
  validation, private-data isolation (other users' projects return 404),
  static-file allowlist + traversal guard, no secrets in frontend.
- **Backup:** `POST /api/admin/backup` (admin) writes timestamped JSON backup;
  restore via `store.restoreFrom(file)` (tested).

## Requires external configuration (honest)
- **AI generation:** set `AI_PROVIDER_URL` + `AI_API_KEY` (paid provider = owner
  approval first). No key → configuration-required status in UI + API.
- **Email delivery:** no SMTP configured; verification/reset/invite tokens are
  generated and endpoints work, but sending email needs a mail provider.
  Invite token is returned to the inviter to share manually meanwhile.
  `UCS_DEV_TOKENS=1` exposes verify/reset tokens in responses for LOCAL testing
  only — never enable in production.
- **Real-time collaboration:** not WebSocket/CRDT. Current model = save +
  version conflict detection + revisions + activity. Simultaneous editing is
  protected (409), not live-merged.
- **Hosting/HTTPS:** local server only; public deploy + TLS + `UCS_COOKIE_SECURE=1`
  + `ALLOWED_ORIGIN` needed for cross-device use over the internet. On the same
  network, other devices can use this server's LAN address.
- **MP4 render:** still needs ffmpeg worker (GIF export works locally).

## Env
`PORT` (8787), `AI_PROVIDER_URL`, `AI_API_KEY`, `ALLOWED_ORIGIN`
(comma list), `UCS_DATA_DIR`, `UCS_COOKIE_SECURE=1` behind HTTPS.

## Phase 4 additions (implemented + tested, tests/phase4.test.js)
- Cross-device sync: `GET /api/sync/pull?since=` (projects + deletion
  tombstones), `POST /api/sync/push` batch ops with clientOpId idempotency
  (retry = duplicate, never double-apply), per-op conflict results (409-style,
  never silent overwrite). Frontend offline queue (localStorage) with
  auto-retry on `online`, sync status, conflict choice UI (save-as-copy /
  discard mine).
- Realtime live notifications via SSE `GET /api/events` (project
  created/updated/deleted to owner + team members). This is genuine live
  notification + pull refresh, NOT CRDT co-editing; labelled honestly.
- DB v4: non-destructive migration (settings/templates/syncOps/tombstones),
  fsync durability, automatic rotating backups (keep 10,
  `UCS_AUTO_BACKUP_MS`), admin backup list + restore endpoint with
  traversal guard + pre-restore safety backup.
- User settings + cloud templates APIs; session list + revoke-other-devices;
  share project to team (owner only); invite rate limiting.
- Still requires configuration: AI provider key, email delivery, public
  HTTPS hosting. No fake AI/email/cloud claims.

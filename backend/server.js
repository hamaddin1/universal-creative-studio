'use strict';
/* Universal Creative Super Studio — Phase 4 backend.
   Run: node backend/server.js   (PORT env, default 8787)
   Real: accounts (scrypt hashing), sessions (hashed tokens, HttpOnly cookie),
   CSRF double-submit, rate limits, JSON DB persistence, projects + revisions
   with optimistic-concurrency conflict detection, teams/invites/roles,
   activity history, asset metadata with upload validation, AI proxy.
   Secrets ONLY via environment variables. AI key never in frontend.
   If AI provider/key not configured: 501 configuration-required, no fake.
   Email sending is NOT configured unless SMTP env is set (not implemented
   here): verification/recovery tokens are generated + hashed and the
   endpoints work, but delivery needs a mail provider — status is honest. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./db');

const PORT = +(process.env.PORT || 8787);
const AI_PROVIDER_URL = process.env.AI_PROVIDER_URL || '';
const AI_API_KEY = process.env.AI_API_KEY || '';
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGIN || 'http://localhost:8787,http://127.0.0.1:8787')
  .split(',').map(s => s.trim()).filter(Boolean);
const DEV_TOKENS = process.env.UCS_DEV_TOKENS === '1'; // local testing only
const SESSION_MS = 7 * 24 * 3600 * 1000;
const FRONTEND_DIR = path.join(__dirname, '..');

/* ---------- helpers ---------- */
const id = p => p + '_' + crypto.randomBytes(12).toString('hex');
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const now = () => Date.now();
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return 'scrypt$' + salt + '$' + hash;
}
function verifyPassword(pw, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const hash = crypto.scryptSync(pw, parts[1], 64);
  const expected = Buffer.from(parts[2], 'hex');
  return expected.length === hash.length && crypto.timingSafeEqual(expected, hash);
}
const cleanStr = (v, max) => (typeof v === 'string' ? v.slice(0, max || 200) : '');
const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;
function publicUser(u) {
  return { id: u.id, email: u.email, displayName: u.displayName, role: u.role,
    emailVerified: !!u.emailVerified, createdAt: u.createdAt };
}
function logActivity(db, userId, action, detail) {
  db.activity.push({ id: id('act'), userId, action, detail: cleanStr(detail, 300), at: now() });
  if (db.activity.length > 5000) db.activity.splice(0, db.activity.length - 5000);
}

/* ---------- rate limiting ---------- */
const buckets = new Map();
function rateLimit(key, limit, windowMs) {
  const t = now();
  const arr = (buckets.get(key) || []).filter(x => t - x < windowMs);
  arr.push(t); buckets.set(key, arr);
  return arr.length <= limit;
}

/* ---------- HTTP plumbing ---------- */
function corsOrigin(req) {
  const o = req.headers.origin || '';
  return ALLOWED_ORIGINS.includes(o) ? o : null;
}
function send(req, res, code, obj, extraHeaders) {
  const headers = { 'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };
  const o = corsOrigin(req);
  if (o) { headers['Access-Control-Allow-Origin'] = o; headers['Access-Control-Allow-Credentials'] = 'true';
    headers['Vary'] = 'Origin'; }
  Object.assign(headers, extraHeaders || {});
  res.writeHead(code, headers);
  res.end(JSON.stringify(obj));
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let data = ''; let size = 0;
    req.on('data', c => { size += c.length; if (size > (limit || 2e6)) { req.destroy(); reject(new Error('too-large')); return; } data += c; });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(new Error('bad-json')); } });
    req.on('error', reject);
  });
}
function cookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function sessionUser(db, req) {
  const token = cookies(req).ucs_session || '';
  if (!token) return null;
  const s = db.sessions.find(x => x.tokenHash === sha256(token) && x.expiresAt > now());
  if (!s) return null;
  return db.users.find(u => u.id === s.userId) || null;
}
function csrfOk(req) {
  const c = cookies(req);
  const header = req.headers['x-csrf-token'] || '';
  return !!c.ucs_csrf && header === c.ucs_csrf;
}
function startSession(db, res, user) {
  const token = crypto.randomBytes(32).toString('hex');
  const csrf = crypto.randomBytes(24).toString('hex');
  db.sessions.push({ id: id('ses'), userId: user.id, tokenHash: sha256(token), expiresAt: now() + SESSION_MS });
  const secure = process.env.UCS_COOKIE_SECURE === '1' ? '; Secure' : '';
  res.setHeader('Set-Cookie', [
    'ucs_session=' + token + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + (SESSION_MS / 1000) + secure,
    'ucs_csrf=' + csrf + '; SameSite=Lax; Path=/; Max-Age=' + (SESSION_MS / 1000) + secure]);
  return csrf;
}

/* ---------- permissions ---------- */
function teamRole(db, teamId, userId) {
  const m = db.members.find(x => x.teamId === teamId && x.userId === userId);
  return m ? m.role : null;
}
const ROLE_RANK = { viewer: 1, editor: 2, admin: 3, owner: 4 };
function projectAccess(db, project, user) {
  if (!project || !user) return null;
  if (project.ownerId === user.id) return 'owner';
  if (project.teamId) return teamRole(db, project.teamId, user.id);
  return null;
}
function publicProject(p, role) {
  return { id: p.id, ownerId: p.ownerId, teamId: p.teamId || null, deptId: p.deptId,
    name: p.name, data: p.data, version: p.version, role,
    createdAt: p.createdAt, updatedAt: p.updatedAt };
}

/* ---------- realtime updates (SSE, genuine live notifications) ----------
   Clients subscribe per authenticated user. Events are notifications only;
   data itself is fetched via the authorised APIs, and saves still use
   optimistic-concurrency conflict detection (409). This is live update
   notification, not CRDT co-editing, and is labelled as such. */
const sseClients = new Set();
function broadcast(userIds, event, data) {
  const payload = 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n';
  sseClients.forEach(c => { if (userIds.includes(c.userId)) { try { c.res.write(payload); } catch (e) {} } });
}
function projectAudience(db, project) {
  const ids = new Set([project.ownerId]);
  if (project.teamId) db.members.filter(m => m.teamId === project.teamId).forEach(m => ids.add(m.userId));
  return [...ids];
}
function teamAudience(db, teamId) {
  return db.members.filter(m => m.teamId === teamId).map(m => m.userId);
}

/* ---------- static frontend ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.json': 'application/json' };
const STATIC_OK = ['index.html', 'app.js', 'core.js', 'data.js', 'engine.js', 'editor.js', 'cloud.js', 'styles.css'];
function serveStatic(req, res, pathname) {
  const name = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (!STATIC_OK.includes(name)) return false;
  const file = path.join(FRONTEND_DIR, name);
  fs.readFile(file, (err, buf) => {
    if (err) { send(req, res, 404, { error: 'Not found' }); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(name)] || 'text/plain',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    res.end(buf);
  });
  return true;
}

/* ---------- server ---------- */
const server = http.createServer(async (req, res) => {
  const db = store.load();
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const ip = req.socket.remoteAddress || 'unknown';
  try {
    if (req.method === 'OPTIONS') {
      const o = corsOrigin(req);
      res.writeHead(204, o ? { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Headers': 'Content-Type, X-CSRF-Token',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS' } : {});
      return res.end();
    }
    if (req.method === 'GET' && !p.startsWith('/api/') && p !== '/health')
      { if (serveStatic(req, res, p)) return; return send(req, res, 404, { error: 'Not found' }); }

    if (req.method === 'GET' && p === '/health')
      return send(req, res, 200, { ok: true, service: 'ucs-backend', phase: 4, realtime: 'sse-live-notifications', sync: 'offline-queue+idempotent-push+pull',
        aiConfigured: !!(AI_PROVIDER_URL && AI_API_KEY),
        auth: 'implemented', database: 'json-document-store-v4-atomic-fsync-auto-backup',
        emailDelivery: 'not-configured', users: db.users.length, projects: db.projects.length });

    /* ----- AI (auth required; honest 501 when unconfigured) ----- */
    if (req.method === 'POST' && p === '/api/ai') {
      const user = sessionUser(db, req);
      if (!user) return send(req, res, 401, { error: 'Login required' });
      if (!csrfOk(req)) return send(req, res, 403, { error: 'CSRF check failed' });
      if (!rateLimit('ai:' + user.id, 30, 60000)) return send(req, res, 429, { error: 'Rate limit' });
      const body = await readBody(req, 4e6);
      const kinds = ['text-to-image', 'image-to-image', 'design', 'assistant', 'variations'];
      if (!kinds.includes(body.kind)) return send(req, res, 400, { error: 'Unknown AI kind' });
      if (!body.prompt || typeof body.prompt !== 'string') return send(req, res, 400, { error: 'Prompt required' });
      if (body.kind === 'image-to-image') {
        if (!/^data:image\/(png|jpeg|webp);base64,/.test(body.image || ''))
          return send(req, res, 400, { error: 'image-to-image needs a PNG/JPEG/WebP data URL image' });
        if (body.image.length > 3e6) return send(req, res, 413, { error: 'Image too large' });
      }
      if (!AI_PROVIDER_URL || !AI_API_KEY)
        return send(req, res, 501, { error: 'AI configuration required: set AI_PROVIDER_URL and AI_API_KEY on the server. No fake result generated.',
          configurationRequired: true });
      const upstream = await fetch(AI_PROVIDER_URL, { method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + AI_API_KEY },
        body: JSON.stringify({ kind: body.kind, prompt: body.prompt.slice(0, 2000),
          department: cleanStr(body.department, 60), style: cleanStr(body.style, 120),
          image: body.image || undefined,
          variations: Math.max(1, Math.min(8, +body.variations || 1)) }) });
      const text = await upstream.text();
      let json; try { json = JSON.parse(text); } catch (e) { json = { raw: text.slice(0, 2000) }; }
      logActivity(db, user.id, 'ai.' + body.kind, body.prompt.slice(0, 80)); store.save();
      return send(req, res, upstream.ok ? 200 : 502,
        upstream.ok ? json : { error: 'AI provider error', detail: json });
    }

    /* ----- local prompt assistant (rule-based, clearly not AI) ----- */
    if (req.method === 'POST' && p === '/api/assistant/suggest') {
      const body = await readBody(req);
      const dept = cleanStr(body.department, 60) || 'design';
      const prompt = cleanStr(body.prompt, 500);
      const improved = prompt ? (prompt + ' — ' + dept + ', professional composition, balanced colours, clear focal point, high detail')
        : ('A professional ' + dept + ' concept with balanced colours and a clear focal point');
      return send(req, res, 200, { source: 'local-rule-based', isAI: false, improvedPrompt: improved,
        suggestions: ['Add a style (minimal, bold, vintage)', 'Name the main colours',
          'Say the format (poster, logo, app screen)', 'Mention audience and mood'] });
    }

    /* ----- auth ----- */
    if (req.method === 'POST' && p === '/api/auth/signup') {
      if (!rateLimit('signup:' + ip, 10, 3600000)) return send(req, res, 429, { error: 'Rate limit' });
      const body = await readBody(req);
      const email = cleanStr(body.email, 254).toLowerCase().trim();
      const password = typeof body.password === 'string' ? body.password : '';
      if (!validEmail(email)) return send(req, res, 400, { error: 'Valid email required' });
      if (password.length < 8) return send(req, res, 400, { error: 'Password must be at least 8 characters' });
      if (db.users.some(u => u.email === email)) return send(req, res, 409, { error: 'Email already registered' });
      const user = { id: id('usr'), email, passwordHash: hashPassword(password),
        displayName: cleanStr(body.displayName, 80) || email.split('@')[0],
        role: db.users.length === 0 ? 'admin' : 'user', emailVerified: false, createdAt: now() };
      db.users.push(user);
      const token = crypto.randomBytes(24).toString('hex');
      db.tokens.push({ id: id('tok'), userId: user.id, kind: 'verify-email',
        tokenHash: sha256(token), expiresAt: now() + 24 * 3600 * 1000, used: false });
      const csrf = startSession(db, res, user);
      logActivity(db, user.id, 'auth.signup', email); store.save();
      return send(req, res, 201, { user: publicUser(user), csrfToken: csrf,
        emailVerification: 'token-generated-email-delivery-not-configured',
        ...(DEV_TOKENS ? { devVerifyToken: token } : {}) });
    }
    if (req.method === 'POST' && p === '/api/auth/login') {
      if (!rateLimit('login:' + ip, 20, 900000)) return send(req, res, 429, { error: 'Too many login attempts' });
      const body = await readBody(req);
      const email = cleanStr(body.email, 254).toLowerCase().trim();
      const user = db.users.find(u => u.email === email);
      if (!user || !verifyPassword(String(body.password || ''), user.passwordHash))
        return send(req, res, 401, { error: 'Invalid email or password' });
      const csrf = startSession(db, res, user);
      logActivity(db, user.id, 'auth.login', email); store.save();
      return send(req, res, 200, { user: publicUser(user), csrfToken: csrf });
    }
    if (req.method === 'POST' && p === '/api/auth/logout') {
      const token = cookies(req).ucs_session || '';
      db.sessions = db.sessions.filter(s => s.tokenHash !== sha256(token));
      store.save();
      res.setHeader('Set-Cookie', ['ucs_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0',
        'ucs_csrf=; SameSite=Lax; Path=/; Max-Age=0']);
      return send(req, res, 200, { ok: true });
    }
    if (req.method === 'GET' && p === '/api/auth/me') {
      const user = sessionUser(db, req);
      if (!user) return send(req, res, 401, { error: 'Not logged in' });
      return send(req, res, 200, { user: publicUser(user), csrfToken: cookies(req).ucs_csrf || '' });
    }
    if (req.method === 'POST' && p === '/api/auth/verify-email') {
      const body = await readBody(req);
      const t = db.tokens.find(x => x.kind === 'verify-email' && x.tokenHash === sha256(body.token || '')
        && !x.used && x.expiresAt > now());
      if (!t) return send(req, res, 400, { error: 'Invalid or expired token' });
      t.used = true;
      const user = db.users.find(u => u.id === t.userId);
      if (user) user.emailVerified = true;
      store.save();
      return send(req, res, 200, { ok: true, emailVerified: true });
    }
    if (req.method === 'POST' && p === '/api/auth/forgot-password') {
      if (!rateLimit('forgot:' + ip, 10, 3600000)) return send(req, res, 429, { error: 'Rate limit' });
      const body = await readBody(req);
      const email = cleanStr(body.email, 254).toLowerCase().trim();
      const user = db.users.find(u => u.email === email);
      let token = null;
      if (user) {
        token = crypto.randomBytes(24).toString('hex');
        db.tokens.push({ id: id('tok'), userId: user.id, kind: 'reset-password',
          tokenHash: sha256(token), expiresAt: now() + 3600000, used: false });
        store.save();
      }
      // Same response either way: no account enumeration.
      return send(req, res, 200, { ok: true,
        message: 'If that email is registered, a reset token was generated. Email delivery is not configured on this server.',
        ...(DEV_TOKENS && token ? { devResetToken: token } : {}) });
    }
    if (req.method === 'POST' && p === '/api/auth/reset-password') {
      const body = await readBody(req);
      const password = typeof body.password === 'string' ? body.password : '';
      if (password.length < 8) return send(req, res, 400, { error: 'Password must be at least 8 characters' });
      const t = db.tokens.find(x => x.kind === 'reset-password' && x.tokenHash === sha256(body.token || '')
        && !x.used && x.expiresAt > now());
      if (!t) return send(req, res, 400, { error: 'Invalid or expired token' });
      t.used = true;
      const user = db.users.find(u => u.id === t.userId);
      if (user) { user.passwordHash = hashPassword(password);
        db.sessions = db.sessions.filter(s => s.userId !== user.id); }
      store.save();
      return send(req, res, 200, { ok: true });
    }
    if (req.method === 'PUT' && p === '/api/auth/profile') {
      const user = sessionUser(db, req);
      if (!user) return send(req, res, 401, { error: 'Login required' });
      if (!csrfOk(req)) return send(req, res, 403, { error: 'CSRF check failed' });
      const body = await readBody(req);
      if (body.displayName !== undefined) user.displayName = cleanStr(body.displayName, 80);
      if (body.newPassword !== undefined) {
        if (!verifyPassword(String(body.currentPassword || ''), user.passwordHash))
          return send(req, res, 401, { error: 'Current password incorrect' });
        if (String(body.newPassword).length < 8)
          return send(req, res, 400, { error: 'Password must be at least 8 characters' });
        user.passwordHash = hashPassword(String(body.newPassword));
      }
      store.save();
      return send(req, res, 200, { user: publicUser(user) });
    }

    /* ----- everything below needs login + CSRF for mutations ----- */
    const user = sessionUser(db, req);
    const needsAuth = p.startsWith('/api/projects') || p.startsWith('/api/teams') ||
      p.startsWith('/api/assets') || p.startsWith('/api/activity') || p.startsWith('/api/admin') ||
      p.startsWith('/api/sync') || p.startsWith('/api/settings') || p.startsWith('/api/templates') ||
      p === '/api/events';
    if (needsAuth) {
      if (!user) return send(req, res, 401, { error: 'Login required' });
      if (req.method !== 'GET' && !csrfOk(req)) return send(req, res, 403, { error: 'CSRF check failed' });
      if (!rateLimit('api:' + user.id, 600, 60000)) return send(req, res, 429, { error: 'Rate limit' });
    }


    /* ----- Phase 4: realtime SSE ----- */
    if (req.method === 'GET' && p === '/api/events') {
      const o = corsOrigin(req);
      const headers = { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store',
        Connection: 'keep-alive', 'X-Content-Type-Options': 'nosniff' };
      if (o) { headers['Access-Control-Allow-Origin'] = o; headers['Access-Control-Allow-Credentials'] = 'true'; }
      res.writeHead(200, headers);
      res.write('event: connected\ndata: ' + JSON.stringify({ userId: user.id, at: now() }) + '\n\n');
      const client = { userId: user.id, res };
      sseClients.add(client);
      const hb = setInterval(() => { try { res.write(': heartbeat\n\n'); } catch (e) {} }, 25000);
      req.on('close', () => { clearInterval(hb); sseClients.delete(client); });
      return;
    }

    /* ----- Phase 4: cross-device sync ----- */
    if (req.method === 'GET' && p === '/api/sync/pull') {
      const since = Math.max(0, +url.searchParams.get('since') || 0);
      const projects = db.projects.filter(pr => projectAccess(db, pr, user) && pr.updatedAt > since)
        .map(pr => publicProject(pr, projectAccess(db, pr, user)));
      const deletions = db.tombstones.filter(t => t.at > since && t.audience.includes(user.id))
        .map(t => ({ projectId: t.projectId, at: t.at }));
      return send(req, res, 200, { serverTime: now(), since, projects, deletions });
    }
    if (req.method === 'POST' && p === '/api/sync/push') {
      const body = await readBody(req, 8e6);
      const ops = Array.isArray(body.ops) ? body.ops.slice(0, 50) : null;
      if (!ops) return send(req, res, 400, { error: 'ops array required (max 50)' });
      const results = [];
      for (const op of ops) {
        const clientOpId = cleanStr(op && op.clientOpId, 120);
        if (!clientOpId) { results.push({ status: 'error', error: 'clientOpId required' }); continue; }
        const seen = db.syncOps.find(x => x.userId === user.id && x.clientOpId === clientOpId);
        if (seen) { results.push({ clientOpId, status: 'duplicate', projectId: seen.projectId, version: seen.version }); continue; }
        if (op.type === 'project.create') {
          const name = cleanStr(op.name, 200);
          if (!name || !op.data || typeof op.data !== 'object') {
            results.push({ clientOpId, status: 'error', error: 'name and data required' }); continue; }
          let teamId = null;
          if (op.teamId) { const r = teamRole(db, op.teamId, user.id);
            if (!r || ROLE_RANK[r] < ROLE_RANK.editor) {
              results.push({ clientOpId, status: 'error', error: 'Editor role required in that team' }); continue; }
            teamId = op.teamId; }
          const project = { id: id('prj'), ownerId: user.id, teamId,
            deptId: cleanStr(op.deptId, 60), name, data: op.data, version: 1,
            createdAt: now(), updatedAt: now() };
          db.projects.push(project);
          db.revisions.push({ id: id('rev'), projectId: project.id, authorId: user.id,
            label: 'Created (sync)', version: 1, snapshot: op.data, at: now() });
          db.syncOps.push({ userId: user.id, clientOpId, projectId: project.id, version: 1, at: now() });
          logActivity(db, user.id, 'sync.create', name);
          broadcast(projectAudience(db, project), 'project.created',
            { projectId: project.id, version: 1, by: user.id });
          results.push({ clientOpId, status: 'applied', projectId: project.id, version: 1 });
        } else if (op.type === 'project.update') {
          const project = db.projects.find(x => x.id === op.projectId);
          const role = projectAccess(db, project, user);
          if (!project || !role) { results.push({ clientOpId, status: 'error', error: 'Project not found' }); continue; }
          if (ROLE_RANK[role] < ROLE_RANK.editor) {
            results.push({ clientOpId, status: 'error', error: 'Viewer role cannot edit' }); continue; }
          if (op.baseVersion !== undefined && op.baseVersion !== project.version) {
            // Conflict: never silently overwrite. Client keeps the op and
            // lets the user save-as-copy or load the server version.
            results.push({ clientOpId, status: 'conflict', projectId: project.id,
              serverVersion: project.version, serverUpdatedAt: project.updatedAt });
            continue; }
          if (!op.data || typeof op.data !== 'object') {
            results.push({ clientOpId, status: 'error', error: 'data object required' }); continue; }
          if (op.name !== undefined) project.name = cleanStr(op.name, 200) || project.name;
          project.data = op.data; project.version++; project.updatedAt = now();
          db.revisions.push({ id: id('rev'), projectId: project.id, authorId: user.id,
            label: 'Saved v' + project.version + ' (sync)', version: project.version,
            snapshot: project.data, at: now() });
          db.syncOps.push({ userId: user.id, clientOpId, projectId: project.id, version: project.version, at: now() });
          logActivity(db, user.id, 'sync.update', project.name + ' v' + project.version);
          broadcast(projectAudience(db, project), 'project.updated',
            { projectId: project.id, version: project.version, by: user.id });
          results.push({ clientOpId, status: 'applied', projectId: project.id, version: project.version });
        } else results.push({ clientOpId, status: 'error', error: 'Unknown op type' });
      }
      if (db.syncOps.length > 5000) db.syncOps.splice(0, db.syncOps.length - 5000);
      store.save();
      return send(req, res, 200, { serverTime: now(), results });
    }

    /* ----- Phase 4: user settings + cloud templates ----- */
    if (req.method === 'GET' && p === '/api/settings') {
      const row = db.settings.find(x => x.userId === user.id);
      return send(req, res, 200, { settings: row ? row.value : {} });
    }
    if (req.method === 'PUT' && p === '/api/settings') {
      const body = await readBody(req);
      if (!body.settings || typeof body.settings !== 'object' || Array.isArray(body.settings))
        return send(req, res, 400, { error: 'settings object required' });
      const allowed = {};
      ['theme', 'locale', 'autoSync'].forEach(k => {
        if (body.settings[k] !== undefined)
          allowed[k] = typeof body.settings[k] === 'boolean' ? body.settings[k] : cleanStr(body.settings[k], 40);
      });
      let row = db.settings.find(x => x.userId === user.id);
      if (!row) { row = { userId: user.id, value: {} }; db.settings.push(row); }
      row.value = Object.assign({}, row.value, allowed); row.updatedAt = now();
      store.save();
      return send(req, res, 200, { settings: row.value });
    }
    if (req.method === 'GET' && p === '/api/templates') {
      return send(req, res, 200, { templates: db.templates.filter(t => t.ownerId === user.id) });
    }
    if (req.method === 'POST' && p === '/api/templates') {
      const body = await readBody(req, 4e6);
      const name = cleanStr(body.name, 200);
      if (!name || !body.data || typeof body.data !== 'object')
        return send(req, res, 400, { error: 'name and data required' });
      const tpl = { id: id('tpl'), ownerId: user.id, deptId: cleanStr(body.deptId, 60),
        name, data: body.data, createdAt: now() };
      db.templates.push(tpl); store.save();
      return send(req, res, 201, { template: tpl });
    }
    const tplMatch = p.match(/^\/api\/templates\/([\w-]+)$/);
    if (tplMatch && req.method === 'DELETE') {
      const before = db.templates.length;
      db.templates = db.templates.filter(t => !(t.id === tplMatch[1] && t.ownerId === user.id));
      if (db.templates.length === before) return send(req, res, 404, { error: 'Template not found' });
      store.save();
      return send(req, res, 200, { ok: true });
    }

    /* ----- Phase 4: sessions list / revoke others ----- */
    if (req.method === 'GET' && p === '/api/auth/sessions') {
      if (!user) return send(req, res, 401, { error: 'Login required' });
      const current = sha256(cookies(req).ucs_session || '');
      return send(req, res, 200, { sessions: db.sessions
        .filter(x => x.userId === user.id && x.expiresAt > now())
        .map(x => ({ id: x.id, expiresAt: x.expiresAt, current: x.tokenHash === current })) });
    }
    if (req.method === 'POST' && p === '/api/auth/sessions/revoke-others') {
      if (!user) return send(req, res, 401, { error: 'Login required' });
      if (!csrfOk(req)) return send(req, res, 403, { error: 'CSRF check failed' });
      const current = sha256(cookies(req).ucs_session || '');
      const before = db.sessions.length;
      db.sessions = db.sessions.filter(x => x.userId !== user.id || x.tokenHash === current);
      store.save();
      return send(req, res, 200, { ok: true, revoked: before - db.sessions.length });
    }

    /* ----- projects ----- */
    if (req.method === 'GET' && p === '/api/projects') {
      const mine = db.projects.filter(pr => projectAccess(db, pr, user));
      return send(req, res, 200, { projects: mine.map(pr => publicProject(pr, projectAccess(db, pr, user))) });
    }
    if (req.method === 'POST' && p === '/api/projects') {
      const body = await readBody(req, 4e6);
      const name = cleanStr(body.name, 200);
      if (!name) return send(req, res, 400, { error: 'Project name required' });
      if (!body.data || typeof body.data !== 'object') return send(req, res, 400, { error: 'Project data required' });
      let teamId = null;
      if (body.teamId) {
        const role = teamRole(db, body.teamId, user.id);
        if (!role || ROLE_RANK[role] < ROLE_RANK.editor)
          return send(req, res, 403, { error: 'Editor role required in that team' });
        teamId = body.teamId;
      }
      const project = { id: id('prj'), ownerId: user.id, teamId,
        deptId: cleanStr(body.deptId, 60), name, data: body.data, version: 1,
        createdAt: now(), updatedAt: now() };
      db.projects.push(project);
      db.revisions.push({ id: id('rev'), projectId: project.id, authorId: user.id,
        label: 'Created', version: 1, snapshot: body.data, at: now() });
      logActivity(db, user.id, 'project.create', name); store.save();
      broadcast(projectAudience(db, project), 'project.created', { projectId: project.id, version: 1, by: user.id });
      return send(req, res, 201, { project: publicProject(project, 'owner') });
    }
    const projMatch = p.match(/^\/api\/projects\/([\w-]+)(\/revisions(?:\/([\w-]+)\/restore)?)?$/);
    if (projMatch) {
      const project = db.projects.find(x => x.id === projMatch[1]);
      const role = projectAccess(db, project, user);
      if (!project || !role) return send(req, res, 404, { error: 'Project not found' });
      if (req.method === 'GET' && !projMatch[2])
        return send(req, res, 200, { project: publicProject(project, role) });
      if (req.method === 'GET' && projMatch[2] === '/revisions') {
        const revs = db.revisions.filter(r => r.projectId === project.id)
          .sort((a, b) => b.at - a.at)
          .map(r => ({ id: r.id, label: r.label, version: r.version, authorId: r.authorId, at: r.at }));
        return send(req, res, 200, { revisions: revs });
      }
      if (ROLE_RANK[role] < ROLE_RANK.editor)
        return send(req, res, 403, { error: 'Viewer role cannot edit' });
      if (req.method === 'PUT' && !projMatch[2]) {
        const body = await readBody(req, 4e6);
        if (body.baseVersion !== undefined && body.baseVersion !== project.version)
          return send(req, res, 409, { error: 'Conflict: project changed since you loaded it',
            serverVersion: project.version, serverUpdatedAt: project.updatedAt });
        if (body.teamId !== undefined) {
          if (role !== 'owner') return send(req, res, 403, { error: 'Only owner can share to a team' });
          if (body.teamId === null) project.teamId = null;
          else { const tr = teamRole(db, body.teamId, user.id);
            if (!tr || ROLE_RANK[tr] < ROLE_RANK.editor)
              return send(req, res, 403, { error: 'Editor role required in that team' });
            project.teamId = body.teamId; }
        }
        if (body.name !== undefined) project.name = cleanStr(body.name, 200) || project.name;
        if (body.data !== undefined) {
          if (!body.data || typeof body.data !== 'object')
            return send(req, res, 400, { error: 'Project data must be an object' });
          project.data = body.data;
        }
        project.version++; project.updatedAt = now();
        db.revisions.push({ id: id('rev'), projectId: project.id, authorId: user.id,
          label: cleanStr(body.label, 120) || 'Saved v' + project.version,
          version: project.version, snapshot: project.data, at: now() });
        const revs = db.revisions.filter(r => r.projectId === project.id);
        if (revs.length > 50) db.revisions = db.revisions.filter(r =>
          r.projectId !== project.id || revs.slice(-50).includes(r));
        logActivity(db, user.id, 'project.update', project.name + ' v' + project.version);
        store.save();
        broadcast(projectAudience(db, project), 'project.updated',
          { projectId: project.id, version: project.version, by: user.id });
        return send(req, res, 200, { project: publicProject(project, role) });
      }
      if (req.method === 'POST' && projMatch[3]) {
        const rev = db.revisions.find(r => r.id === projMatch[3] && r.projectId === project.id);
        if (!rev) return send(req, res, 404, { error: 'Revision not found' });
        project.data = rev.snapshot; project.version++; project.updatedAt = now();
        db.revisions.push({ id: id('rev'), projectId: project.id, authorId: user.id,
          label: 'Restored v' + rev.version, version: project.version, snapshot: rev.snapshot, at: now() });
        logActivity(db, user.id, 'project.restore', project.name); store.save();
        return send(req, res, 200, { project: publicProject(project, role) });
      }
      if (req.method === 'DELETE' && !projMatch[2]) {
        if (role !== 'owner') return send(req, res, 403, { error: 'Only owner can delete' });
        const audience = projectAudience(db, project);
        db.tombstones.push({ projectId: project.id, audience, at: now() });
        if (db.tombstones.length > 2000) db.tombstones.splice(0, db.tombstones.length - 2000);
        db.projects = db.projects.filter(x => x.id !== project.id);
        db.revisions = db.revisions.filter(r => r.projectId !== project.id);
        logActivity(db, user.id, 'project.delete', project.name); store.save();
        broadcast(audience, 'project.deleted', { projectId: project.id, by: user.id });
        return send(req, res, 200, { ok: true });
      }
    }

    /* ----- teams ----- */
    if (req.method === 'GET' && p === '/api/teams') {
      const mine = db.teams.filter(t => teamRole(db, t.id, user.id)).map(t => ({
        id: t.id, name: t.name, ownerId: t.ownerId, role: teamRole(db, t.id, user.id),
        members: db.members.filter(m => m.teamId === t.id).map(m => {
          const u = db.users.find(x => x.id === m.userId);
          return { userId: m.userId, email: u ? u.email : '', role: m.role }; }) }));
      return send(req, res, 200, { teams: mine });
    }
    if (req.method === 'POST' && p === '/api/teams') {
      const body = await readBody(req);
      const name = cleanStr(body.name, 120);
      if (!name) return send(req, res, 400, { error: 'Team name required' });
      const team = { id: id('team'), name, ownerId: user.id, createdAt: now() };
      db.teams.push(team);
      db.members.push({ teamId: team.id, userId: user.id, role: 'owner' });
      logActivity(db, user.id, 'team.create', name); store.save();
      return send(req, res, 201, { team: { id: team.id, name, role: 'owner' } });
    }
    const teamMatch = p.match(/^\/api\/teams\/([\w-]+)\/(invite|members|accept)$/);
    if (teamMatch && req.method === 'POST' && teamMatch[2] === 'invite') {
      if (!rateLimit('invite:' + user.id, 30, 3600000)) return send(req, res, 429, { error: 'Invite rate limit' });
      const myRole = teamRole(db, teamMatch[1], user.id);
      if (!myRole || ROLE_RANK[myRole] < ROLE_RANK.admin)
        return send(req, res, 403, { error: 'Admin role required to invite' });
      const body = await readBody(req);
      const email = cleanStr(body.email, 254).toLowerCase().trim();
      const role = ['admin', 'editor', 'viewer'].includes(body.role) ? body.role : 'viewer';
      if (!validEmail(email)) return send(req, res, 400, { error: 'Valid email required' });
      const token = crypto.randomBytes(24).toString('hex');
      db.invites.push({ id: id('inv'), teamId: teamMatch[1], email, role,
        tokenHash: sha256(token), invitedBy: user.id, expiresAt: now() + 7 * 24 * 3600 * 1000, used: false });
      logActivity(db, user.id, 'team.invite', email + ' as ' + role); store.save();
      return send(req, res, 201, { ok: true, email, role,
        delivery: 'email-delivery-not-configured-share-token-manually',
        ...(DEV_TOKENS ? { devInviteToken: token } : { inviteToken: token }) });
    }
    if (req.method === 'POST' && p === '/api/teams/accept-invite') {
      const body = await readBody(req);
      const inv = db.invites.find(x => x.tokenHash === sha256(body.token || '') && !x.used && x.expiresAt > now());
      if (!inv) return send(req, res, 400, { error: 'Invalid or expired invite' });
      if (inv.email !== user.email) return send(req, res, 403, { error: 'Invite was issued to a different email' });
      inv.used = true;
      if (!teamRole(db, inv.teamId, user.id))
        db.members.push({ teamId: inv.teamId, userId: user.id, role: inv.role });
      logActivity(db, user.id, 'team.join', inv.teamId); store.save();
      return send(req, res, 200, { ok: true, teamId: inv.teamId, role: inv.role });
    }
    if (teamMatch && req.method === 'PUT' && teamMatch[2] === 'members') {
      const myRole = teamRole(db, teamMatch[1], user.id);
      if (!myRole || ROLE_RANK[myRole] < ROLE_RANK.admin)
        return send(req, res, 403, { error: 'Admin role required' });
      const body = await readBody(req);
      const member = db.members.find(m => m.teamId === teamMatch[1] && m.userId === body.userId);
      if (!member) return send(req, res, 404, { error: 'Member not found' });
      if (member.role === 'owner') return send(req, res, 403, { error: 'Owner role cannot be changed here' });
      if (!['admin', 'editor', 'viewer'].includes(body.role))
        return send(req, res, 400, { error: 'Invalid role' });
      member.role = body.role;
      logActivity(db, user.id, 'team.role', body.userId + ' -> ' + body.role); store.save();
      return send(req, res, 200, { ok: true });
    }
    if (teamMatch && req.method === 'DELETE' && teamMatch[2] === 'members') {
      const body = await readBody(req);
      const myRole = teamRole(db, teamMatch[1], user.id);
      const target = db.members.find(m => m.teamId === teamMatch[1] && m.userId === body.userId);
      if (!target) return send(req, res, 404, { error: 'Member not found' });
      if (target.role === 'owner') return send(req, res, 403, { error: 'Owner cannot be removed' });
      if (body.userId !== user.id && (!myRole || ROLE_RANK[myRole] < ROLE_RANK.admin))
        return send(req, res, 403, { error: 'Admin role required' });
      db.members = db.members.filter(m => m !== target);
      logActivity(db, user.id, 'team.remove', body.userId); store.save();
      return send(req, res, 200, { ok: true });
    }

    /* ----- assets ----- */
    if (req.method === 'GET' && p === '/api/assets') {
      return send(req, res, 200, { assets: db.assets.filter(a => a.ownerId === user.id) });
    }
    if (req.method === 'POST' && p === '/api/assets') {
      const body = await readBody(req, 4e6);
      const name = cleanStr(body.name, 200);
      if (!name) return send(req, res, 400, { error: 'Asset name required' });
      if (body.dataUrl !== undefined &&
          !/^data:image\/(png|jpeg|webp|gif);base64,/.test(body.dataUrl || ''))
        return send(req, res, 400, { error: 'Only PNG/JPEG/WebP/GIF image uploads allowed' });
      if ((body.dataUrl || '').length > 3e6) return send(req, res, 413, { error: 'Asset too large' });
      const asset = { id: id('ast'), ownerId: user.id, name,
        kind: cleanStr(body.kind, 60) || 'image', license: cleanStr(body.license, 200),
        dataUrl: body.dataUrl || null, createdAt: now() };
      db.assets.push(asset);
      logActivity(db, user.id, 'asset.create', name); store.save();
      return send(req, res, 201, { asset });
    }
    const assetMatch = p.match(/^\/api\/assets\/([\w-]+)$/);
    if (assetMatch && req.method === 'DELETE') {
      const before = db.assets.length;
      db.assets = db.assets.filter(a => !(a.id === assetMatch[1] && a.ownerId === user.id));
      if (db.assets.length === before) return send(req, res, 404, { error: 'Asset not found' });
      store.save();
      return send(req, res, 200, { ok: true });
    }

    /* ----- activity + admin backup ----- */
    if (req.method === 'GET' && p === '/api/activity') {
      const mine = db.activity.filter(a => a.userId === user.id).slice(-100).reverse();
      return send(req, res, 200, { activity: mine });
    }
    if (req.method === 'POST' && p === '/api/admin/backup') {
      if (user.role !== 'admin') return send(req, res, 403, { error: 'Admin only' });
      const file = store.backup();
      logActivity(db, user.id, 'admin.backup', path.basename(file)); store.save();
      return send(req, res, 200, { ok: true, backupFile: path.basename(file) });
    }

    if (req.method === 'POST' && p === '/api/admin/restore') {
      if (user.role !== 'admin') return send(req, res, 403, { error: 'Admin only' });
      const body = await readBody(req);
      const name = cleanStr(body.backupFile, 200);
      if (!/^backup-[\w.-]+\.json$/.test(name) || name.includes('..') || name.includes('/'))
        return send(req, res, 400, { error: 'Invalid backup file name' });
      const file = path.join(store.DATA_DIR, name);
      if (!fs.existsSync(file)) return send(req, res, 404, { error: 'Backup not found' });
      store.backup(); // safety backup of current state before restore
      try { store.restoreFrom(file); }
      catch (e) { return send(req, res, 400, { error: 'Restore failed: ' + e.message }); }
      return send(req, res, 200, { ok: true, restoredFrom: name,
        note: 'Sessions may have changed; log in again if needed.' });
    }
    if (req.method === 'GET' && p === '/api/admin/backups') {
      if (user.role !== 'admin') return send(req, res, 403, { error: 'Admin only' });
      let files = [];
      try { files = fs.readdirSync(store.DATA_DIR).filter(f => f.startsWith('backup-') && f.endsWith('.json')).sort(); } catch (e) {}
      return send(req, res, 200, { backups: files });
    }

    return send(req, res, 404, { error: 'Not found' });
  } catch (e) {
    if (e.message === 'bad-json') return send(req, res, 400, { error: 'Invalid JSON' });
    if (e.message === 'too-large') return send(req, res, 413, { error: 'Body too large' });
    console.error(e);
    return send(req, res, 500, { error: 'Server error' });
  }
});
if (require.main === module)
  server.listen(PORT, () => console.log('UCS Phase 4 backend on http://localhost:' + PORT +
    ' (AI ' + (AI_PROVIDER_URL && AI_API_KEY ? 'configured' : 'NOT configured') + ')'));
module.exports = server;

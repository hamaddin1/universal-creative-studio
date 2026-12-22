'use strict';
/* Phase 4 end-to-end tests: real backend subprocess, temp DB, two devices
   (independent cookie jars), restart persistence, SSE live updates,
   offline-queue sync semantics, security. No paid services. */
const fs = require('fs'); const os = require('os'); const path = require('path');
const assert = require('assert'); const { spawn } = require('child_process');
let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; } catch (e) { fail++; console.log('FAIL', name, '-', e.message); } }
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'ucs-p4-'));
const PORT = 18987;
const base = 'http://127.0.0.1:' + PORT;
let proc = null;
function startServer() {
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'backend', 'server.js')], {
    env: Object.assign({}, process.env, { PORT: String(PORT), UCS_DATA_DIR: DATA,
      UCS_DEV_TOKENS: '1', UCS_AUTO_BACKUP_MS: '1',
      AI_PROVIDER_URL: '', AI_API_KEY: '' }),
    stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('server start timeout')), 8000);
    proc.stdout.on('data', d => { if (String(d).includes('backend on')) { clearTimeout(to); resolve(); } });
    proc.on('exit', c => { clearTimeout(to); reject(new Error('server exited ' + c)); });
  });
}
function stopServer() { return new Promise(r => { if (!proc) return r();
  proc.on('exit', () => r()); proc.kill('SIGTERM'); setTimeout(r, 2000); }); }

function client() {
  const jar = {};
  const fn = async function (method, p, body, headers) {
    const res = await fetch(base + p, { method, headers: Object.assign(
      { 'Content-Type': 'application/json',
        Cookie: Object.entries(jar).map(([k, v]) => k + '=' + v).join('; '),
        'X-CSRF-Token': jar.ucs_csrf || '' }, headers || {}),
      body: body === undefined ? undefined : JSON.stringify(body) });
    (res.headers.getSetCookie ? res.headers.getSetCookie() : []).forEach(c => {
      const [pair] = c.split(';'); const i = pair.indexOf('=');
      const k = pair.slice(0, i), v = pair.slice(i + 1);
      if (v) jar[k] = v; else delete jar[k];
    });
    let json = {}; try { json = await res.json(); } catch (e) {}
    return { status: res.status, json, headers: res.headers };
  };
  fn.jar = jar;
  return fn;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  await startServer();
  const devA = client(), devB = client(), other = client(), anon = client();
  try {
    let r = await devA('GET', '/health');
    t('health phase4 + realtime/sync honest', () => { assert.strictEqual(r.json.phase, 4);
      assert.strictEqual(r.json.aiConfigured, false);
      assert.ok(/sse/.test(r.json.realtime)); assert.ok(/offline-queue/.test(r.json.sync)); });

    r = await devA('POST', '/api/auth/signup',
      { email: 'owner@test.pk', password: 'password-owner1', displayName: 'Owner' });
    t('device A signup (admin)', () => assert.strictEqual(r.status, 201));
    const verify = r.json.devVerifyToken;
    r = await devA('POST', '/api/auth/verify-email', { token: verify });
    t('email verification', () => assert.strictEqual(r.json.emailVerified, true));

    // Device B = same account, independent session (cross-device)
    r = await devB('POST', '/api/auth/login', { email: 'owner@test.pk', password: 'password-owner1' });
    t('device B login same account', () => assert.strictEqual(r.status, 200));
    r = await devB('GET', '/api/auth/sessions');
    t('two device sessions listed', () => assert.strictEqual(r.json.sessions.length, 2));

    // A creates, B pulls
    r = await devA('POST', '/api/projects',
      { name: '<script>alert(1)</script> Logo', deptId: 'logo', data: { title: 'V1' } });
    t('A creates project (XSS name stored as data)', () => assert.strictEqual(r.status, 201));
    const pid = r.json.project.id;
    t('JSON content-type + nosniff (XSS not executable)', () => {
      assert.ok(/application\/json/.test(r.headers.get('content-type')));
      assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff'); });
    r = await devB('GET', '/api/sync/pull?since=0');
    t('B pull sees A project (cross-device)', () =>
      assert.ok(r.json.projects.some(p => p.id === pid && p.version === 1)));
    const t0 = r.json.serverTime;

    // Offline queue: B pushes update, retry same clientOpId = duplicate, no bump
    const op = { clientOpId: 'op-test-1', type: 'project.update', projectId: pid,
      baseVersion: 1, name: 'Logo V2', data: { title: 'V2' } };
    r = await devB('POST', '/api/sync/push', { ops: [op] });
    t('offline op applied v2', () => { assert.strictEqual(r.json.results[0].status, 'applied');
      assert.strictEqual(r.json.results[0].version, 2); });
    r = await devB('POST', '/api/sync/push', { ops: [op] });
    t('retry same op = duplicate, no double-apply', () =>
      assert.strictEqual(r.json.results[0].status, 'duplicate'));
    r = await devA('GET', '/api/projects/' + pid);
    t('version still 2 after retry', () => assert.strictEqual(r.json.project.version, 2));

    // Conflict: stale baseVersion never overwrites
    r = await devA('POST', '/api/sync/push', { ops: [{ clientOpId: 'op-stale',
      type: 'project.update', projectId: pid, baseVersion: 1, data: { title: 'STALE' } }] });
    t('stale offline op = conflict', () => { assert.strictEqual(r.json.results[0].status, 'conflict');
      assert.strictEqual(r.json.results[0].serverVersion, 2); });
    r = await devA('GET', '/api/projects/' + pid);
    t('server data not overwritten by conflict', () =>
      assert.strictEqual(r.json.project.data.title, 'V2'));

    // Offline create via queue + idempotent retry
    const cop = { clientOpId: 'op-create-1', type: 'project.create', name: 'Queued',
      deptId: 'web', data: { title: 'Q' } };
    r = await devA('POST', '/api/sync/push', { ops: [cop] });
    const qid = r.json.results[0].projectId;
    t('queued create applied', () => assert.strictEqual(r.json.results[0].status, 'applied'));
    r = await devA('POST', '/api/sync/push', { ops: [cop] });
    t('queued create retry duplicate same id', () => {
      assert.strictEqual(r.json.results[0].status, 'duplicate');
      assert.strictEqual(r.json.results[0].projectId, qid); });

    // Pull since: only newer + deletion tombstone
    r = await devA('DELETE', '/api/projects/' + qid);
    t('delete queued project', () => assert.strictEqual(r.status, 200));
    r = await devB('GET', '/api/sync/pull?since=' + t0);
    t('pull includes deletion tombstone', () =>
      assert.ok(r.json.deletions.some(d => d.projectId === qid)));

    // Settings + templates persist per user
    r = await devA('PUT', '/api/settings', { settings: { autoSync: false, theme: 'dark', evil: 'x' } });
    t('settings saved, unknown keys dropped', () => {
      assert.strictEqual(r.json.settings.autoSync, false);
      assert.strictEqual(r.json.settings.evil, undefined); });
    r = await devB('GET', '/api/settings');
    t('settings visible on device B', () => assert.strictEqual(r.json.settings.theme, 'dark'));
    r = await devA('POST', '/api/templates', { name: 'My tpl', deptId: 'logo', data: { a: 1 } });
    t('cloud template created', () => assert.strictEqual(r.status, 201));

    // Team collaboration + share + permissions
    r = await other('POST', '/api/auth/signup',
      { email: 'mate@test.pk', password: 'password-mate1', displayName: 'Mate' });
    t('teammate signup', () => assert.strictEqual(r.status, 201));
    r = await devA('POST', '/api/teams', { name: 'Studio Team' });
    const teamId = r.json.team.id;
    t('team created', () => assert.strictEqual(r.status, 201));
    r = await devA('POST', '/api/teams/' + teamId + '/invite',
      { email: 'mate@test.pk', role: 'viewer' });
    const inviteToken = r.json.inviteToken || r.json.devInviteToken;
    t('invite issued (manual token, email not configured)', () => assert.ok(inviteToken));
    r = await anon('POST', '/api/teams/accept-invite', { token: inviteToken });
    t('anon cannot accept invite', () => assert.strictEqual(r.status, 401));
    r = await other('POST', '/api/teams/accept-invite', { token: inviteToken });
    t('teammate accepts as viewer', () => assert.strictEqual(r.json.role, 'viewer'));
    r = await devA('PUT', '/api/projects/' + pid, { teamId, baseVersion: 2 });
    t('owner shares project to team', () => assert.strictEqual(r.status, 200));
    const sharedVersion = r.json.project.version;
    r = await other('GET', '/api/projects/' + pid);
    t('viewer can read shared project', () => assert.strictEqual(r.status, 200));
    r = await other('PUT', '/api/projects/' + pid,
      { data: { title: 'HACK' }, baseVersion: sharedVersion });
    t('viewer cannot edit (403)', () => assert.strictEqual(r.status, 403));
    r = await other('POST', '/api/sync/push', { ops: [{ clientOpId: 'op-viewer',
      type: 'project.update', projectId: pid, baseVersion: sharedVersion, data: { title: 'HACK' } }] });
    t('viewer sync-push blocked', () => assert.strictEqual(r.json.results[0].status, 'error'));
    // promote to editor via member list
    r = await devA('GET', '/api/teams');
    const mate = r.json.teams[0].members.find(m => m.email === 'mate@test.pk');
    r = await devA('PUT', '/api/teams/' + teamId + '/members',
      { userId: mate.userId, role: 'editor' });
    t('promote viewer to editor', () => assert.strictEqual(r.status, 200));
    r = await other('PUT', '/api/projects/' + pid,
      { data: { title: 'V3 by mate' }, baseVersion: sharedVersion });
    t('editor can edit shared project', () => assert.strictEqual(r.status, 200));
    const vNow = r.json.project.version;
    r = await other('DELETE', '/api/projects/' + pid);
    t('editor cannot delete (owner only)', () => assert.strictEqual(r.status, 403));

    // Isolation + security battery
    r = await other('GET', '/api/sync/pull?since=0');
    t('pull isolation: only shared project', () =>
      assert.ok(r.json.projects.every(p => p.id === pid)));
    const forged = client(); forged.jar.ucs_session = 'deadbeef'.repeat(8);
    r = await forged('GET', '/api/projects');
    t('forged session rejected', () => assert.strictEqual(r.status, 401));
    r = await anon('POST', '/api/auth/login',
      { email: "' OR 1=1 --@test.pk", password: 'whatever1' });
    t('SQLi-style login rejected (no SQL runtime)', () => assert.strictEqual(r.status, 401));
    r = await devA('POST', '/api/sync/push', { ops: [] }, { 'X-CSRF-Token': 'wrong' });
    t('CSRF blocked on sync push', () => assert.strictEqual(r.status, 403));
    r = await other('POST', '/api/admin/backup', {});
    t('non-admin backup blocked', () => assert.strictEqual(r.status, 403));
    r = await devA('POST', '/api/admin/restore', { backupFile: '../db.json' });
    t('restore path traversal blocked', () => assert.strictEqual(r.status, 400));
    r = await devA('GET', '/api/admin/backups');
    t('admin lists backups (auto-backup exists)', () => assert.ok(r.json.backups.length >= 1));
    const backupName = r.json.backups[r.json.backups.length - 1];
    r = await other('POST', '/api/admin/restore', { backupFile: backupName });
    t('non-admin restore blocked', () => assert.strictEqual(r.status, 403));
    r = await devA('POST', '/api/ai', { kind: 'text-to-image', prompt: 'a logo' });
    t('AI honest 501, no fake', () => { assert.strictEqual(r.status, 501);
      assert.strictEqual(r.json.configurationRequired, true); });
    r = await devA('POST', '/api/assets',
      { name: 'evil.html', dataUrl: 'data:text/html;base64,PHNjcmlwdD4=' });
    t('HTML upload rejected', () => assert.strictEqual(r.status, 400));

    // SSE live update: device B listens, device A updates
    const ctrl = new AbortController();
    const sseRes = await fetch(base + '/api/events', { signal: ctrl.signal, headers: {
      Cookie: Object.entries(devB.jar).map(([k, v]) => k + '=' + v).join('; ') } });
    t('SSE stream opens for authed user', () => assert.strictEqual(sseRes.status, 200));
    const reader = sseRes.body.getReader(); const dec = new TextDecoder();
    let buf = '';
    const readUntil = async (needle, ms) => {
      const end = Date.now() + ms;
      while (Date.now() < end && !buf.includes(needle)) {
        const race = await Promise.race([reader.read(), sleep(300).then(() => null)]);
        if (race && race.value) buf += dec.decode(race.value);
        if (race && race.done) break;
      }
      return buf.includes(needle);
    };
    const gotConnected = await readUntil('event: connected', 3000);
    t('SSE connected received', () => assert.ok(gotConnected));
    await devA('PUT', '/api/projects/' + pid, { data: { title: 'V4 live' }, baseVersion: vNow });
    const gotUpdate = await readUntil('project.updated', 4000);
    t('SSE live project.updated received on other device', () => assert.ok(gotUpdate));
    ctrl.abort();

    // Revoke other sessions
    r = await devA('POST', '/api/auth/sessions/revoke-others', {});
    t('revoke other device sessions', () => assert.ok(r.json.revoked >= 1));
    r = await devB('GET', '/api/auth/me');
    t('device B session revoked', () => assert.strictEqual(r.status, 401));

    // Restart persistence
    await stopServer(); await startServer();
    const devC = client();
    r = await devC('POST', '/api/auth/login', { email: 'owner@test.pk', password: 'password-owner1' });
    t('login after server restart', () => assert.strictEqual(r.status, 200));
    r = await devC('GET', '/api/projects/' + pid);
    t('project survives restart with latest data', () => {
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.json.project.data.title, 'V4 live'); });
    r = await devC('GET', '/api/settings');
    t('settings survive restart', () => assert.strictEqual(r.json.settings.theme, 'dark'));
    const dbRaw = JSON.parse(fs.readFileSync(path.join(DATA, 'db.json'), 'utf8'));
    t('db version 4 with syncOps/tombstones', () => {
      assert.strictEqual(dbRaw.version, 4);
      assert.ok(Array.isArray(dbRaw.syncOps) && dbRaw.syncOps.length >= 2);
      assert.ok(Array.isArray(dbRaw.tombstones)); });
    t('auto backup files on disk', () =>
      assert.ok(fs.readdirSync(DATA).some(f => f.startsWith('backup-'))));

    // Frontend served + sync UI present, no secrets
    const html = await (await fetch(base + '/')).text();
    t('phase4 sync UI in html', () => { assert.ok(html.includes('syncStatus'));
      assert.ok(html.includes('cloudAcceptInvite')); });
    const cloud = await (await fetch(base + '/cloud.js')).text();
    t('cloud.js offline queue + SSE, no api key', () => {
      assert.ok(cloud.includes('ucs-sync-queue')); assert.ok(cloud.includes('EventSource'));
      assert.ok(!/AI_API_KEY|sk-[A-Za-z0-9]{20}/.test(cloud)); });
  } finally {
    await stopServer();
  }
  console.log('Phase4 QA: ' + pass + ' pass, ' + fail + ' fail, ' + (pass + fail) + ' total');
  process.exit(fail ? 1 : 0);
})().catch(async e => { console.error(e); await stopServer(); process.exit(1); });

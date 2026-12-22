'use strict';
/* Phase 3 end-to-end tests against the real backend (temp DB dir). */
const fs = require('fs'); const os = require('os'); const path = require('path');
const assert = require('assert');
process.env.UCS_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ucs-p3-'));
process.env.UCS_DEV_TOKENS = '1';
delete process.env.AI_PROVIDER_URL; delete process.env.AI_API_KEY;
const server = require('../backend/server.js');
const store = require('../backend/db.js');
let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; } catch (e) { fail++; console.log('FAIL', name, '-', e.message); } }

function client(base) {
  const jar = {};
  return async function (method, p, body, headers) {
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
    return { status: res.status, json, jar };
  };
}

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const A = client(base), B = client(base), C = client(base);
  try {
    let r = await A('GET', '/health');
    t('health honest phase4', () => { assert.strictEqual(r.json.phase, 4);
      assert.strictEqual(r.json.aiConfigured, false);
      assert.strictEqual(r.json.emailDelivery, 'not-configured'); });

    r = await A('POST', '/api/auth/signup', { email: 'bad', password: 'longenough' });
    t('signup rejects bad email', () => assert.strictEqual(r.status, 400));
    r = await A('POST', '/api/auth/signup', { email: 'a@test.pk', password: 'short' });
    t('signup rejects short password', () => assert.strictEqual(r.status, 400));
    r = await A('POST', '/api/auth/signup', { email: 'a@test.pk', password: 'password-a1', displayName: 'User A' });
    t('signup A 201 + admin first user + csrf', () => { assert.strictEqual(r.status, 201);
      assert.strictEqual(r.json.user.role, 'admin'); assert.ok(r.json.csrfToken); });
    const verifyToken = r.json.devVerifyToken;
    t('password not stored plaintext', () => {
      const db = store.load(); const u = db.users.find(x => x.email === 'a@test.pk');
      assert.ok(u.passwordHash.startsWith('scrypt$')); assert.ok(!u.passwordHash.includes('password-a1')); });
    r = await B('POST', '/api/auth/signup', { email: 'a@test.pk', password: 'password-b1' });
    t('duplicate email 409', () => assert.strictEqual(r.status, 409));
    r = await A('POST', '/api/auth/verify-email', { token: verifyToken });
    t('email verify token works', () => assert.strictEqual(r.json.emailVerified, true));
    r = await A('POST', '/api/auth/verify-email', { token: verifyToken });
    t('verify token single-use', () => assert.strictEqual(r.status, 400));
    r = await A('GET', '/api/auth/me');
    t('session me', () => { assert.strictEqual(r.json.user.email, 'a@test.pk');
      assert.strictEqual(r.json.user.emailVerified, true); });

    r = await A('POST', '/api/projects', { name: 'Logo v1', deptId: 'logo', data: { title: 'Logo', n: 1 } });
    t('project create', () => assert.strictEqual(r.status, 201));
    const projId = r.json.project.id;
    r = await A('PUT', '/api/projects/' + projId, { data: { title: 'Logo', n: 2 }, baseVersion: 1 });
    t('project update v2', () => assert.strictEqual(r.json.project.version, 2));
    r = await A('PUT', '/api/projects/' + projId, { data: { title: 'stale' }, baseVersion: 1 });
    t('conflict 409 on stale baseVersion', () => { assert.strictEqual(r.status, 409);
      assert.strictEqual(r.json.serverVersion, 2); });
    r = await A('GET', '/api/projects/' + projId + '/revisions');
    t('revisions listed', () => assert.strictEqual(r.json.revisions.length, 2));
    const rev1 = r.json.revisions.find(x => x.version === 1);
    r = await A('POST', '/api/projects/' + projId + '/revisions/' + rev1.id + '/restore', {});
    t('revision restore', () => { assert.strictEqual(r.json.project.data.n, 1);
      assert.strictEqual(r.json.project.version, 3); });

    // isolation: B cannot see A's project
    r = await B('POST', '/api/auth/signup', { email: 'b@test.pk', password: 'password-b1' });
    t('signup B', () => assert.strictEqual(r.status, 201));
    r = await B('GET', '/api/projects/' + projId);
    t('private isolation: B gets 404', () => assert.strictEqual(r.status, 404));
    r = await B('GET', '/api/projects');
    t('B project list empty', () => assert.strictEqual(r.json.projects.length, 0));

    // CSRF: mutation without token fails
    r = await A('POST', '/api/projects', { name: 'x', data: {} }, { 'X-CSRF-Token': 'wrong' });
    t('CSRF blocked', () => assert.strictEqual(r.status, 403));
    // unauthenticated
    r = await C('GET', '/api/projects');
    t('unauthenticated 401', () => assert.strictEqual(r.status, 401));

    // teams + roles
    r = await A('POST', '/api/teams', { name: 'Studio Team' });
    const teamId = r.json.team.id;
    t('team create owner', () => assert.strictEqual(r.json.team.role, 'owner'));
    r = await A('POST', '/api/projects', { name: 'Team Proj', deptId: 'web', teamId, data: { x: 1 } });
    const teamProj = r.json.project.id;
    t('team project create', () => assert.strictEqual(r.status, 201));
    r = await A('POST', '/api/teams/' + teamId + '/invite', { email: 'b@test.pk', role: 'viewer' });
    const inviteToken = r.json.devInviteToken || r.json.inviteToken;
    t('invite issued', () => assert.ok(inviteToken));
    r = await C('POST', '/api/auth/signup', { email: 'c@test.pk', password: 'password-c1' });
    r = await C('POST', '/api/teams/accept-invite', { token: inviteToken });
    t('invite wrong email 403', () => assert.strictEqual(r.status, 403));
    r = await B('POST', '/api/teams/accept-invite', { token: inviteToken });
    t('invite accept viewer', () => assert.strictEqual(r.json.role, 'viewer'));
    r = await B('GET', '/api/projects/' + teamProj);
    t('viewer can read team project', () => assert.strictEqual(r.status, 200));
    r = await B('PUT', '/api/projects/' + teamProj, { data: { x: 2 }, baseVersion: 1 });
    t('viewer cannot edit 403', () => assert.strictEqual(r.status, 403));
    const bId = (await B('GET', '/api/auth/me')).json.user.id;
    r = await A('PUT', '/api/teams/' + teamId + '/members', { userId: bId, role: 'editor' });
    t('promote to editor', () => assert.strictEqual(r.status, 200));
    r = await B('PUT', '/api/projects/' + teamProj, { data: { x: 2 }, baseVersion: 1 });
    t('editor can edit', () => assert.strictEqual(r.json.project.version, 2));
    r = await B('DELETE', '/api/projects/' + teamProj);
    t('editor cannot delete (owner only)', () => assert.strictEqual(r.status, 403));

    // assets upload validation
    r = await A('POST', '/api/assets', { name: 'evil', dataUrl: 'data:text/html;base64,PHNjcmlwdD4=' });
    t('asset rejects html upload', () => assert.strictEqual(r.status, 400));
    r = await A('POST', '/api/assets', { name: 'dot.png', kind: 'image', license: 'mine',
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=' });
    t('asset png accepted', () => assert.strictEqual(r.status, 201));

    // AI honest behaviour
    r = await A('POST', '/api/ai', { kind: 'text-to-image', prompt: 'a cat logo' });
    t('AI unconfigured 501 configurationRequired no fake', () => {
      assert.strictEqual(r.status, 501); assert.strictEqual(r.json.configurationRequired, true); });
    r = await A('POST', '/api/ai', { kind: 'image-to-image', prompt: 'edit', image: 'data:text/html;base64,x' });
    t('AI image-to-image validates image type', () => assert.strictEqual(r.status, 400));
    r = await A('POST', '/api/assistant/suggest', { department: 'logo', prompt: 'coffee logo' });
    t('local assistant labelled not AI', () => { assert.strictEqual(r.json.isAI, false);
      assert.ok(r.json.improvedPrompt.includes('coffee logo')); });

    // activity + admin backup + persistence
    r = await A('GET', '/api/activity');
    t('activity history recorded', () => assert.ok(r.json.activity.length >= 5));
    r = await B('POST', '/api/admin/backup', {});
    t('non-admin backup 403', () => assert.strictEqual(r.status, 403));
    r = await A('POST', '/api/admin/backup', {});
    t('admin backup created', () => { assert.strictEqual(r.status, 200); assert.ok(r.json.backupFile); });
    const backupFile = path.join(process.env.UCS_DATA_DIR, r.json.backupFile);
    t('db file persisted on disk', () => assert.ok(fs.existsSync(store.DB_FILE)));
    const before = store.load().projects.length;
    store.restoreFrom(backupFile);
    t('restore from backup same project count', () =>
      assert.strictEqual(store.load().projects.length, before));

    // password recovery flow
    r = await A('POST', '/api/auth/forgot-password', { email: 'a@test.pk' });
    const resetToken = r.json.devResetToken;
    t('forgot returns token in dev mode only', () => assert.ok(resetToken));
    r = await A('POST', '/api/auth/reset-password', { token: resetToken, password: 'new-password-a2' });
    t('reset password works', () => assert.strictEqual(r.status, 200));
    r = await A('GET', '/api/auth/me');
    t('sessions invalidated after reset', () => assert.strictEqual(r.status, 401));
    r = await A('POST', '/api/auth/login', { email: 'a@test.pk', password: 'password-a1' });
    t('old password rejected', () => assert.strictEqual(r.status, 401));
    r = await A('POST', '/api/auth/login', { email: 'a@test.pk', password: 'new-password-a2' });
    t('new password login + cross-session project access', () => assert.strictEqual(r.status, 200));
    r = await A('GET', '/api/projects');
    t('projects survive relogin (persistence)', () => assert.ok(r.json.projects.length >= 2));
    r = await A('POST', '/api/auth/logout', {});
    r = await A('GET', '/api/auth/me');
    t('logout ends session', () => assert.strictEqual(r.status, 401));

    // static frontend + traversal guard
    const home = await fetch(base + '/');
    const homeText = await home.text();
    t('static index served with account view', () => {
      assert.strictEqual(home.status, 200); assert.ok(homeText.includes('view-account')); });
    const trav = await fetch(base + '/../backend/db.js');
    t('path traversal blocked', () => assert.ok(trav.status === 404 || trav.status === 400));
    const cloud = await fetch(base + '/cloud.js');
    t('cloud.js served', () => assert.strictEqual(cloud.status, 200));
  } catch (e) { fail++; console.log('FAIL suite', e); }
  server.close();
  console.log(`Phase3 QA: ${pass} pass, ${fail} fail, ${pass + fail} total`);
  process.exit(fail ? 1 : 0);
})();

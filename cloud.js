'use strict';
/* Phase 4 cloud client: accounts, offline sync queue, live SSE updates, teams.: accounts, cloud projects, teams.
   Talks to backend/server.js (same origin when served by it, else the
   endpoint saved in localStorage 'ucs-cloud-endpoint'). No secrets here:
   session is an HttpOnly cookie; CSRF token comes from the server. */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var esc = (window.UCS_CORE && UCS_CORE.escapeHtml) || function (s) { return String(s); };
  var csrf = '';
  var me = null;
  var cloudProjects = [];
  var teamsCache = [];
  var lastSyncAt = 0;
  var eventSource = null;
  function queue() { try { return JSON.parse(localStorage.getItem('ucs-sync-queue') || '[]'); } catch (e) { return []; } }
  function setQueue(q) { try { localStorage.setItem('ucs-sync-queue', JSON.stringify(q)); } catch (e) {} renderQueue(); }
  function opId() { return 'op_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10); }
  function syncStatus(msg, warn) { var el = $('syncStatus'); if (el) { el.textContent = 'Sync: ' + msg;
    el.className = warn ? 'sync-warn' : 'sync-ok'; } }
  function renderQueue() {
    var box = $('syncQueueBox'); if (!box) return;
    var q = queue();
    box.innerHTML = q.length ? '<p class="notice">' + q.length + ' change(s) waiting to sync (offline queue). ' +
      'They retry automatically when you are back online; nothing is overwritten silently.</p>' : '';
  }
  function enqueue(op) { var q = queue(); q.push(op); setQueue(q);
    syncStatus(q.length + ' change(s) queued offline', true); }
  function flushQueue() {
    var q = queue();
    if (!me || !q.length) { if (me) syncStatus('up to date' + (lastSyncAt ? ' · ' + new Date(lastSyncAt).toLocaleTimeString() : '')); renderQueue(); return Promise.resolve(); }
    syncStatus('syncing ' + q.length + ' change(s)…');
    return api('POST', '/api/sync/push', { ops: q }).then(function (j) {
      var remaining = [], conflicts = [];
      j.results.forEach(function (r, i) {
        if (r.status === 'conflict') { conflicts.push({ op: q[i], result: r }); remaining.push(q[i]); }
        else if (r.status === 'error') remaining.push(q[i]);
      });
      setQueue(remaining);
      lastSyncAt = j.serverTime || Date.now();
      if (conflicts.length) { renderConflicts(conflicts); syncStatus(conflicts.length + ' conflict(s) need your choice', true); }
      else syncStatus('up to date · ' + new Date(lastSyncAt).toLocaleTimeString());
      refreshProjects();
    }).catch(function () { syncStatus('offline — ' + queue().length + ' change(s) queued, will retry', true); });
  }
  function renderConflicts(conflicts) {
    var box = $('syncConflictBox'); if (!box) return;
    box.innerHTML = conflicts.map(function (c, i) {
      return '<div class="card"><strong>Sync conflict</strong><p class="muted">This project changed on another ' +
        'device (server v' + c.result.serverVersion + '). Your offline change was NOT overwritten.</p>' +
        '<button type="button" data-conflict-copy="' + i + '">Save my version as a copy</button> ' +
        '<button type="button" data-conflict-discard="' + i + '">Discard mine, use server version</button></div>';
    }).join('');
    box.querySelectorAll('[data-conflict-copy]').forEach(function (b) { b.addEventListener('click', function () {
      var c = conflicts[+b.dataset.conflictCopy];
      api('POST', '/api/projects', { name: (c.op.name || 'Project') + ' (my copy)', deptId: c.op.deptId || '',
        data: c.op.data }).then(function () {
          setQueue(queue().filter(function (x) { return x.clientOpId !== c.op.clientOpId; }));
          box.innerHTML = ''; status('Your version saved as a copy.'); refreshProjects(); });
    }); });
    box.querySelectorAll('[data-conflict-discard]').forEach(function (b) { b.addEventListener('click', function () {
      var c = conflicts[+b.dataset.conflictDiscard];
      setQueue(queue().filter(function (x) { return x.clientOpId !== c.op.clientOpId; }));
      box.innerHTML = ''; status('Offline change discarded; server version kept.'); refreshProjects(); });
    });
  }
  function pullLatest() {
    if (!me) return Promise.resolve();
    return api('GET', '/api/sync/pull?since=' + lastSyncAt).then(function (j) {
      lastSyncAt = j.serverTime;
      if (j.projects.length || j.deletions.length)
        status('Pulled ' + j.projects.length + ' updated project(s)' +
          (j.deletions.length ? ', ' + j.deletions.length + ' deletion(s)' : '') + ' from cloud.');
      syncStatus('up to date · ' + new Date(lastSyncAt).toLocaleTimeString());
      refreshProjects();
    }).catch(function () { syncStatus('offline — pull will retry', true); });
  }
  function startLive() {
    if (!me || eventSource || typeof EventSource === 'undefined') return;
    try {
      eventSource = new EventSource(endpoint() + '/api/events', { withCredentials: true });
      ['project.created', 'project.updated', 'project.deleted'].forEach(function (ev) {
        eventSource.addEventListener(ev, function (e) {
          var d = {}; try { d = JSON.parse(e.data); } catch (err) {}
          if (d.by !== me.id) { status('Live update from another device — refreshing cloud projects.'); pullLatest(); }
        });
      });
    } catch (e) { eventSource = null; }
  }
  function stopLive() { if (eventSource) { eventSource.close(); eventSource = null; } }
  function endpoint() {
    try { return (localStorage.getItem('ucs-cloud-endpoint') || '').replace(/\/$/, ''); }
    catch (e) { return ''; }
  }
  function api(method, path, body) {
    return fetch(endpoint() + path, { method: method, credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: body === undefined ? undefined : JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; })
        .then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); });
  }
  function status(msg) { var el = $('cloudStatus'); if (el) el.textContent = msg; }
  function renderAuth() {
    var box = $('cloudAuth'); if (!box) return;
    if (me) {
      box.innerHTML = '<p>Signed in as <strong>' + esc(me.email) + '</strong> (' + esc(me.role) + ')' +
        (me.emailVerified ? ' · email verified' : ' · email not verified') + '</p>' +
        '<label>Display name<input id="cloudDisplayName" value="' + esc(me.displayName) + '"></label>' +
        '<button type="button" id="cloudProfileBtn">Save profile</button> ' +
        '<button type="button" id="cloudLogoutBtn">Log out</button>';
      $('cloudLogoutBtn').addEventListener('click', function () {
        api('POST', '/api/auth/logout', {}).then(function () { me = null; csrf = ''; stopLive(); renderAuth(); renderProjects(); status('Logged out.'); });
      });
      $('cloudProfileBtn').addEventListener('click', function () {
        api('PUT', '/api/auth/profile', { displayName: $('cloudDisplayName').value })
          .then(function (j) { me = j.user; status('Profile saved.'); })
          .catch(function (e) { status(e.message); });
      });
    } else {
      box.innerHTML =
        '<label>Email<input id="cloudEmail" type="email" autocomplete="email"></label>' +
        '<label>Password (8+ chars)<input id="cloudPassword" type="password" autocomplete="current-password"></label>' +
        '<label>Display name (signup only)<input id="cloudName" autocomplete="name"></label>' +
        '<button type="button" id="cloudLoginBtn">Log in</button> ' +
        '<button type="button" id="cloudSignupBtn">Sign up</button> ' +
        '<button type="button" id="cloudForgotBtn">Forgot password</button>' +
        '<p class="muted">Accounts need the Phase 4 backend running (node backend/server.js). ' +
        'Email delivery is not configured: verification/reset tokens are generated server-side.</p>';
      var creds = function () { return { email: $('cloudEmail').value, password: $('cloudPassword').value,
        displayName: $('cloudName').value }; };
      $('cloudLoginBtn').addEventListener('click', function () {
        api('POST', '/api/auth/login', creds()).then(afterAuth).catch(function (e) { status(e.message); }); });
      $('cloudSignupBtn').addEventListener('click', function () {
        api('POST', '/api/auth/signup', creds()).then(afterAuth).catch(function (e) { status(e.message); }); });
      $('cloudForgotBtn').addEventListener('click', function () {
        api('POST', '/api/auth/forgot-password', { email: $('cloudEmail').value })
          .then(function (j) { status(j.message); }).catch(function (e) { status(e.message); }); });
    }
  }
  function afterAuth(j) { me = j.user; csrf = j.csrfToken || csrf; renderAuth(); refreshProjects(); refreshTeams();
    refreshActivity(); loadSettings(); startLive(); flushQueue();
    status('Welcome, ' + me.email); }
  function refreshActivity() {
    var box = $('cloudActivity'); if (!box || !me) return;
    api('GET', '/api/activity').then(function (j) {
      box.innerHTML = '<h4>Recent activity</h4>' + (j.activity.length ? '<ul class="tools">' +
        j.activity.slice(0, 10).map(function (a) { return '<li>' + esc(a.action) + ' — ' + esc(a.detail) +
          ' <span class="muted">' + new Date(a.at).toLocaleString() + '</span></li>'; }).join('') + '</ul>'
        : '<p class="muted">No activity yet.</p>');
    }).catch(function () {});
  }
  function loadSettings() {
    api('GET', '/api/settings').then(function (j) {
      var el = $('setAutoSync'); if (el && j.settings.autoSync !== undefined) el.checked = !!j.settings.autoSync;
    }).catch(function () {});
  }
  function renderProjects() {
    var box = $('cloudProjects'); if (!box) return;
    if (!me) { box.innerHTML = '<p class="muted">Log in to see cloud projects.</p>'; return; }
    box.innerHTML = cloudProjects.length ? cloudProjects.map(function (p) {
      return '<div class="card"><strong>' + esc(p.name) + '</strong> <span class="muted">' +
        esc(p.deptId) + ' · v' + p.version + ' · ' + esc(p.role) + '</span><br>' +
        '<button type="button" data-load="' + esc(p.id) + '">Load</button> ' +
        '<button type="button" data-save="' + esc(p.id) + '">Save current over</button> ' +
        '<button type="button" data-del="' + esc(p.id) + '">Delete</button></div>';
    }).join('') : '<p class="muted">No cloud projects yet. Save the current workspace project:</p>';
    box.querySelectorAll('[data-load]').forEach(function (b) { b.addEventListener('click', function () {
      var p = cloudProjects.filter(function (x) { return x.id === b.dataset.load; })[0];
      if (!p || !window.state) return;
      state.project = UCS_CORE.normalizeProject(JSON.parse(JSON.stringify(p.data)));
      if (window.syncDeptFromProject) syncDeptFromProject();
      if (window.buildWorkspace) buildWorkspace();
      if (window.showView) showView('workspace');
      status('Loaded ' + p.name + ' v' + p.version);
    }); });
    box.querySelectorAll('[data-save]').forEach(function (b) { b.addEventListener('click', function () {
      var p = cloudProjects.filter(function (x) { return x.id === b.dataset.save; })[0];
      api('PUT', '/api/projects/' + p.id, { name: state.project.name, data: state.project, baseVersion: p.version })
        .then(function () { status('Saved.'); refreshProjects(); })
        .catch(function (e) {
          if (/Conflict/.test(e.message)) { status('Conflict: changed on another device. Your change was queued for your choice.'); 
            enqueue({ clientOpId: opId(), type: 'project.update', projectId: p.id,
              baseVersion: p.version, name: state.project.name, deptId: state.project.deptId, data: state.project });
            flushQueue(); }
          else { enqueue({ clientOpId: opId(), type: 'project.update', projectId: p.id,
              baseVersion: p.version, name: state.project.name, deptId: state.project.deptId, data: state.project });
            status('Offline — change queued and will sync automatically.'); }
        });
    }); });
    box.querySelectorAll('[data-del]').forEach(function (b) { b.addEventListener('click', function () {
      api('DELETE', '/api/projects/' + b.dataset.del).then(refreshProjects)
        .catch(function (e) { status(e.message); });
    }); });
  }
  function refreshProjects() {
    if (!me) { renderProjects(); return; }
    api('GET', '/api/projects').then(function (j) { cloudProjects = j.projects; renderProjects(); })
      .catch(function (e) { status(e.message); });
  }
  function refreshTeams() {
    var box = $('cloudTeams'); if (!box) return;
    if (!me) { box.innerHTML = ''; return; }
    api('GET', '/api/teams').then(function (j) {
      teamsCache = j.teams;
      var sel = $('cloudSaveTeam');
      if (sel) sel.innerHTML = '<option value="">My projects only</option>' + j.teams.map(function (t) {
        return '<option value="' + esc(t.id) + '">' + esc(t.name) + ' (' + esc(t.role) + ')</option>'; }).join('');
      box.innerHTML = j.teams.length ? j.teams.map(function (t) {
        var canAdmin = t.role === 'owner' || t.role === 'admin';
        return '<div class="card"><strong>' + esc(t.name) + '</strong> <span class="muted">your role: ' +
          esc(t.role) + '</span>' +
          t.members.map(function (m) {
            return '<div class="member-row"><span>' + esc(m.email) + ' (' + esc(m.role) + ')</span>' +
              (canAdmin && m.role !== 'owner' ?
                '<select data-role-for="' + esc(t.id) + ':' + esc(m.userId) + '" aria-label="Role for ' + esc(m.email) + '">' +
                ['admin', 'editor', 'viewer'].map(function (r) {
                  return '<option' + (r === m.role ? ' selected' : '') + '>' + r + '</option>'; }).join('') + '</select>' +
                '<button type="button" data-remove="' + esc(t.id) + ':' + esc(m.userId) + '">Remove</button>' : '') +
              '</div>'; }).join('') +
          (canAdmin ? '<label>Invite email<input data-invite-email="' + esc(t.id) + '" type="email"></label>' +
            '<label>Role<select data-invite-role="' + esc(t.id) + '"><option>viewer</option>' +
            '<option>editor</option><option>admin</option></select></label>' +
            '<button type="button" data-invite="' + esc(t.id) + '">Send invite</button>' +
            '<p class="muted">Email delivery is not configured: you will get a token to share manually.</p>' : '') +
          '</div>';
      }).join('') : '<p class="muted">No teams yet.</p>';
      box.querySelectorAll('[data-invite]').forEach(function (b) { b.addEventListener('click', function () {
        var tid = b.dataset.invite;
        api('POST', '/api/teams/' + tid + '/invite', {
          email: box.querySelector('[data-invite-email="' + tid + '"]').value,
          role: box.querySelector('[data-invite-role="' + tid + '"]').value })
          .then(function (r) { status('Invite created for ' + r.email + '. Share this token with them: ' + r.inviteToken); })
          .catch(function (e) { status(e.message); });
      }); });
      box.querySelectorAll('[data-role-for]').forEach(function (selEl) { selEl.addEventListener('change', function () {
        var parts = selEl.dataset.roleFor.split(':');
        api('PUT', '/api/teams/' + parts[0] + '/members', { userId: parts[1], role: selEl.value })
          .then(function () { status('Role updated.'); refreshTeams(); }).catch(function (e) { status(e.message); });
      }); });
      box.querySelectorAll('[data-remove]').forEach(function (b) { b.addEventListener('click', function () {
        var parts = b.dataset.remove.split(':');
        api('DELETE', '/api/teams/' + parts[0] + '/members', { userId: parts[1] })
          .then(function () { status('Member removed.'); refreshTeams(); }).catch(function (e) { status(e.message); });
      }); });
    }).catch(function (e) { status(e.message); });
  }
  function init() {
    if (!$('cloudAuth')) return;
    var ep = $('cloudEndpoint');
    if (ep) { ep.value = endpoint();
      ep.addEventListener('change', function () {
        try { localStorage.setItem('ucs-cloud-endpoint', ep.value.trim()); } catch (e) {}
        status('Backend endpoint saved. Reloading account…'); boot(); }); }
    var saveBtn = $('cloudSaveCurrent');
    if (saveBtn) saveBtn.addEventListener('click', function () {
      if (!me) { status('Log in first.'); return; }
      var teamSel = $('cloudSaveTeam');
      var payload = { name: state.project.name, deptId: state.project.deptId, data: state.project };
      if (teamSel && teamSel.value) payload.teamId = teamSel.value;
      api('POST', '/api/projects', payload)
        .then(function () { status('Current project saved to cloud.'); refreshProjects(); })
        .catch(function (e) {
          if (/role|required|Invalid/i.test(e.message)) { status(e.message); return; }
          enqueue({ clientOpId: opId(), type: 'project.create', name: payload.name,
            deptId: payload.deptId, teamId: payload.teamId || null, data: payload.data });
          status('Offline — project queued and will sync automatically.');
        });
    });
    var teamBtn = $('cloudCreateTeam');
    if (teamBtn) teamBtn.addEventListener('click', function () {
      api('POST', '/api/teams', { name: $('cloudTeamName').value })
        .then(function () { status('Team created.'); refreshTeams(); })
        .catch(function (e) { status(e.message); });
    });
    var syncBtn = $('syncNowBtn');
    if (syncBtn) syncBtn.addEventListener('click', function () { flushQueue().then(pullLatest); });
    var pullBtn = $('syncPullBtn');
    if (pullBtn) pullBtn.addEventListener('click', pullLatest);
    var acceptBtn = $('cloudAcceptInvite');
    if (acceptBtn) acceptBtn.addEventListener('click', function () {
      if (!me) { status('Log in first, then accept the invite.'); return; }
      api('POST', '/api/teams/accept-invite', { token: $('cloudInviteToken').value.trim() })
        .then(function () { status('Invite accepted.'); refreshTeams(); refreshProjects(); })
        .catch(function (e) { status(e.message); });
    });
    var setBtn = $('cloudSaveSettings');
    if (setBtn) setBtn.addEventListener('click', function () {
      api('PUT', '/api/settings', { settings: { autoSync: !!($('setAutoSync') && $('setAutoSync').checked) } })
        .then(function () { status('Settings saved to cloud.'); }).catch(function (e) { status(e.message); });
    });
    var revokeBtn = $('cloudRevokeSessions');
    if (revokeBtn) revokeBtn.addEventListener('click', function () {
      api('POST', '/api/auth/sessions/revoke-others', {})
        .then(function (j) { status('Signed out ' + j.revoked + ' other session(s).'); })
        .catch(function (e) { status(e.message); });
    });
    window.addEventListener('online', function () {
      var el = $('setAutoSync');
      if (!el || el.checked) { status('Back online — syncing…'); flushQueue().then(pullLatest); }
    });
    window.addEventListener('offline', function () { syncStatus('offline — changes will queue', true); });
    renderQueue();
    boot();
  }
  function boot() {
    api('GET', '/health').then(function (h) {
      var el = $('cloudHealth');
      if (el) el.textContent = 'Backend: online · AI ' + (h.aiConfigured ? 'configured' : 'NOT configured (configuration required, no fake results)') +
        ' · email delivery: ' + h.emailDelivery;
    }).catch(function () {
      var el = $('cloudHealth');
      if (el) el.textContent = 'Backend: not reachable. Run: node backend/server.js — local studio features still work.';
    });
    api('GET', '/api/auth/me').then(function (j) { me = j.user; csrf = j.csrfToken || csrf;
      renderAuth(); refreshProjects(); refreshTeams(); refreshActivity(); loadSettings(); startLive(); flushQueue(); })
      .catch(function () { me = null; renderAuth(); renderProjects(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.UCS_CLOUD = { api: api, refreshProjects: refreshProjects, flushQueue: flushQueue, pullLatest: pullLatest };
})();

'use strict';
/* Phase 2 specialized editor UI. Real canvas editing; AI only via backend endpoint. */
(function () {
var E = window.UCS_ENGINE, C = window.UCS_CORE;
var $ = function (id) { return document.getElementById(id); };
var esc = C.escapeHtml;
var ctx = null, selected = {}, clipboard = [], undoStack = [], redoStack = [], autosaveTimer = null, drag = null;

function proj() { return ctx.getProject(); }
function ed() { var p = proj();
  if (!p.editor || p.editor.deptId !== p.deptId) p.editor = E.createEditor(p.deptId);
  return p.editor; }
function status(msg) { if ($('edStatus')) $('edStatus').textContent = msg; }
function changed(label) { var p = proj(); p.updated = Date.now();
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(function () { try {
    localStorage.setItem('ucs-autosave', JSON.stringify({ at: Date.now(), project: p }));
    status('Autosaved ' + new Date().toLocaleTimeString() + (label ? ' · ' + label : ''));
  } catch (e) { status('Autosave failed — storage full?'); } }, 600);
  render(); }
function pushUndo() { undoStack.push(JSON.stringify(ed())); if (undoStack.length > 60) undoStack.shift(); redoStack = []; }
function restoreFrom(json) { var p = proj(); p.editor = E.normalizeEditor(JSON.parse(json), p.deptId); selected = {}; changed('undo/redo'); }

function init(context) { ctx = context; bindStatic(); }
function mount() { if (!ctx) return; ed(); selected = {}; undoStack = []; redoStack = []; render(); }

function selIds() { return Object.keys(selected).filter(function (id) { return selected[id]; }); }
function selEl() { var ids = selIds(); return ids.length ? E.findEl(ed(), ids[ids.length - 1]) : null; }

function render() { if (!$('editorPanel')) return;
  var p = proj(), e = ed(), def = E.editorDef(p.deptId), board = E.activeBoard(e);
  $('edTitle').textContent = 'Phase 2 specialized editor — ' + def.board + 's';
  $('edControlsNote').textContent = def.controls.join(' · ');
  // boards
  $('edBoards').innerHTML = e.boards.map(function (b) {
    return '<button type="button" data-board="' + esc(b.id) + '"' + (b.id === e.activeBoardId ? ' class="active"' : '') + '>' + esc(b.name) + '</button>'; }).join('');
  $('edBoards').querySelectorAll('[data-board]').forEach(function (b) { b.addEventListener('click', function () {
    e.activeBoardId = b.dataset.board; selected = {}; render(); }); });
  // element palette
  $('edPalette').innerHTML = def.elements.map(function (t) {
    return '<button type="button" data-add="' + esc(t) + '">+ ' + esc(t) + '</button>'; }).join('');
  $('edPalette').querySelectorAll('[data-add]').forEach(function (b) { b.addEventListener('click', function () {
    pushUndo(); var el = E.addElement(e, b.dataset.add); selected = {}; selected[el.id] = true; changed('added ' + el.type); }); });
  // mode-specific bars
  $('edModeBar').innerHTML = modeBarHtml(def, e);
  bindModeBar(def, e);
  // layers (top first)
  $('edLayers').innerHTML = board.elements.slice().reverse().map(function (el) {
    return '<li class="' + (selected[el.id] ? 'sel' : '') + '"><button type="button" data-layer="' + esc(el.id) + '">'
      + esc(el.name) + '</button> <span class="muted">' + esc(el.type) + (el.groupId ? ' · grouped' : '') + '</span> '
      + '<button type="button" data-vis="' + esc(el.id) + '" aria-label="Toggle visibility">' + (el.visible ? '👁' : '—') + '</button>'
      + '<button type="button" data-lock="' + esc(el.id) + '" aria-label="Toggle lock">' + (el.locked ? '🔒' : '🔓') + '</button>'
      + '<button type="button" data-up="' + esc(el.id) + '" aria-label="Layer up">↑</button>'
      + '<button type="button" data-down="' + esc(el.id) + '" aria-label="Layer down">↓</button></li>'; }).join('')
    || '<li class="muted">No elements — palette se add karo.</li>';
  function on(attr, fn) { $('edLayers').querySelectorAll('[' + attr + ']').forEach(function (b) {
    b.addEventListener('click', function () { fn(b.getAttribute(attr)); }); }); }
  on('data-layer', function (id) { selected = {}; selected[id] = true; render(); });
  on('data-vis', function (id) { var el = E.findEl(e, id); el.visible = !el.visible; changed(); });
  on('data-lock', function (id) { var el = E.findEl(e, id); el.locked = !el.locked; changed(); });
  on('data-up', function (id) { pushUndo(); E.layerMove(e, id, 'up'); changed(); });
  on('data-down', function (id) { pushUndo(); E.layerMove(e, id, 'down'); changed(); });
  renderProps(def, e);
  renderTimeline(def, e);
  renderRevisions(e);
  drawCanvas(def, e, board);
}
function modeBarHtml(def, e) {
  if (def.mode === 'web') return '<label>Breakpoint <select id="edBreakpoint">'
    + ['Desktop', 'Tablet', 'Mobile'].map(function (b) { return '<option' + (e.breakpoint === b ? ' selected' : '') + '>' + b + '</option>'; }).join('')
    + '</select></label><span class="muted">Pages upar hain; Header/Hero/Section/Footer palette se add karo.</span>';
  if (def.mode === 'app') return '<label>Device <select id="edDevice">'
    + ['Phone', 'Tablet'].map(function (b) { return '<option' + (e.device === b ? ' selected' : '') + '>' + b + '</option>'; }).join('')
    + '</select></label><span class="muted">Screens upar hain; element select karke props badlo. Navigation: board chips.</span>';
  if (def.mode === 'plan') { var st = E.planStats(e);
    return '<label>Scale (px per metre) <input id="edScale" type="number" min="1" max="1000" value="' + e.scalePxPerMetre + '"></label>'
      + '<span class="muted">Rooms/zones: ' + st.rooms + ' · total area ' + st.totalAreaM2 + ' m²</span>'; }
  if (def.mode === 'cad') return '<label>Scale (px per metre) <input id="edScale" type="number" min="1" max="1000" value="' + e.scalePxPerMetre + '"></label>'
    + '<span class="muted">Precision: props mein exact X/Y/W/H mm label ke saath. Tolerance note project brief mein.</span>';
  if (def.mode === '3d') return '<label>Material <input id="edMaterial" type="color" value="' + esc(e.material) + '"></label>'
    + '<label>Light angle <input id="edLight" type="range" min="0" max="360" value="' + e.lightAngle + '"></label>'
    + '<span class="muted">Canvas drag = camera orbit. GLB/OBJ export neeche hai.</span>';
  if (def.mode === 'fashion') return '<span class="muted">Front/Back boards + Tech Sheet upar hain. Fabric/pattern palette se add karo, colour props se badlo.</span>';
  if (def.mode === 'game') return '<span class="muted">Level/Character/HUD boards upar hain. Grid snap on rakho taake tiles align hon.</span>';
  if (def.mode === 'ai') return '<span class="muted">AI generation backend se hogi — neeche AI panel mein endpoint set karo. Fake image nahi banti.</span>';
  return '<span class="muted">' + esc(def.controls.join(' · ')) + '</span>';
}
function bindModeBar(def, e) {
  if ($('edBreakpoint')) $('edBreakpoint').addEventListener('change', function () { e.breakpoint = $('edBreakpoint').value; changed('breakpoint ' + e.breakpoint); });
  if ($('edDevice')) $('edDevice').addEventListener('change', function () { e.device = $('edDevice').value; changed('device ' + e.device); });
  if ($('edScale')) $('edScale').addEventListener('change', function () { e.scalePxPerMetre = E.clamp($('edScale').value, 1, 1000); changed('scale'); });
  if ($('edMaterial')) $('edMaterial').addEventListener('change', function () { e.material = $('edMaterial').value; changed('material'); });
  if ($('edLight')) $('edLight').addEventListener('input', function () { e.lightAngle = +$('edLight').value; drawCanvas(def, e, E.activeBoard(e)); });
}
function renderProps(def, e) { var el = selEl(), box = $('edProps');
  if (!el) { box.innerHTML = '<p class="muted">Element select karo (canvas ya layers). Shift+click = multi-select.</p>'; return; }
  var dim = (def.mode === 'plan' || def.mode === 'cad') ? '<p class="muted">Size: ' + esc(E.dimensionLabel(el, e.scalePxPerMetre, def.mode === 'cad' ? 'mm' : 'm'))
    + (def.mode === 'plan' ? ' · area ' + E.roomAreaM2(el, e.scalePxPerMetre) + ' m²' : '') + '</p>' : '';
  box.innerHTML = '<h4>' + esc(el.name) + ' <span class="muted">(' + esc(el.type) + ')</span></h4>' + dim
    + '<div class="prop-grid">'
    + num('X', 'x', el.x) + num('Y', 'y', el.y) + num('Width', 'w', el.w) + num('Height', 'h', el.h)
    + num('Rotation°', 'rotation', el.rotation) + num('Opacity %', 'opacityPct', Math.round(el.opacity * 100))
    + '<label>Colour<input type="color" data-prop="color" value="' + esc(el.color) + '"></label>'
    + '<label>Text<input data-prop="text" value="' + esc(el.text) + '"></label></div>'
    + '<h4>Crop % (L/T/R/B)</h4><div class="prop-grid">'
    + ['l', 't', 'r', 'b'].map(function (k) { return '<label>' + k.toUpperCase()
      + '<input type="range" min="0" max="90" value="' + el.crop[k] + '" data-crop="' + k + '"></label>'; }).join('') + '</div>';
  function num(label, key, v) { return '<label>' + label + '<input type="number" data-prop="' + key + '" value="' + Math.round(v) + '"></label>'; }
  box.querySelectorAll('[data-prop]').forEach(function (inp) { inp.addEventListener('change', function () { pushUndo();
    var k = inp.dataset.prop;
    if (k === 'color' || k === 'text') el[k] = inp.value;
    else if (k === 'opacityPct') el.opacity = E.clamp(inp.value / 100, 0, 1);
    else if (k === 'w' || k === 'h') E.resizeElement(e, el.id, k === 'w' ? +inp.value : el.w, k === 'h' ? +inp.value : el.h);
    else el[k] = E.clamp(inp.value, -400, 1400);
    changed('props'); }); });
  box.querySelectorAll('[data-crop]').forEach(function (inp) { inp.addEventListener('input', function () {
    var c = {}; c[inp.dataset.crop] = +inp.value; E.cropElement(e, el.id, c); drawCanvas(def, e, E.activeBoard(e)); });
    inp.addEventListener('change', function () { changed('crop'); }); });
}
function renderTimeline(def, e) { var box = $('edTimeline'); if (!box) return;
  if (def.mode !== 'video') { box.innerHTML = ''; box.hidden = true; return; }
  box.hidden = false;
  var dur = E.timelineDuration(e);
  box.innerHTML = '<h4>Timeline — total ' + dur.toFixed(1) + 's</h4>'
    + '<div class="row"><button type="button" id="tlAddV">+ Video clip</button><button type="button" id="tlAddA">+ Audio clip</button>'
    + '<button type="button" id="tlAddT">+ Title</button></div>'
    + '<label>Playhead (s) <input id="tlPlay" type="range" min="0" max="' + Math.max(10, Math.ceil(dur)) + '" step="0.1" value="' + e.timeline.playhead + '"></label>'
    + '<ul class="tools">' + e.timeline.clips.map(function (c) {
      return '<li>' + esc(c.track) + ' · ' + esc(c.name) + ' · start <input type="number" step="0.1" min="0" value="' + c.start + '" data-clip-start="' + esc(c.id) + '" style="width:80px;display:inline">'
        + ' dur <input type="number" step="0.1" min="0.1" value="' + c.duration + '" data-clip-dur="' + esc(c.id) + '" style="width:80px;display:inline">'
        + ' <select data-clip-trans="' + esc(c.id) + '" style="width:auto;display:inline">'
        + ['Cut', 'Fade', 'Dissolve', 'Slide'].map(function (t) { return '<option' + (c.transition === t ? ' selected' : '') + '>' + t + '</option>'; }).join('')
        + '</select> <button type="button" data-clip-del="' + esc(c.id) + '">Delete</button></li>'; }).join('') + '</ul>'
    + '<p class="muted">MP4 render external engine (ffmpeg/backend) mangta hai. GIF export neeche asal file banata hai.</p>';
  function add(track, name) { pushUndo(); E.addClip(e, track, name, E.timelineDuration(e), 3); changed('clip added'); }
  $('tlAddV').addEventListener('click', function () { add('V1', 'Video Clip'); });
  $('tlAddA').addEventListener('click', function () { add('A1', 'Audio Clip'); });
  $('tlAddT').addEventListener('click', function () { add('T1', 'Title'); });
  $('tlPlay').addEventListener('input', function () { e.timeline.playhead = +$('tlPlay').value; drawCanvas(def, e, E.activeBoard(e)); });
  box.querySelectorAll('[data-clip-start]').forEach(function (i) { i.addEventListener('change', function () {
    var c = e.timeline.clips.filter(function (x) { return x.id === i.dataset.clipStart; })[0];
    E.trimClip(e, c.id, +i.value, c.duration); changed('trim'); }); });
  box.querySelectorAll('[data-clip-dur]').forEach(function (i) { i.addEventListener('change', function () {
    var c = e.timeline.clips.filter(function (x) { return x.id === i.dataset.clipDur; })[0];
    E.trimClip(e, c.id, c.start, +i.value); changed('trim'); }); });
  box.querySelectorAll('[data-clip-trans]').forEach(function (i) { i.addEventListener('change', function () {
    e.timeline.clips.filter(function (x) { return x.id === i.dataset.clipTrans; })[0].transition = i.value; changed('transition'); }); });
  box.querySelectorAll('[data-clip-del]').forEach(function (i) { i.addEventListener('click', function () { pushUndo();
    e.timeline.clips = e.timeline.clips.filter(function (x) { return x.id !== i.dataset.clipDel; }); changed('clip deleted'); }); });
}
function renderRevisions(e) { var box = $('edRevisions'); if (!box) return;
  box.innerHTML = '<h4>Revision history (' + (e.revisions || []).length + ')</h4>'
    + ((e.revisions || []).map(function (r, i) { return '<div class="row"><span>' + esc(r.label) + ' · '
      + esc(new Date(r.at).toLocaleString()) + '</span><button type="button" data-rev="' + i + '">Restore</button></div>'; }).join('')
      || '<p class="muted">Abhi koi revision nahi. "Save revision" dabao.</p>');
  box.querySelectorAll('[data-rev]').forEach(function (b) { b.addEventListener('click', function () { pushUndo();
    var restored = E.restoreRevision(e, +b.dataset.rev); if (restored) { proj().editor = restored; selected = {}; changed('revision restored'); } }); });
}

// ---- canvas drawing ----
function drawCanvas(def, e, board, targetCanvas, frameShift) {
  var cv = targetCanvas || $('edCanvas'); if (!cv) return;
  var x = cv.getContext('2d'), W = cv.width, H = cv.height, sx = W / 1200, sy = H / 800;
  x.save(); x.scale(sx, sy);
  x.fillStyle = '#f4f5fb'; x.fillRect(0, 0, 1200, 800);
  if (def.mode === 'web') { var bw = e.breakpoint === 'Mobile' ? 420 : e.breakpoint === 'Tablet' ? 820 : 1160;
    x.strokeStyle = '#39406e'; x.lineWidth = 3; x.strokeRect((1200 - bw) / 2, 20, bw, 760);
    x.fillStyle = '#39406e'; x.font = '24px Inter'; x.fillText(e.breakpoint + ' ' + bw + 'px', (1200 - bw) / 2 + 12, 52); }
  if (def.mode === 'app') { var dw = e.device === 'Tablet' ? 760 : 420;
    x.strokeStyle = '#39406e'; x.lineWidth = 4; x.beginPath();
    if (x.roundRect) x.roundRect((1200 - dw) / 2, 30, dw, 740, 36); else x.rect((1200 - dw) / 2, 30, dw, 740); x.stroke(); }
  if (e.grid) { x.strokeStyle = '#d8dcf5'; x.lineWidth = 1;
    for (var gx = 0; gx <= 1200; gx += e.gridSize) { x.beginPath(); x.moveTo(gx, 0); x.lineTo(gx, 800); x.stroke(); }
    for (var gy = 0; gy <= 800; gy += e.gridSize) { x.beginPath(); x.moveTo(0, gy); x.lineTo(1200, gy); x.stroke(); } }
  if (e.guides) { x.strokeStyle = '#ff7a59'; x.setLineDash([8, 8]);
    [600].forEach(function (g) { x.beginPath(); x.moveTo(g, 0); x.lineTo(g, 800); x.stroke(); });
    [400].forEach(function (g) { x.beginPath(); x.moveTo(0, g); x.lineTo(1200, g); x.stroke(); }); x.setLineDash([]); }
  board.elements.forEach(function (el) { if (!el.visible) return;
    var dx = frameShift ? Math.sin(frameShift) * 18 : 0;
    x.save(); x.globalAlpha = el.opacity;
    x.translate(el.x + el.w / 2 + dx, el.y + el.h / 2); x.rotate(el.rotation * Math.PI / 180); x.translate(-el.w / 2, -el.h / 2);
    var cl = el.w * el.crop.l / 100, ct = el.h * el.crop.t / 100;
    var cw = el.w * (1 - (el.crop.l + el.crop.r) / 100), ch = el.h * (1 - (el.crop.t + el.crop.b) / 100);
    x.beginPath(); x.rect(cl, ct, Math.max(4, cw), Math.max(4, ch)); x.clip();
    if (def.mode === '3d') draw3d(x, e, el);
    else { x.fillStyle = el.color; x.beginPath();
      if (x.roundRect) x.roundRect(0, 0, el.w, el.h, 14); else x.rect(0, 0, el.w, el.h); x.fill();
      x.fillStyle = 'rgba(255,255,255,.25)'; x.fillRect(0, 0, el.w, Math.min(34, el.h / 3));
      if (def.mode === 'fashion') { x.strokeStyle = '#fff'; x.lineWidth = 4; x.beginPath();
        x.moveTo(el.w * 0.35, 8); x.lineTo(el.w * 0.65, 8); x.lineTo(el.w * 0.85, el.h * 0.35); x.lineTo(el.w * 0.68, el.h * 0.45);
        x.lineTo(el.w * 0.68, el.h - 8); x.lineTo(el.w * 0.32, el.h - 8); x.lineTo(el.w * 0.32, el.h * 0.45); x.lineTo(el.w * 0.15, el.h * 0.35);
        x.closePath(); x.stroke(); }
      if (def.mode === 'game') { x.fillStyle = '#fff'; x.beginPath(); x.arc(el.w / 2, el.h / 2, Math.min(26, el.h / 4), 0, 7); x.fill(); }
      x.fillStyle = '#fff'; x.font = 'bold 26px Inter'; x.fillText(el.text || el.name, 16, 44, Math.max(40, el.w - 32));
      x.font = '20px Inter'; x.fillText(el.type, 16, 74, Math.max(40, el.w - 32)); }
    x.restore();
    if ((def.mode === 'plan' || def.mode === 'cad') && el.visible) { x.save(); x.fillStyle = '#232947'; x.font = '22px Inter';
      x.fillText(E.dimensionLabel(el, e.scalePxPerMetre, def.mode === 'cad' ? 'mm' : 'm'), el.x, el.y - 10);
      x.strokeStyle = '#232947'; x.beginPath(); x.moveTo(el.x, el.y - 4); x.lineTo(el.x + el.w, el.y - 4); x.stroke(); x.restore(); }
    if (selected[el.id] && !targetCanvas) { x.save(); x.strokeStyle = '#00c2a8'; x.lineWidth = 4; x.setLineDash([10, 6]);
      x.strokeRect(el.x - 4, el.y - 4, el.w + 8, el.h + 8); x.setLineDash([]);
      x.fillStyle = '#00c2a8'; x.fillRect(el.x + el.w - 12, el.y + el.h - 12, 24, 24); x.restore(); }
  });
  if (def.mode === 'video') { var dur = Math.max(10, E.timelineDuration(e));
    x.fillStyle = '#171b31'; x.fillRect(0, 640, 1200, 160);
    e.timeline.clips.forEach(function (c) { var lane = c.track === 'A1' ? 720 : c.track === 'T1' ? 760 : 660;
      x.fillStyle = c.track === 'A1' ? '#00c2a8' : c.track === 'T1' ? '#ffb020' : '#6d5cff';
      x.fillRect(c.start / dur * 1160 + 20, lane, Math.max(8, c.duration / dur * 1160), 30);
      x.fillStyle = '#fff'; x.font = '18px Inter'; x.fillText(c.name, c.start / dur * 1160 + 26, lane + 21); });
    x.strokeStyle = '#ff4757'; x.lineWidth = 3; var px = e.timeline.playhead / dur * 1160 + 20;
    x.beginPath(); x.moveTo(px, 640); x.lineTo(px, 800); x.stroke(); }
  x.restore();
}
function draw3d(x, e, el) { var mesh = E.meshFor(el.type, el.w, el.h);
  var rx = e.camera.rx, ry = e.camera.ry, light = e.lightAngle * Math.PI / 180;
  function proj3(p) { var X = p[0], Y = p[1], Z = p[2];
    var x1 = X * Math.cos(ry) + Z * Math.sin(ry), z1 = -X * Math.sin(ry) + Z * Math.cos(ry);
    var y1 = Y * Math.cos(rx) - z1 * Math.sin(rx), z2 = Y * Math.sin(rx) + z1 * Math.cos(rx);
    var s = Math.min(el.w, el.h) * 0.42 / (1 + z2 * 0.12);
    return [el.w / 2 + x1 * s, el.h / 2 - y1 * s, z2]; }
  var faces = mesh.faces.map(function (f) { var pts = f.map(function (i) { return proj3(mesh.positions[i]); });
    return { pts: pts, z: (pts[0][2] + pts[1][2] + pts[2][2]) / 3 }; }).sort(function (a, b) { return a.z - b.z; });
  faces.forEach(function (f, i) { var shade = 0.55 + 0.45 * Math.abs(Math.sin(light + i));
    x.fillStyle = shadeColor(e.material, shade); x.strokeStyle = 'rgba(0,0,0,.35)'; x.beginPath();
    f.pts.forEach(function (p, j) { j ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]); }); x.closePath(); x.fill(); x.stroke(); });
  x.fillStyle = '#232947'; x.font = 'bold 24px Inter'; x.fillText(el.type, 14, 34); }
function shadeColor(hex, f) { var n = parseInt(hex.slice(1), 16);
  function c(v) { return Math.max(0, Math.min(255, Math.round(v * f))); }
  return 'rgb(' + c(n >> 16 & 255) + ',' + c(n >> 8 & 255) + ',' + c(n & 255) + ')'; }

// ---- static toolbar binding ----
function download(name, blob) { var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000); }
function bindStatic() {
  if (!$('editorPanel') || $('editorPanel').dataset.bound) return; $('editorPanel').dataset.bound = '1';
  $('edAddBoard').addEventListener('click', function () { pushUndo(); E.addBoard(ed()); selected = {}; changed('board added'); });
  $('edDupBoard').addEventListener('click', function () { pushUndo(); E.duplicateBoard(ed(), ed().activeBoardId); changed('board duplicated'); });
  $('edDelBoard').addEventListener('click', function () { pushUndo();
    status(E.deleteBoard(ed(), ed().activeBoardId) ? 'Board deleted' : 'Aakhri board delete nahi hota'); changed(); });
  $('edUndo').addEventListener('click', doUndo); $('edRedo').addEventListener('click', doRedo);
  $('edCopy').addEventListener('click', doCopy); $('edPaste').addEventListener('click', doPaste);
  $('edDuplicate').addEventListener('click', function () { pushUndo();
    var out = E.pasteElements(ed(), E.copyElements(ed(), selIds())); selected = {};
    out.forEach(function (el) { selected[el.id] = true; }); changed('duplicated'); });
  $('edDelete').addEventListener('click', doDelete);
  $('edGroup').addEventListener('click', function () { pushUndo();
    status(E.groupElements(ed(), selIds()) ? 'Grouped — move karne se sab saath chalenge' : 'Group ke liye 2+ select karo (Shift+click)'); changed(); });
  $('edUngroup').addEventListener('click', function () { var el = selEl(); if (el && el.groupId) { pushUndo(); E.ungroup(ed(), el.groupId); } changed('ungrouped'); });
  $('edFront').addEventListener('click', function () { var el = selEl(); if (el) { pushUndo(); E.layerMove(ed(), el.id, 'front'); } changed(); });
  $('edBack').addEventListener('click', function () { var el = selEl(); if (el) { pushUndo(); E.layerMove(ed(), el.id, 'back'); } changed(); });
  document.querySelectorAll('[data-align]').forEach(function (b) { b.addEventListener('click', function () { pushUndo();
    E.alignElements(ed(), selIds(), b.dataset.align); changed('aligned ' + b.dataset.align); }); });
  $('edDistX').addEventListener('click', function () { pushUndo(); E.distributeElements(ed(), selIds(), 'x'); changed('distributed'); });
  ['edGrid', 'edGuides', 'edSnap'].forEach(function (id) { $(id).addEventListener('change', function () {
    var e = ed(); e.grid = $('edGrid').checked; e.guides = $('edGuides').checked; e.snap = $('edSnap').checked; changed(); }); });
  $('edGridSize').addEventListener('change', function () { ed().gridSize = E.clamp($('edGridSize').value, 2, 200); changed(); });
  $('edSaveRevision').addEventListener('click', function () { var n = E.snapshotRevision(ed(), 'Revision ' + new Date().toLocaleTimeString());
    changed('revision saved (' + n + ')'); });
  // exports: GIF / GLB / OBJ (real files)
  $('edExportGif').addEventListener('click', function () { var e = ed(), def = E.editorDef(proj().deptId), board = E.activeBoard(e);
    var frames = [], off = document.createElement('canvas'); off.width = 320; off.height = 213;
    for (var i = 0; i < 8; i++) { drawCanvas(def, e, board, off, i / 8 * Math.PI * 2);
      frames.push(off.getContext('2d').getImageData(0, 0, 320, 213).data); }
    download('studio-animation.gif', new Blob([E.gifEncode(frames, 320, 213, 12)], { type: 'image/gif' }));
    status('GIF export ho gaya (8 frames, asal file).'); });
  function meshTarget() { var el = selEl() || E.activeBoard(ed()).elements[0];
    return el ? { el: el, mesh: E.meshFor(el.type, el.w, el.h) } : null; }
  $('edExportObj').addEventListener('click', function () { var t = meshTarget(); if (!t) return status('Pehle element add karo.');
    download('studio-model.obj', new Blob([E.objExport(t.mesh, t.el.name)], { type: 'text/plain' })); status('OBJ export ho gaya.'); });
  $('edExportGlb').addEventListener('click', function () { var t = meshTarget(); if (!t) return status('Pehle element add karo.');
    download('studio-model.glb', new Blob([E.glbExport(t.mesh, t.el.name, ed().material)], { type: 'model/gltf-binary' })); status('GLB export ho gaya.'); });
  // AI panel (backend only)
  var endpoint = ''; try { endpoint = localStorage.getItem('ucs-ai-endpoint') || ''; } catch (e2) {}
  $('aiEndpoint').value = endpoint;
  $('aiCheck').addEventListener('click', function () { var url = $('aiEndpoint').value.trim();
    try { localStorage.setItem('ucs-ai-endpoint', url); } catch (e2) {}
    $('aiStatus').textContent = E.aiConfigStatus({ endpoint: url }).reason; });
  $('aiSend').addEventListener('click', function () { var url = $('aiEndpoint').value.trim();
    var st = E.aiConfigStatus({ endpoint: url });
    if (!st.ok) { $('aiStatus').textContent = st.reason + ' Fake result nahi dikhaya jayega.'; return; }
    $('aiStatus').textContent = 'Backend ko bhej raha hoon…';
    fetch(url.replace(/\/$/, '') + '/api/ai', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(E.aiRequestBody($('aiKind').value, $('aiPrompt').value, { variations: +$('aiVariations').value })) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (r) { $('aiStatus').textContent = r.ok ? 'Backend jawab: ' + JSON.stringify(r.j).slice(0, 400)
        : 'Backend ne mana kiya: ' + (r.j.error || r.j.reason || 'unknown') + ' — fake result nahi.'; })
      .catch(function () { $('aiStatus').textContent = 'Backend se rabta nahi hua — server chal raha hai? Fake result nahi dikhaya.'; }); });
  bindCanvas(); bindKeys();
}
function doUndo() { if (!undoStack.length) return status('Undo ke liye kuch nahi.');
  redoStack.push(JSON.stringify(ed())); restoreFrom(undoStack.pop()); }
function doRedo() { if (!redoStack.length) return status('Redo ke liye kuch nahi.');
  undoStack.push(JSON.stringify(ed())); restoreFrom(redoStack.pop()); }
function doCopy() { clipboard = E.copyElements(ed(), selIds()); status(clipboard.length + ' element copy hue.'); }
function doPaste() { if (!clipboard.length) return status('Clipboard khaali hai.'); pushUndo();
  var out = E.pasteElements(ed(), clipboard); selected = {};
  out.forEach(function (el) { selected[el.id] = true; }); changed('pasted'); }
function doDelete() { pushUndo(); var n = 0; selIds().forEach(function (id) { if (E.deleteElement(ed(), id)) n++; });
  selected = {}; changed(n + ' deleted'); }
function bindKeys() { document.addEventListener('keydown', function (ev) {
  if ($('view-workspace').hidden) return;
  var tag = (ev.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  var mod = ev.ctrlKey || ev.metaKey, k = ev.key.toLowerCase();
  if (mod && k === 'z' && !ev.shiftKey) { ev.preventDefault(); doUndo(); }
  else if (mod && (k === 'y' || (k === 'z' && ev.shiftKey))) { ev.preventDefault(); doRedo(); }
  else if (mod && k === 'c') { ev.preventDefault(); doCopy(); }
  else if (mod && k === 'v') { ev.preventDefault(); doPaste(); }
  else if (mod && k === 'd') { ev.preventDefault(); $('edDuplicate').click(); }
  else if (mod && k === 's') { ev.preventDefault(); $('saveBtn').click(); }
  else if (k === 'delete' || k === 'backspace') { ev.preventDefault(); doDelete(); }
  else if (k.indexOf('arrow') === 0) { ev.preventDefault(); var step = ev.shiftKey ? 10 : 1;
    var dx = k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0;
    var dy = k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0;
    selIds().forEach(function (id) { E.moveElement(ed(), id, dx, dy); }); changed('moved'); }
}); }
function bindCanvas() { var cv = $('edCanvas'); if (!cv) return;
  function pos(ev) { var r = cv.getBoundingClientRect();
    return { x: (ev.clientX - r.left) / r.width * 1200, y: (ev.clientY - r.top) / r.height * 800 }; }
  cv.addEventListener('pointerdown', function (ev) { var p = pos(ev), e = ed(), board = E.activeBoard(e);
    var hit = null;
    for (var i = board.elements.length - 1; i >= 0; i--) { var el = board.elements[i];
      if (el.visible && p.x >= el.x && p.x <= el.x + el.w && p.y >= el.y && p.y <= el.y + el.h) { hit = el; break; } }
    if (E.editorDef(proj().deptId).mode === '3d' && !hit) { drag = { orbit: true, x: ev.clientX, y: ev.clientY }; return; }
    if (!hit) { selected = {}; render(); return; }
    if (ev.shiftKey) selected[hit.id] = !selected[hit.id];
    else if (!selected[hit.id]) { selected = {}; selected[hit.id] = true; }
    var resize = p.x > hit.x + hit.w - 28 && p.y > hit.y + hit.h - 28;
    pushUndo(); drag = { id: hit.id, x: p.x, y: p.y, resize: resize, moved: false };
    cv.setPointerCapture(ev.pointerId); render(); });
  cv.addEventListener('pointermove', function (ev) { if (!drag) return; var e = ed();
    if (drag.orbit) { e.camera.ry += (ev.clientX - drag.x) * 0.01; e.camera.rx += (ev.clientY - drag.y) * 0.01;
      drag.x = ev.clientX; drag.y = ev.clientY; drawCanvas(E.editorDef(proj().deptId), e, E.activeBoard(e)); return; }
    var p = pos(ev), dx = p.x - drag.x, dy = p.y - drag.y; drag.x = p.x; drag.y = p.y; drag.moved = true;
    if (drag.resize) { var el = E.findEl(e, drag.id); if (el) E.resizeElement(e, el.id, el.w + dx, el.h + dy); }
    else selIds().forEach(function (id) { E.moveElement(e, id, dx, dy); });
    drawCanvas(E.editorDef(proj().deptId), e, E.activeBoard(e)); });
  cv.addEventListener('pointerup', function () { if (drag && (drag.moved || drag.orbit)) changed('edited'); drag = null; });
}
window.UCS_EDITOR = { init: init, mount: mount, render: render };
})();

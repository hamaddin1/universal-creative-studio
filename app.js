'use strict';
var DEPTS = UCS_DATA.DEPARTMENTS, ASSETS = UCS_DATA.ASSETS.slice(), C = UCS_CORE;
var $ = function (id) { return document.getElementById(id); };
var esc = C.escapeHtml;
var LIMITS = { aiimage: 'AI image generation needs an API key + backend (Help & APIs). Yahan prompt/style planning aur local preview hai — fake generated image nahi dikhayi jati.',
  video: 'Phase 2 timeline editor hai (tracks/clips/transitions/GIF export). MP4 render ke liye backend ffmpeg chahiye.',
  '3d': 'Phase 2 3D viewport hai (orbit/material/light) aur GLB/OBJ asal export hota hai. Photoreal render backend/GPU mangta hai.',
  cad: 'Phase 2 precision drawing hai (mm dimensions). Print-ready CAD kernel file ke liye external CAD tool chahiye.',
  mechanical: 'Concept planning hai — asal engineering calculation/safety certification nahi.',
  electrical: 'Concept planning hai — asal circuit simulation/PCB manufacture nahi.',
  arch: 'Visualization concept hai — structural/approved building plan nahi.' };
function deptNotice(id) { return LIMITS[id] || 'Phase 2 specialized editor neeche hai: boards, layers, alignment, autosave, revisions. Account/team/AI backend configuration mangte hain.'; }
var store = { get: function (k, d) { try { var v = localStorage.getItem('ucs-' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set: function (k, v) { try { localStorage.setItem('ucs-' + k, JSON.stringify(v)); return true; } catch (e) { return false; } } };
var state = { dept: DEPTS[0], template: DEPTS[0].templates[0], group: 'All', seed: 1, shape: 'star',
  project: null, history: [], future: [] };
function blankProject(dept, template) { var fields = {}; dept.fields.forEach(function (f) { fields[f.key] = f.options[0]; });
  return { id: C.uniqueId('p'), deptId: dept.id, templateId: template.id, layout: template.layout,
  name: template.name + ' project', title: template.name, subtitle: dept.name, folder: '', font: 'Inter', mood: 'tech',
  palette: C.paletteFromMood('tech', 1), fields: fields, shape: 'star', revisions: [], updated: Date.now() }; }
state.project = blankProject(state.dept, state.template);

// navigation
document.querySelectorAll('nav button').forEach(function (b) { b.addEventListener('click', function () { showView(b.dataset.view); }); });
function showView(v) { ['departments','workspace','projects','assets','account','help'].forEach(function (x) { $('view-' + x).hidden = x !== v; });
  document.querySelectorAll('nav button').forEach(function (b) { b.classList.toggle('active', b.dataset.view === v); });
  if (v === 'projects') renderProjects(); if (v === 'assets') renderAssets(); }

// departments
UCS_DATA.GROUPS.forEach(function (g) { var b = document.createElement('button'); b.textContent = g; b.type = 'button';
  if (g === 'All') b.classList.add('active');
  b.addEventListener('click', function () { state.group = g; document.querySelectorAll('#groupFilters button').forEach(function (x) { x.classList.toggle('active', x === b); }); renderDepts(); });
  $('groupFilters').appendChild(b); });
$('deptSearch').addEventListener('input', renderDepts);
function renderDepts() { var list = C.searchDepartments(DEPTS, $('deptSearch').value, state.group);
  $('deptCount').textContent = list.length + ' of ' + DEPTS.length + ' departments';
  $('deptGrid').innerHTML = list.length ? list.map(function (d) { return '<article class="card"><span class="tag">' + esc(d.group) + '</span><h3>' + esc(d.name) + '</h3>'
    + '<p class="muted">' + d.templates.map(function (t) { return esc(t.name); }).join(' · ') + '</p>'
    + '<p class="muted">Tools: ' + d.tools.map(esc).join(', ') + '</p>'
    + '<button type="button" data-dept="' + esc(d.id) + '">Open workspace</button></article>'; }).join('')
    : '<p class="muted">Koi department nahi mila — search badal kar dekho.</p>';
  $('deptGrid').querySelectorAll('[data-dept]').forEach(function (b) { b.addEventListener('click', function () { openDept(b.dataset.dept); }); }); }
function openDept(id) { state.dept = DEPTS.filter(function (d) { return d.id === id; })[0]; state.template = state.dept.templates[0];
  state.project = blankProject(state.dept, state.template); state.history = []; state.future = [];
  buildWorkspace(); showView('workspace'); }

// workspace
['Inter','Georgia','Verdana','Courier New','Impact','Trebuchet MS'].forEach(function (f) { $('fFont').innerHTML += '<option>' + f + '</option>'; });
Object.keys(C.MOODS).forEach(function (m) { $('fMood').innerHTML += '<option>' + m + '</option>'; });
function buildWorkspace() { var d = state.dept, p = state.project;
  $('wsTitle').textContent = d.name + ' workspace';
  $('wsTutorial').textContent = 'Tutorial: ' + d.tutorial;
  if ($('deptNotice')) $('deptNotice').textContent = deptNotice(d.id);
  p.palette = C.validPalette(p.palette); d.fields.forEach(function (f) { if (f.options.indexOf(p.fields[f.key]) < 0) p.fields[f.key] = f.options[0]; });
  $('templateList').innerHTML = d.templates.map(function (t) { return '<button type="button" data-t="' + esc(t.id) + '"' + (t.id === state.template.id ? ' class="active"' : '') + '>' + esc(t.name) + '</button>'; }).join('');
  $('templateList').querySelectorAll('[data-t]').forEach(function (b) { b.addEventListener('click', function () {
    state.template = d.templates.filter(function (t) { return t.id === b.dataset.t; })[0];
    pushHistory(); p.templateId = state.template.id; p.layout = state.template.layout; p.title = state.template.name; syncForm(); draw(); buildWorkspace(); }); });
  $('toolList').innerHTML = d.tools.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('');
  $('deptFields').innerHTML = d.fields.map(function (f) { return '<label>' + esc(f.label) + '<select data-field="' + esc(f.key) + '">'
    + f.options.map(function (o) { return '<option' + (p.fields[f.key] === o ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') + '</select></label>'; }).join('');
  $('deptFields').querySelectorAll('[data-field]').forEach(function (s) { s.addEventListener('change', function () { pushHistory(); p.fields[s.dataset.field] = s.value; draw(); }); });
  syncForm(); draw(); if (window.UCS_EDITOR && UCS_EDITOR.mount) UCS_EDITOR.mount(); }
function syncForm() { var p = state.project; $('fName').value = p.name; $('fTitle').value = p.title; $('fSubtitle').value = p.subtitle;
  $('fFolder').value = p.folder || ''; $('fFont').value = p.font; $('fMood').value = p.mood; }
['fName','fTitle','fSubtitle','fFolder'].forEach(function (id) { $(id).addEventListener('input', function () {
  state.project[{ fName: 'name', fTitle: 'title', fSubtitle: 'subtitle', fFolder: 'folder' }[id]] = $(id).value; draw(); }); });
$('fFont').addEventListener('change', function () { pushHistory(); state.project.font = $('fFont').value; draw(); });
$('fMood').addEventListener('change', function () { pushHistory(); state.project.mood = $('fMood').value;
  state.project.palette = C.paletteFromMood(state.project.mood, state.seed); draw(); });
function pushHistory() { state.history.push(JSON.stringify(state.project)); if (state.history.length > 40) state.history.shift(); state.future = []; }
function syncDeptFromProject() { var p = state.project;
  state.dept = DEPTS.filter(function (d) { return d.id === p.deptId; })[0] || DEPTS[0];
  state.template = state.dept.templates.filter(function (t) { return t.id === p.templateId; })[0] || state.dept.templates[0]; }
$('undoBtn').addEventListener('click', function () { if (!state.history.length) { $('saveStatus').textContent = 'Undo ke liye kuch nahi.'; return; } state.future.push(JSON.stringify(state.project));
  state.project = C.normalizeProject(JSON.parse(state.history.pop())); syncDeptFromProject(); buildWorkspace(); });
$('redoBtn').addEventListener('click', function () { if (!state.future.length) { $('saveStatus').textContent = 'Redo ke liye kuch nahi.'; return; } state.history.push(JSON.stringify(state.project));
  state.project = C.normalizeProject(JSON.parse(state.future.pop())); syncDeptFromProject(); buildWorkspace(); });
$('paletteBtn').addEventListener('click', function () { pushHistory(); state.seed++;
  state.project.palette = C.paletteFromMood(state.project.mood, state.seed); draw(); });
$('variationBtn').addEventListener('click', function () { pushHistory(); state.seed += 3;
  var layouts = ['hero','split','grid']; state.project.layout = layouts[(layouts.indexOf(state.project.layout) + 1) % 3];
  state.project.palette = C.paletteFromMood(state.project.mood, state.seed); draw(); });
$('promptBtn').addEventListener('click', function () { if (!$('promptInput').value.trim()) { $('saveStatus').textContent = 'Pehle description likho.'; return; } var r = C.parsePrompt($('promptInput').value); pushHistory();
  state.project.mood = r.mood; state.project.layout = r.layout; state.project.palette = r.palette; syncForm(); draw(); });
$('imageFile').addEventListener('change', function () { var f = $('imageFile').files[0]; if (!f) return;
  if (f.type.indexOf('image/') !== 0) { $('saveStatus').textContent = 'Sirf image file chalegi.'; return; }
  if (f.size > 10 * 1024 * 1024) { $('saveStatus').textContent = 'Image 10MB se bari hai.'; return; }
  var img = new Image(); img.onerror = function () { $('saveStatus').textContent = 'Image parhi nahi gayi — doosri file try karo.'; URL.revokeObjectURL(img.src); };
  img.onload = function () { var cv = document.createElement('canvas'); cv.width = cv.height = 40;
    var cx = cv.getContext('2d'); cx.drawImage(img, 0, 0, 40, 40); var data = cx.getImageData(0, 0, 40, 40).data, buckets = {};
    for (var i = 0; i < data.length; i += 16) { var key = [data[i] >> 5, data[i + 1] >> 5, data[i + 2] >> 5].join(','); buckets[key] = (buckets[key] || 0) + 1; }
    var top = Object.keys(buckets).sort(function (a, b) { return buckets[b] - buckets[a]; }).slice(0, 5)
      .map(function (k) { return '#' + k.split(',').map(function (v) { var s = (v * 32 + 16).toString(16); return s.length < 2 ? '0' + s : s; }).join(''); });
    while (top.length < 5) top.push('#eeeeee'); pushHistory(); state.project.palette = top; draw();
    $('saveStatus').textContent = 'Colours extracted from your image (locally).'; URL.revokeObjectURL(img.src); };
  img.src = URL.createObjectURL(f); });

// drawing — motif varies per department
function draw() { var p = state.project, cv = $('preview'), x = cv.getContext('2d'), W = 1200, H = 800, pal = p.palette;
  x.fillStyle = pal[3]; x.fillRect(0, 0, W, H);
  if (p.layout === 'split') { x.fillStyle = pal[0]; x.fillRect(0, 0, 520, H); }
  else if (p.layout === 'grid') { for (var i = 0; i < 4; i++) for (var j = 0; j < 3; j++) { x.fillStyle = [pal[0], pal[1], pal[2]][(i + j) % 3]; x.globalAlpha = 0.25; x.fillRect(40 + i * 285, 40 + j * 250, 250, 215); } x.globalAlpha = 1; }
  else { x.fillStyle = pal[0]; x.fillRect(0, 0, W, 190); }
  drawMotif(x, state.dept.motif, pal);
  drawShape(x, p.shape, 1020, 610, 90, pal[1], pal[3]);
  x.fillStyle = pal[4]; x.font = 'bold 68px ' + p.font; wrapText(x, p.title || 'Untitled', 80, p.layout === 'split' ? 300 : 330, 820, 78);
  x.font = '34px ' + p.font; wrapText(x, p.subtitle || '', 80, 500, 800, 42);
  var fieldText = state.dept.fields.map(function (f) { return f.label + ': ' + (p.fields[f.key] || f.options[0]); }).join('  ·  ');
  x.font = '26px ' + p.font; x.fillStyle = pal[2]; x.fillText(fieldText, 80, 720);
  $('paletteRow').innerHTML = pal.map(function (c) { return '<button type="button" class="swatch" data-color="' + esc(c) + '" title="Copy ' + esc(c) + '" aria-label="Copy colour ' + esc(c) + '" style="background:' + esc(c) + '"></button>'; }).join('');
  $('paletteRow').querySelectorAll('[data-color]').forEach(function (b) { b.addEventListener('click', function () {
    if (navigator.clipboard) navigator.clipboard.writeText(b.dataset.color);
    $('saveStatus').textContent = 'Colour copy: ' + b.dataset.color; }); });
  var q = C.qualityReport(p), brand = C.brandCheck(p, store.get('brand', null));
  $('qualityBox').innerHTML = '<strong>Design quality: ' + q.score + '/100</strong> · contrast ' + q.contrast + ':1'
    + (q.issues.length ? '<ul>' + q.issues.map(function (i) { return '<li>' + esc(i) + '</li>'; }).join('') + '</ul>' : '<p>Checks pass.</p>')
    + '<p class="muted">Brand: ' + esc(brand.notes.join('; ')) + '</p>';
  $('suggestions').innerHTML = suggestions(p, q).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join(''); }
function suggestions(p, q) { var s = []; if (q.score < 80) s.push('Quality issues theek karo, phir export karo.');
  s.push(state.dept.tutorial); s.push('Variation try karo — layout aur palette dono badalte hain.');
  if (p.layout === 'hero') s.push('Split layout ' + state.dept.name + ' ke liye strong lag sakta hai.'); return s; }
function wrapText(x, text, px, py, maxW, lh) { var words = String(text).split(/\s+/).filter(Boolean), line = '', y = py;
  words.forEach(function (w) { while (x.measureText(w).width > maxW && w.length > 1) { var cut = w.length - 1;
      while (cut > 1 && x.measureText(w.slice(0, cut)).width > maxW) cut--;
      if (line) { x.fillText(line.trim(), px, y); y += lh; line = ''; }
      x.fillText(w.slice(0, cut), px, y); y += lh; w = w.slice(cut); }
    if (x.measureText(line + w).width > maxW && line) { x.fillText(line.trim(), px, y); y += lh; line = ''; } line += w + ' '; });
  if (line.trim()) x.fillText(line.trim(), px, y); }
function drawMotif(x, motif, pal) { x.save(); x.globalAlpha = 0.9; x.fillStyle = pal[1]; x.strokeStyle = pal[2]; x.lineWidth = 8;
  var cx = 950, cy = 300;
  if (motif === 'phone') { x.strokeRect(cx - 70, cy - 140, 140, 280); x.fillRect(cx - 45, cy - 105, 90, 160); }
  else if (motif === 'browser' || motif === 'ui' || motif === 'slides' || motif === 'video') { x.strokeRect(cx - 170, cy - 110, 340, 220); x.fillRect(cx - 170, cy - 110, 340, 42); }
  else if (motif === 'car') { x.beginPath(); x.moveTo(cx - 190, cy + 60); x.lineTo(cx - 110, cy - 30); x.lineTo(cx + 90, cy - 30); x.lineTo(cx + 190, cy + 60); x.closePath(); x.fill();
    x.fillStyle = pal[4]; [-110, 110].forEach(function (o) { x.beginPath(); x.arc(cx + o, cy + 70, 38, 0, 7); x.fill(); }); }
  else if (motif === 'building' || motif === 'room' || motif === 'plan' || motif === 'event') { x.fillRect(cx - 120, cy - 170, 240, 340);
    x.fillStyle = pal[3]; for (var i = 0; i < 3; i++) for (var j = 0; j < 4; j++) x.fillRect(cx - 90 + i * 70, cy - 140 + j * 80, 42, 48); }
  else if (motif === 'chart') { [90, 160, 120, 210].forEach(function (h, i) { x.fillStyle = [pal[0], pal[1], pal[2], pal[0]][i]; x.fillRect(cx - 180 + i * 95, cy + 140 - h, 62, h); }); }
  else if (motif === 'pattern' || motif === 'garden') { for (var a = 0; a < 4; a++) for (var b = 0; b < 4; b++) { x.beginPath(); x.arc(cx - 150 + a * 100, cy - 150 + b * 100, 30, 0, 7); x.fill(); } }
  else if (motif === 'type' || motif === 'logo' || motif === 'book') { x.fillStyle = pal[0]; x.font = 'bold 220px Georgia'; x.fillText(motif === 'type' ? 'Aa' : 'U', cx - 130, cy + 80); }
  else if (motif === 'gear' || motif === 'circuit' || motif === 'cad') { x.beginPath(); x.arc(cx, cy, 110, 0, 7); x.stroke(); x.beginPath(); x.arc(cx, cy, 45, 0, 7); x.fill();
    for (var k = 0; k < 8; k++) { var t = k * Math.PI / 4; x.beginPath(); x.moveTo(cx + Math.cos(t) * 110, cy + Math.sin(t) * 110); x.lineTo(cx + Math.cos(t) * 160, cy + Math.sin(t) * 160); x.stroke(); } }
  else if (motif === 'garment') { x.beginPath(); x.moveTo(cx - 60, cy - 150); x.lineTo(cx + 60, cy - 150); x.lineTo(cx + 130, cy - 40); x.lineTo(cx + 70, cy - 10); x.lineTo(cx + 70, cy + 160); x.lineTo(cx - 70, cy + 160); x.lineTo(cx - 70, cy - 10); x.lineTo(cx - 130, cy - 40); x.closePath(); x.fill(); }
  else if (motif === 'game' || motif === 'vr') { x.strokeRect(cx - 180, cy - 80, 360, 160); x.beginPath(); x.arc(cx - 100, cy, 34, 0, 7); x.fill(); x.fillRect(cx + 70, cy - 14, 90, 28); x.fillRect(cx + 101, cy - 45, 28, 90); }
  else if (motif === 'poster' || motif === 'ad' || motif === 'social') { x.strokeRect(cx - 130, cy - 180, 260, 360); x.fillRect(cx - 130, cy - 180, 260, 90); x.fillStyle = pal[2]; x.fillRect(cx - 90, cy - 40, 180, 26); x.fillRect(cx - 90, cy + 20, 140, 26); }
  else if (motif === 'cube' || motif === 'product' || motif === 'box') { x.beginPath(); x.moveTo(cx, cy - 150); x.lineTo(cx + 140, cy - 75); x.lineTo(cx + 140, cy + 90); x.lineTo(cx, cy + 165); x.lineTo(cx - 140, cy + 90); x.lineTo(cx - 140, cy - 75); x.closePath(); x.fill();
    x.strokeStyle = pal[3]; x.beginPath(); x.moveTo(cx - 140, cy - 75); x.lineTo(cx, cy); x.lineTo(cx + 140, cy - 75); x.moveTo(cx, cy); x.lineTo(cx, cy + 165); x.stroke(); }
  else if (motif === 'gem') { x.beginPath(); x.moveTo(cx - 140, cy - 80); x.lineTo(cx + 140, cy - 80); x.lineTo(cx, cy + 160); x.closePath(); x.fill();
    x.strokeStyle = pal[3]; x.beginPath(); x.moveTo(cx - 140, cy - 80); x.lineTo(cx - 45, cy - 150); x.lineTo(cx + 45, cy - 150); x.lineTo(cx + 140, cy - 80); x.moveTo(cx - 45, cy - 150); x.lineTo(cx, cy + 160); x.moveTo(cx + 45, cy - 150); x.lineTo(cx, cy + 160); x.stroke(); }
  else if (motif === 'camera') { x.strokeRect(cx - 180, cy - 110, 360, 220); x.beginPath(); x.arc(cx, cy, 75, 0, 7); x.stroke(); x.beginPath(); x.arc(cx, cy, 38, 0, 7); x.fill(); x.fillRect(cx - 70, cy - 150, 140, 42); }
  else if (motif === 'art' || motif === 'sparkle') { drawShape(x, 'star', cx, cy, 150, pal[1], pal[3]); drawShape(x, 'star', cx + 150, cy - 130, 55, pal[2], pal[3]); }
  else if (motif === 'character') { x.beginPath(); x.arc(cx, cy - 70, 95, 0, 7); x.fill(); x.beginPath(); x.arc(cx, cy + 150, 120, Math.PI, 0); x.fill();
    x.fillStyle = pal[4]; [-35, 35].forEach(function (o) { x.beginPath(); x.arc(cx + o, cy - 90, 12, 0, 7); x.fill(); }); }
  else if (motif === 'chair') { x.fillRect(cx - 110, cy - 180, 44, 220); x.fillRect(cx - 110, cy + 20, 230, 42); x.fillRect(cx - 100, cy + 62, 34, 130); x.fillRect(cx + 76, cy + 62, 34, 130); }
  else if (motif === 'sound') { [50, 110, 170, 90, 140, 70, 120].forEach(function (h, i) { x.fillStyle = [pal[0], pal[1], pal[2]][i % 3]; x.fillRect(cx - 180 + i * 55, cy - h / 2, 34, h); }); }
  else { x.beginPath(); x.arc(cx, cy, 130, 0, 7); x.fill(); x.fillStyle = pal[2]; x.beginPath(); x.arc(cx + 70, cy - 70, 70, 0, 7); x.fill(); }
  x.restore(); }
function drawShape(x, shape, cx, cy, r, color, bg) { x.save(); x.fillStyle = color; x.strokeStyle = color; x.lineWidth = 10; x.beginPath();
  if (shape === 'heart') { x.moveTo(cx, cy + r * 0.8); x.bezierCurveTo(cx - r * 1.4, cy - r * 0.2, cx - r * 0.6, cy - r * 1.2, cx, cy - r * 0.4);
    x.bezierCurveTo(cx + r * 0.6, cy - r * 1.2, cx + r * 1.4, cy - r * 0.2, cx, cy + r * 0.8); }
  else if (shape === 'bolt') { x.moveTo(cx + 20, cy - r); x.lineTo(cx - 45, cy + 10); x.lineTo(cx, cy + 10); x.lineTo(cx - 20, cy + r); x.lineTo(cx + 50, cy - 15); x.lineTo(cx + 5, cy - 15); x.closePath(); }
  else if (shape === 'triangle') { x.moveTo(cx, cy - r); x.lineTo(cx + r, cy + r); x.lineTo(cx - r, cy + r); x.closePath(); }
  else if (shape === 'diamond') { x.moveTo(cx, cy - r); x.lineTo(cx + r * 0.7, cy); x.lineTo(cx, cy + r); x.lineTo(cx - r * 0.7, cy); x.closePath(); }
  else if (shape === 'moon') { x.arc(cx, cy, r, 0, 7); x.fill(); x.fillStyle = bg || '#ffffff'; x.beginPath(); x.arc(cx + r * 0.45, cy - r * 0.3, r * 0.8, 0, 7); x.fill(); x.restore(); return; }
  else if (shape === 'circle') { x.arc(cx, cy, r, 0, 7); }
  else if (shape === 'sun') { x.arc(cx, cy, r * 0.55, 0, 7); x.fill(); for (var si = 0; si < 8; si++) { var st = si * Math.PI / 4;
      x.beginPath(); x.moveTo(cx + Math.cos(st) * r * 0.7, cy + Math.sin(st) * r * 0.7); x.lineTo(cx + Math.cos(st) * r, cy + Math.sin(st) * r); x.stroke(); } x.restore(); return; }
  else if (shape === 'leaf') { x.moveTo(cx - r * 0.7, cy + r * 0.7); x.bezierCurveTo(cx - r * 0.7, cy - r * 0.6, cx + r * 0.4, cy - r, cx + r * 0.8, cy - r * 0.8);
    x.bezierCurveTo(cx + r * 0.7, cy + r * 0.5, cx - r * 0.1, cy + r * 0.8, cx - r * 0.7, cy + r * 0.7); }
  else if (shape === 'wave') { x.moveTo(cx - r, cy); for (var wi = 0; wi < 4; wi++) x.quadraticCurveTo(cx - r + (wi * 2 + 1) * r / 4, cy - r * 0.7, cx - r + (wi + 1) * r / 2, cy);
    x.lineWidth = 16; x.stroke(); x.restore(); return; }
  else if (shape === 'arrow') { x.moveTo(cx - r, cy - r * 0.3); x.lineTo(cx + r * 0.3, cy - r * 0.3); x.lineTo(cx + r * 0.3, cy - r * 0.8);
    x.lineTo(cx + r, cy); x.lineTo(cx + r * 0.3, cy + r * 0.8); x.lineTo(cx + r * 0.3, cy + r * 0.3); x.lineTo(cx - r, cy + r * 0.3); x.closePath(); }
  else if (shape === 'check') { x.moveTo(cx - r * 0.8, cy); x.lineTo(cx - r * 0.2, cy + r * 0.6); x.lineTo(cx + r * 0.8, cy - r * 0.7);
    x.lineWidth = 22; x.lineCap = 'round'; x.stroke(); x.restore(); return; }
  else if (shape === 'dots' || shape === 'confetti' || shape.indexOf('texture') === 0) {
    for (var di = 0; di < 4; di++) for (var dj = 0; dj < 4; dj++) { x.beginPath();
      x.arc(cx - r + di * r * 2 / 3, cy - r + dj * r * 2 / 3, shape === 'dots' ? 16 : 12, 0, 7); x.fill(); } x.restore(); return; }
  else if (shape === 'stripes' || shape === 'zigzag') { for (var zi = -2; zi < 3; zi++) { x.beginPath();
      if (shape === 'stripes') { x.moveTo(cx - r, cy + zi * r / 2.5); x.lineTo(cx + r, cy + zi * r / 2.5); }
      else { x.moveTo(cx - r, cy + zi * r / 2.5); x.lineTo(cx - r / 2, cy + zi * r / 2.5 - 30); x.lineTo(cx, cy + zi * r / 2.5);
        x.lineTo(cx + r / 2, cy + zi * r / 2.5 - 30); x.lineTo(cx + r, cy + zi * r / 2.5); } x.stroke(); } x.restore(); return; }
  else if (shape === 'grid' || shape === 'rings') { for (var gi = 1; gi < 4; gi++) { x.beginPath();
      if (shape === 'rings') x.arc(cx, cy, r * gi / 3, 0, 7); else x.strokeRect(cx - r * gi / 3, cy - r * gi / 3, r * 2 * gi / 3, r * 2 * gi / 3);
      x.stroke(); } x.restore(); return; }
  else { for (var i = 0; i < 10; i++) { var t = i * Math.PI / 5 - Math.PI / 2, rad = i % 2 ? r * 0.45 : r;
    var px = cx + Math.cos(t) * rad, py = cy + Math.sin(t) * rad; i ? x.lineTo(px, py) : x.moveTo(px, py); } x.closePath(); }
  x.fill(); x.restore(); }

// projects
function projects() { var raw = store.get('projects', []); if (!Array.isArray(raw)) return [];
  return raw.map(C.normalizeProject).filter(Boolean); }
function updateProjCount() { $('projCount').textContent = '(' + projects().length + ')'; }
$('saveBtn').addEventListener('click', function () { var p = state.project; p.updated = Date.now();
  var snap = JSON.parse(JSON.stringify(p)); delete snap.revisions;
  p.revisions = (p.revisions || []).concat([{ at: p.updated, title: p.title, palette: p.palette.slice(), snapshot: snap }]).slice(-10);
  var list = projects(), i = list.findIndex(function (x) { return x.id === p.id; });
  if (i >= 0) list[i] = JSON.parse(JSON.stringify(p)); else list.push(JSON.parse(JSON.stringify(p)));
  $('saveStatus').textContent = store.set('projects', list) ? 'Saved on this device ✓ (' + list.length + ' projects)' : 'Save failed — storage full?';
  updateProjCount(); });
$('brandBtn').addEventListener('click', function () { var ok = store.set('brand', { palette: state.project.palette, font: state.project.font });
  $('saveStatus').textContent = ok ? 'Brand palette set. Quality box ab brand check dikhayega.' : 'Brand save failed — storage full?'; draw(); });
$('projSearch').addEventListener('input', renderProjects);
function renderProjects() { var q = $('projSearch').value.toLowerCase(), list = projects().filter(function (p) {
    return !q || (p.name + ' ' + (p.folder || '')).toLowerCase().indexOf(q) >= 0; });
  $('noProjects').hidden = list.length > 0;
  $('noProjects').textContent = q ? 'Search se koi project nahi mila.' : 'No projects yet. Open a department and save your first design.';
  $('projectList').innerHTML = list.map(function (p) { var d = DEPTS.filter(function (x) { return x.id === p.deptId; })[0];
    return '<article class="card"><span class="tag">' + esc(d ? d.name : p.deptId) + '</span><h3>' + esc(p.name) + '</h3>'
    + '<p class="muted">Folder: ' + esc(p.folder || '—') + ' · Revisions: ' + (p.revisions || []).length + '</p>'
    + '<div class="palette">' + p.palette.map(function (c) { return '<span style="background:' + esc(c) + '"></span>'; }).join('') + '</div>'
    + '<div class="row"><button data-open="' + esc(p.id) + '" type="button">Open</button><button data-dup="' + esc(p.id) + '" type="button">Duplicate</button>'
    + '<button data-ren="' + esc(p.id) + '" type="button">Rename</button>'
    + ((p.revisions || []).length > 1 ? '<button data-rev="' + esc(p.id) + '" type="button">Restore previous revision</button>' : '')
    + '<button data-del="' + esc(p.id) + '" type="button">Delete</button></div></article>'; }).join('');
  function act(attr, fn) { $('projectList').querySelectorAll('[' + attr + ']').forEach(function (b) { b.addEventListener('click', function () { fn(b.getAttribute(attr)); }); }); }
  act('data-open', function (id) { var p = projects().filter(function (x) { return x.id === id; })[0]; if (!p) return;
    state.project = C.normalizeProject(JSON.parse(JSON.stringify(p))); state.history = []; state.future = [];
    syncDeptFromProject(); buildWorkspace(); showView('workspace'); });
  act('data-rev', function (id) { var list = projects(), p = list.filter(function (x) { return x.id === id; })[0];
    var revs = p.revisions || [], prev = revs[revs.length - 2]; if (!prev) return;
    if (prev.snapshot) { var restored = C.normalizeProject(prev.snapshot); restored.id = p.id; restored.revisions = revs; list[list.indexOf(p)] = restored; }
    else { p.title = prev.title || p.title; p.palette = C.validPalette(prev.palette); }
    store.set('projects', list); renderProjects(); });
  act('data-dup', function (id) { var list = projects(); list.push(C.duplicateProject(list.filter(function (x) { return x.id === id; })[0], Date.now()));
    store.set('projects', list); updateProjCount(); renderProjects(); });
  act('data-ren', function (id) { var list = projects(), p = list.filter(function (x) { return x.id === id; })[0];
    var n = prompt('New name', p.name); if (n && n.trim()) { p.name = n.trim().slice(0, 200); store.set('projects', list); renderProjects(); } });
  act('data-del', function (id) { if (confirm('Delete this project?')) { store.set('projects', projects().filter(function (x) { return x.id !== id; })); updateProjCount(); renderProjects(); } }); }

// assets
var favs = store.get('favs', []), userAssets = store.get('userAssets', []);
$('assetSearch').addEventListener('input', renderAssets); $('assetKind').addEventListener('change', renderAssets);
$('assetUpload').addEventListener('change', function () { var f = $('assetUpload').files[0]; if (!f) return;
  if (f.type.indexOf('image/') !== 0) { alert('Sirf image asset chalega.'); return; }
  if (f.size > 2 * 1024 * 1024) { alert('Asset 2MB se bara hai — chhoti image use karo.'); return; }
  var r = new FileReader(); r.onerror = function () { alert('Asset parha nahi gaya.'); };
  r.onload = function () { var item = { id: C.uniqueId('u'), kind: 'Uploads', name: f.name.slice(0, 200), img: r.result, license: 'Your upload' };
    userAssets.push(item);
    if (!store.set('userAssets', userAssets)) { userAssets = userAssets.filter(function (a) { return a.id !== item.id; }); alert('Storage full — asset not saved.'); }
    renderAssets(); }; r.readAsDataURL(f); });
function renderAssets() { var q = $('assetSearch').value.toLowerCase(), kind = $('assetKind').value;
  var all = ASSETS.concat(userAssets).filter(function (a) { return (kind === 'All' || a.kind === kind || (kind === 'Favorites' && favs.indexOf(a.id) >= 0))
    && (!q || a.name.toLowerCase().indexOf(q) >= 0); });
  $('assetGrid').innerHTML = all.length ? all.map(function (a) { return '<article class="card"><div class="asset-shape">'
    + (a.img && /^data:image\//.test(a.img) ? '<img alt="' + esc(a.name) + '" src="' + esc(a.img) + '" style="max-width:100%;max-height:90px">' : a.font ? '<span style="font-family:' + esc(a.font) + '">Aa</span>' : '◆')
    + '</div><h3>' + esc(a.name) + '</h3><p class="muted">' + esc(a.kind) + ' · ' + esc(a.license) + '</p>'
    + '<div class="row"><button data-fav="' + esc(a.id) + '" type="button">' + (favs.indexOf(a.id) >= 0 ? '★ Favorite' : '☆ Favorite') + '</button>'
    + (a.shape ? '<button data-use="' + esc(a.shape) + '" type="button">Use shape</button>' : '')
    + (a.font ? '<button data-font="' + esc(a.font) + '" type="button">Use font</button>' : '') + '</div></article>'; }).join('')
    : '<p class="muted">Koi asset nahi mila.</p>';
  $('assetGrid').querySelectorAll('[data-fav]').forEach(function (b) { b.addEventListener('click', function () { var id = b.dataset.fav;
    favs = favs.indexOf(id) >= 0 ? favs.filter(function (x) { return x !== id; }) : favs.concat(id); store.set('favs', favs); renderAssets(); }); });
  $('assetGrid').querySelectorAll('[data-use]').forEach(function (b) { b.addEventListener('click', function () {
    pushHistory(); state.project.shape = b.dataset.use; buildWorkspace(); showView('workspace'); }); });
  $('assetGrid').querySelectorAll('[data-font]').forEach(function (b) { b.addEventListener('click', function () {
    pushHistory(); state.project.font = b.dataset.font; buildWorkspace(); showView('workspace'); }); }); }
$('quickAssets').innerHTML = ['star','heart','bolt','diamond','triangle','moon'].map(function (s) {
  return '<button type="button" data-shape="' + s + '">' + s + '</button>'; }).join('');
$('quickAssets').querySelectorAll('[data-shape]').forEach(function (b) { b.addEventListener('click', function () {
  pushHistory(); state.project.shape = b.dataset.shape; draw(); }); });

// export
function download(name, blob) { var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000); }
$('exportRow').querySelectorAll('[data-export]').forEach(function (b) { b.addEventListener('click', function () {
  var kind = b.dataset.export, p = state.project, base = (p.name || 'design').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'design';
  if (kind === 'svg') return download(base + '.svg', new Blob([C.svgExport(p)], { type: 'image/svg+xml' }));
  if (kind === 'json') return download(base + '.json', new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' }));
  if (kind === 'html') { var pal = C.validPalette(p.palette);
    return download(base + '.html', new Blob(['<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + esc(p.title)
    + '</title></head><body style="font-family:' + esc(p.font) + ';background:' + pal[3] + ';color:' + pal[4]
    + ';padding:40px"><h1>' + esc(p.title) + '</h1><p>' + esc(p.subtitle) + '</p></body></html>'], { type: 'text/html' })); }
  if (kind === 'pdf') { $('preview').toBlob(function (blob) { if (!blob) { alert('PDF export failed is browser mein.'); return; }
      blob.arrayBuffer().then(function (buf) {
      download(base + '.pdf', new Blob([makePdf(new Uint8Array(buf))], { type: 'application/pdf' })); }); }, 'image/jpeg', 0.92); return; }
  var wantType = 'image/' + (kind === 'jpg' ? 'jpeg' : kind);
  $('preview').toBlob(function (blob) { if (blob && blob.type === wantType) download(base + '.' + kind, blob);
      else alert(kind.toUpperCase() + ' export is browser mein supported nahi — PNG try karo.'); }, wantType, 0.92); }); });
function makePdf(jpeg) { var enc = new TextEncoder(), parts = [], offsets = [], len = 0;
  function add(s) { var b = typeof s === 'string' ? enc.encode(s) : s; parts.push(b); len += b.length; }
  add('%PDF-1.4\n'); var objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1200 800] /Resources << /XObject << /Im 4 0 R >> >> /Contents 5 0 R >>'];
  objs.forEach(function (o, i) { offsets.push(len); add((i + 1) + ' 0 obj\n' + o + '\nendobj\n'); });
  offsets.push(len); add('4 0 obj\n<< /Type /XObject /Subtype /Image /Width 1200 /Height 800 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpeg.length + ' >>\nstream\n');
  add(jpeg); add('\nendstream\nendobj\n');
  var content = 'q 1200 0 0 800 0 0 cm /Im Do Q'; offsets.push(len);
  add('5 0 obj\n<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream\nendobj\n');
  var xref = len; add('xref\n0 6\n0000000000 65535 f \n');
  offsets.forEach(function (o) { add(String(o).padStart(10, '0') + ' 00000 n \n'); });
  add('trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF');
  var out = new Uint8Array(len), pos = 0; parts.forEach(function (b) { out.set(b, pos); pos += b.length; }); return out; }

// profile + backup/restore
$('profileName').value = store.get('profile', '');
$('profileName').addEventListener('change', function () { store.set('profile', $('profileName').value); });
$('backupBtn').addEventListener('click', function () { download('ucs-backup.json', new Blob([JSON.stringify(
  { version: 1, projects: projects(), brand: store.get('brand', null), favs: favs, userAssets: userAssets,
    profile: store.get('profile', '') }, null, 2)], { type: 'application/json' })); });
$('restoreFile').addEventListener('change', function () { var f = $('restoreFile').files[0]; if (!f) return;
  if (f.size > 20 * 1024 * 1024) { alert('Restore file 20MB se bari hai.'); return; }
  f.text().then(function (t) { try { var d = JSON.parse(t);
    if (!d || typeof d !== 'object' || !Array.isArray(d.projects)) throw new Error('shape');
    var clean = d.projects.map(C.normalizeProject).filter(Boolean);
    if (!store.set('projects', clean)) throw new Error('storage');
    if (d.brand && C.validPalette(d.brand.palette)) store.set('brand', { palette: C.validPalette(d.brand.palette), font: String(d.brand.font || 'Inter') });
    if (Array.isArray(d.favs)) { favs = d.favs.filter(function (x) { return typeof x === 'string'; }); store.set('favs', favs); }
    if (Array.isArray(d.userAssets)) { userAssets = d.userAssets.filter(function (a) { return a && /^data:image\//.test(a.img || ''); })
      .map(function (a) { return { id: String(a.id || C.uniqueId('u')), kind: 'Uploads', name: String(a.name || 'Upload').slice(0, 200), img: a.img, license: 'Your upload' }; });
      store.set('userAssets', userAssets); }
    if (typeof d.profile === 'string') { store.set('profile', d.profile.slice(0, 200)); $('profileName').value = d.profile.slice(0, 200); }
    updateProjCount(); alert('Restore ho gaya: ' + clean.length + ' projects.'); renderProjects(); renderAssets(); }
    catch (e) { alert('Restore failed — file sahi backup JSON nahi.'); } }); });

updateProjCount();
renderDepts(); buildWorkspace();
if (window.UCS_EDITOR) { UCS_EDITOR.init({ getProject: function () { return state.project; },
  getDept: function () { return state.dept; } }); UCS_EDITOR.mount(); }

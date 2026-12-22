// Phase 2 professional engine — pure logic, browser + Node (QA tested).
// No API keys, no fake AI: AI calls go browser -> your backend -> provider.
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.UCS_ENGINE = factory(); })(typeof self !== 'undefined' ? self : this, function () {
'use strict';
var uidC = 0;
function uid(p) { return (p || 'e') + Date.now().toString(36) + '-' + (++uidC) + '-' + Math.floor(Math.random() * 1e6).toString(36); }
function clamp(v, a, b) { v = +v; if (!isFinite(v)) v = a; return Math.max(a, Math.min(b, v)); }
function clone(o) { return JSON.parse(JSON.stringify(o)); }

// ---- specialized editor definitions for all 35 departments ----
function D(board, boards, elements, controls, mode) { return { board: board, boards: boards, elements: elements, controls: controls, mode: mode || 'canvas' }; }
var DEPT_EDITORS = {
  web: D('Page', ['Home', 'About', 'Contact'], ['Header', 'Hero', 'Section', 'Footer', 'Button', 'Image', 'Text'], ['Breakpoint: Desktop/Tablet/Mobile', 'Component library', 'Header/Footer editor'], 'web'),
  fashion: D('Board', ['Garment Front', 'Garment Back', 'Tech Sheet'], ['Silhouette', 'Fabric Swatch', 'Pattern Tile', 'Stitch Line', 'Label', 'Text'], ['Fabric', 'Colourway', 'Size run'], 'fashion'),
  mobile: D('Screen', ['Home Screen', 'Detail Screen', 'Settings'], ['Status Bar', 'Card', 'Button', 'Tab Bar', 'Image', 'Text'], ['Device: Phone/Tablet', 'Screen navigation links', 'Component properties'], 'app'),
  game: D('Board', ['Level Layout', 'Character', 'HUD'], ['Platform', 'Enemy', 'Collectible', 'Health Bar', 'Minimap', 'Text'], ['Grid snap', 'HUD safe area', 'Asset groups'], 'game'),
  graphic: D('Artboard', ['Artboard 1'], ['Text', 'Rectangle', 'Circle', 'Path', 'Image', 'Line'], ['Layers', 'Crop', 'Print bleed'], 'graphic'),
  '3d': D('Scene', ['Scene 1'], ['Cube', 'Prism', 'Cylinder'], ['Material colour', 'Light angle', 'Camera orbit (drag)'], '3d'),
  arch: D('Floor Plan', ['Ground Floor', 'Facade'], ['Room', 'Wall', 'Door', 'Window', 'Dimension', 'Text'], ['Scale px per metre', 'Measurements', 'Room areas'], 'plan'),
  interior: D('Room', ['Living Room', 'Bedroom'], ['Sofa', 'Table', 'Chair', 'Lamp', 'Rug', 'Plant'], ['Furniture placement', 'Material', 'Lighting'], 'plan'),
  product: D('View', ['Front View', 'Side View', 'CMF Board'], ['Body Form', 'Button', 'Screen', 'Label', 'Text'], ['CMF colours', 'Ergonomics notes'], 'canvas'),
  video: D('Timeline', ['Sequence 1'], ['Video Clip', 'Audio Clip', 'Title', 'Caption'], ['Tracks', 'Transitions', 'Playhead'], 'video'),
  auto: D('View', ['Side Profile', 'Front', 'Interior'], ['Body Line', 'Wheel', 'Window', 'Light', 'Text'], ['Colour variants', 'Wheel size'], 'canvas'),
  jewelry: D('Board', ['Piece Board', 'Scale Guide'], ['Stone', 'Band', 'Pendant', 'Chain', 'Text'], ['Metal finish', 'Stone size mm'], 'canvas'),
  logo: D('Board', ['Mark', 'Wordmark', 'Mockups'], ['Mark Shape', 'Wordmark', 'Tagline', 'Clear Space', 'Text'], ['Brand rules', 'Mono/colour versions'], 'canvas'),
  uiux: D('Screen', ['Journey', 'Wireframe', 'Prototype'], ['Frame', 'Button', 'Input', 'Card', 'Text'], ['Flow links', 'Usability checklist'], 'app'),
  slides: D('Slide', ['Title Slide', 'Content Slide', 'Closing'], ['Title', 'Bullet Block', 'Chart', 'Image', 'Footer'], ['Slide master', 'Speaker notes'], 'canvas'),
  social: D('Post', ['Post 1', 'Carousel 2', 'Story'], ['Hook Text', 'Image', 'CTA Button', 'Hashtag Block'], ['Aspect ratio', 'Schedule grid'], 'canvas'),
  photo: D('Edit', ['Edit 1'], ['Image', 'Crop Frame', 'Grade Note', 'Text'], ['Crop', 'Colour grade notes', 'Retouch checklist'], 'canvas'),
  art: D('Canvas', ['Sketch', 'Colour'], ['Sketch Layer', 'Brush Stroke', 'Shape', 'Text'], ['Layers', 'Value study'], 'graphic'),
  character: D('Sheet', ['Expressions', 'Poses', 'Outfits'], ['Head', 'Body', 'Expression', 'Accessory', 'Text'], ['Pose library', 'Style guide'], 'canvas'),
  furniture: D('View', ['Front', 'Top Plan', 'Joinery'], ['Panel', 'Leg', 'Drawer', 'Dimension', 'Text'], ['Dimensions mm', 'Material list'], 'plan'),
  landscape: D('Plan', ['Planting Plan', 'Shade Study'], ['Tree', 'Path', 'Bed', 'Water', 'Text'], ['Scale', 'Season colour'], 'plan'),
  mechanical: D('Sketch', ['Mechanism', 'Parts List'], ['Gear', 'Link', 'Shaft', 'Dimension', 'Text'], ['Tolerance notes', 'Safety check'], 'cad'),
  electrical: D('Diagram', ['Block Diagram', 'Enclosure'], ['Block', 'Wire', 'Component', 'Label', 'Text'], ['Power budget', 'Component list'], 'cad'),
  packaging: D('Dieline', ['Box Dieline', 'Label'], ['Panel', 'Fold Line', 'Label', 'Barcode Area', 'Text'], ['Bleed', 'Shelf test'], 'cad'),
  typography: D('Specimen', ['Glyph Set', 'Specimen Page'], ['Glyph', 'Word', 'Kerning Pair', 'Text'], ['Weight family', 'Kerning'], 'canvas'),
  infographic: D('Chart', ['Chart 1'], ['Bar', 'Line Point', 'Label', 'Source Note', 'Text'], ['Data values', 'Label rules'], 'canvas'),
  editorial: D('Page', ['Cover', 'Chapter Opener', 'Spread'], ['Headline', 'Body Column', 'Image', 'Folio', 'Text'], ['Page grid', 'Print specs'], 'canvas'),
  cad: D('Drawing', ['Top View', 'Front View'], ['Line', 'Circle', 'Dimension', 'Hole', 'Text'], ['Precision mm', 'Tolerance', 'Print orientation'], 'cad'),
  event: D('Layout', ['Floor Layout', 'Signage'], ['Stage', 'Booth', 'Sign', 'Seat Block', 'Text'], ['Visitor flow', 'Lighting plot'], 'plan'),
  marketing: D('Variant', ['Variant A', 'Variant B'], ['Headline', 'Image', 'CTA Button', 'Proof Block', 'Text'], ['A/B variants', 'Channel sizes'], 'canvas'),
  space: D('Zone Plan', ['Zoning', 'Furniture Flow'], ['Zone', 'Sofa', 'Table', 'Decor', 'Text'], ['Budget list', 'Flow paths'], 'plan'),
  textile: D('Tile', ['Repeat Tile', 'Colourways'], ['Motif', 'Stripe', 'Dot Grid', 'Text'], ['Repeat scale', 'Colourways'], 'canvas'),
  sound: D('Board', ['Cover', 'Tracklist', 'Merch'], ['Waveform', 'Title', 'Track Row', 'Image', 'Text'], ['Waveform style', 'Merch mockup'], 'canvas'),
  arvr: D('Scene', ['Scene Layout', 'Interaction Map'], ['Anchor', 'Panel', 'Object', 'Safe Zone', 'Text'], ['Comfort rules', 'Device targets'], 'canvas'),
  aiimage: D('Variation', ['Prompt Board', 'Variations'], ['Prompt Card', 'Style Preset', 'Reference Image', 'Text'], ['Backend AI required', 'No fake generation'], 'ai')
};
function editorDef(deptId) { return DEPT_EDITORS[deptId] || DEPT_EDITORS.graphic; }

function makeElement(type, i) { i = i || 0;
  return { id: uid('el'), type: String(type || 'Text').slice(0, 60), name: String(type || 'Element').slice(0, 60),
    x: 120 + (i % 5) * 60, y: 120 + (i % 4) * 55, w: 260, h: 120, rotation: 0, opacity: 1,
    color: '#6d5cff', text: String(type || ''), visible: true, locked: false, groupId: null,
    crop: { l: 0, t: 0, r: 0, b: 0 }, props: {} }; }
function createEditor(deptId) { var def = editorDef(deptId);
  var boards = def.boards.map(function (name, bi) { return { id: uid('bd'), name: name,
    elements: def.elements.slice(0, 3).map(function (t, i) { var e = makeElement(t, i + bi); e.y = 110 + i * 170; return e; }) }; });
  return { version: 2, deptId: deptId, boards: boards, activeBoardId: boards[0].id, selectedId: null,
    grid: true, guides: true, snap: true, gridSize: 20, breakpoint: 'Desktop', device: 'Phone',
    scalePxPerMetre: 40, lightAngle: 45, camera: { rx: -0.5, ry: 0.7 }, material: '#6d5cff',
    timeline: { playhead: 0, clips: [] }, revisions: [], updated: Date.now() }; }
function activeBoard(ed) { return ed.boards.filter(function (b) { return b.id === ed.activeBoardId; })[0] || ed.boards[0]; }
function findEl(ed, id) { var b = activeBoard(ed); return b ? b.elements.filter(function (e) { return e.id === id; })[0] || null : null; }
function addBoard(ed, name) { var b = { id: uid('bd'), name: String(name || (editorDef(ed.deptId).board + ' ' + (ed.boards.length + 1))).slice(0, 80), elements: [] };
  ed.boards.push(b); ed.activeBoardId = b.id; return b; }
function duplicateBoard(ed, id) { var src = ed.boards.filter(function (b) { return b.id === id; })[0]; if (!src) return null;
  var c = clone(src); c.id = uid('bd'); c.name = src.name + ' copy';
  c.elements.forEach(function (e) { e.id = uid('el'); }); ed.boards.push(c); ed.activeBoardId = c.id; return c; }
function deleteBoard(ed, id) { if (ed.boards.length <= 1) return false;
  ed.boards = ed.boards.filter(function (b) { return b.id !== id; });
  if (ed.activeBoardId === id) ed.activeBoardId = ed.boards[0].id; return true; }
function addElement(ed, type) { var b = activeBoard(ed), e = makeElement(type, b.elements.length);
  e.color = ['#6d5cff', '#00c2a8', '#ff7a59', '#ffb020', '#3a86ff'][b.elements.length % 5];
  b.elements.push(e); ed.selectedId = e.id; return e; }
function deleteElement(ed, id) { var b = activeBoard(ed), n = b.elements.length;
  b.elements = b.elements.filter(function (e) { return e.id !== id; }); return b.elements.length < n; }
function moveElement(ed, id, dx, dy) { var e = findEl(ed, id); if (!e || e.locked) return null;
  var targets = e.groupId ? activeBoard(ed).elements.filter(function (x) { return x.groupId === e.groupId && !x.locked; }) : [e];
  targets.forEach(function (t) { t.x = clamp(t.x + dx, -400, 1400); t.y = clamp(t.y + dy, -400, 1000);
    if (ed.snap) { t.x = snapValue(t.x, ed.gridSize, [], 6); t.y = snapValue(t.y, ed.gridSize, [], 6); } }); return e; }
function resizeElement(ed, id, w, h) { var e = findEl(ed, id); if (!e || e.locked) return null;
  e.w = clamp(w, 10, 1200); e.h = clamp(h, 10, 800); return e; }
function cropElement(ed, id, crop) { var e = findEl(ed, id); if (!e) return null;
  ['l', 't', 'r', 'b'].forEach(function (k) { e.crop[k] = clamp(crop[k] != null ? crop[k] : e.crop[k], 0, 90); }); return e; }
function layerMove(ed, id, dir) { var els = activeBoard(ed).elements, i = els.findIndex(function (e) { return e.id === id; });
  if (i < 0) return false; var j = dir === 'front' ? els.length - 1 : dir === 'back' ? 0 : i + (dir === 'up' ? 1 : -1);
  j = clamp(j, 0, els.length - 1); var e = els.splice(i, 1)[0]; els.splice(j, 0, e); return true; }
function groupElements(ed, ids) { var gid = uid('grp'), n = 0;
  activeBoard(ed).elements.forEach(function (e) { if (ids.indexOf(e.id) >= 0) { e.groupId = gid; n++; } });
  return n >= 2 ? gid : null; }
function ungroup(ed, gid) { var n = 0; activeBoard(ed).elements.forEach(function (e) { if (e.groupId === gid) { e.groupId = null; n++; } }); return n; }
function copyElements(ed, ids) { return clone(activeBoard(ed).elements.filter(function (e) { return ids.indexOf(e.id) >= 0; })); }
function pasteElements(ed, items) { var gidMap = {}, out = [];
  (items || []).forEach(function (src) { var e = clone(src); e.id = uid('el'); e.x += 24; e.y += 24;
    if (e.groupId) { if (!gidMap[e.groupId]) gidMap[e.groupId] = uid('grp'); e.groupId = gidMap[e.groupId]; }
    activeBoard(ed).elements.push(e); out.push(e); });
  if (out.length) ed.selectedId = out[out.length - 1].id; return out; }
function alignElements(ed, ids, mode, W, H) { W = W || 1200; H = H || 800;
  var els = activeBoard(ed).elements.filter(function (e) { return ids.indexOf(e.id) >= 0 && !e.locked; });
  if (!els.length) return 0;
  var minX = Math.min.apply(null, els.map(function (e) { return e.x; })), maxX = Math.max.apply(null, els.map(function (e) { return e.x + e.w; }));
  var minY = Math.min.apply(null, els.map(function (e) { return e.y; })), maxY = Math.max.apply(null, els.map(function (e) { return e.y + e.h; }));
  els.forEach(function (e) { if (mode === 'left') e.x = minX; else if (mode === 'right') e.x = maxX - e.w;
    else if (mode === 'centerX') e.x = (minX + maxX) / 2 - e.w / 2; else if (mode === 'top') e.y = minY;
    else if (mode === 'bottom') e.y = maxY - e.h; else if (mode === 'centerY') e.y = (minY + maxY) / 2 - e.h / 2;
    else if (mode === 'canvasCenter') { e.x = W / 2 - e.w / 2; e.y = H / 2 - e.h / 2; } }); return els.length; }
function distributeElements(ed, ids, axis) { var els = activeBoard(ed).elements.filter(function (e) { return ids.indexOf(e.id) >= 0; })
    .sort(function (a, b) { return axis === 'y' ? a.y - b.y : a.x - b.x; });
  if (els.length < 3) return 0; var first = els[0], last = els[els.length - 1];
  var span = axis === 'y' ? (last.y - first.y) : (last.x - first.x);
  els.forEach(function (e, i) { var v = (axis === 'y' ? first.y : first.x) + span * i / (els.length - 1);
    if (axis === 'y') e.y = v; else e.x = v; }); return els.length; }
function snapValue(v, grid, guides, threshold) { threshold = threshold == null ? 6 : threshold; var best = v, bd = threshold + 1;
  (guides || []).forEach(function (g) { if (Math.abs(g - v) < bd) { bd = Math.abs(g - v); best = g; } });
  if (bd <= threshold) return best;
  if (grid > 0) { var s = Math.round(v / grid) * grid; if (Math.abs(s - v) <= threshold) return s; } return v; }

// ---- timeline (video) ----
function addClip(ed, track, name, start, duration) { var c = { id: uid('clip'), track: track || 'V1', name: String(name || 'Clip').slice(0, 80),
    start: clamp(start || 0, 0, 3600), duration: clamp(duration || 3, 0.1, 3600), transition: 'Cut' };
  ed.timeline.clips.push(c); return c; }
function trimClip(ed, id, start, duration) { var c = ed.timeline.clips.filter(function (x) { return x.id === id; })[0]; if (!c) return null;
  c.start = clamp(start, 0, 3600); c.duration = clamp(duration, 0.1, 3600); return c; }
function timelineDuration(ed) { return ed.timeline.clips.reduce(function (m, c) { return Math.max(m, c.start + c.duration); }, 0); }

// ---- plan / CAD measurements ----
function roomAreaM2(e, pxPerMetre) { var s = pxPerMetre || 40; return Math.round((e.w / s) * (e.h / s) * 100) / 100; }
function planStats(ed) { var rooms = activeBoard(ed).elements.filter(function (e) { return /room|zone|booth|stage/i.test(e.type); });
  return { rooms: rooms.length, totalAreaM2: Math.round(rooms.reduce(function (s, e) { return s + roomAreaM2(e, ed.scalePxPerMetre); }, 0) * 100) / 100 }; }
function dimensionLabel(e, pxPerMetre, unit) { var s = pxPerMetre || 40;
  if (unit === 'mm') return Math.round(e.w / s * 1000) + ' × ' + Math.round(e.h / s * 1000) + ' mm';
  return (e.w / s).toFixed(2) + ' × ' + (e.h / s).toFixed(2) + ' m'; }
function cadRound(v, tolerance) { tolerance = tolerance || 0.1; return Math.round(v / tolerance) * tolerance; }

// ---- 3D meshes + OBJ/GLB export (real geometry) ----
function boxMesh(w, h, d) { w = w || 1; h = h || 1; d = d || 1; var x = w / 2, y = h / 2, z = d / 2;
  var v = [[-x,-y,-z],[x,-y,-z],[x,y,-z],[-x,y,-z],[-x,-y,z],[x,-y,z],[x,y,z],[-x,y,z]];
  var f = [[0,1,2],[0,2,3],[5,4,7],[5,7,6],[4,0,3],[4,3,7],[1,5,6],[1,6,2],[3,2,6],[3,6,7],[4,5,1],[4,1,0]];
  return { positions: v, faces: f }; }
function prismMesh(w, h, d) { w = w || 1; h = h || 1; d = d || 1; var x = w / 2, y = h / 2, z = d / 2;
  var v = [[-x,-y,-z],[x,-y,-z],[0,y,-z],[-x,-y,z],[x,-y,z],[0,y,z]];
  var f = [[0,1,2],[4,3,5],[3,0,2],[3,2,5],[1,4,5],[1,5,2],[3,4,1],[3,1,0]];
  return { positions: v, faces: f }; }
function cylinderMesh(r, h, seg) { r = r || 0.5; h = h || 1; seg = seg || 16; var v = [], f = [], i, a;
  for (i = 0; i < seg; i++) { a = i / seg * Math.PI * 2; v.push([Math.cos(a) * r, -h / 2, Math.sin(a) * r]); }
  for (i = 0; i < seg; i++) { a = i / seg * Math.PI * 2; v.push([Math.cos(a) * r, h / 2, Math.sin(a) * r]); }
  for (i = 0; i < seg; i++) { var j = (i + 1) % seg; f.push([i, j, seg + j]); f.push([i, seg + j, seg + i]); }
  var bc = v.length; v.push([0, -h / 2, 0]); var tc = v.length; v.push([0, h / 2, 0]);
  for (i = 0; i < seg; i++) { var k = (i + 1) % seg; f.push([bc, k, i]); f.push([tc, seg + i, seg + k]); }
  return { positions: v, faces: f }; }
function meshFor(type, w, h) { var s = clamp((w || 260) / 260, 0.2, 4), t = clamp((h || 120) / 120, 0.2, 4);
  if (/prism/i.test(type)) return prismMesh(s, t, s);
  if (/cylinder/i.test(type)) return cylinderMesh(s / 2, t, 20);
  return boxMesh(s, t, s); }
function objExport(mesh, name) { var lines = ['# Universal Creative Super Studio', 'o ' + String(name || 'object').replace(/[^\w-]/g, '_')];
  mesh.positions.forEach(function (p) { lines.push('v ' + p.map(function (n) { return (+n).toFixed(6); }).join(' ')); });
  mesh.faces.forEach(function (f) { lines.push('f ' + f.map(function (i) { return i + 1; }).join(' ')); });
  return lines.join('\n') + '\n'; }
function glbExport(mesh, name, colorHex) {
  var pos = [], idx = [], min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
  mesh.positions.forEach(function (p) { p.forEach(function (n, i) { pos.push(n); if (n < min[i]) min[i] = n; if (n > max[i]) max[i] = n; }); });
  mesh.faces.forEach(function (f) { f.forEach(function (i) { idx.push(i); }); });
  var posBytes = new Float32Array(pos), idxBytes = new Uint32Array(idx);
  var binLen = posBytes.byteLength + idxBytes.byteLength;
  var rgb = [0.43, 0.36, 1, 1];
  if (/^#[0-9a-f]{6}$/i.test(colorHex || '')) { var n = parseInt(colorHex.slice(1), 16);
    rgb = [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255, 1]; }
  var gltf = { asset: { version: '2.0', generator: 'Universal Creative Super Studio Phase 2' }, scene: 0,
    scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: String(name || 'object') }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: rgb, metallicFactor: 0.1, roughnessFactor: 0.6 } }],
    buffers: [{ byteLength: binLen }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: posBytes.byteLength, byteLength: idxBytes.byteLength, target: 34963 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: mesh.positions.length, type: 'VEC3', min: min, max: max },
      { bufferView: 1, componentType: 5125, count: idx.length, type: 'SCALAR' }] };
  var json = JSON.stringify(gltf); while (json.length % 4) json += ' ';
  var total = 12 + 8 + json.length + 8 + binLen;
  var out = new Uint8Array(total), dv = new DataView(out.buffer), enc = new TextEncoder();
  dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, json.length, true); dv.setUint32(16, 0x4E4F534A, true);
  out.set(enc.encode(json), 20);
  var bo = 20 + json.length; dv.setUint32(bo, binLen, true); dv.setUint32(bo + 4, 0x004E4942, true);
  out.set(new Uint8Array(posBytes.buffer), bo + 8);
  out.set(new Uint8Array(idxBytes.buffer), bo + 8 + posBytes.byteLength);
  return out; }

// ---- GIF89a encoder (fixed 3-3-2 palette, LZW) — real animated GIF ----
function gifEncode(frames, w, h, delayCs) {
  function lzw(indices) { var minCode = 8, clear = 256, eoi = 257, dict = {}, next = 258, codeSize = 9;
    var out = [], cur = 0, curBits = 0;
    function emit(code) { cur |= code << curBits; curBits += codeSize;
      while (curBits >= 8) { out.push(cur & 255); cur >>= 8; curBits -= 8; } }
    function reset() { dict = {}; next = 258; codeSize = 9; }
    emit(clear); var prefix = [indices[0]];
    for (var i = 1; i < indices.length; i++) { var k = indices[i], key = prefix.join(',') + ',' + k;
      if (dict[key] != null) { prefix.push(k); }
      else { emit(prefix.length === 1 ? prefix[0] : dict[prefix.join(',')]);
        if (next < 4096) { dict[key] = next++; if (next - 1 >= (1 << codeSize) && codeSize < 12) codeSize++; }
        else { emit(clear); reset(); }
        prefix = [k]; } }
    emit(prefix.length === 1 ? prefix[0] : dict[prefix.join(',')]); emit(eoi);
    if (curBits > 0) out.push(cur & 255); return out; }
  var bytes = [];
  function pushStr(s) { for (var i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i)); }
  function push16(v) { bytes.push(v & 255, (v >> 8) & 255); }
  pushStr('GIF89a'); push16(w); push16(h); bytes.push(0xF7, 0, 0);
  for (var p = 0; p < 256; p++) { var r = (p >> 5) & 7, g = (p >> 2) & 7, b = p & 3;
    bytes.push(Math.round(r * 255 / 7), Math.round(g * 255 / 7), Math.round(b * 255 / 3)); }
  pushStr('\x21\xFF\x0BNETSCAPE2.0\x03\x01'); push16(0); bytes.push(0);
  frames.forEach(function (rgba) { var idx = new Uint8Array(w * h);
    for (var i = 0; i < w * h; i++) { var R = rgba[i * 4], G = rgba[i * 4 + 1], B = rgba[i * 4 + 2];
      idx[i] = ((R >> 5) << 5) | ((G >> 5) << 2) | (B >> 6); }
    bytes.push(0x21, 0xF9, 4, 0); push16(delayCs || 50); bytes.push(0, 0);
    bytes.push(0x2C); push16(0); push16(0); push16(w); push16(h); bytes.push(0);
    bytes.push(8); var data = lzw(idx);
    for (var o = 0; o < data.length; o += 255) { var chunk = data.slice(o, o + 255); bytes.push(chunk.length);
      chunk.forEach(function (x) { bytes.push(x); }); }
    bytes.push(0); });
  bytes.push(0x3B); return new Uint8Array(bytes); }

// ---- AI backend-ready architecture (no keys in frontend) ----
function aiConfigStatus(cfg) { cfg = cfg || {};
  if (cfg.apiKey) return { ok: false, reason: 'API key frontend mein mat rakho — backend server par rakho.' };
  if (!cfg.endpoint) return { ok: false, reason: 'AI backend endpoint set nahi. Server chalao (backend/) aur endpoint yahan do.' };
  if (!/^https:\/\//.test(cfg.endpoint) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(cfg.endpoint))
    return { ok: false, reason: 'Endpoint HTTPS hona chahiye (localhost test ke liye http chalega).' };
  return { ok: true, reason: 'Backend endpoint tayyar hai. Key server par rehti hai.' }; }
function aiRequestBody(kind, prompt, opts) { opts = opts || {};
  return { kind: ['text-to-image', 'image-to-image', 'design', 'assistant', 'variations'].indexOf(kind) >= 0 ? kind : 'assistant',
    prompt: String(prompt || '').slice(0, 2000), variations: clamp(opts.variations || 1, 1, 8),
    style: String(opts.style || '').slice(0, 120) }; }

// ---- sanitize / normalize editor from storage or restore ----
function normalizeEditor(raw, deptId) { if (!raw || typeof raw !== 'object' || !Array.isArray(raw.boards) || !raw.boards.length)
    return createEditor(deptId);
  var ed = createEditor(deptId); ed.deptId = deptId;
  ed.boards = raw.boards.slice(0, 50).map(function (b) { return { id: String(b.id || uid('bd')),
    name: String(b.name || 'Board').slice(0, 80),
    elements: (Array.isArray(b.elements) ? b.elements : []).slice(0, 300).map(function (e) { var m = makeElement(e.type, 0);
      m.id = String(e.id || m.id); m.name = String(e.name || m.type).slice(0, 80);
      m.x = clamp(e.x, -400, 1400); m.y = clamp(e.y, -400, 1000); m.w = clamp(e.w, 10, 1200); m.h = clamp(e.h, 10, 800);
      m.rotation = clamp(e.rotation || 0, -360, 360); m.opacity = clamp(e.opacity == null ? 1 : e.opacity, 0, 1);
      m.color = /^#[0-9a-f]{6}$/i.test(e.color || '') ? e.color : '#6d5cff';
      m.text = String(e.text || '').slice(0, 500); m.visible = e.visible !== false; m.locked = !!e.locked;
      m.groupId = e.groupId ? String(e.groupId) : null;
      m.crop = { l: clamp(e.crop && e.crop.l, 0, 90), t: clamp(e.crop && e.crop.t, 0, 90),
        r: clamp(e.crop && e.crop.r, 0, 90), b: clamp(e.crop && e.crop.b, 0, 90) };
      m.props = (e.props && typeof e.props === 'object' && !Array.isArray(e.props)) ? e.props : {}; return m; }) }; });
  ed.activeBoardId = ed.boards.some(function (b) { return b.id === raw.activeBoardId; }) ? raw.activeBoardId : ed.boards[0].id;
  ed.grid = raw.grid !== false; ed.guides = raw.guides !== false; ed.snap = raw.snap !== false;
  ed.gridSize = clamp(raw.gridSize || 20, 2, 200); ed.breakpoint = String(raw.breakpoint || 'Desktop');
  ed.device = String(raw.device || 'Phone'); ed.scalePxPerMetre = clamp(raw.scalePxPerMetre || 40, 1, 1000);
  ed.lightAngle = clamp(raw.lightAngle == null ? 45 : raw.lightAngle, 0, 360);
  ed.material = /^#[0-9a-f]{6}$/i.test(raw.material || '') ? raw.material : '#6d5cff';
  if (raw.camera) ed.camera = { rx: clamp(raw.camera.rx, -3, 3), ry: clamp(raw.camera.ry, -6, 6) };
  ed.timeline = { playhead: clamp(raw.timeline && raw.timeline.playhead, 0, 3600),
    clips: ((raw.timeline && raw.timeline.clips) || []).slice(0, 200).map(function (c) {
      return { id: String(c.id || uid('clip')), track: String(c.track || 'V1').slice(0, 20),
        name: String(c.name || 'Clip').slice(0, 80), start: clamp(c.start, 0, 3600),
        duration: clamp(c.duration || 3, 0.1, 3600), transition: String(c.transition || 'Cut').slice(0, 30) }; }) };
  ed.revisions = Array.isArray(raw.revisions) ? raw.revisions.slice(-30) : [];
  return ed; }
function snapshotRevision(ed, label) { var snap = clone(ed); delete snap.revisions;
  ed.revisions = (ed.revisions || []).concat([{ at: Date.now(), label: String(label || 'Revision').slice(0, 80), snapshot: snap }]).slice(-30);
  return ed.revisions.length; }
function restoreRevision(ed, index) { var r = (ed.revisions || [])[index]; if (!r || !r.snapshot) return null;
  var revs = ed.revisions, restored = normalizeEditor(r.snapshot, ed.deptId); restored.revisions = revs; return restored; }

return { DEPT_EDITORS: DEPT_EDITORS, editorDef: editorDef, createEditor: createEditor, activeBoard: activeBoard,
  findEl: findEl, addBoard: addBoard, duplicateBoard: duplicateBoard, deleteBoard: deleteBoard,
  addElement: addElement, deleteElement: deleteElement, moveElement: moveElement, resizeElement: resizeElement,
  cropElement: cropElement, layerMove: layerMove, groupElements: groupElements, ungroup: ungroup,
  copyElements: copyElements, pasteElements: pasteElements, alignElements: alignElements,
  distributeElements: distributeElements, snapValue: snapValue, addClip: addClip, trimClip: trimClip,
  timelineDuration: timelineDuration, roomAreaM2: roomAreaM2, planStats: planStats, dimensionLabel: dimensionLabel,
  cadRound: cadRound, boxMesh: boxMesh, prismMesh: prismMesh, cylinderMesh: cylinderMesh, meshFor: meshFor,
  objExport: objExport, glbExport: glbExport, gifEncode: gifEncode, aiConfigStatus: aiConfigStatus,
  aiRequestBody: aiRequestBody, normalizeEditor: normalizeEditor, snapshotRevision: snapshotRevision,
  restoreRevision: restoreRevision, clamp: clamp, uid: uid };
});

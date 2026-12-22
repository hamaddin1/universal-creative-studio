'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const data = require('../data.js'), core = require('../core.js');
let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; } catch (e) { fail++; console.log('FAIL', name, e.message); } }

t('35 departments', () => assert.strictEqual(data.DEPARTMENTS.length, 35));
t('unique ids', () => assert.strictEqual(new Set(data.DEPARTMENTS.map(d => d.id)).size, 35));
data.DEPARTMENTS.forEach(d => {
  t(d.id + ' templates>=3', () => assert.ok(d.templates.length >= 3));
  t(d.id + ' tools>=4', () => assert.ok(d.tools.length >= 4));
  t(d.id + ' fields=2 with options', () => { assert.strictEqual(d.fields.length, 2); d.fields.forEach(f => assert.ok(f.options.length >= 3)); });
  t(d.id + ' tutorial', () => assert.ok(d.tutorial.length > 20));
  t(d.id + ' motif+group', () => assert.ok(d.motif && d.group));
});
t('no identical tool sets', () => assert.strictEqual(new Set(data.DEPARTMENTS.map(d => d.tools.join('|'))).size, 35));
t('assets >=25 with licenses', () => { assert.ok(data.ASSETS.length >= 25); data.ASSETS.forEach(a => assert.ok(a.license)); });
t('palette 5 hex', () => { const p = core.paletteFromMood('luxury', 2); assert.strictEqual(p.length, 5); p.forEach(c => assert.match(c, /^#[0-9a-f]{6}$/)); });
t('palette varies by seed', () => assert.notDeepStrictEqual(core.paletteFromMood('tech', 1), core.paletteFromMood('tech', 5)));
t('contrast black/white 21', () => assert.ok(Math.abs(core.contrast('#000000', '#ffffff') - 21) < 0.1));
t('quality good project', () => { const q = core.qualityReport({ title: 'Good Title', subtitle: 'Sub', palette: core.paletteFromMood('tech', 1) }); assert.ok(q.score >= 80, q.score); });
t('quality bad project flagged', () => { const q = core.qualityReport({ title: 'x', subtitle: '', palette: ['#ffffff', '#ffffff', '#ffffff', '#ffffff', '#eeeeee'] }); assert.ok(q.score < 60 && q.issues.length >= 2); });
t('prompt luxury coffee', () => assert.strictEqual(core.parsePrompt('luxury gold coffee').mood, 'luxury'));
t('prompt split layout', () => assert.strictEqual(core.parsePrompt('split layout app').layout, 'split'));
t('search fashion', () => assert.ok(core.searchDepartments(data.DEPARTMENTS, 'fashion', 'All').length >= 1));
t('search group filter', () => core.searchDepartments(data.DEPARTMENTS, '', 'Digital').forEach(d => assert.strictEqual(d.group, 'Digital')));
t('search tool keyword', () => assert.ok(core.searchDepartments(data.DEPARTMENTS, 'dieline', 'All').some(d => d.id === 'packaging')));
t('duplicate project', () => { const p = { id: 'a', name: 'X', revisions: [1] }; const c = core.duplicateProject(p, 99);
  assert.strictEqual(c.name, 'X copy'); assert.notStrictEqual(c.id, 'a'); });
t('brand check match', () => { const pal = core.paletteFromMood('tech', 1);
  assert.ok(core.brandCheck({ palette: pal, font: 'Inter' }, { palette: pal, font: 'Inter' }).ok); });
t('svg export valid + escaped', () => { const s = core.svgExport({ title: 'A<B', subtitle: 'S', font: 'Inter', palette: core.paletteFromMood('warm', 1) });
  assert.ok(s.startsWith('<svg') && s.includes('A&lt;B')); });
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
t('html loads data/core/app', () => ['data.js', 'core.js', 'app.js'].forEach(f => assert.ok(html.includes(f))));
t('exports present', () => ['png', 'jpg', 'webp', 'svg', 'pdf', 'html', 'json'].forEach(k => assert.ok(html.includes('data-export="' + k + '"'))));
t('no fake AI claim', () => assert.ok(html.includes('does not call an AI model') && html.includes('No fake generated images')));
t('localStorage save/duplicate/undo', () => ['localStorage', 'duplicateProject', 'undoBtn', 'redoBtn'].forEach(k => assert.ok(app.includes(k))));
t('responsive css', () => assert.ok(fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8').includes('@media(max-width:860px)')));
t('app.js syntax', () => new Function(app.replace(/'use strict';/, '')));
// --- audit regression tests (22 Dec 2026) ---
t('svg escapes > and quotes', () => { const s2 = core.svgExport({ title: 'A<B>&"C"', subtitle: 's', font: 'x"y', palette: core.paletteFromMood('warm', 1) });
  assert.ok(s2.includes('A&lt;B&gt;&amp;&quot;C&quot;') && !s2.includes('font-family="x"y"')); });
t('escapeHtml all chars', () => assert.strictEqual(core.escapeHtml(`<a href="x">'&`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;'));
t('normalize malformed project', () => { const p = core.normalizeProject({ name: 'Bad' });
  assert.ok(p.palette.length === 5 && p.layout === 'hero' && Array.isArray(p.revisions)); });
t('normalize rejects non-object', () => { assert.strictEqual(core.normalizeProject(null), null); assert.strictEqual(core.normalizeProject([1]), null); });
t('normalize bad palette/layout/mood', () => { const p = core.normalizeProject({ palette: ['red'], layout: 'x', mood: 'x' });
  assert.ok(p.palette.every(c => /^#[0-9a-f]{6}$/.test(c)) && p.layout === 'hero' && p.mood === 'tech'); });
t('quality invalid palette no crash', () => assert.ok(core.qualityReport({ title: 'Ok Title', subtitle: 's', palette: null }).score >= 0));
t('brand invalid palette no crash', () => assert.ok(core.brandCheck({}, null).ok));
t('prompt ai word boundary', () => assert.strictEqual(core.parsePrompt('he said available').mood, 'minimal'));
t('prompt ai real', () => assert.strictEqual(core.parsePrompt('ai app').mood, 'tech'));
t('unique ids differ', () => assert.notStrictEqual(core.uniqueId('p'), core.uniqueId('p')));
t('search by group/tutorial/field', () => { assert.ok(core.searchDepartments(data.DEPARTMENTS, 'engineering', 'All').length >= 3);
  assert.ok(core.searchDepartments(data.DEPARTMENTS, 'silhouette', 'All').length >= 1); });
const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
t('csp + favicon + notice + uploads filter', () => ['Content-Security-Policy', 'rel="icon"', 'deptNotice', '<option>Uploads</option>'].forEach(k => assert.ok(html.includes(k), k)));
t('focus visible + small mobile + tablet css', () => [':focus-visible', '@media(max-width:560px)', 'max-width:1100px', 'minmax(min(240px,100%)'].forEach(k => assert.ok(css.includes(k), k)));
t('app escapes user html', () => ['esc(p.name)', 'esc(a.name)', 'esc(p.title)', 'normalizeProject', 'deptNotice'].forEach(k => assert.ok(app.includes(k), k)));
t('all asset shapes implemented', () => { const shapes = [...new Set(data.ASSETS.map(a => a.shape).filter(Boolean))];
  shapes.forEach(sh => assert.ok(app.includes("'" + sh + "'") || sh.startsWith('texture'), 'shape ' + sh)); });
t('all dept motifs handled', () => { const motifs = [...new Set(data.DEPARTMENTS.map(d => d.motif))];
  motifs.forEach(m => assert.ok(app.includes("motif === '" + m + "'"), 'motif ' + m)); });
t('export type check + pdf null check', () => assert.ok(app.includes('blob.type === wantType') && app.includes('PDF export failed')));
t('restore validates + favs/userAssets', () => ['d.favs', 'd.userAssets', 'clean.length'].forEach(k => assert.ok(app.includes(k), k)));
t('upload validation', () => assert.ok(app.includes('10 * 1024 * 1024') && app.includes('2 * 1024 * 1024')));
t('no destination-out moon bug', () => assert.ok(!app.includes('destination-out')));

// --- Phase 2 tests (22 Dec 2026) ---
const eng = require('../engine.js');
t('phase2 editor defs for all 35', () => { assert.strictEqual(Object.keys(eng.DEPT_EDITORS).length, 35);
  data.DEPARTMENTS.forEach(d => { const def = eng.editorDef(d.id);
    assert.ok(def.boards.length >= 1 && def.elements.length >= 3 && def.controls.length >= 1, d.id); }); });
t('phase2 no identical editor element sets for named editors', () => {
  const named = ['web','fashion','mobile','game','graphic','3d','arch','interior','video','cad'];
  assert.strictEqual(new Set(named.map(id => eng.editorDef(id).elements.join('|'))).size, named.length); });
data.DEPARTMENTS.forEach(d => {
  t('phase2 ' + d.id + ' editor ops', () => { const ed = eng.createEditor(d.id);
    assert.ok(ed.boards.length >= 1);
    const el = eng.addElement(ed, eng.editorDef(d.id).elements[0]);
    eng.moveElement(ed, el.id, 37, 23); eng.resizeElement(ed, el.id, 300, 150);
    eng.cropElement(ed, el.id, { l: 10, t: 5 });
    assert.strictEqual(el.crop.l, 10);
    const el2 = eng.addElement(ed, eng.editorDef(d.id).elements[1]);
    const gid = eng.groupElements(ed, [el.id, el2.id]); assert.ok(gid);
    const before = el2.x; eng.moveElement(ed, el.id, 20, 0); assert.notStrictEqual(el2.x, before);
    assert.strictEqual(eng.ungroup(ed, gid), 2);
    const pasted = eng.pasteElements(ed, eng.copyElements(ed, [el.id]));
    assert.strictEqual(pasted.length, 1); assert.notStrictEqual(pasted[0].id, el.id);
    eng.layerMove(ed, el.id, 'front');
    assert.strictEqual(eng.activeBoard(ed).elements.slice(-1)[0].id, el.id);
    eng.alignElements(ed, [el.id, el2.id], 'left'); assert.strictEqual(el.x, el2.x);
    assert.ok(eng.deleteElement(ed, pasted[0].id));
    const b = eng.addBoard(ed); assert.ok(eng.duplicateBoard(ed, b.id));
    assert.ok(eng.deleteBoard(ed, b.id)); });
});
t('phase2 snap + distribute', () => { assert.strictEqual(eng.snapValue(103, 20, [], 6), 100);
  assert.strictEqual(eng.snapValue(103, 20, [104], 6), 104);
  const ed = eng.createEditor('graphic'); const ids = [0,1,2].map(i => { const e = eng.addElement(ed, 'Text'); e.x = i * 37; return e.id; });
  eng.distributeElements(ed, ids, 'x'); const xs = ids.map(id => eng.findEl(ed, id).x);
  assert.ok(Math.abs((xs[1]-xs[0]) - (xs[2]-xs[1])) < 0.01); });
t('phase2 timeline', () => { const ed = eng.createEditor('video');
  const c = eng.addClip(ed, 'V1', 'Intro', 0, 3); eng.addClip(ed, 'A1', 'Music', 0, 8);
  eng.trimClip(ed, c.id, 1, 4); assert.strictEqual(eng.timelineDuration(ed), 8); });
t('phase2 plan + cad measurements', () => { const ed = eng.createEditor('arch');
  const room = eng.addElement(ed, 'Room'); room.w = 200; room.h = 160;
  assert.strictEqual(eng.roomAreaM2(room, 40), 20);
  assert.ok(eng.dimensionLabel(room, 40, 'mm').includes('5000'));
  assert.ok(eng.planStats(ed).rooms >= 1);
  assert.strictEqual(eng.cadRound(1.26, 0.1), 1.3); });
t('phase2 meshes + OBJ real file', () => { const m = eng.boxMesh(1,1,1);
  assert.strictEqual(m.positions.length, 8); assert.strictEqual(m.faces.length, 12);
  assert.ok(eng.cylinderMesh(0.5,1,16).faces.length > 30);
  assert.strictEqual(eng.prismMesh(1,1,1).positions.length, 6);
  const obj = eng.objExport(m, 'Cube'); fs.writeFileSync('/tmp/ucs-test.obj', obj);
  const back = fs.readFileSync('/tmp/ucs-test.obj','utf8');
  assert.strictEqual((back.match(/^v /gm)||[]).length, 8);
  assert.strictEqual((back.match(/^f /gm)||[]).length, 12); });
t('phase2 GLB real binary file', () => { const glb = eng.glbExport(eng.boxMesh(1,2,1), 'Cube', '#6d5cff');
  fs.writeFileSync('/tmp/ucs-test.glb', glb);
  const buf = fs.readFileSync('/tmp/ucs-test.glb');
  assert.strictEqual(buf.toString('ascii',0,4), 'glTF');
  assert.strictEqual(buf.readUInt32LE(4), 2);
  assert.strictEqual(buf.readUInt32LE(8), buf.length);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.toString('utf8',20,20+jsonLen));
  assert.strictEqual(gltf.asset.version, '2.0');
  assert.strictEqual(gltf.accessors[0].count, 8);
  assert.strictEqual(gltf.accessors[1].count, 36); });
t('phase2 GIF real animated file', () => { const w=16,h=12,frames=[];
  for (let f=0; f<3; f++) { const rgba=new Uint8Array(w*h*4);
    for (let i=0;i<w*h;i++){ rgba[i*4]=f*100; rgba[i*4+1]=128; rgba[i*4+2]=255-f*80; rgba[i*4+3]=255; }
    frames.push(rgba); }
  const gif = eng.gifEncode(frames,w,h,20); fs.writeFileSync('/tmp/ucs-test.gif', gif);
  const buf = fs.readFileSync('/tmp/ucs-test.gif');
  assert.strictEqual(buf.toString('ascii',0,6), 'GIF89a');
  assert.strictEqual(buf[buf.length-1], 0x3B);
  assert.strictEqual(buf.readUInt16LE(6), w); assert.strictEqual(buf.readUInt16LE(8), h);
  let gce=0; for (let i=0;i<buf.length-2;i++) if (buf[i]===0x21&&buf[i+1]===0xF9) gce++;
  assert.strictEqual(gce, 3); });
t('phase2 AI config honesty', () => { assert.ok(!eng.aiConfigStatus({}).ok);
  assert.ok(!eng.aiConfigStatus({ endpoint:'https://x.example', apiKey:'secret' }).ok);
  assert.ok(!eng.aiConfigStatus({ endpoint:'http://evil.example' }).ok);
  assert.ok(eng.aiConfigStatus({ endpoint:'http://localhost:8787' }).ok);
  assert.strictEqual(eng.aiRequestBody('bogus','hi').kind, 'assistant'); });
t('phase2 normalize malformed editor', () => { const ed = eng.normalizeEditor({ boards:[{ name:'B', elements:[{ type:'Text', x:'bad', color:'red', crop:{l:999} }] }] }, 'web');
  const el = ed.boards[0].elements[0]; assert.ok(isFinite(el.x) && el.color === '#6d5cff' && el.crop.l === 90);
  assert.ok(eng.normalizeEditor(null, 'cad').boards.length >= 1); });
t('phase2 revisions snapshot/restore', () => { const ed = eng.createEditor('logo');
  eng.snapshotRevision(ed, 'v1'); const n = eng.activeBoard(ed).elements.length;
  eng.addElement(ed, 'Mark Shape');
  const restored = eng.restoreRevision(ed, 0);
  assert.strictEqual(eng.activeBoard(restored).elements.length, n);
  assert.strictEqual(restored.revisions.length, 1); });
t('phase2 project preserves editor', () => { const ed = eng.createEditor('web');
  const p = core.normalizeProject({ name:'X', deptId:'web', editor: ed });
  assert.ok(p.editor && p.editor.boards.length === ed.boards.length); });
const editorJs = fs.readFileSync(path.join(__dirname,'..','editor.js'),'utf8');
t('phase2 editor ids exist in html', () => { const ids = [...editorJs.matchAll(/\$\('([A-Za-z0-9]+)'\)/g)].map(m=>m[1]);
  const dynamic=['edBreakpoint','edDevice','edScale','edMaterial','edLight','tlAddV','tlAddA','tlAddT','tlPlay'];
  [...new Set(ids)].filter(id=>!dynamic.includes(id)).forEach(id => assert.ok(html.includes('id="'+id+'"'), 'missing #'+id)); });
t('phase2 html loads engine/editor + panel + exports', () => {
  ['engine.js','editor.js','id="editorPanel"','id="edCanvas"','id="edExportGif"','id="edExportGlb"','id="edExportObj"','id="aiEndpoint"']
    .forEach(k => assert.ok(html.includes(k), k)); });
t('phase2 no api key in frontend', () => { [html, app, editorJs].forEach(src =>
  assert.ok(!/sk-[A-Za-z0-9]{20,}|AI_API_KEY\s*=/.test(src))); });
t('phase2 editor syntax', () => new Function(editorJs));
t('phase2 engine syntax', () => new Function(fs.readFileSync(path.join(__dirname,'..','engine.js'),'utf8')));

// backend skeleton live test (health + honest 501, no fake AI)
(async () => {
  const server = require('../backend/server.js');
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const health = await (await fetch(base + '/health')).json();
    t('backend health honest', () => { assert.ok(health.ok); assert.strictEqual(health.aiConfigured, false); });
    const ai = await fetch(base + '/api/ai', { method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ kind:'text-to-image', prompt:'cat' }) });
    const aiJson = await ai.json();
    t('phase3 AI requires login (401) before config check', () => assert.strictEqual(ai.status, 401));
    const auth = await fetch(base + '/api/auth/login', { method:'POST',
      headers:{'Content-Type':'application/json'}, body: JSON.stringify({email:'x@y.z',password:'wrong-password'}) });
    t('phase3 auth implemented: bad login 401 not 501', () => assert.strictEqual(auth.status, 401));
  } catch (e) { fail++; console.log('FAIL backend live', e.message); }
  server.close();
  console.log(`QA: ${pass} pass, ${fail} fail, ${pass + fail} total`);
  process.exit(fail ? 1 : 0);
})();


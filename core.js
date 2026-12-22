// Core logic — pure functions, browser + Node (QA tested)
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.UCS_CORE = factory(); })(typeof self !== 'undefined' ? self : this, function () {
'use strict';
function hsl(h, s, l) { h = ((h % 360) + 360) % 360; s /= 100; l /= 100; var c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2, r, g, b;
  if (h < 60) { r = c; g = x; b = 0; } else if (h < 120) { r = x; g = c; b = 0; } else if (h < 180) { r = 0; g = c; b = x; }
  else if (h < 240) { r = 0; g = x; b = c; } else if (h < 300) { r = x; g = 0; b = c; } else { r = c; g = 0; b = x; }
  function t(v) { var s2 = Math.round((v + m) * 255).toString(16); return s2.length < 2 ? '0' + s2 : s2; } return '#' + t(r) + t(g) + t(b); }
var MOODS = { calm: 200, bold: 350, luxury: 45, nature: 130, tech: 220, warm: 25, playful: 300, minimal: 210 };
function paletteFromMood(mood, seed) { var base = MOODS[mood] != null ? MOODS[mood] : 210; var shift = ((seed || 0) * 37) % 60 - 30;
  return [hsl(base + shift, 72, 52), hsl(base + 40 + shift, 78, 62), hsl(base + 180 + shift, 65, 45), hsl(base + shift, 30, 94), hsl(base + shift, 45, 14)]; }
function luminance(hex) { var n = parseInt(hex.slice(1), 16), ch = [n >> 16 & 255, n >> 8 & 255, n & 255].map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]; }
function contrast(a, b) { var l1 = luminance(a), l2 = luminance(b); if (l1 < l2) { var t = l1; l1 = l2; l2 = t; } return (l1 + 0.05) / (l2 + 0.05); }
function escapeHtml(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function isHex(c) { return /^#[0-9a-fA-F]{6}$/.test(String(c || '')); }
function validPalette(pal) { return Array.isArray(pal) && pal.length >= 5 && pal.slice(0, 5).every(isHex) ? pal.slice(0, 5) : paletteFromMood('tech', 1); }
var idCounter = 0;
function uniqueId(prefix) { return (prefix || 'p') + Date.now().toString(36) + '-' + (++idCounter) + '-' + Math.floor(Math.random() * 1e6).toString(36); }
function normalizeProject(p) { if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  var str = function (v, d) { return typeof v === 'string' ? v.slice(0, 500) : d; };
  return { id: str(p.id, uniqueId('p')), deptId: str(p.deptId, 'web'), templateId: str(p.templateId, ''),
    layout: ['hero','split','grid'].indexOf(p.layout) >= 0 ? p.layout : 'hero',
    name: str(p.name, 'Untitled project'), title: str(p.title, 'Untitled'), subtitle: str(p.subtitle, ''),
    folder: str(p.folder, ''), font: str(p.font, 'Inter'), mood: MOODS[p.mood] != null ? p.mood : 'tech',
    palette: validPalette(p.palette), fields: (p.fields && typeof p.fields === 'object' && !Array.isArray(p.fields)) ? p.fields : {},
    shape: str(p.shape, 'star'),
    editor: (p.editor && typeof p.editor === 'object' && !Array.isArray(p.editor)) ? p.editor : null, revisions: Array.isArray(p.revisions) ? p.revisions.slice(-10) : [],
    updated: typeof p.updated === 'number' ? p.updated : Date.now() }; }
function qualityReport(p) { p = p || {}; p.palette = validPalette(p.palette); var issues = [], score = 100;
  if (!p.title || p.title.trim().length < 3) { issues.push('Title bohat chhota hai'); score -= 25; }
  if (p.title && p.title.length > 60) { issues.push('Title 60 characters se lamba hai'); score -= 10; }
  var c = contrast(p.palette[4], p.palette[3]); if (c < 4.5) { issues.push('Text contrast kam hai (' + c.toFixed(1) + ':1, 4.5 chahiye)'); score -= 20; }
  if (!p.subtitle) { issues.push('Subtitle khaali hai'); score -= 10; }
  if (new Set(p.palette).size < 4) { issues.push('Palette mein variety kam hai'); score -= 10; }
  return { score: Math.max(0, score), issues: issues, contrast: Math.round(c * 10) / 10 }; }
function parsePrompt(text) { var t = (text || '').toLowerCase(), mood = 'minimal';
  Object.keys(MOODS).forEach(function (m) { if (t.indexOf(m) >= 0) mood = m; });
  if (/coffee|food|warm|sunset/.test(t)) mood = 'warm'; if (/forest|garden|eco|green/.test(t)) mood = 'nature';
  if (/gold|premium|royal/.test(t)) mood = 'luxury'; if (/app|software|\bai\b|digital/.test(t)) mood = 'tech';
  var layout = /grid|gallery|list/.test(t) ? 'grid' : /split|half|side/.test(t) ? 'split' : 'hero';
  return { mood: mood, layout: layout, palette: paletteFromMood(mood, t.length) }; }
function searchDepartments(depts, q, group) { q = (q || '').toLowerCase();
  return depts.filter(function (d) { return (group === 'All' || d.group === group) && (!q || (d.name + ' ' + d.group + ' ' + d.tutorial + ' ' + d.tools.join(' ') + ' ' + d.fields.map(function (f) { return f.label; }).join(' ') + ' ' + d.templates.map(function (t) { return t.name; }).join(' ')).toLowerCase().indexOf(q) >= 0); }); }
function duplicateProject(p, now) { var c = JSON.parse(JSON.stringify(p)); c.id = uniqueId('p'); c.name = p.name + ' copy'; c.updated = now; c.revisions = (p.revisions || []).slice(); return c; }
function brandCheck(p, brand) { p = p || {}; p.palette = validPalette(p.palette); if (!brand || !brand.palette) return { ok: true, notes: ['Brand palette set nahi hai'] };
  var notes = [], match = p.palette.filter(function (c) { return brand.palette.indexOf(c) >= 0; }).length;
  if (match < 2) notes.push('Sirf ' + match + ' rang brand palette se milte hain'); else notes.push(match + ' rang brand palette se milte hain');
  if (brand.font && p.font !== brand.font) notes.push('Font brand se alag hai (' + p.font + ' vs ' + brand.font + ')');
  return { ok: notes.length === 1 && match >= 2, notes: notes }; }
function svgExport(p) { var esc = escapeHtml; p.palette = validPalette(p.palette);
  return '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">'
    + '<rect width="1200" height="800" fill="' + p.palette[3] + '"/>'
    + '<rect width="1200" height="180" fill="' + p.palette[0] + '"/>'
    + '<circle cx="1020" cy="620" r="150" fill="' + p.palette[1] + '"/>'
    + '<rect x="80" y="560" width="420" height="26" rx="13" fill="' + p.palette[2] + '"/>'
    + '<text x="80" y="330" font-family="' + esc(p.font) + '" font-size="72" font-weight="bold" fill="' + p.palette[4] + '">' + esc(p.title) + '</text>'
    + '<text x="80" y="410" font-family="' + esc(p.font) + '" font-size="36" fill="' + p.palette[4] + '">' + esc(p.subtitle) + '</text></svg>'; }
return { escapeHtml: escapeHtml, isHex: isHex, validPalette: validPalette, uniqueId: uniqueId, normalizeProject: normalizeProject, hsl: hsl, paletteFromMood: paletteFromMood, contrast: contrast, qualityReport: qualityReport, parsePrompt: parsePrompt,
  searchDepartments: searchDepartments, duplicateProject: duplicateProject, brandCheck: brandCheck, svgExport: svgExport, MOODS: MOODS };
});

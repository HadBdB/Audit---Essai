/* Mortsauf – saisie terrain hors ligne de l'audit patrimoine. Aucun appel réseau : tout reste sur l'appareil. */
'use strict';
const C = window.CONFIG;
const APP = 'Mortsauf';
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ETATS = C.lists.L_Etat;
const BAD = e => e === 'Mauvais' || e === 'Hors service / Inexistant';
const TECH = Object.fromEntries(C.technique.map(r => [r.row, r]));
const STD = C.technique.filter(r => r.comp);                       // lignes composant pré-remplies
const GENERAL_ROWS = C.technique.filter(r => !r.lot).map(r => r.row);
const lotFreeRows = l => C.technique.filter(r => r.lot === l && !r.comp).map(r => r.row);

/* Emplacements des photos du rapport (feuille, plage fusionnée de la trame) */
const SLOTS = [
  { k: 'principale', label: 'Photo principale (page de garde)', sheet: 'Page de garde', rng: 'B20:H33', req: 1 },
  { k: 'facade_nord', label: 'Façade Nord', sheet: 'Plans', rng: 'B47:I58', req: 1 },
  { k: 'facade_sud', label: 'Façade Sud', sheet: 'Plans', rng: 'B61:I72', req: 1 },
  { k: 'facade_est', label: 'Façade Est', sheet: 'Plans', rng: 'B75:I86', req: 1 },
  { k: 'facade_ouest', label: 'Façade Ouest', sheet: 'Plans', rng: 'B89:I100', req: 1 },
  { k: 'plan_masse', label: 'Plan de masse (souvent au bureau)', sheet: 'Plans', rng: 'B7:I24', req: 0 },
  { k: 'vue_aerienne', label: 'Vue aérienne (souvent au bureau)', sheet: 'Plans', rng: 'B27:I44', req: 0 }
];

const ui = { audit: null, tab: 'visite', lot: null, photoTarget: null, slotTarget: null, focus: null };
const thumbs = new Map();

/* ---------------- IndexedDB (nom de base inchangé : les audits existants sont conservés) ---------------- */
let db;
function openDB() {
  return new Promise((ok, ko) => {
    const rq = indexedDB.open('auditGray', 1);
    rq.onupgradeneeded = () => {
      rq.result.createObjectStore('audits', { keyPath: 'id' });
      rq.result.createObjectStore('photos', { keyPath: 'id' });
    };
    rq.onsuccess = () => { db = rq.result; ok(); };
    rq.onerror = () => ko(rq.error);
  });
}
function tx(store, mode, fn) {
  return new Promise((ok, ko) => {
    const t = db.transaction(store, mode); const s = t.objectStore(store);
    const r = fn(s); t.oncomplete = () => ok(r && r.result); t.onerror = () => ko(t.error); t.onabort = () => ko(t.error);
  });
}
const dbAll = s => tx(s, 'readonly', st => st.getAll());
const dbGet = (s, k) => tx(s, 'readonly', st => st.get(k));
const dbPut = (s, v) => tx(s, 'readwrite', st => st.put(v));
const dbDel = (s, k) => tx(s, 'readwrite', st => st.delete(k));

/* ---------------- Modèle de données v2 : « items » indépendants des lignes de la trame ----------------
   item = { id, base (ligne de la trame si composant pré-rempli, sinon null), lot, comp, ouv, loc, rep, an,
            etat, cts: [constats], pr, q, ord }
   Les lignes de la trame ne sont attribuées qu'à l'export (voir allocate). */
function migrate(a) {
  if (!a.items) a.items = {};
  if (!a.rp) a.rp = {};
  if (a.t) {                                    // ancien format (une clé par ligne de la trame)
    Object.entries(a.t).forEach(([r, d]) => {
      r = +r; const o = TECH[r]; if (!o) return;
      const id = (o.comp ? 'r' : 'x') + r;
      a.items[id] = {
        id, base: o.comp ? r : null, lot: o.lot || d.lot || '', comp: d.comp || o.comp || '',
        ouv: d.ouv || '', loc: d.loc || '', rep: '', an: d.an || '', etat: d.etat || '',
        cts: d.ct ? [d.ct] : [], pr: d.pr || '', q: d.q || '', ord: r
      };
    });
    a.ph.forEach(p => { if (p.row != null) { p.item = (TECH[p.row] && TECH[p.row].comp ? 'r' : 'x') + p.row; delete p.row; } });
    delete a.t;
  }
  a.ver = 2;
  return a;
}
const stdId = r => 'r' + r;
function getItem(id) {
  if (ui.audit.items[id]) return ui.audit.items[id];
  const r = +id.slice(1), o = TECH[r];
  return { id, base: r, lot: o.lot, comp: o.comp, ouv: '', loc: '', rep: '', an: '', etat: '', cts: [], pr: '', q: '', ord: r, virtual: true };
}
function mutItem(id) {                          // matérialise un item virtuel avant modification
  const it = getItem(id);
  if (it.virtual) { delete it.virtual; ui.audit.items[id] = it; }
  return it;
}
const itemPhotos = id => ui.audit.ph.filter(p => p.item === id).sort((a, b) => a.num - b.num);
function hasContent(it, a = ui.audit) {
  return !!(it.etat || it.cts.length || it.pr || it.q || it.ouv || it.loc || it.rep || it.an || a.ph.some(p => p.item === it.id));
}
const locText = it => [it.loc, it.rep].filter(Boolean).join(' – ');
function constatOf(lot, ct) { return (C.constats[lot] || []).find(x => x.c === ct); }

/* Items d'un lot, dans l'ordre d'affichage : chaque composant pré-rempli suivi de ses duplications, puis les ajouts libres */
function lotItems(l, a = ui.audit) {
  const extra = Object.values(a.items).filter(it => it.lot === l && it.base == null).sort((x, y) => x.ord - y.ord);
  const out = [];
  STD.filter(r => r.lot === l).forEach(r => {
    out.push(a === ui.audit ? getItem(stdId(r.row)) : (a.items[stdId(r.row)] || { id: stdId(r.row), base: r.row, lot: l, comp: r.comp, cts: [], virtual: true }));
    extra.filter(it => it.src === stdId(r.row)).forEach(it => out.push(it));
  });
  extra.filter(it => !it.src || !STD.some(r => stdId(r.row) === it.src)).forEach(it => out.push(it));
  return out;
}

/* Contrôles de complétude */
function itemIssues(it, group) {
  const w = [];
  if (BAD(it.etat) && !it.cts.length) w.push('constat à choisir');
  if (it.cts.length && !it.etat) w.push('état à renseigner');
  if (it.base == null && !it.comp) w.push('composant à préciser');
  if (group > 1 && !it.loc && !it.rep) w.push('à localiser');
  return w;
}
function groupSize(it, a = ui.audit) {
  const key = it.base != null ? stdId(it.base) : it.src;
  if (!key) return 1;
  return 1 + Object.values(a.items).filter(x => x.src === key).length;
}
function itemStatus(it) {
  if (itemIssues(it, groupSize(it)).length) return 'warn';
  return it.etat ? 'done' : '';
}

/* ---------------- Attribution des lignes de la trame (export) ----------------
   - composant pré-rempli : sa ligne d'origine pour le 1er constat ;
   - duplications, ajouts et constats supplémentaires : lignes libres du lot, puis lignes 171-190 (lot écrit en colonne B). */
function allocate(a) {
  const used = new Set(), out = [], overflow = [];
  const general = GENERAL_ROWS.slice();
  const take = l => {
    const r = lotFreeRows(l).find(x => !used.has(x)) ?? general.find(x => !used.has(x));
    if (r != null) used.add(r);
    return r;
  };
  STD.forEach(r => used.add(r.row));
  C.lists.L_Lots.forEach(l => {
    lotItems(l, a).forEach(it => {
      if (it.virtual || !hasContent(it, a)) return;
      const cts = it.cts.length ? it.cts : [''];
      const lines = [];
      cts.forEach((ct, i) => {
        const row = i === 0 && it.base != null ? it.base : take(l);
        if (row == null) { overflow.push({ it, ct }); return; }
        lines.push({ row, ct, main: lines.length === 0 });
      });
      if (lines.length) out.push({ it, lines });
    });
  });
  return { out, overflow, free: lotFreeRowsLeft(used) };
}
function lotFreeRowsLeft(used) {
  const left = {};
  C.lists.L_Lots.forEach(l => left[l] = lotFreeRows(l).filter(r => !used.has(r)).length);
  left._general = GENERAL_ROWS.filter(r => !used.has(r)).length;
  return left;
}

/* ---------------- Sauvegarde auto ---------------- */
let saveTimer = null;
function touch() {
  ui.audit.updated = Date.now();
  $('#save').textContent = '…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 300);
}
async function flush() {
  clearTimeout(saveTimer); saveTimer = null;
  if (!ui.audit) return;
  try {
    await dbPut('audits', ui.audit);
    $('#save').textContent = '✓ ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch (e) { $('#save').textContent = '⚠ non enregistré'; toast('Erreur d\'enregistrement : ' + e.message); }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && saveTimer) flush(); });
window.addEventListener('pagehide', () => { if (saveTimer) flush(); });

function toast(m, ms = 3000) {
  const d = document.createElement('div'); d.className = 'toast'; d.setAttribute('role', 'status'); d.textContent = m;
  document.body.appendChild(d); setTimeout(() => d.remove(), ms);
}

/* ---------------- Accueil ---------------- */
async function home() {
  if (saveTimer) await flush();
  ui.audit = null; ui.lot = null;
  $('#tabs').classList.add('hidden'); $('#title').textContent = APP; $('#save').textContent = '';
  const audits = (await dbAll('audits')).sort((a, b) => b.updated - a.updated);
  const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
  let est = '';
  if (navigator.storage && navigator.storage.estimate) {
    const e = await navigator.storage.estimate(); est = `Stockage utilisé : ${(e.usage / 1048576).toFixed(1)} Mo sur ${(e.quota / 1048576 / 1024).toFixed(1)} Go disponibles.`;
  }
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  $('#main').innerHTML = `
    <div class="brand"><img src="icon-192.png" alt=""><div><b>${APP}</b><div class="mut">Audit du patrimoine bâti – saisie terrain</div></div></div>
    ${!standalone ? '<div class="alert">Pour un usage hors ligne fiable, installez l\'application sur l\'écran d\'accueil (Safari : Partager › Sur l\'écran d\'accueil ; Chrome : ⋮ › Installer l\'application).</div>' : ''}
    ${!persisted ? '<div class="alert">Le stockage n\'est pas garanti par le navigateur : exportez chaque audit (ZIP) en fin de visite. <button type="button" class="btn sec" id="bPersist">Demander un stockage persistant</button></div>' : ''}
    <div class="card"><h2>Nouvel audit</h2>
      <label class="f"><span>Bâtiment</span><select id="newBat"><option value="">— Choisir —</option>
      ${C.batiments.map((b, i) => `<option value="${i}">${esc(b.libelle)} (${esc(b.code)})</option>`).join('')}</select></label>
      <button type="button" class="btn big" id="bNew">Créer l'audit</button></div>
    <div class="card"><h2>Audits sur cette tablette (${audits.length})</h2>
      ${audits.length ? audits.map(a => {
        const unsaved = !a.exported || a.updated > a.exported;
        return `<div class="card audit"><div><b>${esc(a.libelle)}</b><div class="mut">${esc(a.code)} · modifié ${new Date(a.updated).toLocaleString('fr-FR')} · ${a.ph.length} photo(s)</div>
          <div class="mut" style="color:${unsaved ? 'var(--warn)' : 'var(--ok)'}">${unsaved ? '⚠ Modifications non exportées' : '✓ Exporté le ' + new Date(a.exported).toLocaleString('fr-FR')}</div></div>
          <div><button type="button" class="btn" data-open="${esc(a.id)}">Ouvrir</button><button type="button" class="btn sec" data-del="${esc(a.id)}" aria-label="Supprimer">🗑</button></div></div>`;
      }).join('') : '<p class="mut">Aucun audit.</p>'}
    </div>
    <div class="card"><h2>Restaurer une sauvegarde</h2><p class="mut">Recharge un ZIP exporté par cette application (données + photos).</p>
      <button type="button" class="btn sec" id="bRestore">Choisir un fichier ZIP</button></div>
    <p class="mut">${est} Trame : ${esc(C.source)} – bibliothèques du ${esc(C.version)}.</p>`;
  $('#bNew').onclick = createAudit;
  $('#bRestore').onclick = () => $('#fileZip').click();
  const bp = $('#bPersist'); if (bp) bp.onclick = async () => { const ok = await navigator.storage.persist(); toast(ok ? 'Stockage persistant accordé' : 'Refusé par le navigateur – installez l\'application puis réessayez'); home(); };
  $('#main').querySelectorAll('[data-open]').forEach(b => b.onclick = () => openAudit(b.dataset.open));
  $('#main').querySelectorAll('[data-del]').forEach(b => b.onclick = () => deleteAudit(b.dataset.del));
}

async function createAudit() {
  const i = $('#newBat').value; if (i === '') return toast('Choisissez un bâtiment');
  const b = C.batiments[i];
  const a = {
    id: b.code + '-' + Date.now().toString(36), libelle: b.libelle, code: b.code, nom: b.nom, ver: 2,
    created: Date.now(), updated: Date.now(), exported: 0, nextNum: 1,
    v: { 'Historique!D20': new Date().toISOString().slice(0, 10) }, items: {}, f: {}, ph: [], rp: {}
  };
  await dbPut('audits', a); openAudit(a.id);
}
async function deleteAudit(id) {
  const a = await dbGet('audits', id);
  const warn = (!a.exported || a.updated > a.exported) ? '\n\n⚠ Cet audit contient des modifications NON exportées.' : '';
  if (!confirm(`Supprimer définitivement l'audit « ${a.libelle} » et ses photos de cette tablette ?${warn}`)) return;
  for (const p of a.ph) await dbDel('photos', p.id);
  for (const r of Object.values(a.rp || {})) await dbDel('photos', r.id);
  await dbDel('audits', id); home();
}
async function openAudit(id) {
  ui.audit = migrate(await dbGet('audits', id)); ui.lot = null;
  $('#title').textContent = ui.audit.libelle; $('#tabs').classList.remove('hidden');
  show(ui.tab);
}

/* ---------------- Navigation ---------------- */
$('#bHome').onclick = home;
$('#tabs').addEventListener('click', e => { const t = e.target.closest('[data-t]'); if (t) { if (t.dataset.t === 'tech') ui.lot = null; show(t.dataset.t); } });
function show(t) {
  ui.tab = t;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  ({ visite: rVisite, ident: rIdent, fonct: rFonct, tech: rTech, rapport: rRapport, photos: rPhotos, export: rExport })[t]();
  window.scrollTo(0, 0);
}

/* ---------------- Champs génériques ---------------- */
function field(f) {
  const v = ui.audit.v[f.cell] ?? '';
  const cls = v !== '' ? 'filled' : '';
  const ph = f.defaut != null ? `placeholder="Trame : ${esc(f.defaut)}"` : '';
  let inp;
  if (f.type === 'list' && f.list === 'L_Auditeurs') {
    inp = `<input data-cell="${esc(f.cell)}" class="${cls}" list="dl_aud" value="${esc(v)}"><datalist id="dl_aud">${C.lists.L_Auditeurs.map(o => `<option value="${esc(o)}">`).join('')}</datalist>`;
  } else if (f.type === 'list') {
    const opts = C.lists[f.list] || [];
    inp = `<select data-cell="${esc(f.cell)}" class="${cls}"><option value="">${f.defaut != null ? '(trame : ' + esc(f.defaut) + ')' : '—'}</option>${opts.map(o => `<option${String(o) === String(v) ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  } else if (f.type === 'textarea') {
    inp = `<textarea data-cell="${esc(f.cell)}" class="${cls}">${esc(v)}</textarea>`;
  } else {
    const ty = f.type === 'number' ? 'number" inputmode="decimal" step="any' : f.type === 'date' ? 'date' : 'text';
    inp = `<input type="${ty}" data-cell="${esc(f.cell)}" class="${cls}" value="${esc(v)}" ${ph}>`;
  }
  return `<label class="f"><span>${esc(f.label)}</span>${inp}</label>`;
}
function bindCells(root) {
  root.querySelectorAll('[data-cell]').forEach(el => {
    const h = () => {
      const v = el.value.trim();
      if (el.type === 'number' && v !== '' && !isFinite(+v)) { toast('Nombre invalide'); return; }
      if (v === '') delete ui.audit.v[el.dataset.cell]; else ui.audit.v[el.dataset.cell] = v;
      el.classList.toggle('filled', v !== ''); touch();
    };
    el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', h);
  });
}

/* ---------------- Onglets simples ---------------- */
function rVisite() {
  const b = C.batiments.find(x => x.code === ui.audit.code) || {};
  $('#main').innerHTML = `<div class="card"><h2>${esc(ui.audit.libelle)}</h2><p class="mut">${esc(b.code)} – ${esc(b.adresse)} – ${esc(b.surface)} m²</p></div>
    <div class="card"><h2>Réalisation de la visite</h2><div class="grid">${C.visite.map(field).join('')}</div></div>`;
  bindCells($('#main'));
}
function rIdent() {
  const secs = {};
  C.identification.forEach(f => (secs[f.section] = secs[f.section] || []).push(f));
  const terr = [], bur = [];
  Object.entries(secs).forEach(([s, fs]) => {
    const t = fs.filter(f => f.terrain), o = fs.filter(f => !f.terrain);
    if (t.length) terr.push(`<div class="card"><h3>${esc(s)}</h3><div class="grid">${t.map(field).join('')}</div></div>`);
    if (o.length) bur.push(`<h3>${esc(s)}</h3><div class="grid">${o.map(field).join('')}</div>`);
  });
  $('#main').innerHTML = `<p class="mut">Les données de la liste du patrimoine et les propositions automatiques restent calculées dans la trame.</p>${terr.join('')}
    <div class="card"><details><summary>Autres champs (normalement complétés au bureau)</summary>${bur.join('')}</details></div>`;
  bindCells($('#main'));
}
function rFonct() {
  const f = ui.audit.f; let theme = '', h = '';
  C.fonctionnel.forEach(r => {
    if (r.theme !== theme) { if (theme) h += '</div>'; theme = r.theme; h += `<div class="card"><h3>${esc(theme)}</h3>`; }
    const d = f[r.row] || {};
    h += `<div style="margin:12px 0"><b>${esc(r.critere)}</b><div class="chips" style="margin-top:6px">${C.lists.L_Satisfaction.map(s =>
      `<button type="button" class="chip${d.a === s ? ' on' : ''}" data-fr="${r.row}" data-a="${esc(s)}">${esc(s)}</button>`).join('')}</div>
      <input type="text" placeholder="Commentaire" data-fc="${r.row}" value="${esc(d.c || '')}" style="margin-top:6px"></div>`;
  });
  $('#main').innerHTML = h + '</div>';
  $('#main').querySelectorAll('[data-fr]').forEach(b => b.onclick = () => {
    const d = f[b.dataset.fr] = f[b.dataset.fr] || {};
    d.a = d.a === b.dataset.a ? '' : b.dataset.a; touch();
    b.parentNode.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c.dataset.a === d.a));
  });
  $('#main').querySelectorAll('[data-fc]').forEach(i => i.oninput = () => { (f[i.dataset.fc] = f[i.dataset.fc] || {}).c = i.value; touch(); });
}

/* ---------------- État technique ---------------- */
function rTech() { ui.lot ? rLot() : rLots(); }
function rLots() {
  const { overflow } = allocate(ui.audit);
  $('#main').innerHTML = `<p class="mut">Choisir un lot. Pour chaque élément : état, constat(s), type d'ouvrage et localisation.
    « ⧉ Dupliquer » sépare un élément en plusieurs (par étage, par aile…). Nature, criticité, préconisation, coût et programmation sont calculés dans la trame.</p>
    ${overflow.length ? `<div class="alert">⚠ ${overflow.length} constat(s) ne tiennent plus dans les lignes de la trame : voir l'onglet Export.</div>` : ''}` +
    C.lists.L_Lots.map(l => {
      const its = lotItems(l);
      const done = its.filter(it => it.etat).length;
      const warn = its.filter(it => itemStatus(it) === 'warn').length;
      return `<button type="button" class="lot" data-lot="${esc(l)}"><span>${esc(l)}</span><span>${warn ? `<span class="badge" style="color:var(--warn)">⚠ ${warn}</span> ` : ''}<span class="badge">${done} / ${its.length}</span></span></button>`;
    }).join('');
  $('#main').querySelectorAll('[data-lot]').forEach(b => b.onclick = () => { ui.lot = b.dataset.lot; rLot(); window.scrollTo(0, 0); });
}
function capacityText(l) {
  const { free } = allocate(ui.audit);
  return `Lignes libres dans la trame : ${free[l]} pour ce lot + ${free._general} communes`;
}
function rLot() {
  const l = ui.lot, its = lotItems(l);
  $('#main').innerHTML = `<button type="button" class="btn sec" id="bBack">‹ Lots</button><h2>${esc(l)}</h2>
    <p class="mut" id="cap">${esc(capacityText(l))}</p>
    <div id="rows">${its.map(cardHtml).join('')}</div>
    <button type="button" class="btn big sec" id="bAdd">+ Ajouter un autre composant</button>`;
  $('#bBack').onclick = () => { ui.lot = null; rLots(); };
  $('#bAdd').onclick = () => { const it = newItem({ lot: l }); rLot(); focusItem(it.id); };
  its.forEach(it => bindCard(it.id));
  if (ui.focus) { focusItem(ui.focus); ui.focus = null; }
}
function focusItem(id) {
  const el = document.getElementById('i-' + id);
  if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1500); }
}
function newItem(o) {
  const id = 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const it = Object.assign({ id, base: null, lot: ui.lot, comp: '', ouv: '', loc: '', rep: '', an: '', etat: '', cts: [], pr: '', q: '', ord: Date.now() }, o, { id });
  ui.audit.items[id] = it; touch();
  return it;
}
function duplicate(id) {
  const s = getItem(id);
  const src = s.base != null ? stdId(s.base) : (s.src || null);
  const it = newItem({ lot: s.lot, comp: s.comp, ouv: s.ouv, loc: s.loc, rep: '', an: s.an, etat: s.etat, cts: s.cts.slice(), pr: '', q: '', src });
  if (s.virtual) mutItem(id);
  toast('Élément dupliqué : précisez sa localisation');
  ui.focus = it.id; rLot();
}

function cardHtml(it) {
  const lot = it.lot, std = it.base != null, n = groupSize(it);
  const issues = itemIssues(it, n);
  const ouvs = C.ouvrages[lot] || [];
  const unit = (ouvs.find(o => o.n === it.ouv) || {}).u;
  const opt = (list, v) => list.map(o => `<option${String(o) === String(v ?? '') ? ' selected' : ''}>${esc(o)}</option>`).join('');
  const avail = (C.constats[lot] || []).map(x => x.c).filter(c => !it.cts.includes(c));
  const reps = [...new Set(Object.values(ui.audit.items).map(x => x.rep).filter(Boolean))];
  const cts = it.cts.map(c => {
    const k = constatOf(lot, c) || {};
    return `<div class="ct"><div><b>${esc(c)}</b>${k.preco ? `<div class="mut">→ ${esc(k.preco)} · ${esc(k.nat)} · crit. ${esc(k.crit)}${k.f ? ` · forfait ${esc(k.f)} € HT × quantité` : ''}</div>` : ''}</div>
      <button type="button" class="x" data-rmct="${esc(c)}" aria-label="Retirer le constat">✕</button></div>`;
  }).join('');
  const title = it.comp || 'Nouveau composant';
  const where = locText(it);
  return `<div class="card row ${itemStatus(it)}${std ? '' : ' dup'}" id="i-${esc(it.id)}">
    <div class="hd"><b>${std ? `N° ${it.base - 6} – ` : '⧉ '}${esc(title)}</b>${where ? `<span class="badge">📍 ${esc(where)}</span>` : (n > 1 ? '<span class="badge" style="color:var(--warn)">📍 à localiser</span>' : '')}</div>
    ${issues.length ? `<div class="mut" style="color:var(--warn)">⚠ ${esc(issues.join(' · '))}</div>` : ''}
    ${std ? '' : `<label class="f"><span>Composant</span><input data-k="comp" list="dlc-${esc(it.id)}" value="${esc(it.comp)}" placeholder="Choisir ou saisir"><datalist id="dlc-${esc(it.id)}">${(C.composants[lot] || []).map(o => `<option value="${esc(o)}">`).join('')}</datalist></label>`}
    <div class="grid">
      <label class="f"><span>Localisation</span><select data-k="loc"><option value="">—</option>${opt(C.lists.L_Localisation, it.loc)}</select></label>
      <label class="f"><span>Repère précis (aile, pièce, n° de salle…)</span><input data-k="rep" list="dlr" value="${esc(it.rep)}" placeholder="ex. Aile Nord – salle 12"><datalist id="dlr">${reps.map(o => `<option value="${esc(o)}">`).join('')}</datalist></label>
    </div>
    <div class="chips" style="margin-top:4px">${ETATS.map(e => `<button type="button" class="chip e-${esc(e.split(' ')[0])}${it.etat === e ? ' on' : ''}" data-etat="${esc(e)}">${esc(e)}</button>`).join('')}</div>
    <div class="f"><span class="lbl">Constat(s)</span>${cts}
      <select data-addct><option value="">${it.cts.length ? '+ Ajouter un autre constat' : '+ Choisir un constat'}</option>${opt(avail, '')}</select></div>
    <div class="grid">
      <label class="f"><span>Type d'ouvrage</span><select data-k="ouv"><option value="">—</option>${opt(ouvs.map(o => o.n), it.ouv)}</select></label>
      <label class="f"><span>Quantité${unit ? ' (' + esc(unit) + ')' : ''}</span><input data-k="q" type="number" inputmode="decimal" step="any" min="0" value="${esc(it.q)}"></label>
    </div>
    <label class="f"><span>Précisions</span><textarea data-k="pr" rows="2">${esc(it.pr)}</textarea></label>
    <details${it.an ? ' open' : ''}><summary>Année de mise en service</summary>
      <label class="f"><input data-k="an" type="number" inputmode="numeric" min="1500" max="2100" value="${esc(it.an)}"></label></details>
    <div class="acts"><button type="button" class="btn sec" data-cam>📷 Photo</button><button type="button" class="btn sec" data-gal>🖼 Galerie</button>
      <button type="button" class="btn sec" data-dup>⧉ Dupliquer</button>${std ? '' : '<button type="button" class="btn sec" data-rm>🗑 Retirer</button>'}</div>
    <div class="thumbs">${itemPhotos(it.id).map(thumbHtml).join('')}</div>
  </div>`;
}
let redrawing = false;
function bindCard(id) {
  const el = document.getElementById('i-' + id); if (!el) return;
  const redraw = () => {
    const cur = document.getElementById('i-' + id); if (!cur || redrawing) return;
    const n = document.createElement('div'); n.innerHTML = cardHtml(getItem(id));
    redrawing = true;
    try { cur.replaceWith(n.firstElementChild); } finally { redrawing = false; }
    bindCard(id);
    const cap = $('#cap'); if (cap) cap.textContent = capacityText(ui.lot);
  };
  el.querySelectorAll('[data-etat]').forEach(b => b.onclick = () => { const it = mutItem(id); it.etat = it.etat === b.dataset.etat ? '' : b.dataset.etat; touch(); redraw(); });
  el.querySelectorAll('select[data-k]').forEach(s => s.onchange = () => { mutItem(id)[s.dataset.k] = s.value; touch(); redraw(); });
  el.querySelectorAll('input[data-k],textarea[data-k]').forEach(i => {
    i.oninput = () => {
      if (i.type === 'number' && i.value !== '' && !isFinite(+i.value)) return;
      mutItem(id)[i.dataset.k] = i.value.trim(); touch();
    };
    if (i.dataset.k === 'rep' || i.dataset.k === 'comp') i.onchange = redraw;
  });
  const add = el.querySelector('[data-addct]');
  add.onchange = () => { if (!add.value) return; const it = mutItem(id); it.cts.push(add.value); touch(); redraw(); };
  el.querySelectorAll('[data-rmct]').forEach(b => b.onclick = () => { const it = mutItem(id); it.cts = it.cts.filter(c => c !== b.dataset.rmct); touch(); redraw(); });
  el.querySelector('[data-cam]').onclick = () => { ui.photoTarget = id; ui.slotTarget = null; $('#fileCam').click(); };
  el.querySelector('[data-gal]').onclick = () => { ui.photoTarget = id; ui.slotTarget = null; $('#fileGal').click(); };
  el.querySelector('[data-dup]').onclick = () => duplicate(id);
  const rm = el.querySelector('[data-rm]');
  if (rm) rm.onclick = async () => {
    if (!confirm('Retirer cet élément et ses photos ?')) return;
    for (const p of itemPhotos(id)) await removePhoto(p.id, true);
    delete ui.audit.items[id]; touch(); rLot();
  };
  bindThumbs(el, redraw);
}

/* ---------------- Photos ---------------- */
function thumbHtml(p) {
  return `<div class="thumb"><img data-th="${esc(p.id)}" alt="Photo ${esc(p.num)}"><b>${esc(p.num)}</b><button type="button" data-delph="${esc(p.id)}" aria-label="Supprimer la photo ${esc(p.num)}">✕</button></div>`;
}
async function loadThumb(img) {
  const id = img.dataset.th;
  if (!thumbs.has(id)) { const rec = await dbGet('photos', id); if (rec) thumbs.set(id, URL.createObjectURL(rec.blob)); }
  if (thumbs.has(id)) img.src = thumbs.get(id);
}
async function bindThumbs(root, after) {
  root.querySelectorAll('[data-delph]').forEach(b => b.onclick = async () => {
    if (!confirm('Supprimer cette photo ?')) return;
    await removePhoto(b.dataset.delph); after();
  });
  for (const img of root.querySelectorAll('[data-th]')) await loadThumb(img);
}
async function removePhoto(id, silent) {
  ui.audit.ph = ui.audit.ph.filter(p => p.id !== id);
  await dbDel('photos', id);
  if (thumbs.has(id)) { URL.revokeObjectURL(thumbs.get(id)); thumbs.delete(id); }
  touch(); if (!silent) toast('Photo supprimée (son numéro n\'est pas réattribué)');
}
async function compress(file, px) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const k = Math.min(1, px / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas');
    cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    return await new Promise((ok, ko) => cv.toBlob(b => b ? ok(b) : ko(new Error('Compression impossible')), 'image/jpeg', 0.82));
  } finally { URL.revokeObjectURL(url); }
}
async function onFiles(e) {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length || !ui.audit) return;
  if (ui.slotTarget) return onSlotFile(files[0]);
  for (const f of files) {
    if (ui.audit.nextNum > C.photosMax) { toast(`Limite de ${C.photosMax} photos de la trame atteinte`); break; }
    try {
      const blob = await compress(f, 1600);
      const id = ui.audit.id + '-p' + ui.audit.nextNum + '-' + Date.now().toString(36);
      await dbPut('photos', { id, blob });
      ui.audit.ph.push({ id, num: ui.audit.nextNum++, item: ui.photoTarget, com: '', ts: Date.now() });
      if (ui.photoTarget) mutItem(ui.photoTarget);
      touch();
    } catch (err) { toast('Photo non enregistrée : ' + err.message); }
  }
  await flush();
  if (ui.tab === 'tech' && ui.photoTarget) {
    const el = document.getElementById('i-' + ui.photoTarget);
    if (el) { const n = document.createElement('div'); n.innerHTML = cardHtml(getItem(ui.photoTarget)); el.replaceWith(n.firstElementChild); bindCard(ui.photoTarget); }
  } else if (ui.tab === 'photos') rPhotos();
}
$('#fileCam').onchange = onFiles; $('#fileGal').onchange = onFiles;

function itemLabel(id) {
  if (!id) return 'Photo générale';
  const it = ui.audit.items[id] || (id[0] === 'r' ? getItem(id) : null);
  if (!it) return 'Élément supprimé';
  return `${it.lot} – ${it.comp || 'composant'}${locText(it) ? ' (' + locText(it) + ')' : ''}`;
}
function rPhotos() {
  const ph = [...ui.audit.ph].sort((a, b) => a.num - b.num);
  $('#main').innerHTML = `<div class="card"><h2>Photos des désordres (${ph.length})</h2>
    <p class="mut">Les photos prises depuis un élément de l'état technique y sont liées automatiquement. Elles vont dans l'onglet « Rapport photos » de la trame.
    Les façades et la photo principale se prennent dans l'onglet <b>Rapport</b>.</p>
    <button type="button" class="btn" id="pCam">📷 Photo générale</button><button type="button" class="btn sec" id="pGal">🖼 Galerie</button></div>
    ${ph.map(p => `<div class="card" style="display:flex;gap:12px;align-items:flex-start"><div class="thumbs" style="margin:0">${thumbHtml(p)}</div>
      <div style="flex:1"><div class="mut">${esc(itemLabel(p.item))}</div>
      <input type="text" placeholder="Commentaire" data-pc="${esc(p.id)}" value="${esc(p.com)}"></div></div>`).join('')}`;
  $('#pCam').onclick = () => { ui.photoTarget = null; ui.slotTarget = null; $('#fileCam').click(); };
  $('#pGal').onclick = () => { ui.photoTarget = null; ui.slotTarget = null; $('#fileGal').click(); };
  $('#main').querySelectorAll('[data-pc]').forEach(i => i.oninput = () => { ui.audit.ph.find(p => p.id === i.dataset.pc).com = i.value; touch(); });
  bindThumbs($('#main'), rPhotos);
}

/* ---------------- Photos du rapport (page de garde, façades, plans) ---------------- */
async function onSlotFile(f) {
  const k = ui.slotTarget; ui.slotTarget = null;
  try {
    const blob = await compress(f, 2000);
    const old = ui.audit.rp[k];
    const id = ui.audit.id + '-rp-' + k + '-' + Date.now().toString(36);
    await dbPut('photos', { id, blob });
    ui.audit.rp[k] = { id, ts: Date.now() };
    if (old) { await dbDel('photos', old.id); if (thumbs.has(old.id)) { URL.revokeObjectURL(thumbs.get(old.id)); thumbs.delete(old.id); } }
    touch(); await flush();
  } catch (err) { toast('Photo non enregistrée : ' + err.message); }
  if (ui.tab === 'rapport') rRapport();
}
function rRapport() {
  const rp = ui.audit.rp;
  const n = SLOTS.filter(s => s.req && rp[s.k]).length, nr = SLOTS.filter(s => s.req).length;
  $('#main').innerHTML = `<div class="card"><h2>Photos du rapport (${n} / ${nr})</h2>
    <p class="mut">Une photo par emplacement, insérée automatiquement à sa place dans la trame (page de garde, onglet Plans). Reprendre une photo remplace la précédente.</p></div>
    <div class="slots">${SLOTS.map(s => `<div class="card slot ${rp[s.k] ? 'done' : (s.req ? '' : 'opt')}">
      <b>${esc(s.label)}</b>
      <div class="sp">${rp[s.k] ? `<img data-th="${esc(rp[s.k].id)}" alt="${esc(s.label)}">` : '<span class="mut">Aucune photo</span>'}</div>
      <div><button type="button" class="btn sec" data-scam="${s.k}">📷 Photo</button><button type="button" class="btn sec" data-sgal="${s.k}">🖼 Galerie</button>
      ${rp[s.k] ? `<button type="button" class="btn sec" data-sdel="${s.k}" aria-label="Supprimer">🗑</button>` : ''}</div></div>`).join('')}</div>`;
  $('#main').querySelectorAll('[data-scam]').forEach(b => b.onclick = () => { ui.slotTarget = b.dataset.scam; $('#fileCam').click(); });
  $('#main').querySelectorAll('[data-sgal]').forEach(b => b.onclick = () => { ui.slotTarget = b.dataset.sgal; $('#fileGal').click(); });
  $('#main').querySelectorAll('[data-sdel]').forEach(b => b.onclick = async () => {
    if (!confirm('Supprimer cette photo ?')) return;
    const r = ui.audit.rp[b.dataset.sdel]; delete ui.audit.rp[b.dataset.sdel];
    await dbDel('photos', r.id); touch(); rRapport();
  });
  $('#main').querySelectorAll('[data-th]').forEach(loadThumb);
}

/* ---------------- Export : fichier d'import trame (TSV) ---------------- */
function buildImport(a) {
  const L = [];
  const e = s => String(s).replace(/\\/g, '\\\\').replace(/\t/g, ' ').replace(/\r?\n/g, '\\n');
  const add = (ref, v, t = 's') => { const i = ref.lastIndexOf('!'); L.push([ref.slice(0, i), ref.slice(i + 1), t, e(v)].join('\t')); };
  add('Page de garde!B9', a.libelle);
  const types = {}; [...C.visite, ...C.identification].forEach(f => types[f.cell] = f.type);
  Object.entries(a.v).forEach(([k, v]) => add(k, v, types[k] === 'number' ? 'n' : types[k] === 'date' ? 'd' : 's'));
  Object.entries(a.f).forEach(([r, d]) => { if (d.a !== undefined) add(`Etat fonctionnel!D${r}`, d.a); if (d.c !== undefined) add(`Etat fonctionnel!F${r}`, d.c); });

  const S = 'Etat technique!', { out, overflow } = allocate(a), firstRow = {};
  out.forEach(({ it, lines }) => {
    const main = lines[0].row;
    firstRow[it.id] = main;
    const loc = locText(it);
    lines.forEach((ln, i) => {
      const r = ln.row, o = TECH[r];
      if (!o.lot) add(S + 'B' + r, it.lot);
      if (it.comp && it.comp !== o.comp) add(S + 'C' + r, it.comp);
      if (it.ouv) add(S + 'D' + r, it.ouv);
      if (loc) add(S + 'E' + r, loc);
      if (it.an) add(S + 'F' + r, it.an, 'n');
      if (it.etat) add(S + 'I' + r, it.etat);
      if (ln.ct) add(S + 'J' + r, ln.ct);
      let pr = i === 0 ? it.pr : `Constat complémentaire du N° ${main - 6}`;
      if (i === 0) {
        const lost = overflow.filter(x => x.it === it).map(x => x.ct).filter(Boolean);
        if (lost.length) pr = (pr ? pr + '\n' : '') + 'Autres constats (hors capacité de la trame) : ' + lost.join(' ; ');
      }
      if (pr) add(S + 'K' + r, pr);
      if (it.q) add(S + 'P' + r, it.q, 'n');
    });
  });
  const byItem = {};
  a.ph.slice().sort((x, y) => x.num - y.num).forEach(p => {
    let com = p.com || '';
    const r = p.item ? firstRow[p.item] : null;
    if (r) {
      if (!byItem[p.item]) { byItem[p.item] = 1; add(S + 'V' + r, p.num, 'n'); }
      else com = `Lié au N° ${r - 6}` + (com ? ' : ' + com : '');
    }
    if (com) add('Rapport photos!G' + (8 + p.num), com);
  });
  SLOTS.forEach(s => { if (a.rp[s.k]) add(`${s.sheet}!${s.rng}`, `rapport/${s.k}.jpg`, 'img'); });
  const head = ['#AUDIT_TERRAIN', 'v2', a.code, a.libelle, new Date().toISOString(), C.version].map(e).join('\t');
  return '\ufeff' + head + '\r\n' + L.join('\r\n') + '\r\n';
}

/* ---------------- ZIP (sans compression, sans bibliothèque externe) ---------------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function makeZip(files) {
  const enc = new TextEncoder(), parts = [], cd = []; let off = 0;
  const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)), dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate());
  for (const f of files) {
    const name = enc.encode(f.name), data = f.data, crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, dt, true); h.setUint16(12, dd, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
    h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(h.buffer, name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, dt, true); c.setUint16(14, dd, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    cd.push(c.buffer, name);
    off += 30 + name.length + data.length;
  }
  const cdSize = cd.reduce((s, x) => s + x.byteLength, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, cdSize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...cd, e.buffer], { type: 'application/zip' });
}
async function readZip(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer()), dv = new DataView(buf.buffer), dec = new TextDecoder();
  let p = buf.length - 22; while (p >= 0 && dv.getUint32(p, true) !== 0x06054b50) p--;
  if (p < 0) throw new Error('ZIP illisible');
  const n = dv.getUint16(p + 10, true); let o = dv.getUint32(p + 16, true); const out = {};
  for (let i = 0; i < n; i++) {
    const meth = dv.getUint16(o + 10, true), csz = dv.getUint32(o + 20, true), nl = dv.getUint16(o + 28, true), xl = dv.getUint16(o + 30, true), cl = dv.getUint16(o + 32, true), lo = dv.getUint32(o + 42, true);
    const name = dec.decode(buf.subarray(o + 46, o + 46 + nl));
    const start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
    let data = buf.slice(start, start + csz);
    if (meth === 8) {
      if (typeof DecompressionStream === 'undefined') throw new Error('ZIP compressé non pris en charge sur cet appareil');
      data = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    } else if (meth !== 0) throw new Error('Méthode de compression non prise en charge');
    out[name] = data; o += 46 + nl + xl + cl;
  }
  return out;
}

async function buildExport(a) {
  await flush();
  const enc = new TextEncoder(), files = [];
  files.push({ name: `${a.code}_import_trame.tsv`, data: enc.encode(buildImport(a)) });
  files.push({ name: `${a.code}_sauvegarde.json`, data: enc.encode(JSON.stringify({ app: 'mortsauf', cfg: C.version, audit: a }, null, 1)) });
  const missing = [];
  for (const p of a.ph.slice().sort((x, y) => x.num - y.num)) {
    const rec = await dbGet('photos', p.id);
    if (!rec) { missing.push(p.num); continue; }
    files.push({ name: `${a.code}/${p.num}.jpg`, data: new Uint8Array(await rec.blob.arrayBuffer()) });
  }
  for (const s of SLOTS) {
    if (!a.rp[s.k]) continue;
    const rec = await dbGet('photos', a.rp[s.k].id);
    if (!rec) { missing.push(s.label); continue; }
    files.push({ name: `${a.code}/rapport/${s.k}.jpg`, data: new Uint8Array(await rec.blob.arrayBuffer()) });
  }
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '_');
  return { blob: makeZip(files), name: `Audit_${a.code}_${stamp}.zip`, missing };
}
async function markExported() { ui.audit.exported = Date.now(); await dbPut('audits', ui.audit); }

function rExport() {
  const a = ui.audit;
  const all = C.lists.L_Lots.flatMap(l => lotItems(l));
  const todo = all.filter(it => !it.etat);
  const warns = all.filter(it => itemStatus(it) === 'warn');
  const { out, overflow, free } = allocate(a);
  const nLines = out.reduce((s, x) => s + x.lines.length, 0);
  const nF = Object.values(a.f).filter(d => d.a).length;
  const missSlots = SLOTS.filter(s => s.req && !a.rp[s.k]);
  const unsaved = !a.exported || a.updated > a.exported;
  const canShare = !!(navigator.canShare && window.File);
  const link = it => `<li><a href="#" data-go="${esc(it.id)}" data-lot="${esc(it.lot)}">${esc(it.lot)} – ${esc(it.comp || 'composant')}${locText(it) ? ' (' + esc(locText(it)) + ')' : ''}</a>${itemIssues(it, groupSize(it)).length ? ' : ' + esc(itemIssues(it, groupSize(it)).join(', ')) : ''}</li>`;
  $('#main').innerHTML = `<div class="card"><h2>Contrôle de complétude</h2>
    <p>Éléments évalués : <b>${all.length - todo.length} / ${all.length}</b> · À vérifier : <b style="color:${warns.length ? 'var(--warn)' : 'inherit'}">${warns.length}</b><br>
    Critères fonctionnels : <b>${nF} / ${C.fonctionnel.length}</b> · Photos du rapport : <b>${SLOTS.filter(s => s.req && a.rp[s.k]).length} / ${SLOTS.filter(s => s.req).length}</b> · Photos des désordres : <b>${a.ph.length}</b><br>
    Lignes de la trame utilisées : <b>${nLines} / 184</b> (encore ${free._general} lignes communes libres)</p>
    ${overflow.length ? `<div class="alert">⚠ ${overflow.length} constat(s) dépassent la capacité de la trame (4 lignes libres par lot + 20 communes). Ils seront recopiés en « Précisions » de la ligne principale, sans chiffrage : regroupez des éléments ou complétez au bureau.</div>` : ''}
    ${warns.length ? `<details open><summary>À vérifier (${warns.length})</summary><ul>${warns.map(link).join('')}</ul></details>` : ''}
    ${todo.length ? `<details><summary>Sans état (${todo.length})</summary><ul>${todo.map(link).join('')}</ul></details>` : ''}
    ${missSlots.length ? `<p class="mut" style="color:var(--warn)">Photos du rapport manquantes : ${esc(missSlots.map(s => s.label).join(', '))}</p>` : ''}
    <p style="color:${unsaved ? 'var(--warn)' : 'var(--ok)'}">${unsaved ? '⚠ Des modifications n\'ont pas encore été exportées.' : '✓ Dernier export : ' + new Date(a.exported).toLocaleString('fr-FR')}</p></div>
    <div class="card"><h2>Exporter</h2><p class="mut">Le ZIP contient les données (fichier d'import pour la trame + sauvegarde complète), les photos des désordres (1.jpg, 2.jpg…) et les photos du rapport.</p>
    <button type="button" class="btn big" id="bZip">⬇ Enregistrer le ZIP</button>
    ${canShare ? '<button type="button" class="btn big sec" id="bShare">↗ Partager le ZIP (OneDrive, Fichiers…)</button>' : ''}</div>
    <div class="card"><h3>Au bureau</h3><ol class="mut"><li>Déposer le ZIP sur le PC (OneDrive de la mission).</li>
    <li>Ouvrir la trame vierge, Alt+F8 › <b>ImporterLotZips</b>, sélectionner les ZIP : une trame remplie par bâtiment, photos comprises.</li>
    <li>Contrôler la colonne « Contrôle de saisie » de l'état technique.</li></ol></div>`;
  $('#main').querySelectorAll('[data-go]').forEach(x => x.onclick = ev => { ev.preventDefault(); ui.lot = x.dataset.lot; ui.focus = x.dataset.go; show('tech'); });
  $('#bZip').onclick = async () => {
    const { blob, name, missing } = await buildExport(a);
    const url = URL.createObjectURL(blob), l = document.createElement('a'); l.href = url; l.download = name;
    document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    await markExported(); toast(missing.length ? `Export fait – photos introuvables : ${missing.join(', ')}` : 'ZIP enregistré – vérifiez sa présence dans Fichiers / Téléchargements', 5000);
    rExport();
  };
  const bs = $('#bShare');
  if (bs) bs.onclick = async () => {
    const { blob, name } = await buildExport(a);
    const file = new File([blob], name, { type: 'application/zip' });
    if (!navigator.canShare({ files: [file] })) return toast('Partage de fichier non pris en charge – utilisez « Enregistrer le ZIP »');
    try { await navigator.share({ files: [file], title: name }); await markExported(); rExport(); }
    catch (e) { if (e.name !== 'AbortError') toast('Partage impossible : ' + e.message); }
  };
}

/* ---------------- Restauration (avec contrôle de structure) ---------------- */
const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;
function checkAudit(a) {
  if (!a || typeof a !== 'object') throw new Error('Sauvegarde invalide');
  if (!SAFE_ID.test(a.id) || !/^[A-Z0-9-]{1,20}$/.test(a.code)) throw new Error('Identifiant d\'audit invalide');
  if (!Array.isArray(a.ph)) throw new Error('Liste de photos invalide');
  a.ph.forEach(p => { if (!SAFE_ID.test(p.id) || !Number.isInteger(p.num) || p.num < 1 || p.num > 999) throw new Error('Photo invalide'); });
  if (a.items) Object.values(a.items).forEach(it => { if (!SAFE_ID.test(it.id) || !Array.isArray(it.cts)) throw new Error('Élément invalide'); });
  if (a.rp) Object.entries(a.rp).forEach(([k, r]) => { if (!SLOTS.some(s => s.k === k) || !SAFE_ID.test(r.id)) throw new Error('Photo du rapport invalide'); });
  return a;
}
$('#fileZip').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const z = await readZip(f);
    const jn = Object.keys(z).find(n => n.endsWith('_sauvegarde.json'));
    if (!jn) throw new Error('Pas de fichier de sauvegarde dans ce ZIP');
    const a = migrate(checkAudit(JSON.parse(new TextDecoder().decode(z[jn])).audit));
    const ex = await dbGet('audits', a.id);
    if (ex && !confirm(`L'audit « ${a.libelle} » existe déjà sur cette tablette (modifié le ${new Date(ex.updated).toLocaleString('fr-FR')}). Le remplacer par la sauvegarde ?`)) return;
    if (ex) { for (const p of ex.ph) await dbDel('photos', p.id); for (const r of Object.values(ex.rp || {})) await dbDel('photos', r.id); }
    let miss = 0;
    for (const p of a.ph) {
      const d = z[`${a.code}/${p.num}.jpg`];
      if (d) await dbPut('photos', { id: p.id, blob: new Blob([d], { type: 'image/jpeg' }) }); else miss++;
    }
    for (const [k, r] of Object.entries(a.rp)) {
      const d = z[`${a.code}/rapport/${k}.jpg`];
      if (d) await dbPut('photos', { id: r.id, blob: new Blob([d], { type: 'image/jpeg' }) }); else { delete a.rp[k]; miss++; }
    }
    await dbPut('audits', a);
    toast(`Audit restauré${miss ? ` (${miss} photo(s) absente(s) du ZIP)` : ''}`, 4000); home();
  } catch (err) { toast('Restauration impossible : ' + err.message, 5000); }
};

/* ---------------- Démarrage ---------------- */
(async () => {
  try { await openDB(); } catch (e) { $('#main').innerHTML = `<div class="alert">Stockage local indisponible (navigation privée ?) : ${esc(e.message)}</div>`; return; }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persisted().then(p => { if (!p) navigator.storage.persist(); });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  home();
})();

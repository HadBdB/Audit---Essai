/* Mortsauf – Extension « Mission » (Gray / PRAEMIA) – v3
   Fichier additif : ne modifie ni app.js ni les audits Gray (base IndexedDB 'auditGray' non touchée).
   Autonome : n'utilise aucune fonction interne de app.js. */
(function () {
  'use strict';
  var VERSION = 'PRAEMIA v3';
  var BDD = window.PRAEMIA_BDD || [];
  var DOMAINES = [
    ['Clos_couvert', 'Clos et couvert'],
    ['Équipements_techniques', 'Équipements techniques'],
    ['Second_œuvre', 'Second œuvre'],
    ['Aménagements_extérieurs', 'Aménagements extérieurs']
  ];
  var ETATS = ['Très satisfaisant', 'Satisfaisant', 'Peu satisfaisant', 'Pas satisfaisant', 'Hors service', 'Non concerné'];
  var CRIT = [['', '—'], ['1', '1 – Haute'], ['2', '2 – Moyenne'], ['3', '3 – Faible']];
  var CATS = [
    ['clos', 'Clos et couverts', 'Clos_et_couverts'],
    ['ext', 'Extérieur', 'Exterieur'],
    ['ch', 'Chambres', 'Chambres'],
    ['eq', 'Équipements', 'Equipements'],
    ['sdb', 'Salles de bain', 'Salles_de_bain'],
    ['com', 'Communs', 'Communs']
  ];
  var DES = ['des', 'Photos désordres', 'Photos_desordres'];
  var FIELDS = [ // [clé, en-tête de la feuille Etat technique, colonne]
    ['domaine', 'Domaine', 'B'], ['sousDomaine', 'Sous domaine', 'C'], ['type', "Type d'équipement", 'D'],
    ['criticite', 'Criticité', 'E'], ['marque', 'Marque, modèle et caractéristique', 'F'], ['q', 'Q', 'G'],
    ['unite', 'Unité', 'H'], ['site', 'Site', 'I'], ['bat', 'Bat.', 'J'], ['etage', 'Étage', 'K'],
    ['local', 'Local', 'L'], ['annee', 'Année de mise en service', 'M'], ['constat', 'Constat / Désordre', 'N'],
    ['photo', 'Photo', 'O'], ['etat', 'État', 'P'], ['preco', 'Préconisation TRAVAUX', 'Q']
  ];

  var $ = function (s, el) { return (el || document).querySelector(s); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var opts = function (list, v) { return list.map(function (x) { var val = Array.isArray(x) ? x[0] : x, lab = Array.isArray(x) ? x[1] : x; return '<option value="' + esc(val) + '"' + (String(val) === String(v || '') ? ' selected' : '') + '>' + esc(lab) + '</option>'; }).join(''); };
  var pretty = function (s) { return String(s || '').replace(/_/g, ' '); };
  var safe = function (s) { return String(s || 'SITE').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'SITE'; };
  function note(m, ms) { var d = document.createElement('div'); d.className = 'toast'; d.setAttribute('role', 'status'); d.textContent = m; document.body.appendChild(d); setTimeout(function () { d.remove(); }, ms || 3000); }

  /* ---------- Styles propres à l'extension (préfixés p-) ---------- */
  var css = document.createElement('style');
  css.textContent =
    '.p-dom{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}' +
    '@media (max-width:760px){.p-dom{grid-template-columns:repeat(2,minmax(0,1fr))}}' +
    '.p-col{border:1px solid var(--bd);border-radius:10px;padding:8px;background:var(--bg)}' +
    '.p-col h3{font-size:14px;margin:2px 0 8px;color:var(--p2)}' +
    '.p-sd{display:flex;justify-content:space-between;align-items:center;gap:6px;width:100%;margin:0 0 6px;padding:10px;border:1px solid var(--p2);border-radius:8px;background:var(--card);color:var(--txt);font-size:14px;text-align:left;cursor:pointer;min-height:44px}' +
    '.p-sd:hover{background:var(--sel)}.p-sd:focus-visible{outline:3px solid var(--p2);outline-offset:1px}' +
    '.p-sd b{min-width:24px;text-align:center;border-radius:10px;background:var(--p2);color:#fff;font-size:12px;padding:2px 6px}' +
    '.p-sd b.z{background:var(--bd);color:var(--mut)}' +
    '.p-path{font-size:13px;color:var(--mut);margin:-4px 0 6px}' +
    '.p-brand{display:flex;align-items:center;gap:14px;margin:6px 0 14px}.p-brand img{width:56px;height:56px;border-radius:12px}' +
    '.p-brand b{font-size:21px;display:block}.p-brand span{font-size:13px;color:var(--mut)}' +
    '.p-flash{animation:pflash 1.2s ease-out}@keyframes pflash{from{box-shadow:0 0 0 4px var(--p2)}to{box-shadow:none}}' +
    '@media (prefers-reduced-motion:reduce){.p-flash{animation:none}}';
  document.head.appendChild(css);

  /* ---------- Stockage séparé ---------- */
  var db = null;
  var ready = new Promise(function (ok, ko) {
    var r = indexedDB.open('mortsaufPraemia', 1);
    r.onupgradeneeded = function () { r.result.createObjectStore('audits', { keyPath: 'id' }); r.result.createObjectStore('photos', { keyPath: 'id' }); };
    r.onsuccess = function () { db = r.result; ok(); };
    r.onerror = function () { ko(r.error); };
  });
  function st(store, mode, fn) {
    return ready.then(function () {
      return new Promise(function (ok, ko) {
        var t = db.transaction(store, mode), q = fn(t.objectStore(store));
        t.oncomplete = function () { ok(q && q.result); }; t.onerror = function () { ko(t.error); }; t.onabort = function () { ko(t.error); };
      });
    });
  }
  var all = function (s) { return st(s, 'readonly', function (o) { return o.getAll(); }); };
  var get = function (s, k) { return st(s, 'readonly', function (o) { return o.get(k); }); };
  var put = function (s, v) { return st(s, 'readwrite', function (o) { return o.put(v); }); };
  var del = function (s, k) { return st(s, 'readwrite', function (o) { return o.delete(k); }); };

  var P = { on: false, audit: null, tab: 'etat', target: null, timer: null, urls: new Map() };
  function touch() { P.audit.updated = Date.now(); $('#save').textContent = '…'; clearTimeout(P.timer); P.timer = setTimeout(flush, 300); }
  function flush() {
    clearTimeout(P.timer); P.timer = null;
    if (!P.audit) return Promise.resolve();
    return put('audits', P.audit).then(function () { $('#save').textContent = '✓ ' + new Date().toLocaleTimeString('fr-FR'); })
      .catch(function (e) { $('#save').textContent = '⚠ non enregistré'; note('Erreur d\'enregistrement : ' + e.message, 5000); });
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden' && P.timer) flush(); });
  window.addEventListener('pagehide', function () { if (P.timer) flush(); });

  /* ---------- Identité visuelle : reprise du logo et du nom de l'accueil existant ---------- */
  var brand = { title: null, html: null };
  function iconHref() { var l = document.querySelector('link[rel="apple-touch-icon"]') || document.querySelector('link[rel="icon"]'); return l ? l.getAttribute('href') : 'icon-192.png'; }
  function captureBrand(main) {
    // Titre du bandeau tel qu'affiché par l'accueil d'origine (ex. « Mortsauf »)
    brand.title = $('#title') ? $('#title').textContent : 'Mortsauf';
    // Bloc logo + nom : éléments placés en tête de #main, avant la première alerte / carte
    var parts = [];
    for (var n = main.firstElementChild; n; n = n.nextElementSibling) {
      if (n.id === 'missionCard' || n.classList.contains('card') || n.classList.contains('alert')) break;
      parts.push(n.outerHTML);
    }
    if (parts.length) brand.html = parts.join('');
  }
  function brandBlock() {
    if (brand.html) return brand.html;
    // Si le logo est déjà affiché hors de la zone principale, ne rien dupliquer
    var outside = Array.prototype.some.call(document.querySelectorAll('body img'), function (i) { return !i.closest('#main') && !i.closest('.thumb'); });
    if (outside) return '';
    return '<div class="p-brand"><img src="' + esc(iconHref()) + '" alt=""><div><b>Mortsauf</b><span>Audit du patrimoine bâti – saisie terrain</span></div></div>';
  }
  function installHint() {
    var standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    return standalone ? '' : '<div class="alert">Pour un usage hors ligne fiable, installez l\'application sur l\'écran d\'accueil (Safari : Partager › Sur l\'écran d\'accueil ; Chrome : ⋮ › Installer l\'application).</div>';
  }

  /* ---------- Barre d'onglets PRAEMIA (distincte de celle de Gray) ---------- */
  var nav = document.createElement('nav');
  nav.id = 'ptabs'; nav.className = 'hidden'; nav.setAttribute('aria-label', 'Sections PRAEMIA');
  nav.innerHTML = '<button type="button" data-pt="etat">État technique</button><button type="button" data-pt="photos">Photos</button><button type="button" data-pt="export">Export</button>';
  var grayNav = $('#tabs');
  (grayNav || $('header')).insertAdjacentElement('afterend', nav);
  nav.addEventListener('click', function (e) { var b = e.target.closest('[data-pt]'); if (b) show(b.dataset.pt); });

  /* ---------- Carte « Mission » injectée sur l'accueil Gray ---------- */
  function missionCard(value) {
    return '<div class="card" id="missionCard"><h2>Mission</h2><label class="f"><span>Choisir la mission</span>' +
      '<select id="missionSel"><option value="Gray"' + (value === 'Gray' ? ' selected' : '') + '>Gray – audit patrimonial (Mortsauf actuel)</option>' +
      '<option value="PRAEMIA"' + (value === 'PRAEMIA' ? ' selected' : '') + '>PRAEMIA – état technique et photos</option></select></label>' +
      '<p class="mut">Extension ' + VERSION + '</p></div>';
  }
  function bindMission() {
    var s = $('#missionSel'); if (!s) return;
    s.onchange = function () {
      try { localStorage.setItem('mortsaufMission', s.value); } catch (e) { /* stockage indisponible */ }
      if (s.value === 'PRAEMIA') praemiaHome(); else grayHome();
    };
  }
  function isGrayHome(main) {
    var hs = main.querySelectorAll('h2');
    for (var i = 0; i < hs.length; i++) if (/Nouvel audit/.test(hs[i].textContent) && !hs[i].closest('[data-praemia]')) return hs[i].closest('.card');
    return null;
  }
  var pending = false;
  function decorate() {
    var main = $('#main'); if (!main) return;
    var card = isGrayHome(main);
    if (card) captureBrand(main);
    if (pending && card) { pending = false; praemiaHome(); return; }
    if (P.on) return;
    nav.classList.add('hidden');
    if (card && !$('#missionCard')) { card.insertAdjacentHTML('beforebegin', missionCard('Gray')); bindMission(); }
  }
  var main0 = $('#main');
  if (main0) new MutationObserver(decorate).observe(main0, { childList: true });

  function grayHome() {
    P.on = false; P.audit = null; nav.classList.add('hidden');
    var b = $('#bHome'); if (b && typeof b.onclick === 'function') b.onclick();
  }
  var bh = $('#bHome');
  if (bh) bh.addEventListener('click', function (e) {
    if (!P.on) return;
    e.stopImmediatePropagation(); e.preventDefault();
    flush().then(praemiaHome);
  }, true);

  /* ---------- Accueil PRAEMIA ---------- */
  function praemiaHome() {
    P.on = true; P.audit = null;
    if (grayNav) grayNav.classList.add('hidden');
    nav.classList.add('hidden');
    $('#title').textContent = brand.title || 'Mortsauf'; $('#save').textContent = '';
    return all('audits').then(function (list) {
      list.sort(function (a, b) { return b.updated - a.updated; });
      $('#main').innerHTML = '<div data-praemia>' + brandBlock() + installHint() + missionCard('PRAEMIA') +
        '<div class="card"><h2>Nouvel audit PRAEMIA</h2>' +
        '<label class="f"><span>Code du site</span><input id="pCode" placeholder="ex. PSY008" autocomplete="off"></label>' +
        '<label class="f"><span>Nom du site</span><input id="pNom" placeholder="ex. Clinique Piétat – Barbazan-Debat" autocomplete="off"></label>' +
        '<button type="button" class="btn big" id="pNew">Créer l\'audit</button></div>' +
        '<div class="card"><h2>Audits PRAEMIA sur cette tablette (' + list.length + ')</h2>' +
        (list.length ? list.map(function (a) {
          var uns = !a.exported || a.updated > a.exported;
          return '<div class="card audit"><div><b>' + esc(a.code) + ' – ' + esc(a.nom) + '</b><div class="mut">modifié ' + new Date(a.updated).toLocaleString('fr-FR') + ' · ' + a.rows.length + ' élément(s) · ' + a.ph.length + ' photo(s)</div>' +
            '<div class="mut" style="color:' + (uns ? 'var(--warn)' : 'var(--ok)') + '">' + (uns ? '⚠ Modifications non exportées' : '✓ Exporté le ' + new Date(a.exported).toLocaleString('fr-FR')) + '</div></div>' +
            '<div><button type="button" class="btn" data-po="' + esc(a.id) + '">Ouvrir</button><button type="button" class="btn sec" data-pd="' + esc(a.id) + '" aria-label="Supprimer">🗑</button></div></div>';
        }).join('') : '<p class="mut">Aucun audit PRAEMIA.</p>') + '</div>' +
        '<div class="card"><h2>Restaurer une sauvegarde PRAEMIA</h2><p class="mut">Recharge un ZIP exporté depuis le parcours PRAEMIA (données + photos).</p>' +
        '<button type="button" class="btn sec" id="pRest">Choisir un fichier ZIP</button><input type="file" id="pRestFile" accept=".zip,application/zip" class="hidden"></div></div>';
      bindMission();
      $('#pNew').onclick = function () {
        var code = $('#pCode').value.trim(), nom = $('#pNom').value.trim();
        if (!code || !nom) return note('Renseignez le code et le nom du site');
        var a = { id: 'PR-' + safe(code) + '-' + Date.now().toString(36), code: code, nom: nom, created: Date.now(), updated: Date.now(), exported: 0, rows: [], ph: [], cnt: {} };
        put('audits', a).then(function () { openAudit(a.id); });
      };
      $('#main').querySelectorAll('[data-po]').forEach(function (b) { b.onclick = function () { openAudit(b.dataset.po); }; });
      $('#main').querySelectorAll('[data-pd]').forEach(function (b) { b.onclick = function () { removeAudit(b.dataset.pd); }; });
      $('#pRest').onclick = function () { $('#pRestFile').click(); };
      $('#pRestFile').onchange = restore;
    });
  }
  function removeAudit(id) {
    get('audits', id).then(function (a) {
      if (!a) return;
      var warn = (!a.exported || a.updated > a.exported) ? '\n\n⚠ Modifications NON exportées.' : '';
      if (!confirm('Supprimer l\'audit « ' + a.code + ' – ' + a.nom + ' » et ses ' + a.ph.length + ' photo(s) ?' + warn)) return;
      return Promise.all(a.ph.map(function (p) { return del('photos', p.id); })).then(function () { return del('audits', id); }).then(praemiaHome);
    });
  }
  function openAudit(id) {
    return get('audits', id).then(function (a) {
      if (!a) return praemiaHome();
      P.on = true; P.audit = a;
      if (grayNav) grayNav.classList.add('hidden');
      nav.classList.remove('hidden');
      $('#title').textContent = a.code + ' – ' + a.nom;
      show(P.tab);
    });
  }
  function show(t) {
    P.tab = t;
    nav.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.dataset.pt === t); });
    ({ etat: rEtat, photos: rPhotos, export: rExport })[t]();
    window.scrollTo(0, 0);
  }

  /* ---------- Onglet État technique ---------- */
  function sousDomaines(d) { var s = []; BDD.forEach(function (x) { if ((!d || x.d === d) && s.indexOf(x.s) < 0) s.push(x.s); }); return s; }
  function types(d, s) { return BDD.filter(function (x) { return (!d || x.d === d) && (!s || x.s === s); }); }
  function ref(t) { for (var i = 0; i < BDD.length; i++) if (BDD[i].t === t) return BDD[i]; return null; }
  function rowPhotos(r) { return P.audit.ph.filter(function (p) { return p.row === r.id; }); }
  function refText(r) {
    var m = ref(r.type);
    return m ? 'BDD matériel : unité ' + esc(m.u) + ' · vie théorique ' + esc(m.v) + ' ans · vie étendue ' + esc(m.ve) + ' ans · prix unitaire ' + esc(m.p) + ' €'
      : (r.type ? 'Type saisi librement (absent de la BDD matériel)' : 'Choisir un type d\'équipement');
  }
  function domLabel(d) { for (var i = 0; i < DOMAINES.length; i++) if (DOMAINES[i][0] === d) return DOMAINES[i][1]; return pretty(d); }
  function rowCard(r, i) {
    var tl = types(r.domaine, r.sousDomaine), ph = rowPhotos(r);
    var inList = tl.some(function (x) { return x.t === r.type; });
    return '<div class="card row' + (r.etat ? ' done' : '') + '" data-r="' + esc(r.id) + '">' +
      '<div class="audit"><h3>N° ' + (i + 1) + ' – ' + esc(r.type || pretty(r.sousDomaine) || 'Élément') + '</h3><button type="button" class="btn sec" data-rdel>Retirer</button></div>' +
      '<div class="p-path">' + esc(domLabel(r.domaine)) + ' › ' + esc(pretty(r.sousDomaine)) + '</div>' +
      '<div class="grid">' +
      '<label class="f"><span>Domaine</span><select data-k="domaine"><option value="">— Choisir —</option>' + opts(DOMAINES, r.domaine) + '</select></label>' +
      '<label class="f"><span>Sous domaine</span><select data-k="sousDomaine"><option value="">— Choisir —</option>' + opts(sousDomaines(r.domaine).map(function (s) { return [s, pretty(s)]; }), r.sousDomaine) + '</select></label>' +
      '<label class="f"><span>Type d\'équipement</span><select data-k="type"><option value="">— Choisir —</option>' + opts(tl.map(function (x) { return x.t; }), r.type) +
      (r.type && !inList ? '<option selected value="' + esc(r.type) + '">' + esc(r.type) + '</option>' : '') + '</select></label>' +
      '<label class="f"><span>Criticité</span><select data-k="criticite">' + opts(CRIT, r.criticite) + '</select></label>' +
      '<label class="f"><span>Marque, modèle et caractéristique</span><input data-k="marque" value="' + esc(r.marque) + '"></label>' +
      '<label class="f"><span>Quantité (Q)</span><input data-k="q" type="number" inputmode="decimal" min="0" step="any" value="' + esc(r.q) + '"></label>' +
      '<label class="f"><span>Unité</span><input data-k="unite" value="' + esc(r.unite) + '"></label>' +
      '<label class="f"><span>Site</span><input data-k="site" value="' + esc(r.site) + '"></label>' +
      '<label class="f"><span>Bât.</span><input data-k="bat" value="' + esc(r.bat) + '"></label>' +
      '<label class="f"><span>Étage</span><input data-k="etage" value="' + esc(r.etage) + '"></label>' +
      '<label class="f"><span>Local</span><input data-k="local" value="' + esc(r.local) + '"></label>' +
      '<label class="f"><span>Année de mise en service</span><input data-k="annee" type="number" inputmode="numeric" min="1800" max="2100" value="' + esc(r.annee) + '"></label>' +
      '<label class="f"><span>État</span><select data-k="etat"><option value="">— Choisir —</option>' + opts(ETATS, r.etat) + '</select></label></div>' +
      '<label class="f"><span>Constat / Désordre</span><textarea data-k="constat">' + esc(r.constat) + '</textarea></label>' +
      '<label class="f"><span>Préconisation TRAVAUX</span><textarea data-k="preco">' + esc(r.preco) + '</textarea></label>' +
      '<div class="auto" data-ref>' + refText(r) + '</div>' +
      '<div style="margin-top:8px"><button type="button" class="btn" data-rcam>📷 Photo désordre</button><button type="button" class="btn sec" data-rgal>🖼 Galerie</button>' +
      '<span class="mut"> ' + ph.length + ' photo(s)</span></div>' +
      '<div class="thumbs">' + ph.map(thumb).join('') + '</div></div>';
  }
  function thumb(p) { return '<div class="thumb"><img data-pth="' + esc(p.id) + '" alt="' + esc(p.name) + '"><b>' + esc(p.n) + '</b><button type="button" data-pdel="' + esc(p.id) + '" aria-label="Supprimer la photo">✕</button></div>'; }
  function picker() {
    var a = P.audit;
    return '<div class="p-dom" id="pPicker">' + DOMAINES.map(function (d) {
      return '<div class="p-col"><h3>' + esc(d[1]) + '</h3>' + sousDomaines(d[0]).map(function (s) {
        var n = a.rows.filter(function (r) { return r.domaine === d[0] && r.sousDomaine === s; }).length;
        return '<button type="button" class="p-sd" data-add-d="' + esc(d[0]) + '" data-add-s="' + esc(s) + '" aria-label="Ajouter un élément ' + esc(pretty(s)) + ' (' + n + ' saisi(s))"><span>' + esc(pretty(s)) + '</span><b class="' + (n ? '' : 'z') + '">' + n + '</b></button>';
      }).join('') + '</div>';
    }).join('') + '</div>';
  }
  function rEtat() {
    var a = P.audit;
    $('#main').innerHTML = '<div data-praemia><div class="card" id="pTop"><h2>État technique</h2><p class="mut">Touchez un sous-domaine pour ajouter un élément. Listes issues de la « BDD matériel » (' + BDD.length + ' références) ; durées et prix affichés pour information.</p>' +
      picker() + '</div><div id="pRows">' + a.rows.map(rowCard).join('') + '</div>' +
      (a.rows.length > 1 ? '<button type="button" class="btn big sec" id="pUp">↑ Ajouter un autre élément</button>' : '') + '</div>';
    $('#pPicker').addEventListener('click', function (e) {
      var b = e.target.closest('[data-add-d]'); if (!b) return;
      addRow(b.dataset.addD, b.dataset.addS);
    });
    if ($('#pUp')) $('#pUp').onclick = function () { $('#pTop').scrollIntoView({ block: 'start' }); };
    var rows = $('#pRows');
    rows.addEventListener('input', onField); rows.addEventListener('change', onField);
    rows.addEventListener('click', onRowClick);
    loadThumbs(rows);
  }
  function addRow(d, s) {
    var a = P.audit, last = a.rows[a.rows.length - 1] || {};
    var r = { id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), domaine: d, sousDomaine: s, type: '', criticite: '', marque: '', q: '', unite: '', site: last.site || a.code, bat: last.bat || '', etage: last.etage || '', local: '', annee: '', constat: '', etat: '', preco: '' };
    a.rows.push(r); touch(); rEtat();
    var card = $('[data-r="' + r.id + '"]');
    if (card) { card.classList.add('p-flash'); card.scrollIntoView({ block: 'start' }); var t = $('[data-k="type"]', card); if (t) t.focus({ preventScroll: true }); }
  }
  function refreshPicker() { var p = $('#pPicker'); if (!p) return; var d = document.createElement('div'); d.innerHTML = picker(); p.replaceWith(d.firstElementChild); $('#pPicker').addEventListener('click', function (e) { var b = e.target.closest('[data-add-d]'); if (b) addRow(b.dataset.addD, b.dataset.addS); }); }
  function onField(e) {
    var el = e.target.closest('[data-k]'), card = e.target.closest('[data-r]'); if (!el || !card) return;
    if (e.type === 'input' && el.tagName === 'SELECT') return;
    var r = P.audit.rows.find(function (x) { return x.id === card.dataset.r; }); if (!r) return;
    var k = el.dataset.k;
    if (el.type === 'number' && el.value !== '' && !isFinite(+el.value)) return note('Nombre invalide');
    r[k] = el.value;
    if (k === 'domaine') { r.sousDomaine = ''; r.type = ''; }
    if (k === 'sousDomaine') { r.type = ''; }
    if (k === 'type') { var m = ref(r.type); if (m) { r.unite = m.u; r.domaine = m.d; r.sousDomaine = m.s; } }
    touch();
    if (k === 'domaine' || k === 'sousDomaine' || k === 'type' || k === 'etat') { redrawRow(r); if (k !== 'etat') refreshPicker(); }
  }
  function redrawRow(r) {
    var card = $('[data-r="' + r.id + '"]'); if (!card) return;
    var i = P.audit.rows.indexOf(r), d = document.createElement('div'); d.innerHTML = rowCard(r, i);
    card.replaceWith(d.firstElementChild); loadThumbs($('[data-r="' + r.id + '"]'));
  }
  function onRowClick(e) {
    var card = e.target.closest('[data-r]'); if (!card) return;
    var r = P.audit.rows.find(function (x) { return x.id === card.dataset.r; }); if (!r) return;
    if (e.target.closest('[data-rdel]')) {
      var ph = rowPhotos(r);
      if (!confirm('Retirer cet élément' + (ph.length ? ' et ses ' + ph.length + ' photo(s) de désordre' : '') + ' ?')) return;
      Promise.all(ph.map(function (p) { return dropPhoto(p.id); })).then(function () { P.audit.rows = P.audit.rows.filter(function (x) { return x !== r; }); touch(); rEtat(); });
    } else if (e.target.closest('[data-rcam]')) pick(DES[0], r.id, true);
    else if (e.target.closest('[data-rgal]')) pick(DES[0], r.id, false);
    else if (e.target.closest('[data-pdel]')) {
      if (!confirm('Supprimer cette photo ?')) return;
      dropPhoto(e.target.closest('[data-pdel]').dataset.pdel).then(function () { redrawRow(r); });
    }
  }

  /* ---------- Photos ---------- */
  var cam = document.createElement('input'); cam.type = 'file'; cam.accept = 'image/*'; cam.setAttribute('capture', 'environment'); cam.className = 'hidden';
  var gal = document.createElement('input'); gal.type = 'file'; gal.accept = 'image/*'; gal.multiple = true; gal.className = 'hidden';
  document.body.appendChild(cam); document.body.appendChild(gal);
  cam.onchange = gal.onchange = onFiles;
  function pick(cat, rowId, camera) { P.target = { cat: cat, row: rowId || null }; (camera ? cam : gal).click(); }
  function catInfo(id) { if (id === DES[0]) return DES; for (var i = 0; i < CATS.length; i++) if (CATS[i][0] === id) return CATS[i]; return null; }
  function compress(file) {
    var url = URL.createObjectURL(file), img = new Image(); img.src = url;
    return img.decode().then(function () {
      var k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), cv = document.createElement('canvas');
      cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      return new Promise(function (ok, ko) { cv.toBlob(function (b) { b ? ok(b) : ko(new Error('Compression impossible')); }, 'image/jpeg', 0.82); });
    }).finally(function () { URL.revokeObjectURL(url); });
  }
  function onFiles(e) {
    var files = Array.prototype.slice.call(e.target.files); e.target.value = '';
    var a = P.audit, t = P.target; if (!files.length || !a || !t) return;
    var info = catInfo(t.cat), chain = Promise.resolve();
    files.forEach(function (f) {
      chain = chain.then(function () {
        return compress(f).then(function (blob) {
          var n = (a.cnt[t.cat] || 0) + 1; a.cnt[t.cat] = n;
          var num = String(n).padStart(3, '0');
          var name = safe(a.code) + '_' + info[2] + '_' + num + '.jpg';
          var id = a.id + '-' + t.cat + '-' + num + '-' + Date.now().toString(36);
          return put('photos', { id: id, blob: blob }).then(function () {
            a.ph.push({ id: id, cat: t.cat, n: n, name: name, row: t.row, com: '', ts: Date.now() }); touch();
          });
        }).catch(function (err) { note('Photo non enregistrée : ' + err.message, 5000); });
      });
    });
    chain.then(flush).then(function () {
      if (P.tab === 'etat' && t.row) { var r = a.rows.find(function (x) { return x.id === t.row; }); if (r) redrawRow(r); }
      else if (P.tab === 'photos') rPhotos();
    });
  }
  function dropPhoto(id) {
    P.audit.ph = P.audit.ph.filter(function (p) { return p.id !== id; });
    if (P.urls.has(id)) { URL.revokeObjectURL(P.urls.get(id)); P.urls.delete(id); }
    touch(); return del('photos', id);
  }
  function loadThumbs(root) {
    if (!root) return;
    root.querySelectorAll('[data-pth]').forEach(function (img) {
      var id = img.dataset.pth;
      if (P.urls.has(id)) { img.src = P.urls.get(id); return; }
      get('photos', id).then(function (rec) { if (rec) { P.urls.set(id, URL.createObjectURL(rec.blob)); img.src = P.urls.get(id); } });
    });
  }
  function rowLabel(rowId) { var i = P.audit.rows.findIndex(function (x) { return x.id === rowId; }); return i < 0 ? 'élément retiré' : 'N° ' + (i + 1) + ' – ' + (P.audit.rows[i].type || pretty(P.audit.rows[i].sousDomaine) || 'sans type'); }
  function rPhotos() {
    var a = P.audit;
    var html = '<div data-praemia><div class="card"><h2>Photos</h2><p class="mut">Choisissez le sujet avant la prise de vue : la photo est nommée et rangée dans le dossier correspondant. Les photos de désordre se prennent depuis l\'onglet État technique.</p><div class="grid">' +
      CATS.map(function (c) {
        var n = a.ph.filter(function (p) { return p.cat === c[0]; }).length;
        return '<div class="card"><h3>' + esc(c[1]) + ' <span class="badge">' + n + '</span></h3><button type="button" class="btn" data-ccam="' + c[0] + '">📷 Photo</button><button type="button" class="btn sec" data-cgal="' + c[0] + '">🖼 Galerie</button></div>';
      }).join('') + '</div></div>';
    CATS.concat([DES]).forEach(function (c) {
      var ph = a.ph.filter(function (p) { return p.cat === c[0]; }); if (!ph.length) return;
      html += '<details class="card"' + (c[0] === DES[0] ? '' : ' open') + '><summary>' + esc(c[1]) + ' (' + ph.length + ')</summary>' + ph.map(function (p) {
        return '<div class="card" style="display:flex;gap:12px;align-items:flex-start"><div class="thumbs" style="margin:0">' + thumb(p) + '</div><div style="flex:1"><div class="mut">' + esc(p.name) + (p.row ? ' · ' + esc(rowLabel(p.row)) : '') + '</div>' +
          '<input type="text" placeholder="Commentaire" data-pcom="' + esc(p.id) + '" value="' + esc(p.com) + '"></div></div>';
      }).join('') + '</details>';
    });
    $('#main').innerHTML = html + '</div>';
    var m = $('#main');
    m.querySelectorAll('[data-ccam]').forEach(function (b) { b.onclick = function () { pick(b.dataset.ccam, null, true); }; });
    m.querySelectorAll('[data-cgal]').forEach(function (b) { b.onclick = function () { pick(b.dataset.cgal, null, false); }; });
    m.querySelectorAll('[data-pcom]').forEach(function (i) { i.oninput = function () { var p = a.ph.find(function (x) { return x.id === i.dataset.pcom; }); if (p) { p.com = i.value; touch(); } }; });
    m.querySelectorAll('[data-pdel]').forEach(function (b) { b.onclick = function () { if (confirm('Supprimer cette photo ?')) dropPhoto(b.dataset.pdel).then(rPhotos); }; });
    loadThumbs(m);
  }

  /* ---------- Export / restauration ZIP ---------- */
  var CRC = (function () { var t = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u) { var c = 0xFFFFFFFF; for (var i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function makeZip(files) {
    var enc = new TextEncoder(), parts = [], cd = [], off = 0, d = new Date();
    var dt = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dd = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    files.forEach(function (f) {
      var name = enc.encode(f.name), data = f.data, crc = crc32(data), h = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(10, dt, true); h.setUint16(12, dd, true);
      h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
      parts.push(h.buffer, name, data);
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(12, dt, true); c.setUint16(14, dd, true);
      c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
      cd.push(c.buffer, name); off += 30 + name.length + data.length;
    });
    var size = cd.reduce(function (s, x) { return s + x.byteLength; }, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
    return new Blob(parts.concat(cd, [e.buffer]), { type: 'application/zip' });
  }
  function readZip(blob) {
    return blob.arrayBuffer().then(function (ab) {
      var buf = new Uint8Array(ab), dv = new DataView(ab), dec = new TextDecoder(), p = buf.length - 22, out = {};
      while (p >= 0 && dv.getUint32(p, true) !== 0x06054b50) p--;
      if (p < 0) throw new Error('ZIP illisible');
      var n = dv.getUint16(p + 10, true), o = dv.getUint32(p + 16, true), chain = Promise.resolve();
      for (var i = 0; i < n; i++) {
        (function (o) {
          var meth = dv.getUint16(o + 10, true), csz = dv.getUint32(o + 20, true), nl = dv.getUint16(o + 28, true), lo = dv.getUint32(o + 42, true);
          var name = dec.decode(buf.subarray(o + 46, o + 46 + nl)), start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true), data = buf.slice(start, start + csz);
          chain = chain.then(function () {
            if (meth === 0) { out[name] = data; return; }
            if (meth !== 8 || typeof DecompressionStream === 'undefined') throw new Error('Compression du ZIP non prise en charge');
            return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer().then(function (x) { out[name] = new Uint8Array(x); });
          });
        })(o);
        o += 46 + dv.getUint16(o + 28, true) + dv.getUint16(o + 30, true) + dv.getUint16(o + 32, true);
      }
      return chain.then(function () { return out; });
    });
  }
  function csv(rows) { return '\ufeff' + rows.map(function (r) { return r.map(function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }).join(';'); }).join('\r\n') + '\r\n'; }
  function etatRows(a) {
    return [FIELDS.map(function (f) { return f[1] + ' (' + f[2] + ')'; })].concat(a.rows.map(function (r) {
      return FIELDS.map(function (f) { return f[0] === 'photo' ? rowPhotos(r).map(function (p) { return p.name; }).join(', ') : r[f[0]]; });
    }));
  }
  function buildExport(a) {
    var enc = new TextEncoder(), root = safe(a.code), files = [], missing = [];
    files.push({ name: root + '/' + root + '_PRAEMIA_etat_technique.csv', data: enc.encode(csv(etatRows(a))) });
    files.push({ name: root + '/' + root + '_PRAEMIA_photos.csv', data: enc.encode(csv([['Dossier', 'Fichier', 'Élément lié', 'Commentaire', 'Date']].concat(a.ph.map(function (p) {
      return [catInfo(p.cat)[2], p.name, p.row ? rowLabel(p.row) : '', p.com, new Date(p.ts).toLocaleString('fr-FR')];
    })))) });
    files.push({ name: root + '/' + root + '_PRAEMIA_sauvegarde.json', data: enc.encode(JSON.stringify({ app: 'mortsauf-praemia', version: 3, audit: a }, null, 1)) });
    var chain = Promise.resolve();
    CATS.concat([DES]).forEach(function (c) {
      var ph = a.ph.filter(function (p) { return p.cat === c[0]; });
      if (!ph.length) files.push({ name: root + '/' + c[2] + '/', data: new Uint8Array(0) });
      ph.forEach(function (p) {
        chain = chain.then(function () { return get('photos', p.id); }).then(function (rec) {
          if (!rec) { missing.push(p.name); return; }
          return rec.blob.arrayBuffer().then(function (x) { files.push({ name: root + '/' + c[2] + '/' + p.name, data: new Uint8Array(x) }); });
        });
      });
    });
    return chain.then(function () {
      var stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '_');
      return { blob: makeZip(files), name: 'PRAEMIA_' + root + '_' + stamp + '.zip', missing: missing };
    });
  }
  function rExport() {
    var a = P.audit, filled = a.rows.filter(function (r) { return r.type && r.etat; }).length;
    var noEtat = a.rows.filter(function (r) { return !r.etat; }).length;
    var desSans = a.rows.filter(function (r) { return r.constat && !rowPhotos(r).length; }).length;
    $('#main').innerHTML = '<div data-praemia><div class="card"><h2>Bilan de saisie</h2><ul>' +
      '<li>' + a.rows.length + ' élément(s) technique(s), dont ' + filled + ' complet(s) (type + état)</li>' +
      (noEtat ? '<li style="color:var(--warn)">' + noEtat + ' élément(s) sans état renseigné</li>' : '') +
      (desSans ? '<li style="color:var(--warn)">' + desSans + ' constat(s) sans photo de désordre</li>' : '') +
      CATS.concat([DES]).map(function (c) { return '<li>' + esc(c[1]) + ' : ' + a.ph.filter(function (p) { return p.cat === c[0]; }).length + ' photo(s)</li>'; }).join('') + '</ul></div>' +
      '<div class="card"><h2>Export</h2><p class="mut">ZIP : dossier ' + esc(safe(a.code)) + ' contenant l\'état technique (CSV, colonnes B à Q de la trame), le manifeste photos, la sauvegarde restaurable et les 7 dossiers photos.</p>' +
      '<button type="button" class="btn big" id="pZip">⬇ Enregistrer le ZIP</button>' +
      (navigator.canShare ? '<button type="button" class="btn big sec" id="pShare">↗ Partager le ZIP</button>' : '') + '</div></div>';
    $('#pZip').onclick = function () {
      flush().then(function () { return buildExport(a); }).then(function (x) {
        var url = URL.createObjectURL(x.blob), l = document.createElement('a'); l.href = url; l.download = x.name; document.body.appendChild(l); l.click(); l.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
        return mark().then(function () { note(x.missing.length ? 'Export fait – photos introuvables : ' + x.missing.join(', ') : 'ZIP enregistré – vérifiez Fichiers / Téléchargements', 5000); rExport(); });
      }).catch(function (e) { note('Export impossible : ' + e.message, 5000); });
    };
    if ($('#pShare')) $('#pShare').onclick = function () {
      flush().then(function () { return buildExport(a); }).then(function (x) {
        var file = new File([x.blob], x.name, { type: 'application/zip' });
        if (!navigator.canShare({ files: [file] })) return note('Partage non pris en charge – utilisez « Enregistrer le ZIP »');
        return navigator.share({ files: [file], title: x.name }).then(mark).then(rExport);
      }).catch(function (e) { if (e.name !== 'AbortError') note('Partage impossible : ' + e.message, 5000); });
    };
  }
  function mark() { P.audit.exported = Date.now(); return put('audits', P.audit); }

  function restore(e) {
    var f = e.target.files[0]; e.target.value = ''; if (!f) return;
    readZip(f).then(function (z) {
      var key = Object.keys(z).find(function (n) { return /_PRAEMIA_sauvegarde\.json$/.test(n); });
      if (!key) throw new Error('ce ZIP n\'est pas une sauvegarde PRAEMIA');
      var o = JSON.parse(new TextDecoder().decode(z[key])), a = o.audit;
      if (o.app !== 'mortsauf-praemia' || !a || !a.id) throw new Error('format invalide');
      var root = key.split('/')[0];
      return get('audits', a.id).then(function (ex) {
        if (ex && !confirm('Un audit identique existe sur la tablette. Le remplacer ?')) return;
        var miss = 0;
        return Promise.all((ex ? ex.ph : []).map(function (p) { return del('photos', p.id); })).then(function () {
          return Promise.all(a.ph.map(function (p) {
            var data = z[root + '/' + catInfo(p.cat)[2] + '/' + p.name];
            if (!data) { miss++; return null; }
            return put('photos', { id: p.id, blob: new Blob([data], { type: 'image/jpeg' }) });
          }));
        }).then(function () { return put('audits', a); }).then(function () {
          note('Audit PRAEMIA restauré' + (miss ? ' (' + miss + ' photo(s) absente(s) du ZIP)' : ''), 4000); praemiaHome();
        });
      });
    }).catch(function (err) { note('Restauration impossible : ' + err.message, 5000); });
  }

  /* ---------- Démarrage ---------- */
  var last = 'Gray'; try { last = localStorage.getItem('mortsaufMission') || 'Gray'; } catch (e) { /* ignoré */ }
  ready.then(function () {
    var m = $('#main');
    if (m && isGrayHome(m)) captureBrand(m);
    if (last !== 'PRAEMIA') return decorate();
    if (m && isGrayHome(m)) return praemiaHome();
    pending = true; setTimeout(function () { if (pending) { pending = false; praemiaHome(); } }, 2500);
  }).catch(function (e) { note('Stockage PRAEMIA indisponible : ' + e.message, 6000); });
  window.MORTSAUF_MISSION = VERSION;
})();

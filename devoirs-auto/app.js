// Mes devoirs malins : devoirs (ONE / photo / fichier / texte) -> entraînement adapté généré par l'IA,
// sauvegardé et partagé entre appareils grâce au code famille.
const $ = s => document.querySelector(s);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
// État complet, identique sur tous les appareils après synchro.
let S = Object.assign({ devoirs: [], packs: {}, results: {}, deleted: {}, jours: [], fiches: {} }, store.get('etat', {}));
// reprise des anciennes clés (avant la synchro)
if (!S.devoirs.length && store.get('devoirs')) Object.assign(S, { devoirs: store.get('devoirs', []), packs: store.get('packs', {}), results: store.get('results', {}) });

const busy = new Set();
const KIND = { exercice: 'Petit exercice', revision: 'Révision', evaluation: 'Évaluation blanche' };
const MEDAL = r => (!r.score && r.best20 != null ? '🎯' : r.score / r.total >= .8 ? '🏆' : r.score / r.total >= .5 ? '🥈' : '💪');
const EMOJI = [[/math|calcul|fraction|g[ée]om|nombre|table|probl/i, '🔢'], [/dict[ée]e|orthog|conjug|gramm|vocab|fran[cç]/i, '✍️'],
  [/lecture|lire|livre|r[ée]cit/i, '📖'], [/po[ée]s|r[ée]citation/i, '🎭'], [/hist/i, '🏰'], [/g[ée]o/i, '🌍'],
  [/scien|svt|corps|plan[eè]te|anim|v[ée]g[ée]t/i, '🔬'], [/angl|english/i, '🇬🇧'], [/musi|chant/i, '🎵'], [/emc|civi/i, '🤝']];
const emojiOf = d => (EMOJI.find(([re]) => re.test(d.matiere + ' ' + d.consigne)) || [0, '📚'])[1];
const TIPS = ['Une photo de ton cahier et je prépare tout ! 📸', 'Apprendre un peu chaque jour, c\'est le secret des champions 🧠',
  'Lis bien le mémo avant de commencer 📌', 'Une erreur, c\'est une chance d\'apprendre ✨', 'Tu peux refaire un entraînement autant de fois que tu veux 🔁'];

const today = () => new Date().toLocaleDateString('sv');   // AAAA-MM-JJ, heure locale
const idOf = d => (d.pour + '|' + d.matiere + '|' + d.consigne).toLowerCase().replace(/\s+/g, ' ');
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const show = v => { ['pin', 'home', 'train', 'fiches', 'fiche'].forEach(n => $('#v-' + n).hidden = n !== v); scrollTo(0, 0); if (v !== 'pin') stats(); };
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const SIZE = { exercice: 4, revision: 8, evaluation: 12 };
const status = t => { $('#status').textContent = t || ''; $('#status').hidden = !t; };

async function api(path, body) {
  const r = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'x-pin': store.get('pin', '') },
    body: body && JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) { store.set('pin', ''); show('pin'); }
  if (r.status === 413) throw new Error('Fichier trop lourd (4 Mo maximum)');
  if (!r.ok) throw new Error(d.error || 'Erreur ' + r.status);
  return d;
}

// Une seule demande à Gemini à la fois : sinon elles se ralentissent et dépassent toutes la limite de 60 s.
let fileIA = Promise.resolve();
const ia = body => { const p = fileIA.then(() => api('generate', body)); fileIA = p.catch(() => {}); return p; };

// ---------- Sauvegarde locale + synchro entre appareils ----------
let syncTimer, syncing = false, again = false;
function save() { store.set('etat', S); clearTimeout(syncTimer); syncTimer = setTimeout(sync, 3000); }

// Même fusion que le serveur (api/sync.js) : rien ne se perd entre appareils ni pendant une synchro.
const later = (x, y) => ((x?.at || 0) >= (y?.at || 0) ? x : y);
function merge(a = {}, b = {}) {
  const deleted = { ...a.deleted, ...b.deleted }, devoirs = {}, vieux = new Date(Date.now() - 10 * 864e5).toLocaleDateString('sv');
  for (const d of [...(a.devoirs || []), ...(b.devoirs || [])]) if (d?.id && !deleted[d.id] && d.pour >= vieux) devoirs[d.id] = d;
  const pick = (x = {}, y = {}, all) => Object.fromEntries([...new Set([...Object.keys(x), ...Object.keys(y)])]
    .filter(id => all || devoirs[id]).map(id => [id, later(x[id], y[id])]));
  return { devoirs: Object.values(devoirs).sort((p, q) => p.pour.localeCompare(q.pour)), packs: pick(a.packs, b.packs),
    results: pick(a.results, b.results), deleted, fiches: pick(a.fiches, b.fiches, true), profil: later(a.profil, b.profil),
    jours: [...new Set([...(a.jours || []), ...(b.jours || [])])].sort().slice(-60), syncAt: Math.max(a.syncAt || 0, b.syncAt || 0) };
}
// Synchro légère : on n'envoie que ce qui a changé depuis la dernière fois (avant : tout l'historique, 1,5 Mo à chaque fois).
const changes = () => {
  const depuis = (S.syncAt || 0) - 600000, recent = o => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => !S.syncAt || (v?.at || 0) > depuis));
  return { since: S.syncAt || 0, devoirs: S.devoirs, deleted: S.deleted, jours: S.jours, profil: S.profil,
    packs: recent(S.packs), results: recent(S.results), fiches: recent(S.fiches) };
};

async function sync() {
  if (!store.get('pin', '')) return;
  if (syncing) { again = true; return; }
  syncing = true; $('#cloud').className = 'pill cloud busy';
  try {
    const r = await api('sync', changes());
    if (!r.off) {
      // Fusion (et non remplacement) : garde ce qui a été ajouté pendant l'aller-retour (ex. devoirs ONE).
      const local = S; S = merge(r, local); S.syncAt = r.now || Date.now(); store.set('etat', S);
    }
    $('#cloud').className = 'pill cloud' + (r.off ? ' off' : '');
    $('#cloud').title = r.off ? 'Synchro non configurée' : 'Sauvegardé sur tous les appareils';
    motsSemaine();   // une correction du n° faite sur un autre appareil
    if (!$('#v-home').hidden) render();
    if (document.activeElement !== $('#commune')) $('#commune').value = S.profil?.commune || '';
    if (!$('#v-fiches').hidden) renderFiches();
    prepareAll();
  } catch { $('#cloud').className = 'pill cloud off'; $('#cloud').title = 'Hors ligne : sauvegardé sur cet appareil'; }
  finally { syncing = false; if (again) { again = false; sync(); } }
}

function addDevoirs(list) {
  let n = 0;
  for (const d of list || []) {
    if (!d.consigne) continue;
    const x = { matiere: d.matiere || 'Devoir', consigne: d.consigne, pour: d.pour || today(), source: d.source || 'cahier' };
    x.id = idOf(x);
    if (!S.devoirs.some(o => o.id === x.id)) { S.devoirs.push(x); delete S.deleted[x.id]; n++; }
  }
  const limit = new Date(Date.now() - 7 * 864e5).toLocaleDateString('sv');   // 7 jours d'historique
  S.devoirs = S.devoirs.filter(d => d.pour >= limit).sort((a, b) => a.pour.localeCompare(b.pour));
  save(); render(); prepareAll();
  return n;
}

// ---------- Affichage ----------
const fmt = iso => new Date(iso + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const daysTo = iso => Math.round((new Date(iso + 'T12:00') - new Date(today() + 'T12:00')) / 864e5);

function streak() {
  const set = new Set(S.jours); let n = 0;
  const d = new Date(); if (!set.has(today())) d.setDate(d.getDate() - 1);   // la série tient jusqu'à ce soir
  while (set.has(d.toLocaleDateString('sv'))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

function stats() {
  $('#stars').textContent = Object.values(S.results).reduce((a, r) => a + (r.score || 0) + (r.best20 || 0), 0);
  $('#streak').textContent = streak();
}

function render() {
  stats();
  const ul = $('#list'); ul.replaceChildren();
  const up = S.devoirs.filter(d => d.pour >= today());
  $('#empty').hidden = up.length > 0;
  let jour = '';
  for (const d of up) {
    if (d.pour !== jour) {   // un titre par jour : « 📅 Demain · mardi 6 octobre »
      jour = d.pour; const k = daysTo(jour);
      const rel = k === 0 ? "Aujourd'hui" : k === 1 ? 'Demain' : `Dans ${k} jours`;
      ul.append(el('li', 'dayhead' + (k <= 1 ? ' soon' : ''), `📅 ${rel} · ${fmt(jour)}`));
    }
    const p = S.packs[d.id], r = S.results[d.id], j = daysTo(d.pour);
    const li = el('li', 'item' + (p ? ' k-' + p.type : ''));
    const when = el('span', 'when ' + (j <= 1 ? 'soon' : j <= 3 ? 'mid' : 'far'),
      '⏰ ' + (j === 0 ? "Pour aujourd'hui" : j === 1 ? 'Pour demain' : 'Pour ' + fmt(d.pour)));
    li.append(el('span', 'emoji', emojiOf(d)), el('h3', null, d.matiere), el('p', null, d.consigne), when);
    const foot = el('div', 'foot');
    if (p) {
      foot.append(el('span', 'tag', `${KIND[p.type] || 'Entraînement'} · ${p.duree_min || '?'} min`));
      if (r) foot.append(el('span', 'medal', MEDAL(r)));
      foot.append(el('span', 'grow'));
      const f = el('button', 'btn alt sm', '📘 Fiche'); f.onclick = () => openFiche(d.id, 'home');
      const b = el('button', 'btn sm', r ? '🔁 Rejouer' : "C'est parti !"); b.onclick = () => train(d);
      foot.append(f, b);
      if (p.type === 'evaluation') {
        const g = el('button', 'btn goal sm', r?.best20 != null ? `🎯 ${r.best20}/20` : '🎯 Objectif 20/20');
        g.onclick = () => train(d, true); foot.append(g);
      }
    } else if (busy.has(d.id)) {
      foot.innerHTML = '<span class="small mut"><i class="spin"></i> 🦉 Je prépare ta mission…</span><span class="grow"></span>';
    } else {
      foot.append(el('span', 'grow'));
      const b = el('button', 'btn alt', 'Préparer'); b.onclick = () => prepare(d); foot.append(b);
    }
    const del = el('button', 'ghost', '🗑️'); del.title = 'Supprimer'; del.setAttribute('aria-label', 'Supprimer');
    del.onclick = () => {
      if (!confirm('Supprimer ce devoir ?')) return;
      S.devoirs = S.devoirs.filter(x => x.id !== d.id); delete S.packs[d.id]; delete S.results[d.id];   // la fiche reste dans la bibliothèque
      S.deleted[d.id] = Date.now(); save(); render();
    };
    foot.append(del);
    li.append(foot); ul.append(li);
  }
}

const echec = {};   // devoir qui vient d'échouer : pas de nouvel essai automatique avant 3 min (le bouton « Préparer » réessaie tout de suite)
async function prepare(d, auto = false) {
  if (busy.has(d.id) || S.packs[d.id] || (auto && Date.now() - (echec[d.id] || 0) < 180000)) return;
  busy.add(d.id); render();
  try {
    const p = { ...(await ia({ action: 'make', devoir: d, profil: S.profil })), at: Date.now() };
    S.packs[d.id] = p;
    S.fiches[d.id] = { matiere: d.matiere, consigne: d.consigne, titre: p.titre, type: p.type, fiche: { ...ficheOf(p), visuels: 2 }, date: today(), at: Date.now() };
    save();
    if (catOf(d) === 'Géographie' && !ficheOf(p).cartes?.length) enrichir(d.id, S.fiches[d.id]);   // pas de carte reçue : on la redemande
  }
  catch (e) { echec[d.id] = Date.now(); status('⚠️ ' + e.message); }
  busy.delete(d.id); render();
}

// Automatique : prépare chaque devoir à venir, un par un (quota gratuit).
let preparant = false;
async function prepareAll() {
  if (preparant) return; preparant = true;   // une seule tournée à la fois
  try { for (const d of S.devoirs.filter(d => d.pour >= today() && !S.packs[d.id]).sort((a, b) => a.pour.localeCompare(b.pour))) await prepare(d, true); }
  finally { preparant = false; }
}

async function syncOne() {
  try {
    const r = await api('one');
    const n = addDevoirs(r.devoirs);
    if (n) status(`🏫 ${n} nouveau(x) devoir(s) depuis ONE ✔`);
    else if (r.info && r.info !== 'ONE non configuré') console.info(r.info);
  } catch (e) { status('🏫 ONE : ' + e.message); }
}

// ---------- Ajout : photo / fichier / texte ----------
function compress(file) {
  return new Promise((ok, ko) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = Object.assign(document.createElement('canvas'), { width: img.width * s, height: img.height * s });
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src); ok(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = ko; img.src = URL.createObjectURL(file);
  });
}
const readAs = (file, how) => new Promise((ok, ko) => {
  const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r[how](file);
});

async function lire({ fichier, extra = '' } = {}) {
  const texte = [$('#txt').value.trim(), extra].filter(Boolean).join('\n');
  if (!fichier && !texte) return;
  status(fichier ? '🦉 Je lis ton document…' : '🦉 Je lis ton texte…');
  try {
    const r = await api('generate', { action: 'read', image: fichier, texte });
    const n = addDevoirs((r.devoirs || []).map(d => ({ ...d, source: fichier ? 'fichier' : 'texte' })));
    if (n) $('#txt').value = '';
    status(n ? `🎉 ${n} devoir(s) trouvé(s) ! Je prépare tes missions…`
      : '🤔 Je n\'ai pas trouvé de nouveau devoir. Écris-le avec tes mots juste en dessous.');
  } catch (err) { status('⚠️ ' + err.message); }
}

async function onFile(e) {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    if (f.type.startsWith('image/')) return lire({ fichier: await compress(f) });
    if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
      if (f.size > 3e6) return status('⚠️ PDF trop lourd (3 Mo maximum). Fais plutôt une capture d\'écran.');
      return lire({ fichier: await readAs(f, 'readAsDataURL') });
    }
    if (f.type.startsWith('text/') || /\.txt$/i.test(f.name)) return lire({ extra: (await readAs(f, 'readAsText')).slice(0, 4000) });
    status('⚠️ Format non lu. Utilise une photo, un PDF ou un fichier texte.');
  } catch { status('⚠️ Impossible de lire ce fichier.'); }
}
$('#photo').onchange = onFile;
$('#file').onchange = onFile;
$('#f-txt').onsubmit = e => { e.preventDefault(); lire(); };

// ---------- Entraînement ----------
const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/(\d),(\d)/g, '$1.$2').replace(/[^a-z0-9.]+/g, ' ').replace(/\b(le|la|les|l|un|une|des)\b/g, '').replace(/\s+/g, ' ').trim();
const BRAVO = ['Bravo ! ', 'Super ! ', 'Génial ! ', 'Exactement ! ', 'Tu gères ! '];

// Distance d'édition (lettres oubliées, en trop ou inversées).
function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const brut = s => String(s ?? '').toLowerCase().replace(/[’']/g, "'").replace(/[.!?;:,]+$/g, '').replace(/\s+/g, ' ').trim();
// Verdict d'une réponse écrite : juste, juste avec un conseil d'orthographe, presque (dictée), ou faux.
function verdict(given, q) {
  const cands = [q.reponse, ...(q.accepte || [])].filter(Boolean);
  if (cands.some(c => brut(c) === brut(given))) return { etat: 'ok' };
  const proche = cands.find(c => norm(c) === norm(given));
  if (proche) return /[^\x00-\x7f]/.test(proche) && brut(proche).normalize('NFD').replace(/[\u0300-\u036f]/g, '') === brut(given).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    ? (q.type === 'dictee' ? { etat: 'presque', note: `Attention aux accents : on écrit « ${proche} ».` } : { etat: 'ok', note: `Attention aux accents : on écrit « ${proche} ».` })
    : { etat: 'ok' };
  if (/^[\d.,\s]+$/.test(String(given).trim())) return { etat: 'ko' };   // un nombre : pas d'à-peu-près
  const g = norm(given), c = cands.map(x => ({ x, d: lev(g, norm(x)), n: norm(x).length })).sort((a, b) => a.d - b.d)[0];
  const tol = c.n >= 8 ? 2 : c.n >= 4 ? 1 : 0;
  if (c.d > 0 && c.d <= tol) return q.type === 'dictee'
    ? { etat: 'presque', note: `Presque ! Une petite erreur d'orthographe : on écrit « ${c.x} ».` }
    : { etat: 'ok', note: `Ta réponse est juste, mais attention à l'orthographe : on écrit « ${c.x} ».` };
  return { etat: 'ko' };
}
// Question qui donne sa réponse dans l'énoncé (« bonne orthographe du mot "savant" ? ») : écartée.
const fuite = q => {
  if (['vraifaux', 'frise', 'carte', 'schema', 'ordre', 'associer', 'classer'].includes(q.type)) return false;
  const r = norm(q.reponse);
  return r.length >= 3 && !/^\d+$/.test(r) && (' ' + norm(`${q.enonce} ${q.texte || ''}`) + ' ').includes(' ' + r + ' ');
};
// Lecture à voix haute (dictée), gratuite, intégrée au téléphone.
function dire(txt) {
  try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(txt); u.lang = 'fr-FR'; u.rate = .85; speechSynthesis.speak(u); } catch {}
}

// Tire des questions variées : d'abord les moins vues, ordre progressif, propositions mélangées.
// Rend chaque question jouable (l'IA oublie parfois un champ) ; null si elle ne peut pas l'être.
const txt = x => typeof x === 'string' || typeof x === 'number' ? String(x) : x?.texte || x?.nom || x?.label || x?.text || '';
function jouable(q0) {
  if (!q0 || !q0.enonce || fuite(q0)) return null;
  const q = { ...q0, choix: (q0.choix || []).map(txt).filter(Boolean) };
  q.reponse = Array.isArray(q.reponse) ? q.reponse.map(txt).join(', ') : txt(q.reponse);
  const ok = l => Array.isArray(l) && l.length;
  const trousDe = l => { const t = (q.trous || []).map(Number).filter(i => i >= 0 && i < l.length); return t.length ? t : [Math.floor(l.length / 2)]; };
  switch (q.type) {
    case 'carte': return carteItems(carteOf(q)).length ? q : null;
    case 'frise': q.items = (q.items || []).filter(it => it?.texte); if (q.items.length < 2) return null; q.trous = trousDe(q.items); return q;
    case 'schema': q.etapes = (q.etapes || []).filter(e => e?.nom); if (q.etapes.length < 2) return null; q.trous = trousDe(q.etapes); return q;
    case 'ordre': q.etapes = (q.etapes || []).filter(e => e?.nom); return q.etapes.length > 1 ? q : null;
    case 'associer': q.paires = (q.paires || []).filter(x => x?.a && x?.b); return q.paires.length > 1 ? q : null;
    case 'classer': q.elements = (q.elements || []).filter(e => e?.nom && e?.cat);
      if (!ok(q.categories)) q.categories = [...new Set(q.elements.map(e => e.cat))];
      return q.categories.length > 1 && q.elements.length ? q : null;
    case 'vraifaux': { const r = norm(q.reponse); if (/^(vrai|true|oui)/.test(r)) q.reponse = 'Vrai'; else if (/^(faux|false|non)/.test(r)) q.reponse = 'Faux'; else return null; return q; }
    case 'dictee': return q.reponse ? q : null;
    case 'trou':
      if (q.texte && /_{2,}/.test(q.texte)) return q.reponse ? q : null;
      if (q.texte && q.reponse && norm(q.texte).includes(norm(q.reponse))) {   // le mot est dans la phrase : on fait le trou
        q.texte = q.texte.replace(new RegExp(q.reponse.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), '____'); if (/_{2,}/.test(q.texte)) return q;
      }
      q.texte = ''; q.type = q.choix.length > 1 ? 'qcm' : 'courte';   // pas de phrase à trous : on pose la question autrement
      return q.reponse ? q : null;
    case 'qcm': case 'intrus':
      if (q.choix.length > 1 && q.reponse) { if (!q.choix.some(c => norm(c) === norm(q.reponse))) q.choix.push(q.reponse); return q; }
      return q.reponse ? { ...q, type: 'courte', choix: [] } : null;
    case 'courte': return q.reponse ? q : null;
    default: return q.reponse ? { ...q, type: q.choix.length > 1 ? 'qcm' : 'courte' } : null;
  }
}
const cleQ = q => norm(q.type + ' ' + q.enonce + ' ' + (q.reponse || txt(q.items?.[0]) || txt(q.paires?.[0]?.a) || ''));
const vu = (p, q, i) => (p.vus || {})[cleQ(q)] || 0;

// Tire des questions variées : d'abord les jamais vues (comptées par question, pas par numéro), ordre progressif, propositions mélangées.
function draw(p, n) {
  p.vus ||= {};
  for (const k of Object.keys(p.vus)) if (/^\d+$/.test(k)) { const q = p.questions[k]; if (q) p.vus[cleQ(q)] = Math.max(p.vus[cleQ(q)] || 0, p.vus[k]); delete p.vus[k]; }   // ancien format
  const tri = shuffle(p.questions.map((q, i) => ({ q: jouable(q), i }))).filter(x => x.q).sort((a, b) => vu(p, a.q) - vu(p, b.q));
  const deja = new Set(), pris = [];
  for (const x of tri) {   // pas deux fois la même question ni la même réponse dans une partie
    if (pris.length >= n) break;
    const cle = norm(x.q.reponse || '') || norm(x.q.enonce);
    if (deja.has(cle) || deja.has(norm(x.q.enonce))) continue;
    deja.add(cle); deja.add(norm(x.q.enonce)); pris.push(x);
  }
  for (const x of tri) if (pris.length < n && !pris.includes(x)) pris.push(x);   // banque trop petite : on complète
  pris.forEach(x => p.vus[cleQ(x.q)] = (p.vus[cleQ(x.q)] || 0) + 1);
  p.at = Date.now();
  return pris.map(x => ({ ...x.q, choix: shuffle(x.q.choix || []) })).sort((a, b) => (a.niveau || 2) - (b.niveau || 2));
}

// Ajoute de nouvelles questions à la banque (jamais les mêmes).
async function more(d, n = 12) {
  const r = await ia({ action: 'more', profil: S.profil, devoir: d, deja: S.packs[d.id].questions.map(q => q.enonce), n });
  const p = S.packs[d.id];   // relu après l'attente : la synchro a pu remplacer l'objet
  if (!p) return;
  const seen = new Set(p.questions.map(q => norm(q.enonce)));
  for (const q of r.questions || []) if (q.enonce && !seen.has(norm(q.enonce))) { seen.add(norm(q.enonce)); p.questions.push(q); }
  if (p.questions.length > 60) p.questions = p.questions.slice(-60);   // banque plafonnée : app plus légère, synchro plus rapide
  p.vus ||= {}; p.at = Date.now(); save();
}
const unseen = p => p.questions.filter(q => { const j = jouable(q); return j && !vu(p, j); }).length;

let partie = 0;   // n° de la partie en cours : un clic de plus ne relance pas une partie déjà commencée
async function train(d, goal = false) {
  const moi = ++partie;
  let p = S.packs[d.id];
  let n = goal ? 20 : SIZE[p.type] || 8;
  if (catOf(d) === 'Géographie' && !ficheOf(p).cartes?.length) enrichir(d.id, S.fiches[d.id] || { ...d, titre: p.titre, fiche: ficheOf(p) });   // cartes manquantes : en arrière-plan
  // Pas assez de questions jamais vues : on en fait fabriquer avant de commencer (20 s au plus, sinon on joue avec ce qu'on a).
  if (unseen(p) < n) {
    show('train'); $('#t-end').hidden = true; $('#t-memo').hidden = true; $('#t-kind').textContent = ''; $('#t-title').textContent = emojiOf(d) + ' ' + (p.titre || d.matiere);
    $('#t-q').hidden = false;
    $('#t-q').innerHTML = '<p class="status"><i class="spin"></i> ' + (goal ? '🦉 Je prépare de nouvelles questions pour ton objectif 20/20…' : '🦉 Je prépare de nouvelles questions…') + '</p>';
    await Promise.race([more(d, Math.min(12, n - unseen(p) + 3)).catch(() => {}), new Promise(ok => setTimeout(ok, 20000))]);
    if (moi !== partie || $('#v-train').hidden) return;   // une autre partie a été lancée, ou on est revenu en arrière
    p = S.packs[d.id];
  }
  status('');
  n = Math.min(n, p.questions.length);
  const qs = draw(p, n);
  n = qs.length;   // des questions écartées (réponse dans l'énoncé) : le total suit ce qui est vraiment posé
  if (unseen(p) < (goal ? 20 : 12)) more(d, 12).catch(() => {});   // en arrière-plan : de quoi varier la prochaine partie (et le 20/20)
  save();

  let k = 0, score = 0, tries = 0, combo = 0;
  const queue = qs.map(q => ({ ...q, first: true }));
  show('train'); status('');
  $('#t-kind').textContent = goal ? '🎯 Objectif 20/20' : KIND[p.type] || 'Entraînement';
  $('#t-kind').className = 'tag k-' + p.type;
  $('#t-title').textContent = emojiOf(d) + ' ' + (p.titre || d.matiere);
  $('#t-kind').textContent += ' · ⏰ pour ' + (daysTo(d.pour) === 0 ? "aujourd'hui" : daysTo(d.pour) === 1 ? 'demain' : fmt(d.pour));
  const f = ficheOf(p), memo = $('#t-memo');
  memo.hidden = !f.a_retenir.length; memo.open = !goal;
  memo.querySelector('ul').replaceChildren(...f.a_retenir.map(m => el('li', null, m)));
  $('#t-fiche').onclick = () => openFiche(d.id, 'train');
  $('#t-end').hidden = true;

  const step = () => {
    const box = $('#t-q'); box.hidden = false; box.replaceChildren();
    const q = queue[k], left = queue.length - k;
    const head = el('div', 'q-head');
    head.append(el('span', null, q.first ? `Question ${qs.indexOf(qs.find(x => x.enonce === q.enonce)) + 1} / ${n}` : '🔁 On réessaie !'), el('span', null, `⭐ ${score}`));
    const bar = el('div', 'bar'), fill = el('i'), rocket = el('span', null, '🚀');
    fill.style.width = rocket.style.left = (Math.min(k, n) / Math.max(queue.length, n) * 100) + '%'; bar.append(fill, rocket);
    box.append(head, bar, el('p', 'q-text', q.enonce));

    // 💡 Indice : d'abord la piste de l'IA, puis une aide automatique adaptée au jeu (2 indices au plus).
    let aide = 0;
    const indiceBtn = el('button', 'btn alt sm indice', '💡 Indice'), indiceBox = el('div', 'indice-box');
    indiceBtn.type = 'button'; indiceBox.hidden = true;
    const auto = () => {
      const faux = [...box.querySelectorAll('.choices .choice')].filter(b => !b.disabled && q.reponse && norm(b.textContent) !== norm(q.reponse));
      if (faux.length > 1) { const b = faux[Math.random() * faux.length | 0]; b.disabled = true; b.classList.add('barre'); return 'J\'ai retiré une mauvaise réponse ✂️'; }
      const vides = [...box.querySelectorAll('select.hole')].filter(x => !x.value), sel = vides.length > 1 && vides[0];   // jamais la dernière case
      if (sel) { sel.value = sel.dataset.attendu; sel.disabled = true; sel.classList.add('aide'); sel.dispatchEvent(new Event('change')); return 'J\'ai rempli une case pour toi ✨'; }
      if (q.type === 'ordre' && q.etapes?.length) return `La première étape est : ${q.etapes[0].icone || ''} ${q.etapes[0].nom}`;
      if (q.type === 'associer' && q.paires?.length) { const x = q.paires[Math.random() * q.paires.length | 0]; return `« ${x.a} » va avec « ${x.b} »`; }
      if (q.type === 'classer' && q.elements?.length) { const x = q.elements[Math.random() * q.elements.length | 0]; return `« ${x.nom} » va dans « ${x.cat} »`; }
      if (q.type === 'vraifaux') return 'Relis bien la phrase : un seul mot peut tout changer 😉';
      if (q.reponse) {
        const r = String(q.reponse).trim(), mots = r.split(/\s+/).length;
        return `Ça commence par « ${r[0].toUpperCase()} »` + (mots > 1 ? ` et il y a ${mots} mots.` : ` et ça fait ${r.replace(/[^\p{L}\d]/gu, '').length} lettres.`);
      }
      return 'Relis ta fiche 📘 : la réponse s\'y trouve.';
    };
    indiceBtn.onclick = () => {
      aide++;
      const txt = aide === 1 && q.indice ? q.indice : auto();
      indiceBox.hidden = false; indiceBox.append(el('p', null, '💡 ' + txt));
      if (aide >= 2 || (aide === 1 && !q.indice && !/retiré|rempli/.test(txt))) indiceBtn.disabled = true;
    };
    const passer = el('button', 'btn alt sm passer', '⏭️ Passer'); passer.type = 'button';
    passer.onclick = () => finish(false, q.reponse ? `La réponse : ${q.reponse}.` : 'Question passée.', null, true);
    const outils = el('div', 'row outils'); outils.append(indiceBtn, passer);
    box.append(outils, indiceBox);

    // good : true (juste), 'presque' (dictée avec une petite faute : pas de point, mais pas « faux »), false.
    const finish = (good, correction, note, passe = false) => {
      const juste = good === true;
      if (juste && q.first) score++;
      tries++; combo = juste ? combo + 1 : 0;
      // Objectif 20/20 : une question ratée revient à la fin jusqu'à ce qu'elle soit réussie.
      if (!juste && goal) queue.push({ ...q, first: false, choix: shuffle(q.choix || []) });
      box.querySelectorAll('button,input,select').forEach(x => x.disabled = true);
      const fb = el('div', 'fb ' + (juste ? (note ? 'mid' : 'ok') : good === 'presque' ? 'mid' : 'ko'));
      fb.append(el('strong', null, juste ? BRAVO[tries % BRAVO.length] : good === 'presque' ? '' : passe ? `⏭️ Question passée. ${correction} ` : `Presque ! ${correction} `));
      if (note) fb.append(el('div', 'note', '✏️ ' + note));
      if (aide && juste) fb.append(el('div', 'small mut', '💡 Trouvé avec un indice : bien joué quand même !'));
      fb.append(document.createTextNode(q.explication || ''));
      if (combo >= 3) fb.prepend(el('div', 'combo', `🔥 Combo x${combo} !`));
      if (!good && goal) fb.append(el('div', 'small', '🔁 Cette question reviendra à la fin.'));
      const next = el('button', 'btn', k + 1 < queue.length ? 'Suivant →' : 'Voir mon score 🎉');
      next.onclick = () => { k++; k < queue.length ? step() : end(); };
      box.append(fb, next); next.focus();
    };
    const answer = (given, btn) => {
      if (btn) {   // bouton : c'est juste ou faux
        const good = norm(given) === norm(q.reponse) || (q.accepte || []).some(a => norm(a) === norm(given));
        box.querySelectorAll('.choice').forEach(c => { if (norm(c.textContent) === norm(q.reponse)) c.classList.add('ok'); });
        if (!good) btn.classList.add('ko');
        return finish(good, `La réponse : ${q.reponse}.`);
      }
      const v = verdict(given, q);   // réponse écrite : un peu d'indulgence sur l'orthographe
      finish(v.etat === 'ok' ? true : v.etat, `La réponse : ${q.reponse}.`, v.note);
    };
    const ecrire = (placeholder = 'Ta réponse') => {
      const fm = el('form', 'row'), inp = el('input'); inp.placeholder = placeholder; inp.autocomplete = 'off';
      inp.setAttribute('autocapitalize', 'off'); inp.spellcheck = false;   // pas de correcteur du téléphone : c'est Céleste qui écrit
      fm.append(inp, el('button', 'btn', 'Valider'));
      fm.onsubmit = e => { e.preventDefault(); if (inp.value.trim()) answer(inp.value); };
      box.append(fm); inp.focus();
    };
    // Frise / carte à trous : une liste déroulante par trou, on valide quand tout est rempli.
    const holes = (pairs, render) => {
      const opts = shuffle(pairs.map(x => x.attendu));
      const sels = pairs.map((pr) => {
        const sel = el('select', 'hole'); sel.dataset.attendu = pr.attendu; sel.append(el('option', null, '— choisis —'));
        opts.forEach(o => sel.append(Object.assign(el('option', null, o), { value: o })));
        sel.firstChild.value = ''; return sel;
      });
      render(sels);
      const ok = el('button', 'btn', 'Valider'); ok.disabled = true;
      sels.forEach(x => x.onchange = () => ok.disabled = sels.some(y => !y.value));
      ok.onclick = () => {
        let all = true;
        sels.forEach((x, i) => { const bon = x.value === pairs[i].attendu; all &&= bon; x.classList.add(bon ? 'ok' : 'ko');
          if (!bon) x.after(el('span', 'fix', '→ ' + pairs[i].attendu)); });
        finish(all, 'Regarde les corrections en vert ci-dessus.');
      };
      box.append(ok);
    };

    if (q.type === 'frise' && q.items?.length) {
      const tr = new Set(q.trous?.length ? q.trous : [1]);
      const pairs = q.items.map((it, i) => ({ i, attendu: it.texte })).filter(x => tr.has(x.i));
      holes(pairs, sels => box.append(friseNode(q.items, (it, i) => tr.has(i) ? sels[pairs.findIndex(x => x.i === i)] : null)));
    } else if (q.type === 'schema' && q.etapes?.length) {
      const tr = new Set(q.trous?.length ? q.trous : [1]);
      const pairs = q.etapes.map((e, i) => ({ i, attendu: e.nom })).filter(x => tr.has(x.i));
      holes(pairs, sels => box.append(schemaNode({ forme: q.forme, etapes: q.etapes.map(e => ({ ...e, desc: '' })) },
        (e, i) => tr.has(i) ? sels[pairs.findIndex(x => x.i === i)] : null)));
    } else if (q.type === 'ordre' && q.etapes?.length > 1) {
      // Jeu : toucher les étapes dans le bon ordre.
      const bon = q.etapes.map(e => e.nom);
      let mix = shuffle(q.etapes); while (q.etapes.length > 2 && mix.every((e, i) => e.nom === bon[i])) mix = shuffle(q.etapes);
      const pris = [], rep = el('ol', 'ordre-rep'), pool = el('div', 'choices'), ok = el('button', 'btn', 'Valider');
      const reset = el('button', 'btn alt', '↺ Recommencer'); ok.disabled = true;
      const draw = () => {
        rep.replaceChildren(...pris.map(e => el('li', null, `${e.icone || ''} ${e.nom}`)));
        pool.replaceChildren(...mix.filter(e => !pris.includes(e)).map(e => {
          const b = el('button', 'choice', `${e.icone || ''} ${e.nom}`); b.onclick = () => { pris.push(e); draw(); }; return b;
        }));
        ok.disabled = pris.length < mix.length;
      };
      reset.onclick = () => { pris.length = 0; draw(); };
      ok.onclick = () => {
        let all = true;
        [...rep.children].forEach((li, i) => { const b = pris[i].nom === bon[i]; all &&= b; li.classList.add(b ? 'ok' : 'ko'); });
        reset.disabled = true;
        finish(all, 'Le bon ordre : ' + bon.join(' → ') + '.');
      };
      box.append(el('p', 'small mut', '👆 Touche les étapes dans le bon ordre :'), rep, pool);
      const row = el('div', 'row'); row.append(reset, ok); box.append(row); draw();
    } else if (q.type === 'carte' && carteItems(carteOf(q)).length) {
      const m = el('div', 'map'); box.append(m);
      drawMap(m, q, { quiz: true }).then(items => {
        if (!items.length) return finish(false, 'Carte indisponible : passe à la suite.');
        holes(items.map(it => ({ attendu: it.nom })), sels => {
          const ul = el('ol', 'map-legend'); sels.forEach(x => { const li = el('li'); li.append(x); ul.append(li); }); box.append(ul);
        });
      });
    } else if (q.type === 'dictee' && q.reponse) {
      // Dictée : la phrase puis le mot sont lus à voix haute.
      const lire = () => dire(q.phrase ? `${q.phrase}. ... ${q.reponse}` : q.reponse);
      const ecoute = el('button', 'btn alt ecoute', '🔊 Écouter'); ecoute.type = 'button'; ecoute.onclick = lire;
      const lent = el('button', 'btn alt', '🐢 Le mot seul'); lent.type = 'button'; lent.onclick = () => dire(q.reponse);
      const row = el('div', 'row'); row.append(ecoute, lent); box.append(row);
      ecrire('Écris le mot ici'); setTimeout(lire, 300);
    } else if (q.type === 'trou' && q.texte) {
      const t = el('p', 'trou'), [avant, apres = ''] = q.texte.split(/_{2,}/);
      const blanc = el('span', 'blanc', ' ? '); t.append(avant, blanc, apres); box.append(t);
      if (q.choix?.length) {
        const c = el('div', 'choices');
        q.choix.forEach(ch => { const b = el('button', 'choice', ch); b.onclick = () => { blanc.textContent = ` ${q.reponse} `; answer(ch, b); }; c.append(b); });
        box.append(c);
      } else ecrire('Le mot qui manque');
    } else if (q.type === 'associer' && q.paires?.length > 1) {
      // Relier : toucher un élément à gauche puis son partenaire à droite.
      const G = shuffle(q.paires), D = shuffle(q.paires), lien = new Map(), couleurs = ['#ffd6e0', '#fff1b8', '#cdf5e6', '#d9e4ff', '#f1dcff'];
      let sel = null;
      const grille = el('div', 'assoc'), colG = el('div'), colD = el('div'), ok = el('button', 'btn', 'Valider'); ok.disabled = true;
      const peindre = () => {
        [...colG.children].forEach((b, i) => { const n = [...lien.keys()].indexOf(G[i]); b.style.background = n >= 0 ? couleurs[n % 5] : ''; b.classList.toggle('sel', sel === G[i]); });
        [...colD.children].forEach((b, i) => { const n = [...lien.values()].indexOf(D[i]); b.style.background = n >= 0 ? couleurs[[...lien.keys()].findIndex(k => lien.get(k) === D[i]) % 5] : ''; });
        ok.disabled = lien.size < q.paires.length;
      };
      G.forEach(pr => { const b = el('button', 'choice', pr.a); b.onclick = () => { lien.delete(pr); sel = pr; peindre(); }; colG.append(b); });
      D.forEach(pr => { const b = el('button', 'choice', pr.b); b.onclick = () => {
        if (!sel) return; for (const [k, v] of lien) if (v === pr) lien.delete(k);
        lien.set(sel, pr); sel = null; peindre(); }; colD.append(b); });
      ok.onclick = () => {
        let all = true;
        [...colG.children].forEach((b, i) => { const bon = lien.get(G[i]) === G[i]; all &&= bon; b.classList.add(bon ? 'ok' : 'ko'); });
        finish(all, 'Les bonnes paires : ' + q.paires.map(x => `${x.a} → ${x.b}`).join(' ; ') + '.');
      };
      grille.append(colG, colD);
      box.append(el('p', 'small mut', '👆 Touche un élément à gauche, puis son partenaire à droite.'), grille, ok);
    } else if (q.type === 'classer' && q.categories?.length > 1 && q.elements?.length) {
      // Trier : chaque élément dans sa catégorie.
      const choisi = new Map(), ok = el('button', 'btn', 'Valider'); ok.disabled = true;
      const liste = el('div', 'classer');
      shuffle(q.elements).forEach(it => {
        const ligne = el('div', 'ligne'); ligne.append(el('b', null, it.nom));
        const btns = el('div', 'cats');
        q.categories.forEach(c => { const b = el('button', 'cat', c); b.onclick = () => {
          choisi.set(it, c); [...btns.children].forEach(x => x.classList.toggle('on', x === b)); ok.disabled = choisi.size < q.elements.length; }; btns.append(b); });
        ligne.append(btns); liste.append(ligne);
      });
      ok.onclick = () => {
        let all = true;
        [...liste.children].forEach(l => { const it = q.elements.find(e => e.nom === l.firstChild.textContent); const bon = choisi.get(it) === it.cat; all &&= bon;
          l.classList.add(bon ? 'ok' : 'ko'); if (!bon) l.append(el('span', 'fix', '→ ' + it.cat)); });
        finish(all, 'Regarde les corrections ci-dessus.');
      };
      box.append(liste, ok);
    } else if (q.type === 'courte') {
      ecrire();
    } else {
      if (q.type === 'intrus') box.append(el('p', 'small mut', '🕵️ Un de ces éléments ne va pas avec les autres : lequel ?'));
      const c = el('div', 'choices');
      for (const ch of q.type === 'vraifaux' ? ['Vrai', 'Faux'] : q.choix || []) {
        const b = el('button', 'choice', ch); b.onclick = () => answer(ch, b); c.append(b);
      }
      box.append(c);
    }
    // Filet de sécurité : toujours un moyen de répondre (sinon « Passer » reste disponible).
    if (q.type !== 'carte' && ![...box.querySelectorAll('button,input,select')].some(x => !x.closest('.outils') && !x.disabled)) {
      if (q.reponse) ecrire(); else passer.classList.add('pulse');
    }
  };

  const end = () => {
    $('#t-q').hidden = true;
    const pct = score / n, old = S.results[d.id] || {};
    const r = { ...old, at: Date.now() };
    if (goal) r.best20 = Math.max(old.best20 ?? 0, score);
    else if (!old.total || score / n >= old.score / old.total) Object.assign(r, { score, total: n });   // meilleur score
    r.score ??= 0; r.total ??= n;
    S.results[d.id] = r;
    if (!S.jours.includes(today())) S.jours.push(today());
    save();
    const e = $('#t-end'); e.hidden = false; e.replaceChildren(
      el('p', 'trophy', pct === 1 && goal ? '🎯' : pct >= .8 ? '🏆' : pct >= .5 ? '🥈' : '💪'),
      el('p', 'score', `${score} / ${n}`),
      el('p', null, goal
        ? (pct === 1 ? 'OBJECTIF 20/20 ATTEINT ! Tu es incollable 🦉✨' : `Toutes les questions sont maintenant réussies 💪. Ton score du premier coup : ${score}/20. Rejoue pour viser 20/20 !`)
        : pct >= .8 ? 'Excellent, tu es prête ! 🦉 Plume est fière de toi.' : pct >= .5 ? 'Bien joué ! Relis la fiche et rejoue : les questions changent à chaque fois.' : 'Courage ! Relis la fiche, puis rejoue : de nouvelles questions t\'attendent.'));
    const again = el('button', 'btn alt', '🔁 Rejouer (nouvelles questions)'); again.onclick = () => train(d, goal);
    const fic = el('button', 'btn alt', '📘 Relire la fiche'); fic.onclick = () => openFiche(d.id, 'home');
    const row = el('div', 'row'); row.style.justifyContent = 'center'; row.append(again, fic);
    if (p.type === 'evaluation' && !goal) { const g = el('button', 'btn goal', '🎯 Objectif 20/20'); g.onclick = () => train(d, true); row.append(g); }
    const back = el('button', 'btn', 'Mes missions'); back.onclick = home; row.append(back);
    e.append(row);
    if (pct >= .8) confetti();
  };
  step();
}

// ---------- Fiches pédagogiques ----------
// Anciennes missions (sans fiche) : on en fabrique une à partir du mémo.
const ficheOf = p => {
  const f = p.fiche || {};
  return { intro: f.intro || '', sections: f.sections || [], a_retenir: f.a_retenir || p.memo || [], astuce: f.astuce || '', pieges: f.pieges || [],
    frise: f.frise || [], personnages: f.personnages || [], carte: f.carte || null, cartes: f.cartes || [], schema: f.schema || null, visuels: f.visuels };
};

function ficheNode(meta) {
  const f = meta.fiche, art = el('article', 'fiche k-' + (meta.type || ''));
  const head = el('header', 'fiche-head');
  head.append(el('small', null, `${emojiOf(meta)} ${meta.matiere}`), el('h1', null, meta.titre || meta.consigne));
  const body = el('div', 'fiche-body');
  if (f.intro) body.append(el('p', 'intro', f.intro));
  for (const sct of f.sections) {
    const div = el('section'); div.append(el('h3', null, sct.titre));
    const ul = el('ul'); (sct.points || []).forEach(t => ul.append(el('li', null, t))); div.append(ul);
    if (sct.exemple) { const ex = el('div', 'ex'); ex.append(el('b', null, 'Exemple : '), document.createTextNode(sct.exemple)); div.append(ex); }
    body.append(div);
  }
  const box = (cls, titre, items) => {
    if (!items?.length) return;
    const b = el('div', 'box ' + cls); b.append(el('h3', null, titre));
    if (items.length === 1) b.append(el('p', null, items[0]));
    else { const ul = el('ul'); items.forEach(t => ul.append(el('li', null, t))); b.append(ul); }
    body.append(b);
  };
  if (f.frise?.length) { const sct = el('section'); sct.append(el('h3', null, '🕰️ La frise chronologique'), friseNode(f.frise)); body.append(sct); }
  if (f.schema?.etapes?.length) {
    const sct = el('section'); sct.append(el('h3', null, '🔬 ' + (f.schema.titre || 'Le schéma')), schemaNode(f.schema));
    if (f.schema.wiki) {   // vrai schéma illustré (image principale de l'article Wikipédia)
      const fig = el('figure', 'wikifig'); sct.append(fig);
      wiki(f.schema.wiki).then(w => {
        if (!w.img) return fig.remove();
        const im = Object.assign(el('img'), { src: w.img.replace(/\/\d+px-/, '/640px-'), alt: f.schema.titre || '', loading: 'lazy' });
        im.onerror = () => fig.remove();
        fig.append(im, el('figcaption', null, 'Schéma illustré · Wikipédia'));
      });
    }
    body.append(sct);
  }
  if (f.personnages?.length) {
    const sct = el('section'); sct.append(el('h3', null, '👤 Les personnages importants'));
    const g = el('div', 'persos'); f.personnages.forEach(pp => g.append(persoCard(pp))); sct.append(g); body.append(sct);
  }
  for (const c of [...(f.cartes || []), ...(f.carte && !f.cartes?.length ? [f.carte] : [])]) {
    if (!carteItems(carteOf(c)).length && !FONDS[c.fond]) continue;
    const sct = el('section'), m = el('div', 'map');
    sct.append(el('h3', null, '🗺️ ' + (c.titre || 'La carte'))); sct.append(m);
    if (c.legende) sct.append(el('p', 'small mut', c.legende));
    body.append(sct);
    requestAnimationFrame(() => drawMap(m, c));
  }
  box('box-retenir', '⭐ À retenir', f.a_retenir);
  box('box-astuce', '🦉 L\'astuce de Plume', f.astuce ? [f.astuce] : []);
  box('box-pieges', '⚠️ Pièges à éviter', f.pieges);
  art.append(head, body);
  return art;
}

let ficheFrom = 'home';
function openFiche(id, from = 'fiches') {
  const meta = S.fiches[id] || (S.packs[id] && { ...S.devoirs.find(d => d.id === id), titre: S.packs[id].titre, type: S.packs[id].type, fiche: ficheOf(S.packs[id]) });
  if (!meta) return;
  ficheFrom = from;
  const box = $('#fiche-box'); box.replaceChildren(ficheNode(meta));
  const acts = el('div', 'fiche-actions');
  const d = S.devoirs.find(x => x.id === id && S.packs[id]);
  if (d) { const t = el('button', 'btn', "🚀 M'entraîner"); t.onclick = () => train(d); acts.append(t); }
  const pr = el('button', 'btn alt', '🖨️ Imprimer'); pr.onclick = () => print(); acts.append(pr);
  box.querySelector('.fiche').append(acts);
  show('fiche');
  enrichir(id, meta);
}

// Anciennes fiches d'histoire / géographie / sciences : on demande les visuels une seule fois.
const essaye = new Set();
async function enrichir(id, meta) {
  const f = meta.fiche || {}, cat = catOf(meta);
  const vieilleCarte = cat === 'Géographie' && f.visuels !== 2;   // cartes « atlas » (version 2)
  const sansCarte = cat === 'Géographie' && !f.cartes?.length && !essaye.has(id);   // l'IA a oublié les cartes : on les redemande
  essaye.add(id);
  if (!vieilleCarte && !sansCarte && (f.visuels || !['Histoire', 'Géographie', 'Sciences'].includes(cat) || f.frise?.length || f.carte || f.schema || (cat !== 'Sciences' && f.personnages?.length))) return;
  const d = S.devoirs.find(x => x.id === id) || { matiere: meta.matiere, consigne: meta.consigne };
  status('');
  const note = el('p', 'status', '🦉 J\'ajoute une frise, un schéma, des personnages ou une carte à ta fiche…'); $('#fiche-box').prepend(note);
  try {
    const v = await ia({ action: 'visuels', devoir: d, titre: meta.titre, profil: S.profil });
    const plus = { frise: v.frise || [], personnages: v.personnages || [], carte: null, cartes: v.cartes || (v.carte ? [v.carte] : []), schema: v.schema || null, visuels: 2 };
    S.fiches[id] = { ...S.fiches[id], ...meta, fiche: { ...f, ...plus }, at: Date.now() };
    const p = S.packs[id];
    if (p) {
      if (vieilleCarte || sansCarte) p.questions = p.questions.filter(q => q.type !== 'carte' || q.fond);   // anciennes cartes à points remplacées
      p.fiche = { ...(p.fiche || {}), ...plus }; p.questions.push(...(v.questions || [])); p.at = Date.now();
    }
    save();
    if (!$('#v-fiche').hidden) openFiche(id, ficheFrom);
  } catch { note.textContent = '⚠️ Visuels indisponibles pour le moment.'; }
}

// ---------- Visuels : frise, personnages (Wikipédia / Vikidia), cartes (OpenStreetMap) ----------
function friseNode(items, slot = () => null) {
  const ol = el('ol', 'frise');
  items.forEach((it, i) => {
    const li = el('li'); li.append(el('span', 'an', it.label || String(it.annee)));
    const sl = slot(it, i); li.append(sl || el('span', 'ev', it.texte)); ol.append(li);
  });
  return ol;
}

// Schéma : étapes reliées par des flèches (chaîne) ou en boucle (cycle).
function schemaNode(sc, slot = () => null) {
  const ol = el('ol', 'schema' + (sc.forme === 'cycle' ? ' cycle' : ''));
  sc.etapes.forEach((e, i) => {
    const li = el('li'); li.append(el('span', 'ico', e.icone || '🔹'));
    const t = el('div'); t.append(slot(e, i) || el('b', null, e.nom)); if (e.desc && !slot(e, i)) t.append(el('small', null, e.desc));
    li.append(t); ol.append(li);
  });
  if (sc.forme === 'cycle') ol.append(el('li', 'boucle', '🔁 … et le cycle recommence'));
  return ol;
}

const wikiCache = store.get('wiki', {});
async function wiki(titre) {
  if (wikiCache[titre]) return wikiCache[titre];
  const get = t => fetch('https://fr.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(t.replace(/ /g, '_'))).then(r => r.ok ? r.json() : null);
  let w = await get(titre).catch(() => null);
  if (!w || w.type === 'disambiguation') {   // titre approximatif -> recherche
    const r = await fetch(`https://fr.wikipedia.org/w/api.php?action=query&list=search&srlimit=1&format=json&origin=*&srsearch=${encodeURIComponent(titre)}`).then(r => r.json()).catch(() => null);
    const t = r?.query?.search?.[0]?.title; if (t) w = await get(t).catch(() => null);
  }
  const out = w ? { img: w.thumbnail?.source || '', extrait: w.extract || '', url: w.content_urls?.desktop?.page || '', desc: w.description || '' } : {};
  wikiCache[titre] = out; store.set('wiki', wikiCache);
  return out;
}

function persoCard(pp) {
  const b = el('button', 'perso'), img = el('span', 'portrait', '👤');
  b.append(img, el('b', null, pp.nom), el('small', null, pp.dates || pp.role || ''));
  wiki(pp.wiki || pp.nom).then(w => {
    if (!w.img) return;
    const im = Object.assign(el('img'), { src: w.img, alt: '', loading: 'lazy' });
    im.onerror = () => img.replaceChildren('👤'); img.replaceChildren(im);
  });
  b.onclick = () => openPerso(pp);
  return b;
}

async function openPerso(pp) {
  const dlg = $('#perso'), box = dlg.querySelector('.perso-box');
  box.replaceChildren(el('p', 'mut', '🦉 Je cherche…')); dlg.showModal();
  const w = await wiki(pp.wiki || pp.nom);
  const head = el('div', 'perso-head');
  if (w.img) head.append(Object.assign(el('img'), { src: w.img, alt: pp.nom }));
  const t = el('div'); t.append(el('h2', null, pp.nom), el('p', 'mut', [pp.dates, w.desc].filter(Boolean).join(' · '))); head.append(t);
  const links = el('div', 'row');
  links.append(Object.assign(el('a', 'btn alt', '📗 Vikidia (pour les enfants)'), { href: 'https://fr.vikidia.org/w/index.php?search=' + encodeURIComponent(pp.nom), target: '_blank', rel: 'noopener' }));
  if (w.url) links.append(Object.assign(el('a', 'btn alt', '🌐 Wikipédia'), { href: w.url, target: '_blank', rel: 'noopener' }));
  box.replaceChildren(head, el('p', 'role', pp.role || ''), el('p', null, w.extrait || ''), links);
}

let leafletP;
function loadLeaflet() {   // (pas « leaflet » : la bibliothèque écrase window.leaflet)
  return leafletP ||= new Promise((ok, ko) => {
    const base = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/';
    document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: base + 'leaflet.min.css' }));
    const sc = Object.assign(document.createElement('script'), { src: base + 'leaflet.min.js' });
    sc.onload = () => ok(window.L); sc.onerror = ko; document.head.append(sc);
  });
}
// ---------- Cartes d'atlas : vrais contours (régions, départements, pays), mers, fleuves, massifs ----------
// Données libres intégrées à l'app (dossier geo/, voir tools/build-geo.py) : pas de clé, pas de service extérieur.
const FONDS = { france_regions: 'fr-regions', france_departements: 'fr-departements', europe: 'europe', monde: 'monde' };
const geoCache = {};
const geo = n => geoCache[n] ||= fetch(`geo/${n}.json`).then(r => r.json());
const CONTINENTS = { europe: 'Europe', afrique: 'Africa', asie: 'Asia', 'amerique du nord': 'North America', 'amerique du sud': 'South America',
  oceanie: 'Oceania', antarctique: 'Antarctica', amerique: 'North America' };
const CONT_LBL = { Europe: [52, 15], Africa: [5, 20], Asia: [45, 90], 'North America': [45, -100], 'South America': [-15, -60], Oceania: [-25, 135], Antarctica: [-80, 0] };
const PALETTE = ['#ff8fab', '#ffc857', '#7bdff2', '#b8f2a6', '#c8b6ff', '#ffb38a', '#90e0ef', '#f4a7d3'];
const nomGeo = s => norm(String(s || '').replace(/^(r[ée]gion|d[ée]partement|massif|mont[s]?|fleuve|mer|oc[ée]an)\s+(de\s+|du\s+|des\s+|d')?/i, '')).replace(/\bst\b/g, 'saint');
const memeNom = (a, b) => { a = nomGeo(a); b = nomGeo(b); return a === b || (a.length > 3 && b.length > 3 && (a.startsWith(b) || b.startsWith(a))); };
// Nom exact d'abord (« Alpes » ≠ « Alpes de Transylvanie »), sinon nom approchant.
const exact = (fc, nom) => fc?.features.find(x => nomGeo(x.properties.nom) === nomGeo(nom));
const trouve = (fc, nom) => exact(fc, nom) || fc?.features.find(x => memeNom(x.properties.nom, nom));

// Anciennes cartes (que des points) : on choisit un fond adapté.
// L'IA n'écrit pas toujours la carte au bon format (noms seuls, autres clés, carte imbriquée) : on remet tout d'aplomb.
const FLEUVES_RE = /^(la |le |l')?(loire|seine|garonne|rh[oô]ne|rhin|dordogne|sa[oô]ne|meuse|danube|moselle|marne|charente|lot|tarn|allier|vienne|escaut|somme|oise|adour|durance|is[eè]re|elbe|p[oô]|tage|tamise|volga|nil|amazone|mississippi)$/i;
const MERS_RE = /\b(mer|oc[ée]an|manche|golfe|baie)\b/i;
const nomDe = x => typeof x === 'string' ? x : x?.nom || x?.name || x?.label || x?.texte || '';
function carteOf(c) {
  if (!c) return null;
  if (c.carte && typeof c.carte === 'object') c = { ...c.carte, ...c, carte: null };
  if (c.cartes?.[0]) c = { ...c.cartes[0], ...c, cartes: null };
  const objs = l => (Array.isArray(l) ? l : typeof l === 'string' ? l.split(/[,;]/) : []).map(x => typeof x === 'string' ? { nom: x.trim() } : x).filter(x => nomDe(x)).map(x => ({ ...x, nom: nomDe(x) }));
  const k = { ...c, zones: objs(c.zones).concat(objs(c.regions), objs(c.pays), objs(c.departements), objs(c.continents)),
    fleuves: objs(c.fleuves), mers: objs(c.mers).concat(objs(c.oceans)), lieux: [] };
  for (const l of objs(c.lieux)) (isFinite(l.lat) && isFinite(l.lon) ? k.lieux : k.zones).push(l);
  if (!k.zones.length && !k.fleuves.length && !k.mers.length && !k.lieux.length) {   // seulement des noms (« items », « elements », réponse…)
    const vrac = objs(c.items).concat(objs(c.elements), objs(c.trous?.some?.(t => typeof t === 'string' || t?.nom) ? c.trous : []), objs(c.etiquettes), objs(c.choix));
    for (const x of vrac.length ? vrac : objs(Array.isArray(c.reponse) ? c.reponse : String(c.reponse || '').includes(',') ? c.reponse : []))
      (FLEUVES_RE.test(x.nom) ? k.fleuves : MERS_RE.test(x.nom) ? k.mers : k.zones).push(x);
  }
  k.zones = k.zones.filter(z => { if (FLEUVES_RE.test(z.nom)) { k.fleuves.push(z); return false; } if (MERS_RE.test(z.nom)) { k.mers.push(z); return false; } return true; });
  if (!FONDS[k.fond] && /r[ée]gion/i.test(k.fond || '')) k.fond = 'france_regions';
  if (!FONDS[k.fond] && /d[ée]part/i.test(k.fond || '')) k.fond = 'france_departements';
  if (!FONDS[k.fond]) {
    const inFr = k.lieux.every(l => l.lat > 41 && l.lat < 51.5 && l.lon > -5.5 && l.lon < 10);
    const inEu = k.lieux.every(l => l.lat > 34 && l.lat < 72 && l.lon > -25 && l.lon < 45);
    k.fond = inFr ? 'france_regions' : inEu ? 'europe' : 'monde';
  }
  return k;
}
// Éléments à nommer, dans l'ordre des numéros de la carte à trous.
const carteItems = c => [...c.zones.map(x => ({ ...x, k: 'zone' })), ...c.fleuves.map(x => ({ ...x, k: 'fleuve' })),
  ...c.mers.map(x => ({ ...x, k: 'mer' })), ...c.lieux.map(x => ({ ...x, k: 'lieu' }))];

async function drawMap(div, carte, { quiz = false } = {}) {
  const c = carteOf(carte);
  try {
    const L = await loadLeaflet();
    const [fond, pays, reliefs, fleuves, mers] = await Promise.all([geo(FONDS[c.fond]), geo(c.fond === 'monde' ? 'monde' : 'europe'),
      c.fond === 'monde' ? null : geo('reliefs'), c.fleuves.length ? geo('fleuves') : null, geo('mers')]);
    div.classList.add('atlas');
    const map = L.map(div, { scrollWheelZoom: false, zoomSnap: 0.25, attributionControl: true }).setView([46.6, 2.4], 5);   // vue de départ (requise pour placer les points)
    map.attributionControl.setPrefix('').addAttribution('Données © IGN/Etalab, Natural Earth');
    const tags = [];
    const tag = (layer, i, it) => {
      tags.push({ layer, it, txt: quiz ? String(i + 1) : it.nom });
      if (!quiz && it.info) layer.bindPopup(`<b>${String(it.nom).replace(/</g, '')}</b><br>${String(it.info).replace(/</g, '')}`);
    };
    // Étiquette posée sur la partie VISIBLE de l'élément (les Alpes ou une mer débordent de la France).
    const poser = () => tags.forEach(({ layer, it, txt }) => {
      const v = map.getBounds();
      let pos;
      if (it.pos) pos = L.latLng(it.pos);   // point d'étiquette officiel (pays) ou fixe (continent)
      else if (it.k === 'lieu') pos = layer.getLatLng();
      else if (it.k === 'fleuve') {
        const pts = layer.getLayers().flatMap(l => l.getLatLngs().flat(3)).filter(p => v.contains(p));
        pos = pts[Math.floor(pts.length / 2)];
      } else {
        // Plus grand morceau visible (évite la Guyane pour la France, les îles…).
        const parts = layer.getLayers().flatMap(l => (l.getLatLngs ? (Array.isArray(l.getLatLngs()[0]?.[0]) ? l.getLatLngs() : [l.getLatLngs()]) : []))
          .map(poly => L.latLngBounds(poly.flat(2))).filter(pb => pb.isValid() && pb.intersects(v));
        const aire = pb => (pb.getNorth() - pb.getSouth()) * (pb.getEast() - pb.getWest());
        const b = parts.sort((x, y) => aire(y) - aire(x))[0] || layer.getBounds(), s = Math.max(b.getSouth(), v.getSouth()), n = Math.min(b.getNorth(), v.getNorth());
        const w = Math.max(b.getWest(), v.getWest()), e = Math.min(b.getEast(), v.getEast());
        if (s < n && w < e) pos = L.latLng((s + n) / 2, (w + e) / 2);
      }
      if (pos) L.tooltip({ permanent: true, direction: it.k === 'lieu' ? 'right' : 'center', className: 'lbl ' + it.k + (quiz ? ' num' : ''), offset: it.k === 'lieu' ? [6, 0] : [0, 0] })
        .setLatLng(pos).setContent(txt).addTo(map);
    });
    const bounds = [];
    // 1. Terres autour (gris) puis le fond de la leçon (régions / départements / pays) avec ses frontières.
    if (c.fond.startsWith('france')) L.geoJSON(pays, { style: { color: '#b9b2a6', weight: .6, fillColor: '#efe9df', fillOpacity: 1 }, interactive: false }).addTo(map);
    const fondL = L.geoJSON(fond, { style: { color: '#6d6a8f', weight: c.fond === 'france_departements' ? .6 : 1, fillColor: '#fffdf8', fillOpacity: 1 }, interactive: false }).addTo(map);
    // 2. Éléments de la leçon : zones (régions, départements, pays, massifs) coloriées, fleuves, mers, villes.
    let col = 0; const drawn = [];
    carteItems(c).forEach(it => {
      let layer;
      if (it.k === 'zone') {
        // Ordre : nom exact (région, pays, massif), puis continent (« Afrique » ≠ « Afrique du Sud »), puis nom approchant.
        const cont = CONTINENTS[nomGeo(it.nom)];
        const f = !cont && (exact(fond, it.nom) || exact(pays, it.nom) || (!exact(reliefs, it.nom) && (trouve(fond, it.nom) || trouve(pays, it.nom))));
        const r = !cont && !f && trouve(reliefs, it.nom);
        if (cont) {   // continent : tous ses pays coloriés ensemble
          const fs = pays.features.filter(x => x.properties.continent === cont && x.properties.nom !== 'Russie');   // Russie : à cheval sur 2 continents
          it.pos = CONT_LBL[cont];
          if (fs.length) layer = L.geoJSON({ type: 'FeatureCollection', features: fs }, { style: { color: '#4b3fbf', weight: .8, fillColor: PALETTE[col++ % PALETTE.length], fillOpacity: .8 } });
        } else if (f) { if (f.properties.lx != null) it.pos = [f.properties.ly, f.properties.lx]; }
        if (f) layer = L.geoJSON(f, { style: { color: '#4b3fbf', weight: 1.5, fillColor: PALETTE[col++ % PALETTE.length], fillOpacity: .85 } });
        else if (r) layer = L.geoJSON(r, { style: { color: '#8a5a2b', weight: 1, fillColor: '#c99a6b', fillOpacity: .75, dashArray: '3' } });
      } else if (it.k === 'fleuve') {
        const f = trouve(fleuves, it.nom);
        if (f) layer = L.geoJSON(f, { style: { color: '#1f6fd1', weight: 3.5, opacity: .95 } });
      } else if (it.k === 'mer') {
        const f = trouve(mers, it.nom);
        if (f) layer = L.geoJSON(f, { style: { color: '#5aa9e6', weight: 1, fillColor: '#8cc8f2', fillOpacity: .55 } });
      } else {
        layer = L.circleMarker([it.lat, it.lon], { radius: 6, color: '#fff', weight: 2, fillColor: '#e9506b', fillOpacity: 1 });
      }
      if (!layer) return;   // nom inconnu des données : on l'ignore plutôt que d'afficher faux
      layer.addTo(map); tag(layer, drawn.length, it); drawn.push(it);
      bounds.push(it.k === 'lieu' ? L.latLngBounds([[it.lat, it.lon], [it.lat, it.lon]]) : layer.getBounds());
    });
    // Cadrage : la France entière pour les fonds France, sinon les éléments de la leçon.
    const EUROPE = L.latLngBounds([35, -11], [62, 32]);   // sans les îles lointaines (Canaries, outre-mer…)
    const b = c.fond.startsWith('france') ? fondL.getBounds() : c.fond === 'europe' ? c.lieux.reduce((a, l) => a.extend([l.lat, l.lon]), EUROPE) : bounds.reduce((a, x) => a.extend(x), bounds[0] ? L.latLngBounds(bounds[0].getSouthWest(), bounds[0].getNorthEast()) : fondL.getBounds());
    // Département(s) à situer : on zoome dessus, avec les voisins autour.
    const zonesB = c.fond === 'france_departements' && bounds.length ? bounds.reduce((a, x) => a.extend(x), L.latLngBounds(bounds[0].getSouthWest(), bounds[0].getNorthEast())) : null;
    map.fitBounds(zonesB ? zonesB.pad(1.2) : b, { padding: [12, 12] });
    poser();
    return drawn;   // pour la carte à trous : seuls les éléments réellement dessinés sont demandés
  } catch (e) { console.warn('carte', e); div.replaceChildren(el('p', 'mut small', 'Carte indisponible hors connexion.')); return []; }
}
$('#fiche-back').onclick = () => (ficheFrom === 'fiches' ? showFiches() : ficheFrom === 'train' ? show('train') : home());

const CATS = [['Maths', /math|calcul|fraction|g[ée]om[ée]trie|nombre|table|probl|mesure/i], ['Français', /fran[cç]|dict[ée]e|orthog|conjug|gramm|vocab|lecture|po[ée]s|homophon|r[ée]daction/i],
  ['Histoire', /hist/i], ['Géographie', /g[ée]o(?!m)|carte|paysage|relief|fleuve/i], ['Sciences', /scien|svt|techno/i], ['Langues', /angl|allem|espagn|ital|langue/i]];
const CAT_EMO = { Maths: '🔢', Français: '✍️', Histoire: '🏰', Géographie: '🌍', Sciences: '🔬', Langues: '🗣️', Autres: '📚' };
const catOf = m => (CATS.find(([, re]) => re.test(m.matiere)) || CATS.find(([, re]) => re.test(m.consigne || '')) || ['Autres'])[0];
let catSel = 'Toutes';

function renderFiches() {
  const q = norm($('#f-search').value);
  const all = Object.entries(S.fiches).sort((a, b) => b[1].date.localeCompare(a[1].date) || b[1].at - a[1].at);
  const cats = [...new Set(all.map(([, m]) => catOf(m)))];
  if (catSel !== 'Toutes' && !cats.includes(catSel)) catSel = 'Toutes';
  $('#f-cats').replaceChildren(...['Toutes', ...cats].map(c => {
    const b = el('button', 'chip' + (c === catSel ? ' on' : ''), `${CAT_EMO[c] || '🗂️'} ${c} (${c === 'Toutes' ? all.length : all.filter(([, m]) => catOf(m) === c).length})`);
    b.onclick = () => { catSel = c; renderFiches(); }; return b;
  }));
  const list = all.filter(([, m]) => (catSel === 'Toutes' || catOf(m) === catSel) && (!q || norm(m.matiere + ' ' + m.titre + ' ' + m.consigne).includes(q)));
  $('#f-empty').hidden = all.length > 0;
  let cur = '';
  $('#f-list').replaceChildren(...[...list].sort((a, b) => catOf(a[1]).localeCompare(catOf(b[1]))).flatMap(([id, m]) => {
    const c = catOf(m), out = [];
    if (c !== cur) { cur = c; out.push(el('li', 'dayhead', `${CAT_EMO[c]} ${c}`)); }
    const li = el('li', 'item fitem k-' + (m.type || ''));
    li.append(el('span', 'emoji', emojiOf(m)), el('h3', null, m.titre || m.matiere), el('p', 'small mut', `${m.matiere} · ${new Date(m.date + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`));
    li.onclick = () => openFiche(id, 'fiches');
    out.push(li); return out;
  }));
}
function showFiches() { show('fiches'); renderFiches(); }
$('#go-fiches').onclick = showFiches;
$('#f-search').oninput = renderFiches;
document.querySelectorAll('.to-home').forEach(b => b.onclick = home);

// Fiches des missions déjà préparées avant cette version.
for (const d of S.devoirs) if (S.packs[d.id] && !S.fiches[d.id]) {
  const p = S.packs[d.id];
  S.fiches[d.id] = { matiere: d.matiere, consigne: d.consigne, titre: p.titre, type: p.type, fiche: ficheOf(p), date: d.pour, at: p.at || Date.now() };
}

// Petite pluie de confettis (sans bibliothèque).
function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = $('#confetti'), x = c.getContext('2d'); c.width = innerWidth; c.height = innerHeight;
  const cols = ['#6d5dfc', '#ff6fa8', '#ffc23d', '#2fc79b', '#2f9be6'];
  const bits = Array.from({ length: 140 }, () => ({ x: Math.random() * c.width, y: -20 - Math.random() * c.height / 2,
    v: 2 + Math.random() * 4, r: Math.random() * 6.3, s: 6 + Math.random() * 6, c: cols[Math.random() * 5 | 0] }));
  let t = 0;
  (function f() {
    x.clearRect(0, 0, c.width, c.height);
    for (const b of bits) {
      b.y += b.v; b.x += Math.sin((t + b.r * 20) / 15); b.r += .1;
      x.save(); x.translate(b.x, b.y); x.rotate(b.r); x.fillStyle = b.c; x.fillRect(-b.s / 2, -b.s / 4, b.s, b.s / 2); x.restore();
    }
    if (++t < 200) requestAnimationFrame(f); else x.clearRect(0, 0, c.width, c.height);
  })();
}

// Explication des compteurs du haut.
$('#stars').parentElement.onclick = () => { home(); status('⭐ Tes étoiles : une étoile par bonne réponse du premier coup (meilleur score de chaque mission).'); };
$('#streak').parentElement.onclick = () => { home(); status('🔥 Ta série : le nombre de jours d\'affilée où tu t\'es entraînée. Entraîne-toi chaque jour pour la faire grandir ! Un jour sans entraînement et elle repart à zéro.'); };
$('#cloud').onclick = () => { home(); status('☁️ ' + $('#cloud').title); };

// Réglage : la commune de Céleste (cartes « mon lieu de vie » en géographie).
$('#commune').value = S.profil?.commune || '';
$('#commune').onchange = e => { S.profil = { ...S.profil, commune: e.target.value.trim(), at: Date.now() }; save(); status('📍 Commune enregistrée : les prochaines cartes en tiendront compte.'); };

// ---------- Mots à mémoriser : une liste par semaine, à savoir le lundi ----------
const lundiVise = () => { const d = new Date(today() + 'T12:00'); d.setDate(d.getDate() + (8 - d.getDay()) % 7); return d.toLocaleDateString('sv'); };
const enVacances = iso => VACANCES.some(([a, b]) => iso >= a && iso <= b);
function numeroListe(lundi) {   // n° de liste pour ce lundi (les lundis de vacances ne comptent pas)
  const ref = S.profil?.mots || MOTS_REF;
  let n = ref.n; const d = new Date(ref.lundi + 'T12:00'), sens = lundi >= ref.lundi ? 7 : -7;
  while (d.toLocaleDateString('sv') !== lundi && Math.abs(n) < 200) {
    d.setDate(d.getDate() + sens); const iso = d.toLocaleDateString('sv');
    if (!enVacances(iso)) n += Math.sign(sens);
  }
  return n;
}
function motsSemaine() {
  const lundi = lundiVise(), n = numeroListe(lundi), v = MOTS[n];
  $('#mots-n').textContent = enVacances(lundi) ? '🏖️ Vacances' : n >= 1 && n <= DERNIERE ? `Semaine ${n}` : '—';
  let x = null;
  if (v && !enVacances(lundi)) {
    const mots = motsDe(n), inv = mots.filter(m => m.inv).map(m => m.mot);
    const titre = Array.isArray(v) ? `Révision des listes ${v[0]} à ${v[1]}` : `Liste de la semaine ${n}`;
    x = { matiere: 'Orthographe – mots à mémoriser', pour: lundi, source: 'mots', liste: n,
      consigne: `${titre} : ${mots.map(m => m.mot).join(', ')}.` + (inv.length ? ` Mots invariables : ${inv.join(', ')}.` : '') };
    x.id = idOf(x) + '#' + (S.profil?.mots?.t || 0);   // nouvel id après chaque correction du n°
  }
  // une seule mission « mots » à venir : les autres (ex. avant correction du n°) sont retirées partout
  let change = false;
  for (const d of S.devoirs) if (d.source === 'mots' && d.pour >= today() && d.id !== x?.id) { S.deleted[d.id] = Date.now(); change = true; }
  S.devoirs = S.devoirs.filter(d => !S.deleted[d.id]);
  if (x && !S.deleted[x.id] && !S.devoirs.some(o => o.id === x.id)) { S.devoirs.push(x); S.devoirs.sort((a, b) => a.pour.localeCompare(b.pour)); change = true; }
  if (change) { save(); render(); }
}
function corrigeListe(k) {   // − / + dans les réglages : la liste du lundi visé devient n ± 1
  const lundi = lundiVise();
  S.profil = { ...S.profil, mots: { n: Math.min(DERNIERE, Math.max(1, numeroListe(lundi) + k)), lundi, t: Date.now() }, at: Date.now() };
  motsSemaine(); prepareAll();
}
$('#mots-moins').onclick = () => corrigeListe(-1);
$('#mots-plus').onclick = () => corrigeListe(1);

function home() { show('home'); $('#tip').textContent = TIPS[Math.random() * TIPS.length | 0]; render(); }
$('#back').onclick = home;
$('#f-pin').onsubmit = e => { e.preventDefault(); store.set('pin', $('#pin').value.trim()); start(); };

function start() {
  if (!store.get('pin', '')) return show('pin');
  home(); motsSemaine(); sync(); syncOne(); prepareAll();
}
start();

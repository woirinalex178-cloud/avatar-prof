import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { openAuth } from './auth.js';
import { recognize, loadRecog } from './recog.js';
import { startCam, fileToCard, toBlob, readCard, rank, thumb, frameDiff, isBlank, splitPage, freeCanvas } from './scan.js';
import * as Game from './game.js';
import { renderLegal } from './legal.js';
import { playIntro } from './intro.js';
import { initCritters, critterSVG, CRITTER_NAMES, HUES } from './critters.js';
import { renderGuide } from './guide.js';
import { aiRead, nkey, isExact, aiSort, aiSure } from './ai-pick.js';
import { initFx, refreshFx } from './fx.js';
playIntro();

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);
const S = { user: null, profile: null, sets: [], cards: {}, bySet: {}, set: null, lang: 'fr', coll: {}, fee: 0.0001, filter: 'all', pseudos: {}, prog: {}, wish: new Set() };
const LANGS = { fr: 'Français', en: 'Anglais (US/UK)', ja: 'Japonais', 'zh-tw': 'Chinois traditionnel', 'zh-cn': 'Chinois simplifié', ko: 'Coréen', de: 'Allemand', it: 'Italien', es: 'Espagnol', pt: 'Portugais' };
const LCODE = { ja: 'JP', 'zh-tw': 'TW', 'zh-cn': 'CN', ko: 'KR' };
const lcode = l => LCODE[l] || String(l || '').toUpperCase();
const flag = l => `<span class="lang">${lcode(l)}</span>`;
const COND = { NM: ['Near Mint', 'Comme neuve, aucun défaut visible', 1], EX: ['Excellent', 'Micro-défauts (léger blanchiment)', .85], GD: ['Bon', 'Usure visible, coins/bords marqués', .65], PL: ['Joué', 'Pliure, rayure ou usure forte', .4] };
const STEPS = ['Offre', 'Acceptée', 'Payée', 'Expédiée', 'Reçue', 'Terminée'];
// La cote publiée décrit une carte Near Mint : on en déduit une fourchette par état.
const condPrice = (p, k) => p == null ? null : Math.max(0.5, Math.round(p * COND[k][2] * 100) / 100);
// Avertissements affichés au bon endroit : le site héberge, il ne vend pas et n'expertise pas.
const DISC = {
  cote: "Cotes indicatives, issues de données publiques (Cardmarket / TCGplayer via TCGdex), relevées chaque nuit. Ce n'est ni une estimation officielle, ni un conseil d'achat ou d'investissement : Sharing Cards n'intervient pas dans la fixation des prix.",
  etat: "La fourchette par état est un simple ordre de grandeur calculé à partir de la cote Near Mint. L'état réel, l'édition et la demande du moment décident du prix final.",
  deal: "Sharing Cards héberge des annonces entre particuliers : le site n'est ni vendeur, ni acheteur, ni expert. L'état, l'authenticité et la conformité de la carte relèvent du membre qui la propose.",
  auth: "Le contrôle visuel compare tes photos à la carte officielle : c'est une aide indicative pour repérer une incohérence, pas une preuve d'authenticité. Une bonne contrefaçon peut le passer, une vraie carte mal photographiée peut l'échouer. Il ne remplace ni une expertise ni une gradation, et aucune carte n'est certifiée par le site.",
  ship: "Le transport est assuré par le transporteur choisi. En cas de perte ou de casse, la réclamation se fait auprès de lui : le site t'accompagne mais n'achemine rien.",
  ja: "Les cartes japonaises ont leur propre cote Cardmarket quand le marché en publie une ; elle est plus fragile (peu de ventes) et le visuel peut manquer. Les cartes coréennes et chinoises ne sont cotées nulle part : la cote affichée est alors celle d'une autre version, à titre indicatif."
};
const disc = (...ks) => `<p class="disc">⚠️ ${ks.map(k => esc(DISC[k])).join(' ')}</p>`;

// ---------- utilitaires ----------
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const eur = v => v == null ? '—' : Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: v < 10 ? 2 : 0 });
const view = $('#view'), dlg = $('#dlg'), dbody = $('#dbody');
function toast(m, bad) { const t = $('#toast'); t.textContent = m; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => t.hidden = true, 3200); }
function modal(html) { dbody.innerHTML = html; if (!dlg.open) { dlg.showModal(); dlgPush(); } }
// Retour du téléphone : chaque fenêtre ouverte ajoute une étape à l'historique, le retour la referme.
function dlgPush() { if (!history.state?.dlg) history.pushState({ dlg: 1 }, ''); }
function dlgClosed() { if (S.popClose || document.querySelector('dialog[open]')) return; if (history.state?.dlg) history.back(); }
window.addEventListener('popstate', () => { const d = [...document.querySelectorAll('dialog[open]')].pop(); if (!d) return; S.popClose = true; d.close(); S.popClose = false; if (document.querySelector('dialog[open]')) dlgPush(); });
const close = () => dlg.open && dlg.close();
const errMsg = e => { const m = e?.message || String(e);
  if (/posts_body_check/.test(m)) return 'Ton message doit faire entre 2 et 2 000 caractères.';
  if (/posts_title/.test(m)) return 'Le titre est trop long (90 caractères maximum).';
  if (/duplicate key/.test(m)) return 'C\'est déjà enregistré.';
  return m.replace(/^.*?Interdit/, 'Interdit'); };
const artUrl = (c, big) => c?.image_url || (c?.image ? `${c.image}/${big ? 'high' : 'low'}.webp` : null);
const img = (c, big) => artUrl(c, big) ? `<img class="cimg" loading="lazy" src="${artUrl(c, big)}" alt="${esc(nm(c))}">` : `<div class="ph"><span>${esc(c?.name || '?')}</span></div>`;
// une version (reverse, 1re édition) porte son étiquette dans le nom affiché
const VLAB = { reverse: 'Reverse', ed1: '1re édition', holo: 'Holo' };
const nm = c => (c?.name_fr || c?.name || '?') + (c?.variant ? ` · ${VLAB[c.variant] || c.variant}` : '');
const jp = c => c?.name_fr ? `<small class="jp">${esc(c.name)}</small>` : '';
const setName = s => s ? (s.name_fr || s.name) : '';
const stars = p => p?.reviews_count ? `★ ${p.rating} (${p.reviews_count})` : 'nouveau';
const authBadge = l => l.auth_score != null ? `<span class="pill ${l.auth_score >= 75 ? 'p-NM' : l.auth_score >= 50 ? 'p-GD' : 'p-PL'}" title="Contrôle visuel indicatif (pas une garantie d'authenticité)">${l.auth_score >= 75 ? '👁 Cohérent' : l.auth_score >= 50 ? '👁 À vérifier' : '👁 Incohérences'}</span>` : '';
const photoUrl = p => sb.storage.from('photos').getPublicUrl(p).data.publicUrl;
const color = s => `hsl(${[...s].reduce((a, c) => a + c.charCodeAt(0), 0) * 37 % 360} 70% 70%)`;
const av = (p, pr) => pr?.avatar ? `<div class="av crit th-${pr.theme || 'felt'}">${critterSVG(+pr.avatar[0], +pr.avatar[2])}</div>` : `<div class="av" style="background:${color(p || '?')}">${esc((p || '?').slice(0, 2).toUpperCase())}</div>`;
const who = (id, p) => `<a class="who" href="#/membre/${id}">${esc(p?.pseudo || '?')}</a>`;
const needAccount = () => { if (S.profile) return false; toast('Crée ton compte (18+) pour faire ça'); location.hash = '#/compte'; return true; };

// Filtre anti-coordonnées (retour immédiat ; la base de données bloque aussi)
function contactViolation(t) {
  if (!t) return null;
  const s = t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (/[a-z0-9._%+-]+\s*(@|\(at\)|\[at\]|\s+at\s+|arobase)\s*[a-z0-9-]+\s*(\.|\s+point\s+|\s+dot\s+)\s*[a-z]{2,}/.test(s)) return 'adresse e-mail';
  if (/(https?:\/\/|www\.|\.(com|fr|net|org|io|me|be|ch|gg|ly)\b)/.test(s)) return 'lien externe';
  if (/(\d[\s.\-/]*){9,}/.test(s) || /(\+|00)\s*3[23]/.test(s) || /\bzero\s+(six|sept)\b/.test(s)) return 'numéro de téléphone';
  if (/\b(whats\s*app|wa\.me|snap\s*chat|snap|insta|instagram|telegram|discord|messenger|facebook|fb|signal|tiktok|twitter|leboncoin|vinted|ebay|paypal|lydia|wero|paylib|iban|rib|virement|western\s*union|gmail|hotmail|outlook|yahoo|icloud|numero|mon\s+num|tel|telephone|appelle|sms|mp\s+moi|en\s+direct|hors\s+(appli|app|site|plateforme)|en\s+dehors|main\s+propre|cash|especes|liquide)\b/.test(s)) return 'coordonnées ou transaction hors appli';
  if (/(^|\s)@[a-z0-9_.]{3,}/.test(s)) return 'pseudo de réseau social';
  return null;
}
function guardInput(el, out) {
  const v = contactViolation(el.value);
  out.textContent = v ? `Interdit : ${v}. Tout se passe dans l'appli, c'est ce qui te protège.` : '';
  return !v;
}

// ---------- données ----------
async function loadCatalog() {
  const page = n => sb.from('sets').select('id,lang,code,name,name_fr,serie_id,serie_name,total,card_count,released').gt('card_count', 0).order('released', { ascending: false, nullsFirst: false }).order('id').range(n * 1000, n * 1000 + 999);
  const [a, b, c, { data: st }] = await Promise.all([page(0), page(1), page(2), sb.from('settings').select('*').single()]);
  S.sets = [...(a.data || []), ...(b.data || []), ...(c.data || [])]; S.fee = st?.fee_rate ?? S.fee; S.st = st || {};
  try { S.enCat = sessionStorage.getItem('en_cat') === '1'; S.enType = sessionStorage.getItem('en_type') || 'fire'; } catch { }
  try { S.lang = localStorage.getItem('tdd_lang') || S.lang; S.set = localStorage.getItem('tdd_set') || S.set; } catch { }
  pickDefaultSet();
}
function pickDefaultSet() { if (!S.sets.some(s => s.id === S.set && s.lang === S.lang)) S.set = S.sets.find(s => s.lang === S.lang)?.id || null; }
function remember(list) { for (const c of list || []) S.cards[c.id] = c; }
async function loadSet(id) {
  if (!id || S.bySet[id]) return;
  const { data } = await sb.from('cards').select('*').eq('set_id', id).order('num', { nullsFirst: false }).order('local_id').order('id').limit(3000);
  S.bySet[id] = data || []; remember(data);
}
async function loadProgress() {
  if (!S.profile) return;
  const { data } = await sb.rpc('my_progress');
  S.prog = Object.fromEntries((data || []).map(r => [r.set_id, r.owned]));
}
const GUEST = 'tdd_guest';
const guestColl = () => { try { return JSON.parse(localStorage.getItem(GUEST)) || {}; } catch { return {}; } };
async function loadCollection() {
  if (!S.profile) { S.coll = guestColl(); S.since = {}; return; }
  const { data } = await sb.from('collection').select('card_id,qty,since');
  S.coll = Object.fromEntries((data || []).map(r => [r.card_id, r.qty]));
  S.since = Object.fromEntries((data || []).map(r => [r.card_id, r.since]));
  await loadProgress();
}
async function setQty(id, q) {
  q = Math.max(0, Math.min(99, q)); S.coll[id] = q;
  if (!S.profile) { try { localStorage.setItem(GUEST, JSON.stringify(S.coll)); } catch { } return; }
  const r = q ? await sb.from('collection').upsert({ user_id: S.user.id, card_id: id, qty: q }) : await sb.from('collection').delete().eq('card_id', id).eq('user_id', S.user.id);
  if (r.error) toast(r.error.message, true);
}
async function pseudos(ids) {
  const miss = [...new Set(ids)].filter(i => i && !S.pseudos[i]);
  if (miss.length) { const { data } = await sb.from('public_profiles').select('*').in('id', miss); for (const p of data || []) S.pseudos[p.id] = p; }
}
try { const r = new URLSearchParams(location.search).get('ref'); if (r) localStorage.setItem('sc_ref', r.toUpperCase()); } catch {}
async function loadSession() {
  const { data: { session } } = await sb.auth.getSession();
  S.user = session?.user || null; S.profile = null;
  if (S.user) {
    let { data: p } = await sb.from('profiles').select('*').eq('id', S.user.id).maybeSingle();
    const md = S.user.user_metadata || {};
    if (!p && md.pseudo && md.birthdate) {
      const r = await sb.from('profiles').insert({ id: S.user.id, pseudo: md.pseudo, birthdate: md.birthdate, region: md.region || null }).select().single();
      if (r.error) toast(r.error.message, true); else p = r.data;
    }
    if (p && !p.referred_by) { let r = null; try { r = localStorage.getItem('sc_ref'); } catch {}
      if (r && r !== p.ref_code) { const { error } = await sb.rpc('apply_referral', { code: r }); try { localStorage.removeItem('sc_ref'); } catch {}
        if (!error) { p.referred_by = true; p.free_trades++; toast('🎁 Parrainage validé : 1 échange offert en plus !'); } } }
    if (p) { const { data: pp } = await sb.from('public_profiles').select('filleuls').eq('id', p.id).maybeSingle(); p.filleuls = pp?.filleuls || 0; }
    S.profile = p;
    if (p) { // importe le classeur invité
      const g = guestColl(), rows = Object.entries(g).filter(([, q]) => q > 0).map(([card_id, qty]) => ({ user_id: S.user.id, card_id, qty }));
      if (rows.length) { const r = await sb.from('collection').upsert(rows); if (!r.error) { localStorage.removeItem(GUEST); toast(`${rows.length} cartes importées dans ton classeur`); } }
    }
  }
  $('#navme').textContent = S.profile ? S.profile.pseudo : 'Compte';
  await Promise.all([loadCollection(), loadWish()]);
  if (S.profile) {
    const [{ data: v }, { data: st }] = await Promise.all([sb.rpc('my_visit'), sb.rpc('my_stats')]);
    if (v) { S.profile.streak = v.streak; S.profile.streak_best = v.best; }
    Game.setStats(st || {});
  } else Game.setStats(null);
}
// compte suspendu par la modération : 'infinity' = définitif
const suspended = () => { const u = S.profile?.suspended_until; if (!u) return null;
  if (String(u).startsWith('infinity')) return 'définitivement';
  const d = new Date(u); return d > new Date() ? 'jusqu\'au ' + d.toLocaleDateString('fr-FR') : null; };
const suspBanner = () => { const w = suspended(); return w ? `<div class="banner bad">🚫 Ton compte est suspendu ${w} : tu ne peux plus publier d'annonce, de message ni d'offre.${S.profile.suspend_reason ? ' Motif : ' + esc(S.profile.suspend_reason) : ''} <a href="#/regles">Charte & sécurité</a></div>` : ''; };

// ---------- gamification ----------
function progress(setId) {
  const set = S.sets.find(s => s.id === setId), cs = S.bySet[setId] || [];
  let owned = 0, main = 0, value = 0, doubles = 0;
  for (const c of cs) { const q = S.coll[c.id] || 0; if (q) { owned++; if (!c.variant && c.num && c.num <= set.total) main++; } value += q * (c.price_eur || 0); doubles += Math.max(0, q - 1); }
  return { set, cs, owned, main, value, doubles, pct: set?.total ? Math.min(100, Math.round(main / set.total * 100)) : 0 };
}
const setPct = s => s.total ? Math.min(100, Math.round((S.prog[s.id] || 0) / s.total * 100)) : 0;
// trophées : infos des cartes du classeur (mises en cache) -> statistiques -> badges
S.info = {};
async function gameState() {
  const ids = Object.keys(S.coll).filter(k => S.coll[k] > 0), miss = ids.filter(k => !S.info[k]);
  for (let i = 0; i < miss.length; i += 1000) { const { data } = await sb.rpc('coll_info', { p_ids: miss.slice(i, i + 1000) }); for (const r of data || []) S.info[r.id] = r; }
  const st = Game.stats(ids.map(k => S.info[k]).filter(Boolean), S.coll, S.profile, S.since);
  S.ev = Game.evaluate(st); return { st, ev: S.ev };
}
async function checkUnlock() {
  const { ev } = await gameState();
  if (S.profile) { const ids = [...ev.ids].sort(), cur = [...(S.profile.badges || [])].sort(); if (ids.join() !== cur.join()) { S.profile.badges = ids; sb.rpc('set_badges', { ids }); } }
  if (!Game.G.flags.seeded) { Game.newlyUnlocked(ev); Game.flag('seeded'); return; }
  Game.celebrate(Game.newlyUnlocked(ev), esc);
}
async function trophees() {
  const { st, ev } = await gameState(), dl = Game.daily();
  view.innerHTML = `<div class="felt"><div class="dash"><div class="ring" style="--p:${Math.round(ev.got.length / ev.total * 100)}"><span>${ev.got.length}<small>/ ${ev.total}</small></span></div>
    <div><h1 style="font-size:24px">${esc(ev.title)}</h1><p class="mut" style="margin:4px 0">Niveau ${ev.lvl} · ${ev.xp} XP · 🔥 ${st.streak} jour(s) de suite</p><div class="xp"><i style="width:${ev.pct}%"></i></div>
    <p class="small" style="margin:10px 0 0">🎯 Défi du jour : ajoute ${dl.n} cartes à ton classeur — ${dl.done ? '<b class="dn">réussi ✔</b>' : `${dl.cur}/${dl.n}`}</p>
    <p class="small" style="margin:4px 0 0">${Game.weeklyLine(esc)}</p>
    ${st.pending ? `<p class="small mut" style="margin:4px 0 0">⏳ ${st.pending} carte(s) ajoutée(s) récemment : elles compteront après ${Game.STABLE_DAYS} jours dans ton classeur.</p>` : ''}</div></div></div>
  ${Game.renderTrophies(ev, st, esc)}`;
}

// ---------- vues ----------
function legal() {
  const sub = location.hash.split('/')[2];
  view.innerHTML = renderLegal(esc, sub);
  if (sub) document.getElementById('lg-' + sub)?.scrollIntoView();
}
const routes = { '': home, trophees, legal, classeur, table, offres, forum, blog, journal: blog, compte, regles, guide, membre, souhaits, boutiques, moderation }; // #/journal : liens de la Gazette (Facebook)
function guide() {
  const k = location.hash.split('/')[2]; view.innerHTML = renderGuide();
  const el = k && document.getElementById('g-' + k); if (!el) return;
  if (el.tagName === 'DETAILS') el.open = true; el.classList.add('flash'); setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
}
// lien vers une étape du guide, affiché au bon moment des transactions
const gtip = (k, t) => `<a class="gtip" href="#/guide/${k}">📖 ${t}</a>`;
async function route() {
  const r = location.hash.replace(/^#\/?/, '').split('/')[0];
  if (r !== 'classeur' && typeof binder !== 'undefined') binder.opened = false;
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.dataset.r === r));
  S.popClose = true; close(); document.querySelector('#dlg2[open]')?.close(); S.popClose = false;
  // on retient où on en était dans chaque page : on y retourne une fois la page dessinée
  // (avant, la page vide du chargement remettait le compteur à zéro)
  const back = S.scroll?.[r]; S.restoring = true;
  try { await (routes[r] || home)(); } catch (e) { console.error(e); view.innerHTML = `<div class="empty">Erreur de chargement. ${esc(e.message)}</div>`; }
  refreshFx(view);
  requestAnimationFrame(() => { window.scrollTo(0, back || 0); setTimeout(() => { if (back && Math.abs(scrollY - back) > 40) window.scrollTo(0, back); S.restoring = false; }, 350); });
}

async function home() {
  const [{ data: top0 }, { count }] = await Promise.all([
    sb.from('cards').select('*').eq('lang', S.lang === 'ja' ? 'en' : S.lang).not('image', 'is', null).not('price_eur', 'is', null).is('variant', null).order('price_eur', { ascending: false }).limit(5),
    sb.from('listings').select('id', { count: 'exact', head: true }).eq('status', 'active')
  ]);
  const top = top0 || []; remember(top);
  const nbCards = S.sets.reduce((a, s) => a + s.card_count, 0).toLocaleString('fr-FR');
  view.innerHTML = `<div class="banner hero-ban"><img src="img/banner.webp" alt="Sharing Cards — Collectionnez. Échangez. Partagez." width="2000" height="745"><i class="glints"></i></div>
  <section class="hero">
    <div><h1>Par des collectionneurs,<br>pour des <span style="color:var(--gold)">collectionneurs</span>.</h1>
    <p class="lead">Coche les cartes que tu possèdes, suis la cote de ta collection, puis pose tes doubles sur la table pour les échanger ou les vendre en toute sécurité.</p>
    <button class="searchbar" data-names>🔎 <span>Chercher une carte : nom, numéro (ex. pikachu 025)…</span></button>
    <div class="seg"><a class="btn" href="#/classeur">Remplir mon classeur</a><a class="btn ghost" href="#/table">Voir la table</a><a class="btn ghost" href="#/guide">📖 Guide des échanges</a><button class="btn ghost" data-scan>📷 Scanner une carte</button><button class="btn ghost" data-scan="auth">🔍 Authentifier</button></div>
    <div class="stats"><div><b>${nbCards}</b><span class="mut small">cartes · ${S.sets.length} sets · ${Object.keys(LANGS).length} langues</span></div><div><b>${count ?? 0}</b><span class="mut small">doubles sur la table</span></div><div><b>0 %</b><span class="mut small">de frais vendeur</span></div></div></div>
    <div class="fan">${top.map((c, i) => `<img src="${artUrl(c)}" alt="${esc(nm(c))}" style="--r:${(i - 2) * 11}deg">`).join('')}</div>
  </section>
  <section class="panel manifeste"><h2>Un espace réservé aux passionnés</h2><ul>
    <li><b>🃏 Pas de revendeurs pros ni de spéculateurs.</b> Ici, des passionnés qui complètent leurs classeurs : on ne pose que ses doubles (30 annonces max).</li>
    <li><b>⇄ L'échange d'abord.</b> Carte contre carte : 0,99 € par membre. 3 échanges offerts à l'inscription, +1 par ami parrainé.</li>
    <li><b>0 % vendeur, zéro pub.</b> Tes données ne sont jamais vendues.</li>
    <li><b>▦ Chaque membre a un classeur.</b> On voit qui collectionne vraiment.</li>
  </ul></section>
  <div class="steps">
    <div class="panel step"><b>1 · Collectionne</b>Coche tes cartes. Sans compte, ton classeur reste sur ton téléphone. Suis ta progression et la valeur de ta collection.</div>
    <div class="panel step"><b>2 · Pose tes doubles</b>Chaque double devient une annonce en un clic : état, photo, prix conseillé d'après la cote.</div>
    <div class="panel step"><b>3 · Échange en sécurité</b>Offres, messagerie et paiement dans l'appli. L'argent est bloqué jusqu'à la réception de la carte.</div>
  </div>
  <section id="homeforum"></section>
  <h2>Les plus grosses cotes</h2>
  <div class="grid">${top.map(c => `<a class="tile" href="#/table" data-card="${c.id}">${img(c)}<div class="meta"><span class="nm">${esc(nm(c))}</span><span class="v">${eur(c.price_eur)}${trend(c)}</span></div></a>`).join('') || '<p class="mut">Catalogue en cours de chargement…</p>'}</div>`;
  // les derniers sujets du forum, chargés après la page (elle s'affiche sans attendre)
  sb.from('posts').select('id,title,body,section,user_id,last_user,last_at,created_at,replies,votes,pinned').is('parent_id', null).order('last_at', { ascending: false }).limit(5)
    .then(async ({ data }) => { const box = $('#homeforum'); if (!box || !box.isConnected) return;
      await pseudos((data || []).flatMap(t => [t.user_id, t.last_user]).filter(Boolean));
      box.innerHTML = `<div class="fhead"><h2 style="margin:0">💬 Ça discute au forum</h2><a class="btn ghost sm" href="#/forum">Tout le forum →</a></div>
      ${(data || []).length ? `<div class="ftopics">${data.map(t => topicRow(t, true)).join('')}</div>` : ''}
      <div class="fcta">${[['presentation', '👋 Présente-toi'], ['vitrine', '🖼️ Montre ta plus belle carte'], ['recherche', '🔎 Dis ce que tu cherches']].map(([k, t]) => `<a class="btn ghost sm" href="#/forum/${k}">${t}</a>`).join('')}</div>`; })
    .catch(() => { });
}

function setPicker() {
  const sets = S.sets.filter(s => s.lang === S.lang), groups = {};
  for (const s of sets) (groups[s.serie_name || 'Autres'] ||= []).push(s);
  return `<div class="pickers">
    <label class="f">Langue<select id="plang">${Object.entries(LANGS).map(([k, n]) => `<option value="${k}" ${k === S.lang ? 'selected' : ''}>${n} (${S.sets.filter(s => s.lang === k).length} sets)</option>`).join('')}</select></label>
    <label class="f">Extension<select id="pset"><optgroup label="Cartes spéciales"><option value="__energy" ${S.enCat ? 'selected' : ''}>⚡ Cartes Énergie : tous les designs</option></optgroup>${Object.entries(groups).map(([g, ss]) => `<optgroup label="${esc(g)}">${ss.map(s => `<option value="${s.id}" ${s.id === S.set && !S.enCat ? 'selected' : ''}>${s.lang === 'ja' ? s.code + ' · ' : ''}${esc(setName(s))}${s.released ? ' · ' + s.released.slice(0, 4) : ''}${S.prog[s.id] ? ` · ${setPct(s)}%` : ''}</option>`).join('')}</optgroup>`).join('')}</select></label>
  </div>`;
}
const binder = { mode: (() => { try { return sessionStorage.getItem('b_mode') || 'owned'; } catch { return 'owned'; } })(), size: 9, cinema: false, playing: false, current: 0, opened: false };
let binderTimer;
// Le classeur s'ouvre comme un vrai classeur : couverture au logo, puis les pages.
// Posée sur <body>, l'animation survit au rechargement du contenu et couvre le temps de chargement.
function playBinderOpening() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelector('.binder-opening')?.remove();
  const el = document.createElement('section');
  el.className = 'binder-opening'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `<div class="binder-cover"><span class="binder-cover-rings" aria-hidden="true"><i></i><i></i><i></i></span><img src="img/logo.webp" alt="" width="92" height="92"><span>Sharing Cards</span><b>Mon classeur</b></div>`;
  document.body.append(el);
  setTimeout(() => el.remove(), 1600);
}
async function classeur() {
  clearTimeout(binderTimer);
  try { if (S.set) localStorage.setItem('tdd_set', S.set); sessionStorage.setItem('b_mode', binder.mode); } catch { }
  if (binder.mode !== 'catalog' && !binder.cinema && !binder.opened) { playBinderOpening(); binder.opened = true; }
  if (binder.mode === 'catalog') {
    await catalogClasseur();
    view.insertAdjacentHTML('afterbegin', '<button class="btn ghost binder-back" id="binder-back">← Revenir à mes cartes</button>');
    $('#binder-back').onclick = () => { binder.mode = 'owned'; classeur(); };
    return;
  }
  view.innerHTML = '<div class="empty" role="status">Ouverture de ton classeur…</div>';
  const ids = Object.keys(S.coll).filter(id => S.coll[id] > 0);
  const missing = ids.filter(id => !S.cards[id]);
  try {
    for (let i = 0; i < missing.length; i += 100) {
      const { data, error } = await sb.from('cards').select('*').in('id', missing.slice(i, i + 100));
      if (error) throw error;
      remember(data);
    }
    if (ids.some(id => !S.cards[id])) throw new Error('Carte indisponible');
  } catch {
    view.innerHTML = '<div class="empty"><h2>Ton classeur est bien conservé</h2><p>Impossible de charger les cartes pour le moment. Vérifie ta connexion.</p><button class="btn" id="binder-retry">Réessayer</button></div>';
    $('#binder-retry').onclick = classeur; return;
  }
  if (!location.hash.startsWith('#/classeur')) return;
  const rows = ids.map(id => S.cards[id]).filter(Boolean);
  const setFor = c => S.sets.find(s => s.id === c.set_id);
  // Les identifiants TCGdex portent un préfixe de langue : fr:sv01, en:sv01…
  const groupKey = c => String(c.set_id || c.id.split(':')[1]?.replace(/-[^-]+$/, '') || '').replace(/^[a-z]{2}(?:-[a-z]{2})?:/, '');
  const groups = new Map();
  for (const c of rows) {
    const key = groupKey(c), set = setFor(c);
    if (!groups.has(key)) groups.set(key, { key, name: setName(set) || c.set_name || key, rows: [] });
    const g = groups.get(key); g.rows.push(c);
    if (c.lang === 'fr') g.name = setName(set) || c.set_name || g.name;
  }
  const collections = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const languages = Object.keys(LANGS);
  const cards = collections.flatMap(g => [...g.rows].sort((a,b) => String(a.local_id ?? a.num ?? '').localeCompare(String(b.local_id ?? b.num ?? ''), 'fr', { numeric: true }) || languages.indexOf(a.lang) - languages.indexOf(b.lang)));
  const qty = ids.reduce((n,id) => n + S.coll[id], 0), doubles = ids.reduce((n,id) => n + Math.max(0,S.coll[id]-1),0);
  const card = (c, n) => { const q = S.coll[c.id]; return `<article class="binder-pocket binder-reveal" style="--reveal:${Math.min(n * .045, 1.8)}s" data-id="${esc(c.id)}"><button class="binder-art" data-binder-card="${esc(c.id)}" aria-label="Agrandir ${esc(nm(c))}, ${LANGS[c.lang] || c.lang}">${img(c)}<span class="binder-count ${q > 1 ? 'is-double' : ''}">×${q}${q > 1 ? (q === 2 ? ' · Double' : q === 3 ? ' · Triple' : ' · Exemplaires') : ''}</span></button><div class="binder-card-info"><b>${esc(nm(c))}</b><span>${rarBadge(c)}N° ${esc(c.local_id ?? c.num)} · ${flag(c.lang)}</span><span class="binder-price">${eur(c.price_eur)}${q > 1 ? ` <small class="mut">× ${q} = ${eur((c.price_eur || 0) * q)}</small>` : ''}</span></div><div class="stepper"><button data-dq="${esc(c.id)}" aria-label="Retirer un exemplaire de ${esc(nm(c))}">−</button><span>${q} ex.</span><button data-iq="${esc(c.id)}" aria-label="Ajouter un exemplaire de ${esc(nm(c))}">+</button></div>${q > 1 ? `<button class="btn ghost sm binder-trade" data-put="${esc(c.id)}">⇄ Échanger mes doubles</button>` : ''}</article>`; };
  // classement choisi : par collection (défaut) ou toutes les cartes à la suite, triées
  const sb_ = S.sortB || 'set', price = c => c.price_eur ?? -1;
  const SORTS = { price: (a, b) => price(b) - price(a), cheap: (a, b) => (a.price_eur ?? 1e9) - (b.price_eur ?? 1e9),
    rare: (a, b) => rarTier(b.rarity) - rarTier(a.rarity) || price(b) - price(a), common: (a, b) => (rarTier(a.rarity) || 99) - (rarTier(b.rarity) || 99) || price(a) - price(b),
    name: (a, b) => nm(a).localeCompare(nm(b), 'fr'), qty: (a, b) => S.coll[b.id] - S.coll[a.id] || price(b) - price(a) };
  if (SORTS[sb_]) { const all = [...rows].sort(SORTS[sb_]); cards.length = 0; cards.push(...all);
    collections.splice(0, collections.length, { key: 'all', name: { price: 'De la plus chère à la moins chère', cheap: 'De la moins chère à la plus chère', rare: 'De la plus rare à la plus commune', common: 'De la plus commune à la plus rare', name: 'Par nom (A → Z)', qty: 'Les plus possédées d’abord' }[sb_], rows: all, sorted: true }); }
  const total = rows.reduce((t, c) => t + (c.price_eur || 0) * S.coll[c.id], 0);
  const sections = collections.map((g, gi) => { const ordered = g.sorted ? g.rows : g.rows.sort((a,b) => String(a.local_id ?? a.num ?? '').localeCompare(String(b.local_id ?? b.num ?? ''), 'fr', { numeric: true }) || languages.indexOf(a.lang) - languages.indexOf(b.lang)); return `<section class="binder-collection"><header><span class="binder-eyebrow">${g.sorted ? 'TOUTES MES CARTES' : 'COLLECTION ' + (gi + 1)}</span><h2>${esc(g.name)}</h2><span>${g.rows.length} carte${g.rows.length > 1 ? 's' : ''}</span></header><div class="binder-pockets" style="--binder-cols:${binder.size === 4 ? 2 : binder.size === 16 ? 4 : 3}">${ordered.map((c, i) => card(c, cards.indexOf(c))).join('')}</div></section>`; }).join('');
  const opening = '';
  view.innerHTML = `${opening}<section class="binder-intro"><div><span class="binder-eyebrow">TA COLLECTION PREND VIE</span><h1>Mon classeur</h1><p class="mut">Toutes tes cartes, collection après collection.</p></div><div class="binder-actions"><button class="btn" data-scan>＋ Scanner une carte</button><button class="btn ghost" id="binder-add">Ajouter depuis le catalogue</button></div></section>
    <div class="binder-stats"><span><b>${qty}</b> exemplaires</span><span><b>${ids.length}</b> cartes différentes</span><span><b>${collections.length}</b> collections</span><span><b>${doubles}</b> doubles à échanger</span><span><b>${eur(total)}</b> valeur estimée</span></div>
    ${S.profile ? '' : '<p class="small mut">Mode invité · enregistré sur cet appareil. <a href="#/compte">Créer un compte pour sauvegarder ma collection</a></p>'}
    ${ids.length ? `<div class="binder-toolbar"><label>Pochettes par page<select id="binder-size">${[[4,'2 × 2'],[9,'3 × 3'],[12,'3 × 4'],[16,'4 × 4']].map(([n,label]) => `<option value="${n}" ${binder.size === n ? 'selected' : ''}>${label}</option>`).join('')}</select></label><label>Classer<select id="binder-sort">${[['set', 'Par collection'], ['price', 'Valeur : la plus chère d’abord'], ['cheap', 'Valeur : la moins chère d’abord'], ['rare', 'Rareté : la plus rare d’abord'], ['common', 'Rareté : la plus commune d’abord'], ['name', 'Nom (A → Z)'], ['qty', 'Quantité possédée']].map(([k, l]) => `<option value="${k}" ${sb_ === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label><button class="btn ghost" id="binder-slide">▷ Lancer le diaporama</button></div>${sb_ === 'rare' || sb_ === 'common' ? `<p class="rarlegend small">${RAR.slice(1).map((r, i) => `<span><span class="rar r${i + 1}">${r[0]}</span> ${i + 1} · ${esc(r[1])}</span>`).join('')}</p>` : ''}<section class="binder-book" aria-label="Classeur ouvert"><div class="binder-spine" aria-hidden="true"><i></i><i></i><i></i></div><div class="binder-sheet">${sections}</div></section><p class="small mut binder-tip">Les cartes sont rangées par collection, numéro puis langue. Clique sur une carte pour l’admirer.</p>` : `<div class="binder-empty"><img src="img/logo.webp" alt="" width="84" height="84"><h2>La première page de ton aventure</h2><p>Ajoute tes premières cartes : elles apparaîtront ici, rangées par collection et par langue.</p><button class="btn" data-scan>📷 Scanner ma première carte</button><button class="btn ghost" id="binder-empty-add">Parcourir le catalogue</button></div>`}`;
  const catalogue = () => { binder.cinema = false; binder.mode = 'catalog'; classeur(); };
  $('#binder-add').onclick = catalogue;
  if (!ids.length) { $('#binder-empty-add').onclick = catalogue; return; }
  $('#binder-size').onchange = e => { binder.size = Number(e.target.value); classeur(); };
  $('#binder-sort').onchange = e => { S.sortB = e.target.value; try { localStorage.setItem('b_sort', S.sortB); } catch { } window.scrollTo(0, 0); classeur(); };
  // L'édition japonaise partage généralement l'illustration des autres langues.
  // Quand TCGdex ne fournit pas son fichier image, on montre cette illustration de référence.
  view.querySelectorAll('.binder-pocket[data-id]').forEach(el => {
    const c = S.cards[el.dataset.id]; if (!c || c.image) return;
    cardRef(c).then(ref => {
      if (!el.isConnected || !ref?.img?.image) return;
      const art = $('.binder-art', el);
      if (art) art.innerHTML = '<img class="cimg" loading="lazy" src="' + ref.img.image + '/low.webp" alt="' + esc(nm(c)) + '"><span class="binder-count ' + (S.coll[c.id] > 1 ? 'is-double' : '') + '">×' + S.coll[c.id] + '</span>';
    });
  });
  const cinema = () => { const c = cards[binder.current]; const g = collections.find(x => x.rows.includes(c)); return `<div class="binder-cinema" role="dialog" aria-modal="true" aria-label="Diaporama"><button class="binder-cinema-close" aria-label="Fermer">×</button><div class="binder-cinema-copy"><span>${esc(g?.name || '')}</span><h2>${esc(nm(c))}</h2><p>N° ${esc(c.local_id ?? c.num)} · ${flag(c.lang)} · ×${S.coll[c.id]}</p>
    <p class="cotebig" style="font-size:20px">${eur(c.price_eur)}${trend(c)}</p>
    <button type="button" class="btn ghost sm" data-binder-card="${esc(c.id)}">Fiche et cote détaillées</button></div><div class="binder-cinema-card">${img(c,true)}</div><div class="binder-cinema-controls"><button data-cinema="prev" aria-label="Carte précédente">←</button><button data-cinema="play" class="binder-cinema-play" aria-label="${binder.playing ? 'Mettre en pause' : 'Lire'}">${binder.playing ? 'Ⅱ' : '▶'}</button><button data-cinema="next" aria-label="Carte suivante">→</button></div><div class="binder-cinema-count">${binder.current + 1} / ${cards.length}</div></div>`; };
  const drawCinema = () => { clearTimeout(binderTimer); view.querySelector('.binder-cinema')?.remove(); view.insertAdjacentHTML('beforeend', cinema()); const el = $('.binder-cinema'); $('.binder-cinema-close', el).onclick = () => { binder.cinema = binder.playing = false; clearTimeout(binderTimer); el.remove(); }; el.querySelectorAll('[data-cinema]').forEach(b => b.onclick = () => { if (b.dataset.cinema === 'play') binder.playing = !binder.playing; else binder.current = (binder.current + (b.dataset.cinema === 'next' ? 1 : cards.length - 1)) % cards.length; drawCinema(); }); if (binder.playing) binderTimer = setTimeout(() => { binder.current = (binder.current + 1) % cards.length; drawCinema(); }, 3500); };
  $('#binder-slide').onclick = () => { binder.current = 0; binder.playing = true; drawCinema(); };
  view.querySelectorAll('[data-binder-card]').forEach(el => el.onclick = () => { binder.current = cards.findIndex(c => c.id === el.dataset.binderCard); binder.playing = false; drawCinema(); });
}

async function catalogClasseur() {
  if (S.enCat) return energyCatalog();
  if (!S.set) { view.innerHTML = '<div class="empty">Catalogue en cours d\'import, reviens dans quelques minutes.</div>'; return; }
  await loadSet(S.set);
  Game.visit();
  const p = progress(S.set), { st, ev: t } = await gameState(), dl = Game.daily();
  const list = p.cs.filter(c => { const q = S.coll[c.id] || 0; return S.filter === 'all' || (S.filter === 'own' && q) || (S.filter === 'miss' && !q) || (S.filter === 'dbl' && q > 1); });
  // classement : numéro (ordre de la série), cote, rareté, nom, quantité possédée
  const so = S.sortC || 'num';
  if (so === 'price') list.sort((a, b) => (b.price_eur ?? -1) - (a.price_eur ?? -1));
  else if (so === 'cheap') list.sort((a, b) => (a.price_eur ?? 1e9) - (b.price_eur ?? 1e9));
  else if (so === 'rare') list.sort((a, b) => rarTier(b.rarity) - rarTier(a.rarity) || (b.price_eur ?? -1) - (a.price_eur ?? -1));
  else if (so === 'common') list.sort((a, b) => (rarTier(a.rarity) || 99) - (rarTier(b.rarity) || 99) || (a.price_eur ?? 1e9) - (b.price_eur ?? 1e9));
  else if (so === 'name') list.sort((a, b) => nm(a).localeCompare(nm(b), 'fr'));
  else if (so === 'qty') list.sort((a, b) => (S.coll[b.id] || 0) - (S.coll[a.id] || 0));
  view.innerHTML = `
  ${suspBanner()}
  ${S.profile ? '' : `<div class="banner"><span>Mode invité : classeur gardé sur ce téléphone.</span><a class="btn sm" href="#/compte">Créer mon compte</a></div>`}
  <div class="felt dashc">
    ${setPicker()}
    <p class="sumline"><b class="mono">${p.pct}%</b> · ${p.main}/${p.set?.total ?? '?'} · <b>${eur(p.value)}</b> · ${p.doubles} double(s) · 🎯 ${dl.done ? 'défi ✔' : `défi ${dl.cur}/${dl.n}`}</p>
    <details class="more"${(() => { try { return localStorage.getItem('dash_open') === '1' ? ' open' : ''; } catch { return ''; } })()} ontoggle="try{localStorage.setItem('dash_open',this.open?'1':'0')}catch{}"><summary>Statistiques, défis et trophées</summary>
    <div class="dash">
      <div class="ring" style="--p:${p.pct}"><span>${p.pct}%<small>${p.main}/${p.set?.total ?? '?'}</small></span></div>
      <div>
        <p class="small mut" style="margin:6px 0 0">${flag(S.lang)} ${esc(p.set?.serie_name || '')} · ${esc(setName(p.set))} · ${p.set?.released ? new Date(p.set.released).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }) : ''}</p>
        <div class="kpis" style="margin-top:12px"><div><b>${eur(p.value)}</b><span>valeur de ce set</span></div><div><b>${p.owned}</b><span>cartes différentes</span></div><div><b>${p.doubles}</b><span>doubles</span></div><div><b>Niv. ${t.lvl}</b><span>${esc(t.title)} · ${t.xp} XP</span></div><div><b>🔥 ${st.streak}</b><span>jour(s) de suite</span></div></div>
        <div class="xp"><i style="width:${t.pct}%"></i></div>
        <p class="small" style="margin:8px 0 0">🎯 Défi du jour : ajoute ${dl.n} cartes — ${dl.done ? '<b class="dn">réussi ✔</b>' : `${dl.cur}/${dl.n}`}</p>
        <p class="small" style="margin:4px 0 0">${Game.weeklyLine(esc)}</p>
        ${st.pending ? `<p class="small mut" style="margin:4px 0 0">⏳ ${st.pending} carte(s) comptent pour les trophées dans moins de ${Game.STABLE_DAYS} jours (anti-aller-retour).</p>` : ''}
        <div class="badges">${t.got.slice(-5).reverse().map(b => `<span class="bdg on">${b.ic} ${esc(b.name)}</span>`).join('')}<a class="bdg" href="#/trophees">🏆 ${t.got.length}/${t.total} trophées →</a></div>
      </div>
    </div>
    </details>
  </div>
  <div class="bar" style="margin-top:18px"><div class="seg" id="flt">${[['all', 'Toutes'], ['own', 'Possédées'], ['miss', 'Manquantes'], ['dbl', 'Doubles']].map(([k, n]) => `<button data-f="${k}" aria-pressed="${S.filter === k}">${n}</button>`).join('')}</div>
  <button class="btn sm" data-scan>📷 Scanner</button><button class="btn sm" data-scan="burst">⚡ Rafale</button><button class="btn sm ghost" data-names>🔎 Chercher</button><button class="btn sm ghost" data-express>⌨️ Saisie express</button><button class="btn sm ghost" data-csv>⬆️ Importer / exporter</button><button class="btn sm ghost" id="encat">⚡ Énergies</button><a class="btn sm ghost" href="#/souhaits">⭐ Mes souhaits${S.wish.size ? ' (' + S.wish.size + ')' : ''}</a></div>
  <div class="sortbar"><label class="small mut" for="csort">Classer par</label><select id="csort" aria-label="Classement des cartes">${[['num', 'Numéro (ordre de la série)'], ['price', 'Cote : de la plus chère à la moins chère'], ['cheap', 'Cote : de la moins chère à la plus chère'], ['rare', 'Rareté : de la plus rare à la plus commune'], ['common', 'Rareté : de la plus commune à la plus rare'], ['name', 'Nom (A → Z)'], ['qty', 'Quantité possédée']].map(([k, n]) => `<option value="${k}" ${so === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
  ${so === 'rare' || so === 'common' ? `<p class="rarlegend small">${RAR.slice(1).map((r, i) => `<span><span class="rar r${i + 1}">${r[0]}</span> ${i + 1} · ${esc(r[1])}</span>`).join('')}</p>` : ''}
  <div class="grid">${list.map(tileHtml).join('') || '<div class="empty">Rien ici pour l\'instant.</div>'}</div>`;
  $('#encat').onclick = () => { S.enCat = true; try { sessionStorage.setItem('en_cat', '1'); } catch { } window.scrollTo(0, 0); classeur(); };
}
function tileHtml(c) { const q = S.coll[c.id] || 0; return `<div class="tile ${q ? '' : 'miss'}" data-id="${c.id}">
    <button class="tile" data-tog="${c.id}" aria-label="${esc(nm(c))} : ${q} exemplaire(s)" style="padding:0">${img(c)}</button>
    ${q ? `<span class="qty ${q > 1 ? 'dbl' : ''}">×${q}</span>` : ''}
    ${wishStar(c.id)}
    <div class="meta"><span class="nm">${rarBadge(c)}${c.local_id} · ${esc(nm(c))}</span><button type="button" class="v cote" data-cote="${c.id}" aria-label="Courbe de la cote">${eur(c.price_eur)}${trend(c)}</button></div>${jp(c)}
    <div class="stepper"><button data-dq="${c.id}" aria-label="Retirer un">−</button>${q > 1 ? `<button class="put" data-put="${c.id}">Poser</button>` : ''}<button data-iq="${c.id}" aria-label="Ajouter un">+</button></div>
  </div>`; }
// Catalogue « ⚡ Énergies » : toutes les énergies de base d'un type, tous les designs, de la plus récente à la plus ancienne
const enCache = new Map();
async function energyCatalog() {
  const t = S.enType || 'fire', key = t + ':' + S.lang;
  if (!enCache.has(key)) {
    let { data } = await sb.rpc('energy_versions', { p_type: t, p_lang: S.lang });
    data = (data || []).map(x => ({ ...x, set_name: x.set_name || '' }));
    const miss = data.filter(x => !artUrl(x));
    if (miss.length) { const { data: o } = await sb.from('cards').select('id,image,image_url').in('id', miss.slice(0, 150).flatMap(x => ['en', 'fr', 'de'].map(l => `${l}:${artKey(x.id)}`)));
      const look = new Map(); for (const y of o || []) if (artUrl(y) && !look.has(artKey(y.id))) look.set(artKey(y.id), y);
      for (const x of miss) { const y = look.get(artKey(x.id)); if (y) { x.image = y.image; x.image_url = y.image_url; } } }
    enCache.set(key, data);
  }
  const all = enCache.get(key); remember(all);
  const list = all.filter(c => { const q = S.coll[c.id] || 0; return S.filter === 'all' || (S.filter === 'own' && q) || (S.filter === 'miss' && !q) || (S.filter === 'dbl' && q > 1); });
  const groups = new Map(); for (const c of list) { const g = c.serie_name || (c.released ? String(c.released).slice(0, 4) : 'Autres'); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(c); }
  const own = all.filter(c => S.coll[c.id]).length;
  view.innerHTML = `${suspBanner()}
  <div class="felt dashc">${setPicker()}
    <p class="sumline">⚡ <b>Énergie ${EN_LBL[t]}</b> · ${own}/${all.length} designs possédés</p>
    <div class="seg entypes" id="entypes">${Object.keys(EN_LBL).map(k => `<button data-entype="${k}" aria-pressed="${k === t}">${EN_LBL[k]}</button>`).join('')}</div>
    <p class="small mut" style="margin:8px 0 0">Pour reconnaître la tienne : regarde le <b>petit symbole de série</b> et le <b>numéro</b> en bas de la carte.</p>
    <p class="small mut" style="margin:4px 0 0">ℹ️ Depuis Méga-Évolution (sept. 2025), les énergies de base ne sont plus imprimées dans chaque extension : toutes les extensions 2026 réutilisent la série <b>« Méga-Évolution Énergie »</b> (code <b>MEE</b> en bas à gauche).</p>
  </div>
  <div class="bar" style="margin-top:18px"><div class="seg" id="flt">${[['all', 'Toutes'], ['own', 'Possédées'], ['miss', 'Manquantes'], ['dbl', 'Doubles']].map(([k, n]) => `<button data-f="${k}" aria-pressed="${S.filter === k}">${n}</button>`).join('')}</div>
  <button class="btn sm" data-scan>📷 Scanner</button></div>
  ${[...groups].map(([g, cs]) => `<h3 class="ensec">${esc(g)} <small class="mut">${cs.length}</small></h3><div class="grid">${cs.map(c => tileHtml(c).replace('<div class="meta">', `<div class="meta"><span class="small mut ensub">${c.set_symbol ? `<img class="esym" src="${esc(c.set_symbol)}.webp" alt="" loading="lazy" onerror="this.remove()">` : ''}${esc(String(c.set_name).slice(0, 26))}${c.released ? ' · ' + String(c.released).slice(0, 4) : ''}</span>`)).join('')}</div>`).join('') || '<div class="empty">Aucune énergie de ce type dans cette langue pour l\'instant.</div>'}`;
  $('#entypes').onclick = e => { const b = e.target.closest('[data-entype]'); if (!b) return; S.enType = b.dataset.entype; try { sessionStorage.setItem('en_type', S.enType); } catch { } classeur(); };
}

async function fetchListings(filter = {}) {
  let q = sb.from('listings').select('*, card:cards(*, set:sets(name,name_fr,code,serie_name)), auction:auctions(*)').eq('status', 'active').order('created_at', { ascending: false }).limit(200);
  if (filter.card) q = q.eq('card_id', filter.card);
  const { data, error } = await q; if (error) throw error;
  await pseudos((data || []).map(l => l.user_id));
  for (const l of data || []) l.auc = [].concat(l.auction || [])[0] || null;
  return data || [];
}
async function table() {
  view.innerHTML = `<div class="felt"><div class="bar">
    <div class="seg" id="tset"><button data-ts="" aria-pressed="${!S.tset}">Toutes langues</button>${Object.keys(LANGS).map(k => `<button data-ts="${k}" aria-pressed="${S.tset === k}">${lcode(k)}</button>`).join('')}</div>
    <input class="grow" id="tq" placeholder="Chercher une carte…" aria-label="Chercher" value="${esc(S.tq || '')}">
    <select id="tsort" aria-label="Trier" style="width:auto"><option value="new">Plus récentes</option><option value="cheap">Prix ↑</option><option value="deal">Meilleure affaire</option><option value="miss">Il me manque</option><option value="auc">🔨 Enchères</option><option value="wish">⭐ Ma liste de souhaits</option></select>
  </div><div class="grid" id="lgrid">${'<div class="skel"></div>'.repeat(6)}</div></div>`;
  $('#tsort').value = S.tsort || 'new';
  S.listings = await fetchListings();
  drawListings();
}
function drawListings() {
  const q = (S.tq || '').toLowerCase(), so = S.tsort || 'new';
  let ls = S.listings.filter(l => (!S.tset || l.card.lang === S.tset) && `${l.card.name} ${l.card.name_fr || ''} ${l.card.set?.name} ${l.card.set?.name_fr || ''} ${l.card.set?.code || ''} ${l.card.set?.serie_name}`.toLowerCase().includes(q));
  if (so === 'cheap') ls.sort((a, b) => (a.price ?? 1e9) - (b.price ?? 1e9));
  if (so === 'deal') ls.sort((a, b) => ((a.price ?? 1e9) / (a.card.price_eur || 1e9)) - ((b.price ?? 1e9) / (b.card.price_eur || 1e9)));
  if (so === 'miss') ls = ls.filter(l => !S.coll[l.card_id]);
  if (so === 'auc') ls = ls.filter(l => l.auc).sort((a, b) => new Date(a.auc.ends_at) - new Date(b.auc.ends_at));
  if (so === 'wish') ls = ls.filter(l => S.wish.has(l.card_id));
  $('#lgrid').innerHTML = ls.map(l => {
    const d = !l.auc && l.price && l.card.price_eur ? l.price / l.card.price_eur - 1 : null, mine = l.user_id === S.user?.id;
    return `<button class="tile lcard" data-l="${l.id}">${l.photo_path ? `<img class="cimg" loading="lazy" src="${photoUrl(l.photo_path)}" alt="Photo vendeur ${esc(nm(l.card))}">` : img(l.card)}
    ${!S.coll[l.card_id] && !mine ? '<span class="pill p-miss badge-miss">Il te manque</span>' : ''}
    <div class="meta"><span class="nm">${esc(nm(l.card))}</span><span class="v">${l.auc ? `🔨 ${eur(l.auc.current_bid ?? l.auc.start_price)}` : l.price ? eur(l.price) : 'Échange'}</span></div>${l.auc ? `<div class="seller"><span class="pill p-auc">🔨 enchère · ${l.auc.bids_count} offre${l.auc.bids_count > 1 ? 's' : ''}</span><span class="small">⏱ ${left(l.auc.ends_at)}</span></div>` : ''}
    <div class="seller"><span>${flag(l.card.lang)} ${esc(setName(l.card.set))}</span></div>
    <div class="seller"><span><span class="pill p-${l.condition}">${l.condition}</span> ${l.trade_ok ? '<span class="pill p-tr">échange</span>' : ''} ${authBadge(l)}</span>${d != null ? `<span class="delta ${d > 0 ? 'up' : 'dn'}">${d > 0 ? '+' : ''}${Math.round(d * 100)}% cote</span>` : ''}</div>
    <div class="seller"><span>${mine ? 'Ton annonce' : esc(S.pseudos[l.user_id]?.pseudo || '')}</span><span>${stars(S.pseudos[l.user_id])}${S.pseudos[l.user_id]?.verified ? ' ✔' : ''}${S.pseudos[l.user_id]?.passionne ? ' 🏅' : ''}</span></div></button>`;
  }).join('') || `<div class="empty" style="grid-column:1/-1">Aucun double sur la table pour l'instant. <a href="#/classeur">Pose les tiens depuis ton classeur.</a></div>`;
}

function listingModal(l) {
  setTimeout(sparks, 0); remember([l.card]);
  const c = l.card, s = S.pseudos[l.user_id] || {}, mine = l.user_id === S.user?.id;
  const ph = (l.photos || []).filter(Boolean);
  modal(`<div class="split"><div>${ph.length ? `<img class="cimg" id="galmain" src="${photoUrl(ph[0])}" alt="Photo du vendeur">
    ${ph.length > 1 ? `<div class="galstrip">${ph.map((x, i) => `<button type="button" data-gal="${esc(photoUrl(x))}" aria-label="Photo ${i + 1}"><img src="${photoUrl(x)}" alt=""></button>`).join('')}</div>` : ''}
    <p class="small mut">${ph.length} photo(s) du vendeur · <a href="${artUrl(c, true)}" target="_blank" rel="noopener">voir la carte officielle</a></p>` : img(c, true)}</div>
  <div><p class="mut small">${flag(c.lang)} ${LANGS[c.lang]} · ${esc(setName(S.sets.find(x => x.id === c.set_id)))} · ${c.local_id}${c.rarity && c.rarity !== 'None' ? ' · ' + esc(c.rarity) : ''}</p><h2 style="margin:4px 0 12px">${esc(nm(c))}</h2>${jp(c)}
  <dl class="kv">${l.auc ? '' : `<dt>Prix</dt><dd>${l.price ? eur(l.price) : 'Échange uniquement'}</dd>`}<dt>Cote Cardmarket</dt><dd><button type="button" class="cote" data-cote="${c.id}">${eur(c.price_eur)}${trend(c)} 📈</button>${c.price_updated ? ` <span class="small mut">du ${new Date(c.price_updated).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })}</span>` : ''}<div class="spark" data-spark="${esc(c.tcg_id || '')}"></div></dd><dt>État</dt><dd><span class="pill p-${l.condition}">${l.condition}</span> ${COND[l.condition][0]}</dd><dt>Échange</dt><dd>${l.trade_ok ? 'accepté' : 'non'}</dd><dt>Vendeur</dt><dd>${who(l.user_id, s)} · ${stars(s)} · ${s.trades_done || 0} transaction(s)${s.verified ? ' · ✔ identité vérifiée' : ''}${s.passionne ? '<span class="badge-coll">🏅 Collectionneur passionné</span>' : ''} · ${esc(s.region || '')}</dd></dl>
  ${l.note ? `<p class="panel small" style="margin-top:12px">${esc(l.note)}</p>` : ''}
  ${l.auth_score != null ? `<div class="panel small" style="margin-top:10px">${authBadge(l)} <b>Contrôle visuel indicatif : ${l.auth_score >= 75 ? 'photos cohérentes avec la carte officielle' : l.auth_score >= 50 ? 'cohérence à vérifier' : 'incohérences relevées'}</b> — ${esc(l.auth_report?.meta?.verdict || '')} (fiabilité ${esc(l.auth_report?.meta?.confidence || '?')}). <span class="mut">Ce n'est pas une garantie d'authenticité ; tu pourras refaire le contrôle à la réception.</span></div>` : ''}
  ${c.price_eur != null ? `<details class="small" style="margin-top:10px"><summary>Que vaut cette carte selon son état ?</summary>${condTable(c.price_eur, l.condition)}${disc('etat')}</details>` : ''}
  ${l.photo_path && l.verify_code ? `<p class="small mut">Code de vérification attendu sur la photo : <b class="mono">${esc(l.verify_code)}</b>. S'il n'y est pas, signale l'annonce.</p>` : ''}
  ${disc('deal', ...(l.auth_score != null ? ['auth'] : []))}
  ${l.auc ? `<div id="auc" class="panel auc" style="margin-top:12px"></div>` : ''}
  ${mine ? '' : `<p class="small" style="margin-top:10px">${wishStar(c.id)} ${S.wish.has(c.id) ? 'Dans ta liste de souhaits' : 'Ajouter cette carte à ma liste de souhaits'}</p>`}
  <div id="ofr" style="margin-top:16px">${l.auc ? (mine ? '' : `<button class="btn ghost sm" data-report="listing:${l.id}">Signaler</button>`) : mine ? `<button class="btn ghost" data-rmlist="${l.id}">Retirer de la table</button>` : `<div class="acts">${l.price ? `<button class="btn" data-buy="${l.id}">Acheter ${eur(l.price)}</button>` : ''}${l.trade_ok ? `<button class="btn ghost" data-trade="${l.id}">Proposer un échange</button>` : ''}<button class="btn ghost sm" data-report="listing:${l.id}">Signaler</button></div>`}</div>
  <p class="small mut" style="margin-top:14px">🔒 Paiement et échange uniquement dans l'appli. Ne partage jamais tes coordonnées : sans transaction dans l'appli, pas de protection.</p></div></div>`);
  if (l.auc) auctionBox(l, mine);
}

// ---------- enchères : +5 % minimum, 2 min de plus si on enchérit à la dernière minute ----------
const left = t => { const s = (new Date(t) - Date.now()) / 1000; if (s <= 0) return 'terminée';
  const d = s / 86400 | 0, h = s / 3600 % 24 | 0, m = s / 60 % 60 | 0; return d ? `${d} j ${h} h` : h ? `${h} h ${m} min` : `${m} min ${Math.floor(s % 60)} s`; };
const eur2 = v => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const bidMin = a => a.bids_count ? Math.ceil(a.current_bid * 1.05 * 2) / 2 : +a.start_price;
let leads = new Set(); try { leads = new Set(JSON.parse(localStorage.getItem('sc_lead')) || []); } catch { }
const saveLeads = () => { try { localStorage.setItem('sc_lead', JSON.stringify([...leads])); } catch { } };
function auctionBox(l, mine) {
  const a = l.auc, box = $('#auc'), rec = (a.current_bid || a.start_price) >= 50 ? 'home' : 'relay';
  const draw = () => { if (!box.isConnected) return;
    const lead = S.user && a.top_bidder === S.user.id, over = new Date(a.ends_at) <= Date.now();
    box.innerHTML = `<div class="aucnow"><span class="small mut">${a.bids_count ? 'Enchère actuelle' : 'Prix de départ'}</span><b>${eur2(a.current_bid ?? a.start_price)}</b>
      <span class="small">${a.bids_count} enchère${a.bids_count > 1 ? 's' : ''}${lead ? ' · <b class="dn">tu mènes !</b>' : ''}</span></div>
      <p class="small" style="margin:6px 0">⏱ ${over ? 'Enchère terminée' : `Fin dans <b id="aucleft">${left(a.ends_at)}</b>`} <span class="mut">· le ${new Date(a.ends_at).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></p>
      ${mine || over ? (mine ? `<p class="small mut">Ta carte est aux enchères. ${a.bids_count ? 'Elle ne peut plus être retirée.' : `<button class="btn ghost sm" data-rmlist="${l.id}">Retirer</button>`}</p>` : '') : `
      <div class="row2"><label class="f">Ton enchère (min. ${eur2(bidMin(a))})<input type="number" id="bidv" min="${bidMin(a)}" step="0.5" inputmode="decimal" value="${bidMin(a)}"></label>
      <label class="f">Livraison si tu gagnes<select id="bidship">${SHIP().map(([k, i, n, p]) => `<option value="${k}" ${k === rec ? 'selected' : ''}>${i} ${n}${p ? ' · ' + eur(p) : ''}</option>`).join('')}</select></label></div>
      <button class="btn" id="bidgo" type="button">🔨 Enchérir</button><p class="err" id="biderr"></p>
      <p class="small mut" style="margin:0">Ton enchère t'engage : si tu gagnes, tu paies la carte + protection acheteur (${eur(S.st.buyer_fixed ?? .5)} + ${Math.round((S.st.buyer_rate ?? .03) * 100)} %, minimum ${eur(S.st.buyer_min ?? .99)}) + livraison, par le paiement sécurisé. Une enchère dans les 2 dernières minutes prolonge de 2 min.</p>`}
      <details style="margin-top:8px"><summary class="small">Historique des enchères</summary><ol class="bidh small" id="bidh"><li class="mut">…</li></ol></details>`;
    const go = $('#bidgo'); if (go) go.onclick = bid;
    box.querySelector('details').ontoggle = e => { if (e.target.open) history(); };
  };
  const history = async () => { const { data } = await sb.from('bids').select('amount,created_at,bidder_id').eq('listing_id', l.id).order('amount', { ascending: false }).limit(30);
    await pseudos((data || []).map(b => b.bidder_id)); if (!$('#bidh')) return;
    $('#bidh').innerHTML = (data || []).map(b => `<li><b>${eur2(b.amount)}</b> · ${b.bidder_id === S.user?.id ? 'toi' : esc((S.pseudos[b.bidder_id]?.pseudo || '??').slice(0, 2)) + '***'} · <span class="mut">${new Date(b.created_at).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></li>`).join('') || '<li class="mut">Aucune enchère pour l\'instant. Sois le premier !</li>'; };
  async function bid() {
    if (needAccount()) return; const v = +$('#bidv').value, btn = $('#bidgo');
    if (!(v >= bidMin(a))) return $('#biderr').textContent = `Minimum ${eur2(bidMin(a))}.`;
    btn.disabled = true; btn.textContent = 'Envoi…';
    const { data, error } = await sb.rpc('place_bid', { p_listing: l.id, p_amount: v, p_ship: $('#bidship').value });
    if (error) { $('#biderr').textContent = errMsg(error); btn.disabled = false; btn.textContent = '🔨 Enchérir'; return; }
    Object.assign(a, data); leads.add(l.id); saveLeads(); beep(); toast('🔨 Enchère placée : tu es le meilleur enchérisseur !'); draw(); if ($('#bidh')) history();
  }
  draw();
  const tick = setInterval(() => { const e = $('#aucleft'); if (!box.isConnected) return clearInterval(tick); if (e) e.textContent = left(a.ends_at); if (new Date(a.ends_at) <= Date.now() && e) draw(); }, 1000);
  const ch = sb.channel('auc-' + l.id).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'auctions', filter: `listing_id=eq.${l.id}` }, p => { Object.assign(a, p.new); draw(); }).subscribe();
  dlg.addEventListener('close', () => { sb.removeChannel(ch); clearInterval(tick); }, { once: true });
}
async function tradeForm(l) {
  if (needAccount()) return;
  const { data: all } = await sb.from('listings').select('*, card:cards(*), auction:auctions(listing_id)').eq('user_id', S.user.id).eq('status', 'active'), mine = (all || []).filter(m => ![].concat(m.auction || []).length);
  const target = l.price || l.card.price_eur || 0;
  $('#ofr').innerHTML = `<div class="form"><h3>Ton offre pour ${esc(nm(l.card))}</h3>
  ${mine?.length ? `<p class="small mut">Choisis parmi tes doubles posés sur la table :</p><div class="pick">${mine.map(m => `<label><input type="checkbox" value="${m.id}" data-v="${m.price || m.card.price_eur || 0}"><div>${img(m.card)}<small>${esc(nm(m.card))} · ${m.condition}</small></div></label>`).join('')}</div>` : `<p class="small mut">Tu n'as pas encore de double sur la table. <a href="#/classeur">Pose-en depuis ton classeur</a>, ou propose uniquement de l'argent.</p>`}
  <label class="f">Complément en € <input type="number" id="cash" min="0" step="1" value="0" inputmode="numeric"></label>
  <div class="bal"><i id="bi"></i></div><p class="small" id="bs"></p>
  <p class="small mut">Échange carte contre carte : ${eur(S.st.trade_fee ?? 0.99)} par membre (tes échanges offerts passent en premier). Si tu ajoutes de l'argent, la protection acheteur s'applique sur ce montant.</p>
  ${gtip('protocole', 'Comment se passe un échange ? (1 min)')}
  <button class="btn" id="sendoffer">Envoyer l'offre</button><p class="err" id="oerr"></p></div>`;
  const calc = () => { const ids = [...$('#ofr').querySelectorAll('input[type=checkbox]:checked')], v = ids.reduce((a, i) => a + +i.dataset.v, 0) + (+$('#cash').value || 0), r = target ? v / target : 1;
    $('#bi').style.width = Math.min(100, r * 100) + '%'; $('#bs').innerHTML = `Valeur proposée <b class="mono">${eur(v)}</b> pour ${eur(target)} · ${r > 1.5 && v - target >= 3 ? `<span class="up">⚠️ tu donnes ${r >= 10 ? Math.round(r) + '×' : '+' + Math.round((r - 1) * 100) + ' %'} de la valeur : retire une carte ?</span>` : r >= .95 ? '<span class="dn">offre équilibrée</span>' : '<span class="up">risque de refus</span>'}`;
    return { ids: ids.map(i => i.value), cash: +$('#cash').value || 0 }; };
  $('#ofr').oninput = calc; calc();
  $('#sendoffer').onclick = async () => { const { ids, cash } = calc(); if (!ids.length && !cash) return $('#oerr').textContent = 'Ajoute au moins un double ou un montant.'; await sendOffer(l, cash, ids); };
}
async function sendOffer(l, cash, ids = [], ship_mode = 'manual') {
  if (needAccount()) return;
  const { error } = await sb.from('offers').insert({ listing_id: l.id, buyer_id: S.user.id, seller_id: S.user.id, cash, offered_listing_ids: ids, ship_mode });
  if (error) return toast(errMsg(error), true);
  close(); S.otab = 'out'; toast('Offre envoyée ! Suis-la dans « Offres » › Envoyées.');
}

async function listForm(cardId) {
  if (needAccount()) return;
  const c = S.cards[cardId], code = Math.random().toString(36).slice(2, 7).toUpperCase(), need = (c.price_eur || 0) >= (S.st.photo_required_from || 50);
  modal(`<div class="split lsplit"><div class="lthumb">${img(c, true)}</div><form class="form" id="lf"><h2 style="margin:0">Poser sur la table</h2><p class="mut small" style="margin:0">${esc(nm(c))} · ${c.local_id} · cote ${eur(c.price_eur)}</p>
    <label class="f">État<select id="lc">${Object.entries(COND).map(([k, v]) => `<option value="${k}">${k} · ${v[0]} — ${v[1]}</option>`).join('')}</select></label>
    <div class="seg" id="lmode"><button type="button" data-lm="fix" aria-pressed="true">💶 Prix fixe</button><button type="button" data-lm="auc" aria-pressed="false">🔨 Enchère</button></div>
    <div class="row2" id="lfix"><label class="f">Prix de vente (€)<input type="number" id="lp" min="${S.st.min_cash ?? 1}" step="0.5" inputmode="decimal"></label><label class="ck" style="align-self:end"><input type="checkbox" id="lt" checked> J'accepte les échanges</label></div>
    <div class="row2" id="lauc" hidden><label class="f">Prix de départ (€)<input type="number" id="lsp" min="${S.st.min_cash ?? 1}" step="0.5" inputmode="decimal"></label><label class="f">Durée<select id="ldays"><option value="1">1 jour</option><option value="3" selected>3 jours</option><option value="7">7 jours</option></select></label></div>
    <p class="small mut" id="lhint" style="margin:0"></p>
    <div class="panel small">🔐 Écris ce code sur un papier et photographie-le à côté de ta carte : <b class="mono" style="font-size:18px">${code}</b><br><span class="mut">Il prouve que tu as vraiment la carte. ${need ? 'Photo obligatoire pour cette carte (cote ≥ ' + eur(S.st.photo_required_from || 50) + ').' : 'Recommandé.'}</span></div>
    <label class="f">Photos de TA carte avec le code (3 maximum : recto, verso, défaut)<input type="file" id="lph" accept="image/*" capture="environment" multiple ${need ? 'required' : ''}></label>
    <label class="f">Note (optionnel, 280 car.)<textarea id="ln" maxlength="280" placeholder="Ex : sortie de booster, sous sleeve depuis."></textarea></label>
    <p class="err" id="lerr"></p><button class="btn">Poser mon double</button></form></div>`);
  const hint = () => { const k = COND[$('#lc').value][2], sug = c.price_eur ? Math.max(S.st.min_cash ?? 1, Math.round(c.price_eur * k * 2) / 2) : null; $('#lp').placeholder = 'vide = échange seul'; $('#lhint').innerHTML = sug ? `Prix conseillé en ${$('#lc').value} : <b>${eur(sug)}</b> (cote × ${k}) <button type="button" class="btn sm ghost" id="lsug">Utiliser ce prix</button> · laisse vide pour échange seul.` : 'Laisse vide pour échange seul.'; const u = $('#lsug'); if (u) u.onclick = () => { $('#lp').value = sug; }; };
  $('#lc').onchange = hint; hint();
  let auc = false;
  $('#lmode').onclick = e => { const b = e.target.closest('[data-lm]'); if (!b) return; auc = b.dataset.lm === 'auc';
    $('#lmode').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); $('#lfix').hidden = auc; $('#lauc').hidden = !auc;
    if (auc) $('#lhint').textContent = 'Les membres enchérissent (+5 % minimum à chaque fois). À la fin, le meilleur enchérisseur paie via le paiement sécurisé, comme une vente. Sans enchère, l\'annonce est retirée.'; else hint();
    $('#lsp').placeholder = c.price_eur ? Math.max(S.st.min_cash ?? 1, Math.round(c.price_eur * COND[$('#lc').value][2])) : '1'; };
  $('#ln').oninput = () => guardInput($('#ln'), $('#lerr'));
  $('#lf').onsubmit = async e => {
    e.preventDefault(); if (!guardInput($('#ln'), $('#lerr'))) return;
    const btn = e.submitter; btn.disabled = true; btn.textContent = 'Envoi…';
    try {
      const photos = [];
      for (const f of [...$('#lph').files].slice(0, 3)) {
        const blob = await shrink(f), path = `${S.user.id}/${crypto.randomUUID()}.jpg`;
        const up = await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg' });
        if (up.error) throw up.error; photos.push(path);
      }
      const photo_path = photos[0] || null;
      const price = auc ? +$('#lsp').value || null : $('#lp').value ? +$('#lp').value : null, trade_ok = !auc && $('#lt').checked;
      if (auc && !(price >= 0.5)) throw new Error('Indique un prix de départ (0,50 € minimum).');
      if (!price && !trade_ok) throw new Error('Indique un prix ou accepte les échanges.');
      const { data: nl, error } = await sb.from('listings').insert({ user_id: S.user.id, card_id: c.id, condition: $('#lc').value, price, trade_ok, note: $('#ln').value.trim() || null, photo_path, photos, verify_code: code }).select('id').single();
      if (error) throw error;
      if (auc) { const r = await sb.rpc('start_auction', { p_listing: nl.id, p_start: price, p_days: +$('#ldays').value });
        if (r.error) { await sb.from('listings').update({ status: 'removed' }).eq('id', nl.id); throw r.error; } }
      Game.track('list'); checkUnlock();
      close(); toast(auc ? `🔨 Enchère lancée pour ${$('#ldays').value} jour${+$('#ldays').value > 1 ? 's' : ''} !` : 'Double posé sur la table !');
    } catch (err) { $('#lerr').textContent = errMsg(err); btn.disabled = false; btn.textContent = 'Poser mon double'; }
  };
}
function shrink(file) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => { const k = Math.min(1, 1200 / Math.max(i.width, i.height)), cv = document.createElement('canvas'); cv.width = i.width * k; cv.height = i.height * k; cv.getContext('2d').drawImage(i, 0, 0, cv.width, cv.height); cv.toBlob(b => b ? res(b) : rej(new Error('Image illisible')), 'image/jpeg', .82); URL.revokeObjectURL(i.src); }; i.onerror = () => rej(new Error('Image illisible')); i.src = URL.createObjectURL(file); });
}

// ---------- reconnaissance photo ----------
async function loadTesseract() {
  if (window.Tesseract) return;
  await new Promise((r, j) => { const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'; sc.onload = r; sc.onerror = () => j(new Error('Lecture photo indisponible, saisis le numéro.')); document.head.append(sc); });
}
let scanState = {}, burst = null, actx;
const authH = () => ({ modal, $, esc, nm, sb, toast, shrink, loadTesseract, loggedIn: () => !!S.profile, done: () => { Game.track('auth'); checkUnlock(); } });
const scanH = () => ({ loadTesseract, totals: () => new Set(S.sets.map(s => +s.total).filter(Boolean)) });
// ajoute (ou retire, n < 0) plusieurs cartes d'un coup : une seule requête
async function addMany(m) {
  const up = [], del = []; let added = 0;
  for (const [id, n] of Object.entries(m)) {
    const q = Math.max(0, Math.min(99, (S.coll[id] || 0) + n)); S.coll[id] = q; if (n > 0) added += n;
    (q ? up : del).push(id); const c = S.cards[id]; if (c) S.bySet[c.set_id] = null;
  }
  if (!S.profile) { try { localStorage.setItem(GUEST, JSON.stringify(S.coll)); } catch { } }
  else {
    const r = up.length ? await sb.from('collection').upsert(up.map(id => ({ user_id: S.user.id, card_id: id, qty: S.coll[id] }))) : {};
    if (del.length) await sb.from('collection').delete().eq('user_id', S.user.id).in('card_id', del);
    if (r.error) toast(r.error.message, true);
  }
  if (added) { Game.track('add', added); checkUnlock(); }
}
const beep = () => { try { actx ||= new (window.AudioContext || window.webkitAudioContext)(); const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime;
  o.frequency.value = 880; g.gain.setValueAtTime(.18, t); g.gain.exponentialRampToValueAtTime(.001, t + .15); o.connect(g).connect(actx.destination); o.start(); o.stop(t + .16); } catch { } navigator.vibrate?.(60); };
// photo cadrée -> cartes candidates classées ; sure = une seule carte possible
// 1) reconnaissance visuelle (empreinte de l'illustration comparée aux ~24 000 officielles), 2) secours : lecture du numéro
const ALL_LANGS = ['fr', 'en', 'ja', 'ko', 'zh-tw', 'zh-cn', 'de', 'it', 'es', 'pt'];
// Budget de temps : une carte ne doit jamais bloquer le scanner. Au-delà, on rend la main.
const SCAN_BUDGET = 40000, AI_BUDGET = 22000;
const race = (p, ms, tag) => Promise.race([p, new Promise((_, rj) => setTimeout(() => rj(new Error(tag || 'délai dépassé')), ms))]);
// Mesures réelles (plutôt que des suppositions) : durée et moteur gagnant, par scan.
function logScan(src, ms, ok, model) {
  S.perf = { src, ms: Math.round(ms), ok, model, mo: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null };
  if (S.profile) sb.from('scan_stats').insert({ user_id: S.user.id, src, ms: Math.round(ms), ok, model: model || null, lang: S.lang }).then(() => {}, () => {});
}
const secs = ms => (ms / 1000).toFixed(1).replace('.', ',') + ' s';
async function identify(cv, budget = SCAN_BUDGET) {
  const t0 = performance.now(), left = () => budget - (performance.now() - t0);
  let vis = null;
  try { vis = await race(recognize(cv, 8), Math.max(6000, left()), 'moteur local trop lent'); }
  catch (e) { console.warn('reco visuelle indisponible', e); }
  if (vis?.length && vis[0].score >= .45) {
    vis.forEach(v => v.keys = v.key.split('|')); // un même dessin peut couvrir plusieurs séries (« a|b »)
    const ids = vis.flatMap(v => v.keys.flatMap(k => ALL_LANGS.map(l => `${l}:${k}`)));
    const { data } = await sb.from('cards').select('id,name,name_fr,lang,local_id,image,image_url,price_eur,set_id,set:sets(name,name_fr)').in('id', ids);
    // l'édition japonaise partage souvent l'illustration : sauf si tu collectionnes en japonais, elle passe après
    const keyOf = c => c.id.replace(/^[a-z]{2}(?:-[a-z]{2})?:/, '');
    const jaOnly = ks => { const cs = (data || []).filter(c => ks.includes(keyOf(c))); return cs.length > 0 && cs.every(c => c.lang === 'ja'); };
    if (S.lang !== 'ja') { vis.forEach(v => { v.ja = jaOnly(v.keys); v.adj = v.score - (v.ja ? .03 : 0); }); vis.sort((a, b) => b.adj - a.adj); }
    const list = [];
    for (const v of vis) { // par illustration : la langue de l'utilisateur d'abord, puis anglais, puis les autres
      const rk = c => (c.lang === S.lang ? 0 : c.lang === 'en' ? 1 : 2) * 10 + v.keys.indexOf(keyOf(c));
      const vs = (data || []).filter(c => v.keys.includes(keyOf(c))).sort((a, b) => rk(a) - rk(b));
      vs.forEach((c, i) => list.push({ ...c, set_name: c.set?.name_fr || c.set?.name || '', art: keyOf(c), sim: v.score, alt: i > 0 }));
    }
    if (list.length) {
      const main = list.filter(c => !c.alt), rival = vis.slice(1).find(v => !(v.ja && !vis[0].ja)), ext = !(data || []).some(c => c.image && vis[0].keys.includes(keyOf(c)));
      let sure = vis[0].score >= .6 && (!rival || vis[0].score - rival.score >= (ext ? .09 : .04)); // image hors TCGdex : moins fiable, il faut un écart net
      const et = energyType(main[0]); if (!sure && et && vis[0].score >= .5 && main.slice(0, 3).every(c => energyType(c) === et)) sure = true; // énergie : l'édition se choisit à l'écran
      if (sure) { remember(list); logScan('local', performance.now() - t0, true);
        return { list: [...main, ...list.filter(c => c.alt)], sure, nums: [], how: { t: 'vis', s: vis[0].score, ms: performance.now() - t0 } }; }
      vis.list = [...main, ...list.filter(c => c.alt)];
    }
  }
  // le moteur local hésite : l'IA lit la carte (nom, numéro, langue, série) et la base trouve la carte exacte
  let ai = null;
  if (left() > 6000) {
    try { ai = await race(identifyAI(cv), Math.min(AI_BUDGET, left()), 'IA trop lente'); }
    catch (e) { S.aiErr = e.message; }
  } else S.aiErr = 'temps écoulé avant l\'IA';
  // le serveur n'a pas LA carte lue (nom + numéro + langue) : on cherche ce que l'IA a lu, partout au catalogue
  const read = ai?.read && ai.read.is_card !== false ? ai.read : null;
  if (read && !(ai.cards || []).some(c => isExact(c, read))) {
    try { const w = await race(aiCandidates(read), 5000, 'recherche IA'), seen = new Set((ai.cards || []).map(c => c.id));
      ai.cards = [...(ai.cards || []), ...w.list.filter(c => !seen.has(c.id))]; ai.widened = true; } catch { }
  }
  if (ai?.cards?.length) {
    const r = fromAI(ai, vis?.list); logScan('ia', performance.now() - t0, true, ai.model);
    return { ...r, how: { ...r.how, ms: performance.now() - t0 } };
  }
  // carte lue par l'IA mais absente du catalogue : sa lecture reste affichée et cliquable
  const keep = read ? { read, model: ai.model, widened: ai.widened } : {};
  const aiErr = ai?.read?.is_card === false ? 'pas de carte reconnue sur la photo' : S.aiErr;
  if (vis?.list?.length) { remember(vis.list); logScan('local-doute', performance.now() - t0, true);
    return { list: vis.list, sure: false, nums: [], how: { t: 'vis', s: vis[0].score, aiErr, ms: performance.now() - t0, ...keep } }; }
  // dernier filet : lecture du numéro (lente) — seulement s'il reste du temps
  if (left() < 10000) { logScan('abandon', performance.now() - t0, false);
    return { list: [], sure: false, nums: [], how: { t: 'stop', aiErr, ms: performance.now() - t0, ...keep } }; }
  const ocr = await identifyOCR(cv).catch(() => ({ list: [], sure: false, nums: [] }));
  logScan('ocr', performance.now() - t0, !!ocr.list.length);
  return { ...ocr, how: { t: 'ocr', aiErr, ms: performance.now() - t0, ...keep } };
}
// résultat de l'IA : cartes trouvées dans la base d'après ce qu'elle a lu, puis les propositions du dessin
function fromAI(ai, extra = []) {
  const cards = aiSort(ai.cards.map(c => ({ ...c, ai: true })), ai.read), seen = new Set(cards.map(c => c.id));
  const list = [...cards, ...extra.filter(c => !seen.has(c.id) && !c.alt)];
  remember(list); return { list, sure: aiSure(cards), nums: [], how: { t: 'ai', read: ai.read, model: ai.model, widened: ai.widened } };
}
// IA de vision côté serveur (palier gratuit) : désactivée d'elle-même si la clé n'est pas configurée
// Avant le premier envoi d'une photo à l'IA, on explique et on demande l'accord (retenu sur l'appareil).
let aiAsk = null;
function aiConsent() {
  try { const v = localStorage.getItem('ai_ok'); if (v === '1') return Promise.resolve(true); } catch { }
  if (S.aiNo) return Promise.resolve(false);
  return aiAsk ||= new Promise(ok => {
    const yes = confirm("Cette carte n'a pas été reconnue sur ton téléphone.\n\nVeux-tu l'aide de l'IA ? Une copie réduite de la photo sera envoyée à notre serveur puis à un service d'IA (Google Gemini ou un service de secours) qui lit le nom et le numéro. La photo n'est pas conservée.\n\nOK = oui, et ne plus me demander · Annuler = non");
    if (yes) { try { localStorage.setItem('ai_ok', '1'); } catch { } } else S.aiNo = true;
    aiAsk = null; ok(yes);
  });
}
async function identifyAI(cv) {
  if (S.aiOff) { S.aiErr = 'IA non configurée'; return null; }
  if (!(await aiConsent())) { S.aiErr = 'aide de l\'IA refusée (tu peux la réactiver dans Compte)'; return null; }
  S.aiErr = null;
  const src = cv.raw || cv, k = Math.min(1, 1400 / Math.max(src.width, src.height)); // grande image : le petit numéro reste lisible
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(src.width * k), height: Math.round(src.height * k) });
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  let jpeg = c.toDataURL('image/jpeg', .85);
  freeCanvas(c); // la copie part au serveur : la toile n'a plus de raison d'occuper la mémoire
  try {
    const { data, error } = await sb.functions.invoke('identify', { body: { image: jpeg } });
    jpeg = null;
    if (error) { const b = await error.context?.json?.().catch(() => null); if (b?.error === 'ia_off') S.aiOff = true;
      S.aiErr = b?.error === 'quota' ? 'IA saturée, réessaie dans une minute' : b?.error === 'ia_off' ? 'IA non configurée' : 'IA indisponible pour le moment'; return null; }
    return data;
  } catch { S.aiErr = 'IA injoignable (réseau ?)'; return null; }
}
async function identifyOCR(cv) {
  const { nums, words } = await readCard(cv, scanH());
  let found = [];
  for (const n of nums) { const { data } = await sb.rpc('scan_match', { p_num: n.num, p_total: n.total, p_words: words, p_lang: S.lang }); found.push(...(data || [])); }
  // le nom lu sert de filet si un chiffre a été mal lu (8 au lieu de 9…) : la comparaison visuelle tranche
  if (words.length) { const { data } = await sb.rpc('scan_match', { p_num: null, p_total: null, p_words: words, p_lang: S.lang }); found.push(...(data || [])); }
  found = [...new Map(found.map(c => [c.id, c])).values()].slice(0, 16);
  if (!found.length) return { list: [], sure: false, nums };
  const r = await rank(found, cv, S.lang); remember(r.list); return { ...r, nums };
}
const PAGE_FMT = ['2x2', '2x3', '3x2', '3x3', '4x3']; // colonnes x lignes
const pageFmt = () => { try { return PAGE_FMT.includes(localStorage.getItem('sc_page')) ? localStorage.getItem('sc_page') : '3x3'; } catch { return '3x3'; } };
const INTENTS = [['add', '➕ Ajouter'], ['burst', '⚡ Rafale'], ['page', '📒 Page classeur'], ['auth', '👁 Contrôle visuel']];
const TIPS = { add: 'Cadre la carte en entier : l\'appli lit le numéro (ex. 199/165) et la compare aux images officielles.', auth: 'Prends le recto en photo : la carte est reconnue puis le contrôle démarre avec la même photo.',
  burst: 'Passe tes cartes une à une dans le cadre : chaque carte reconnue est ajoutée toute seule (bip). Change de carte au signal ✅.', page: 'Choisis le format de ta page, puis photographie-la à plat, cadrée bord à bord, sans reflet.' };
async function scanModal(intent = 'add') {
  if (scanState.cv) freeCanvas(scanState.cv); if (scanState.url) URL.revokeObjectURL(scanState.url);
  scanState = { intent, photo: null, cv: null }; burst = null;
  modal(`<div class="form scan"><h2 style="margin:0">Scanner des cartes</h2>
  <div class="seg quad" id="scint">${INTENTS.map(([k, t]) => `<button type="button" data-si="${k}" aria-pressed="${intent === k}">${t}</button>`).join('')}</div>
  <div class="cam" id="cam" hidden><video playsinline muted></video><div class="frame" id="frame"><i></i><i></i><i></i><i></i></div><p class="camtip" id="camtip">Carte à plat, dans le cadre, sans reflet</p></div>
  <div class="acts" id="scacts"><button class="btn" id="cap" type="button" hidden>📸 Capturer</button><button class="btn" id="bgo" type="button" hidden>▶️ Démarrer la rafale</button>
    <div class="seg pgfmt" id="pgfmt" hidden>${PAGE_FMT.map(f => `<button type="button" data-pf="${f}" aria-pressed="${f === pageFmt()}">${f.replace('x', '×')}</button>`).join('')}</div>
    <label class="btn" id="pgcap" style="cursor:pointer" hidden>📸 Photographier la page<input type="file" id="pgf" accept="image/*" capture="environment" hidden></label>
    <label class="btn ghost" id="scpick" style="cursor:pointer">🖼️ Choisir une photo<input type="file" id="scf" accept="image/*" hidden></label></div>
  <p class="small mut" id="scs" role="status"></p><div id="bst"></div><div id="scr"></div>
  <details id="scman"><summary class="small">✍️ Saisir le numéro à la main</summary><div class="row2"><label class="f">Numéro (ex. 091/132)<span class="numpair"><input id="scn" placeholder="091" inputmode="numeric" maxlength="7" aria-label="Numéro de la carte"><b>/</b><input id="sct" placeholder="132" inputmode="numeric" maxlength="3" aria-label="Total de la série (optionnel)"></span></label><label class="f">Nom (optionnel)<input id="scw" placeholder="Dracaufeu"></label></div><button class="btn ghost" id="scgo" type="button">Chercher</button><button class="btn ghost sm" type="button" data-names>🔎 Plusieurs cartes par nom (dracau, pika…)</button></details></div>`);
  $('#scint').onclick = e => { const b = e.target.closest('[data-si]'); if (b) setIntent(b.dataset.si); };
  // Une photo de 12 Mpx met deux bonnes secondes à être décodée : on le dit tout de suite,
  // on verrouille le bouton, et on vide le champ pour pouvoir re-choisir la même photo.
  const busy = on => { scanState.busy = on; dbody.querySelectorAll('#cap,#scpick,#pgcap,#bgo').forEach(b => b.classList.toggle('wait', on)); };
  const withPhoto = async (f, mode) => {
    if (!f || scanState.busy) return;
    busy(true); $('#scs').textContent = '⏳ Lecture de la photo…';
    try { if (mode === 'page') await scanPage(f); else analyse(await fileToCard(f)); }
    catch (err) { $('#scs').textContent = 'Photo illisible : ' + (err?.message || 'réessaie'); }
    finally { busy(false); }
  };
  $('#scf').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; await withPhoto(f, scanState.intent === 'page' ? 'page' : 'card'); };
  $('#pgfmt').onclick = e => { const b = e.target.closest('[data-pf]'); if (!b) return; try { localStorage.setItem('sc_page', b.dataset.pf); } catch { } $('#pgfmt').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); };
  $('#pgf').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; await withPhoto(f, 'page'); };
  $('#scgo').onclick = () => manualSearch();
  $('#scn').oninput = e => { if (/^\d{3}$/.test(e.target.value)) $('#sct').focus(); }; // 3 chiffres : on passe au total
  $('#scman').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); manualSearch(); } };
  setIntent(intent);
  // moteur de reconnaissance : ~24 Mo téléchargés une seule fois, puis gardés par le navigateur
  let pct = 0;
  loadRecog(e => { if (e.status === 'progress' && /onnx/.test(e.file || '') && $('#scs') && e.progress - pct >= 3) { pct = e.progress; $('#scs').textContent = `⏳ Préparation de la reconnaissance (1re fois seulement, 24 Mo)… ${Math.round(pct)} %`; } })
    .then(() => { if (pct && $('#scs')) $('#scs').innerHTML = '✅ Reconnaissance prête. ' + TIPS[scanState.intent]; }).catch(() => { });
  scanState.cam = await startCam($('#cam video'), $('#frame'));
  if (scanState.cam) {
    $('#cap').onclick = async () => { if (scanState.busy) return; busy(true); $('#scs').textContent = '📸 Photo prise, lecture…';
      try { await analyse(scanState.cam.capture(true)); } finally { busy(false); } };
    $('#bgo').onclick = toggleBurst;
  }
  setIntent(scanState.intent);
}
function setIntent(k) {
  if (!$('#scint')) return;
  scanState.intent = k; if (burst?.on && k !== 'burst') toggleBurst();
  $('#scint').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x.dataset.si === k));
  const cam = !!scanState.cam, page = k === 'page';
  $('#cam').hidden = !cam || page; $('#cap').hidden = !cam || page || k === 'burst'; $('#bgo').hidden = !cam || k !== 'burst';
  $('#pgcap').hidden = !page; $('#pgfmt').hidden = !page; $('#scman').hidden = page || k === 'burst'; $('#scpick').hidden = k === 'burst';
  $('#scs').innerHTML = k === 'burst' && !cam ? '⚠️ La rafale a besoin de la caméra : autorise-la dans ton navigateur.' : TIPS[k];
  if (k === 'add' || k === 'auth') { if (scanState.shown) showScan(scanState.shown); } else if (!burst) $('#scr').innerHTML = '';
}
async function analyse(cv) {
  // la photo précédente est libérée avant de garder la nouvelle (sinon la mémoire du téléphone se remplit à chaque carte)
  if (scanState.cv && scanState.cv !== cv) freeCanvas(scanState.cv);
  if (scanState.url) URL.revokeObjectURL(scanState.url);
  scanState.cv = cv; scanState.photo = await toBlob(cv); scanState.shown = null; scanState.url = URL.createObjectURL(scanState.photo);
  const tA = performance.now();
  $('#scr').innerHTML = `<div class="scanwait"><img src="${scanState.url}" alt=""><span>Lecture de la carte…<br><small class="mut" id="scwt">0,0 s · abandon au bout de ${SCAN_BUDGET / 1000} s</small></span></div>`; $('#scs').textContent = '';
  clearInterval(analyse.t); analyse.t = setInterval(() => { const e = $('#scwt'); if (!e) return clearInterval(analyse.t); e.textContent = `${secs(performance.now() - tA)} · abandon au bout de ${SCAN_BUDGET / 1000} s`; }, 200);
  try {
    const r = await identify(cv);
    if (r.nums[0]) { $('#scn').value = r.nums[0].num; $('#sct').value = r.nums[0].total; Game.track('scan'); }
    clearInterval(analyse.t);
    if (!r.list.length && !aiRead(r.how)) { $('#scr').innerHTML = ''; $('#scman').open = true; return $('#scs').innerHTML = `😕 Carte non reconnue en ${secs(r.how?.ms || performance.now() - tA)}. Rapproche-toi pour que le <b>numéro en bas</b> soit net, évite les reflets, ou saisis le numéro ci-dessous.`; }
    showRanked(r);
  } catch (err) { clearInterval(analyse.t); $('#scr').innerHTML = ''; $('#scs').textContent = err.message; }
}

// ---------- rafale : la caméra reste ouverte, chaque carte reconnue est ajoutée ----------
function toggleBurst() {
  if (burst?.on) { burst.on = false; $('#bgo').textContent = '▶️ Reprendre la rafale'; $('#camtip').textContent = 'En pause'; return; }
  try { actx ||= new (window.AudioContext || window.webkitAudioContext)(); actx.resume?.(); } catch { } // le son doit être activé par un geste
  burst ||= { added: [], last: null, prev: null }; burst.on = true; burst.busy = false; $('#bgo').textContent = '⏸ Pause'; drawBurst(); tickBurst();
}
const camtip = t => { if ($('#camtip')) $('#camtip').textContent = t; };
async function tickBurst() {
  if (!burst?.on || !$('#cam')?.isConnected) return;
  if (!burst.busy) {
    const cv = scanState.cam.capture(), g = thumb(cv), blank = isBlank(g), stable = frameDiff(g, burst.prev) < 9; burst.prev = g;
    // la carte a été retirée (cadre vide) ou l'image a bien changé : on peut lire la suivante
    if (blank || frameDiff(g, burst.last) > 28) burst.cleared = true;
    const fresh = burst.cleared || frameDiff(g, burst.last) > 12;
    if (blank) camtip('📇 Place une carte dans le cadre');
    else if (!fresh) camtip('✅ Carte suivante !');
    else if (!stable) camtip('✋ Ne bouge plus…');
    else {
      burst.busy = true; camtip('🔎 Lecture…');
      try {
        const r = await identify(cv);
        if (r.sure && r.list[0].id === burst.added[0]?.id && !burst.cleared) burst.last = g; // même carte toujours là : pas de doublon
        else if (r.sure) await burstAdd(r.list[0], g);
        else if (r.list.length) return burstAsk(r.list.slice(0, 6), g);
        else { burst.last = g; burst.cleared = false; camtip('😕 Non reconnue : retourne-la un peu ou passe à la suivante'); }
      } catch (e) { camtip(e.message); }
      finally { freeCanvas(cv); } // rafale : chaque image lue est rendue aussitôt (Safari plafonne la mémoire des images)
      burst.busy = false;
    }
  }
  setTimeout(tickBurst, 600);
}
async function burstAdd(c, g) {
  if (!c.aiPick) c = await toLang(c, wantLang()); // rafale : on respecte la langue choisie (sauf la langue imprimée lue par l'IA)
  const had = owned(c); burst.last = g; burst.cleared = false; burst.added.unshift({ ...c, had: had.length > 0 }); beep();
  camtip(`✅ ${nm(c)} ajoutée${had.length ? ` (tu l'avais déjà : ${had.map(x => `×${x.q} ${lcode(x.lang)}`).join(', ')})` : ''}`);
  await addMany({ [c.id]: 1 }); drawBurst();
}
function burstAsk(list, g) {
  camtip('🤔 Laquelle est-ce ?');
  $('#scr').innerHTML = `<p class="small" style="margin:6px 0"><b>Pas sûr : touche la bonne carte</b> (ou passe)</p><div class="alts">${list.map((c, i) => `<button type="button" data-ba="${i}"${aiCls(c)}>${aiBadge(c)}${img(c)}${ownBadge(c)}<small>${flag(c.lang)} ${esc(nm(c))}<br>${esc(c.set_name)} · ${esc(c.local_id)}</small></button>`).join('')}</div><button type="button" class="btn sm ghost" data-ba="-1" style="margin-top:8px">Passer cette carte</button>`;
  $('#scr').onclick = async e => { const b = e.target.closest('[data-ba]'); if (!b) return; $('#scr').innerHTML = ''; $('#scr').onclick = null;
    if (+b.dataset.ba >= 0) await burstAdd(list[+b.dataset.ba], g); else { burst.last = g; burst.cleared = false; }
    burst.busy = false; setTimeout(tickBurst, 600); };
}
function drawBurst() {
  const a = burst.added;
  $('#bst').innerHTML = `<div class="bpanel panel"><b>⚡ ${a.length} carte${a.length > 1 ? 's' : ''} ajoutée${a.length > 1 ? 's' : ''}</b>${a.length ? ` · <span class="mut small">${eur(a.reduce((s, c) => s + (+c.price_eur || 0), 0))}</span>` : ''}
    <div class="bstrip">${a.slice(0, 30).map((c, i) => `<span${c.had ? ' class="had" title="Déjà dans ton classeur"' : ''}>${img(c)}<button type="button" data-bu="${i}" aria-label="Annuler ${esc(nm(c))}">×</button></span>`).join('')}</div></div>`;
  $('#bst').onclick = async e => { const b = e.target.closest('[data-bu]'); if (!b) return; const [c] = burst.added.splice(+b.dataset.bu, 1); await addMany({ [c.id]: -1 }); toast(`${nm(c)} retirée`); drawBurst(); };
}

// ---------- saisie express : « 1, 4, 12..18, 25x2 » dans la série affichée ----------
export function parseExpress(text, cs) {
  const key = v => /^\d+$/.test(v) ? String(+v) : v.toLowerCase(), idx = new Map(cs.map(c => [key(c.local_id), c])), map = {}, bad = [];
  const toks = text.toLowerCase().replace(/\s*(?:à|-|–)\s*/g, '..').replace(/\s*[x×*]\s*(\d)/g, 'x$1').split(/[\s,;]+|(?<!\.)\.(?!\.)/).filter(Boolean);
  for (const t of toks) {
    const m = t.match(/^([a-z]*\d+[a-z]*)(?:\.\.([a-z]*\d+[a-z]*))?(?:x(\d+))?$/); if (!m) { bad.push(t); continue; }
    const q = Math.min(20, +(m[3] || 1)), ids = [];
    if (m[2] && /^\d+$/.test(m[1]) && /^\d+$/.test(m[2]) && +m[2] >= +m[1] && +m[2] - +m[1] < 400) { for (let i = +m[1]; i <= +m[2]; i++) ids.push(String(i)); }
    else ids.push(key(m[1]));
    for (const k of ids) { const c = idx.get(k); if (c) map[c.id] = (map[c.id] || 0) + q; else bad.push(k); }
  }
  return { map, bad };
}
async function expressModal() {
  await loadSet(S.set); const set = S.sets.find(x => x.id === S.set), cs = S.bySet[S.set] || [];
  modal(`<div class="form express"><h2 style="margin:0">⌨️ Saisie express</h2>
  <p class="small mut" style="margin:0">${flag(S.lang)} <b>${esc(setName(set))}</b> · ${cs.length} cartes. Tape les numéros de tes cartes, séparés par des virgules.</p>
  <input id="exin" inputmode="decimal" autocomplete="off" placeholder="1, 4, 12..18, 25x2" aria-label="Numéros des cartes">
  <div class="exkeys"><button type="button" data-k=", ">,</button><button type="button" data-k="..">à (de… à…)</button><button type="button" data-k="x2">×2</button><button type="button" data-k="⌫">⌫</button></div>
  <p class="small mut" style="margin:0">Exemples : <b>1, 4, 7</b> · <b>12..18</b> (du 12 au 18) · <b>25x2</b> (deux exemplaires)</p>
  <div id="exprev"></div><button class="btn" id="exgo" type="button" disabled>Ajouter</button></div>`);
  const inp = $('#exin'), upd = () => {
    const { map, bad } = parseExpress(inp.value, cs), ids = Object.keys(map), n = ids.reduce((a, id) => a + map[id], 0);
    $('#exprev').innerHTML = (ids.length ? `<div class="alts">${ids.slice(0, 60).map(id => `<span class="exc">${img(S.cards[id])}<small>${esc(S.cards[id].local_id)}${map[id] > 1 ? ` ×${map[id]}` : ''}</small></span>`).join('')}</div>` : '')
      + (bad.length ? `<p class="small err">Introuvable dans cette série : ${bad.slice(0, 12).map(esc).join(', ')}</p>` : '');
    $('#exgo').disabled = !n; $('#exgo').textContent = n ? `➕ Ajouter ${n} carte${n > 1 ? 's' : ''}` : 'Ajouter';
    return map;
  };
  inp.oninput = upd;
  $('.exkeys').onpointerdown = e => { const b = e.target.closest('[data-k]'); if (!b) return; e.preventDefault(); // garde le clavier ouvert
    inp.value = b.dataset.k === '⌫' ? inp.value.slice(0, -1) : inp.value.replace(/\s+$/, '') + b.dataset.k; upd(); };
  $('#exgo').onclick = async () => { const m = upd(), n = Object.values(m).reduce((a, b) => a + b, 0); await addMany(m); toast(`${n} carte${n > 1 ? 's' : ''} ajoutée${n > 1 ? 's' : ''} au classeur`); close(); await classeur(); };
  inp.focus();
}

// ---------- page de classeur : 9 cartes d'une photo ----------
// langue souhaitée pour la page (mémorisée d'un scan à l'autre)
const wantLang = () => scanLang || S.lang;
// Choisir n'importe quelle langue, toujours : les séries japonaises et chinoises ont leurs propres
// numéros, donc la même carte n'y porte pas le même identifiant. On la retrouve par son nom.
async function pickLang(c, lang, quiet) {
  const label = LANGS[lang] || lang;
  $('#scs').textContent = `Recherche de la version ${label}\u2026`;
  const { data, error } = await sb.rpc('card_in_lang', { p_card: c.id, p_lang: lang });
  const list = data || [];
  if (error || !list.length) { $('#scs').textContent = ''; return quiet ? null : toast(`Pas de version ${label} de cette carte dans le catalogue.`, true); }
  setScanLang(lang); remember(list);
  let best = list.find(x => x.same_num) || (list.length === 1 ? list[0] : null), shown = list;
  // plusieurs versions dans cette langue : la photo désigne la bonne (même dessin)
  if (!best && scanState.cv) { try { const r = await rank(list.map(x => ({ ...x, score: 0 })), scanState.cv, lang); shown = r.list; if (r.list[0]?.sim >= .6 && (r.list[0].sim - (r.list[1]?.sim ?? -1)) >= .05) best = r.list[0]; } catch { } }
  scanState.list = [...shown, ...(scanState.list || []).filter(x => !shown.some(v => v.id === x.id))];
  if (best) { $('#scs').textContent = ''; return showScan(best); }
  showRanked({ list: shown, sure: false, how: scanState.how });
  $('#scs').innerHTML = `Versions <b>${esc(label)}</b> de cette carte : touche la bonne (le num\u00e9ro change d'une langue \u00e0 l'autre).`;
}
async function toLang(c, lang) {
  if (!c || c.lang === lang) return c;
  const v = (await langVersions(c)).find(x => x.lang === lang);
  if (v) remember([v]);
  return v || c;
}
const langChips = (c, attr) => ALL_LANGS.map(l => `<button type="button" class="chip lg${c.lang === l ? ' on' : ''}" data-${attr}="${l}" aria-pressed="${c.lang === l}">${lcode(l)}</button>`).join('');
// Prévenir quand un travail long se termine alors que l'appli est en arrière-plan
async function notifyDone(title, body) {
  try { navigator.vibrate?.([120, 60, 120]); } catch { }
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg?.showNotification) reg.showNotification(title, { body, icon: '/img/favicon.png', badge: '/img/favicon.png', tag: 'scan' }); else new Notification(title, { body });
  } catch { }
}
async function scanPage(file) {
  // on demande une seule fois le droit de prévenir (refus = on n'insiste pas)
  try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch { }
  const [cols, rows] = pageFmt().split('x').map(Number), page = await splitPage(file, cols, rows);
  const res = Array.from({ length: page.n }, () => ({ st: 'wait' }));
  scanState.page = res;
  const draw = () => {
    const n = res.filter(r => r.on && r.pick).length;
    $('#scr').innerHTML = `<div class="langsw" id="pglang"><span class="small mut">Langue de la page :</span>${ALL_LANGS.map(l => `<button type="button" class="chip lg${wantLang() === l ? ' on' : ''}" data-pl="${l}" aria-pressed="${wantLang() === l}">${lcode(l)}</button>`).join('')}</div>
      <div class="pagegrid" style="--cols:${cols}">${res.map((r, i) => `<button type="button" class="pcell ${r.st}${r.on ? ' on' : ''}" data-pc="${i}">${r.pick ? img(r.pick) + ownBadge(r.pick) + (r.pick.aiPick ? '<b class="aim" title="Choix de l\'IA">🤖</b>' : '') : `<span>${{ wait: '…', blank: 'vide', none: '✖', run: '🔎' }[r.st] || '?'}</span>`}${r.st === 'unsure' ? '<i>?</i>' : r.on ? '<i>✓</i>' : ''}${r.ms ? `<small class="ms">${secs(r.ms)}</small>` : ''}</button>`).join('')}</div>
      <div id="pcpick"></div><button type="button" class="btn" id="pcadd" ${n ? '' : 'disabled'}>➕ Ajouter ${n} carte${n > 1 ? 's' : ''} au classeur</button>`;
    $('#pcadd').onclick = async () => { const m = {}; res.forEach(r => { if (r.on && r.pick) m[r.pick.id] = (m[r.pick.id] || 0) + 1; }); await addMany(m); toast(`${n} carte${n > 1 ? 's' : ''} ajoutée${n > 1 ? 's' : ''} au classeur`); $('#scr').innerHTML = '<p class="okline">✅ Page ajoutée ! Photographie la suivante.</p>'; };
  };
  // changer la langue de toute la page d'un coup
  const switchAll = async lang => {
    setScanLang(lang); $('#scs').textContent = 'Changement de langue…';
    for (const r of res) if (r.pick) { const v = await toLang(r.pick, lang);
      if (v !== r.pick) { r.pick = v; if (!r.list.some(x => x.id === v.id)) r.list.unshift(v); } }
    $('#scs').textContent = `Langue : ${lang === 'ja' ? 'japonais' : LANGS[lang]}.`; draw();
  };
  // choix d'une case : la bonne carte, et la bonne langue sans re-scanner
  const cellPick = async i => {
    const r = res[i]; if (!r.list?.length && !r.jpeg) return;
    r.list ||= [];
    const vs = r.pick ? await langVersions(r.pick) : [];
    const read = aiRead(r.how), aiP = r.list.find(c => c.aiPick), shown = aiP ? [aiP, ...r.list.filter(c => c !== aiP)] : r.list;
    // la lecture de l'IA est toujours une case : sa carte (badge « Choix de l'IA »), sinon une case qui la cherche
    const askBtn = !read && r.jpeg ? `<button type="button" class="btn sm ghost" data-pai="ask">\u{1F916} Pas la bonne ? Demander à l'IA pour cette case</button>` : '';
    $('#pcpick').innerHTML = `<p class="small" style="margin:8px 0 4px"><b>Case ${i + 1}</b> : laquelle ?</p>${askBtn}
      <div class="alts">${read && !aiP ? aiTile(r.how, 'data-pai="take"') : ''}${shown.slice(0, 8).map(c => `<button type="button" data-pp="${r.list.indexOf(c)}"${aiCls(c)}>${aiBadge(c)}${img(c)}<small>${flag(c.lang)} ${esc(nm(c))}<br>${esc(c.local_id)}</small></button>`).join('')}<button type="button" data-pp="-1"><small>Ne pas ajouter</small></button></div>
      ${r.pick ? `<div class="langsw"><span class="small mut">Langue de cette carte :</span>${ALL_LANGS.map(l => {
        const v = r.pick.lang === l ? r.pick : vs.find(x => x.lang === l);
        return v ? `<button type="button" class="chip lg${v.id === r.pick.id ? ' on' : ''}" data-pcl="${esc(l)}" aria-pressed="${v.id === r.pick.id}">${lcode(l)}${S.coll[v.id] ? ` <small>✓${S.coll[v.id]}</small>` : ''}</button>`
          : `<button type="button" class="chip lg off" data-pxl="${esc(l)}" title="Chercher la version ${esc(LANGS[l] || l)} de cette carte">${lcode(l)}</button>`;
      }).join('')}</div>` : ''}`;
    $('#pcpick').onclick = async ev => {
      // l'IA : soit on prend ce qu'elle a lu, soit on lui fait lire cette case maintenant
      const ab = ev.target.closest('[data-pai]');
      if (ab) { ev.stopPropagation(); ab.disabled = true;
        let rd = read, srv = [];
        if (!rd) { ab.textContent = '\u{1F916} L’IA lit la case…';
          try { const bmp = await createImageBitmap(r.jpeg), c = Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
            c.getContext('2d').drawImage(bmp, 0, 0); bmp.close?.(); const ai = await identifyAI(c); freeCanvas(c);
            if (ai?.read && ai.read.is_card !== false) { rd = ai.read; srv = ai.cards || []; r.how = { t: 'ai', read: rd, model: ai.model }; } } catch { } }
        if (!rd) { ab.disabled = false; ab.textContent = '\u{1F916} Réessayer avec l’IA'; return toast(S.aiErr || 'L’IA n’a pas pu lire cette case', true); }
        const { list } = r.how.widened ? { list: [] } : await aiCandidates(rd); r.how.widened = true;
        r.list = aiSort([...srv, ...list, ...r.list].filter((c, k, a) => a.findIndex(y => y.id === c.id) === k), rd);
        const hit = r.list.find(c => c.aiPick);
        if (hit) { r.pick = hit; r.on = true; r.st = 'sure'; }
        else toast(r.list.some(c => c.aiName) ? `« ${rd.name || rd.name_en} » n° ${rd.number || '?'} n’est pas au catalogue : les cartes à ce nom sont en premier.` : `Rien au catalogue pour « ${rd.name || rd.name_en || '?'} »`, !r.list.some(c => c.aiName));
        draw(); return cellPick(i); }
      // langue absente de cette illustration : on va la chercher par le nom (numérotation différente)
      const x = ev.target.closest('[data-pxl]');
      if (x) { ev.stopPropagation(); const lg = x.dataset.pxl, label = LANGS[lg] || lg;
        $('#scs').textContent = `Recherche de la version ${label}…`;
        const { data } = await sb.rpc('card_in_lang', { p_card: r.pick.id, p_lang: lg }).then(r => r, () => ({}));
        const got = data || []; $('#scs').textContent = '';
        if (!got.length) return toast(`Pas de version ${label} de cette carte au catalogue.`, true);
        remember(got); setScanLang(lg);
        r.list = [...got, ...r.list.filter(y => !got.some(g => g.id === y.id))];
        // la première est la série sortie à la date la plus proche : choisie d'office, les autres restent proposées
        r.pick = got.find(g => g.same_num) || got[0]; r.on = true; r.st = 'sure';
        if (got.length > 1) toast(`${got.length} versions ${label} : vérifie que c'est la bonne, les autres sont au-dessus.`);
        draw(); return cellPick(i); }
      const l = ev.target.closest('[data-pcl]');
      if (l) { ev.stopPropagation(); r.pick = await toLang(r.pick, l.dataset.pcl); r.on = true; r.st = 'sure';
        if (!r.list.some(x => x.id === r.pick.id)) r.list.unshift(r.pick); draw(); cellPick(i); return; }
      const p = ev.target.closest('[data-pp]'); if (!p) return; ev.stopPropagation();
      const j = +p.dataset.pp;
      if (j >= 0) { r.pick = r.list[j]; r.on = true; r.st = 'sure'; } else r.on = false;
      draw(); if (j >= 0) cellPick(i);
    };
  };
  $('#scr').onclick = e => {
    const l = e.target.closest('[data-pl]'); if (l) return switchAll(l.dataset.pl);
    const b = e.target.closest('[data-pc]'); if (b) cellPick(+b.dataset.pc);
  };
  draw();
  // 3 cases à la fois : pendant qu'une attend l'IA, les suivantes avancent.
  // Une seule case existe à la fois par fil : on la libère tout de suite (mémoire des téléphones).
  const t0 = performance.now(), todo = [...Array(page.n).keys()].filter(i => { if (isBlank(page.peek(i))) { res[i].st = 'blank'; return false; } return true; });
  let done = 0, next = 0;
  const tick = () => { const s = $('#scs'); if (s) s.textContent = `Lecture des cases… ${done}/${todo.length} (${secs(performance.now() - t0)})`; };
  draw(); tick();
  const worker = async () => {
    while (next < todo.length) {
      const i = todo[next++];
      if (scanState.page !== res || !$('#scr')) return;
      res[i].st = 'run'; draw();
      const cv = page.cell(i);
      try {
        const r = await identify(cv, SCAN_BUDGET);
        Object.assign(res[i], { list: r.list, pick: r.list[0] || null, st: !r.list.length ? 'none' : r.sure ? 'sure' : 'unsure', on: r.sure, ms: r.how?.ms, how: r.how });
        try { res[i].jpeg = await new Promise(ok => (cv.raw || cv).toBlob(ok, 'image/jpeg', .85)); } catch { }
        if (res[i].pick && !res[i].pick.aiPick) { const v = await toLang(res[i].pick, wantLang());
          if (v !== res[i].pick) { res[i].pick = v; if (!res[i].list.some(x => x.id === v.id)) res[i].list.unshift(v); } }
      } catch (e) { res[i].st = 'none'; if (/mémoire|memory|allocation/i.test(e?.message || '')) res[i].err = 'mémoire'; }
      finally { freeCanvas(cv); }
      done++; if (scanState.page !== res || !$('#scr')) return; draw(); tick();
    }
  };
  const fils = (navigator.deviceMemory || 4) < 4 ? 2 : 3; // téléphone serré : on calme le jeu
  // L'écran reste allumé pendant la lecture (sinon le téléphone se met en veille et tout s'arrête),
  // et si tu es passé sur une autre appli, une notification te prévient quand c'est fini.
  let wl = null; try { wl = await navigator.wakeLock?.request('screen'); } catch { }
  const relock = async () => { if (!document.hidden && wl?.released) try { wl = await navigator.wakeLock?.request('screen'); } catch { } };
  document.addEventListener('visibilitychange', relock);
  try { await Promise.all(Array.from({ length: fils }, worker)); }
  finally { document.removeEventListener('visibilitychange', relock); try { await wl?.release(); } catch { } }
  if (document.hidden) notifyDone(`Page lue : ${res.filter(r => r.pick).length} carte(s) reconnue(s)`, 'Reviens sur Sharing Cards pour vérifier et les ajouter au classeur.');
  page.close();
  if (scanState.page !== res || !$('#scr')) return;
  const ok = res.filter(r => r.st === 'sure').length, doubt = res.filter(r => r.st === 'unsure').length, none = res.filter(r => r.st === 'none').length;
  $('#scs').innerHTML = `${ok} carte${ok > 1 ? 's' : ''} reconnue${ok > 1 ? 's' : ''}${doubt ? `, <b>${doubt} à vérifier</b> (touche les cases « ? »)` : ''}${none ? `, ${none} non trouvée(s)` : ''} en ${secs(performance.now() - t0)}.${res.some(r => r.err === 'mémoire') ? ' <b>Mémoire courte sur cet appareil</b> : choisis un format 2×2 ou 2×3, ou photographie une demi-page.' : ''} <span class="mut">Mauvaise langue ? Touche une case, ou change la langue de toute la page en haut.</span>`;
}

async function manualSearch() {
  const v = ($('#scn').value + ' ' + $('#sct').value).match(/(\d{1,3})\D*(\d{2,3})?/), words = $('#scw').value.split(/\s+/).filter(w => w.length >= 4);
  if (!v && !words.length) return $('#scs').textContent = 'Saisis le numéro (ex. 199/165) ou le nom.';
  const { data, error } = await sb.rpc('scan_match', { p_num: v?.[1] || null, p_total: v?.[2] ? +v[2] : null, p_words: words, p_lang: S.lang });
  if (error) return $('#scs').textContent = error.message;
  if (!data.length) return $('#scs').textContent = 'Aucune carte trouvée. Vérifie le numéro.';
  showRanked(scanState.cv ? await rank(data, scanState.cv, S.lang) : { list: data, sure: data.length === 1 });
}
// ce que l'IA a lu, en clair : nom (et nom anglais), numéro, langue
const aiLabel = r => `${esc(r.name || r.name_en || '?')}${r.name_en && r.name && nkey(r.name_en) !== nkey(r.name) ? ` <span class="mut">(${esc(r.name_en)})</span>` : ''}${r.number ? ` · ${esc(r.number)}${r.total ? '/' + esc(r.total) : ''}` : ''}${r.language ? ` · ${esc(lcode(String(r.language).toLowerCase()))}` : ''}`;
// comment la carte a été reconnue : affiché sur chaque résultat. La lecture de l'IA est un bouton.
const howLine = (h, c) => {
  if (!h) return '';
  const r = aiRead(h), err = h.aiErr ? ` <span class="err">· ⚠️ ${esc(h.aiErr)}</span>` : '', t = h.ms ? ` <span class="mut">· ${secs(h.ms)}</span>` : '';
  if (r && (h.t === 'ai' || h.t === 'stop')) return `<button type="button" class="small readline ailine" data-aiw>🤖 <b>Lu par l'IA</b>${h.model ? ` (${esc(String(h.model).split('/').pop())})` : ''} : ${aiLabel(r)}${r.set_name_en ? ` · ${esc(r.set_name_en)}` : ''}${t} ${c && isExact(c, r) ? '<u>✓ choisie</u>' : '<u>Choisir</u>'}</button>`;
  if (h.t === 'stop') return `<p class="small mut readline">⏱️ <b>Abandon au bout de ${secs(h.ms || SCAN_BUDGET)}</b>${err}</p>`;
  if (h.t === 'vis') return `<p class="small mut readline">🖼️ <b>Reconnue par le dessin</b> (ressemblance ${Math.round(h.s * 100)} %)${t}${err}</p>`;
  return `<p class="small mut readline">🔢 <b>Reconnue par le numéro lu</b>${t}${err}</p>`;
};
// Le choix de l'IA est TOUJOURS proposé (l'IA a souvent raison) :
// - sa carte exacte (nom + numéro + langue) passe en tête avec le badge « Choix de l'IA » ;
// - sinon une case « Choix de l'IA » montre sa lecture et va chercher la carte.
const aiBadge = c => c?.aiPick ? '<span class="aibadge">🤖 Choix de l\'IA</span>' : '';
const aiCls = c => c?.aiPick ? ' class="aichoice"' : '';
const aiTile = (h, attr) => { const r = aiRead(h); return r ? `<button type="button" class="aitile" ${attr}><b>🤖 Choix de l'IA</b><small>${aiLabel(r)}</small><em>${h.widened ? 'Absente du catalogue · toucher pour chercher' : 'Toucher pour la prendre'}</em></button>` : ''; };
const aiTake = (h, c) => { const r = aiRead(h); return r && !(c && isExact(c, r)) ? `<button type="button" class="btn sm aipick" data-aiw>\u{1F916} Prendre la carte lue par l'IA : <b>${aiLabel(r)}</b></button>` : ''; };
// Tout ce que l'IA a lu (nom, numéro, langue) -> les cartes du catalogue qui y correspondent.
// hit : même nom, même numéro, même langue. Un numéro seul ne suffit pas (030 existe dans dix séries).
async function aiCandidates(r = {}) {
  const name = String(r.name_en || r.name || '').trim(), words = name.split(/\s+/).filter(w => w.length >= 4);
  const got = new Map(), add = d => { for (const c of d || []) if (!got.has(c.id)) got.set(c.id, c); };
  const lang = String(r.language || '').toLowerCase() || S.lang, num = r.number ? String(r.number).replace(/\s/g, '') : null, rr = { ...r, language: lang };
  if (num) add((await sb.rpc('scan_match', { p_num: num, p_total: /^\d+$/.test(String(r.total || '')) ? +r.total : null, p_words: words, p_lang: lang }).then(x => x, () => ({}))).data);
  if (words.length) add((await sb.rpc('scan_match', { p_num: null, p_total: null, p_words: words, p_lang: lang }).then(x => x, () => ({}))).data);
  for (const q of [...new Set([r.name, r.name_en].map(x => String(x || '').trim()).filter(x => x.length >= 2))]) {
    if (got.size >= 40) break;
    const { data } = await sb.rpc('search_cards', { p_q: q, p_lang: null }).then(x => x, () => ({}));
    add((data || []).map(c => ({ ...c, set_name: setName(S.sets.find(x => x.id === c.set_id)) || '' })));
  }
  let list = aiSort([...got.values()], rr);
  // même nom et même numéro trouvés dans une autre langue seulement : on va chercher la version dans la langue lue
  if (num && !list.some(c => c.aiPick)) { const o = list.find(c => c.aiName && isExact({ ...c, lang }, rr));
    if (o) { const { data } = await sb.rpc('card_in_lang', { p_card: o.id, p_lang: lang }).then(x => x, () => ({}));
      if (data?.length) list = aiSort([...data, ...list.filter(c => !data.some(d => d.id === c.id))], rr); } }
  remember(list);
  return { list, hit: list.find(c => c.aiPick) || null, name };
}
// toucher le choix de l'IA : sa carte si elle existe, sinon les cartes à son nom et la recherche pré-remplie
async function takeAI() {
  const h = scanState.how, r = aiRead(h); if (!r) return;
  let list = scanState.list || [], p = list.find(c => c.aiPick);
  if (!p && !h.widened) {
    $('#scr').querySelectorAll('[data-aiw]').forEach(b => { b.disabled = true; });
    const w = await aiCandidates(r); h.widened = true;
    list = aiSort([...w.list, ...list.filter(c => !w.list.some(g => g.id === c.id))], r); p = list.find(c => c.aiPick);
  }
  if (p) { scanState.list = list; scanState.autoLang = true; return showScan(p); }
  showRanked({ list, sure: false, how: h });
  const q = String(r.name_en || r.name || '').trim(); $('#scw').value = q; $('#scman').open = true;
  $('#scs').innerHTML = `🤖 L'IA a lu « <b>${esc(r.name || q)}</b> »${r.number ? ` n° ${esc(r.number)}${r.total ? '/' + esc(r.total) : ''}` : ''} : cette carte n'est pas au catalogue. ${list.some(c => c.aiName) ? 'Les cartes à ce nom sont en premier : touche la bonne, ou corrige' : 'Corrige'} la recherche ci-dessous.`;
}
const askAI = h => h && !aiRead(h) && scanState.cv ? `<button type="button" class="btn sm ghost" id="askai">🤖 Pas la bonne ? Demander à l'IA</button>` : '';
async function runAskAI() {
  const b = $('#askai'); if (b) { b.disabled = true; b.textContent = '🤖 L\'IA lit la carte… (quelques secondes)'; }
  const ai = await identifyAI(scanState.cv);
  if (ai?.read && ai.read.is_card !== false) {
    const w = await aiCandidates(ai.read);
    const all = aiSort([...(ai.cards || []), ...w.list, ...(scanState.list || [])].filter((c, k, a) => a.findIndex(y => y.id === c.id) === k), ai.read);
    scanState.how = { t: 'ai', read: ai.read, model: ai.model, widened: true };
    const p = all.find(c => c.aiPick);
    if (p) { scanState.list = all; scanState.autoLang = true; return showScan(p); }
    return showRanked({ list: all, sure: false, how: scanState.how });
  }
  if (b) { b.disabled = false; b.textContent = '🤖 Réessayer avec l\'IA'; }
  toast(ai?.read?.is_card === false ? 'L\'IA ne voit pas de carte sur la photo' : S.aiErr || 'L\'IA n\'a pas trouvé cette carte', true);
}
function showRanked({ list, sure, how }) {
  remember(list); scanState.list = list; scanState.how = how; scanState.autoLang = false;
  if (sure) return showScan(list[0]);
  { const et = energyType(list[0]); if (et && list.slice(0, 3).every(c => energyType(c) === et)) return showScan(list.find(c => c.aiPick && !c.alt) || list[0]); } // énergie : on choisit l'édition à l'écran
  const r = aiRead(how), pick = list.find(c => c.aiPick), shown = pick ? [pick, ...list.filter(c => c !== pick)] : list;
  $('#scs').textContent = list.length > 1 ? 'Plusieurs cartes possibles : touche la bonne.' : r && !list.length ? 'Seule l\'IA a lu cette carte : touche sa case.' : '';
  $('#scr').innerHTML = howLine(how) + `<div class="alts big">${r && !pick ? aiTile(how, 'data-aiw') : ''}${shown.map(c => c.alt ? '' : `<button type="button" data-alt="${list.indexOf(c)}"${aiCls(c)}>${aiBadge(c)}${img(c)}${ownBadge(c)}<small>${flag(c.lang)} ${esc(nm(c))}<br>${esc(c.set_name)} · ${esc(c.local_id)}</small></button>`).join('')}</div>` + askAI(how);
  $('#scr').onclick = e => { if (e.target.closest('#askai')) return runAskAI(); if (e.target.closest('[data-aiw]')) return takeAI();
    const b = e.target.closest('[data-alt]'); if (b) showScan(list[+b.dataset.alt]); };
}
const artKey = id => id.replace(/^[a-z]{2}(?:-[a-z]{2})?:/, ''), langCache = new Map();
// Toutes les langues, toujours : celles qui n'existent pas au catalogue restent visibles mais inactives.
function langChipsAll(c, vs, attr = 'tw') {
  const have = new Map((vs || []).map(v => [v.lang, v]));
  return `<div class="langsw"><span class="small mut">Langue :</span>${ALL_LANGS.map(l => {
    const v = have.get(l), on = v && v.id === c.id;
    return v ? `<button type="button" class="chip lg${on ? ' on' : ''}" data-${attr}="${esc(v.id)}" aria-pressed="${!!on}" title="${esc(LANGS[l] || l)}">${lcode(l)}${S.coll[v.id] ? ` <small>✓${S.coll[v.id]}</small>` : ''}</button>`
      : `<button type="button" class="chip lg off" data-xl="${l}" title="Chercher la version ${esc(LANGS[l] || l)} de cette carte">${lcode(l)}</button>`;
  }).join('')}</div>`;
}
// exemplaires déjà dans le classeur, toutes langues de la même carte : [{ lang, q }]
const owned = c => c ? ALL_LANGS.map(l => ({ lang: l, q: S.coll[`${l}:${artKey(c.id)}`] || 0 })).filter(x => x.q) : [];
const ownedLine = c => { const o = owned(c); return o.length ? `<p class="owned">📒 Tu l'as déjà : ${o.map(x => `<b>×${x.q}</b> ${flag(x.lang)}`).join(' · ')}</p>` : ''; };
const ownBadge = c => { const q = S.coll[c?.id] || 0, o = owned(c); return q ? `<span class="own">×${q}</span>` : o.length ? `<span class="own alt">✓ ${o.map(x => lcode(x.lang)).join(' ')}</span>` : ''; };
// dernière langue choisie au scan : proposée en premier ensuite
let scanLang = null; try { scanLang = localStorage.getItem('sc_lang'); } catch { }
const setScanLang = l => { scanLang = l; try { localStorage.setItem('sc_lang', l); } catch { } };
// toutes les langues d'une même carte (même illustration, même numéro) : pour corriger la langue proposée
async function langVersions(c) {
  const k = artKey(c.id);
  if (!langCache.has(k)) langCache.set(k, (async () => {
    const { data } = await sb.from('cards').select('id,name,name_fr,lang,local_id,image,image_url,price_eur,tcg_id,rarity,set_id,set:sets(name,name_fr)').in('id', ALL_LANGS.map(l => `${l}:${k}`));
    return (data || []).map(x => ({ ...x, set_name: x.set?.name_fr || x.set?.name || '', alt: true }));
  })().catch(() => []));
  return langCache.get(k);
}
// Énergies de base : même dessin d'une série à l'autre ; seuls le symbole de série, le n° et le style changent.
const EN_TYPES = { grass: 'grass|plante|pflanzen?|planta|erba|草|풀', fire: 'fire|feu|feuer|fuego|fuoco|fogo|炎|불꽃|火', water: 'water|eau|wasser|agua|acqua|水|물',
  lightning: 'lightning|electrique|electrik|elektro|rayo|lampo|eletrica|elettro|raio|雷|번개', psychic: 'psychic|psy|psycho|psiquica|psiquico|psico|psiche|超|초',
  fighting: 'fighting|combat|kampf|lucha|lotta|luta|combattimento|闘|격투|鬥|斗', darkness: 'darkness|dark|obscurite|finsternis|oscura|oscuridad|oscurita|escuridao|noturna|悪|악|惡|恶',
  metal: 'metal|metall|metallo|metalica|鋼|강철|钢', fairy: 'fairy|fee|feen|hada|folletto|fada|フェアリー|페어리|妖精' };
const EN_RX = Object.entries(EN_TYPES).map(([k, w]) => [k, new RegExp(`^(?:(?:basic |basis-?)?(?:${w})[- ]?(?:energy|energie)(?: de base)?|(?:energie|energia) (?:de |di )?(?:tipo )?(?:${w})(?: de base| basica| di base)?|(?:基本)?(?:${w})(?:エネルギー|能量)|(?:기본 ?)?(?:${w}) ?에너지)$`)]);
function energyType(c) {
  const n = String(c?.name || '').replace(/[【】]/g, '').replace(/\s*[(*].*$/, '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase();
  if (!n || n.length > 32) return null;
  for (const [k, rx] of EN_RX) if (rx.test(n)) return k;
  return null;
}
const EN_LBL = { grass: 'Plante', fire: 'Feu', water: 'Eau', lightning: 'Électrique', psychic: 'Psy', fighting: 'Combat', darkness: 'Obscurité', metal: 'Métal', fairy: 'Fée' };
async function energyPicker(c) {
  const t = energyType(c), host = $('#scr'); if (!t || !host) return;
  const box = document.createElement('div'); box.className = 'panel energypick'; box.id = 'enpick';
  box.innerHTML = `<p class="small mut" style="margin:0">⚡ Énergie ${EN_LBL[t]} : je cherche toutes les éditions…</p>`; host.appendChild(box);
  let { data } = await sb.rpc('energy_versions', { p_type: t, p_lang: c.lang });
  if (!data?.length && c.lang !== 'en') ({ data } = await sb.rpc('energy_versions', { p_type: t, p_lang: 'en' }));
  if (!box.isConnected || scanState.shown !== c) return;
  const vs = (data || []).map(x => ({ ...x, set_name: x.set_name || '' })); remember(vs);
  if (!vs.length) return box.remove();
  // version sans image : on montre celle d'une autre langue (même série, même numéro), juste pour comparer
  const miss = vs.filter(x => !artUrl(x)), look = new Map();
  if (miss.length) { const { data: o } = await sb.from('cards').select('id,image,image_url').in('id', miss.flatMap(x => ['en', 'fr', 'de'].map(l => `${l}:${artKey(x.id)}`)));
    for (const y of o || []) if (artUrl(y) && !look.has(artKey(y.id))) look.set(artKey(y.id), y); }
  if (!box.isConnected || scanState.shown !== c) return;
  const pic = x => artUrl(x) ? img(x) : look.has(artKey(x.id)) ? img({ ...x, image: look.get(artKey(x.id)).image, image_url: look.get(artKey(x.id)).image_url }) : img(x);
  const yr = d => d ? String(d).slice(0, 4) : '';
  box.innerHTML = `<p class="small" style="margin:0 0 6px">⚡ <b>Énergie ${EN_LBL[t]} : ${vs.length} éditions se ressemblent.</b> Regarde <b>en bas de ta carte</b> le petit symbole de série et le numéro, puis touche la même :</p>
    <div class="alts enalts">${vs.map(x => `<button type="button" data-en="${esc(x.id)}"${x.id === c.id ? ' class="on"' : ''}>${pic(x)}<small>${x.set_symbol ? `<img class="esym" src="${esc(x.set_symbol)}.webp" alt="" loading="lazy" onerror="this.remove()">` : ''}${esc(String(x.set_name).slice(0, 22))}<br>n° ${esc(x.local_id)}${yr(x.released) ? ' · ' + yr(x.released) : ''}</small></button>`).join('')}</div>`;
  box.onclick = e => { const b = e.target.closest('[data-en]'); if (!b) return; e.stopPropagation(); const x = vs.find(v => v.id === b.dataset.en);
    const list = scanState.list || []; if (!list.some(y => y.id === x.id)) list.push(x); scanState.list = list; scanState.autoLang = true; showScan(x); $('#scr')?.scrollIntoView({ behavior: 'smooth' }); };
}
// Carte sans visuel : le membre désigne, parmi les propositions, l'image qui va avec.
// Le choix est enregistré pour tout le monde (et pour les autres langues de la même illustration).
// même Pokémon / même carte (pour ne pas proposer l'image d'une autre carte reconnue plus tôt)
const sameCard = (a, b) => !!a && !!b && ((a.name_fr && a.name_fr === b.name_fr) || a.name === b.name || artKey(a.id) === artKey(b.id));
// Carte sans image : on montre celle de la version reconnue (même dessin) avec UN bouton « c'est le même dessin ».
async function artPicker(c, list, mount, origin) {
  const host = mount || $('#scr'); if (!host || artUrl(c)) return;
  $('#artpick', host)?.remove();
  const box = document.createElement('div'); box.className = 'artpick panel'; box.id = 'artpick';
  box.innerHTML = '<p class="small mut" style="margin:0">🖼️ Pas encore d\'image pour cette version : je cherche le même dessin…</p>';
  host.appendChild(box);
  const [ref, langs, byName] = await Promise.all([
    origin && artUrl(origin) && origin.id !== c.id && (sameCard(origin, c) || !c.name_fr) ? origin : cardRef(c).then(r => r?.img || null, () => null),
    langVersions(c).catch(() => []),
    sb.rpc('search_cards', { p_q: (c.name_fr || c.name || '').slice(0, 40), p_lang: null }).then(r => r.data || [], () => [])]);
  remember(byName);
  const seen = new Set(ref ? [artUrl(ref)] : []), opts = [...langs, ...(list || []), ...byName]
    .filter(x => x.id !== c.id && artUrl(x) && (!c.name_fr || sameCard(x, c)) && !seen.has(artUrl(x)) && seen.add(artUrl(x))).slice(0, 18);
  if (!box.isConnected) return;
  const grid = opts.length ? `<div class="artopts">${opts.map(x => `<button type="button" data-artfrom="${esc(x.id)}" data-ask="1"><img src="${artUrl(x)}" alt="" loading="lazy"><small>${flag(x.lang)} ${esc(x.local_id)}${x.set_name ? '<br>' + esc(String(x.set_name).slice(0, 18)) : ''}</small></button>`).join('')}</div>` : '';
  box.innerHTML = ref
    ? `<p class="small" style="margin:0 0 8px">🖼️ <b>Pas encore d'image pour la version ${lcode(c.lang)}.</b> L'image affichée est celle de la version ${lcode(ref.lang)}${ref.set_name ? ' (' + esc(ref.set_name) + ')' : ''}.</p>
       <button type="button" class="btn" data-artfrom="${esc(ref.id)}">✔ Même dessin : utiliser cette image</button>
       ${grid ? `<details style="margin-top:8px"><summary class="small">Non, choisir une autre image (${opts.length})</summary>${grid}</details>` : ''}`
    : grid ? `<p class="small" style="margin:0 0 6px">🖼️ <b>Pas encore d'image pour cette carte.</b> Touche la version qui a <b>le même dessin</b> :</p>${grid}`
    : `<p class="small mut" style="margin:0">🖼️ Pas encore d'image pour cette carte, et aucune autre version avec image.</p>`;
  if (ref && !mount) { const im = $('#scr .sr-img'); if (im && !im.querySelector('img')) im.innerHTML = `<img class="cimg" src="${artUrl(ref, true)}" alt="">`; }
  box.onclick = async e => {
    const b = e.target.closest('[data-artfrom]'); if (!b) return; e.stopPropagation();
    if (!S.user) return toast('Connecte-toi pour associer une image.', true);
    const x = b.dataset.artfrom === ref?.id ? ref : opts.find(o => o.id === b.dataset.artfrom);
    if (b.dataset.ask && !confirm(`Utiliser l'image de « ${nm(x)} · ${x.local_id} » pour « ${nm(c)} » n° ${c.local_id} ?\n\nVérifie que c'est bien le même dessin : elle sera visible par tous.`)) return;
    b.disabled = true;
    const { data, error } = await sb.rpc('art_confirm', { p_card: c.id, p_from: x.id });
    if (error) { b.disabled = false; return toast(error.message, true); }
    c.image_url = artUrl(x, true); remember([c]);
    toast(data > 1 ? `Merci ! Image ajoutée à ${data} versions de cette carte.` : 'Merci ! Image ajoutée.');
    if (mount) { box.remove(); const a = mount.closest('.cardinfo')?.querySelector('.cardinfo-art'); if (a) a.innerHTML = img(c, true); } else showScan(c);
  };
}
function showScan(c) {
  scanState.shown = c; scanState.qty = scanState.qty || 1;
  const add = scanState.intent === 'add', list = scanState.list || [], seenArt = new Set([artKey(c.id)]);
  const others = list.filter(x => !x.alt && !seenArt.has(artKey(x.id)) && seenArt.add(artKey(x.id)));
  const bAdd = `<div class="qtyrow"><button type="button" class="btn sm ghost" data-q="-1" aria-label="Moins">−</button><b id="sq">${scanState.qty}</b><button type="button" class="btn sm ghost" data-q="1" aria-label="Plus">+</button><button type="button" class="btn${add ? '' : ' ghost'}" id="sadd">${S.coll[c.id] ? '➕ En ajouter un de plus' : '➕ Ajouter au classeur'}</button></div>`;
  const bAuth = `<button type="button" class="btn${add ? ' ghost' : ''}" id="sauth">🔍 ${add ? 'Faire aussi le contrôle visuel' : 'Lancer le contrôle avec cette photo'}</button>`;
  $('#scs').textContent = '';
  $('#scr').innerHTML = `<div class="scanres panel"><div class="sr-img">${img(c, true)}</div><div class="sr-txt">
    <p class="small" style="margin:0"><span class="pill p-NM">✓ Carte reconnue</span></p>
    <h3>${flag(c.lang)} ${esc(nm(c))}</h3><div class="langsw" id="langsw"></div>${ownedLine(c)}${howLine(scanState.how, c)}<p class="small mut">${esc(c.set_name)} · n° ${esc(c.local_id)} · cote <button type="button" class="cote" data-cote="${c.id}">${eur(c.price_eur)}${trend(c)} 📈</button></p>
    </div><div class="sr-acts"><p class="small" style="margin:0"><b>C'est bien elle ?</b></p>${add ? bAdd + bAuth : bAuth + bAdd}${askAI(scanState.how)}${aiTake(scanState.how, c)}
    <p class="small" style="margin:6px 0 0">${wishStar(c.id)} ${S.wish.has(c.id) ? 'Dans ta liste de souhaits' : 'La chercher : ajouter à mes souhaits'}</p></div></div>
    ${others.length && !energyType(c) ? `<details class="small"><summary>Pas la bonne ? (${others.length} autres)</summary><div class="alts">${others.map(x => `<button type="button" data-tw="${x.id}">${img(x)}<small>${flag(x.lang)} ${esc(nm(x))}<br>${esc(x.set_name)} · ${esc(x.local_id)}</small></button>`).join('')}</div></details>` : ''}`;
  if (energyType(c)) energyPicker(c);
  if (artUrl(c) && !sameCard(scanState.origin, c)) scanState.origin = c;
  else if (!artUrl(c) && scanState.origin && c.name_fr && !sameCard(scanState.origin, c)) scanState.origin = null;
  if (!artUrl(c)) artPicker(c, list, null, scanState.origin);
  if (!artUrl(c)) cardRef(c).then(r => {
    const b = $('#scr .sr-img'); if (!b || scanState.shown !== c) return;
    if (!artUrl(c) && scanState.origin && scanState.origin.id !== c.id) r = { ...r, img: scanState.origin };
    b.innerHTML = r?.img
      ? `<img class="cimg" src="${artUrl(r.img, true)}" alt="${esc(nm(c))}"><p class="small mut" style="margin:4px 0 0">Visuel de la version ${lcode(r.img.lang)} : la base communautaire n'a pas encore l'image de cette version.</p>`
      : `<div class="ph"><span>${esc(nm(c))}</span></div><p class="small mut" style="margin:4px 0 0">Visuel non disponible dans la base (fréquent pour les éditions japonaises).</p>`;
  });
  langVersions(c).then(vs => {
    if (scanState.shown !== c || !$('#langsw')) return;
    for (const v of vs) if (!list.some(x => x.id === v.id)) list.push(v);
    remember(vs); scanState.list = list;
    // bonne langue d'office : celle lue par l'IA, sinon la dernière choisie, sinon celle du classeur
    if (!scanState.autoLang) { scanState.autoLang = true; const h = scanState.how, want = aiRead(h)?.language || scanLang || S.lang, v = vs.find(x => x.lang === want);
      if (v && v.id !== c.id) return showScan(list.find(x => x.id === v.id) || v);
      // l'IA a lu une autre langue que celle proposée, et cette langue n'est pas rattachée au même dessin :
      // on va la chercher par le nom (séries japonaises, coréennes, chinoises : numéros différents)
      const read = String(aiRead(h)?.language || '').toLowerCase();
      if (!v && read && read !== c.lang && ALL_LANGS.includes(read)) return pickLang(c, read, true); }
    $('#langsw').innerHTML = langChipsAll(c, [c, ...vs.filter(v => v.id !== c.id)]);
  });
  $('#scr').onclick = async e => {
    if (e.target.closest('#askai')) return runAskAI();
    if (e.target.closest('[data-aiw]')) return takeAI();
    const x = e.target.closest('[data-xl]'); if (x) return pickLang(c, x.dataset.xl);
    const t = e.target.closest('[data-tw],[data-q],#sadd,#sauth'); if (!t) return;
    if (t.dataset.tw) { const v = list.find(x => x.id === t.dataset.tw); if (t.closest('#langsw')) setScanLang(v.lang); return showScan(v); }
    if (t.dataset.q) { scanState.qty = Math.max(1, Math.min(20, scanState.qty + +t.dataset.q)); $('#sq').textContent = scanState.qty; return; }
    if (t.id === 'sadd') { const had = S.coll[c.id] || 0; await setQty(c.id, had + scanState.qty); Game.track('add'); checkUnlock(); if (S.bySet[c.set_id]) S.bySet[c.set_id] = null; setScanLang(c.lang);
      toast(had ? `${nm(c)} : tu en as maintenant ×${S.coll[c.id]}` : `${nm(c)} ajoutée au classeur`); scanState.qty = 1;
      $('#scr').insertAdjacentHTML('afterbegin', `<p class="small okline">✅ Ajoutée ! Tu peux scanner la suivante.</p>`); setTimeout(() => showScan(c), 1500); return; }
    if (t.id === 'sauth') openAuth(c, authH(), { recto: scanState.photo });
  };
}

// ---------- recherche par nom, plusieurs à la suite : « dracau, pika, bibi » ----------
const nsCache = new Map();
const nsTile = c => `<div class="nst"><span class="ns-img">${img(c)}${ownBadge(c)}</span><small>${flag(c.lang)} ${esc(nm(c))}<br><span class="mut">${esc(c.set_name)} · ${esc(c.local_id)}</span><br><button type="button" class="cote" data-cote="${esc(c.id)}">${eur(c.price_eur)}${trend(c)} 📈</button></small>
  <span class="nsq">${S.coll[c.id] ? `<button type="button" class="btn sm ghost" data-nsm="${c.id}" aria-label="Retirer un">−</button>` : ''}<button type="button" class="btn sm" data-nsp="${c.id}">+1</button></span></div>`;
async function nameSearch() {
  let lang = S.nsLang ?? S.lang, tm, seq = 0;
  modal(`<div class="form names"><h2 style="margin:0">🔎 Ajouter par nom</h2>
  <p class="small mut" style="margin:0">Tape un nom (français ou anglais), avec ou sans numéro : <b>dracau</b>, <b>pikachu 025</b>, <b>136/189</b>. Plusieurs ? Sépare par des virgules. Touche <b>+1</b> pour ajouter, l'image pour l'agrandir.</p>
  <input id="nsin" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" placeholder="dracaufeu, pikachu 025…" aria-label="Noms des cartes" value="${esc(S.nsq || '')}">
  <div class="seg" id="nslang"><button type="button" data-nl="" aria-pressed="${!lang}">Toutes</button>${ALL_LANGS.map(l => `<button type="button" data-nl="${l}" aria-pressed="${lang === l}">${lcode(l)}</button>`).join('')}</div>
  <div id="nsres" role="status"></div></div>`);
  const inp = $('#nsin'), box = $('#nsres');
  const run = async () => {
    const me = ++seq, terms = [...new Set(inp.value.split(/[,;\n]+/).map(t => t.trim()).filter(t => t.length >= 2))].slice(0, 12);
    S.nsq = inp.value; if (!terms.length) { box.innerHTML = ''; return; }
    const res = await Promise.all(terms.map(t => { const k = t.toLowerCase() + '|' + lang;
      if (!nsCache.has(k)) nsCache.set(k, sb.rpc('search_cards', { p_q: t, p_lang: lang || null }).then(r => (r.data || []).map(c => ({ ...c, set_name: setName(S.sets.find(x => x.id === c.set_id)) }))).catch(() => []));
      return nsCache.get(k); }));
    if (me !== seq || !box.isConnected) return; remember(res.flat());
    box.innerHTML = terms.map((t, i) => `<section class="nsgrp"><h4>« ${esc(t)} » <span class="small mut">${res[i].length >= 60 ? '60+ cartes : ajoute le numéro pour préciser' : `${res[i].length} carte${res[i].length > 1 ? 's' : ''}`}</span></h4>
      ${res[i].length ? `<div class="nsgrid">${res[i].map(nsTile).join('')}</div>` : '<p class="small mut">Aucune carte : vérifie l\'orthographe ou la langue.</p>'}</section>`).join('');
  };
  inp.oninput = () => { clearTimeout(tm); tm = setTimeout(run, 350); };
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(tm); run(); } };
  $('#nslang').onclick = e => { const b = e.target.closest('[data-nl]'); if (!b) return; lang = S.nsLang = b.dataset.nl;
    $('#nslang').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); run(); };
  box.onclick = async e => { const b = e.target.closest('[data-nsp],[data-nsm]'); if (!b) return;
    const id = b.dataset.nsp || b.dataset.nsm, c = S.cards[id], had = owned(c); await addMany({ [id]: b.dataset.nsp ? 1 : -1 });
    if (b.dataset.nsp) { beep(); toast(had.length ? `${nm(c)} : déjà ${had.map(x => `×${x.q} ${lcode(x.lang)}`).join(', ')} → maintenant ×${S.coll[id]} en ${lcode(c.lang)}` : `${nm(c)} ajoutée au classeur`); }
    box.querySelectorAll('.nst').forEach(t => { const x = t.querySelector('[data-nsp]'); if (x && artKey(x.dataset.nsp) === artKey(id)) t.outerHTML = nsTile(S.cards[x.dataset.nsp]); }); };
  if (inp.value) run(); inp.focus();
}

// ---------- fenêtres secondaires : carte en grand, courbe de cote ----------
function sheet(html, cls = '') {
  let z = $('#dlg2'); if (!z) { z = Object.assign(document.createElement('dialog'), { id: 'dlg2' }); z.addEventListener('close', dlgClosed); z.onclick = e => { if (e.target === z || z.classList.contains('zoom') || e.target.closest('[data-x]')) z.close(); }; document.body.append(z); }
  z.className = cls; z.innerHTML = `<button type="button" class="x" data-x aria-label="Fermer">×</button>${html}`; if (!z.open) { z.showModal(); dlgPush(); } return z;
}
// toucher une carte (fiche du scan, annonce, recherche par nom) l'affiche en plein écran
document.addEventListener('click', e => { const i = e.target.closest('.sr-img img, .split > div:first-child > img.cimg, .ns-img img'); if (!i) return;
  e.preventDefault(); e.stopPropagation(); sheet(`<img src="${i.src.replace('/low.webp', '/high.webp')}" alt="${esc(i.alt)}">`, 'zoom'); }, true);
document.addEventListener('click', e => { const b = e.target.closest('[data-cote]'); if (!b) return; e.preventDefault(); e.stopPropagation(); coteModal(S.cards[b.dataset.cote]); }, true);
// Dans le classeur, le clic ouvre la fiche ; le diaporama reste sur son bouton dédié.
document.addEventListener('click', e => { const b = e.target.closest('[data-binder-card]'); if (!b) return; e.preventDefault(); e.stopImmediatePropagation(); cardInfoModal(S.cards[b.dataset.binderCard]); }, true);
const condTable = (p, cur) => p == null ? '' : `<table class="condtab"><tbody>${Object.entries(COND).map(([k, v]) => `<tr${cur === k ? ' class="on"' : ''}><th><span class="pill p-${k}">${k}</span> ${esc(v[0])}</th><td>${eur(condPrice(p, k))}</td><td class="small mut">${esc(v[1])}</td></tr>`).join('')}</tbody></table>`;
// Carte de référence : quand la cote ou le visuel manquent (surtout en japonais), on regarde les autres langues.
async function cardRef(c) {
  if (!c || (artUrl(c) && c.price_eur != null)) return null;
  const vs = await langVersions(c).catch(() => []);
  const im = artUrl(c) ? null : vs.find(v => artUrl(v) && v.id !== c.id);
  const px = c.price_eur != null ? null : [...vs].filter(v => v.price_eur != null).sort((a, b) => (b.lang === 'en') - (a.lang === 'en'))[0];
  return im || px ? { img: im, px } : null;
}
// Échelle de rareté commune à toutes les séries : 1 (commune) à 9 (la plus rare).
const RAR = [['—', 'Rareté inconnue'], ['●', 'Commune'], ['◆', 'Peu commune'], ['★', 'Rare'], ['★H', 'Rare holo'], ['★★', 'Double rare (ex, V, GX…)'],
  ['★★U', 'Ultra rare'], ['✦', 'Illustration rare'], ['✦✦', 'Illustration spéciale / Secrète'], ['♛', 'Hyper rare / Or']];
const rarTier = rarity => {
  const r = String(rarity || '').toLowerCase();
  if (!r || r === 'none') return 0;
  if (/hyper|gold|crown|mega hyper/.test(r)) return 9;
  if (/special illustration|secret|rainbow|shiny ultra|black white/.test(r)) return 8;
  if (/illustration|trainer gallery|shiny rare|full art/.test(r)) return 7;
  if (/ultra|vmax|vstar|prime|legend|lv\.x|star/.test(r)) return 6;
  if (/double|ace spec|radiant|amazing|holo (?:rare )?(?:v|ex|gx)|rare holo (?:v|ex|gx)|classic collection/.test(r)) return 5;
  if (/holo/.test(r)) return 4;
  if (/uncommon|peu commune/.test(r)) return 2;
  if (/common|commune/.test(r)) return 1;
  return 3;
};
const rarBadge = c => { const t = rarTier(c?.rarity); return t ? `<span class="rar r${t}" title="${esc(RAR[t][1])} (indice ${t}/9)">${RAR[t][0]}</span>` : ''; };
const rarityMark = rarity => {
  const r = String(rarity || '').toLowerCase();
  if (/(common|commune)/.test(r) && !/(uncommon|peu)/.test(r)) return '●';
  if (/(uncommon|peu commune)/.test(r)) return '◆';
  return r ? '★' : '—';
};
async function cardInfoModal(c) {
  if (!c) return;
  const set = S.sets.find(s => s.id === c.set_id), total = set?.total || c.set_total || '?';
  const ref = await cardRef(c), quote = c.price_eur != null ? c : ref?.px;
  const history = quote?.tcg_id ? await priceHist(quote.tcg_id) : [], rarity = c.rarity || 'Rareté non renseignée';
  const z = sheet(`<div class="cardinfo"><div class="cardinfo-art">${img(c, true)}</div><div class="cardinfo-main">
    <p class="small mut" style="margin:0">${flag(c.lang)} ${esc(LANGS[c.lang] || c.lang || '')}</p><h2>${esc(nm(c))}</h2>${jp(c)}
    <div id="info-langs"></div>
    <div id="info-art"></div>
    <dl class="kv"><dt>Collection</dt><dd>${esc(setName(set) || c.set_name || 'Non renseignée')}</dd><dt>Numéro</dt><dd><b>${esc(c.local_id ?? c.num ?? '?')}/${esc(total)}</b></dd><dt>Rareté</dt><dd><span class="rarity-mark" aria-label="${esc(rarity)}">${rarityMark(rarity)}</span> ${esc(rarity)}</dd><dt>Illustrateur</dt><dd>${esc(c.illustrator || 'Non renseigné')}</dd></dl>
    <section class="cardinfo-price"><h3>Cote</h3>${quote ? `<p class="cotebig">${eur(quote.price_eur)}${trend(quote)}</p>${quote !== c ? `<p class="small mut">Cote indicative de la version ${flag(quote.lang)} de la même carte.</p>` : ''}<div id="info-qsrc"></div><h4>Selon l'état</h4>${condTable(quote.price_eur)}<button type="button" class="btn ghost sm" id="info-price">Voir l'historique complet</button>` : '<p class="mut">Aucune cote connue pour cette carte actuellement.</p>'}</section>
    <section class="cardinfo-history"><h3>Historique</h3>${history.length >= 2 ? `<p><b>${history.length}</b> relevés · de ${eur(Math.min(...history.map(x => +x.price)))} à ${eur(Math.max(...history.map(x => +x.price)))}</p><div class="spark" id="info-spark"></div>` : '<p class="small mut">Historique en construction : la courbe apparaît après plusieurs relevés.</p>'}</section>
  </div></div>`, 'cotedlg cardinfodlg');
  if (quote) { $('#info-price', z).onclick = () => coteModal(quote); quoteBox(quote).then(h => { const b = $('#info-qsrc', z); if (b && b.isConnected) b.innerHTML = h; }); }
  if (!artUrl(c)) artPicker(c, [], $('#info-art', z));
  // toutes les langues de cette carte, sans re-scanner : un clic ouvre la fiche de la version choisie
  langVersions(c).then(vs => {
    const box = $('#info-langs', z); if (!box || !box.isConnected) return;
    box.innerHTML = langChipsAll(c, [c, ...vs.filter(v => v.id !== c.id)], 'cardlang');
    box.onclick = async e => {
      const x = e.target.closest('[data-xl]');
      if (x) { const lg = x.dataset.xl, { data } = await sb.rpc('card_in_lang', { p_card: c.id, p_lang: lg }).then(r => r, () => ({}));
        if (!data?.length) return toast(`Pas de version ${LANGS[lg] || lg} de cette carte dans le catalogue.`, true);
        remember(data); const v = data.find(d => d.same_num) || data[0];
        if (data.length > 1 && !data.some(d => d.same_num)) toast(`${data.length} versions ${LANGS[lg] || lg} : voici la plus récente.`);
        return cardInfoModal(S.cards[v.id] || v); }
      const b = e.target.closest('[data-cardlang]'); if (!b) return;
      const v = vs.find(x => x.id === b.dataset.cardlang) || (b.dataset.cardlang === c.id ? c : null);
      if (v && v.id !== c.id) { remember([v]); cardInfoModal(S.cards[v.id] || v); } };
  });
  if (history.length >= 2) {
    const { line, up } = curve(history, 280, 70, 4), box = $('#info-spark', z);
    box.innerHTML = `<svg viewBox="0 0 280 70" class="${up ? 'up' : 'dn'}" role="img" aria-label="Historique de la cote"><polyline points="${line}"/></svg><p class="small mut">${fmtD(history[0].d)} → ${fmtD(history.at(-1).d)}</p>`;
  }
}
const histCache = new Map();
const priceHist = id => { if (!histCache.has(id)) histCache.set(id, sb.from('price_history').select('d,price').eq('tcg_id', id).gte('d', new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10)).order('d').then(r => r.data || [])); return histCache.get(id); };
// courbe : points [x, y] dans un cadre W×H (marges incluses)
function curve(data, W, H, pad = 4) {
  const v = data.map(r => +r.price), mn = Math.min(...v), mx = Math.max(...v), t0 = +new Date(data[0].d), t1 = +new Date(data.at(-1).d);
  const pts = data.map(r => [pad + ((+new Date(r.d) - t0) / (t1 - t0 || 1)) * (W - 2 * pad), H - pad - ((+r.price - mn) / (mx - mn || 1)) * (H - 2 * pad)]);
  return { pts, mn, mx, up: v.at(-1) >= v[0], line: pts.map(p => p.map(n => n.toFixed(1)).join(',')).join(' ') };
}
// D'où vient la cote : la valeur retenue, sa date, les autres relevés Cardmarket, et le second avis
// (TCGplayer, marché américain converti en euros). Un écart de plus de 30 % entre les deux est signalé.
const BASIS = { trend: 'tendance Cardmarket', avg30: 'moyenne 30 jours Cardmarket', avg7: 'moyenne 7 jours Cardmarket', avg: 'moyenne Cardmarket', tcgplayer: 'TCGplayer (marché américain, converti en euros)', equiv: 'indicative, reprise de la même carte en japonais (pas de marché suivi pour cette langue)' };
const quoteCache = new Map();
async function quoteBox(c) {
  if (!c?.id) return '';
  if (!quoteCache.has(c.id)) quoteCache.set(c.id, sb.from('cards').select('price_eur,price_basis,price_trend,price_avg30,price_avg7,price_low,price_usd,price_alt,price_updated,price_src,price_alt_at').eq('id', c.id).maybeSingle().then(r => r.data).catch(() => null));
  const q = await quoteCache.get(c.id);
  if (!q || q.price_eur == null || !q.price_basis) return '';
  const holo = /-holo$/.test(q.price_basis), b = BASIS[q.price_basis.replace(/-holo$/, '')] || q.price_basis;
  const SRC = { cardmarket: 'fichier officiel Cardmarket', tcgdex: 'Cardmarket via TCGdex', tcgplayer: 'TCGplayer' };
  const src = SRC[q.price_src] ? ` · source : ${SRC[q.price_src]}` : '';
  const when = q.price_updated ? `${src} · relevée le ${new Date(q.price_updated).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' })}` : '';
  const row = (k, v, on) => v == null ? '' : `<dt${on ? ' class="on"' : ''}>${k}</dt><dd${on ? ' class="on"' : ''}>${eur(v)}</dd>`;
  const base = q.price_basis.replace(/-holo$/, '');
  let gap = '';
  if (q.price_alt != null && base !== 'tcgplayer') {
    const d = Math.abs(q.price_alt - q.price_eur) / Math.min(q.price_alt, q.price_eur), lo = Math.min(q.price_alt, q.price_eur), hi = Math.max(q.price_alt, q.price_eur);
    gap = d > .3 && hi - lo >= .5
      ? `<p class="gap warn">⚠️ <b>Les deux marchés ne sont pas d'accord</b> (écart de ${Math.round(d * 100)} %) : compte plutôt une fourchette de <b>${eur(lo)} à ${eur(hi)}</b> et regarde les ventes récentes avant de fixer un prix.</p>`
      : `<p class="gap ok">✓ Les deux marchés concordent (écart de ${Math.round(d * 100)} %).</p>`;
  }
  const swapped = base === 'avg30' && q.price_trend != null ? `<p class="small mut" style="margin:4px 0 0">La tendance du jour (${eur(q.price_trend)}) s'écartait trop de la moyenne : une vente isolée l'avait emballée, on retient la moyenne 30 jours, plus stable.</p>` : '';
  return `<div class="qsrc"><p class="small" style="margin:0"><b>Cote retenue : ${b}</b>${holo ? ' (version holo, la seule qui existe)' : ''}${when}</p>
    <dl class="kv qkv">${row('Tendance', q.price_trend, base === 'trend')}${row('Moyenne 7 j', q.price_avg7, base === 'avg7')}${row('Moyenne 30 j', q.price_avg30, base === 'avg30')}${row('Prix le plus bas', q.price_low)}${q.price_alt != null ? `<dt${base === 'tcgplayer' ? ' class="on"' : ''}>TCGplayer</dt><dd${base === 'tcgplayer' ? ' class="on"' : ''}>${eur(q.price_alt)} <span class="mut">(${Number(q.price_usd).toFixed(2)} $)</span></dd>` : ''}</dl>${swapped}${gap}</div>`;
}
const fmtD = d => new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
async function coteModal(c) {
  if (!c) return;
  const z = sheet(`<div class="cotebox"><p class="small mut" style="margin:0">${flag(c.lang)} ${esc(setName(S.sets.find(x => x.id === c.set_id)) || c.set_name || '')} · n° ${esc(c.local_id)}</p>
    <h3 style="margin:2px 0 4px">${esc(nm(c))}</h3><p class="cotebig">${eur(c.price_eur)}${trend(c)}</p>
    <div id="cotesrc"></div><div id="coteref"></div>
    ${c.price_eur != null ? `<h4 style="margin:10px 0 4px">Estimation selon l'état</h4>${condTable(c.price_eur)}${disc('etat')}` : ''}
    <div id="cotech"><div class="skel" style="height:150px"></div></div>
    ${disc('cote', ...(['ja', 'ko', 'zh-tw', 'zh-cn'].includes(c.lang) ? ['ja'] : []))}</div>`, 'cotedlg');
  quoteBox(c).then(h => { const b = $('#cotesrc', z); if (b && b.isConnected) b.innerHTML = h; });
  if (c.price_eur == null) cardRef(c).then(r => {
    const b = $('#coteref', z); if (!b || !b.isConnected) return;
    b.innerHTML = r?.px
      ? `<div class="panel small"><b>Pas de cote pour cette version.</b> À titre indicatif, la version ${r.px.lang === 'ja' ? 'japonaise' : LANGS[r.px.lang]} de la même carte est cotée <b>${eur(r.px.price_eur)}</b>.<h4 style="margin:8px 0 4px">Estimation selon l'état</h4>${condTable(r.px.price_eur)}</div>`
      : '<p class="small mut">Pas de cote connue pour cette carte. Fixe ton prix en comparant des ventes récentes, et explique ton état dans la note de l\'annonce.</p>';
  });
  const box = $('#cotech', z), data = c.tcg_id ? await priceHist(c.tcg_id) : [];
  if (!box.isConnected) return;
  if (data.length < 2) { box.innerHTML = `<p class="small mut">Historique en construction : la courbe apparaîtra après quelques jours de relevés.</p>`; return; }
  const W = 320, H = 150, { pts, mn, mx, up, line } = curve(data, W, H, 6), last = +data.at(-1).price;
  const ago = n => { const t = Date.now() - n * 864e5, r = [...data].reverse().find(x => +new Date(x.d) <= t); return r ? (last - r.price) / r.price : null; };
  const pc = d => d == null ? '—' : `<span class="${d >= 0 ? 'pos' : 'neg'}">${d >= 0 ? '+' : ''}${Math.round(d * 100)} %</span>`;
  box.innerHTML = `<div class="chart ${up ? 'up' : 'dn'}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Évolution de la cote sur ${data.length} relevés, de ${eur(mn)} à ${eur(mx)}">
      <line class="g" x1="0" x2="${W}" y1="${pts[0][1] < H / 2 ? H - 6 : 6}" y2="${pts[0][1] < H / 2 ? H - 6 : 6}"/>
      <polygon class="area" points="${pts[0][0]},${H} ${line} ${pts.at(-1)[0]},${H}"/><polyline points="${line}"/>
      <line class="cx" id="cx" y1="0" y2="${H}" hidden/><circle id="cdot" r="4" hidden/></svg>
    <div class="tip" id="ctip" hidden></div>
    <div class="axis small mut"><span>${fmtD(data[0].d)}</span><span>${fmtD(data.at(-1).d)}</span></div></div>
    <dl class="kv cotekv"><dt>7 jours</dt><dd>${pc(ago(7))}</dd><dt>30 jours</dt><dd>${pc(ago(30))}</dd><dt>Plus bas</dt><dd>${eur(mn)}</dd><dt>Plus haut</dt><dd>${eur(mx)}</dd></dl>
    <p class="small mut" style="margin:0">Cote Cardmarket (tendance), ${data.length} relevés. Touche la courbe pour lire une date.</p>`;
  // curseur : glisser le doigt sur la courbe affiche la date et la cote
  const svg = $('svg', box), tip = $('#ctip', box), cx = $('#cx', box), dot = $('#cdot', box);
  const at = e => { const r = svg.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * W; let i = 0; for (let k = 1; k < pts.length; k++) if (Math.abs(pts[k][0] - x) < Math.abs(pts[i][0] - x)) i = k;
    const [px, py] = pts[i]; cx.setAttribute('x1', px); cx.setAttribute('x2', px); dot.setAttribute('cx', px); dot.setAttribute('cy', py); cx.hidden = dot.hidden = tip.hidden = false;
    tip.innerHTML = `<b>${eur(data[i].price)}</b> ${fmtD(data[i].d)}`; tip.style.left = Math.min(Math.max(px / W * 100, 12), 88) + '%'; };
  svg.onpointermove = svg.onpointerdown = at; svg.onpointerleave = () => { cx.hidden = dot.hidden = tip.hidden = true; };
}

// ---------- offres ----------
function stepOf(o) {
  if (o.status === 'pending') return 0; if (o.status === 'accepted') return 1; if (o.status === 'completed') return 5;
  const needB = o.offered_listing_ids.length > 0;
  if (o.buyer_received && (!needB || o.seller_received)) return 5;
  if (o.buyer_received || o.seller_received) return 4;
  if (o.seller_shipped || o.buyer_shipped) return 3;
  return 2;
}
async function offres() {
  if (!S.profile) { view.innerHTML = `<div class="empty"><h2>Tes offres</h2><p>Connecte-toi pour voir tes offres.</p><a class="btn" href="#/compte">Se connecter</a></div>`; return; }
  const { data: os } = await sb.from('offers').select('*, listing:listings(*, card:cards(*))').order('updated_at', { ascending: false });
  const extra = [...new Set((os || []).flatMap(o => o.offered_listing_ids))];
  const { data: xl } = extra.length ? await sb.from('listings').select('*, card:cards(*)').in('id', extra) : { data: [] };
  const X = Object.fromEntries((xl || []).map(l => [l.id, l]));
  await pseudos((os || []).flatMap(o => [o.buyer_id, o.seller_id]));
  const { data: rv } = await sb.from('reviews').select('offer_id').eq('author_id', S.user.id); S.reviewed = new Set((rv || []).map(r => r.offer_id));
  const tab = S.otab || 'in', list = (os || []).filter(o => tab === 'in' ? o.seller_id === S.user.id : o.buyer_id === S.user.id);
  view.innerHTML = `<h2>Mes offres</h2><div class="seg" id="otab" style="margin-bottom:16px"><button data-ot="in" aria-pressed="${tab === 'in'}">Reçues</button><button data-ot="out" aria-pressed="${tab === 'out'}">Envoyées</button></div>
  ${list.map(o => offerCard(o, X)).join('') || '<div class="empty">Aucune offre ici pour le moment.</div>'}`;
  remember(list.map(o => o.listing.card)); list.forEach(o => loadChat(o.id)); fillShips();
  let seen = true; try { seen = !!localStorage.getItem('sc_gseen'); localStorage.setItem('sc_gseen', '1'); } catch { }
  if (list.length && !seen) modal(`<h2 style="margin:0 0 8px">📖 Première transaction ?</h2><p>En 1 minute : les 8 étapes d'un échange, le paiement bloqué et comment bien emballer ta carte.</p><div class="acts"><a class="btn" href="#/guide" data-close>Lire le guide</a><button class="btn ghost" data-close>Plus tard</button></div>`);
  $('#offdot').hidden = true;
}
const GT = { pending: ['protocole', 'Les étapes d\'un échange'], accepted: ['paiement', 'Paiement bloqué : comment ça marche ?'], paid: ['emballer', 'Bien emballer ta carte'], disputed: ['litige', 'Comment se passe un litige ?'] };
function offerCard(o, X) {
  const seller = o.seller_id === S.user.id, other = S.pseudos[seller ? o.buyer_id : o.seller_id]?.pseudo || '?', c = o.listing.card, st = stepOf(o);
  const gives = [...o.offered_listing_ids.map(id => X[id] ? `${esc(nm(X[id].card))} (${X[id].condition})` : 'carte'), o.cash ? eur(o.cash) : ''].filter(Boolean).join(' + ');
  const needB = o.offered_listing_ids.length > 0, A = [];
  const b = (a, t, cls = '') => A.push(`<button class="btn sm ${cls}" data-act="${a}" data-o="${o.id}">${t}</button>`);
  if (o.status === 'pending') seller ? (b('accept', 'Accepter'), b('decline', 'Refuser', 'ghost')) : b('cancel', 'Annuler', 'ghost');
  const tradeOnly = +o.cash === 0 && +o.trade_fee > 0;
  if (o.status === 'accepted' && !tradeOnly && !seller) { b('pay', `Payer ${eur(+o.cash + +o.fee)}${S.st.payments_live ? '' : ' (mode test)'}`); b('cancel', 'Annuler', 'ghost'); }
  if (o.status === 'accepted' && !tradeOnly && seller) A.push('<span class="small mut">En attente du paiement de l\'acheteur.</span>');
  if (o.status === 'accepted' && tradeOnly) { // échange sans argent : 0,99 € de frais chacun
    const paidMe = seller ? o.trade_paid_seller : o.trade_paid_buyer, paidThem = seller ? o.trade_paid_buyer : o.trade_paid_seller;
    if (!paidMe) b('tradepay', `Payer mes frais d'échange ${eur(o.trade_fee)}${S.st.payments_live ? '' : ' (mode test)'}`);
    else A.push(`<span class="small mut">✔ Tes frais d'échange sont payés.${paidThem ? '' : ' En attente de ceux de ' + esc(other) + '.'}</span>`);
    if (!seller) b('cancel', 'Annuler', 'ghost');
  }
  if (o.status === 'paid') {
    if (seller && !o.seller_shipped) b('ship', 'J\'ai expédié (n° de suivi)', 'ghost');
    if (!seller && needB && !o.buyer_shipped) b('ship', 'J\'ai expédié mes cartes (n° de suivi)', 'ghost');
    if (!seller && o.seller_shipped && !o.buyer_received) { A.push(`<button class="btn sm ghost" data-auth="${c.id}" data-oid="${o.id}">🔍 Vérifier la carte reçue</button>`); b('receive', 'J\'ai reçu la carte'); }
    if (seller && needB && o.buyer_shipped && !o.seller_received) b('receive', 'J\'ai reçu les cartes');
  }
  if (['accepted', 'paid'].includes(o.status)) b('dispute', 'Ouvrir un litige', 'ghost');
  const labels = { declined: 'Refusée', cancelled: 'Annulée', disputed: 'Litige ouvert : l\'équipe examine le dossier, l\'argent reste bloqué.' };
  return `<div class="panel offer"><div>${img(c)}</div><div>
    <h3>${flag(c.lang)} ${esc(nm(c))} <span class="pill p-${o.listing.condition}">${o.listing.condition}</span></h3>
    <p class="small" style="margin:4px 0">${seller ? `<b>${esc(other)}</b> te propose` : `Tu proposes à <b>${esc(other)}</b>`} : ${gives}${o.fee ? ` <span class="mut">· protection acheteur ${eur(o.fee)}</span>` : ''}</p>
    ${labels[o.status] ? `<p class="small"><span class="pill p-PL">${labels[o.status].split(' :')[0]}</span>${o.status === 'disputed' ? ' ' + labels[o.status].split(' : ')[1] : ''}</p>` : `<div class="track">${STEPS.map((s, i) => `<span class="${i < st ? 'done' : i === st ? 'now' : ''}">${s}</span>`).join('')}</div>`}
    ${o.seller_tracking ? `<p class="small mut">Suivi vendeur : <span class="mono">${esc(o.seller_tracking)}</span></p>` : ''}${o.buyer_tracking ? `<p class="small mut">Suivi acheteur : <span class="mono">${esc(o.buyer_tracking)}</span></p>` : ''}
    ${o.status === 'paid' && ((seller && !o.seller_received) || (!seller && needB)) ? `<div class="shipbox" data-shipo="${o.id}" data-shipped="${(seller ? o.seller_shipped : o.buyer_shipped) ? 1 : 0}"></div>` : ''}
    ${GT[o.status] ? gtip(...GT[o.status]) : ''}<div class="acts">${A.join('')}</div>
    ${o.status === 'completed' && !S.reviewed?.has(o.id) ? `<form class="chatf" data-review="${o.id}" data-target="${seller ? o.buyer_id : o.seller_id}" style="margin-top:10px"><select aria-label="Note" style="width:auto">${[5, 4, 3, 2, 1].map(n => `<option value="${n}">${'★'.repeat(n)}</option>`).join('')}</select><input placeholder="Avis sur ${esc(other)} (optionnel)" maxlength="300"><button class="btn sm">Noter</button></form>` : ''}
    <div class="chat"><div class="msgs" id="m-${o.id}"></div>${['declined', 'cancelled'].includes(o.status) ? '' : `<form class="chatf" data-chat="${o.id}"><input placeholder="Message (pas de coordonnées)" maxlength="500" aria-label="Message"><button class="btn sm">Envoyer</button></form>`}<p class="err" id="e-${o.id}"></p></div>
  </div></div>`;
}
async function loadChat(id) {
  const { data } = await sb.from('messages').select('*').eq('offer_id', id).order('created_at');
  const box = $('#m-' + id); if (!box) return;
  box.innerHTML = (data || []).map(m => `<div class="msg ${m.sender_id === S.user.id ? 'me' : ''}">${esc(m.body)}${m.sender_id === S.user.id ? '' : `<button type="button" class="rpt" data-report="message:${m.id}" title="Signaler ce message" aria-label="Signaler ce message">⚠</button>`}</div>`).join('') || '<span class="small mut">Pose tes questions ici (état, envoi…).</span>';
  box.scrollTop = box.scrollHeight;
}
async function act(id, a) {
  let tracking = null;
  if (a === 'ship') {
    modal(`<form class="form" id="shipf"><h2 style="margin:0">Numéro de suivi</h2><p class="small mut">Envoi obligatoirement suivi (Lettre suivie, Colissimo, Mondial Relay). Carte sous sleeve + toploader. <a href="#/guide" target="_blank">Guide d'emballage</a></p><input id="trk" required pattern="[A-Za-z0-9]{8,30}" placeholder="Ex : 6A12345678901"><button class="btn">Valider l'expédition</button></form>`);
    tracking = await new Promise(r => { $('#shipf').onsubmit = e => { e.preventDefault(); r($('#trk').value.trim()); }; dlg.addEventListener('close', () => r(null), { once: true }); });
    close(); if (!tracking) return;
  }
  if (a === 'tradepay' && S.st.payments_live) {
    const { data, error } = await sb.functions.invoke('payments/trade', { body: { offer_id: id } });
    if (error || !data?.url) return toast(data?.error || 'Paiement indisponible, réessaie.', true);
    location.href = data.url; return;
  }
  if (a === 'tradepay') {
    modal(`<div class="form"><h2 style="margin:0">Frais d'échange</h2><p>Chaque membre paie ${eur(S.st.trade_fee ?? 0.99)} pour un échange carte contre carte : c'est ce qui finance la protection, la messagerie et la médiation. (3 échanges offerts à l'inscription, +1 par ami parrainé.)</p><p class="small mut">Mode test : aucun argent réel n'est débité.</p><button class="btn" id="okpay">Simuler le paiement</button></div>`);
    const ok = await new Promise(r => { $('#okpay').onclick = () => r(true); dlg.addEventListener('close', () => r(false), { once: true }); });
    close(); if (!ok) return;
  }
  if (a === 'pay' && S.st.payments_live) {
    const { data, error } = await sb.functions.invoke('payments/checkout', { body: { offer_id: id } });
    if (error || !data?.url) return toast(data?.error || 'Paiement indisponible, réessaie.', true);
    location.href = data.url; return;
  }
  if (a === 'pay') {
    modal(`<div class="form"><h2 style="margin:0">Paiement sécurisé</h2><p>En production, tu paies par carte via Stripe. L'argent est <b>bloqué en séquestre</b> et versé au vendeur seulement quand tu confirmes la réception.</p><p class="small mut">Mode test : aucun argent réel n'est débité.</p><button class="btn" id="okpay">Simuler le paiement</button></div>`);
    const ok = await new Promise(r => { $('#okpay').onclick = () => r(true); dlg.addEventListener('close', () => r(false), { once: true }); });
    close(); if (!ok) return;
  }
  const { error } = await sb.rpc('offer_action', { p_offer: id, p_action: a, p_tracking: tracking });
  if (error) return toast(errMsg(error), true);
  toast({ accept: 'Offre acceptée', decline: 'Offre refusée', cancel: 'Offre annulée', pay: 'Paiement bloqué en séquestre', tradepay: 'Frais d\'échange payés', ship: 'Expédition enregistrée', receive: 'Réception confirmée', dispute: 'Litige ouvert' }[a]);
  await loadSession(); offres();
}

// ---------- forum : des rubriques en cases, des sujets, des réponses ----------
const SECTIONS = [
  ['presentation', '👋', 'Présentez-vous', 'Ton pseudo, ta région, ce que tu collectionnes. Les anciens te souhaitent la bienvenue.'],
  ['vitrine', '🖼️', 'Ma vitrine', 'Montre ta dernière pépite ou ta plus belle carte : choisis-la dans ton classeur.'],
  ['recherche', '🔎', 'Recherche de cartes', 'Dis ce que tu cherches : quelqu\'un l\'a peut-être en double.'],
  ['libre', '💬', 'Expression libre', 'Cotes, conseils d\'état, ouvertures de boosters, souvenirs de cour de récré…'],
  ['idees', '💡', 'Améliorations du site', 'Propose une idée et vote pour celles des autres : les plus soutenues passent en priorité.'],
  ['blog', '📰', 'Autour des articles', 'Les discussions nées des articles du blog.']
];
const SEC = k => SECTIONS.find(x => x[0] === k) || SECTIONS[3];
const secName = k => { const s = SEC(k); return `${s[1]} ${s[2]}`; };
const maskNote = '<p class="small mut">Les coordonnées (téléphone, e-mail, lien, nom de famille) sont automatiquement masquées en <b class="mono">######</b> : écris librement, le site te protège.</p>';
const ago = d => { const s = (Date.now() - new Date(d)) / 1000;
  return s < 60 ? 'à l\'instant' : s < 3600 ? `il y a ${Math.floor(s / 60)} min` : s < 86400 ? `il y a ${Math.floor(s / 3600)} h` : s < 7 * 86400 ? `il y a ${Math.floor(s / 86400)} j` : new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }); };
// dernière visite du forum : les sujets actifs depuis sont marqués « nouveau »
let forumSeen = 0; try { forumSeen = +localStorage.getItem('forum_seen') || 0; } catch { }
const isNew = t => forumSeen && new Date(t.last_at) > forumSeen && t.last_user !== S.user?.id;
const markSeen = () => { try { localStorage.setItem('forum_seen', Date.now()); } catch { } };
const topicTitle = t => esc(t.title || (t.body || '').slice(0, 70) + ((t.body || '').length > 70 ? '…' : ''));
const topicRow = (t, showSec) => { const u = S.pseudos[t.user_id], lu = S.pseudos[t.last_user];
  return `<a class="ftopic${t.pinned ? ' pin' : ''}" href="#/forum/t/${t.id}">${av(u?.pseudo, u)}
    <span class="ft-main"><b>${t.pinned ? '📌 ' : ''}${isNew(t) ? '<span class="fnew">nouveau</span> ' : ''}${topicTitle(t)}</b>
      <small class="mut">${showSec ? secName(t.section) + ' · ' : ''}par ${esc(u?.pseudo || '?')} · ${ago(t.created_at)}</small></span>
    <span class="ft-num"><b>${t.replies}</b><small>réponse${t.replies > 1 ? 's' : ''}</small></span>
    <span class="ft-num"><b>${t.votes || 0}</b><small>❤️</small></span>
    <span class="ft-last"><small class="mut">${ago(t.last_at)}<br>${esc(lu?.pseudo || u?.pseudo || '')}</small></span></a>`; };

async function forum() {
  const [, a, b] = location.hash.replace(/^#\/?/, '').split('/');
  if (a === 't' && b) return forumTopic(+b);
  if (a && SECTIONS.some(s => s[0] === a)) return forumSection(a);
  return forumHome();
}
// accueil du forum : une case par rubrique, puis les derniers sujets toutes rubriques confondues
async function forumHome() {
  const [{ data: ov }, { data: last }] = await Promise.all([
    sb.rpc('forum_overview'),
    sb.from('posts').select('id,title,body,section,user_id,last_user,last_at,created_at,replies,votes,pinned').is('parent_id', null).order('last_at', { ascending: false }).limit(12)]);
  const o = ov || {}; await pseudos([...(last || []).flatMap(t => [t.user_id, t.last_user]), ...Object.values(o).map(x => x.last?.user)].filter(Boolean));
  const total = Object.values(o).reduce((n, x) => n + x.posts, 0);
  view.innerHTML = `<div class="fhead"><div><h2 style="margin:0">💬 Le forum</h2><p class="small mut" style="margin:4px 0 0">${total} message${total > 1 ? 's' : ''} entre collectionneurs. Lecture libre, écriture avec un compte.</p></div>
    ${S.profile ? '' : '<a class="btn sm" href="#/compte">Se connecter pour écrire</a>'}</div>
  <div class="fcats">${SECTIONS.map(([k, ic, n, d]) => { const x = o[k] || { topics: 0, posts: 0 }, l = x.last, nw = l && forumSeen && new Date(l.at) > forumSeen && l.user !== S.user?.id;
    return `<a class="fcat panel" href="#/forum/${k}"><span class="fcat-ic">${ic}</span><span class="fcat-tx"><b>${n}${nw ? ' <span class="fnew">nouveau</span>' : ''}</b><small class="mut">${d}</small>
      ${l ? `<small class="fcat-last">Dernier : <b>${esc(l.title || '')}</b> · ${esc(S.pseudos[l.user]?.pseudo || '')} · ${ago(l.at)}</small>` : '<small class="fcat-last">Aucun sujet : lance le premier !</small>'}</span>
      <span class="fcat-n"><b>${x.topics}</b><small>sujets</small><b>${x.posts}</b><small>messages</small></span></a>`; }).join('')}</div>
  <h3>🔥 Derniers sujets actifs</h3>
  <div class="ftopics">${(last || []).map(t => topicRow(t, true)).join('') || '<div class="empty">Le forum attend son premier sujet. Présente-toi !</div>'}</div>`;
  markSeen();
}
// une rubrique : la liste de ses sujets, et le bouton pour en ouvrir un
async function forumSection(sec) {
  const idees = sec === 'idees';
  let q = sb.from('posts').select('id,title,body,section,user_id,last_user,last_at,created_at,replies,votes,pinned').eq('section', sec).is('parent_id', null).order('pinned', { ascending: false });
  q = idees ? q.order('votes', { ascending: false }).order('last_at', { ascending: false }) : q.order('last_at', { ascending: false });
  const { data } = await q.limit(100);
  await pseudos((data || []).flatMap(t => [t.user_id, t.last_user]).filter(Boolean));
  const [, ic, n, d] = SEC(sec);
  view.innerHTML = `<p class="small"><a href="#/forum">💬 Forum</a> › ${ic} ${esc(n)}</p>
  <div class="fhead"><div><h2 style="margin:0">${ic} ${esc(n)}</h2><p class="small mut" style="margin:4px 0 0">${esc(d)}</p></div>
    ${S.profile ? `<button class="btn" id="fnew">✍️ ${sec === 'presentation' ? 'Me présenter' : sec === 'vitrine' ? 'Montrer une carte' : 'Nouveau sujet'}</button>` : '<a class="btn sm" href="#/compte">Se connecter pour écrire</a>'}</div>
  <div class="ftopics">${(data || []).map(t => topicRow(t)).join('') || '<div class="empty">Aucun sujet ici pour l\'instant. Lance le premier !</div>'}</div>`;
  $('#fnew') && ($('#fnew').onclick = () => newTopic(sec));
}
// ouvrir un sujet : titre, message, et selon la rubrique une carte ou une extension
async function newTopic(sec) {
  if (needAccount()) return;
  const mine = sec === 'vitrine' ? Object.keys(S.coll).filter(id => S.coll[id] > 0 && S.cards[id]).map(id => S.cards[id]).sort((a, b) => (b.price_eur || 0) - (a.price_eur || 0)).slice(0, 300) : [];
  modal(`<form class="form" id="ntf"><h2 style="margin:0">${secName(sec)}</h2>
    ${sec === 'presentation' ? '' : `<label class="f">Titre du sujet<input id="ntt" maxlength="90" required placeholder="${sec === 'vitrine' ? 'Ma dernière pépite !' : sec === 'idees' ? 'Une idée en une phrase' : sec === 'recherche' ? 'Je cherche…' : 'De quoi veux-tu parler ?'}"></label>`}
    ${sec === 'vitrine' ? (mine.length ? `<label class="f">La carte à montrer<select id="ntc">${mine.map(c => `<option value="${esc(c.id)}">${esc(nm(c))} · ${esc(c.local_id)} · ${lcode(c.lang)}${c.price_eur ? ' · ' + eur(c.price_eur) : ''}</option>`).join('')}</select></label>` : '<p class="small mut">Ajoute d\'abord des cartes à ton classeur pour pouvoir les montrer.</p>') : ''}
    ${sec === 'recherche' || sec === 'libre' ? `<label class="f">Extension concernée (facultatif)<select id="nts"><option value="">Aucune en particulier</option>${S.sets.filter(x => x.lang === S.lang).slice(0, 120).map(x => `<option value="${x.id}">${esc(setName(x))}</option>`).join('')}</select></label>` : ''}
    <label class="f">${sec === 'presentation' ? 'Présente-toi' : 'Ton message'}<textarea id="ntb" maxlength="1900" rows="6" required placeholder="${sec === 'presentation' ? 'Depuis quand tu collectionnes, tes séries préférées, ce que tu cherches…' : sec === 'vitrine' ? 'Raconte : où tu l\'as eue, depuis combien de temps tu la cherchais…' : 'Écris ici…'}"></textarea></label>
    ${maskNote}<p class="err" id="nterr"></p><button class="btn">Publier</button></form>`);
  $('#ntf').onsubmit = async e => { e.preventDefault();
    const body = $('#ntb').value.trim(); if (body.length < 2) return $('#nterr').textContent = 'Écris au moins quelques mots.';
    const row = { body, section: sec, title: $('#ntt')?.value.trim() || (sec === 'presentation' ? `${S.profile?.pseudo || 'Nouveau membre'} se présente` : null), set_id: $('#nts')?.value || null, card_id: $('#ntc')?.value || null };
    const { data, error } = await sb.from('posts').insert(row).select('id').single();
    if (error) return $('#nterr').textContent = errMsg(error);
    close(); toast('Sujet publié !'); refreshStats(); location.hash = `#/forum/t/${data.id}`; };
}
// un sujet : le message de départ, les réponses, et le formulaire pour répondre
async function forumTopic(id) {
  const [{ data: t }, { data: rs }, { data: mv }] = await Promise.all([
    sb.from('posts').select('*, blog:blog(slug,title)').eq('id', id).maybeSingle(),
    sb.from('posts').select('*').eq('parent_id', id).order('created_at').limit(300),
    S.profile ? sb.from('post_votes').select('post_id').eq('user_id', S.user.id) : Promise.resolve({ data: [] })]);
  if (!t) { view.innerHTML = '<div class="empty">Ce sujet n\'existe plus. <a href="#/forum">Retour au forum</a></div>'; return; }
  S.myvotes = new Set((mv || []).map(v => v.post_id));
  const all = [t, ...(rs || [])]; await pseudos(all.map(p => p.user_id));
  if (t.card_id && !S.cards[t.card_id]) { const { data: c } = await sb.from('cards').select('*').eq('id', t.card_id).maybeSingle(); if (c) remember([c]); }
  const [, ic, n] = SEC(t.section), card = t.card_id ? S.cards[t.card_id] : null;
  const msg = (p, first) => { const u = S.pseudos[p.user_id], mine = p.user_id === S.user?.id, voted = S.myvotes.has(p.id);
    return `<article class="fpost${first ? ' first' : ''}" id="p${p.id}"><div class="fp-who">${av(u?.pseudo, u)}<b>${who(p.user_id, u)}</b>${first ? '<small class="mut">auteur</small>' : ''}</div>
      <div class="fp-body"><small class="mut">${new Date(p.created_at).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}${p.edited_at ? ' · modifié' : ''}</small>
        <div class="fp-text">${esc(p.body).replace(/^&gt; (.*)$/gm, '<q>$1</q>')}</div>
        <div class="acts"><button class="btn ghost sm${voted ? ' on' : ''}" data-vote="${p.id}" aria-pressed="${voted}">❤️ ${p.votes || 0}</button>
        ${S.profile ? `<button class="btn ghost sm" data-quote="${p.id}">↩︎ Citer</button>` : ''}
        ${mine ? `<button class="btn ghost sm" data-editpost="${p.id}">✏️ Modifier</button><button class="btn ghost sm" data-delpost="${p.id}">Supprimer</button>` : `<button class="btn ghost sm" data-report="post:${p.id}">Signaler</button>`}</div></div></article>`; };
  view.innerHTML = `<p class="small"><a href="#/forum">💬 Forum</a> › <a href="#/forum/${t.section}">${ic} ${esc(n)}</a></p>
  <h2 style="margin:6px 0">${t.pinned ? '📌 ' : ''}${topicTitle(t)}</h2>
  <p class="small mut" style="margin:0 0 10px">${t.replies} réponse${t.replies > 1 ? 's' : ''}${t.set_id ? ' · ' + esc(setName(S.sets.find(x => x.id === t.set_id)) || '') : ''}${t.blog ? ` · article : <a href="#/blog/${esc(t.blog.slug)}">${esc(t.blog.title)}</a>` : ''}</p>
  ${card ? `<div class="panel fcard"><button type="button" class="cardbtn" data-card="${esc(card.id)}">${img(card, true)}</button><div><b>${esc(nm(card))}</b><br><small class="mut">${esc(setName(S.sets.find(x => x.id === card.set_id)) || '')} · n° ${esc(card.local_id)} · ${lcode(card.lang)}</small><br><button type="button" class="cote" data-cote="${esc(card.id)}">${eur(card.price_eur)} 📈</button></div></div>` : ''}
  <div class="fthread">${all.map((p, i) => msg(p, i === 0)).join('')}</div>
  ${S.profile ? `<form class="form panel" id="frf"><label class="f">Ta réponse<textarea id="frb" maxlength="1900" rows="4" required placeholder="${t.section === 'presentation' && t.user_id !== S.user?.id ? 'Souhaite-lui la bienvenue !' : 'Réponds ici…'}"></textarea></label>${maskNote}<p class="err" id="frerr"></p><button class="btn">Répondre</button></form>`
    : '<p class="mut"><a href="#/compte">Connecte-toi</a> pour répondre.</p>'}`;
  view.querySelectorAll('[data-quote]').forEach(b => b.onclick = () => { const p = all.find(x => x.id === +b.dataset.quote), ta = $('#frb'); if (!p || !ta) return;
    ta.value = `> ${S.pseudos[p.user_id]?.pseudo || ''} : ${p.body.replace(/\n+/g, ' ').slice(0, 160)}\n` + ta.value; ta.focus(); });
  const f = $('#frf'); if (f) f.onsubmit = async e => { e.preventDefault();
    const body = $('#frb').value.trim(); if (body.length < 2) return;
    const { error } = await sb.from('posts').insert({ body, parent_id: id, section: t.section });
    if (error) return $('#frerr').textContent = errMsg(error);
    refreshStats(); forumTopic(id); };
}
// corriger son propre message (fautes de frappe) : le masquage est réappliqué par la base
async function editPost(id) {
  const { data: p, error } = await sb.from('posts').select('id,body,title,parent_id').eq('id', id).maybeSingle();
  if (error || !p) return toast('Message introuvable', true);
  modal(`<form class="form" id="epf"><h2 style="margin:0">✏️ Modifier mon message</h2>
  ${p.parent_id ? '' : `<label class="f">Titre<input id="ept" maxlength="90" value="${esc(p.title || '')}"></label>`}
  <label class="f">Message<textarea id="epb" maxlength="1900" rows="6">${esc(p.body)}</textarea></label>
  ${maskNote}<p class="err" id="eperr"></p><button class="btn">Enregistrer</button></form>`);
  $('#epf').onsubmit = async e => { e.preventDefault();
    const body = $('#epb').value.trim();
    if (body.length < 2) return $('#eperr').textContent = 'Ton message doit faire au moins 2 caractères.';
    const upd = { body }; if ($('#ept')) upd.title = $('#ept').value.trim() || null;
    const { error: er } = await sb.from('posts').update(upd).eq('id', id);
    if (er) return $('#eperr').textContent = errMsg(er);
    close(); toast('Message modifié'); route(); };
}
// « j'aime » sur n'importe quel message (et vote pour les idées)
async function votePost(id) {
  if (needAccount()) return;
  if (S.myvotes?.has(id)) await sb.from('post_votes').delete().eq('post_id', id).eq('user_id', S.user.id);
  else { const { error } = await sb.from('post_votes').insert({ post_id: id, user_id: S.user.id }); if (error) return toast(errMsg(error), true); }
  route();
}
// les trophées du forum se calculent en base : on recharge les compteurs après chaque message
async function refreshStats() { try { const { data } = await sb.rpc('my_stats'); if (data) { Game.setStats(data); checkUnlock(); } } catch { } }

// ---------- blog : un article par semaine, écrit à partir des vraies cotes ----------
const md = t => {
  const lines = esc(t).split(/\r?\n/), out = []; let ul = false;
  const inline = x => x.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\*([^*]+)\*/g, '<i>$1</i>').replace(/`([^`]+)`/g, '<code>$1</code>');
  for (const l of lines) {
    const t2 = l.trim();
    if (/^- /.test(t2)) { if (!ul) { out.push('<ul>'); ul = true; } out.push(`<li>${inline(t2.slice(2))}</li>`); continue; }
    if (ul) { out.push('</ul>'); ul = false; }
    const im = t2.match(/^!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)$/);   // ![légende](url) sur sa propre ligne
    if (im) { out.push(`<figure class="artimg"><img src="${im[2]}" alt="${im[1]}" loading="lazy" decoding="async">${im[1] ? `<figcaption>${inline(im[1])}</figcaption>` : ''}</figure>`); continue; }
    if (/^### /.test(t2)) out.push(`<h4>${inline(t2.slice(4))}</h4>`);
    else if (/^## /.test(t2)) out.push(`<h3>${inline(t2.slice(3))}</h3>`);
    else if (/^# /.test(t2)) out.push(`<h2>${inline(t2.slice(2))}</h2>`);
    else if (t2) out.push(`<p>${inline(t2)}</p>`);
  }
  if (ul) out.push('</ul>');
  return out.join('');
};
const blogDate = d => d ? new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
async function blog() {
  const slug = location.hash.split('/')[2];
  if (slug) return article(slug);
  const { data } = await sb.from('blog').select('id,slug,title,excerpt,tag,cover,published_at,status').eq('status', 'published').order('published_at', { ascending: false }).limit(30);
  view.innerHTML = `<h2>📰 Le blog de Sharing Cards</h2>
  <p class="mut small">Un article par semaine, écrit à partir des cotes et des extensions du site. Les commentaires ouvrent une discussion dans le <a href="#/forum">forum</a>.</p>
  ${(data || []).length ? `<div class="bloglist">${data.map(a => `<a class="panel blogcard" href="#/blog/${esc(a.slug)}">
    ${a.cover ? `<img class="blogcover" src="${esc(a.cover)}" alt="" loading="lazy" decoding="async">` : ''}
    <span class="pill p-tr">${esc(a.tag || 'Article')}</span>
    <h3>${esc(a.title)}</h3><p class="small mut">${blogDate(a.published_at)}</p><p>${esc(a.excerpt || '')}</p></a>`).join('')}</div>`
  : '<div class="empty">Le premier article arrive lundi. 📅</div>'}`;
}
async function article(slug) {
  const { data: a } = await sb.from('blog').select('*').eq('slug', slug).maybeSingle();
  if (!a) { view.innerHTML = '<div class="empty">Article introuvable. <a href="#/blog">Retour au blog</a></div>'; return; }
  const { data: cs } = await sb.from('posts').select('*').eq('blog_id', a.id).order('created_at');
  await pseudos((cs || []).map(c => c.user_id));
  view.innerHTML = `<article class="panel post-art">
    <p class="small mut"><a href="#/blog">← Le blog</a> · ${esc(a.tag || '')} · ${blogDate(a.published_at)}${a.status !== 'published' ? ' · <b>brouillon</b>' : ''}</p>
    <h1>${esc(a.title)}</h1>${a.excerpt ? `<p class="lead">${esc(a.excerpt)}</p>` : ''}
    ${a.cover ? `<figure class="artimg artcover"><img src="${esc(a.cover)}" alt="" decoding="async"></figure>` : ''}
    <div class="artbody">${md(a.body)}</div>
    <p class="small mut">Cotes Cardmarket via TCGdex, relevées la nuit précédant la publication. Les prix bougent : vérifie toujours la fiche de la carte.</p></article>
  <h2>Commentaires <span class="mut small">${(cs || []).length}</span></h2>
  <div class="panel">
  ${S.profile ? `<form class="form" id="cf"><textarea id="cb" maxlength="1900" rows="4" placeholder="Ton avis sur l'article…"></textarea><div class="bar" style="margin:0"><button class="btn">Commenter</button></div>${maskNote}<p class="err" id="cerr"></p></form>` : `<p class="mut"><a href="#/compte">Connecte-toi</a> pour commenter.</p>`}
  ${(cs || []).map(c => { const u = S.pseudos[c.user_id], mine = c.user_id === S.user?.id;
    return `<div class="post">${av(u?.pseudo, u)}<div style="flex:1"><b>${who(c.user_id, u)}</b> <span class="small mut">${new Date(c.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</span>
    <div style="white-space:pre-wrap">${esc(c.body)}</div>
    ${c.edited_at ? `<span class="small mut">(modifié)</span>` : ''}
    <div class="acts" style="margin-top:6px">${mine ? `<button class="btn ghost sm" data-editpost="${c.id}">✏️ Modifier</button><button class="btn ghost sm" data-delpost="${c.id}">Supprimer</button>` : `<button class="btn ghost sm" data-report="post:${c.id}">Signaler</button>`}</div></div></div>`; }).join('') || '<p class="mut small">Pas encore de commentaire.</p>'}</div>`;
  const f = $('#cf'); if (!f) return;
  f.onsubmit = async e => { e.preventDefault(); const body = $('#cb').value.trim(); if (body.length < 2) return;
    const { error } = await sb.from('posts').insert({ body, section: 'blog', blog_id: a.id });
    if (error) return $('#cerr').textContent = errMsg(error);
    article(slug); };
}

// ---------- compte ----------
async function compte() {
  if (S.profile) {
    const t = S.ev || { lvl: 1 }, { data: ls } = await sb.from('listings').select('*, card:cards(*)').eq('user_id', S.user.id).in('status', ['active', 'reserved']).order('created_at', { ascending: false });
    remember((ls || []).map(l => l.card));
    view.innerHTML = `${suspBanner()}<div class="panel" style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">${av(S.profile.pseudo, S.profile)}<div style="flex:1"><h2 style="margin:0">${esc(S.profile.pseudo)}</h2><p class="mut small" style="margin:2px 0"><a href="#/trophees">Niveau ${t.lvl}${t.title ? ' · ' + esc(t.title) : ''}</a> · ${S.profile.trades_done} échange(s) · ${esc(S.profile.region || '')}</p></div><button class="btn ghost" id="logout">Se déconnecter</button></div>
    <div class="panel" style="margin-top:12px"><h3>🎨 Personnaliser mon profil</h3><p class="small mut">Choisis ta créature et sa couleur. <a href="#/membre/${S.user.id}">Voir mon profil public</a></p>
      <div id="avpick"></div>
      <form class="form" id="pf" style="margin-top:10px">
        <label class="f">Petite bio (140 caractères, pas de coordonnées)<input id="pbio" maxlength="140" value="${esc(S.profile.bio || '')}"></label>
        <div class="row2"><label class="f">Pokémon préféré<input id="pfav" list="pknames" maxlength="40" value="${esc(S.profile.fav || '')}"><datalist id="pknames"></datalist></label>
        <label class="f">Bordure du profil<select id="pth">${[['felt', 'Tapis vert'], ['gold', 'Or'], ['ruby', 'Rubis'], ['sapphire', 'Saphir'], ['amethyst', 'Améthyste']].map(([k, n]) => `<option value="${k}" ${S.profile.theme === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
        <label class="ck"><input type="checkbox" id="pcol" ${S.profile.show_collection !== false ? 'checked' : ''}> Montrer ma collection aux autres membres</label>
        <label class="ck"><input type="checkbox" id="pbdg" ${S.profile.show_badges !== false ? 'checked' : ''}> Montrer mes trophées aux autres membres</label>
        <p class="err" id="perr"></p><button class="btn sm">Enregistrer</button></form></div>
    <div class="panel" style="margin-top:12px"><h3>🏠 Mon adresse d'expédition <span class="pill p-tr">privée</span></h3><p class="small mut">Visible uniquement par ton partenaire, une fois la transaction payée ou l'échange accepté. Jamais publique.</p>
      <form class="form" id="adf"><div class="row2"><label class="f">Nom et prénom<input id="adn" required minlength="2" maxlength="80"></label><label class="f">Pays<input id="adc" required value="France" maxlength="60"></label></div>
        <label class="f">Adresse<input id="ad1" required minlength="3" maxlength="120"></label><label class="f">Complément (bâtiment, étage…)<input id="ad2" maxlength="120"></label>
        <div class="row2"><label class="f">Code postal<input id="adz" required pattern="[A-Za-z0-9 \-]{3,10}"></label><label class="f">Ville<input id="adv" required maxlength="80"></label></div>
        <label class="f">Téléphone (demandé par le transporteur, jamais affiché)<input id="adp" type="tel" inputmode="tel" pattern="\\+?[0-9 .\\-]{9,20}" maxlength="20" placeholder="06 12 34 56 78"></label>
        <p class="err" id="aerr"></p><button class="btn sm">Enregistrer mon adresse</button></form>
      <p class="small" style="margin-top:12px">📍 Mon point relais de réception : <b id="myrelay">—</b> <button class="btn sm ghost" data-pickrelay>Choisir</button></p></div>
    <div class="panel" style="margin-top:12px"><h3>Vendre contre de l'argent</h3>${S.profile.payouts_enabled ? '<p class="small">✔ Compte vendeur vérifié : tu reçois tes paiements automatiquement.</p>' : `<p class="small mut">Pour recevoir de l'argent, notre partenaire de paiement Stripe vérifie ton identité (18+). Tes coordonnées bancaires restent chez Stripe, jamais chez nous. Les échanges carte contre carte n'en ont pas besoin.</p><button class="btn sm" data-connect>Activer mes ventes</button>`}</div>
    <div class="panel" style="margin-top:12px"><h3>🎁 Parraine un collectionneur</h3><p class="small mut">Ton ami reçoit 1 échange offert à l'inscription, toi 1 aussi dès sa première transaction réussie. (Échanges gratuits pendant la bêta, puis 0,99 €.)</p>
      <div class="acts"><input readonly id="reflink" value="${location.origin}/?ref=${S.profile.ref_code}" style="flex:1;min-width:200px"><button class="btn sm" id="refshare">Partager</button></div>
      <p class="small">Code : <b>${S.profile.ref_code}</b> · ${S.profile.filleuls || 0} filleul(s) actif(s) · ${S.profile.free_trades} échange(s) offert(s)</p></div>
    <div class="panel" style="margin-top:12px"><h3>Installer l'appli</h3>${S.install ? '<button class="btn sm" id="install">Installer sur cet appareil</button>' : '<p class="small mut">iPhone : bouton Partager puis « Sur l\'écran d\'accueil ». Android : menu ⋮ puis « Installer l\'application ».</p>'}</div>
    <div class="panel" style="margin-top:12px"><h3>Mes données</h3><p class="small mut">Tes droits RGPD : récupère toutes tes données ou supprime ton compte. <a href="#/legal/confidentialite">En savoir plus</a></p>
      <p class="small" style="margin:8px 0">🤖 Aide de l'IA pour reconnaître les cartes : <b id="aist">${(() => { try { return localStorage.getItem('ai_ok') === '1' ? 'activée' : 'demandée à chaque fois'; } catch { return '?'; } })()}</b> <button type="button" class="btn sm ghost" id="aitog">Changer</button></p>
      <div class="acts"><button class="btn sm ghost" data-export>📥 Télécharger mes données</button><button class="btn sm ghost" data-csv>⬆️ Importer / exporter mon classeur (CSV)</button><button class="btn sm ghost" data-delacct style="color:#ff8a80">Supprimer mon compte</button></div>
      <p class="small mut">Conservation : messages et forum 3 ans, contrôles visuels 2 ans, compte anonymisé après 3 ans sans visite.</p></div>
    <div class="panel" style="margin-top:12px"><h3>⭐ Ma liste de souhaits</h3><p class="small mut">Les cartes que tu cherches : la table peut les filtrer et les autres membres peuvent te les proposer.</p><a class="btn sm" href="#/souhaits">Voir ma liste${S.wish.size ? ` (${S.wish.size})` : ''}</a></div>
    ${S.profile.is_admin ? `<div class="panel" style="margin-top:12px"><h3>🛡️ Modération</h3><p class="small mut">Signalements, litiges et purge des données.</p><a class="btn sm" href="#/moderation">Ouvrir la modération</a></div>` : ''}
    <h2>Mes doubles sur la table</h2><div class="grid">${(ls || []).map(l => `<div class="tile">${l.photo_path ? `<img class="cimg" src="${photoUrl(l.photo_path)}" alt="">` : img(l.card)}<div class="meta"><span class="nm">${esc(nm(l.card))}</span><span class="v">${l.price ? eur(l.price) : 'Échange'}</span></div><div class="seller small"><span class="pill p-${l.condition}">${l.condition}</span><button class="btn ghost sm" data-photos="${l.id}">📷 ${(l.photos || []).filter(Boolean).length}/${l.photo_quota || 3}</button>${authBadge(l) || `<button class="btn ghost sm" data-auth="${l.card_id}" data-lid="${l.id}">🔍 Authentifier</button>`}${l.status === 'reserved' ? '<span class="pill p-tr">réservée</span>' : `<button class="btn ghost sm" data-rmlist="${l.id}">Retirer</button>`}</div></div>`).join('') || '<div class="empty" style="grid-column:1/-1">Aucun double posé. <a href="#/classeur">Va dans ton classeur</a> et touche « Poser » sur une carte en double.</div>'}</div>`;
    $('#refshare').onclick = async () => { const url = $('#reflink').value, text = 'Rejoins-moi sur Sharing Cards, l\'espace des collectionneurs Pokémon :';
      if (navigator.share) { try { await navigator.share({ title: 'Sharing Cards', text, url }); } catch {} } else { await navigator.clipboard?.writeText(url); toast('Lien copié !'); } };
    if ($('#install')) $('#install').onclick = async () => { S.install.prompt(); S.install = null; compte(); };
    S.pav = S.profile.avatar ? [+S.profile.avatar[0], +S.profile.avatar[2]] : null; drawAvPick();
    sb.from('addresses').select('*').eq('user_id', S.user.id).maybeSingle().then(({ data: a }) => { if (a?.relay) $('#myrelay').textContent = a.relay.name; if (a) [['adn', 'name'], ['adc', 'country'], ['ad1', 'line1'], ['ad2', 'line2'], ['adz', 'zip'], ['adv', 'city'], ['adp', 'phone']].forEach(([i, k]) => $('#' + i).value = a[k] || ''); });
    $('#pfav').addEventListener('focus', async () => { if ($('#pknames').children.length) return; const { data } = await sb.from('pokemon_names').select('fr').order('species'); $('#pknames').innerHTML = (data || []).map(r => `<option value="${esc(r.fr)}">`).join(''); }, { once: true });
    $('#pf').onsubmit = async e => { e.preventDefault(); const bio = $('#pbio').value.trim(), fav = $('#pfav').value.trim();
      if (contactViolation(bio) || contactViolation(fav)) return $('#perr').textContent = 'Pas de coordonnées dans la bio.';
      const upd = { bio: bio || null, fav: fav || null, theme: $('#pth').value, show_collection: $('#pcol').checked, show_badges: $('#pbdg').checked, avatar: S.pav ? S.pav.join(':') : null };
      const { error } = await sb.from('profiles').update(upd).eq('id', S.user.id); if (error) return $('#perr').textContent = errMsg(error);
      Object.assign(S.profile, upd); S.pseudos[S.user.id] = null; toast('Profil enregistré'); compte(); };
    $('#adf').onsubmit = async e => { e.preventDefault();
      const row = { user_id: S.user.id, name: $('#adn').value.trim(), country: $('#adc').value.trim(), line1: $('#ad1').value.trim(), line2: $('#ad2').value.trim() || null, zip: $('#adz').value.trim(), city: $('#adv').value.trim(), phone: $('#adp').value.trim() || null, updated_at: new Date().toISOString() };
      const { error } = await sb.from('addresses').upsert(row); if (error) return $('#aerr').textContent = errMsg(error); toast('Adresse enregistrée (privée)'); };
    $('#logout').onclick = async () => { await sb.auth.signOut(); await loadSession(); location.hash = '#/'; };
    return;
  }
  if (S.user && !S.profile) return completeProfile();
  const mode = S.amode || 'up';
  view.innerHTML = `<div class="panel" style="max-width:520px;margin:10px auto"><div class="seg" id="amode" style="margin-bottom:16px"><button data-am="up" aria-pressed="${mode === 'up'}">Créer un compte</button><button data-am="in" aria-pressed="${mode === 'in'}">Se connecter</button></div>
  <form class="form" id="af">
    <label class="f">E-mail<input type="email" id="ae" required autocomplete="email"></label>
    <label class="f">Mot de passe<input type="password" id="ap" required minlength="8" autocomplete="${mode === 'up' ? 'new-password' : 'current-password'}"></label>
    ${mode === 'up' ? profileFields() : ''}
    <p class="err" id="aerr"></p><button class="btn">${mode === 'up' ? 'Créer mon compte' : 'Se connecter'}</button>
  </form></div>`;
  $('#af').onsubmit = async e => {
    e.preventDefault(); const err = $('#aerr'); err.textContent = '';
    const email = $('#ae').value.trim(), password = $('#ap').value;
    if (mode === 'in') { const { error } = await sb.auth.signInWithPassword({ email, password }); if (error) { err.textContent = 'E-mail ou mot de passe incorrect, ou e-mail pas encore confirmé.'; toast(err.textContent, true); return; } await loadSession(); location.hash = S.profile ? '#/classeur' : '#/compte'; if (!S.profile) route(); return; }
    const md = readProfileFields(err); if (!md) return;
    const { data, error } = await sb.auth.signUp({ email, password, options: { data: md, emailRedirectTo: location.origin } });
    if (error) return err.textContent = error.message;
    if (!data.session) { view.innerHTML = `<div class="panel empty" style="max-width:520px;margin:auto"><h2>Vérifie ta boîte mail</h2><p>Clique sur le lien de confirmation envoyé à <b>${esc(email)}</b>, puis reviens te connecter. Ton classeur invité sera importé automatiquement.</p></div>`; return; }
    await loadSession(); toast('Bienvenue à la table !'); location.hash = '#/classeur';
  };
}
function profileFields() {
  const max = new Date(); max.setFullYear(max.getFullYear() - 18);
  return `<label class="f">Pseudo (3-20 lettres, chiffres ou _)<input id="apseudo" required pattern="[A-Za-z0-9_]{3,20}"></label>
  <div class="row2"><label class="f">Date de naissance<input type="date" id="abd" required max="${max.toISOString().slice(0, 10)}"></label>
  <label class="f">Région<select id="areg"><option value="">—</option>${['Auvergne-Rhône-Alpes', 'Bourgogne-Franche-Comté', 'Bretagne', 'Centre-Val de Loire', 'Corse', 'Grand Est', 'Hauts-de-France', 'Île-de-France', 'Normandie', 'Nouvelle-Aquitaine', 'Occitanie', 'Pays de la Loire', 'Provence-Alpes-Côte d\'Azur', 'Outre-mer', 'Belgique', 'Suisse'].map(r => `<option>${r}</option>`).join('')}</select></label></div>
  <label class="ck"><input type="checkbox" id="a18" required> Je certifie avoir 18 ans ou plus.</label>
  <label class="ck"><input type="checkbox" id="arules" required><span> J'accepte les <a href="#/legal/cgu" target="_blank">CGU</a>, les <a href="#/legal/cgv" target="_blank">conditions de vente</a> et la <a href="#/legal/confidentialite" target="_blank">politique de confidentialité</a> : pas d'échange de coordonnées, toutes les transactions passent par l'appli.</span></label>`;
}
function readProfileFields(err) {
  const pseudo = $('#apseudo').value.trim(), birthdate = $('#abd').value, region = $('#areg').value || null;
  const age = (Date.now() - new Date(birthdate)) / 31557600000;
  if (!birthdate || age < 18) { err.textContent = 'Sharing Cards est réservé aux 18 ans et plus.'; return null; }
  if (contactViolation(pseudo)) { err.textContent = 'Ce pseudo ressemble à une coordonnée. Choisis-en un autre.'; return null; }
  return { pseudo, birthdate, region };
}
function completeProfile() {
  view.innerHTML = `<div class="panel" style="max-width:520px;margin:auto"><h2 style="margin-top:0">Dernière étape</h2><form class="form" id="cf">${profileFields()}<p class="err" id="cerr"></p><button class="btn">Valider mon profil</button></form></div>`;
  $('#cf').onsubmit = async e => { e.preventDefault(); const md = readProfileFields($('#cerr')); if (!md) return;
    const { error } = await sb.from('profiles').insert({ id: S.user.id, ...md }); if (error) return $('#cerr').textContent = errMsg(error);
    await loadSession(); location.hash = '#/classeur'; };
}

function regles() {
  view.innerHTML = `<div class="panel" style="max-width:760px;margin:auto"><h2 style="margin-top:0">Charte & sécurité</h2>
  <p class="mut">Sharing Cards est un espace <b>par et pour les collectionneurs</b>. Pas de boutique, pas de revendeur professionnel. 👉 <a href="#/guide">Guide des échanges et de l'emballage</a></p>
  <ol class="rules">
   <li><b>Collectionneurs uniquement.</b> On ne pose que ses doubles : la carte doit être au moins en ×2 dans ton classeur. Maximum 3 annonces par carte et 30 annonces actives. Les professionnels et revendeurs de stock ne sont pas admis.</li>
   <li><b>18 ans et plus.</b> Les comptes et les transactions sont réservés aux majeurs. Les versements aux vendeurs exigeront une vérification d'identité par notre prestataire de paiement.</li>
   <li><b>Tout passe par l'appli.</b> Offres, messages, paiement et suivi. Une transaction conclue ailleurs n'est pas protégée et entraîne la suspension du compte.</li>
   <li><b>Aucune coordonnée.</b> Dans les annonces et la messagerie privée, téléphone, e-mail, réseaux sociaux, liens, IBAN et rendez-vous en main propre sont <b>bloqués</b>. Dans le forum et les commentaires du blog, ils sont <b>masqués</b> automatiquement (<span class="mono">######</span>) : ton message reste lisible, tes coordonnées ne partent pas. Les noms de famille (deux mots avec majuscule) sont également masqués ; un prénom seul passe.</li>
   <li><b>Paiement en séquestre.</b> L'argent de l'acheteur est bloqué jusqu'à ce qu'il confirme la réception de la carte, comme le « Trustee Service » de Cardmarket.</li>
   <li><b>Envoi suivi obligatoire.</b> Numéro de suivi requis pour marquer une carte expédiée. Protection : sleeve + toploader + enveloppe rigide.</li>
   <li><b>État honnête.</b> NM = comme neuve, EX = micro-défauts, GD = usure visible, PL = abîmée. Photo de ta propre carte recommandée.</li>
   <li><b>Litige.</b> Carte non reçue ou non conforme : ouvre un litige depuis l'offre. L'argent reste bloqué pendant l'examen.</li>
   <li><b>Contrôle visuel (indicatif).</b> Chaque carte peut passer un contrôle photo (couleurs comparées à l'officielle, texte, dos, test de la lampe). Le score est affiché sur l'annonce, et l'acheteur peut refaire le contrôle à la réception avant de confirmer. Il est indicatif et ne remplace pas une expertise.</li>
   <li><b>Contrefaçons interdites.</b> Toute fausse carte signalée entraîne l'exclusion définitive.</li>
   <li><b>Trophées mérités.</b> Les compteurs (cartes, scans, défis) sont tenus par la base, pas par ton téléphone. Une carte compte pour les trophées après 7 jours dans ton classeur, et un trophée s'éteint si la condition n'est plus vraie.</li>
  </ol>
  <h3>Frais</h3><p class="mut">Vendeur : 0 %. Acheteur : protection acheteur de ${eur(S.st.buyer_fixed ?? 0.5)} + ${((S.st.buyer_rate ?? 0.03) * 100).toLocaleString('fr-FR')} % du prix (minimum ${eur(S.st.buyer_min ?? 0.99)}), qui finance le paiement sécurisé et la médiation. Échanges carte contre carte : gratuits pendant la bêta, puis 0,99 € par personne. 3 échanges offerts à l'inscription, +1 par ami parrainé (après sa première transaction réussie). Tant qu'un des deux membres a moins de 3 transactions réussies, une transaction est plafonnée à ${eur(S.st.new_account_cap ?? 100)}.</p>
  <p class="mut small">Le détail juridique est dans les <a href="#/legal/cgu">CGU</a> et les <a href="#/legal/cgv">conditions de vente</a>.</p>
  <h3>Données</h3><p class="mut">Ta date de naissance reste privée. Ton pseudo, ta région et ton nombre d'échanges sont publics. Ton adresse postale n'est jamais publique : elle n'est montrée qu'à ton partenaire, une fois la transaction payée ou l'échange accepté. Tu peux cacher ta collection et tes trophées dans Compte.</p></div>`;
}

// ---------- RGPD ----------
async function exportData() {
  const me = S.user.id, q = (t, f) => f(sb.from(t).select('*')).then(r => r.data || []);
  const [profil, classeur, annonces, offres, messages, avis, forum, controles] = await Promise.all([
    q('profiles', x => x.eq('id', me)), q('collection', x => x.eq('user_id', me)), q('listings', x => x.eq('user_id', me)),
    q('offers', x => x.or(`buyer_id.eq.${me},seller_id.eq.${me}`)), q('messages', x => x.eq('sender_id', me)),
    q('reviews', x => x.or(`author_id.eq.${me},target_id.eq.${me}`)), q('posts', x => x.eq('user_id', me)), q('auth_checks', x => x.eq('user_id', me))]);
  const data = { exporte_le: new Date().toISOString(), email: S.user.email, profil, classeur, annonces, offres, messages, avis, forum, controles_authenticite: controles };
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })), download: `mes-donnees-table-des-doubles.json` });
  a.click(); URL.revokeObjectURL(a.href); toast('Fichier de tes données téléchargé');
}
function deleteAccount() {
  modal(`<form class="form" id="delf"><h2 style="margin:0">Supprimer mon compte</h2>
  <p class="small">Ton classeur, tes annonces, tes messages du forum et tes contrôles seront effacés. Ton profil sera anonymisé. Les transactions terminées restent conservées sans ton nom (obligation comptable). <b>C'est définitif.</b></p>
  <p class="small mut">Pense à <button type="button" class="btn sm ghost" data-export>télécharger tes données</button> avant.</p>
  <label class="f">Pour confirmer, tape ton pseudo : <b>${esc(S.profile.pseudo)}</b><input id="delp" autocomplete="off"></label>
  <p class="err" id="derr"></p><button class="btn red">Supprimer définitivement</button></form>`);
  $('#delf').onsubmit = async e => {
    e.preventDefault(); if ($('#delp').value.trim() !== S.profile.pseudo) return $('#derr').textContent = 'Le pseudo ne correspond pas.';
    const { error } = await sb.rpc('delete_my_account'); if (error) return $('#derr').textContent = errMsg(error);
    await sb.auth.signOut(); try { localStorage.clear(); } catch { } close(); await loadSession(); toast('Ton compte a été supprimé.'); location.hash = '#/';
  };
}

// ---------- photos d'une annonce : 3 gratuites, 5 de plus en option ----------
async function photosModal(id) {
  const { data: l, error } = await sb.from('listings').select('id,photos,photo_quota,verify_code,card:cards(*)').eq('id', id).maybeSingle();
  if (error || !l) return toast('Annonce introuvable', true);
  const ph = (l.photos || []).filter(Boolean), left = l.photo_quota - ph.length, px = S.st.extra_photos_price ?? 0.99, extra = S.st.extra_photos_count ?? 5;
  modal(`<div class="form"><h2 style="margin:0">📷 Photos de l'annonce</h2>
  <p class="small mut" style="margin:0">${esc(nm(l.card))} · ${ph.length}/${l.photo_quota} photo(s).
  ${l.verify_code ? `Le code <b class="mono">${esc(l.verify_code)}</b> doit être visible sur au moins une photo.` : ''}</p>
  <div class="galedit">${ph.map((x, i) => `<div><img src="${photoUrl(x)}" alt="Photo ${i + 1}"><button type="button" class="btn sm ghost" data-rmph="${esc(x)}">Retirer</button></div>`).join('') || '<p class="small mut">Aucune photo pour l\'instant.</p>'}</div>
  ${left > 0 ? `<label class="f">Ajouter ${left} photo(s)<input type="file" id="phin" accept="image/*" capture="environment" multiple></label>`
    : l.photo_quota <= 3 ? `<div class="panel small"><b>Tu as utilisé tes 3 photos gratuites.</b><br>Pour une carte chère, des photos supplémentaires rassurent l'acheteur (verso, coins, tranche, défaut, code de vérification).
      <div class="acts" style="margin-top:8px"><button class="btn sm" id="phbuy">➕ ${extra} photos de plus · ${eur(px)}</button></div>
      <p class="small mut" style="margin:6px 0 0">Paiement unique pour cette annonce, via Stripe.</p></div>`
    : '<p class="small mut">Tu as atteint le maximum de photos pour cette annonce.</p>'}
  <p class="err" id="pherr"></p>
  <p class="disc">⚠️ Photographie <b>ta</b> carte, jamais une image trouvée sur internet : une annonce illustrée par une photo qui n'est pas la tienne est retirée et peut valoir une suspension.</p></div>`);
  const save = async photos => {
    const { error: er } = await sb.from('listings').update({ photos }).eq('id', id);
    if (er) { $('#pherr').textContent = errMsg(er); return false; }
    return true;
  };
  if ($('#phin')) $('#phin').onchange = async e => {
    const files = [...e.target.files].slice(0, left); if (!files.length) return;
    $('#pherr').textContent = 'Envoi des photos…';
    const added = [];
    for (const f of files) {
      const blob = await shrink(f), path = `${S.user.id}/${crypto.randomUUID()}.jpg`;
      const up = await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg' });
      if (up.error) { $('#pherr').textContent = errMsg(up.error); return; }
      added.push(path);
    }
    if (await save([...ph, ...added])) { toast(`${added.length} photo(s) ajoutée(s)`); photosModal(id); route(); }
  };
  dbody.querySelectorAll('[data-rmph]').forEach(b => b.onclick = async () => {
    const rest = ph.filter(x => x !== b.dataset.rmph);
    if (await save(rest)) { sb.storage.from('photos').remove([b.dataset.rmph]); toast('Photo retirée'); photosModal(id); route(); }
  });
  if ($('#phbuy')) $('#phbuy').onclick = async () => {
    if (!S.st.payments_live) return $('#pherr').textContent = 'Les paiements sont en mode test : l\'option sera disponible à l\'ouverture.';
    const { data, error: er } = await sb.functions.invoke('payments/photos', { body: { listing_id: id } });
    if (er || !data?.url) return $('#pherr').textContent = data?.error || 'Paiement indisponible, réessaie.';
    location.href = data.url;
  };
}

// ---------- liste de souhaits ----------
async function loadWish() {
  if (!S.profile) { S.wish = new Set(); return; }
  const { data } = await sb.from('wishlist').select('card_id');
  S.wish = new Set((data || []).map(r => r.card_id));
}
const wishStar = id => `<button type="button" class="wish${S.wish.has(id) ? ' on' : ''}" data-wish="${id}" title="Liste de souhaits" aria-label="${S.wish.has(id) ? 'Retirer de' : 'Ajouter à'} ma liste de souhaits">${S.wish.has(id) ? '★' : '☆'}</button>`;
async function toggleWish(id) {
  if (needAccount()) return;
  if (S.wish.has(id)) {
    const { error } = await sb.from('wishlist').delete().eq('user_id', S.user.id).eq('card_id', id);
    if (error) return toast(errMsg(error), true);
    S.wish.delete(id); toast('Retirée de ta liste de souhaits');
  } else {
    const { error } = await sb.from('wishlist').insert({ user_id: S.user.id, card_id: id });
    if (error) return toast(errMsg(error), true);
    S.wish.add(id); Game.track('wish'); checkUnlock(); toast('⭐ Ajoutée à ta liste de souhaits');
  }
  route();
}
async function souhaits() {
  if (!S.profile) { view.innerHTML = `<div class="empty"><h2>⭐ Ma liste de souhaits</h2><p>Connecte-toi pour noter les cartes que tu cherches.</p><a class="btn" href="#/compte">Se connecter</a></div>`; return; }
  const ids = [...S.wish];
  const [{ data: cs }, { data: ls }] = await Promise.all([
    ids.length ? sb.from('cards').select('*').in('id', ids) : Promise.resolve({ data: [] }),
    ids.length ? sb.from('listings').select('*, card:cards(*, set:sets(name,name_fr,code,serie_name)), auction:auctions(*)').eq('status', 'active').in('card_id', ids) : Promise.resolve({ data: [] })
  ]);
  remember(cs); await pseudos((ls || []).map(l => l.user_id));
  for (const l of ls || []) l.auc = [].concat(l.auction || [])[0] || null;
  S.listings = [...(S.listings || []).filter(x => !(ls || []).some(y => y.id === x.id)), ...(ls || [])];
  const byCard = {}; for (const l of ls || []) (byCard[l.card_id] ||= []).push(l);
  view.innerHTML = `<h2>⭐ Ma liste de souhaits <span class="mut small">${ids.length} carte(s)</span></h2>
  <p class="mut small">Touche l'étoile ☆ d'une carte (classeur, scan, annonce) pour l'ajouter. Les annonces disponibles apparaissent ici, et le tri « ⭐ Ma liste » de la table ne montre que ces cartes.</p>
  ${ids.length ? `<div class="grid">${(cs || []).map(c => { const l = byCard[c.id], px = (l || []).map(x => x.price).filter(x => x != null);
    return `<div class="tile">${img(c)}${wishStar(c.id)}
    <div class="meta"><span class="nm">${c.local_id} · ${esc(nm(c))}</span><span class="v">${eur(c.price_eur)}</span></div>
    <div class="seller"><span>${flag(c.lang)} ${esc(setName(S.sets.find(s => s.id === c.set_id)))}</span></div>
    ${l ? `<button class="btn sm" data-l="${l[0].id}">${l.length} annonce(s)${px.length ? ' · dès ' + eur(Math.min(...px)) : ''}</button>` : '<span class="small mut">Aucune annonce pour l\'instant</span>'}</div>`; }).join('')}</div>`
  : '<div class="empty">Ta liste est vide : touche ☆ sur une carte qui te manque.</div>'}`;
}

// ---------- import / export CSV du classeur ----------
function parseCSV(text) {
  const head = text.split(/\r?\n/)[0] || '';
  const sep = (head.match(/;/g) || []).length > (head.match(/,/g) || []).length ? ';' : (head.match(/\t/g) || []).length ? '\t' : ',';
  const rows = []; let f = '', row = [], q = false;
  for (let i = 0; i < text.length; i++) { const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { row.push(f); f = ''; }
    else if (ch === '\n') { row.push(f); if (row.some(x => x.trim())) rows.push(row); f = ''; row = []; }
    else if (ch !== '\r') f += ch; }
  row.push(f); if (row.some(x => x.trim())) rows.push(row);
  return rows;
}
const CSVCOL = { set: /^(set|sets?.?name|extension|edition|édition|serie|série|expansion)$/i, num: /^(num|n°|no|number|numero|numéro|card.?number|collector.?number|local.?id)$/i,
  name: /^(nom|name|carte|card|card.?name|nom.?de.?la.?carte)$/i, qty: /^(qty|quantity|quantite|quantité|nb|count|exemplaires|amount)$/i, lang: /^(lang|langue|language)$/i };
function csvRows(text) {
  const rows = parseCSV(text); if (!rows.length) return { err: 'Fichier vide.' };
  const head = rows[0].map(h => h.trim().replace(/^\uFEFF/, '')), map = {};
  for (const [k, re] of Object.entries(CSVCOL)) { const i = head.findIndex(h => re.test(h)); if (i >= 0) map[k] = i; }
  if (map.num == null && map.name == null) return { err: 'Il manque une colonne « numero » ou « nom » dans la première ligne du fichier.' };
  const out = rows.slice(1).map(r => ({ set: map.set != null ? r[map.set] : '', num: map.num != null ? r[map.num] : '', name: map.name != null ? r[map.name] : '', lang: map.lang != null ? r[map.lang] : '', qty: map.qty != null ? parseInt(r[map.qty], 10) || 1 : 1 }))
    .filter(r => (r.num || '').trim() || (r.name || '').trim());
  return out.length ? { rows: out.slice(0, 2000) } : { err: 'Aucune ligne de carte trouvée.' };
}
function csvModal() {
  modal(`<div class="form"><h2 style="margin:0">⬆️ Importer / exporter mon classeur</h2>
  <p class="small mut">Fichier <b>CSV</b> (ou texte collé) avec une première ligne de titres. Colonnes reconnues : <b>extension</b>, <b>numero</b>, <b>nom</b>, <b>quantite</b>, <b>langue</b>. Exemple :</p>
  <pre class="small mono" style="white-space:pre-wrap;margin:0">extension;numero;nom;quantite;langue
Évolutions Prismatiques;005;Phyllali;2;fr
151;025;Pikachu;1;fr</pre>
  <label class="f" style="margin-top:10px">Choisir un fichier<input type="file" id="csvf" accept=".csv,.txt,text/csv,text/plain"></label>
  <label class="f">…ou coller le contenu<textarea id="csvt" rows="5" placeholder="extension;numero;nom;quantite"></textarea></label>
  <label class="f">Langue par défaut (si la colonne manque)<select id="csvl">${Object.entries(LANGS).map(([k, v]) => `<option value="${k}" ${k === S.lang ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
  <label class="ck"><input type="checkbox" id="csvadd"> Ajouter aux quantités déjà présentes (sinon remplace)</label>
  <p class="err" id="csve"></p>
  <div class="acts"><button class="btn" id="csvgo">Analyser le fichier</button><button class="btn ghost" id="csvdl">📥 Exporter mon classeur</button></div>
  <div id="csvres"></div></div>`);
  $('#csvdl').onclick = () => csvExport();
  $('#csvf').onchange = async e => { const f = e.target.files[0]; if (f) $('#csvt').value = await f.text(); };
  $('#csvgo').onclick = async () => {
    $('#csve').textContent = ''; const txt = $('#csvt').value.trim();
    if (!txt) return $('#csve').textContent = 'Choisis un fichier ou colle le contenu.';
    const r = csvRows(txt); if (r.err) return $('#csve').textContent = r.err;
    $('#csvres').innerHTML = '<p class="small mut">Reconnaissance des cartes en cours…</p>';
    const res = [];
    for (let i = 0; i < r.rows.length; i += 200) {
      const { data, error } = await sb.rpc('csv_match', { p_rows: r.rows.slice(i, i + 200), p_lang: $('#csvl').value });
      if (error) return $('#csve').textContent = errMsg(error);
      res.push(...(data || []));
    }
    const ok = res.filter(x => x.card_id), ko = res.filter(x => !x.card_id);
    S.csv = { ok, add: $('#csvadd').checked };
    $('#csvres').innerHTML = `<div class="panel" style="margin-top:12px"><p><b>${ok.length}</b> carte(s) reconnue(s)${ko.length ? `, <b>${ko.length}</b> non trouvée(s)` : ''}.</p>
      ${ok.length ? `<ul class="small" style="max-height:160px;overflow:auto">${ok.slice(0, 60).map(x => `<li>×${x.qty} ${esc(x.label)}</li>`).join('')}${ok.length > 60 ? `<li class="mut">… et ${ok.length - 60} autres</li>` : ''}</ul>` : ''}
      ${ko.length ? `<details class="small"><summary>Lignes non reconnues</summary><ul>${ko.slice(0, 40).map(x => `<li>${esc(x.raw || '—')}</li>`).join('')}</ul><p class="mut">Astuce : ajoute la colonne « extension » ou vérifie le numéro (ex. 005 ou 5).</p></details>` : ''}
      ${ok.length ? '<button class="btn" id="csvok">Importer dans mon classeur</button>' : ''}</div>`;
    if ($('#csvok')) $('#csvok').onclick = csvApply;
  };
}
async function csvApply() {
  const { ok, add } = S.csv || {}; if (!ok?.length) return;
  $('#csvok').disabled = true; $('#csvok').textContent = 'Import en cours…';
  let n = 0;
  if (S.profile) {
    const rows = ok.map(x => ({ user_id: S.user.id, card_id: x.card_id, qty: Math.min(99, add ? (S.coll[x.card_id] || 0) + x.qty : x.qty) }));
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await sb.from('collection').upsert(rows.slice(i, i + 500));
      if (error) { toast(errMsg(error), true); break; }
      n += rows.slice(i, i + 500).length;
    }
    await loadCollection();
  } else { for (const x of ok) { await setQty(x.card_id, add ? (S.coll[x.card_id] || 0) + x.qty : x.qty); n++; } }
  Game.track('add', n); checkUnlock(); close(); toast(`${n} carte(s) importée(s) dans ton classeur`);
  if (location.hash.startsWith('#/classeur')) classeur();
}
async function csvExport() {
  const ids = Object.keys(S.coll).filter(k => S.coll[k] > 0);
  if (!ids.length) return toast('Ton classeur est vide.', true);
  const miss = ids.filter(k => !S.info[k]);
  for (let i = 0; i < miss.length; i += 1000) { const { data } = await sb.rpc('coll_info', { p_ids: miss.slice(i, i + 1000) }); for (const r of data || []) S.info[r.id] = r; }
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = ['extension;numero;nom;quantite;langue;cote_eur'];
  for (const id of ids) { const c = S.info[id]; if (!c) continue;
    lines.push([setName(S.sets.find(s => s.id === c.set_id)) || c.set_id, c.local_id, c.name_fr || c.name, S.coll[id], c.lang, c.price_eur ?? ''].map(q).join(';')); }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })), download: 'mon-classeur-sharing-cards.csv' });
  a.click(); URL.revokeObjectURL(a.href); toast('Classeur exporté en CSV');
}

// ---------- signalement ----------
const REASONS = ['Fausse carte / contrefaçon', 'Coordonnées ou vente hors appli', 'Revendeur professionnel', 'Propos insultants ou interdits', 'Annonce trompeuse (état, photo)', 'Autre'];
function reportModal(target) {
  const [type, id] = target.split(':');
  modal(`<form class="form" id="rpf"><h2 style="margin:0">Signaler</h2>
  <p class="small mut">Envoyé à la modération. Le membre visé ne sait pas qui l'a signalé.</p>
  <label class="f">Motif<select id="rpr">${REASONS.map(r => `<option>${r}</option>`).join('')}</select></label>
  <label class="f">Précisions (optionnel)<textarea id="rpn" maxlength="300"></textarea></label>
  <p class="err" id="rpe"></p><button class="btn">Envoyer le signalement</button></form>`);
  $('#rpf').onsubmit = async e => { e.preventDefault();
    const note = $('#rpn').value.trim(), reason = $('#rpr').value + (note ? ' — ' + note : '');
    const { error } = await sb.from('reports').insert({ target_type: type, target_id: id, reason });
    if (error) return $('#rpe').textContent = errMsg(error);
    close(); toast('Merci, signalement envoyé à la modération');
  };
}

// ---------- boutiques partenaires ----------
async function boutiques() {
  const { data } = await sb.from('shops').select('*').eq('status', 'published').order('city');
  const byCity = {}; for (const b of data || []) (byCity[b.city] ||= []).push(b);
  view.innerHTML = `<h2>🏪 Boutiques partenaires</h2>
  <p class="mut">Les boutiques qui font vivre la collection près de chez toi et qui relaient Sharing Cards. Passe les voir : c'est là qu'on ouvre les boosters, qu'on parle extensions et qu'on organise les soirées d'échange.</p>
  ${(data || []).length ? Object.entries(byCity).map(([city, list]) => `<h3 style="margin:18px 0 8px">${esc(city)}</h3>
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(240px,1fr))">${list.map(b => `<div class="panel">
      <b>${esc(b.name)}</b>${b.address ? `<p class="small mut" style="margin:4px 0">${esc(b.address)}${b.zip ? ' · ' + esc(b.zip) : ''}</p>` : ''}
      ${b.note ? `<p class="small" style="margin:4px 0">${esc(b.note)}</p>` : ''}
      ${b.url ? `<a class="btn sm ghost" href="${esc(b.url)}" target="_blank" rel="noopener nofollow">Voir la boutique</a>` : ''}</div>`).join('')}</div>`).join('')
  : '<div class="empty">Les premières boutiques arrivent bientôt.</div>'}
  <div class="panel" style="margin-top:20px"><h3 style="margin-top:0">Vous tenez une boutique ?</h3>
  <p class="small mut">Sharing Cards est gratuit et ne vend rien : on envoie des collectionneurs chez vous, vous affichez notre affiche près des cartes. Écris-nous depuis le <a href="#/forum">forum</a> (section Expression libre) ou via les <a href="#/legal/mentions">mentions légales</a>, on vous ajoute ici.</p>
  <a class="btn sm ghost" href="affiche.html" target="_blank">🖨️ Voir l'affiche à imprimer</a></div>`;
}

// ---------- modération (réservée aux comptes admin) ----------
const askNote = (title) => new Promise(r => {
  modal(`<form class="form" id="nf"><h2 style="margin:0">${esc(title)}</h2>
  <label class="f">Note interne / motif (optionnel)<textarea id="nt" maxlength="300"></textarea></label><button class="btn">Valider</button></form>`);
  $('#nf').onsubmit = e => { e.preventDefault(); const v = $('#nt').value.trim(); close(); r(v || null); };
  dlg.addEventListener('close', () => r(undefined), { once: true });
});
async function moderation() {
  if (!S.profile?.is_admin) { view.innerHTML = '<div class="empty">Page réservée à la modération.</div>'; return; }
  const tab = S.mtab || 'rep', { data: ov, error } = await sb.rpc('admin_overview');
  if (error) { view.innerHTML = `<div class="empty">${esc(errMsg(error))}</div>`; return; }
  view.innerHTML = `<h2>🛡️ Modération</h2>
  <div class="kpis">${[['membres', 'membres'], ['annonces', 'annonces actives'], ['offres_en_cours', 'offres en cours'], ['signalements_ouverts', 'signalements'], ['litiges', 'litiges'], ['suspendus', 'suspendus']].map(([k, n]) => `<div><b>${ov[k] ?? 0}</b><span>${n}</span></div>`).join('')}</div>
  <div class="seg wrapseg" style="margin:14px 0">${[['rep', 'Signalements'], ['dis', 'Litiges & remboursements'], ['blog', 'Blog'], ['shops', 'Boutiques'], ['scan', 'Scanner'], ['rgpd', 'RGPD & données']].map(([k, n]) => `<button data-mt="${k}" aria-pressed="${tab === k}">${n}</button>`).join('')}</div>
  <div id="mbody"><div class="skel"><div class="sk sk-card"></div></div></div>`;
  if (tab === 'rep') return modReports();
  if (tab === 'dis') return modDisputes();
  if (tab === 'blog') return modBlog();
  if (tab === 'shops') return modShops();
  if (tab === 'scan') return modScan();
  modRgpd(ov);
}
async function modReports() {
  const st = S.mstatus || 'open', { data, error } = await sb.rpc('admin_reports', { p_status: st });
  if (error) return $('#mbody').innerHTML = `<div class="empty">${esc(errMsg(error))}</div>`;
  $('#mbody').innerHTML = `<div class="seg" style="margin-bottom:12px">${[['open', 'À traiter'], ['handled', 'Traités'], ['dismissed', 'Ignorés'], ['all', 'Tous']].map(([k, n]) => `<button data-mst="${k}" aria-pressed="${st === k}">${n}</button>`).join('')}</div>
  ${(data || []).map(r => `<div class="panel mod">
    <p class="small mut" style="margin:0">#${r.id} · ${new Date(r.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} · ${esc(r.type)} · signalé par ${esc(r.reporter || '?')}${r.status !== 'open' ? ` · <span class="pill p-tr">${esc(r.status)}</span>` : ''}</p>
    <p style="margin:6px 0"><b>Motif :</b> ${esc(r.reason || '—')}</p>
    <p class="panel small" style="white-space:pre-wrap;margin:6px 0">${esc(r.content || '(contenu déjà supprimé)')}</p>
    ${r.photo ? `<img class="cimg" style="max-width:160px" src="${photoUrl(r.photo)}" alt="Photo de l'annonce signalée">` : ''}
    <p class="small">Membre visé : ${r.author_id ? `<a href="#/membre/${r.author_id}">${esc(r.author || '?')}</a>` : '—'} · ${r.reports_total || 0} signalement(s) au total${r.suspended_until ? ' · <b>déjà suspendu</b>' : ''}</p>
    <div class="acts">${r.status === 'open' ? `<button class="btn sm" data-ract="${r.id}:remove">Retirer le contenu</button><button class="btn sm ghost" data-ract="${r.id}:suspend">Suspendre 7 j</button><button class="btn sm ghost" data-ract="${r.id}:ban">Bannir</button><button class="btn sm ghost" data-ract="${r.id}:dismiss">Ignorer</button>` : ''}${r.suspended_until ? `<button class="btn sm ghost" data-ract="${r.id}:unsuspend">Lever la suspension</button>` : ''}${r.author_id ? `<button class="btn sm ghost" data-rstat="${r.author_id}">Remettre ses trophées à zéro</button>` : ''}</div>
    ${r.note ? `<p class="small mut">Note : ${esc(r.note)}</p>` : ''}</div>`).join('') || '<div class="empty">Rien à traiter 🎉</div>'}`;
}
async function modDisputes() {
  const { data, error } = await sb.rpc('admin_disputes');
  if (error) return $('#mbody').innerHTML = `<div class="empty">${esc(errMsg(error))}</div>`;
  $('#mbody').innerHTML = (data || []).map(o => `<div class="panel mod">
    <p class="small mut" style="margin:0">${esc(o.id.slice(0, 8))} · ${new Date(o.updated_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} · <span class="pill p-PL">${esc(o.status)}</span>${o.refund_requested ? ` · remboursement ${o.refunded_at ? 'effectué' : 'en attente'}` : ''}</p>
    <h3 style="margin:6px 0">${esc(o.card || '?')} <span class="pill p-${esc(o.condition || 'NM')}">${esc(o.condition || '')}</span></h3>
    <p class="small">Acheteur <a href="#/membre/${o.buyer_id}">${esc(o.buyer || '?')}</a> · Vendeur <a href="#/membre/${o.seller_id}">${esc(o.seller || '?')}</a> · ${o.trade ? 'échange' : 'vente'} ${eur(o.cash)}${o.fee ? ` (+ ${eur(o.fee)} de frais)` : ''}${o.has_payment ? '' : ' · <b>pas de paiement Stripe</b> (mode test)'}</p>
    <p class="small mut">Suivi vendeur ${esc(o.seller_tracking || '—')} · suivi acheteur ${esc(o.buyer_tracking || '—')} · reçu par l'acheteur : ${o.buyer_received ? 'oui' : 'non'}${o.auth_score != null ? ` · contrôle de l'annonce ${o.auth_score}/100` : ''}</p>
    ${(o.checks || []).map(c => `<p class="small">🔍 contrôle à la réception : ${c.score}/100 — ${esc(c.verdict || '')}</p>`).join('')}
    ${o.photo ? `<img class="cimg" style="max-width:160px" src="${photoUrl(o.photo)}" alt="Photo de l'annonce">` : ''}
    <details class="small" style="margin:8px 0"><summary>Messages (${(o.messages || []).length})</summary>${(o.messages || []).map(m => `<p style="margin:4px 0"><b>${esc(m.who || '?')}</b> : ${esc(m.body)}</p>`).join('') || '<p class="mut">aucun</p>'}</details>
    <div class="acts"><button class="btn sm" data-oact="${o.id}:release">Verser au vendeur</button><button class="btn sm ghost" data-oact="${o.id}:refund">Rembourser l'acheteur</button><button class="btn sm ghost" data-oact="${o.id}:reopen">Rouvrir (sans décision)</button><button class="btn sm ghost" data-oact="${o.id}:note">Note</button></div>
    ${o.admin_note ? `<p class="small mut">Note : ${esc(o.admin_note)}</p>` : ''}</div>`).join('') || '<div class="empty">Aucun litige en cours 🎉</div>';
}
function modRgpd(ov) {
  const p = ov?.a_purger || {}, last = ov?.derniere_purge;
  $('#mbody').innerHTML = `<div class="panel"><h3 style="margin-top:0">Purge automatique (RGPD)</h3>
  <p class="small mut">Chaque nuit à 4 h 23, l'appli efface : messages et posts de plus de 3 ans, contrôles visuels de plus de 2 ans, signalements traités de plus d'un an ; et anonymise les comptes sans visite depuis 3 ans (sauf transaction en cours). Les transactions terminées sont conservées sans nom (obligation comptable).</p>
  <div class="kpis"><div><b>${p.comptes_inactifs ?? 0}</b><span>comptes inactifs à anonymiser</span></div><div><b>${p.messages ?? 0}</b><span>messages de +3 ans</span></div><div><b>${p.posts ?? 0}</b><span>posts de +3 ans</span></div><div><b>${ov?.remboursements_a_faire ?? 0}</b><span>remboursements en attente</span></div></div>
  <p class="small">Dernière purge : ${last ? new Date(last.at).toLocaleString('fr-FR') + ' · ' + esc(JSON.stringify(last.result)) : 'jamais'}</p>
  <button class="btn sm" data-purge>Lancer la purge maintenant</button></div>`;
}
async function modBlog() {
  const { data, error } = await sb.rpc('admin_blog', { p_action: 'list' });
  if (error) return $('#mbody').innerHTML = `<div class="empty">${esc(errMsg(error))}</div>`;
  $('#mbody').innerHTML = `<div class="panel"><h3 style="margin-top:0">Articles</h3>
  <p class="small mut">Un article est généré automatiquement chaque lundi à partir des cotes et des extensions, et reste en <b>brouillon</b> jusqu'à ce que tu le publies. Les commentaires d'un article arrivent dans la section « Autour des articles » du forum.</p>
  <button class="btn sm" data-bgen>✍️ Générer un article maintenant</button></div>
  ${(data || []).map(a => `<div class="panel mod"><p class="small mut" style="margin:0">${esc(a.tag || '')} · créé le ${new Date(a.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} · <span class="pill p-${a.status === 'published' ? 'NM' : 'GD'}">${esc(a.status)}</span> · ${a.comments} commentaire(s)</p>
    <h3 style="margin:6px 0">${esc(a.title)}</h3><p class="small">${esc(a.excerpt || '')}</p>
    <details class="small"><summary>Lire / modifier</summary><pre style="white-space:pre-wrap">${esc(a.body || '')}</pre></details>
    <div class="acts"><a class="btn sm ghost" href="#/blog/${esc(a.slug)}">Aperçu</a>
    ${a.status === 'published' ? `<button class="btn sm ghost" data-bact="${a.id}:unpublish">Dépublier</button>` : `<button class="btn sm" data-bact="${a.id}:publish">Publier</button>`}
    <button class="btn sm ghost" data-bedit="${a.id}">Modifier</button><button class="btn sm ghost" data-bact="${a.id}:trash">Corbeille</button></div></div>`).join('') || '<div class="empty">Aucun article pour l\'instant : touche « Générer un article maintenant ».</div>'}`;
}
// vraies mesures du scanner, pas des estimations
async function modScan() {
  const { data, error } = await sb.rpc('scan_perf');
  if (error) return $('#mbody').innerHTML = `<div class="empty">${esc(errMsg(error))}</div>`;
  const noms = { local: '🖼️ Moteur local (dessin)', ia: '🤖 IA de lecture', 'local-doute': '🖼️ Local, sans certitude', ocr: '🔢 Lecture du numéro', abandon: '⏱️ Abandon (temps écoulé)' };
  $('#mbody').innerHTML = `<div class="panel"><h3 style="margin-top:0">Temps réels du scanner (14 derniers jours)</h3>
  <p class="small mut">Mesuré sur les scans des membres connectés, du déclic au résultat. « Médiane » = la moitié des scans sont plus rapides.</p>
  ${(data || []).length ? `<table class="condtab"><tbody><tr><th>Moteur</th><td>Scans</td><td>Médiane</td><td>90 %</td><td>Pire</td><td class="small">Modèle</td></tr>
    ${data.map(r => `<tr><th>${esc(noms[r.source] || r.source)}</th><td>${r.scans}</td><td>${String(r.median_s).replace('.', ',')} s</td><td>${String(r.p90_s).replace('.', ',')} s</td><td>${String(r.max_s).replace('.', ',')} s</td><td class="small mut">${esc(r.modele || '—')}</td></tr>`).join('')}</tbody></table>`
  : '<p class="small mut">Aucun scan enregistré pour l\'instant : fais quelques scans connecté, les chiffres apparaîtront ici.</p>'}
  <p class="small mut">Garde-fous actuels : une carte est abandonnée au bout de <b>40 s</b>, l'IA au bout de <b>22 s</b>, et une page est traitée <b>3 cases à la fois</b>.</p></div>`;
}
async function modShops() {
  const { data, error } = await sb.rpc('admin_shops', { p_action: 'list' });
  if (error) return $('#mbody').innerHTML = `<div class="empty">${esc(errMsg(error))}</div>`;
  const f = (id, lbl, val = '', ph = '') => `<label class="f">${lbl}<input id="${id}" value="${esc(val)}" placeholder="${esc(ph)}" maxlength="120"></label>`;
  $('#mbody').innerHTML = `<div class="panel"><h3 style="margin-top:0">Ajouter une boutique</h3>
    <form class="form" id="shf"><div class="row2">${f('shn', 'Nom')}${f('shc', 'Ville')}</div>
    <div class="row2">${f('sha', 'Adresse')}${f('shz', 'Code postal')}</div>
    ${f('shu', 'Site ou page (facultatif)', '', 'https://…')}${f('sho', 'Petite phrase (facultatif)', '', 'Tournois le samedi, gros rayon cartes…')}
    <p class="err" id="sherr"></p><button class="btn sm">Ajouter</button></form></div>
    ${(data || []).map(b => `<div class="panel mod"><b>${esc(b.name)}</b> <span class="small mut">${esc(b.city)}${b.zip ? ' · ' + esc(b.zip) : ''}${b.status !== 'published' ? ' · <span class="pill p-PL">masquée</span>' : ''}</span>
      ${b.address ? `<p class="small mut" style="margin:4px 0">${esc(b.address)}</p>` : ''}${b.note ? `<p class="small">${esc(b.note)}</p>` : ''}
      <div class="acts">${b.status === 'published' ? `<button class="btn sm ghost" data-shact="${b.id}:hide">Masquer</button>` : `<button class="btn sm" data-shact="${b.id}:show">Afficher</button>`}</div></div>`).join('')
    || '<div class="empty">Aucune boutique pour l\'instant.</div>'}
    <p class="small mut">La page publique est <a href="#/boutiques">#/boutiques</a>, elle est aussi en bas de chaque page.</p>`;
  $('#shf').onsubmit = async e => { e.preventDefault();
    const patch = { name: $('#shn').value.trim(), city: $('#shc').value.trim(), address: $('#sha').value.trim(), zip: $('#shz').value.trim(), url: $('#shu').value.trim(), note: $('#sho').value.trim() };
    if (!patch.name || !patch.city) return $('#sherr').textContent = 'Le nom et la ville sont obligatoires.';
    const { error: er } = await sb.rpc('admin_shops', { p_action: 'add', p_patch: patch });
    if (er) return $('#sherr').textContent = errMsg(er);
    toast('Boutique ajoutée'); moderation(); };
}
async function modBlogEdit(id) {
  const { data } = await sb.rpc('admin_blog', { p_action: 'list' });
  const a = (data || []).find(x => x.id === id); if (!a) return;
  modal(`<form class="form" id="bef"><h2 style="margin:0">Modifier l'article</h2>
  <label class="f">Titre<input id="bet" maxlength="140" value="${esc(a.title)}"></label>
  <label class="f">Chapeau<input id="bee" maxlength="240" value="${esc(a.excerpt || '')}"></label>
  <label class="f">Rubrique<input id="beg" maxlength="30" value="${esc(a.tag || '')}"></label>
  <label class="f">Texte (markdown : ## titre, - liste, **gras**)<textarea id="beb" rows="14">${esc(a.body || '')}</textarea></label>
  <button class="btn">Enregistrer</button></form>`);
  $('#bef').onsubmit = async e => { e.preventDefault();
    const patch = { title: $('#bet').value.trim(), excerpt: $('#bee').value.trim(), tag: $('#beg').value.trim(), body: $('#beb').value };
    const { error } = await sb.rpc('admin_blog', { p_action: 'edit', p_id: id, p_patch: patch });
    close(); toast(error ? errMsg(error) : 'Article enregistré', !!error); if (!error) moderation(); };
}
async function modAct(v) {
  const [id, action] = v.split(':');
  const titles = { remove: 'Retirer ce contenu', suspend: 'Suspendre le membre 7 jours', ban: 'Bannir définitivement ce membre', dismiss: 'Ignorer ce signalement', unsuspend: 'Lever la suspension' };
  const note = await askNote(titles[action] || 'Action de modération');
  if (note === undefined) return;
  const { error } = await sb.rpc('admin_act', { p_report: +id, p_action: action, p_note: note });
  toast(error ? errMsg(error) : 'Action enregistrée', !!error); if (!error) moderation();
}
async function modOffer(v) {
  const i = v.indexOf(':'), id = v.slice(0, i), action = v.slice(i + 1);
  const titles = { release: 'Verser l\'argent au vendeur', refund: 'Rembourser l\'acheteur', reopen: 'Rouvrir la transaction', note: 'Note interne' };
  const note = await askNote(titles[action] || 'Décision');
  if (note === undefined) return;
  const { error } = await sb.rpc('admin_offer_resolve', { p_offer: id, p_action: action, p_note: note });
  toast(error ? errMsg(error) : 'Décision enregistrée', !!error); if (!error) moderation();
}

// ---------- événements ----------
document.addEventListener('click', async e => {
  const t = e.target.closest('[data-set],[data-f],[data-tog],[data-iq],[data-dq],[data-put],[data-l],[data-buy],[data-trade],[data-rmlist],[data-report],[data-act],[data-ot],[data-am],[data-ts],[data-card],[data-close],[data-delpost],[data-scan],[data-express],[data-names],[data-connect],[data-auth],[data-export],[data-delacct],[data-prep],[data-label],[data-dl],[data-paylbl],[data-ordlbl],[data-pickrelay],[data-avk],[data-avh],[data-wish],[data-csv],[data-mt],[data-mst],[data-ract],[data-oact],[data-purge],[data-fs],[data-vote],[data-bgen],[data-bact],[data-bedit],[data-rstat],[data-editpost],[data-shact],[data-photos],[data-gal]');
  if (!t) return;
  const d = t.dataset;
  if (d.set) { S.set = d.set; classeur(); }
  else if (d.f) { S.filter = d.f; classeur(); }
  else if (d.tog) { if (!S.coll[d.tog]) { await setQty(d.tog, 1); Game.track('add'); await classeur(); checkUnlock(); } else if (S.coll[d.tog] > 1) listForm(d.tog); else cardInfoModal(S.cards[d.tog]); }
  else if (d.iq) { await setQty(d.iq, (S.coll[d.iq] || 0) + 1); Game.track('add'); await classeur(); checkUnlock(); }
  else if (d.dq) { await setQty(d.dq, (S.coll[d.dq] || 0) - 1); classeur(); }
  else if (d.put) listForm(d.put);
  else if (d.l) listingModal(S.listings.find(l => l.id === d.l));
  else if (d.buy) { const l = S.listings.find(x => x.id === d.buy); if (!needAccount()) buyForm(l); }
  else if (d.trade) tradeForm(S.listings.find(x => x.id === d.trade));
  else if (d.rmlist) { const { error } = await sb.from('listings').update({ status: 'removed' }).eq('id', d.rmlist); if (error) toast(errMsg(error), true); else { toast('Annonce retirée'); close(); route(); } }
  else if (d.report) { if (needAccount()) return; reportModal(d.report); }
  else if (d.wish) toggleWish(d.wish);
  else if ('csv' in d) csvModal();
  else if (d.mt) { S.mtab = d.mt; moderation(); }
  else if (d.mst) { S.mstatus = d.mst; modReports(); }
  else if (d.ract) modAct(d.ract);
  else if (d.oact) modOffer(d.oact);
  else if ('purge' in d) { const { data, error } = await sb.rpc('admin_purge'); toast(error ? errMsg(error) : 'Purge faite : ' + JSON.stringify(data), !!error); if (!error) moderation(); }
  else if (d.act) act(d.o, d.act);
  else if (d.prep) prepShip(d.prep);
  else if (d.dl) dlLabel(d.dl);
  else if (d.paylbl) payLabel(d.paylbl);
  else if (d.ordlbl) { const [oid, mode] = d.ordlbl.split(':'); const { data, error } = await sb.rpc('order_label', { p_offer: oid, p_mode: mode }); if (error) return toast(errMsg(error), true); payLabel(data.id); }
  else if ('pickrelay' in d) pickRelay();
  else if ('label' in d) printLabel();
  else if (d.avk !== undefined) { S.pav = [+d.avk, S.pav?.[1] ?? 0]; drawAvPick(); }
  else if (d.avh !== undefined) { S.pav = [S.pav?.[0] ?? 0, +d.avh]; drawAvPick(); }
  else if (d.ot) { S.otab = d.ot; offres(); }
  else if (d.am) { const em = $('#ae')?.value; S.amode = d.am; await compte(); if (em && $('#ae')) $('#ae').value = em; }
  else if (d.ts !== undefined) { S.tset = d.ts || null; document.querySelectorAll('#tset button').forEach(b => b.setAttribute('aria-pressed', b === t)); drawListings(); }
  else if (d.card) { S.tq = S.cards[d.card]?.name || ''; }
  else if ('close' in d) close();
  else if (d.auth) openAuth(S.cards[d.auth], authH(), { listingId: d.lid, offerId: d.oid });
  else if ('export' in d) exportData();
  else if ('delacct' in d) deleteAccount();
  else if ('scan' in d) scanModal(d.scan || 'add');
  else if ('express' in d) expressModal();
  else if ('names' in d) nameSearch();
  else if ('connect' in d) { const { data, error } = await sb.functions.invoke('payments/connect'); if (error || !data?.url) return toast(data?.error || 'Activation des ventes bientôt disponible.', true); location.href = data.url; }
  else if (d.delpost) { if (!confirm('Supprimer ce message ? C\'est définitif.')) return; const { error } = await sb.from('posts').delete().eq('id', d.delpost); if (error) return toast(errMsg(error), true); toast('Message supprimé'); if (location.hash === `#/forum/t/${d.delpost}`) location.hash = "#/forum"; else route(); }
  else if (d.editpost) editPost(+d.editpost);
  else if (d.fs) location.hash = `#/forum/${d.fs}`;
  else if (d.vote) votePost(+d.vote);
  else if ('bgen' in d) { t.disabled = true; t.textContent = 'Écriture en cours…';
    const { data, error } = await sb.functions.invoke('blog/generate');
    toast(error || data?.error ? (data?.error || 'Génération impossible') : `Brouillon prêt : ${data.article.title}`, !!(error || data?.error));
    moderation(); }
  else if (d.bact) { const [id, action] = d.bact.split(':');
    const { error } = await sb.rpc('admin_blog', { p_action: action, p_id: id });
    toast(error ? errMsg(error) : 'C\'est fait', !!error); if (!error) moderation(); }
  else if (d.photos) photosModal(d.photos);
  else if (d.gal) { const m = $('#galmain'); if (m) m.src = d.gal; }
  else if (d.bedit) modBlogEdit(d.bedit);
  else if (d.shact) { const [id, action] = d.shact.split(':');
    const { error } = await sb.rpc('admin_shops', { p_action: action, p_id: id });
    toast(error ? errMsg(error) : 'C\'est fait', !!error); if (!error) moderation(); }
  else if (d.rstat) { const { error } = await sb.rpc('admin_reset_stats', { p_user: d.rstat });
    toast(error ? errMsg(error) : 'Trophées et compteurs remis à zéro', !!error); }
});
document.addEventListener('input', e => { if (e.target.id === 'tq') { S.tq = e.target.value; drawListings(); } });
document.addEventListener('change', e => {
  const id = e.target.id;
  if (id === 'tsort') { S.tsort = e.target.value; drawListings(); }
  if (id === 'plang') { S.lang = e.target.value; try { localStorage.setItem('tdd_lang', S.lang); } catch { } pickDefaultSet(); classeur(); }
  if (id === 'pset') { S.enCat = e.target.value === '__energy'; if (!S.enCat) S.set = e.target.value; try { sessionStorage.setItem('en_cat', S.enCat ? '1' : ''); } catch { } classeur(); }
});
document.addEventListener('submit', async e => {
  const rf = e.target.closest('[data-review]');
  if (rf) { e.preventDefault(); const [sel, inp] = rf.querySelectorAll('select,input');
    const { error } = await sb.from('reviews').insert({ offer_id: rf.dataset.review, target_id: rf.dataset.target, stars: +sel.value, comment: inp.value.trim() || null });
    if (error) return toast(errMsg(error), true); toast('Merci pour ton avis !'); return offres(); }
  const f = e.target.closest('[data-chat]'); if (!f) return; e.preventDefault();
  const inp = f.querySelector('input'), out = $('#e-' + f.dataset.chat);
  if (!inp.value.trim() || !guardInput(inp, out)) return;
  const { error } = await sb.from('messages').insert({ offer_id: f.dataset.chat, body: inp.value.trim() });
  if (error) return out.textContent = errMsg(error);
  inp.value = ''; loadChat(f.dataset.chat);
});
dlg.addEventListener('click', e => { if (e.target === dlg) close(); });
dlg.addEventListener('close', dlgClosed);
// réglage de l'aide de l'IA (page Compte)
document.addEventListener('click', e => { if (e.target.id !== 'aitog') return;
  let on = false; try { on = localStorage.getItem('ai_ok') === '1'; on ? localStorage.removeItem('ai_ok') : localStorage.setItem('ai_ok', '1'); } catch { }
  S.aiNo = false; const b = $('#aist'); if (b) b.textContent = on ? 'demandée à chaque fois' : 'activée'; });
// fenêtre fermée dans le classeur : on le redessine (quantités à jour) sans bouger de place
dlg.addEventListener('close', async () => { if (!location.hash.startsWith('#/classeur')) return; const y = scrollY; S.restoring = true;
  try { await classeur(); } finally { requestAnimationFrame(() => { window.scrollTo(0, y); S.restoring = false; }); } });

// temps réel : nouveaux messages / offres
function realtime() {
  if (!S.user || realtime.on) return; realtime.on = true;
  sb.channel('me').on('postgres_changes', { event: '*', schema: 'public', table: 'offers' }, () => { if (location.hash.startsWith('#/offres')) offres(); else $('#offdot').hidden = false; })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, p => { if ($('#m-' + p.new.offer_id)) loadChat(p.new.offer_id); else $('#offdot').hidden = false; })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'auctions' }, p => { const a = p.new; if (!leads.has(a.listing_id) || a.top_bidder === S.user.id) return;
      leads.delete(a.listing_id); saveLeads(); if (!a.closed) toast(`🔨 Tu as été surenchéri (${eur(a.current_bid)}) : retourne sur la table pour relancer !`, true); }).subscribe();
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { });
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.install = e; });
sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_IN' && !S.user) loadSession().then(() => { realtime(); route(); }); });
// position de lecture mémorisée par page (classeur, table, forum…)
S.scroll = {};
addEventListener('scroll', () => { if (S.restoring) return; const r = location.hash.replace(/^#\/?/, '').split('/')[0]; S.scroll[r] = scrollY; }, { passive: true });
window.addEventListener('hashchange', route);
{ let n = 0, tm; $('.logo').addEventListener('click', () => { n++; clearTimeout(tm); tm = setTimeout(() => n = 0, 2500); if (n >= 7) { n = 0; Game.flag('logo'); checkUnlock(); } }); }
document.addEventListener('click', e => { if (e.target.closest('[data-intro]')) { e.preventDefault(); playIntro(true); } });
Game.init({ bump: (k, n) => { sb.rpc('bump', { p_k: k, p_n: n }); } });
initFx();
initCritters({
  getCard: () => { const l = Object.values(S.cards).filter(c => c.image); const c = l[Math.floor(Math.random() * l.length)]; return c ? c.image + '/low.webp' : null; },
  onCatch: () => { Game.track('catch'); checkUnlock(); }
});
view.innerHTML = `<div class="skel"><div class="sk sk-ban"></div><div class="grid">${'<div class="sk sk-card"></div>'.repeat(8)}</div></div>`;
await Promise.all([loadCatalog(), loadSession()]);
realtime();
route();
checkUnlock();

// ---------- avatar, profil public, envoi ----------
function drawAvPick() {
  const box = $('#avpick'); if (!box) return; const [k, h] = S.pav || [-1, 0];
  box.innerHTML = `<div class="avgrid">${CRITTER_NAMES.map((n, i) => `<button type="button" class="avopt ${i === k ? 'on' : ''}" data-avk="${i}" title="${n}" aria-label="${n}">${critterSVG(i, h)}</button>`).join('')}</div>
    <div class="avhues">${HUES.map((x, i) => `<button type="button" class="hue ${i === h ? 'on' : ''}" data-avh="${i}" style="background:hsl(${x} 75% 55%)" aria-label="Couleur ${i + 1}"></button>`).join('')}</div>`;
}
async function membre() {
  const id = location.hash.split('/')[2]; if (!id) return home();
  const [{ data: p }, { data: col }, { data: ls }, { data: wl }] = await Promise.all([
    sb.from('public_profiles').select('*').eq('id', id).maybeSingle(),
    sb.rpc('public_collection', { p_user: id }),
    sb.from('listings').select('*, card:cards(*)').eq('user_id', id).eq('status', 'active').order('created_at', { ascending: false }).limit(24),
    sb.rpc('public_wishlist', { p_user: id })
  ]);
  if (!p) { view.innerHTML = '<div class="empty">Membre introuvable.</div>'; return; }
  S.pseudos[id] = p; remember((ls || []).map(l => l.card));
  const all = Object.values(Game.BADGES).flat(), mine = id === S.user?.id;
  const bdg = (p.badges || []).map(b => all.find(x => x.id === b)).filter(Boolean).sort((a, b) => b.tier - a.tier);
  view.innerHTML = `<section class="panel prof th-${p.theme || 'felt'}">
    <div class="prof-av">${av(p.pseudo, p)}</div>
    <div><h1 style="font-size:clamp(22px,4vw,32px)">${esc(p.pseudo)} ${p.passionne ? '<span class="badge-coll">🏅 Collectionneur passionné</span>' : ''}</h1>
      <p class="small mut">${stars(p)} · ${p.trades_done || 0} transaction(s)${p.verified ? ' · ✔ vendeur vérifié' : ''}${p.region ? ' · ' + esc(p.region) : ''} · membre depuis ${new Date(p.created_at).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}</p>
      ${p.bio ? `<p>${esc(p.bio)}</p>` : ''}${p.fav ? `<p class="small">❤️ Pokémon préféré : <b>${esc(p.fav)}</b></p>` : ''}
      ${mine ? '<a class="btn sm ghost" href="#/compte">Modifier mon profil</a>' : ''}</div></section>
  <h2>Collection</h2>${!col || col.private ? '<div class="panel small mut">🔒 Collection privée.</div>' : `<div class="panel"><div class="stats" style="margin:0"><div><b>${col.cards}</b><span class="mut small">cartes différentes</span></div><div><b>${col.qty}</b><span class="mut small">cartes au total</span></div></div>
    ${col.sets.length ? `<div class="setbars">${col.sets.map(x => `<div><span class="small">${flag(x.lang)} ${esc(x.name)}</span><div class="bar2"><i style="width:${Math.min(100, x.pct || 0)}%"></i></div><span class="small mono">${x.own}/${x.total}</span></div>`).join('')}</div>` : ''}</div>`}
  ${wl && !wl.private && wl.cards?.length ? `<h2>⭐ Ses cartes recherchées</h2><div class="grid">${wl.cards.map(c => `<div class="tile">${c.image_url || c.image ? `<img class="cimg" loading="lazy" src="${c.image_url || c.image + '/low.webp'}" alt="${esc(c.name)}">` : ''}<div class="meta"><span class="nm">${esc(c.local_id)} · ${esc(c.name)}</span><span class="v">${eur(c.price)}</span></div><div class="seller"><span>${flag(c.lang)} ${esc(c.set || '')}</span>${S.coll[c.card_id] > 1 ? '<span class="pill p-tr">tu l\'as en double</span>' : ''}</div></div>`).join('')}</div>` : ''}
  <h2>Trophées</h2>${!p.show_badges ? '<div class="panel small mut">🔒 Trophées privés.</div>' : bdg.length ? `<div class="bdgs">${bdg.map(b => `<span class="bdg t${b.tier}" title="${esc(b.desc || '')}">${b.ic} ${esc(b.name)}</span>`).join('')}</div>` : '<div class="panel small mut">Pas encore de trophée.</div>'}
  <h2>Ses doubles sur la table</h2><div class="grid">${(ls || []).map(l => `<button class="tile" data-l="${l.id}">${img(l.card)}<div class="meta"><span class="nm">${esc(nm(l.card))}</span><span class="v">${l.price ? eur(l.price) : '⇄'}</span></div></button>`).join('') || '<p class="mut">Aucun double posé pour le moment.</p>'}</div>`;
  S.listings = [...(S.listings || []).filter(x => !ls?.some(y => y.id === x.id)), ...(ls || [])];
}
async function prepShip(oid) {
  const [{ data: to, error }, { data: me }] = await Promise.all([sb.rpc('offer_address', { p_offer: oid }), sb.from('addresses').select('*').eq('user_id', S.user.id).maybeSingle()]);
  if (error) return toast(errMsg(error), true);
  const fmt = a => a ? `${esc(a.name)}<br>${esc(a.line1)}${a.line2 ? '<br>' + esc(a.line2) : ''}<br>${esc(a.zip)} ${esc(a.city)}<br>${esc(a.country)}` : '';
  S.lbl = { to: fmt(to), from: fmt(me), ref: oid.slice(0, 8).toUpperCase() };
  modal(`<div class="form"><h2 style="margin:0">📦 Préparer l'envoi</h2>
    ${to?.name ? `<div class="panel"><p class="small mut" style="margin:0 0 4px">Destinataire</p><p style="margin:0">${S.lbl.to}</p></div>` : '<p class="err">Ton partenaire n\'a pas encore renseigné son adresse. Préviens-le dans la messagerie de l\'offre.</p>'}
    ${!me ? '<p class="small err">Renseigne aussi <a href="#/compte">ton adresse</a> (expéditeur, en cas de retour).</p>' : ''}
    <ol class="small"><li>Emballe : sleeve → toploader → cartons → enveloppe à bulles. <a href="#/guide" target="_blank">Guide illustré</a></li>
    <li>Achète un envoi <b>suivi</b> : <a href="https://www.laposte.fr/lettre-suivie" target="_blank" rel="noopener">Lettre suivie en ligne</a> (moins de 50 €) ou Colissimo (au-delà).</li>
    <li>Imprime l'étiquette ci-dessous et colle-la, puis dépose le colis.</li><li>Clique « J'ai expédié » et colle le numéro de suivi.</li></ol>
    <div class="acts">${to?.name ? '<button class="btn" data-label>🖨️ Imprimer l\'étiquette</button>' : ''}<button class="btn ghost" data-act="ship" data-o="${oid}">J'ai expédié</button></div></div>`);
}
function printLabel() {
  const L = S.lbl, w = window.open('', '_blank'); if (!w || !L) return toast('Autorise les fenêtres pop-up pour imprimer.', true);
  w.document.write(`<!doctype html><meta charset="utf-8"><title>Étiquette ${L.ref}</title><style>@page{size:A6 landscape;margin:6mm}body{font:15px/1.35 system-ui,sans-serif;margin:0}
  .l{border:2px solid #000;border-radius:6px;padding:10px 14px;max-width:140mm}.f{font-size:11px;border-bottom:1px dashed #000;padding-bottom:6px;margin-bottom:8px}.t{font-size:19px;font-weight:700}
  .r{display:flex;justify-content:space-between;font-size:11px;margin-top:8px}.np{font-weight:800;letter-spacing:.1em}</style>
  <div class="l"><div class="f"><b>Expéditeur :</b><br>${L.from || '—'}</div><div>À :</div><div class="t">${L.to}</div>
  <div class="r"><span class="np">NE PAS PLIER</span><span>Sharing Cards · réf. ${L.ref}</span></div></div><script>onload=()=>print()<\/script>`);
  w.document.close();
}

// ---------- livraison : bordereaux prépayés ----------
const SHIP = () => [['relay', '📍', 'Point relais', S.st.ship_relay ?? 3.9, 'Bordereau prépayé fourni, dépôt en relais'], ['home', '🏠', 'Colissimo domicile', S.st.ship_home ?? 6.9, 'Bordereau prépayé, assuré, remise à domicile'], ['manual', '✉️', 'Lettre suivie', 0, 'Le vendeur achète l\'envoi lui-même (moins cher, sans bordereau fourni)']];
function buyForm(l) {
  const f = buyerFee(l.price), rec = l.price >= 50 ? 'home' : 'relay';
  $('#ofr').innerHTML = `<div class="panel"><h3 style="margin:0 0 8px">Livraison</h3><div class="shipopts">${SHIP().map(([k, i, n, p, d]) => `<label class="shipopt"><input type="radio" name="shm" value="${k}" ${k === rec ? 'checked' : ''}><span><b>${i} ${n}</b> <span class="mono">${p ? eur(p) : 'à voir avec le vendeur'}</span>${k === rec ? ' <span class="pill p-NM">conseillé</span>' : ''}<small>${d}</small></span></label>`).join('')}</div>
    <p class="small" id="relayline" style="margin:8px 0 0"></p>
    <dl class="kv" style="margin-top:12px"><dt>Carte</dt><dd>${eur(l.price)}</dd><dt>Protection acheteur</dt><dd>${eur(f)}</dd><dt>Livraison</dt><dd id="shp"></dd><dt><b>Total</b></dt><dd><b id="tot"></b></dd></dl>
    <p class="small mut">Le vendeur accepte d'abord. Tu paies ensuite : l'argent reste bloqué jusqu'à ce que tu confirmes la réception. Le bordereau est généré pour le vendeur, rien à faire de ton côté.</p>
    ${gtip('paiement', 'Paiement bloqué, livraison, réception : comment ça marche ?')}
    <button class="btn" id="cbuy">Confirmer l'offre d'achat</button><p class="err" id="berr"></p>
    ${disc('deal', 'ship')}</div>`;
  const upd = async () => { const m = $('#ofr input[name=shm]:checked').value, p = SHIP().find(x => x[0] === m)[3];
    $('#shp').textContent = p ? eur(p) : '—'; $('#tot').textContent = eur(l.price + f + p);
    if (m === 'relay') { const { data: a } = await sb.from('addresses').select('relay').eq('user_id', S.user.id).maybeSingle(); $('#relayline').innerHTML = `📍 Ton point relais : <b>${esc(a?.relay?.name || 'pas encore choisi')}</b> <button class="btn sm ghost" data-pickrelay>${a?.relay ? 'Changer' : 'Choisir'}</button>`; }
    else $('#relayline').innerHTML = ''; };
  $('#ofr').onchange = upd; upd();
  $('#cbuy').onclick = async () => { const m = $('#ofr input[name=shm]:checked').value;
    if (m !== 'manual') { const { data: a } = await sb.from('addresses').select('relay').eq('user_id', S.user.id).maybeSingle();
      if (!a) return $('#berr').innerHTML = 'Renseigne d\'abord ton adresse dans <a href="#/compte">Compte</a>.';
      if (m === 'relay' && !a.relay) return $('#berr').textContent = 'Choisis ton point relais.'; }
    sendOffer(l, l.price, [], m); };
}
async function pickRelay() {
  const { data: a } = await sb.from('addresses').select('zip').eq('user_id', S.user.id).maybeSingle();
  if (!a) return toast('Renseigne d\'abord ton adresse dans Compte.', true);
  const box = document.createElement('div'); box.className = 'relaypick panel';
  box.innerHTML = `<div class="acts"><input id="rzip" value="${esc(a.zip)}" inputmode="numeric" style="max-width:140px" aria-label="Code postal"><button class="btn sm" id="rgo">Chercher</button><button class="btn sm ghost" id="rx">Fermer</button></div><div id="rlist" class="small mut">…</div>`;
  document.body.appendChild(box);
  const go = async () => { const { data, error } = await sb.functions.invoke('shipping/relays?zip=' + encodeURIComponent($('#rzip').value), { method: 'GET' });
    if (error || data?.error) return $('#rlist').textContent = data?.error || 'Recherche indisponible.';
    $('#rlist').innerHTML = (data.test ? '<p class="small">Mode test : points relais fictifs.</p>' : '') + data.relays.map((r, i) => `<button class="relay" data-i="${i}"><b>${esc(r.name)}</b><span>${esc(r.address)} · ${esc(r.distance || '')}</span></button>`).join('');
    $('#rlist').onclick = async e => { const b = e.target.closest('.relay'); if (!b) return; const r = data.relays[+b.dataset.i];
      const { error } = await sb.from('addresses').update({ relay: { id: r.id, name: r.name, address: r.address } }).eq('user_id', S.user.id);
      if (error) return toast(errMsg(error), true); box.remove(); toast('Point relais enregistré'); if ($('#myrelay')) $('#myrelay').textContent = r.name; $('#ofr')?.dispatchEvent(new Event('change')); }; };
  $('#rgo').onclick = go; $('#rx').onclick = () => box.remove(); go();
}
async function fillShips() {
  const boxes = [...document.querySelectorAll('.shipbox')]; if (!boxes.length) return;
  const { data: sh } = await sb.from('shipments').select('*').in('offer_id', boxes.map(b => b.dataset.shipo)).eq('sender_id', S.user.id);
  const by = Object.fromEntries((sh || []).map(x => [x.offer_id, x]));
  const TR = ['Étiquette créée', 'Déposé', 'En transit', 'Livré'], idx = { created: -1, label_ready: 0, in_transit: 2, delivered: 3 };
  for (const b of boxes) {
    const x = by[b.dataset.shipo], oid = b.dataset.shipo;
    if (x?.label_path) b.innerHTML = `<div class="shipok"><button class="btn" data-dl="${x.id}">📄 Télécharger mon bordereau</button><span class="small">Suivi : <span class="mono">${esc(x.tracking)}</span>${x.provider === 'test' ? ' <span class="pill p-GD">test</span>' : ''}</span></div>
      <div class="track">${TR.map((t, i) => `<span class="${i <= idx[x.status] ? 'done' : ''}">${t}</span>`).join('')}</div><p class="small mut">Emballe la carte (sleeve → toploader → cartons), colle le bordereau et dépose le colis.</p>${gtip('emballer', 'Guide d\'emballage illustré')}`;
    else if (!x && b.dataset.shipped === '1') b.remove();
    else if (x?.paid) b.innerHTML = `<button class="btn" data-dl="${x.id}">📄 Générer mon bordereau</button> <span class="small mut">${x.mode === 'relay' ? 'Point relais' : 'Colissimo'} · payé</span>`;
    else if (x) b.innerHTML = `<button class="btn" data-paylbl="${x.id}">Payer mon bordereau (${eur(x.price)})</button> <span class="small mut">${x.mode === 'relay' ? '📍 Point relais' : '🏠 Colissimo'}</span>`;
    else b.innerHTML = `<p class="small" style="margin:0 0 6px"><b>📦 Ton envoi</b> : choisis comment expédier.</p><div class="acts">${SHIP().filter(s => s[0] !== 'manual').map(([k, i, n, p]) => `<button class="btn sm" data-ordlbl="${oid}:${k}">${i} ${n} · ${eur(p)}</button>`).join('')}<button class="btn sm ghost" data-prep="${oid}">✉️ Je m'en occupe</button></div>${gtip('envoi', 'Quel envoi choisir ?')}`;
  }
}
async function payLabel(id) {
  const { data, error } = await sb.functions.invoke('payments/label', { body: { shipment_id: id } });
  if (error || data?.error) return toast(data?.error || 'Paiement indisponible.', true);
  if (data.paid) return dlLabel(id); location.href = data.url;
}
async function dlLabel(id) {
  toast('Préparation du bordereau…');
  const { data, error } = await sb.functions.invoke('shipping/create', { body: { shipment_id: id } });
  if (error || data?.error) return toast(data?.error || 'Bordereau indisponible, réessaie.', true);
  window.open(data.url, '_blank'); fillShips();
}

// œil sur les champs mot de passe : afficher / masquer
const eyeSVG = o => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>${o ? '' : '<path d="M4 4l16 16"/>'}</svg>`;
function eyes(root = document) {
  root.querySelectorAll?.('input[type=password]:not([data-eye])').forEach(i => {
    i.dataset.eye = 1; const w = document.createElement('span'); w.className = 'pwd'; i.replaceWith(w); w.append(i);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'eye'; b.setAttribute('aria-label', 'Afficher le mot de passe'); b.innerHTML = eyeSVG(true);
    b.onclick = () => { const show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.innerHTML = eyeSVG(!show); b.setAttribute('aria-label', show ? 'Masquer le mot de passe' : 'Afficher le mot de passe'); i.focus(); };
    w.append(b);
  });
}
new MutationObserver(() => eyes()).observe(document.body, { childList: true, subtree: true }); eyes();

// ---------- tendance des cotes ----------
function trend(c) {
  if (!c?.price_prev || !c.price_eur) return '';
  const d = (c.price_eur - c.price_prev) / c.price_prev; if (Math.abs(d) < .02) return '';
  return ` <span class="tr ${d > 0 ? 'up' : 'dn'}" title="Avant : ${eur(c.price_prev)}">${d > 0 ? '▲' : '▼'}${Math.abs(Math.round(d * 100))}%</span>`;
}
async function sparks() {
  for (const el of document.querySelectorAll('.spark[data-spark]:not([data-done])')) {
    el.dataset.done = 1; if (!el.dataset.spark) continue;
    const data = await priceHist(el.dataset.spark);
    if (data.length < 2) { el.innerHTML = '<span class="small mut">Historique en construction : la courbe apparaîtra dans quelques jours.</span>'; continue; }
    const { mn, mx, up, line } = curve(data, 220, 48);
    el.innerHTML = `<svg viewBox="0 0 220 48" class="${up ? 'up' : 'dn'}"><polyline points="${line}"/></svg><span class="small mut">min ${eur(mn)} · max ${eur(mx)} · ${data.length} relevés</span>`;
  }
}

// classement du classeur : retenu d'une visite à l'autre
try { S.sortC = localStorage.getItem('c_sort') || 'num'; S.sortB = localStorage.getItem('b_sort') || 'set'; } catch { }
document.addEventListener('change', e => { if (e.target.id !== 'csort') return; S.sortC = e.target.value; try { localStorage.setItem('c_sort', S.sortC); } catch { } classeur(); });

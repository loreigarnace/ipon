'use strict';
/* Ipon money tracker. Two modes:
 *  - local: everything in IndexedDB on this phone (backup file in Settings)
 *  - sheet: a copy of the last summary + a send queue in localStorage; the Google Sheet (via Apps Script) is the truth.
 * The connection (script URL + key) comes from a QR code and lives only in this phone's storage. Never log it. */

const VERSION = '1.10.1';
const $ = (s, el = document) => el.querySelector(s);
const fmtPeso = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });
const peso = n => fmtPeso.format(Number(n) || 0);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const todayYmd = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
const addDays = (ymd, k) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };
const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => (b % 36).toString(36)).join('');
const niceDate = ymd => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });

const DEFAULT_LISTS = {
  categories: ['Food & coffee', 'Groceries & stores', 'Rides & delivery', 'Shopping', 'Bills & utilities', 'Health', 'Fun & travel', 'Gifts & occasions', 'Cash & other'],
  types: ['Mine', 'Family', 'Fronted', 'One-off', 'Payback', 'Income', 'Transfer'],
  people: ['Papa', 'Mom', 'Others'],
  accounts: ['Cash', 'GCash', 'Maya']
};
const IN_TYPES = ['Income', 'Payback'];
const WHO_TYPES = ['Fronted', 'Payback', 'Family'];
const ICON = { 'Food & coffee': '☕', 'Groceries & stores': '🛒', 'Rides & delivery': '🛵', Shopping: '🛍', Dogs: '🐶', 'Gifts & occasions': '🎁',
  'Fun & travel': '🎟', 'Cash & other': '💵', Subscriptions: '🔁', 'Phone & internet': '📶', 'Gym & fitness': '💪', Health: '💊', 'Government & tax': '🏛', 'Bills & utilities': '🧾' };

// ---------------- storage ----------------
const LS = {
  get(k, d) { try { const v = localStorage.getItem('ipon.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { localStorage.setItem('ipon.' + k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem('ipon.' + k); }
};
let S = LS.get('settings', { mode: null, name: '', limit: 1000, familyBudget: 0, outfit: 'barong', lastAccount: '', lists: DEFAULT_LISTS });
const saveSettings = () => LS.set('settings', S);
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); // ask the iPhone never to clear Ipon's storage
// In sheet mode the name and family budget are also kept in the sheet, so they come back if the phone loses them.
let profT = 0;
function pushProfile() {
  if (S.mode !== 'sheet') return;
  clearTimeout(profT);
  profT = setTimeout(() => { const q = LS.get('queue', []).filter(x => x.kind !== 'profile'); q.push({ id: uid(), kind: 'profile', body: { action: 'set_profile', name: S.name || '', familyBudget: S.familyBudget || 0 } }); LS.set('queue', q); sync(); }, 1200);
}
function mergeProfile(p) {
  if (!p) { if (S.name || S.familyBudget) pushProfile(); return; }
  let ch = false;
  if (!S.name && p.name) { S.name = p.name; ch = true; }
  if (!S.familyBudget && p.familyBudget) { S.familyBudget = p.familyBudget; ch = true; }
  if (ch) saveSettings();
  else if ((S.name || '') !== (p.name || '') || (S.familyBudget || 0) !== (p.familyBudget || 0)) pushProfile();
}

let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('ipon', 1);
    r.onupgradeneeded = () => { const d = r.result; ['tx', 'plan', 'owed', 'bills'].forEach(n => d.objectStoreNames.contains(n) || d.createObjectStore(n, { keyPath: 'id' })); d.objectStoreNames.contains('quiet') || d.createObjectStore('quiet', { keyPath: 'date' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function dbAll(store) { const d = await db(); return new Promise((res, rej) => { const q = d.transaction(store).objectStore(store).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
async function dbPut(store, obj) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, 'readwrite'); t.objectStore(store).put(obj); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
async function dbDel(store, id) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, 'readwrite'); t.objectStore(store).delete(id); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
async function dbClear(store) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, 'readwrite'); t.objectStore(store).clear(); t.oncomplete = res; t.onerror = () => rej(t.error); }); }

// ---------------- Ipon's mood (same rule as the sheet script) ----------------
function mood(days, today, limit, quiet, since) {
  since = since || '0000'; const lim = typeof limit === 'function' ? limit : () => limit;
  const q = {}; (quiet || []).forEach(d => { q[d] = 1; });
  const t = days[today] || { mine: 0, n: 0 };
  if (t.mine > lim(today)) return { mood: 'sad', streak: 0 };
  let missed = 0, d = addDays(today, -1);
  while (missed < 7 && d >= since && days[d] && days[d].n === 0 && !q[d]) { missed++; d = addDays(d, -1); }
  if (missed >= 2) return { mood: 'scruffy', missed };
  let streak = (t.n > 0 || q[today]) ? 1 : 0; d = addDays(today, -1);
  while (days[d] && (days[d].n > 0 || q[d]) && days[d].mine <= lim(d)) { streak++; d = addDays(d, -1); }
  if (t.mine > 0 && t.mine >= 0.8 * lim(today)) return { mood: 'worried', streak };
  if (streak >= 7) return { mood: 'glowup', streak };
  if (streak >= 3) return { mood: 'proud', streak };
  return { mood: 'happy', streak };
}
function dayStats(tx, from, to) {
  const days = {};
  for (let d = from; d <= to; d = addDays(d, 1)) days[d] = { mine: 0, family: 0, n: 0 };
  tx.forEach(r => { const s = days[r.date]; if (!s) return; s.n++; if (everyday(r)) s.mine += +r.out || 0; if (r.type === 'Family') s.family += +r.out || 0; });
  return days;
}

// ---------------- money maths (same rules as the sheet script) ----------------
// everyday = what the daily limit is for; these categories have their own lines in the plan
const PLANNED = { Subscriptions: 1, Dogs: 1, 'Gifts & occasions': 1, 'Government & tax': 1, 'Big one-off': 1 };
const JOB = 'AI job costs';
const everyday = r => r.type === 'Mine' && !r.bill && !PLANNED[r.category] && r.category !== JOB;
const ownSpend = r => (r.type === 'Mine' || r.type === 'Family' || r.type === 'One-off') && r.category !== JOB;
function addTotal(t, r, today) {
  const out = +r.out || 0; if (r.date > today) return;
  if (everyday(r) && r.date >= t.budgetFrom) t.everyday += out;
  if (r.date.slice(0, 7) === today.slice(0, 7)) {
    if (ownSpend(r)) { const c = r.type === 'Family' ? 'Family' : r.category || 'Other'; t.own += out; t.byCat[c] = (t.byCat[c] || 0) + out; }
    else if (r.type === 'Fronted') t.fronted += out;
    else if (r.category === JOB) t.job += out;
  }
  if (t.lastPay && r.date >= t.lastPay && ownSpend(r)) t.sincePay += out;
}
// Budget dates can cross months, and some days (a trip) can have their own limit.
const limitFn = (b, limit) => d => { const x = (b && b.days || []).find(y => d >= y.from && d <= y.to); return x ? x.limit : limit; };
const live = (b, today) => b && b.from <= today && b.to >= today;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;
function totalsOf(all, today, b) {
  let lastPay = '';
  all.forEach(r => { if (r.type === 'Income' && +r.in > 0 && r.date <= today && r.date > lastPay) lastPay = r.date; });
  const on = live(b, today), t = { budgetFrom: on ? b.from : today.slice(0, 7) + '-01', budgetLen: on ? daysBetween(b.from, b.to) : daysIn(today), everyday: 0, own: 0, byCat: {}, fronted: 0, job: 0, lastPay, sincePay: 0 };
  all.forEach(r => addTotal(t, r, today));
  return t;
}
function acctSums(all) { const s = {}; all.forEach(r => { const a = r.account || 'Cash'; s[a] = (s[a] || 0) + (+r.in || 0) - (+r.out || 0); if (r.type === 'Transfer' && r.who && +r.out) s[r.who] = (s[r.who] || 0) + (+r.out); }); return s; }
const daysIn = ymd => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7), 0)).getUTCDate();

// ---------------- the model every screen draws from ----------------
async function model() {
  const m = await baseModel(), o = outlook(m); m.outlook = o;
  if (!o) return m;
  // With savings set, the daily limit is worked out from what is really left, not typed.
  const set = m.limitOn; m.limitOn = d => d < m.today || m.budget.days.some(x => d >= x.from && d <= x.to) ? set(d) : o.perDay;
  return Object.assign(m, mood(m.days, m.today, m.limitOn, m.quiet, m.local ? S.started : ''));
}
async function baseModel() {
  const today = todayYmd(), month = today.slice(0, 7);
  if (S.mode === 'sheet') {
    const c = LS.get('cache', null);
    const queue = LS.get('queue', []);
    const pendingLogs = queue.filter(x => x.kind === 'log').map(x => ({ ...x.body, what: x.body.description, in: +x.body.in || 0, out: +x.body.out || 0, pending: true }));
    const base = c || { today, limit: S.limit || 1000, todayRows: [], days: {}, quiet: [], month: { byCategory: {}, family: 0 }, plan: null, fronted: null, bills: null, lists: S.lists, partner: null };
    const days = JSON.parse(JSON.stringify(base.days || {}));
    for (let d = addDays(today, -60); d <= today; d = addDays(d, 1)) days[d] = days[d] || { mine: 0, family: 0, n: 0 };
    const byCat = { ...(base.month && base.month.key === month ? base.month.byCategory : {}) };
    let family = base.month && base.month.key === month ? base.month.family : 0;
    pendingLogs.forEach(r => {
      if (days[r.date]) { days[r.date].n++; if (everyday(r)) days[r.date].mine += r.out; if (r.type === 'Family') days[r.date].family += r.out; }
      if (r.date.slice(0, 7) === month) { if (r.type === 'Mine') byCat[r.category || 'Other'] = (byCat[r.category || 'Other'] || 0) + r.out; if (r.type === 'Family') family += r.out; }
    });
    const quiet = [...(base.quiet || []), ...queue.filter(x => x.kind === 'quiet').map(x => x.body.date)];
    const plan = base.plan ? JSON.parse(JSON.stringify(base.plan)) : null;
    if (plan) queue.filter(x => x.kind === 'tick').forEach(x => plan.sections.forEach(s => s.items.forEach(i => { if (i.row === x.body.row) i.paid = x.body.paid; })));
    const rows = (base.today === today ? base.todayRows : []).concat(pendingLogs.filter(r => r.date === today));
    const limQ = queue.filter(x => x.kind === 'limit').pop();
    const limit = (limQ && limQ.body.limit) || base.limit || 1000;
    const sameMonth = base.totals && (base.today || '').slice(0, 7) === month;
    const budQ = queue.filter(x => x.kind === 'budget').pop(), budget = budQ ? (budQ.body.clear ? null : budQ.body) : base.budget || null;
    const totals = sameMonth ? { ...base.totals, byCat: { ...(base.totals.byCat || {}) } } : { ...totalsOf([], today, budget), everyday: live(budget, today) && base.totals && base.totals.budgetFrom === budget.from ? base.totals.everyday : 0, lastPay: (base.totals || {}).lastPay || '', sincePay: (base.totals || {}).sincePay || 0 };
    if (budQ) { const z = totalsOf([], today, budget); totals.budgetFrom = z.budgetFrom; totals.budgetLen = z.budgetLen; }
    pendingLogs.forEach(r => {
      if (r.type === 'Income' && r.in > 0 && r.date <= today && r.date > (totals.lastPay || '')) { totals.lastPay = r.date; totals.sincePay = 0; }
      addTotal(totals, r, today);
    });
    // unsent balance changes win; logs queued after one move it, logs before it were already in the typed figure
    const bal = {}; (base.balances || []).forEach(b => { bal[b.account] = b.balance; });
    queue.forEach(x => {
      if (x.kind === 'bal') { if (x.body.clear) delete bal[x.body.account]; else bal[x.body.account] = x.body.amount; }
      if (x.kind === 'log') { const d = acctSums([x.body]); Object.keys(d).forEach(a => { if (a in bal) bal[a] += d[a]; }); }
    });
    const balances = Object.keys(bal).map(a => ({ account: a, balance: bal[a] }));
    const payables = base.payables ? applyPay(base.payables, queue.filter(x => x.kind === 'pay').map(x => x.body)) : null;
    return { today, limit, limitOn: limitFn(budget, limit), budget, payables, todayRows: rows, days, quiet, totals, balances, month: { byCategory: byCat, family }, plan, fronted: base.fronted, bills: base.bills,
             lists: base.lists && base.lists.categories && base.lists.categories.length ? withFamily(base.lists) : S.lists, partner: base.partner,
             updated: c && c.now, waiting: queue.length, ...mood(days, today, limitFn(budget, limit), quiet) };
  }
  const tx = await dbAll('tx');
  const days = dayStats(tx, addDays(today, -60), today);
  const byCat = {}; let family = 0;
  tx.forEach(r => { if (r.date.slice(0, 7) !== month) return; if (r.type === 'Mine') byCat[r.category || 'Other'] = (byCat[r.category || 'Other'] || 0) + (+r.out || 0); if (r.type === 'Family') family += +r.out || 0; });
  const quiet = (await dbAll('quiet')).map(q => q.date);
  const planItems = await dbAll('plan');
  const secs = {};
  planItems.sort((a, b) => a.made - b.made).forEach(i => { (secs[i.section || 'Plan'] = secs[i.section || 'Plan'] || []).push(i); });
  const plan = { title: 'My plan', sections: Object.keys(secs).map(name => ({ name, items: secs[name] })), summary: [] };
  const owed = await dbAll('owed'), bills = await dbAll('bills');
  const limit = S.limit || 1000;
  const sums = acctSums(tx), bal = S.bal || {};
  const balances = Object.keys(bal).map(a => ({ account: a, balance: Math.round((bal[a] + (sums[a] || 0)) * 100) / 100 }));
  return { today, limit, limitOn: limitFn(S.budget, limit), budget: S.budget || null, payables: S.payables || [], totals: totalsOf(tx, today, S.budget), balances, todayRows: tx.filter(r => r.date === today).sort((a, b) => a.made - b.made), days, quiet, month: { byCategory: byCat, family }, plan,
           fronted: { owesYou: owed, coming: [] }, bills: { dueSoon: bills }, lists: S.lists, partner: LS.get('partnerGlimpse', null), waiting: 0, local: true,
           ...mood(days, today, limitFn(S.budget, limit), quiet, S.started) };
}
function withFamily(l) { const t = l.types.slice(); if (t.indexOf('Family') < 0) t.splice(1, 0, 'Family'); return { ...l, types: t }; }
function myGlimpse(m) { return { today: m.today, limit: m.limitOn(m.today), spent: (m.days[m.today] || {}).mine || 0, month: m.month.byCategory, family: m.month.family, mood: m.mood }; }

// ---------------- network ----------------
async function call(conn, body) {
  const r = await fetch(conn.u, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...body, key: conn.k }), redirect: 'follow', cache: 'no-store' });
  const t = await r.text();
  if (t.trim() === 'SKIP') throw Object.assign(new Error('The sheet did not accept this phone. Connect again from the sheet.'), { auth: true });
  return JSON.parse(t);
}
let syncing = false;
async function sync() {
  if (syncing || !navigator.onLine) return;
  syncing = true;
  try {
    if (S.mode === 'sheet' && S.conn) {
      const held = {}; // changes the sheet's older script can't take yet stay on the phone and go later
      for (;;) {
        const item = LS.get('queue', []).find(x => !held[x.id]); if (!item) break;
        const r = await call(S.conn, item.body);
        if (!r.ok && /unknown action/.test(r.error || '')) { held[item.id] = 1; if (!sync.told) { sync.told = 1; toast('Saved on this phone. It reaches your sheet after its script update.'); } continue; }
        if (!r.ok && !/row moved|no checkbox|bad row/.test(r.error || '')) { toast('Could not send: ' + (r.error || 'unknown')); }
        let q = LS.get('queue', []).filter(x => x.id !== item.id);
        if (item.kind === 'log' && r.ok) { const d = acctSums([item.body]); // a balance still waiting must count entries that went ahead of it
          q = q.map(x => held[x.id] && x.kind === 'bal' && !x.body.clear && d[x.body.account] ? { ...x, body: { ...x.body, amount: Math.round((x.body.amount + d[x.body.account]) * 100) / 100 } } : x); }
        LS.set('queue', q);
      }
      const s = await call(S.conn, { action: 'summary' });
      if (s.ok) { LS.set('cache', s); if ('profile' in s) mergeProfile(s.profile); }
    }
    if (S.partnerConn) {
      const m = await model();
      const r = await call(S.partnerConn, { action: 'glimpse_put', glimpse: myGlimpse(m) });
      if (r.ok) LS.set('partnerGlimpse', r.glimpse);
    }
  } catch (e) {
    if (e.auth) toast(e.message);
  } finally { syncing = false; }
  render(true);
}
function enqueue(kind, body) { const q = LS.get('queue', []); q.push({ id: uid(), kind, body }); LS.set('queue', q); sync(); }

// ---------------- Ipon on screen ----------------
const ART = {
  happy: { img: 'ipon/01-hero.jpg', loop: 'ipon/v01-idle.mp4', furry: true },
  proud: { img: 'ipon/02-proud.jpg', loop: 'ipon/v04-proud.mp4', furry: true },
  worried: { img: 'ipon/03-worried.jpg' },
  scruffy: { img: 'ipon/04-scruffy.jpg' },
  sad: { img: 'ipon/05-bald.jpg', loop: 'ipon/v06-sad.mp4' },
  glowup: { img: 'ipon/06-barong.jpg' }
};
function art(m) { const a = { ...ART[m] }; if (m === 'glowup' && S.outfit === 'filipiniana') a.img = 'ipon/07-filipiniana.jpg'; return a; }
function bubble(m) {
  const left = m.limitOn(m.today) - ((m.days[m.today] || {}).mine || 0);
  return {
    happy: m.todayRows.length ? "Nice, we're on track today." : 'Hi! Tell me what you spend today.',
    proud: m.streak + ' good days in a row! Look at my fluff.',
    worried: 'Careful, only ' + peso(Math.max(0, left)) + ' left today.',
    scruffy: 'I missed you... log what you spent?',
    sad: "We went over today. Tomorrow's a fresh start.",
    glowup: 'A whole week on track! I dressed up for you.'
  }[m.mood];
}
let pendingClip = null, pendingLevel = false;
const SFX = new Audio('sfx/levelup.mp3'); SFX.preload = 'auto';
function ding() { try { SFX.currentTime = 0; SFX.volume = 0.7; SFX.play().catch(() => {}); } catch (e) {} }
function xp() { return LS.get('xp', 0); }
function gainXp(n) { LS.set('xp', xp() + (n || 1)); pendingLevel = true; }
function levelUp() {
  const st = $('#stage'); if (!st) return;
  const fx = document.createElement('div'); fx.className = 'lvfx';
  let h = '<i class="ring"></i>';
  for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2 + Math.random() * .3, d = 90 + Math.random() * 70;
    h += `<b style="--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d * .8}px;--d:${(Math.random() * .15).toFixed(2)}s;--s:${(.6 + Math.random() * .7).toFixed(2)}">✦</b>`; }
  fx.innerHTML = h + `<span class="lvpill">Level ${xp()}!</span>`;
  st.appendChild(fx); st.classList.add('pop');
  const lv = $('.lv', st); if (lv) lv.textContent = 'Lv ' + xp();
  setTimeout(() => { fx.remove(); st.classList.remove('pop'); }, 1600);
}
function stageHtml(m) {
  const a = art(m.mood);
  const media = `<img id="ipsrc" class="ipsrc" src="${a.img}" alt=""><canvas id="ipon" class="ipcv" aria-hidden="true"></canvas>`;
  return `<div class="stage" id="stage" role="img" aria-label="Ipon is ${m.mood}">${media}<span class="lv">Lv ${pendingLevel ? Math.max(0, xp() - 1) : xp()}</span></div><div class="bubble">${esc(bubble(m))}</div>`;
}
// ---- breathing: Ipon is redrawn in thin slices so the belly swells, the head follows, the paws stay put
const easeIO = x => .5 - .5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x)));
function startBreath() {
  const cv = $('#ipon'), src = $('#ipsrc'); if (!cv || !src || cv.dataset.on) return;
  cv.dataset.on = 1;
  const ctx = cv.getContext('2d'), soft = matchMedia('(prefers-reduced-motion: reduce)').matches ? .5 : 1;
  const buf = document.createElement('canvas'), bctx = buf.getContext('2d'); // one copy of the frame per tick; slices come from here
  const born = performance.now();
  let pic = null; // the still picture, used when the video can't play (Low Power Mode)
  if (src.tagName === 'VIDEO') { pic = new Image(); pic.src = src.getAttribute('poster'); src.play().catch(() => {}); }
  let cyc = { t0: born, P: 4100, d: 1 }, lag = 0, last = born, lastDraw = 0, shown = false, cost = 0, N = 48, bufFrom = null;
  const belly = v => Math.exp(-(((v - .6) / .17) ** 2)), chest = v => Math.exp(-(((v - .4) / .15) ** 2));
  const giveUp = () => { cv.dataset.on = 'off'; src.classList.remove('gone'); src.classList.add('breathe-css'); cv.style.display = 'none'; };
  function breath(now) {
    let u = (now - cyc.t0) / cyc.P;
    if (u >= 1) { cyc = { t0: now, P: 3600 + Math.random() * 1100, d: .85 + Math.random() * .25 }; u = 0; }
    const b = u < .4 ? easeIO(u / .4) : u < .47 ? 1 : u < .9 ? 1 - easeIO((u - .47) / .43) : 0; // in, hold, out, rest
    return b * cyc.d;
  }
  function frame(now) {
    if (!cv.isConnected || cv.dataset.on === 'off') return;
    requestAnimationFrame(frame);
    if (document.hidden || now - lastDraw < 32) return; // about 30 frames a second is plenty for a breath
    const dt = now - last; last = now; lastDraw = now;
    try {
      let from = src;
      if (src.tagName === 'VIDEO' && (src.readyState < 2 || (src.paused && now - born > 800))) from = pic && pic.complete && pic.naturalWidth ? pic : null;
      if (!from || (from.tagName === 'IMG' && !(from.complete && from.naturalWidth))) return;
      const t0 = performance.now();
      const dpr = Math.min(1.5, devicePixelRatio || 1), W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
      if (!W || !H) return;
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; buf.width = W; buf.height = H; bufFrom = null; }
      if (from.tagName === 'VIDEO' || bufFrom !== from) { bctx.clearRect(0, 0, W, H); bctx.drawImage(from, 0, 0, W, H); bufFrom = from; }
      const b = breath(now) * soft; lag += (b - lag) * (1 - Math.exp(-dt / 220)); // the head follows a beat later
      ctx.clearRect(0, 0, W, H);
      const strip = H / N, hs = [];
      for (let i = 0; i < N; i++) { const v = (i + .5) / N; hs.push(v > .86 ? strip : strip * (1 + .042 * (b * belly(v) * .7 + lag * chest(v) * .6))); }
      let y = H;
      for (let i = N - 1; i >= 0; i--) {
        const v = (i + .5) / N, h = hs[i]; y -= h;
        const w = W * (1 + .038 * b * belly(v) + .018 * lag * chest(v));
        const sway = v < .3 ? Math.sin(now / 900 + v * 3) * .006 * W * (.3 - v) / .3 * soft : 0;
        ctx.drawImage(buf, 0, i * strip, W, strip + .6, (W - w) / 2 + sway, y, w, h + .8);
      }
      if (!shown) { shown = true; src.classList.add('gone'); }
      cost = cost * .9 + (performance.now() - t0) * .1;
      if (cost > 6 && N > 28) N = 28;          // slower phone: fewer slices
      if (cost > 14 && now - born > 3000) giveUp(); // still struggling: never let breathing block taps
    } catch (e) { giveUp(); }
  }
  requestAnimationFrame(frame);
}
function playClip(src) {
  const st = $('#stage'); if (!st) return;
  const cur = $('#ipon', st);
  const v = document.createElement('video');
  Object.assign(v, { src, muted: true, playsInline: true, autoplay: true });
  v.setAttribute('playsinline', ''); v.style.zIndex = 1;
  st.appendChild(v);
  if (cur) cur.style.visibility = 'hidden';
  v.onended = () => { v.remove(); if (cur) cur.style.visibility = ''; };
  v.play().catch(() => v.onended());
}

// ---------------- screens ----------------
let route = 'today';
async function render(keepScroll) {
  if (!S.mode) return renderWelcome();
  document.body.classList.toggle('welcome', route === 'intake');
  const m = await model();
  const y = window.scrollY;
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.go === route));
  if (route === 'intake') document.body.classList.add('welcome');
  if (S.mode === 'local') LOCALSUMS = acctSums(await dbAll('tx'));
  const fn = { intake: viewIntake, history: viewHistory, scan: viewScan, today: viewToday, log: viewLog, plan: viewPlan, owed: viewOwed, settings: viewSettings }[route] || viewToday;
  if (route === 'log' && keepScroll === true) return; // don't wipe a half-typed entry on background sync
  // keep what someone is typing on the setup screens when a sync redraws them
  const typed = {};
  if (keepScroll && (route === 'intake' || route === 'settings')) document.querySelectorAll('#screen input[id], #screen input[data-bal]').forEach(el => { if (el.type !== 'file' && el.value !== el.defaultValue) typed[el.id || 'b:' + el.dataset.bal] = el.value; }); // only what you typed
  ROWS = [];
  $('#screen').innerHTML = fn(m);
  Object.keys(typed).forEach(k => { const el = k.startsWith('b:') ? document.querySelector(`[data-bal="${CSS.escape(k.slice(2))}"]`) : document.getElementById(k); if (el) el.value = typed[k]; });
  bind(m);
  startBreath();
  if (keepScroll) window.scrollTo(0, y);
  if (GOTO) { const el = document.getElementById(GOTO); GOTO = ''; if (el) el.scrollIntoView({ block: 'start' }); }
  if (route === 'today' && pendingClip && m.mood !== 'sad') { const c = pendingClip; pendingClip = null; setTimeout(() => playClip(c), 300); }
  if (route === 'today' && pendingLevel) { pendingLevel = false; setTimeout(levelUp, 250); }
}

function balanceCard(m) {
  const b = m.balances || [];
  if (!b.length) return `<button class="card setbal" data-go-in="settings" data-to="bal"><div><b>See your balance here</b><div class="muted" style="font-size:14px;margin-top:2px">Type what's in each account once. Every entry after that updates it.</div></div><span class="chev">›</span></button>`;
  const own = b.filter(x => !isCredit(x.account)), cr = b.filter(x => isCredit(x.account));
  const total = own.reduce((t, x) => t + x.balance, 0), owe = cr.reduce((t, x) => t + Math.max(0, -x.balance), 0);
  const red = v => v < 0 ? 'color:var(--bad)' : '', keep = live(m.budget, m.today) && +m.budget.keep || 0, hold = keep && +m.budget.hold || 0;
  return `<div class="card"><div class="muted">Your balance</div><div class="big num" style="${red(total)}">${peso(total)}</div>
    <div class="accts">${own.slice().sort((x, y) => y.balance - x.balance).map(x => `<div class="row"><span>${esc(x.account)}</span><span class="num" style="${red(x.balance)}">${peso(x.balance)}</span></div>`).join('')}
    ${cr.map(x => `<div class="row"><span>${esc(x.account)} <span class="muted" style="font-size:13px">you owe</span></span><span class="num" style="${x.balance < 0 ? 'color:var(--bad)' : ''}">${peso(Math.max(0, -x.balance))}</span></div>`).join('')}</div>
    ${keep ? `<div class="mrow"><span>Savings, not for spending</span><b class="num">${peso(keep)}</b></div>${hold ? `<div class="mrow"><span>Company money</span><b class="num">${peso(hold)}</b></div>` : ''}<div class="mrow"><span>Allowed to spend${owe > 0 ? ', after what you owe' : ''}</span><b class="num" style="${red(total - owe - keep - hold)}">${peso(total - owe - keep - hold)}</b></div>`
      : owe > 0 ? `<div class="mrow"><span>Left after paying what you owe</span><b class="num" style="${red(total - owe)}">${peso(total - owe)}</b></div>` : ''}</div>`;
}
const shortDay = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-PH', { month: 'short', day: 'numeric', timeZone: 'UTC' });
function monthCard(m) {
  const t = m.totals || {}, ol = m.outlook; if (!t.budgetFrom) return '';
  const end = addDays(t.budgetFrom, t.budgetLen - 1), set = live(m.budget, m.today) ? m.budget : null;
  let budget = 0, ahead = 0; for (let d = t.budgetFrom; d <= end; d = addDays(d, 1)) { budget += m.limitOn(d); if (d >= m.today) ahead += m.limitOn(d); }
  const left = budget - t.everyday, trips = (set && set.days || []).filter(x => x.from <= end && x.to >= t.budgetFrom);
  const monthWord = new Date(m.today + 'T12:00:00Z').toLocaleDateString('en-PH', { month: 'long', timeZone: 'UTC' });
  let overDays = 0, over = 0;
  Object.keys(m.days).forEach(d => { if (d >= t.budgetFrom && d <= m.today && m.days[d].mine > m.limitOn(d)) { overDays++; over += m.days[d].mine - m.limitOn(d); } });
  const cats = Object.keys(t.byCat).filter(c => t.byCat[c] > 0.004).sort((a, b) => t.byCat[b] - t.byCat[a]);
  return (ol ? `<div class="card"><div class="muted">You can spend a day until ${esc(shortDay(ol.end))}</div>
    <div class="num" style="font-size:26px;font-weight:750;margin-top:2px;color:var(--${ol.free < 0 ? 'bad' : 'good'})">${peso(ol.perDay)}</div>
    <div class="muted" style="font-size:13px">${perDayText(ol)}</div><button class="chip small" data-go-in="plan" style="margin-top:8px">See how it adds up</button></div>` : `<div class="card"><div class="muted">Everyday budget left</div>
    <div class="num" style="font-size:26px;font-weight:750;margin-top:2px;color:var(--${left < 0 ? 'bad' : 'good'})">${left < 0 ? '−' + peso(-left) : peso(left)}</div>
    <div class="bar"><i class="${left < 0 ? 'bad' : ''}" style="width:${Math.max(0, Math.min(100, t.everyday / budget * 100))}%"></i></div>
    <div class="muted" style="font-size:13px">${peso(t.everyday)} spent of ${peso(budget)}. That is ${peso(m.limit)} a day, ${esc(shortDay(t.budgetFrom))} to ${esc(shortDay(end))}${trips.map(x => ', and ' + peso(x.limit) + ' a day for ' + esc(x.name || 'the trip') + ', ' + esc(shortDay(x.from)) + ' to ' + esc(shortDay(x.to))).join('')}.</div>
    ${left > 0 && ahead > 0 ? `<div class="muted" style="font-size:13px;margin-top:4px">To last until then, keep normal days near ${peso(Math.floor(Math.min(1.5, left / ahead) * m.limit))}.</div>` : ''}
    ${m.budget && m.budget.to < m.today ? `<button class="chip small" data-go-in="settings" style="margin-top:8px">Your last budget ended ${esc(shortDay(m.budget.to))}. Set new dates</button>` : ''}
    ${over > 0 ? `<div class="mrow"><span>Over the daily limit on ${overDays} day${overDays === 1 ? '' : 's'}</span><b class="num" style="color:var(--bad)">${peso(over)}</b></div>` : ''}
    <div class="muted" style="font-size:13px;margin-top:8px">Bills, subscriptions, dogs, gifts, taxes and family are not in this. They have their own budget.</div>
  </div>`) + `
  <div class="card"><div class="muted">All your spending in ${esc(monthWord)}</div>
    <div class="num" style="font-size:26px;font-weight:750;margin-top:2px">${peso(t.own)}</div>
    <div class="muted" style="font-size:13px">Everything since ${esc(shortDay(m.today.slice(0, 7) + '-01'))}, with bills, gifts and family.</div>
    ${cats.length ? `<details class="spent"><summary>See what it went to</summary>${cats.map(c => `<div class="mrow"><span>${esc(c)}</span><b class="num">${peso(t.byCat[c])}</b></div>`).join('')}</details>` : ''}
    ${t.lastPay ? `<div class="mrow"><span>Since money came in on ${esc(shortDay(t.lastPay))}</span><b class="num">${peso(t.sincePay)}</b></div>` : ''}
    ${t.fronted > 0 ? `<div class="mrow"><span>Paid for others, not counted above</span><b class="num">${peso(t.fronted)}</b></div>` : ''}
    ${t.job > 0 ? `<div class="mrow"><span>AI job costs, not counted above</span><b class="num">${peso(t.job)}</b></div>` : ''}
  </div>`;
}
function viewToday(m) {
  const lim = m.limitOn(m.today);
  const spent = (m.days[m.today] || {}).mine || 0, pct = lim > 0 ? Math.min(100, spent / lim * 100) : spent > 0 ? 100 : 0;
  const outside = m.todayRows.filter(r => !everyday(r) && (r.type === 'Mine' || r.type === 'Family' || r.type === 'One-off' || r.type === 'Fronted')).reduce((t, r) => t + (+r.out || 0), 0);
  const cls = spent > lim ? 'bad' : pct >= 80 ? 'warn' : '';
  const quietToday = m.quiet.indexOf(m.today) >= 0;
  const p = m.partner;
  return `
  <h1>Today <span class="muted" style="font-size:15px;font-weight:500">${esc(niceDate(m.today))}</span></h1>
  ${stageHtml(m)}
  <div class="card" style="margin-top:12px">
    <div class="muted">Spent today</div>
    <div class="row" style="align-items:baseline"><span class="big">${peso(spent)}</span><span class="muted num">of ${peso(lim)}</span></div>
    <div class="bar"><i class="${cls}" style="width:${pct}%"></i></div>
    <div class="num" style="font-weight:600;${spent > lim ? 'color:var(--bad)' : ''}">${spent > lim ? 'Over by ' + peso(spent - lim) : peso(lim - spent) + ' left'}</div>
    ${outside ? `<div class="outside"><span>Outside your budget today</span><b class="num">${peso(outside)}</b></div>
      <div class="muted" style="font-size:13px;margin-top:2px">Family, gifts, dogs, subscriptions, one-offs and money you paid for others. It still leaves your balance.</div>`
      : `<div class="muted" style="font-size:13px;margin-top:4px">Family, gifts, dogs, subscriptions, one-offs and transfers don't count here.</div>`}
  </div>
  ${!m.todayRows.length && !quietToday ? `<button class="btn ghost" data-act="quiet" style="margin-bottom:12px">I spent nothing today</button>` : ''}
  ${dueCard(m)}
  ${balanceCard(m)}
  ${monthCard(m)}
  <div class="card row"><div><div class="muted">Family this month</div><div style="font-size:24px;font-weight:700" class="num">${peso(m.month.family)}</div></div>
    ${S.familyBudget ? `<div class="muted num">of ${peso(S.familyBudget)}</div>` : ''}</div>
  ${p ? `<div class="card row"><img src="${art(p.mood || 'happy').img}" alt="" style="width:54px;height:54px;border-radius:16px;mix-blend-mode:multiply;background:var(--stage)">
    <div class="grow" style="flex:1"><div><b>${esc(p.name)}</b> <span class="muted">today</span></div><div class="num">${peso(p.spent)} <span class="muted">of ${peso(p.limit)}</span></div></div>
    <span class="pill">${esc(p.mood || '')}</span></div>` : ''}
  <div class="row sechead"><h2>Today's entries</h2><button class="chip small" data-go-in="history">All past entries →</button></div>
  <div class="card" style="padding:4px 14px">${m.todayRows.length ? m.todayRows.slice().reverse().map(rowHtml).join('') : `<div class="item muted">Nothing yet. Tap + to log.</div>`}</div>
  ${syncLine(m)}`;
}
let ROWS = [];
function rowHtml(r) {
  const inA = +r.in || 0, out = +r.out || 0, i = ROWS.push(r) - 1;
  return `<div class="item tap" data-act="edit" data-i="${i}"><div class="dot">${ICON[r.category] || (inA ? '⬇' : '•')}</div>
    <div class="grow"><div class="t">${esc(r.what || r.description || r.category || r.type)}</div>
    <div class="s">${esc([r.account, r.category !== (r.what || r.description) ? r.category : '', r.type !== 'Mine' ? r.type : '', r.who].filter(Boolean).join(' · '))}</div>
    ${r.note && r.note !== (r.what || r.description) ? `<div class="s note">${esc(r.note)}</div>` : ''}</div>
    <div class="num" style="font-weight:650;${inA ? 'color:var(--good)' : ''}">${inA ? '+' + peso(inA) : '−' + peso(out)}</div>
    ${r.pending ? '<span class="pill">waiting</span>' : ''}</div>`;
}
function syncLine(m) {
  if (m.local) return `<p class="muted" style="text-align:center;font-size:13px">Saved on this phone only.</p>`;
  const w = m.waiting ? `${m.waiting} waiting to send${navigator.onLine ? '' : ' (offline)'}` : '';
  const u = m.updated ? 'Updated ' + ago(m.updated) : 'Not synced yet';
  return `<p class="muted" style="text-align:center;font-size:13px">${esc([w, u].filter(Boolean).join(' · '))}</p>`;
}
function ago(iso) { const s = (Date.now() - new Date(iso)) / 1000; return s < 90 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : new Date(iso).toLocaleDateString('en-PH'); }

// log form state survives re-renders
let F = null;
function newForm(m) { return { amt: '', type: 'Mine', cat: '', acct: S.lastAccount || m.lists.accounts[0] || 'Cash', who: '', what: '', date: m.today }; }
function usageSort(list, key) { const u = LS.get('usage', {})[key] || {}; return list.slice().sort((a, b) => (u[b] || 0) - (u[a] || 0)); }
const NOT_SPEND = /income|payback|vex pay|loan or fronted|salary|commission|goodwill|gift \/ /i;
const IN_DEFAULTS = ['Salary', 'Commission', 'Gift / goodwill', 'Other income'];
function inCats(m) {
  const l = m.lists.categories.filter(c => /income|vex pay|salary|commission|goodwill/i.test(c));
  IN_DEFAULTS.forEach(c => { if (!l.some(x => x.toLowerCase() === c.toLowerCase())) l.push(c); });
  return usageSort(l, 'cat');
}
const TYPE_LABEL = { Mine: 'Mine', Family: 'Family', Fronted: 'I paid for someone', 'One-off': 'One-off (big, rare)', Transfer: 'Moved between my accounts', Income: 'I earned it', Payback: 'Someone paid me back' };
function viewLog(m) {
  F = F || newForm(m);
  const isIn = IN_TYPES.indexOf(F.type) >= 0;
  const types = (m.lists.types.length ? m.lists.types : DEFAULT_LISTS.types).filter(t => (IN_TYPES.indexOf(t) >= 0) === isIn).sort((a, b) => (b === 'Income') - (a === 'Income'));
  const cats = isIn ? inCats(m) : usageSort(m.lists.categories.filter(c => !NOT_SPEND.test(c)), 'cat');
  const accts = usageSort(m.lists.accounts, 'acct');
  const ed = F.edit;
  const days = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(m.today, -i));
  if (days.indexOf(F.date) < 0) days.push(F.date);
  if (F.type && types.indexOf(F.type) < 0) types.push(F.type);
  if (F.cat && cats.indexOf(F.cat) < 0) cats.unshift(F.cat);
  if (F.acct && accts.indexOf(F.acct) < 0) accts.unshift(F.acct);
  const dayName = (d, i) => d === m.today ? 'Today' : d === addDays(m.today, -1) ? 'Yesterday' : niceDate(d);
  const pick = (field, label, opts, cur, shown) => `<label class="pick"><span>${label}</span><b class="${cur ? '' : 'muted'}">${esc(shown || cur || 'Pick one')}</b>
    <select data-f="${field}">${opts.map(o => `<option value="${esc(o[0])}" ${o[0] === cur ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select></label>`;
  const tiles = [pick('type', 'Type', types.map(t => [t, TYPE_LABEL[t] || t]), F.type, TYPE_LABEL[F.type] || F.type)];
  if (F.type !== 'Transfer' && F.type !== 'Payback' && F.type !== 'Fronted')
    tiles.push(pick('cat', isIn ? 'What for' : 'What was it', [['', 'Pick one'], ...cats.map(c => [c, (ICON[c] ? ICON[c] + ' ' : '') + c])], F.cat, F.cat && (ICON[F.cat] ? ICON[F.cat] + ' ' : '') + F.cat));
  if (WHO_TYPES.indexOf(F.type) >= 0)
    tiles.push(pick('who', F.type === 'Payback' ? 'Who paid you' : F.type === 'Family' ? 'For who' : 'Who', [['', 'Pick one'], ...m.lists.people.map(p => [p, p])], F.who));
  tiles.push(pick('acct', isIn ? 'Into' : F.type === 'Transfer' ? 'From' : 'Paid from', accts.map(a => [a, a]), F.acct));
  if (F.type === 'Transfer') tiles.push(pick('who', 'To', [['', 'Pick one'], ...accts.filter(a => a !== F.acct).map(a => [a, a + (isCredit(a) ? ' (paying it off)' : '')])], F.who));
  tiles.push(pick('date', 'When', days.map((d, i) => [d, dayName(d, i)]), F.date, dayName(F.date, days.indexOf(F.date))));
  return `${F.shot ? `<div class="bubble" style="margin-bottom:10px">I read this from your screenshot. Check each part, fix anything wrong, then tap Save.</div>` : ''}${ed ? `<div class="row" style="margin-bottom:6px"><h1 style="margin:0">Edit entry</h1><button class="chip small" data-act="cancelEdit">Cancel</button></div>` : ''}
  <div class="row logtop"><div class="seg dir"><button data-dir="out" class="${isIn ? '' : 'on'}">Money out</button><button data-dir="in" class="${isIn ? 'on in' : ''}">Money in</button></div>
    <button class="chip icon" data-act="openScan" aria-label="Log from a screenshot, receipt or list">📷 Scan</button></div>
  <div class="amount ${isIn ? 'in' : ''}" id="amt">${F.amt ? (isIn ? '+' : '') + '₱' + esc(F.amt) : '<span class="muted">₱0</span>'}</div>
  <div class="picks">${tiles.join('')}</div>
  <textarea id="what" class="notes" rows="1" placeholder="${isIn ? 'Notes, like who it was from (optional)' : 'Notes or remarks (optional)'}" autocomplete="off" enterkeyhint="done">${esc(F.what)}</textarea>
  <div class="pad">${['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'].map(k => `<button class="key" data-key="${k}">${k}</button>`).join('')}</div>
  <button class="btn ${isIn ? 'good' : ''}" data-act="save">${ed ? 'Save changes' : isIn ? 'Save money in' : 'Save'}</button>
  ${ed ? `<button class="btn ghost danger" data-act="deleteEntry" style="margin-top:10px">Delete this entry</button>` : ''}`;
}
let HM = null; const HLOAD = {};
const monthName = k => new Date(k + '-15T12:00:00Z').toLocaleDateString('en-PH', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const addMonth = (k, d) => { const [y, mo] = k.split('-').map(Number); const t = new Date(Date.UTC(y, mo - 1 + d, 15)); return t.toISOString().slice(0, 7); };
async function loadHistory(month) {
  if (HLOAD[month]) return; HLOAD[month] = 1;
  try {
    if (S.mode === 'sheet') { const r = await call(S.conn, { action: 'history', month }); if (r.ok) LS.set('hist', { ...LS.get('hist', {}), [month]: { rows: r.rows, first: r.first, at: Date.now() } }); }
    else { const all = await dbAll('tx'); const first = all.reduce((f, r) => r.date.slice(0, 7) < f ? r.date.slice(0, 7) : f, month);
      LS.set('hist', { ...LS.get('hist', {}), [month]: { rows: all.filter(r => r.date.slice(0, 7) === month).sort((a, b) => b.date.localeCompare(a.date) || b.made - a.made), first, at: Date.now() } }); }
  } catch (e) { toast('Could not load that month. Check your signal.'); }
  delete HLOAD[month]; if (route === 'history') render(true);
}
function viewHistory(m) {
  HM = HM || m.today.slice(0, 7);
  const h = LS.get('hist', {})[HM];
  if (!h || Date.now() - h.at > 60000) loadHistory(HM);
  const nav = `<div class="row" style="margin:4px 0 12px"><button class="chip" data-hm="-1" ${h && h.first >= HM ? 'disabled style="opacity:.35"' : ''}>‹</button>
    <b style="font-size:18px">${esc(monthName(HM))}</b><button class="chip" data-hm="1" ${HM >= m.today.slice(0, 7) ? 'disabled style="opacity:.35"' : ''}>›</button></div>`;
  if (!h) return `<div class="row"><h1>History</h1><button class="chip" data-go-in="today">Back</button></div>${nav}<div class="card muted">Loading from your sheet…</div>`;
  const mine = h.rows.filter(r => r.type === 'Mine').reduce((t, r) => t + (+r.out || 0), 0);
  const inn = h.rows.reduce((t, r) => t + (+r.in || 0), 0);
  const days = {}; h.rows.forEach(r => { (days[r.date] = days[r.date] || []).push(r); });
  const list = Object.keys(days).sort().reverse().map(d => {
    const spent = days[d].filter(r => r.type === 'Mine').reduce((t, r) => t + (+r.out || 0), 0);
    return `<div class="row" style="margin:16px 4px 6px"><b>${esc(niceDate(d))}</b><span class="muted num">${spent ? peso(spent) + ' yours' : ''}</span></div>
      <div class="card" style="padding:4px 14px">${days[d].map(rowHtml).join('')}</div>`;
  }).join('');
  return `<div class="row"><h1>History</h1><button class="chip" data-go-in="today">Back</button></div>${nav}
    <div class="card row"><div><div class="muted">Your spending</div><div style="font-size:24px;font-weight:700" class="num">${peso(mine)}</div></div>
    <div style="text-align:right"><div class="muted">Money in</div><div style="font-size:24px;font-weight:700;color:var(--good)" class="num">${peso(inn)}</div></div></div>
    <div class="muted" style="font-size:13px;margin:0 4px">${h.rows.length} entries</div>
    ${list || '<div class="card muted">Nothing logged this month.</div>'}`;
}
const SHOT_READY = true; // on once the on-phone text reader is in vendor/tesseract
let SC = { kind: SHOT_READY ? 'shot' : 'receipt', text: '', res: null };
function viewScan(m) {
  const cats = m.lists.categories.filter(c => !/income|payback|vex pay|loan or fronted/i.test(c));
  const catSel = (i, cur) => `<select data-scat="${i}">${['', ...cats].map(c => `<option ${c === cur ? 'selected' : ''} value="${esc(c)}">${c ? esc(c) : 'Pick one'}</option>`).join('')}</select>`;
  let out = '';
  if (SC.res && SC.kind === 'receipt') {
    const r = SC.res;
    out = r.total ? `<div class="card"><div class="muted">Total found${r.confidence === 'low' ? ' (please check it)' : ''}</div>
      <input id="srAmt" inputmode="decimal" value="${r.total}" style="font-size:30px;font-weight:750;margin:6px 0">
      <div class="label">What was it for?</div><input id="srWhat" value="${esc(r.merchant)}" placeholder="Like Jollibee lunch">
      <div class="label">Spent on</div>${catSel('r', r.category)}
      <div class="label">Paid from</div><select id="srAcct">${m.lists.accounts.map(a => `<option ${a === S.lastAccount ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select>
      <button class="btn" style="margin-top:12px" data-act="scanSaveReceipt">Save ${peso(r.total)}</button></div>`
      : `<div class="card">I couldn't find a total. Try scanning again closer to the TOTAL line, or type it on the + screen.</div>`;
  }
  if (SC.res && SC.kind === 'list') {
    out = SC.res.length ? `<div class="card" style="padding:6px 14px">${SC.res.map((x, i) => `<div class="item" style="flex-wrap:wrap"><div class="grow"><input data-swhat="${i}" value="${esc(x.what)}"></div>
      <input data-samt="${i}" inputmode="decimal" value="${x.amount}" style="width:100px;text-align:right"><div style="flex-basis:100%">${catSel(i, x.category)}</div>
      <button class="muted" data-sdel="${i}" aria-label="Remove">Remove</button></div>`).join('')}</div>
      <div class="label">Paid from</div><select id="srAcct">${m.lists.accounts.map(a => `<option ${a === S.lastAccount ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select>
      <button class="btn" style="margin-top:12px" data-act="scanSaveList">Add all ${SC.res.length} (${peso(SC.res.reduce((t, x) => t + (+x.amount || 0), 0))})</button>`
      : `<div class="card">I couldn't find any amounts. Each line needs a number, like "bigas 250".</div>`;
  }
  const tabs = `<div class="seg">${SHOT_READY ? `<button data-skind="shot" class="${SC.kind === 'shot' ? 'on' : ''}">Screenshot</button>` : ''}<button data-skind="receipt" class="${SC.kind === 'receipt' ? 'on' : ''}">Receipt</button><button data-skind="list" class="${SC.kind === 'list' ? 'on' : ''}">Written list</button></div>`;
  if (SC.kind === 'shot') return `<div class="row"><h1>Scan</h1><button class="chip" data-go-in="log">Back</button></div>${tabs}
  <div class="card scanhelp"><b>Log from a screenshot</b><ol>
    <li>Take a screenshot of the payment in your bank or e-wallet app (GCash, Maya, RCBC…).</li>
    <li>Tap <b>Choose screenshot</b> and pick it.</li>
    <li>Ipon fills in the entry. Check it, fix anything, then tap <b>Save</b>.</li></ol>
    <div class="muted" style="font-size:13px">Ipon reads it right on your phone. The picture is never sent or kept.</div></div>
  <label class="btn" style="display:block;text-align:center;margin-top:10px">${SC.busy ? 'Reading…' : 'Choose screenshot'}<input type="file" id="shotIn" accept="image/*" hidden ${SC.busy ? 'disabled' : ''}></label>`;
  return `<div class="row"><h1>Scan</h1><button class="chip" data-go-in="log">Back</button></div>
  ${tabs}
  <div class="card scanhelp"><b>How to scan</b><ol>
    <li>Tap the box below once.</li><li>Tap <b>Scan Text</b> <span class="sticon">⌗</span> (it pops up above the box or on the keyboard).</li>
    <li>Point your camera at the ${SC.kind === 'receipt' ? 'receipt' : 'list'}, then tap <b>Insert</b>.</li></ol>
    <div class="muted" style="font-size:13px">Your iPhone reads it right on the phone. Nothing is sent anywhere.</div></div>
  <textarea id="stext" rows="5" placeholder="${SC.kind === 'receipt' ? 'Tap here, then Scan Text' : 'Tap here, then Scan Text. Or type: bigas 250, ulam 180'}">${esc(SC.text)}</textarea>
  <button class="btn" style="margin:10px 0 14px" data-act="scanRead">Read it</button>${out}`;
}
function viewPlan(m) {
  const p = m.plan;
  if (!p) return `<h1>Plan</h1>${outlookCard(m)}<div class="card muted">Your plan shows here once the sheet has synced.</div>`;
  const isUsd = i => /\bus ?dollars?\b|\busd\b|\$/i.test(i.item + ' ' + (i.shown || ''));
  const usdTxt = n => '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
  p.sections.forEach(s => {
    const out = []; let pend = null;
    s.items.forEach(i => {
      if (isUsd(i) && !i.total) { pend = i; return; }
      if (pend && !i.total) { i = { ...i, note: [i.note, usdTxt(pend.amount) + ' in US dollars'].filter(Boolean).join(' · ') }; pend = null; }
      out.push(i);
    });
    if (pend) out.push({ ...pend, dollars: true });
    s.items = out;
  });
  const secs = p.sections.map(s => `<h2>${esc(s.name || 'Plan')}</h2><div class="card" style="padding:4px 14px">${s.items.map(i => {
    const tick = i.paid !== null && i.paid !== undefined && !i.total;
    if (i.seen && !i.paid) i = { ...i, note: ['Logged ' + shortDay(i.seen), i.note].filter(Boolean).join(' · ') };
    return `<div class="item ${i.paid ? 'done' : ''}">${tick ? `<button class="check ${i.paid ? 'on' : ''}" data-tick="${m.local ? i.id : i.row}" data-item="${esc(i.item)}" aria-label="Paid">${i.paid ? '✓' : ''}</button>` : '<span style="width:28px"></span>'}
      <div class="grow"><div class="t" style="${i.total ? 'font-weight:700' : ''}">${esc(i.item)}</div>${i.when || i.note ? `<div class="s">${esc([i.when, i.note].filter(Boolean).join(' · '))}</div>` : ''}</div>
      <div class="num" style="${i.total ? 'font-weight:700' : ''}">${i.dollars ? usdTxt(i.amount) : peso(i.amount)}</div>${m.local ? `<button class="muted" data-del="plan" data-id="${i.id}" aria-label="Remove">×</button>` : ''}</div>`;
  }).join('')}</div>`).join('');
  const sum = p.summary.length ? `<h2>If the plan holds</h2><div class="card" style="padding:4px 14px">${p.summary.map(s => {
    const key = /^savings at the end/i.test(s.label);
    return `<div class="item ${key ? 'hl' : ''}" style="${key ? 'border-radius:14px;padding-left:10px;padding-right:10px' : ''}"><div class="grow"><div style="${key ? 'font-weight:700' : ''}">${esc(s.label)}</div></div><div class="num" style="font-weight:${key ? 750 : 500};${key ? 'font-size:20px' : ''}">${peso(s.amount)}</div></div>`;
  }).join('')}</div>` : '';
  const add = m.local ? `<h2>Add to plan</h2><div class="card"><input id="pItem" placeholder="Item (like Rent)"><div class="row" style="margin-top:8px"><input id="pAmt" inputmode="decimal" placeholder="Amount"><input id="pSec" placeholder="Group (optional)"></div><button class="btn" style="margin-top:10px" data-act="addPlan">Add</button></div>` : '';
  return `<h1>${esc(p.title || 'Plan')}</h1>${outlookCard(m)}${sum}${sum && live(m.budget, m.today) && !m.local ? '<p class="muted" style="font-size:13px;margin:-2px 4px 12px">These are the December totals from your sheet.</p>' : ''}${secs}${add}`;
}
// What is left on the budget's last day: money now, minus everything still to be paid by then. Money still to come in is not counted.
const itemWord = t => (String(t).toLowerCase().match(/[a-z0-9-]{3,}/g) || []).find(x => !/^(the|monthly|postpaid|one|second|charge)$/.test(x)) || '';
const planRow = (m, name) => { let f = null; (m.plan && m.plan.sections || []).forEach(s => s.items.forEach(i => { if (!f && i.paid !== null && i.paid !== undefined && i.item.toLowerCase() === String(name).toLowerCase()) f = i; })); return f; };
const dueDone = (m, x) => !!x.seen || !!(planRow(m, x.item) || {}).paid;
function outlook(m) {
  const b = m.budget;
  if (!live(b, m.today) || !(+b.keep > 0) || !(m.balances || []).length) return null;
  const end = b.to, endDay = +end.slice(8), cur = m.today.slice(0, 7), endMo = end.slice(0, 7), lines = [], later = [];
  const add = (n, v) => { if (v > 0.004) lines.push([n, v]); }, after = (n, v) => { if (v > 0.004) later.push([n, v]); };
  const starts = (t, a) => String(t).toLowerCase().indexOf(a.toLowerCase()) === 0;
  const credit = m.balances.filter(x => isCredit(x.account)), onCredit = t => credit.some(x => starts(t, x.account));
  const have = m.balances.filter(x => !isCredit(x.account)).reduce((t, x) => t + x.balance, 0);
  const dues = !m.local && m.bills && m.bills.dueSoon || [], items = (m.plan && m.plan.sections || []).filter(x => !/coming in/i.test(x.name));
  const coming = (m.plan && m.plan.sections || []).filter(x => /coming in/i.test(x.name)).reduce((l, x) => l.concat(x.items), []).filter(i => i.paid === false);
  const who = m.fronted && m.fronted.owesYou || [];
  let monthly = 0, months = 0; const once = [];
  for (let mo = cur; mo <= endMo; mo = addMonth(mo, 1)) {
    months++;
    billsFor(m, mo).forEach(p => {
      if (p.done || (p.month && mo !== cur && p.month !== mo)) return;
      if (/company/i.test(p.from)) return; // the company pays this one
      const amt = Math.max(0, p.amount - (p.spent || 0));
      if (mo === endMo && p.from2 >= endDay) { if (p.from2 === endDay) after(p.item, amt); return; } // due on the last day: that day's pay covers it
      if (credit.some(x => x.account === p.from)) return after(p.item + ', on ' + p.from, amt); // goes on the card's next bill
      if (p.month) once.push([p.item, amt]); else monthly += amt;
    });
  }
  credit.forEach(c => {
    const owe = Math.max(0, -c.balance), listed = dues.filter(x => starts(x.item, c.account));
    const now = listed.length ? Math.min(owe, listed.filter(x => !dueDone(m, x)).reduce((t, x) => t + x.amount, 0)) : owe;
    add(c.account + (listed.length ? ' bill' : ', what you owe'), now); after(c.account + ', newer spending', owe - now);
  });
  dues.forEach(x => {
    if (dueDone(m, x) || onCredit(x.item)) return;
    const w = itemWord(x.item), paidBy = coming.find(i => Math.abs(i.amount - x.amount) < 1 && i.item.toLowerCase().split(/[^a-z0-9]+/).indexOf(w) >= 0);
    if (paidBy) return; // like SSS, paid with company money that is still coming
    const n = (x.item.match(/^owed to (.+)$/i) || [])[1], p = n && who.find(y => y.person.toLowerCase() === n.trim().toLowerCase()); // what they owe you comes off what you owe them
    if (p && p.owes > 0) add(x.item + ', minus what ' + p.person + ' owes you', x.amount - p.owes); else add(x.item, x.amount);
  });
  add('Monthly bills', monthly);
  once.forEach(x => add(x[0], x[1]));
  const names = dues.map(x => x.item.toLowerCase()), words = (m.payables || []).filter(p => !p.month).map(p => itemWord(p.item));
  items.forEach(x => add(x.name || 'Plan', x.items.filter(i => i.paid === false && !i.seen && !i.total && names.indexOf(i.item.toLowerCase()) < 0 && !/^subscriptions/i.test(i.item) && words.indexOf(itemWord(i.item)) < 0 && !onCredit(i.item)).reduce((t, i) => t + i.amount, 0)));
  if (S.familyBudget) { // the last month counts as a half when the budget ends around the middle of it
    const part = months > 1 ? Math.max(0.5, Math.round(endDay / daysIn(end) * 2) / 2) : 0;
    add('Family budget', Math.max(0, S.familyBudget - m.month.family) + S.familyBudget * (Math.max(0, months - 2) + part));
  }
  let normal = 0; const trip = {};
  for (let d = m.today; d <= end; d = addDays(d, 1)) { const x = b.days.find(y => d >= y.from && d <= y.to); if (x) { const k = x.name || 'Trip'; trip[k] = trip[k] || [0, 0]; trip[k][0] += x.limit; trip[k][1]++; } else normal++; }
  Object.keys(trip).forEach(k => add(k + ', ' + trip[k][1] + ' day' + (trip[k][1] === 1 ? '' : 's'), trip[k][0]));
  const allowed = have - b.keep - (+b.hold || 0) + (+b.plus || 0);
  const free = allowed - lines.reduce((t, l) => t + l[1], 0) + ((m.days[m.today] || {}).mine || 0); // today's spending already left the balance
  return { end, have, keep: +b.keep, hold: +b.hold || 0, plus: +b.plus || 0, allowed, lines, later, normal, free, perDay: normal ? Math.max(0, Math.floor(free / normal)) : 0 };
}
const perDayText = o => o.free < 0 ? `Your plan is <b>${peso(-o.free)}</b> short before any normal day.` : `${peso(o.free)} for ${o.normal} normal day${o.normal === 1 ? '' : 's'}. Ipon updates this as you log.`;
function outlookCard(m) {
  const o = m.outlook; if (!o) return '';
  const row = (l, v, sign) => `<div class="mrow"><span>${l}</span><b class="num">${sign || ''}${peso(v)}</b></div>`;
  return `<div class="card"><div class="muted">You can spend a day until ${esc(shortDay(o.end))}</div>
    <div class="num" style="font-size:30px;font-weight:750;margin-top:2px;color:var(--${o.free < 0 ? 'bad' : 'good'})">${peso(o.perDay)}</div>
    <div class="muted" style="font-size:13px;margin-bottom:6px">${perDayText(o)}</div>
    ${row('Money you have now', o.have)}${row('Savings', o.keep, '−')}${o.hold ? row('Company money', o.hold, '−') : ''}${o.plus ? row('Coming in, to spend', o.plus, '+') : ''}${row('<b>Allowed to spend</b>', o.allowed)}
    ${o.lines.map(l => row(esc(l[0]), l[1], '−')).join('')}
    ${o.later.length ? `<details class="spent"><summary>Not counted, for your ${esc(shortDay(o.end))} pay</summary>${o.later.map(l => row(esc(l[0]), l[1])).join('')}</details>` : ''}</div>`;
}
// ---- budget dates (Me) ----
let BD = null; // the dates being edited; empty until something is changed
const bdNow = m => BD || (m.budget ? { from: m.budget.from, to: m.budget.to, days: (m.budget.days || []).slice(), keep: m.budget.keep || 0, hold: m.budget.hold || 0, plus: m.budget.plus || 0 } : { from: m.today.slice(0, 7) + '-01', to: m.today.slice(0, 7) + '-' + daysIn(m.today), days: [] });
const num = q => Math.max(0, +$(q).value.replace(/[₱,\s]/g, '') || 0);
function savingsCard(m) {
  const b = bdNow(m);
  return `<div class="card"><div class="label" style="margin-top:0">My savings</div><input id="bdKeep" inputmode="decimal" value="${esc(b.keep || '')}" placeholder="Like 100000">
    <div class="muted" style="font-size:13px;margin:4px 2px 0">Ipon never counts this as money you can spend.</div>
    <div class="label">Company money in my accounts</div><input id="bdHold" inputmode="decimal" value="${esc(b.hold || '')}" placeholder="0">
    <div class="muted" style="font-size:13px;margin:4px 2px 0">Money you are only holding. Set it back to 0 when it leaves.</div>
    <button class="btn" data-act="bdSave" style="margin-top:14px">Save savings</button></div>`;
}
function budgetCard(m) {
  const b = bdNow(m);
  return `<div class="card"><div class="row" style="gap:10px"><div style="flex:1;min-width:0"><div class="label" style="margin-top:0">Starts</div><input type="date" id="bdFrom" value="${esc(b.from)}"></div><div style="flex:1;min-width:0"><div class="label" style="margin-top:0">Ends</div><input type="date" id="bdTo" value="${esc(b.to)}"></div></div>
    <div class="label">Money coming in that you will spend (optional)</div><input id="bdPlus" inputmode="decimal" value="${esc(b.plus || '')}" placeholder="0">
    <div class="label">Days with a different limit</div>
    ${b.days.length ? b.days.map((x, i) => `<div class="mrow"><span>${esc(x.name || 'Trip')}, ${esc(shortDay(x.from))} to ${esc(shortDay(x.to))}</span><span><b class="num">${peso(x.limit)}</b> a day <button class="muted" data-bdrm="${i}" aria-label="Remove" style="padding:6px 8px">×</button></span></div>`).join('') : '<div class="muted" style="font-size:13px">None. Add one for a trip.</div>'}
    <details class="spent"><summary>Add a trip</summary><input id="bdName" placeholder="Like Manila" style="margin-top:8px">
      <div class="row" style="gap:10px"><div style="flex:1;min-width:0"><div class="label">First day</div><input type="date" id="bdA"></div><div style="flex:1;min-width:0"><div class="label">Last day</div><input type="date" id="bdB"></div></div>
      <div class="label">Limit a day</div><input id="bdLim" inputmode="decimal" placeholder="Like 4000"><button class="btn ghost" data-act="bdAdd" style="margin-top:10px">Add trip</button></details>
    <button class="btn" data-act="bdSave" style="margin-top:14px">Save budget dates</button></div>`;
}
function saveBudget(m) { // sends dates, trips and the savings to keep
  const from = $('#bdFrom').value, to = $('#bdTo').value;
  if (!from || !to || to < from) { toast('Check the start and end dates'); return false; }
  if (daysBetween(from, to) > 93) { toast('Keep it to 3 months or less'); return false; }
  const body = { action: 'set_budget', from, to, days: bdNow(m).days, keep: num('#bdKeep'), hold: num('#bdHold'), plus: num('#bdPlus') }; BD = null;
  if (m.local) { S.budget = { from, to, days: body.days, keep: body.keep, hold: body.hold, plus: body.plus }; saveSettings(); } else enqueue('budget', body);
  return true;
}
// ---- bills: what you pay each month ----
let BT = 'pay', BM = null, PF = null; // which half, which month, the bill being added or edited
function applyPay(list, acts) {
  let l = list.map(p => ({ ...p, paid: (p.paid || []).slice() }));
  acts.forEach(b => {
    const p = l.find(x => x.id === b.id);
    if (b.action === 'pay_del') l = l.filter(x => x.id !== b.id);
    else if (b.action === 'pay_tick') { if (p) { p.paid = p.paid.filter(x => x !== b.month); if (b.paid) p.paid.push(b.month); } }
    else { const n = { id: b.id, item: b.item, amount: b.amount, day: b.day, month: b.month, from: b.from }; if (p) Object.assign(p, n); else l.push({ ...n, paid: [], seen: '' }); }
  });
  return l;
}
function payDo(m, body) {
  if (m.local) { S.payables = applyPay(S.payables || [], [body]); saveSettings(); } else enqueue('pay', body);
  render(true);
}
function billsFor(m, month) {
  const last = daysIn(month + '-01'), cur = m.today.slice(0, 7), td = +m.today.slice(8);
  return (m.payables || []).filter(p => !p.month || p.month === month || (month === cur && p.month < cur && !p.seen && p.paid.indexOf(p.month) < 0)).map(p => { // an unpaid one-time item carries over
    const n = (String(p.day).match(/\d+/g) || []).map(Number), end = /month ?end|end of/i.test(p.day);
    const from = end ? last : Math.min(last, n[0] || 0), to = end ? last : Math.min(last, n[1] || n[0] || 0);
    const seen = p.month || month === cur ? p.seen || '' : '', done = !!seen || p.paid.indexOf(p.month || month) >= 0;
    let state = '';
    if (!done && p.month && p.month < month) state = 'late';
    else if (!done && month === cur && from) state = td > to ? 'late' : td >= from ? 'now' : from - td <= 3 ? 'soon' : '';
    return { ...p, from2: from, to2: to, seen, done, state };
  }).sort((a, b) => (a.from2 || 99) - (b.from2 || 99) || b.amount - a.amount);
}
const payWhen = (p, month) => !p.from2 ? (p.month ? 'One time' : 'Any day') : shortDay((p.month || month) + '-' + String(p.from2).padStart(2, '0')) + (p.to2 > p.from2 ? ' to ' + p.to2 : '');
const payState = p => p.seen ? 'Charged ' + shortDay(p.seen) : p.done ? 'Paid' : p.spent > 0 ? peso(p.spent) + ' spent so far' : p.state === 'late' ? 'Not seen yet, check it' : p.state === 'now' ? (p.to2 > p.from2 ? 'Due around now' : 'Due today') : p.state === 'soon' ? 'Coming up' : '';
function dueCard(m) {
  if (!m.payables) return '';
  const l = billsFor(m, m.today.slice(0, 7)).filter(p => p.state === 'now' || p.state === 'soon');
  return l.length ? `<div class="card"><div class="row"><div class="muted">Bills coming up</div><button class="chip small" data-go-in="owed">See all</button></div>
    ${l.map(p => `<div class="mrow"><span>${esc(p.item)} <span style="font-size:13px">${esc(payWhen(p, m.today.slice(0, 7)))}</span></span><b class="num">${peso(p.amount)}</b></div>`).join('')}</div>` : '';
}
function payForm(m) {
  const f = PF, opt = [['', 'Any account']].concat(m.lists.accounts.map(a => [a, a]), [['Company money', 'Company money']]);
  if (f.from && !opt.some(o => o[0] === f.from)) opt.push([f.from, f.from]);
  return `<h2>${f.isNew ? 'Add a bill' : 'Edit bill'}</h2><div class="card">
    <div class="label" style="margin-top:0">What is it</div><input id="bItem" value="${esc(f.item)}" placeholder="Like Netflix">
    <div class="label">How much</div><input id="bAmt" inputmode="decimal" value="${esc(f.amount || '')}" placeholder="0">
    <div class="label">What day it charges</div><input id="bDay" value="${esc(f.day)}" placeholder="Like 19, or 11 to 15">
    <div class="label">How often</div><select id="bRep"><option value="">Every month</option><option value="${esc(f.month || BM)}" ${f.month ? 'selected' : ''}>Only in ${esc(monthName(f.month || BM))}</option></select>
    <div class="label">Pay from</div><select id="bFrom">${opt.map(o => `<option value="${esc(o[0])}" ${o[0] === f.from ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select>
    <button class="btn" style="margin-top:14px" data-act="paySave">Save bill</button>
    <div style="height:8px"></div><button class="btn ghost" data-act="payCancel">Cancel</button>
    ${f.isNew ? '' : `<div style="height:8px"></div><button class="btn ghost danger" data-act="payDel">Remove this bill</button>`}</div>`;
}
function viewPay(m) {
  const cur = m.today.slice(0, 7); if (!BM || BM < cur) BM = cur;
  if (PF) return payForm(m);
  if (!m.payables) return `<div class="card muted">Your bills show here once the sheet has synced.</div>`;
  const l = billsFor(m, BM), sum = a => a.reduce((t, p) => t + p.amount, 0), left = l.filter(p => !p.done);
  const due = !m.local && BM === cur && m.bills && m.bills.dueSoon || [];
  return `<div class="row" style="margin:4px 0 12px"><button class="chip" data-bm="-1" aria-label="Earlier month" ${BM <= cur ? 'disabled style="opacity:.35"' : ''}>‹</button>
    <b style="font-size:18px">${esc(monthName(BM))}</b><button class="chip" data-bm="1" aria-label="Next month">›</button></div>
  <div class="card"><div class="muted">Still to pay</div><div class="num" style="font-size:26px;font-weight:750;margin-top:2px">${peso(left.reduce((t, p) => t + Math.max(0, p.amount - (p.spent || 0)), 0))}</div>
    <div class="muted" style="font-size:13px">${peso(sum(l))} in all, ${l.length - left.length} of ${l.length} done</div></div>
  <div class="card" style="padding:4px 14px">${l.length ? l.map(p => `<div class="item ${p.done ? 'done' : ''}"><button class="check ${p.done ? 'on' : ''}" data-pay="${esc(p.id)}" data-on="${p.done ? 1 : ''}" ${p.seen ? 'disabled' : ''} aria-label="Paid">${p.done ? '✓' : ''}</button>
      <button class="grow paybtn" data-payedit="${esc(p.id)}"><div class="t">${esc(p.item)}</div><div class="s">${esc([payWhen(p, BM), p.from].filter(Boolean).join(' · '))}</div>${payState(p) ? `<div class="s" style="color:var(--${p.done ? 'good' : p.state === 'soon' ? 'soft' : 'bad'})">${esc(payState(p))}</div>` : ''}</button>
      <div class="num" style="font-weight:650">${peso(p.amount)}</div></div>`).join('') : '<div class="item muted">No bills yet.</div>'}</div>
  <p class="muted" style="font-size:13px;margin:-2px 4px 12px">Tap the box when you pay one. Tap the name to change or remove it.</p>
  <button class="btn" data-act="payNew">Add a bill</button>
  ${due.length ? `<h2>One-time dues in your Bills tab</h2><div class="card" style="padding:4px 14px">${due.map(x => { const pr = planRow(m, x.item), dn = dueDone(m, x); return `<div class="item ${dn ? 'done' : ''}">${pr ? `<button class="check ${dn ? 'on' : ''}" data-tick="${pr.row}" data-item="${esc(pr.item)}" ${x.seen && !pr.paid ? 'disabled' : ''} aria-label="Paid">${dn ? '✓' : ''}</button>` : '<span style="width:28px"></span>'}<div class="grow"><div class="t">${esc(x.item)}</div>${x.due ? `<div class="s">${esc(x.due)}</div>` : ''}${x.seen ? `<div class="s" style="color:var(--good)">Logged ${esc(shortDay(x.seen))}</div>` : ''}</div><div class="num" style="font-weight:650">${peso(x.amount)}</div></div>`; }).join('')}</div><p class="muted" style="font-size:13px;margin:-2px 4px 12px">Not in the total above. A tick here also ticks it in your December plan. Change amounts in your sheet.</p>` : ''}`;
}
function viewOwed(m) {
  const o = (m.fronted && m.fronted.owesYou || []).filter(x => m.local || Math.abs(x.owes) > 0.005);
  const bills = m.bills && m.bills.dueSoon || [], coming = m.fronted && m.fronted.coming || [];
  const list = (arr, f) => arr.length ? arr.map(f).join('') : `<div class="item muted">Nothing here.</div>`;
  const top = `<h1>Bills</h1><div class="seg"><button data-bt="pay" class="${BT === 'pay' ? 'on' : ''}">To pay</button><button data-bt="owed" class="${BT === 'owed' ? 'on' : ''}">Owed to me</button></div>`;
  if (BT === 'pay') return top + viewPay(m);
  return top + `
  <h2>Who owes you</h2><div class="card" style="padding:4px 14px">${list(o, x => `<div class="item"><div class="dot">🙋</div><div class="grow"><div class="t">${esc(x.person)}</div>${x.note ? `<div class="s">${esc(x.note)}</div>` : ''}</div><div class="num" style="font-weight:650">${peso(x.owes)}</div>${m.local ? `<button class="muted" data-del="owed" data-id="${x.id}">×</button>` : ''}</div>`)}</div>
  ${!m.local ? '' : `<h2>You owe / due soon</h2><div class="card" style="padding:4px 14px">${list(bills, x => `<div class="item"><div class="dot">🧾</div><div class="grow"><div class="t">${esc(x.item)}</div>${x.due || x.note ? `<div class="s">${esc([x.due, x.note].filter(Boolean).join(' · '))}</div>` : ''}</div><div class="num" style="font-weight:650">${peso(x.amount)}</div>${m.local ? `<button class="muted" data-del="bills" data-id="${x.id}">×</button>` : ''}</div>`)}</div>`}
  ${coming.length ? `<h2>Money coming in</h2><div class="card" style="padding:4px 14px">${list(coming, x => `<div class="item"><div class="dot">⬇</div><div class="grow"><div class="t">${esc(x.item)}</div><div class="s">${esc([x.when, x.note].filter(Boolean).join(' · '))}</div></div><div class="num">${x.cur === 'USD' ? (x.shown || '$' + x.amount) : peso(x.amount)}</div></div>`)}</div>` : ''}
  ${m.local ? `<h2>Add</h2><div class="card"><div class="seg"><button class="on" data-owekind="owed">Owes me</button><button data-owekind="bills">I owe / bill</button></div>
    <input id="oName" placeholder="Name or bill"><div class="row" style="margin-top:8px"><input id="oAmt" inputmode="decimal" placeholder="Amount"><input id="oNote" placeholder="Note or due date"></div>
    <button class="btn" style="margin-top:10px" data-act="addOwed">Add</button></div>` : ''}`;
}
function viewSettings(m) {
  const sheet = S.mode === 'sheet';
  return `<h1>Me</h1>
  <div class="card"><div class="label" style="margin-top:0">Your name</div><input id="sName" value="${esc(S.name)}" placeholder="Name">
    <div class="label">Daily limit</div><input id="sLimit" inputmode="decimal" value="${esc(m.limit)}">
    ${m.outlook ? `<div class="muted" style="font-size:13px;margin:4px 2px 0">Not used right now. Ipon works out ${peso(m.outlook.perDay)} a day from your money and savings.</div>` : sheet ? `<div class="muted" style="font-size:13px;margin:4px 2px 0">Saved into the Daily limit line of your sheet's plan.</div>` : ''}
    <div class="label">Family budget per month (optional)</div><input id="sFam" inputmode="decimal" value="${esc(S.familyBudget || '')}" placeholder="0">
    <div class="label">Ipon's glow-up outfit (after 7 good days)</div>
    <div class="seg"><button data-outfit="barong" class="${S.outfit !== 'filipiniana' ? 'on' : ''}">Barong</button><button data-outfit="filipiniana" class="${S.outfit === 'filipiniana' ? 'on' : ''}">Filipiniana</button></div>
    <button class="btn ghost" data-act="saveSettings">Save</button></div>
  <h2>Savings</h2>
  ${savingsCard(m)}
  <h2>Budget dates</h2>
  ${budgetCard(m)}
  <h2 id="bal">Account balances</h2>
  <div class="card">${balanceInputs(m)}<div class="muted" style="font-size:13px;margin:6px 2px 10px">Type what's in each account now. After that, every entry you log moves it. Leave one blank to stop tracking it.</div>
    <button class="btn ghost" data-act="saveBal">Save balances</button></div>
  <h2>Where your money lives</h2>
  <div class="card">${sheet ? `<div>Connected to your Google Sheet.</div><div class="muted" style="font-size:14px;margin:6px 0 12px">This phone keeps a copy so it works offline. Nothing is stored anywhere else.</div>
      <button class="btn ghost" data-act="syncNow">Sync now</button><div style="height:8px"></div><button class="btn ghost" data-act="disconnect">Disconnect this phone</button>`
    : `<div>On this phone only.</div><div class="muted" style="font-size:14px;margin:6px 0 12px">Deleting the app deletes your data, so make a backup now and then.</div>
      <button class="btn" data-act="toSheet">Switch to my Google Sheet</button><div class="muted" style="font-size:13px;margin:6px 2px 12px">In your sheet: Money app → Connect my phone, then scan. What you logged here stays on this phone.</div>
      <button class="btn ghost" data-act="backup">Save a backup file</button><div style="height:8px"></div>
      <label class="btn ghost" style="display:block;text-align:center">Restore a backup<input type="file" id="restore" accept="application/json,.json" hidden></label>`}</div>
  <h2>Reminders</h2>
  <div class="card">${remindCard()}</div>
  <h2>Partner</h2>
  <div class="card">${m.partner ? `<div><b>${esc(m.partner.name)}</b> shares a glimpse with you.</div>` : '<div class="muted">No partner glimpse yet.</div>'}
    ${sheet ? `<div class="muted" style="font-size:14px;margin-top:8px">To share yours: in your sheet, Money app → Share a glimpse with my partner. To stop: Money app → Stop sharing.</div>`
            : S.partnerConn ? `<div style="height:10px"></div><button class="btn ghost" data-act="unpair">Stop sharing</button>`
            : `<div class="muted" style="font-size:14px;margin:8px 0 10px">Your partner shows you a code from their sheet. Scan it to swap glimpses: totals and Ipon only, never your entries.</div><button class="btn ghost" data-act="pair">Scan partner's code</button>`}</div>
  ${!sheet ? `<h2>Your buttons on the + screen</h2>
  <p class="muted" style="font-size:14px;margin:-2px 4px 10px">Tap × to remove one. Type a new one and tap Add.</p>
  ${listEditor('accounts', 'Where your money is', 'Your wallets and banks, like Cash or GCash.', 'Like BDO')}
  ${listEditor('categories', 'What you spend on', 'Groups for your spending, like Food or Rides.', 'Like School')}
  ${listEditor('people', 'People you lend to or spend on', "Only asked when it's money you lent, money paid back to you, or family spending.", 'Like Tita Baby')}` : ''}
  <p class="muted" style="text-align:center;font-size:12px">Ipon ${VERSION}</p>`;
}
let GOTO = '';
function readProfile(m) {
  S.name = $('#sName').value.trim(); S.familyBudget = +$('#sFam').value || 0; pushProfile();
  const lim = Math.round((+$('#sLimit').value || 0) * 100) / 100;
  if (lim > 0 && lim !== m.limit) {
    if (S.mode === 'sheet') enqueue('limit', { action: 'set_limit', limit: lim });
    S.limit = lim;
  }
  saveSettings();
}
// Credit accounts (Atome, cards, pay-later) hold what you owe, not money you have.
const CREDIT_GUESS = /atome|billease|spaylater|ggives|gloan|tendopay|home ?credit|credit|card\b/i;
function isCredit(a) { return S.credit ? S.credit.indexOf(a) >= 0 : CREDIT_GUESS.test(a); }
function balanceInputs(m) {
  const set = {}; (m.balances || []).forEach(b => { set[b.account] = b.balance; });
  const accts = m.lists.accounts.slice(); Object.keys(set).forEach(a => { if (accts.indexOf(a) < 0) accts.push(a); });
  return accts.map(a => { const cr = isCredit(a), v = a in set ? Math.round((cr ? -set[a] : set[a]) * 100) / 100 : '';
    return `<div class="balrow"><span>${esc(a)}<button class="credit ${cr ? 'on' : ''}" data-credit="${esc(a)}">${cr ? 'Credit · you owe' : 'Mark as credit'}</button></span><input data-bal="${esc(a)}" inputmode="decimal" placeholder="${cr ? 'Owe ₱0' : '₱0'}" value="${v}" aria-label="${esc(a)}${cr ? ' amount you owe' : ' balance'}"></div>`; }).join('');
}
function saveBalances(m, quiet) {
  if ($('#sName')) readProfile(m);
  const had = {}; (m.balances || []).forEach(b => { had[b.account] = b.balance; });
  let n = 0;
  document.querySelectorAll('[data-bal]').forEach(el => {
    const a = el.dataset.bal, raw = el.value.replace(/[₱,\s]/g, ''), v = Math.round(+raw * (isCredit(a) ? -1 : 1) * 100) / 100;
    const clear = raw === '' && a in had, change = raw !== '' && isFinite(v) && v !== had[a];
    if (!clear && !change) return;
    n++;
    if (S.mode === 'sheet') {
      const q = LS.get('queue', []); q.push({ id: uid(), kind: 'bal', body: clear ? { action: 'set_balance', account: a, clear: true } : { action: 'set_balance', account: a, amount: v } }); LS.set('queue', q);
    } else {
      S.bal = S.bal || {};
      if (clear) delete S.bal[a];
      else S.bal[a] = v - (LOCALSUMS[a] || 0);
    }
  });
  saveSettings();
  if (!quiet) { toast(n ? 'Balances saved' : 'Nothing changed'); render(true); }
}
let LOCALSUMS = {};
function viewIntake(m) {
  return `<h1>Let's set you up</h1>
  <div class="stage small" id="stage"><img id="ipsrc" class="ipsrc" src="ipon/01-hero.jpg" alt=""><canvas id="ipon" class="ipcv" aria-hidden="true"></canvas></div>
  <div class="bubble">Tell me a little about you. You can change all of this later in Me.</div>
  <div class="card"><div class="label" style="margin-top:0">Your name</div><input id="sName" value="${esc(S.name)}" placeholder="Like Wei" autocomplete="given-name">
    <div class="label">How much can you spend a day?</div><input id="sLimit" inputmode="decimal" value="${esc(m.limit)}">
    <div class="muted" style="font-size:13px;margin:4px 2px 0">Your daily spending. Family, one-offs and bills don't count here.</div>
    <div class="label">Family budget per month (optional)</div><input id="sFam" inputmode="decimal" value="${esc(S.familyBudget || '')}" placeholder="0">
    <div class="label">Ipon's glow-up outfit (after 7 good days)</div>
    <div class="seg"><button data-outfit="barong" class="${S.outfit !== 'filipiniana' ? 'on' : ''}">Barong</button><button data-outfit="filipiniana" class="${S.outfit === 'filipiniana' ? 'on' : ''}">Filipiniana</button></div></div>
  <h2>What's in your accounts now? (optional)</h2>
  <div class="card">${balanceInputs(m)}<div class="muted" style="font-size:13px;margin-top:6px">So Ipon can show your balance. Skip any you don't want to track.</div></div>
  <button class="btn" data-act="intakeDone">Start</button>`;
}
function finishIntake(m) {
  readProfile(m); saveBalances(m, true);
  S.profileDone = true; saveSettings(); go('today');
}
function pushConn() { return S.mode === 'sheet' ? S.conn : S.partnerConn; }
function remindCard() {
  if (LS.get('pushOn', false)) return `<div>Ipon reminds you at 9 PM if you haven't logged yet.</div>`;
  if (!pushConn()) return `<div class="muted" style="font-size:14px">Reminders come from a Google Sheet. Connect a sheet, or scan your partner's code, to turn them on.</div>`;
  if (!('Notification' in window) || !('PushManager' in window) || !navigator.standalone && !matchMedia('(display-mode: standalone)').matches)
    return `<div class="muted" style="font-size:14px">Open Ipon from its Home Screen icon to turn on reminders. (iPhone only allows reminders there.)</div>`;
  return `<div class="muted" style="font-size:14px;margin-bottom:10px">A nudge at 9 PM if you haven't logged. It never shows amounts.</div><button class="btn ghost" data-act="pushOn">Turn on reminders</button>`;
}
function loadScript(src) { return new Promise((res, rej) => { const el = document.createElement('script'); el.src = src; el.onload = res; el.onerror = rej; document.head.appendChild(el); }); }
async function enablePush() {
  const perm = await Notification.requestPermission(); // first, while the tap still counts
  if (perm !== 'granted') return toast('Reminders blocked. Allow them in Settings > Notifications > Ipon.');
  try {
    let cfg = LS.get('pushcfg', null);
    if (!cfg) { const r = await call(pushConn(), { action: 'push_config' }); cfg = r.web; if (cfg) LS.set('pushcfg', cfg); }
    if (!cfg) return toast("Reminders aren't set up in the sheet yet.");
    if (!window.firebase) { await loadScript('vendor/firebase-app-compat.js'); await loadScript('vendor/firebase-messaging-compat.js'); }
    if (!firebase.apps.length) firebase.initializeApp({ apiKey: cfg.apiKey, projectId: cfg.projectId, messagingSenderId: cfg.messagingSenderId, appId: cfg.appId });
    const reg = await navigator.serviceWorker.ready;
    const token = await firebase.messaging().getToken({ vapidKey: cfg.vapidKey, serviceWorkerRegistration: reg });
    const r = await call(pushConn(), { action: 'push_add', token });
    if (!r.ok) throw new Error(r.error);
    LS.set('pushOn', true); toast('Reminders on'); render(true);
  } catch (e) { toast('Could not turn on reminders. Try again with signal.'); }
}
function listEditor(key, title, help, ph) {
  return `<div class="card"><div style="font-weight:700">${esc(title)}</div><div class="muted" style="font-size:13px;margin:2px 0 10px">${esc(help)}</div>
    <div class="chips" style="flex-wrap:wrap">${S.lists[key].map(v => `<span class="chip">${esc(v)} <button data-ldel="${key}" data-v="${esc(v)}" aria-label="Remove ${esc(v)}" style="color:var(--soft);margin-left:4px">×</button></span>`).join('')}</div>
    <div class="row" style="margin-top:4px"><input id="ladd-${key}" placeholder="${esc(ph)}" autocomplete="off"><button class="btn ghost" style="width:auto" data-ladd="${key}">Add</button></div></div>`;
}
function renderWelcome() {
  document.body.classList.add('welcome');
  $('#screen').innerHTML = `<h1>Hi, I'm Ipon!</h1>
  <div class="stage" id="stage"><img id="ipsrc" class="ipsrc" src="ipon/01-hero.jpg" alt=""><canvas id="ipon" class="ipcv" aria-hidden="true"></canvas></div><div class="bubble">I grow fluffier when you log and stay on budget.</div>
  <h2>Where should your money live?</h2>
  <button class="card" style="width:100%;text-align:left" data-act="startLocal"><b>On this phone</b><div class="muted" style="font-size:14px;margin-top:4px">Easiest. No account, works offline. Only you see it.</div></button>
  <button class="card" style="width:100%;text-align:left" data-act="connect"><b>My Google Sheet</b><div class="muted" style="font-size:14px;margin-top:4px">In your sheet, open Money app → Connect my phone, then scan the code.</div></button>
  <p class="muted" style="text-align:center;font-size:13px">You can change this later in Me.</p>`;
  startBreath();
  $('#screen').onclick = e => { const a = e.target.closest('[data-act]'); if (!a) return; if (a.dataset.act === 'startLocal') { S.mode = 'local'; S.started = todayYmd(); saveSettings(); go(S.profileDone ? 'today' : 'intake'); } else scan('owner'); };
}

// ---------------- actions ----------------
function bind(m) {
  const sc = $('#screen');
  sc.oninput = e => { const t = e.target; // name and family budget save as you type
    if (t.id === 'sName') { S.name = t.value.trim(); saveSettings(); pushProfile(); }
    if (t.id === 'sFam') { S.familyBudget = +t.value || 0; saveSettings(); pushProfile(); } };
  sc.onchange = e => {
    const t = e.target;
    if (t.id === 'sLimit' && route === 'settings') { readProfile(m); return toast('Daily limit saved'); }
    if (t.id === 'shotIn' && t.files && t.files[0]) return fromShot(m, t.files[0]);
    if (!t.dataset || !t.dataset.f || !F) return;
    F[t.dataset.f] = t.value; F.what = $('#what') ? $('#what').value : F.what;
    if (t.dataset.f === 'type' && (WHO_TYPES.indexOf(t.value) < 0 || t.value === 'Transfer')) F.who = '';
    if (t.dataset.f === 'acct' && F.type === 'Transfer' && F.who === t.value) F.who = '';
    render();
  };
  sc.onclick = async e => {
    const t = e.target.closest('button,[data-act]'); if (!t || t.tagName === 'LABEL') return;
    if (t.id === 'stage' || t.closest('#stage')) return;
    if (t.dataset.key) return key(t.dataset.key);
    if (t.dataset.chip) { const g = t.dataset.chip, v = t.dataset.v; F[g] = F[g] === v && g === 'who' ? '' : v; if (g === 'type' && WHO_TYPES.indexOf(v) < 0) F.who = ''; F.what = $('#what') ? $('#what').value : F.what; return render(); }
    if (t.dataset.dir) { const toIn = t.dataset.dir === 'in'; if ((IN_TYPES.indexOf(F.type) >= 0) !== toIn) { F.type = toIn ? 'Income' : 'Mine'; F.cat = ''; F.who = ''; } F.what = $('#what').value; return render(); }
    if (t.dataset.bt) { BT = t.dataset.bt; PF = null; return render(); }
    if (t.dataset.bm) { BM = addMonth(BM, +t.dataset.bm); return render(); }
    if (t.dataset.pay) return payDo(m, { action: 'pay_tick', id: t.dataset.pay, month: ((m.payables || []).find(p => p.id === t.dataset.pay) || {}).month || BM, paid: !t.dataset.on });
    if (t.dataset.payedit) { PF = { ...m.payables.find(p => p.id === t.dataset.payedit) }; return render(); }
    if (t.dataset.tick) return tick(m, t.dataset.tick, t.dataset.item);
    if (t.dataset.del) { await dbDel(t.dataset.del, t.dataset.id); return render(true); }
    if (t.dataset.ldel) { const k = t.dataset.ldel; S.lists = { ...S.lists, [k]: S.lists[k].filter(x => x !== t.dataset.v) }; saveSettings(); return render(true); }
    if (t.dataset.ladd) { const k = t.dataset.ladd, v = $('#ladd-' + k).value.trim(); if (!v) return; if (S.lists[k].indexOf(v) < 0) S.lists = { ...S.lists, [k]: [...S.lists[k], v] }; saveSettings(); toast('Added ' + v); return render(true); }
    if (t.dataset.outfit) { S.outfit = t.dataset.outfit; saveSettings(); return render(true); }
    if (t.dataset.owekind) { sc.querySelectorAll('[data-owekind]').forEach(b => b.classList.toggle('on', b === t)); return; }
    if (t.dataset.skind) { SC = { kind: t.dataset.skind, text: '', res: null }; return render(); }
    if (t.dataset.goIn) { if (t.dataset.goIn === 'history') HM = null; GOTO = t.dataset.to || ''; return go(t.dataset.goIn); }
    if (t.dataset.hm) { HM = addMonth(HM, +t.dataset.hm); return render(); }
    if (t.dataset.sdel) { scanKeep(); SC.res.splice(+t.dataset.sdel, 1); return render(true); }
    const act = t.dataset.act;
    if (act === 'openScan') { SC = { kind: SC.kind, text: '', res: null }; return go('scan'); }
    if (act === 'scanRead') {
      SC.text = $('#stext').value;
      if (!SC.text.trim()) return toast('Scan or type something first');
      SC.res = SC.kind === 'receipt' ? IponScan.parseReceipt(SC.text) : IponScan.parseList(SC.text);
      return render();
    }
    if (act === 'scanSaveReceipt') {
      const amt = Math.round((+$('#srAmt').value || 0) * 100) / 100; if (!(amt > 0)) return toast('Check the total');
      ding(); S.lastAccount = $('#srAcct').value; saveSettings();
      await commitEntry({ out: amt, description: $('#srWhat').value.trim(), category: $('[data-scat="r"]').value, account: S.lastAccount, note: 'Scanned receipt' });
      toast('Saved ' + peso(amt)); SC = { kind: 'receipt', text: '', res: null }; gainXp(1); pendingClip = 'ipon/v02-happy.mp4'; return go('today');
    }
    if (act === 'scanSaveList') {
      scanKeep(); const rows = SC.res.filter(x => +x.amount > 0); if (!rows.length) return;
      ding(); S.lastAccount = $('#srAcct').value; saveSettings();
      for (const x of rows) await commitEntry({ out: Math.round(+x.amount * 100) / 100, description: x.what, category: x.category, account: S.lastAccount, note: 'Scanned list' });
      toast('Added ' + rows.length + ' entries'); SC = { kind: 'list', text: '', res: null }; gainXp(rows.length); pendingClip = 'ipon/v02-happy.mp4'; return go('today');
    }
    if (act === 'save') { if (+F.amt > 0 && !F.edit) ding(); return saveEntry(m); }
    if (act === 'edit') return editRow(ROWS[+t.dataset.i]);
    if (act === 'cancelEdit') { const b = F.back || 'today'; F = null; return go(b); }
    if (act === 'deleteEntry') return deleteEdit(F.edit);
    if (act === 'saveBal') return saveBalances(m);
    if (act === 'intakeDone') return finishIntake(m);
    if (act === 'quiet') {
      if (S.mode === 'sheet') enqueue('quiet', { action: 'quiet', date: m.today }); else await dbPut('quiet', { date: m.today });
      ding(); gainXp(1); pendingClip = 'ipon/v02-happy.mp4'; toast('Logged a no-spend day. Ipon is proud.'); return render();
    }
    if (t.dataset.credit) { const a = t.dataset.credit; S.credit = S.credit || m.lists.accounts.filter(isCredit); const i = S.credit.indexOf(a); if (i >= 0) S.credit.splice(i, 1); else S.credit.push(a); saveSettings(); return render(true); }
    if (t.dataset.bdrm) { BD = bdNow(m); BD.from = $('#bdFrom').value; BD.to = $('#bdTo').value; BD.plus = num('#bdPlus'); BD.days.splice(+t.dataset.bdrm, 1); return render(true); }
    if (act === 'bdAdd') {
      const a = $('#bdA').value, b = $('#bdB').value, l = +$('#bdLim').value;
      if (!a || !b || b < a) return toast('Pick the first and last day');
      if (!(l > 0)) return toast('Type the limit a day');
      BD = bdNow(m); BD.from = $('#bdFrom').value; BD.to = $('#bdTo').value; BD.plus = num('#bdPlus'); BD.days.push({ name: $('#bdName').value.trim(), from: a, to: b, limit: l });
      ['#bdName', '#bdA', '#bdB', '#bdLim'].forEach(x => { $(x).value = ''; }); toast('Added. Now tap Save budget dates'); return render(true);
    }
    if (act === 'bdSave') { if (saveBudget(m)) { toast('Saved'); return render(true); } return; }
    if (act === 'saveSettings') { readProfile(m); toast('Saved'); return render(true); }
    if (act === 'saveLists') {
      const sp = v => v.split(',').map(s => s.trim()).filter(Boolean);
      S.lists = { ...S.lists, accounts: sp($('#lAcc').value), categories: sp($('#lCat').value), people: sp($('#lPeo').value) }; saveSettings(); toast('Lists saved'); return;
    }
    if (act === 'pushOn') return enablePush();
    if (act === 'syncNow') { toast('Syncing…'); return sync(); }
    if (act === 'disconnect') { if (confirm('Disconnect this phone from your sheet? Your sheet keeps everything.')) { ['cache', 'queue'].forEach(LS.del); delete S.conn; S.mode = null; saveSettings(); render(); } return; }
    if (act === 'pair') return scan('partner');
    if (act === 'toSheet') return scan('owner');
    if (act === 'unpair') { delete S.partnerConn; LS.del('partnerGlimpse'); saveSettings(); return render(true); }
    if (act === 'backup') return backup();
    if (act === 'payNew') { PF = { isNew: true, id: uid(), item: '', amount: '', day: '', month: '', from: '' }; return render(); }
    if (act === 'payCancel') { PF = null; return render(); }
    if (act === 'payDel') { if (!confirm('Remove ' + PF.item + ' from your bills?')) return; const id = PF.id; PF = null; return payDo(m, { action: 'pay_del', id }); }
    if (act === 'paySave') {
      const item = $('#bItem').value.trim(), amount = +$('#bAmt').value.replace(/[₱,\s]/g, '');
      if (!item) return toast('Type what it is first');
      if (!(amount > 0)) return toast('Type how much it is');
      const body = { action: 'pay_save', id: PF.id, item, amount, day: $('#bDay').value.trim(), month: $('#bRep').value, from: $('#bFrom').value };
      PF = null; toast('Saved'); return payDo(m, body);
    }
    if (act === 'addPlan') {
      const item = $('#pItem').value.trim(), amount = +$('#pAmt').value || 0; if (!item) return;
      await dbPut('plan', { id: uid(), item, amount, section: $('#pSec').value.trim() || 'Plan', paid: false, made: Date.now() }); return render(true);
    }
    if (act === 'addOwed') {
      const kind = sc.querySelector('[data-owekind].on').dataset.owekind, name = $('#oName').value.trim(), amount = +$('#oAmt').value || 0, note = $('#oNote').value.trim(); if (!name) return;
      await dbPut(kind, kind === 'owed' ? { id: uid(), person: name, owes: amount, note } : { id: uid(), item: name, amount, due: note }); return render(true);
    }
  };
  const st = $('#stage');
  if (st) st.onclick = () => { if (art(m.mood).furry) playClip('ipon/v03-twist.mp4'); };
  const rs = $('#restore'); if (rs) rs.onchange = () => restore(rs.files[0]);
}
function scanKeep() {
  if (!SC.res || SC.kind !== 'list') return;
  SC.res.forEach((x, i) => { const w = $(`[data-swhat="${i}"]`), a = $(`[data-samt="${i}"]`), c = $(`[data-scat="${i}"]`); if (w) x.what = w.value; if (a) x.amount = +a.value || 0; if (c) x.category = c.value; });
}
function key(k) {
  let a = F.amt;
  if (k === '⌫') a = a.slice(0, -1);
  else if (k === '.') { if (a.indexOf('.') < 0) a = (a || '0') + '.'; }
  else if (!(a.indexOf('.') >= 0 && a.split('.')[1].length >= 2) && a.replace('.', '').length < 8) a = (a === '0' ? '' : a) + k;
  F.amt = a;
  const isIn = IN_TYPES.indexOf(F.type) >= 0;
  $('#amt').innerHTML = a ? (isIn ? '+' : '') + '₱' + esc(Number(a.replace(/\.$/, '')).toLocaleString('en-PH', { maximumFractionDigits: 2 })) + (a.endsWith('.') ? '.' : '') : '<span class="muted">₱0</span>';
}
async function saveEntry(m) {
  F.what = $('#what').value.trim();
  const amount = Math.round((+F.amt || 0) * 100) / 100;
  if (!(amount > 0)) return toast('Type an amount first');
  const isIn = IN_TYPES.indexOf(F.type) >= 0;
  const cat = isIn ? (F.type === 'Payback' ? 'Payback' : F.cat || 'Other income') : F.type === 'Transfer' ? '' : F.type === 'Fronted' ? 'Loan or fronted' : F.cat;
  if (!isIn && F.type !== 'Transfer' && F.type !== 'Fronted' && !F.cat) return toast('Pick what it was first');
  const who = WHO_TYPES.indexOf(F.type) >= 0 || F.type === 'Transfer' ? F.who : '';
  const label = F.type === 'Transfer' ? (who ? (isCredit(who) ? 'Paid ' + who : 'Moved to ' + who) : 'Moved to another account') : F.type === 'Fronted' ? 'Paid for ' + (who || 'someone') : F.type === 'Payback' ? 'Paid back by ' + (who || 'someone') : cat;
  const entry = { date: F.date, account: F.acct, description: label || F.type, in: isIn ? amount : '', out: isIn ? '' : amount, category: cat, type: F.type, who, note: F.what };
  if (F.edit) return saveEdit(F.edit, entry);
  const cid = uid();
  if (S.mode === 'sheet') enqueue('log', { action: 'log', cid, ...entry });
  else await dbPut('tx', { id: cid, ...entry, what: entry.description, in: +entry.in || 0, out: +entry.out || 0, made: Date.now() });
  const u = LS.get('usage', {}); u.cat = u.cat || {}; u.acct = u.acct || {}; if (F.cat) u.cat[F.cat] = (u.cat[F.cat] || 0) + 1; u.acct[F.acct] = (u.acct[F.acct] || 0) + 1; LS.set('usage', u);
  S.lastAccount = F.acct; saveSettings();
  toast('Saved ' + peso(amount) + (S.mode === 'sheet' && !navigator.onLine ? ' · will send when online' : ''));
  F = null; pendingClip = 'ipon/v02-happy.mp4'; gainXp(1);
  if (S.partnerConn) setTimeout(sync, 500);
  go('today');
}
// Edits: the sheet finds the row by its Log ID, or by date + amount + description; the phone shows the change at once.
function patchRows(r, entry) {
  const same = x => (r.id && x.id === r.id && (!r.row || x.row === r.row)) || (!r.id && x.row === r.row && x.date === r.date && (+x.in || 0) === (+r.in || 0) && (+x.out || 0) === (+r.out || 0));
  const fix = list => list.map(x => same(x) ? (entry ? { ...x, ...entry, what: entry.description, in: +entry.in || 0, out: +entry.out || 0 } : null) : x).filter(Boolean);
  const c = LS.get('cache', null); if (c) { c.todayRows = fix(c.todayRows || []).filter(x => x.date === c.today); LS.set('cache', c); }
  const h = LS.get('hist', {}); Object.keys(h).forEach(k => { h[k].rows = fix(h[k].rows); h[k].at = 0; }); LS.set('hist', h);
}
async function saveEdit(r, entry) {
  if (S.mode === 'sheet') {
    enqueue('edit', { action: 'edit', row: r.row, id: r.id, orig: { date: r.date, in: +r.in || 0, out: +r.out || 0, what: r.what }, ...entry });
    patchRows(r, entry);
  } else await dbPut('tx', { ...r, ...entry, what: entry.description, in: +entry.in || 0, out: +entry.out || 0 });
  const back = F.back || 'today'; F = null; toast('Updated'); go(back);
}
async function deleteEdit(r) {
  if (!confirm('Delete this entry? This removes it from ' + (S.mode === 'sheet' ? 'your sheet.' : 'this phone.'))) return;
  if (S.mode === 'sheet') { enqueue('delete', { action: 'delete', row: r.row, id: r.id, orig: { date: r.date, in: +r.in || 0, out: +r.out || 0, what: r.what } }); patchRows(r, null); }
  else await dbDel('tx', r.id);
  const back = F.back || 'today'; F = null; toast('Deleted'); go(back);
}
function editRow(r) {
  if (r.pending) return toast('Still sending this one. Try again in a moment.');
  if (S.mode === 'sheet' && !r.row) return toast('Sync first, then try again.');
  F = { amt: String(+r.in || +r.out || ''), type: r.type || 'Mine', cat: r.category || '', acct: r.account || 'Cash', who: r.who || '', what: r.note || ((r.what || r.description) !== r.category && !/^(Paid for|Paid back by|Moved to|Paid \S+$)/.test(r.what || r.description || '') ? r.what || r.description || '' : ''), date: r.date, edit: r, back: route };
  go('log');
}
async function commitEntry(e) {
  const cid = uid();
  const entry = { date: e.date || todayYmd(), account: e.account || S.lastAccount || 'Cash', description: e.description || e.category || 'Spending', in: '', out: e.out, category: e.category || '', type: e.type || 'Mine', who: '', note: e.note || '' };
  if (S.mode === 'sheet') enqueue('log', { action: 'log', cid, ...entry });
  else await dbPut('tx', { id: cid, ...entry, what: entry.description, in: 0, out: +entry.out, made: Date.now() });
}
async function tick(m, id, item) {
  if (m.local) { const all = await dbAll('plan'); const it = all.find(x => x.id === id); if (it) { it.paid = !it.paid; await dbPut('plan', it); } return render(true); }
  const row = +id; let cur = false;
  m.plan.sections.forEach(s => s.items.forEach(i => { if (i.row === row) cur = !!i.paid; }));
  enqueue('tick', { action: 'tick', row, item, paid: !cur }); render(true);
}
async function backup() {
  const data = { app: 'ipon', version: VERSION, made: new Date().toISOString(), settings: { ...S, conn: undefined, partnerConn: undefined } };
  for (const s of ['tx', 'plan', 'owed', 'bills', 'quiet']) data[s] = await dbAll(s);
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const name = 'ipon-backup-' + todayYmd() + '.json';
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function restore(file) {
  if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    if (d.app !== 'ipon') throw new Error('not an Ipon backup');
    if (!confirm('Replace what is on this phone with the backup from ' + (d.made || '').slice(0, 10) + '?')) return;
    for (const s of ['tx', 'plan', 'owed', 'bills', 'quiet']) { await dbClear(s); for (const o of d[s] || []) await dbPut(s, o); }
    S = { ...S, ...d.settings, mode: 'local' }; saveSettings(); toast('Backup restored'); render();
  } catch (e) { toast('That file is not an Ipon backup'); }
}

// ---------------- QR scanning (inside the installed app) ----------------
// Screenshot → entry. The text reader runs on the phone (vendor/tesseract); nothing leaves it.
const TESS = 'vendor/tesseract/';
async function shotText(file) {
  if (!window.Tesseract) await loadScript(TESS + 'tesseract.min.js');
  const abs = f => new URL(TESS + f, location.href).href;
  const w = await Tesseract.createWorker('eng', 1, { workerPath: abs('worker.min.js'), corePath: abs(''), langPath: abs(''), gzip: true, workerBlobURL: false, cacheMethod: 'none' });
  try { return (await w.recognize(file)).data.text; } finally { w.terminate(); }
}
async function fromShot(m, file) {
  SC.busy = true; render(true);
  let text = '';
  try { text = await shotText(file); } catch (e) { SC.busy = false; render(true); return toast("Couldn't read that picture. Try again, or type it on the + screen."); }
  SC.busy = false;
  const r = IponScan.parseShot(text, m.lists.accounts, m.today);
  if (!r.amount) { render(true); return toast("I couldn't find an amount. Type it on the + screen."); }
  const isIn = r.dir === 'in';
  const cats = isIn ? inCats(m) : m.lists.categories;
  F = { ...newForm(m), amt: String(r.amount), type: isIn ? 'Income' : 'Mine', cat: cats.indexOf(r.category) >= 0 ? r.category : '', acct: r.account || S.lastAccount || m.lists.accounts[0] || 'Cash',
        who: '', what: r.who ? (isIn ? 'From ' : 'To ') + r.who : '', date: r.date || m.today, shot: true };
  go('log');
}
function needQr() { return window.jsQR ? Promise.resolve() : new Promise((ok, no) => { const el = document.createElement('script'); el.src = 'vendor/jsQR.js'; el.onload = ok; el.onerror = no; document.head.appendChild(el); }); }
async function scan(role) {
  needQr().catch(() => {});
  const ov = document.createElement('div'); ov.className = 'scan';
  ov.innerHTML = `<video playsinline muted></video><div class="frame"></div><button>Cancel</button>`;
  document.body.appendChild(ov);
  let stream = null, done = false;
  const stop = () => { done = true; if (stream) stream.getTracks().forEach(t => t.stop()); ov.remove(); };
  ov.querySelector('button').onclick = stop;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch (e) { stop(); return toast('Camera blocked. Allow the camera for this app in Settings.'); }
  const v = ov.querySelector('video'); v.srcObject = stream; await v.play();
  const c = document.createElement('canvas'), ctx = c.getContext('2d', { willReadFrequently: true });
  const tickScan = async () => {
    if (done) return;
    if (v.videoWidth) {
      const w = 480, h = Math.round(v.videoHeight / v.videoWidth * w); c.width = w; c.height = h; ctx.drawImage(v, 0, 0, w, h);
      const q = window.jsQR && jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
      if (q && q.data) {
        let p = null; try { p = JSON.parse(q.data); } catch (e) {}
        if (p && p.mt === 1 && /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(p.u) && typeof p.k === 'string' && p.k.length >= 32) {
          stop();
          if (p.r !== role) return toast(role === 'owner' ? "That's a partner code. Use Connect my phone in your sheet." : "That's a connect code, not a partner code.");
          return connected({ u: p.u, k: p.k }, role);
        }
      }
    }
    requestAnimationFrame(tickScan);
  };
  tickScan();
}
async function connected(conn, role) {
  toast('Checking…');
  try {
    const r = await call(conn, { action: 'ping' });
    if (!r.ok || r.role !== role) throw new Error('bad');
    if (role === 'owner') { S.mode = 'sheet'; S.conn = conn; LS.del('cache'); }
    else S.partnerConn = conn;
    saveSettings(); toast(role === 'owner' ? 'Connected to your sheet' : 'Sharing glimpses with your partner');
    go(role === 'owner' && !S.profileDone ? 'intake' : 'today'); sync();
  } catch (e) { toast('Could not connect. Check your signal and scan again.'); }
}

// ---------------- shell ----------------
let toastT = null;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
function go(r) { route = r; if (location.hash !== '#' + r) history.replaceState(null, '', '#' + r); window.scrollTo(0, 0); render(); }
document.querySelector('.tabs').onclick = e => { const b = e.target.closest('[data-go]'); if (b && S.mode) { if (b.dataset.go === 'log') F = null; go(b.dataset.go); } };
window.addEventListener('hashchange', () => { const r = location.hash.slice(1); if (r && r !== route) go(r); });
window.addEventListener('online', sync);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { render(true); sync(); } });
setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 120000);
if ('serviceWorker' in navigator) {
  // get updates on the next open: check for a new version, and reload once when it takes over
  const had = !!navigator.serviceWorker.controller;
  const bootAt = Date.now();
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && Date.now() - bootAt < 4000 && !sessionStorage.getItem('ipon.reloaded')) { sessionStorage.setItem('ipon.reloaded', 1); location.reload(); } });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => { r.update(); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') r.update(); }); }).catch(() => {});
}
if (S.mode === 'local' && !S.started) { S.started = todayYmd(); saveSettings(); }
if (S.mode && S.profileDone === undefined) { S.profileDone = true; saveSettings(); } // people already set up skip the intake
route = (location.hash.slice(1) || 'today'); if (!['today', 'log', 'scan', 'history', 'plan', 'owed', 'settings', 'intake'].includes(route)) route = 'today';
render(); sync();

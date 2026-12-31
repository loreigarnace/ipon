'use strict';
/* Ipon money tracker. Two modes:
 *  - local: everything in IndexedDB on this phone (backup file in Settings)
 *  - sheet: a copy of the last summary + a send queue in localStorage; the Google Sheet (via Apps Script) is the truth.
 * The connection (script URL + key) comes from a QR code and lives only in this phone's storage. Never log it. */

const VERSION = '1.43.1';
const $ = (s, el = document) => el.querySelector(s);
const fmtPeso = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });
const peso = n => fmtPeso.format(Number(n) || 0).replace(/\.00$/, '');
const peso0 = n => peso(Math.round(Number(n) || 0)); // totals read easier without cents
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const todayYmd = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
const addDays = (ymd, k) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };
const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => (b % 36).toString(36)).join('');
const niceDate = ymd => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });

const DEFAULT_LISTS = {
  categories: ['Food & coffee', 'Groceries & stores', 'Rides & delivery', 'Shopping', 'Bills & utilities', 'Home & repairs', 'Utang / loan payment', 'Health', 'Fun & travel', 'Gifts & occasions', 'Cash & other'],
  types: ['Mine', 'Family', 'Fronted', 'One-off', 'Payback', 'Income', 'Transfer'],
  people: ['Papa', 'Mom', 'Others'],
  accounts: ['Cash', 'GCash', 'Maya']
};
const IN_TYPES = ['Income', 'Payback'];
const WHO_TYPES = ['Fronted', 'Payback', 'Family'];
// Family spending is only for people who said they support their family. Old family entries always stay as they are.
const famOn = () => S.breadwinner === true, famBudget = () => S.breadwinner === false ? 0 : +S.familyBudget || 0;
function bwField() {
  return `<div class="label">Are you a breadwinner?</div>
    <div class="seg"><button type="button" data-bw="1" class="${S.breadwinner === true ? 'on' : ''}" aria-pressed="${S.breadwinner === true}">Yes</button><button type="button" data-bw="0" class="${S.breadwinner === false ? 'on' : ''}" aria-pressed="${S.breadwinner === false}">No</button></div>
    <div class="muted" style="font-size:13px;margin:4px 2px 0">Say yes if you help pay for your family. You get a Family button in Log and a family budget.</div>
    <div id="famBox" ${famOn() ? '' : 'hidden'}><div class="label">Family budget a month (optional)</div><input id="sFam" inputmode="decimal" value="${esc(S.familyBudget || '')}" placeholder="0"></div>`;
}
const bwOpen = () => S.breadwinner !== true && S.breadwinner !== false; // not answered yet, whatever else this phone remembers about setup
let BWASKED = false;
function bwAsk() { // pops up on Home once each time Ipon opens, until it is answered. The card stays under it
  if (TOUR || INTRO) return; // never over the guide or the video
  if (!S.intro && route === 'today' && S.mode) return introAsk();
  if (BWASKED || !bwOpen()) return tourAsk();
  if (!S.mode || route !== 'today' || document.querySelector('dialog[open]')) return;
  BWASKED = true;
  const d = document.createElement('dialog'); d.id = 'paySheet'; d.setAttribute('aria-labelledby', 'psTitle');
  d.innerHTML = `<div class="row"><h2 id="psTitle" tabindex="-1">Are you a breadwinner?</h2><button class="chip small" data-ps="x">Later</button></div>
    <p class="note" style="margin:4px 2px 12px">Say yes if you help pay for your family. You get a Family button in Log, so what you spend on them stays apart from your own spending. You can change this in Me, under Profile.</p>
    <button class="btn" data-ps="1">Yes</button><button class="btn ghost" style="margin-top:10px" data-ps="0">No</button>`;
  d.onclick = e => { const b = e.target.closest('[data-ps]'); if (!b && e.target !== d) return; d.close(); d.remove(); if (b && b.dataset.ps !== 'x') setBw(b.dataset.ps === '1'); setTimeout(tourAsk, 700); };
  d.addEventListener('close', () => d.remove()); document.body.appendChild(d); d.showModal(); $('#psTitle', d).focus();
}
function setBw(yes) { S.breadwinner = yes; saveSettings(); toast(yes ? 'Family is now in Log' : 'Okay, no Family button'); render(true); }
function bwCard() { // for people who set up before this question existed, or skipped it
  if (!bwOpen()) return '';
  return `<div class="card"><b>Are you a breadwinner?</b><p class="note" style="margin:4px 0 10px">Say yes if you help pay for your family. You get a Family button in Log, so what you spend on them stays apart from your own spending. You can change this in Me, under Profile.</p>
  <div class="row" style="gap:8px"><button class="btn" style="margin:0" data-bw="1">Yes</button><button class="btn ghost" style="margin:0" data-bw="0">No</button></div></div>`;
}
// Ipon's own icons: chunky rounded shapes in the tile's colour, a soft second layer, and one orange accent each. 24 x 24.
// b body, s soft layer, a accent, k cut-out; capitals are the same as lines
const GL = (() => {
  const P = (c, d, x) => `<path class="g${{ B: 'bl', A: 'al', K: 'kl' }[c] || c}" d="${d}"${x || ''}/>`, R = (c, x, y, w, h, r) => `<rect class="g${c}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/>`, C = (c, x, y, r) => `<circle class="g${c}" cx="${x}" cy="${y}" r="${r}"/>`, T = (t, s) => `<g transform="${t}">${s}</g>`;
  const receipt = P('b', 'M5 5.2A2.2 2.2 0 0 1 7.2 3h9.6A2.2 2.2 0 0 1 19 5.2v14.6c0 .9-1 1.4-1.7.8l-1.5-1.2-2 1.5a1.1 1.1 0 0 1-1.3 0L12 20.5l-.5.4a1.1 1.1 0 0 1-1.3 0l-2-1.5-1.5 1.2c-.7.6-1.7.1-1.7-.8z') + P('K', 'M9 8h6') + P('A', 'M9 12.4h3.4');
  return {
    food: R('b', 3.5, 9, 13, 11.5, 4.6) + P('B', 'M16.5 11.8h1a2.9 2.9 0 0 1 0 5.8h-1.4') + P('A', 'M7.8 3.4v2.4M12.2 3.4v2.4'),
    basket: C('a', 9.3, 7, 3) + C('s', 14.8, 6.6, 3.3) + P('b', 'M4.3 9.6h15.4a1.7 1.7 0 0 1 1.7 2l-1.2 6.2a3.3 3.3 0 0 1-3.2 2.7H7a3.3 3.3 0 0 1-3.2-2.7l-1.2-6.2a1.7 1.7 0 0 1 1.7-2z') + P('K', 'M9 13.4v3.2M12 13.4v3.2M15 13.4v3.2'),
    ride: P('b', 'M3 15.6a4.6 4.6 0 0 1 4.6-4.4h3.6a2.6 2.6 0 0 1 2.6 2.6v.4c.8-1.7 1.9-2.7 3-3.2L15.4 6h-1.9a1.2 1.2 0 0 1 0-2.4h2.8c.5 0 1 .4 1.2.9l2.9 10.6a1.3 1.3 0 0 1-1.2 1.7H4.2A1.2 1.2 0 0 1 3 15.6z') + C('b', 7.3, 17.4, 3.5) + C('b', 17.3, 17.4, 3.5) + C('k', 7.3, 17.4, 1.3) + C('k', 17.3, 17.4, 1.3) + R('a', 4, 7.2, 7.6, 3, 1.5),
    bag: P('B', 'M8.3 9V7.2a3.7 3.7 0 0 1 7.4 0V9') + P('b', 'M6.4 8h11.2a2 2 0 0 1 2 1.8l.8 8a2.9 2.9 0 0 1-2.9 3.2H6.5a2.9 2.9 0 0 1-2.9-3.2l.8-8a2 2 0 0 1 2-1.8z') + P('A', 'M8.9 12.3a3.1 3.1 0 0 0 6.2 0'),
    paw: C('b', 5.2, 11, 2.2) + C('b', 9.3, 6.2, 2.5) + C('b', 14.7, 6.2, 2.5) + C('b', 18.8, 11, 2.2) + P('a', 'M12 10.8c2.8 0 5.6 3.2 5.6 6.2a3 3 0 0 1-3.4 3 14 14 0 0 0-4.4 0 3 3 0 0 1-3.4-3c0-3 2.8-6.2 5.6-6.2z'),
    gift: R('b', 4.2, 10.5, 15.6, 10.5, 3) + R('b', 2.8, 7.4, 18.4, 5, 2) + R('a', 10.6, 7.4, 2.8, 13.6, 0) + P('A', 'M12 7.2C10.8 3.2 7 2.6 6.9 4.9c0 1.7 2.4 2.3 5.1 2.3zM12 7.2c1.2-4 5-4.6 5.1-2.3 0 1.7-2.4 2.3-5.1 2.3z'),
    ticket: T('rotate(-14 12 12)', P('b', 'M4.7 5.8h14.6A2.2 2.2 0 0 1 21.5 8v1.7a2.3 2.3 0 0 0 0 4.6V16a2.2 2.2 0 0 1-2.2 2.2H4.7A2.2 2.2 0 0 1 2.5 16v-1.7a2.3 2.3 0 0 0 0-4.6V8a2.2 2.2 0 0 1 2.2-2.2z') + P('K', 'M8.3 9v.2M8.3 12v.1M8.3 14.9v.1') + C('a', 14.6, 12, 2.7)),
    cash: R('s', 4.5, 4, 15, 9, 3) + R('b', 2.3, 7.2, 19.4, 12.6, 3.6) + C('a', 12, 13.5, 3.1) + C('k', 5.9, 13.5, 1) + C('k', 18.1, 13.5, 1),
    subs: R('b', 2.5, 4.3, 19, 13, 3.8) + P('B', 'M8.5 20.7h7') + P('a', 'M10.2 8.3c0-.7.7-1.1 1.3-.8l4 2.5c.6.3.6 1.1 0 1.5l-4 2.5c-.6.3-1.3-.1-1.3-.8z'),
    wifi: P('B', 'M3.2 9.7a12.6 12.6 0 0 1 17.6 0') + P('B', 'M6.8 13.7a7.4 7.4 0 0 1 10.4 0') + C('a', 12, 18.2, 2.3),
    gym: T('rotate(-35 12 12)', R('s', 1.2, 8.8, 4, 6.4, 1.8) + R('s', 18.8, 8.8, 4, 6.4, 1.8) + R('a', 8, 10.6, 8, 2.8, 1) + R('b', 4, 6, 4.8, 12, 2.2) + R('b', 15.2, 6, 4.8, 12, 2.2)),
    health: T('rotate(-45 12 12)', P('b', 'M12.4 7.3H7a4.7 4.7 0 0 0 0 9.4h5.4z') + P('a', 'M12.4 7.3H17a4.7 4.7 0 0 1 0 9.4h-4.6z') + P('K', 'M7 10.2h2')),
    gov: P('b', 'M11.1 2.9a2 2 0 0 1 1.8 0l7.5 4a1.2 1.2 0 0 1-.6 2.3H4.2a1.2 1.2 0 0 1-.6-2.3z') + R('b', 4.6, 10.6, 3, 6.4, 1) + R('a', 10.5, 10.6, 3, 6.4, 1) + R('b', 16.4, 10.6, 3, 6.4, 1) + R('b', 3, 18, 18, 3.2, 1.6),
    receipt,
    loan: R('b', 4, 16.2, 16, 4.6, 2.3) + R('s', 5.6, 10.7, 15, 4.6, 2.3) + R('a', 3.4, 5.2, 15, 4.6, 2.3),
    hand: C('a', 13, 6.7, 4) + P('b', 'M2.6 14.2c0-.7.5-1.2 1.2-1.2h2.5c.5 0 1-.1 1.5-.300 1.5-.6 3.2-.3 4.3.8l.4.3h2.4a1.9 1.9 0 0 1 1.9 1.9l3-1.6a1.7 1.7 0 0 1 1.8 2.9l-5.3 3.7a5 5 0 0 1-2.9.9H3.8c-.7 0-1.2-.5-1.2-1.2z') + P('K', 'M10.8 17.2h3.6'),
    gem: P('b', 'M7.9 4h8.2c.6 0 1.2.3 1.6.8l3.2 4.2c.5.7.5 1.6 0 2.2l-7.4 8.9a2 2 0 0 1-3 0l-7.4-8.9a1.8 1.8 0 0 1 0-2.2l3.2-4.2c.4-.5 1-.8 1.6-.8z') + P('a', 'M9 9.6h6c.5 0 .8.5.6.9l-3 5.9c-.2.5-.9.5-1.2 0l-3-5.9c-.2-.4.1-.9.6-.9z'),
    wallet: P('s', 'M6 7.5 14.6 3.6a2 2 0 0 1 2.8 1.7v3.2z') + R('b', 2.8, 6.7, 18.4, 13.8, 4) + R('a', 14.6, 11.3, 7.6, 4.6, 2.3),
    chart: R('s', 3.5, 12.5, 4.6, 8, 2) + R('b', 9.7, 8, 4.6, 12.5, 2) + R('a', 15.9, 3.5, 4.6, 17, 2),
    home: P('b', 'M10.2 3.5a2.8 2.8 0 0 1 3.6 0l6 5.2a3 3 0 0 1 1 2.2v6.9a3.2 3.2 0 0 1-3.2 3.2H6.4a3.2 3.2 0 0 1-3.2-3.2v-6.9a3 3 0 0 1 1-2.2z') + P('a', 'M12 17.6s-3.9-2.2-3.9-4.9a2.1 2.1 0 0 1 3.9-1 2.1 2.1 0 0 1 3.9 1c0 2.7-3.9 4.9-3.9 4.9z'),
    tools: T('rotate(40 12 12)', R('a', 10.3, 9, 3.4, 13.2, 1.7) + P('b', 'M6.2 3.2h8.6c2.6 0 4.6 1.3 5.6 3.6.3.7-.4 1.3-1.1 1-1.3-.6-2.6-.7-3.9-.1V9a1.4 1.4 0 0 1-1.4 1.4H6.2A2.2 2.2 0 0 1 4 8.2V5.4a2.2 2.2 0 0 1 2.2-2.2z')),
    lock: P('B', 'M7.9 11V8.1a4.1 4.1 0 0 1 8.2 0V11') + R('b', 4.2, 10, 15.6, 11, 3.8) + C('a', 12, 14.7, 1.9) + P('A', 'M12 15.5v1.7'),
    calendar: P('B', 'M8 3.4v3M16 3.4v3') + R('b', 3.3, 5, 17.4, 15.8, 4) + P('K', 'M6.8 10.2h10.4') + R('a', 12.7, 13, 4.4, 4.2, 1.4),
    hug: P('A', 'M9.4 5V1.9M6.4 5.7 4.9 3.2M12.4 5.7l1.5-2.5') + C('b', 9.4, 12, 7.8) + P('K', 'M4.7 10.7a1.3 1.3 0 0 1 2.3 0M9.6 10.7a1.3 1.3 0 0 1 2.3 0M6.8 13.4a1.8 1.8 0 0 0 2.8 0', ' style="stroke-width:1.4"') + C('k', 17, 16.6, 5.7) + P('A', 'M17 12.6v-2.2M14.9 13l-.9-1.7M19.1 13l.9-1.7', ' style="stroke-width:1.5"') + C('a', 17, 16.8, 4.7) + C('k', 15.6, 15.6, .8) + C('k', 18.7, 15.6, .8) + P('K', 'M10.5 20.4c2.6.9 5.2.8 7.6-.4', ' style="stroke-width:4.6"') + P('B', 'M8.6 18.9c3.2 1.7 6.6 1.9 9.5.9', ' style="stroke-width:3"') + P('a', 'M19.6 8.3c-1.5-1-2.4-1.8-2.4-2.9a1.3 1.3 0 0 1 2.4-.7 1.3 1.3 0 0 1 2.4.7c0 1.1-.9 1.9-2.4 2.9z'),
    ipon: P('A', 'M12 7V2.8M8.9 7.6 7.2 4.3M15.1 7.6l1.7-3.3') + C('b', 12, 14, 7.5) + C('k', 9.3, 13.3, 1.2) + C('k', 14.7, 13.3, 1.2) + P('K', 'M10.4 16.5a2.2 2.2 0 0 0 3.2 0', ' style="stroke-width:1.5"'),
    sheet: R('b', 4.2, 3, 15.6, 18, 3.6) + P('K', 'M8 8.3h8M8 12h8') + R('a', 7.7, 14.7, 5, 2.8, 1.2),
    bell: P('A', 'M9.9 20.2a2.5 2.5 0 0 0 4.2 0') + P('b', 'M12 2.8a6.4 6.4 0 0 1 6.4 6.4v2.7c0 .5.1.9.4 1.3l1.3 2.1a1.5 1.5 0 0 1-1.3 2.3H5.2a1.5 1.5 0 0 1-1.3-2.3l1.3-2.1c.3-.4.4-.8.4-1.3V9.2A6.4 6.4 0 0 1 12 2.8z'),
    heart: P('b', 'M12 20.6c-.3 0-.6-.1-.9-.3C8.5 18.7 3 14.7 3 9.3a4.9 4.9 0 0 1 9-2.7 4.9 4.9 0 0 1 9 2.7c0 5.4-5.5 9.4-8.1 11-.3.2-.6.3-.9.3z') + P('A', 'M7 9.6c0-1.2.7-2 1.7-2.2'),
    tag: P('b', 'M13 3h5.5A2.5 2.5 0 0 1 21 5.5V11c0 .7-.3 1.4-.8 1.9l-7 7.1a2.7 2.7 0 0 1-3.8 0L4 14.6a2.7 2.7 0 0 1 0-3.8l7.1-7c.5-.5 1.2-.8 1.9-.8z') + C('a', 16.2, 7.8, 1.9),
    plus: P('B', 'M12 5v14M5 12h14', ' style="stroke-width:3.4"'),
    calc: R('b', 4.2, 2.8, 15.6, 18.4, 3.8) + R('a', 7.5, 6, 9, 3.8, 1.3) + C('k', 8.8, 13.4, 1.15) + C('k', 12, 13.4, 1.15) + C('k', 15.2, 13.4, 1.15) + C('k', 8.8, 17.2, 1.15) + C('k', 12, 17.2, 1.15) + C('k', 15.2, 17.2, 1.15),
    people: C('a', 16.5, 8.8, 2.9) + P('s', 'M14 19.5h6a1.7 1.7 0 0 0 1.7-1.9 5.2 5.2 0 0 0-7.7-4z') + C('b', 9, 7.8, 3.8) + P('b', 'M9 12.8a6.7 6.7 0 0 1 6.7 5.7 1.7 1.7 0 0 1-1.7 2H4a1.7 1.7 0 0 1-1.7-2A6.7 6.7 0 0 1 9 12.8z'),
    shield: P('b', 'M11.2 2.9a2.3 2.3 0 0 1 1.6 0l5.7 2.1A2.3 2.3 0 0 1 20 7.2v4.3c0 4.6-3 7.7-7.1 9.5a2.2 2.2 0 0 1-1.8 0C7 19.2 4 16.1 4 11.5V7.2A2.3 2.3 0 0 1 5.5 5z') + P('A', 'm8.7 11.9 2.3 2.3 4.3-4.5'),
    company: R('s', 13, 8.6, 7.8, 12.4, 2.5) + R('b', 3.5, 3, 12, 18, 3) + P('K', 'M7.3 7.5h.1M11.6 7.5h.1M7.3 11.3h.1M11.6 11.3h.1', ' style="stroke-width:2.3"') + R('a', 7.7, 15.4, 3.6, 5.6, 1.2),
    camera: P('b', 'M8.9 4.6c.3-.5.9-.8 1.5-.8h3.2c.6 0 1.2.3 1.5.8l.9 1.5h2a3.5 3.5 0 0 1 3.5 3.5v7a3.5 3.5 0 0 1-3.5 3.5H6a3.5 3.5 0 0 1-3.5-3.5v-7A3.5 3.5 0 0 1 6 6.1h2z') + C('k', 12, 12.9, 4.2) + C('a', 12, 12.9, 2.5),
    search: P('B', 'M15.3 15.3 20 20', ' style="stroke-width:3.2"') + C('b', 10.3, 10.3, 7.3) + C('k', 10.3, 10.3, 4.5) + C('a', 10.3, 10.3, 2.2),
    bulb: P('b', 'M12 2.7a7 7 0 0 1 4.3 12.5c-.7.6-1.1 1.3-1.1 2H8.8c0-.7-.4-1.4-1.1-2A7 7 0 0 1 12 2.7z') + P('A', 'M9.8 20.5h4.4') + P('K', 'M8.7 9.4A3.4 3.4 0 0 1 11.2 6.6'),
    warn: P('a', 'M9.8 4.3a2.5 2.5 0 0 1 4.4 0l6.7 12.1a2.5 2.5 0 0 1-2.2 3.7H5.3a2.5 2.5 0 0 1-2.2-3.7z') + P('K', 'M12 9v3.8M12 16.2v.1', ' style="stroke-width:2.3"'),
    guide: C('b', 12, 12, 9.2) + P('a', 'M15.9 7.3c.5-.2 1 .3.8.8l-2.3 5.5a1.6 1.6 0 0 1-.8.8l-5.5 2.3c-.5.2-1-.3-.8-.8l2.3-5.5c.2-.4.4-.7.8-.8z') + C('k', 12, 12, 1.2),
    swap: P('B', 'M4 8.5h14M14.7 4.7l3.8 3.8-3.8 3.8') + P('A', 'M20 15.7H6M9.3 12.9 5.5 15.7l3.8 3.8'),
    flame: P('a', 'M12.7 2.5c.4 3 5.9 5.6 5.9 11.3a6.6 6.6 0 0 1-13.2 0c0-2.6 1.2-4.2 2.4-5.5.4-.5 1.2-.3 1.4.3l.5 1.2c1.4-1.7 1.9-4.5 1.7-6.9 0-.7.9-1.1 1.3-.4z') + P('k', 'M12.2 12.5c1.3 1.2 2.5 2.3 2.5 4.1a2.7 2.7 0 0 1-5.4 0c0-1.8 1.6-2.7 2.9-4.1z'),
    star: P('b', 'M10.4 3.7a1.8 1.8 0 0 1 3.2 0l1.9 3.9 4.3.6a1.8 1.8 0 0 1 1 3.1l-3.1 3 .7 4.3a1.8 1.8 0 0 1-2.6 1.9L12 18.5l-3.8 2a1.8 1.8 0 0 1-2.6-1.9l.7-4.3-3.1-3a1.8 1.8 0 0 1 1-3.1l4.3-.6z'),
    income: P('B', 'M4 14.5v2.3a3.2 3.2 0 0 0 3.2 3.2h9.6a3.2 3.2 0 0 0 3.2-3.2v-2.3') + P('A', 'M12 3.7v10.6M7.9 10.4l4.1 4.1 4.1-4.1', ' style="stroke-width:2.8"'),
    salary: R('a', 6, 3, 12, 11, 2.2) + P('K', 'M10.5 6.4h3') + P('b', 'M3 9.6c0-.9 1-1.5 1.8-1l6.2 4a1.9 1.9 0 0 0 2 0l6.2-4c.8-.5 1.8.1 1.8 1v7.7a3.5 3.5 0 0 1-3.5 3.5h-11A3.5 3.5 0 0 1 3 17.3z'),
    commission: P('b', 'M10.3 3.2a2.5 2.5 0 0 1 3.4 0l1 .9 1.3-.1a2.5 2.5 0 0 1 2.6 2.1l.2 1.3 1.1.8a2.5 2.5 0 0 1 .8 3.3l-.6 1.2.4 1.3a2.5 2.5 0 0 1-1.5 3l-1.2.5-.5 1.2a2.5 2.5 0 0 1-3.1 1.4L12 19.7l-1.2.4a2.5 2.5 0 0 1-3.1-1.4l-.5-1.2-1.2-.5a2.5 2.5 0 0 1-1.5-3l.4-1.3-.6-1.2a2.5 2.5 0 0 1 .8-3.3l1.1-.8.2-1.3A2.5 2.5 0 0 1 9 4l1.3.1z') + P('K', 'm14.7 8.9-5.4 6') + C('a', 9.2, 9.3, 1.6) + C('a', 14.8, 14.5, 1.6),
    back: P('B', 'M4.2 12a7.9 7.9 0 1 0 2.5-5.8M4.4 3.7v3.8h3.9') + C('a', 12, 12.1, 3.3),
    refund: P('B', 'M8.3 4.2 4 8.5l4.3 4.3') + P('B', 'M4.7 8.5h9.6a5.3 5.3 0 0 1 0 10.7H9.5') + C('a', 5.3, 19.1, 1.8),
    check: P('B', 'm5.2 12.6 4.5 4.5L19 7.4', ' style="stroke-width:3.2"'),
    erase: P('b', 'M9.3 5h8.9a3.3 3.3 0 0 1 3.3 3.3v7.4a3.3 3.3 0 0 1-3.3 3.3H9.3a3 3 0 0 1-2.2-1l-4.5-5a1.5 1.5 0 0 1 0-2l4.5-5a3 3 0 0 1 2.2-1z') + P('K', 'm11.7 9.6 4.8 4.8M16.5 9.6l-4.8 4.8'),
    pen: P('B', 'M5 19l.8-3.6L15.6 5.6a2 2 0 0 1 2.8 2.8L8.6 18.2z'),
    dots: C('s', 6, 12, 2.1) + C('b', 12, 12, 2.1) + C('a', 18, 12, 2.1)
  };
})();
const ico = k => `<svg class="gi" viewBox="0 0 24 24" aria-hidden="true">${GL[k]}</svg>`;
const ICON = Object.fromEntries(Object.entries({ 'Food & coffee': 'food', 'Groceries & stores': 'basket', 'Rides & delivery': 'ride', Shopping: 'bag', Dogs: 'paw', 'Home & repairs': 'tools', 'Gifts & occasions': 'gift',
  'Fun & travel': 'ticket', 'Cash & other': 'cash', Subscriptions: 'subs', 'Phone & internet': 'wifi', 'Gym & fitness': 'gym', Health: 'health', 'Government & tax': 'gov', 'Bills & utilities': 'receipt', 'Utang / loan payment': 'loan', 'Loan or fronted': 'hand', 'Big one-off': 'gem' }).map(x => [x[0], ico(x[1])]));

// ---------------- storage ----------------
const LS = {
  get(k, d) { try { const v = localStorage.getItem('ipon.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { localStorage.setItem('ipon.' + k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem('ipon.' + k); }
};
let S = LS.get('settings', { mode: null, name: '', limit: 1000, familyBudget: 0, outfit: 'barong', lastAccount: '', lists: DEFAULT_LISTS });
const saveSettings = () => { LS.set('settings', S); touchSafe(); };
// Phones set up before "Home & repairs" existed get it once (delete it and it stays deleted). Sheet users get theirs from the sheet's Lists tab.
if (S.mode === 'local' && !S.homeCat && S.lists && S.lists.categories) {
  const c = S.lists.categories.slice(), at = c.indexOf('Bills & utilities');
  if (c.indexOf('Home & repairs') < 0) c.splice(at < 0 ? c.length : at + 1, 0, 'Home & repairs');
  S = { ...S, homeCat: 1, lists: { ...S.lists, categories: c } }; LS.set('settings', S);
}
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
    r.onsuccess = () => { r.result.onclose = () => { dbp = null; }; res(r.result); }; r.onerror = () => { dbp = null; rej(r.error); };
  });
  return dbp;
}
async function dbAll(store) { const d = await db(); return new Promise((res, rej) => { const q = d.transaction(store).objectStore(store).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
async function dbPut(store, obj) { if (store === 'tx') LS.set('logAt', Date.now()); const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, 'readwrite'); t.objectStore(store).put(obj); t.oncomplete = () => { touchSafe(); res(); }; t.onerror = () => rej(t.error); }); }
async function dbDel(store, id) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, 'readwrite'); t.objectStore(store).delete(id); t.oncomplete = () => { touchSafe(); res(); }; t.onerror = () => rej(t.error); }); }
async function dbClear(store) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, 'readwrite'); t.objectStore(store).clear(); t.oncomplete = res; t.onerror = () => rej(t.error); }); }

// ---------------- safety copies (phone-only mode) ----------------
// A second store on this phone keeps the last 7 days' copies, so records can be put back if the main ones go missing.
// It can't help when the iPhone clears everything Ipon stored; only a backup file can.
const STORES = ['tx', 'plan', 'owed', 'bills', 'quiet'];
let safeT = 0;
function touchSafe() { if (S.mode !== 'local') return; clearTimeout(safeT); safeT = setTimeout(() => safeCopy().catch(() => {}), 1500); }
function safeDb() { return new Promise((res, rej) => { const r = indexedDB.open('ipon-safe', 1); r.onupgradeneeded = () => r.result.createObjectStore('copies', { keyPath: 'day' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function snapshot() {
  const d = { app: 'ipon', version: VERSION, made: new Date().toISOString(), settings: { ...S, conn: undefined, partnerConn: undefined } };
  for (const n of STORES) d[n] = await dbAll(n);
  return d;
}
async function safeCopies() { const d = await safeDb(); return new Promise((res, rej) => { const q = d.transaction('copies').objectStore('copies').getAll(); q.onsuccess = () => { d.close(); res(q.result); }; q.onerror = () => { d.close(); rej(q.error); }; }); }
async function safeCopy() {
  const c = JSON.parse(JSON.stringify(await snapshot())); if (!c.tx.length) return; // never replace a copy with nothing
  const all = await safeCopies(), old = all.map(x => x.day).sort(), day = todayYmd(), same = all.find(x => x.day === day);
  if (same && same.data.tx.length >= 5 && c.tx.length < same.data.tx.length / 2) return; // most records just vanished: keep the fuller copy
  const d = await safeDb();
  await new Promise((res, rej) => { const t = d.transaction('copies', 'readwrite'), st = t.objectStore('copies'); st.put({ day, data: c }); old.filter(x => x !== day).slice(0, -6).forEach(x => st.delete(x)); t.oncomplete = res; t.onerror = () => rej(t.error); });
  d.close();
}
async function putBack(d, add) { // add: keep what is here now and only fill in what is missing
  for (const n of STORES) { if (!add) await dbClear(n); for (const o of d[n] || []) await dbPut(n, o); }
  S = { ...S, ...d.settings, mode: 'local', profileDone: true }; saveSettings(); LS.del('hist');
}
const spanOf = tx => { const d = tx.map(r => r.date).sort(); return tx.length + (tx.length === 1 ? ' entry' : ' entries') + (d.length ? ', ' + shortDay(d[0]) + (d[0] !== d[d.length - 1] ? ' to ' + shortDay(d[d.length - 1]) : '') : ''); };
let FOUND = null, looked = 0; // records on this phone that the screen is not showing
async function lookForRecords() {
  if (S.mode === 'sheet' || looked) return; looked = 1;
  try {
    const tx = await dbAll('tx'), best = (await safeCopies()).sort((a, b) => b.data.tx.length - a.data.tx.length || b.day.localeCompare(a.day))[0];
    if (!S.mode && tx.length) FOUND = { text: spanOf(tx), open: async () => { const first = tx.map(r => r.date).sort()[0]; S = { ...S, ...(best ? best.data.settings : {}), mode: 'local', profileDone: true }; S.started = S.started || first; saveSettings(); } };
    else if (best && (!tx.length || best.data.tx.length >= 5 && tx.length < best.data.tx.length / 2)) FOUND = { text: spanOf(best.data.tx), open: () => putBack(best.data, true) };
    if (FOUND) render(true);
  } catch (e) {}
}
const foundCard = () => FOUND ? `<button class="card tint c-green" style="width:100%;text-align:left" data-act="openFound"><b>I found records on this phone</b><div style="font-size:14px;margin-top:4px">${esc(FOUND.text)}. Tap to put them back.</div></button>` : '';
async function openFound() { const f = FOUND; if (!f) return; FOUND = null; await f.open(); toast('Your records are back'); go('today'); }
const backupDays = () => { const t = LS.get('backupAt', 0); return t ? Math.floor((Date.now() - t) / 864e5) : -1; };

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
const PLANNED = { 'Utang / loan payment': 1, Subscriptions: 1, Dogs: 1, 'Home & repairs': 1, 'Gifts & occasions': 1, 'Government & tax': 1, 'Big one-off': 1 };
const JOB = 'AI job costs';
const everyday = r => r.type === 'Mine' && !r.bill && !PLANNED[r.category] && r.category !== JOB;
const ownSpend = r => (r.type === 'Mine' || r.type === 'Family' || r.type === 'One-off') && r.category !== JOB;
function addTotal(t, r, today) {
  const out = +r.out || 0; if (r.date > today) return;
  if (everyday(r) && r.date >= t.budgetFrom) t.everyday += out;
  if (r.date.slice(0, 7) === today.slice(0, 7)) {
    if (ownSpend(r)) { const c = realCat(r); t.own += out; t.byCat[c] = (t.byCat[c] || 0) + out; }
    else if (r.type === 'Fronted') t.fronted += out;
    else if (r.category === JOB) t.job += out;
  }
  if (t.lastPay && r.date >= t.lastPay && ownSpend(r)) t.sincePay += out;
}
// Budget dates can cross months, and some days (a trip) can have their own limit.
const limitFn = (b, limit) => d => { const x = (b && b.days || []).find(y => d >= y.from && d <= y.to); return x ? x.limit : limit; };
// Once the budget dates pass, the same dates carry on in the next month, so the number never quietly disappears.
function rollBudget(b, today) {
  if (!b || !b.to || b.to >= today) return b;
  const step = (d, n) => { const k = addMonth(d.slice(0, 7), n), last = daysIn(k + '-01'), dd = +d.slice(8); return k + '-' + String(dd === daysIn(d) ? last : Math.min(dd, last)).padStart(2, '0'); };
  let n = 1; while (step(b.to, n) < today && n < 600) n++;
  return { ...b, from: step(b.from, n), to: step(b.to, n), plus: 0, days: (b.days || []).filter(x => x.to >= today) };
}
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
  const m = await baseModel(); m.budget = rollBudget(m.budget, m.today); const o = outlook(m); m.outlook = o;
  if (!o) return m;
  // With savings set, the daily limit is worked out from what is really left, not typed.
  const set = m.limitOn; m.limitOn = d => d < m.today ? set(d) : m.budget.days.some(x => d >= x.from && d <= x.to) ? Math.floor(set(d) * o.share) : o.perDay;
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
    const bal = {}, gaps = JSON.parse(JSON.stringify(base.gaps || {})); (base.balances || []).forEach(b => { bal[b.account] = b.balance; });
    queue.forEach(x => {
      if (x.kind === 'bal') { const a = x.body.account; if (x.body.clear) { delete bal[a]; delete gaps[a]; } else { if (a in bal && base.gaps) gaps[a] = { amt: (gaps[a] ? gaps[a].amt : 0) + x.body.amount - bal[a], at: today }; bal[a] = x.body.amount; } }
      if (x.kind === 'gap') delete gaps[x.body.account];
      if (x.kind === 'log') { const d = acctSums([x.body]); Object.keys(d).forEach(a => { if (x.body.gap && gaps[a]) gaps[a].amt -= d[a]; else if (a in bal) bal[a] += d[a]; }); }
    });
    const balances = Object.keys(bal).map(a => ({ account: a, balance: bal[a] }));
    const dueQ = queue.filter(x => x.kind === 'due').map(x => x.body), bills = base.bills && dueQ.length ? { ...base.bills, dueSoon: (base.bills.dueSoon || []).map(x => { const q = dueQ.filter(y => y.item === x.item).pop(); return q ? { ...x, amount: q.amount } : x; }) } : base.bills;
    const payables = base.payables ? applyPay(base.payables, queue.filter(x => x.kind === 'pay').map(x => x.body)) : null;
    const ppl = queue.filter(x => x.kind === 'person').map(x => x.body), fronted = base.fronted ? withPeople(base.fronted, ppl, pendingLogs) : base.fronted;
    queue.filter(x => x.kind === 'amount').forEach(x => { const b = x.body; (b.where === 'plan' ? (plan && plan.sections || []).reduce((l, s) => l.concat(s.items), []) : fronted && fronted.coming || []).forEach(i => { if (i.row === b.row && i.item === b.item) { i.amount = b.amount; delete i.shown; } }); });
    const refunds = applyRefunds(base.refunds || [], queue.filter(x => x.kind === 'refund').map(x => x.body));
    return { today, refunds, limit, limitOn: limitFn(budget, limit), budget, payables, todayRows: rows, days, quiet, totals, balances, month: { byCategory: byCat, family }, plan, fronted, bills,
             lists: addNames(base.lists && base.lists.categories && base.lists.categories.length ? withFamily(base.lists) : S.lists, ppl), partner: base.partner,
             updated: c && c.now, waiting: queue.length, gaps: base.gaps ? gaps : null, refused: LS.get('refused', []), ...mood(days, today, limitFn(budget, limit), quiet) };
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
  if (S.oweFrom === undefined) { S.oweFrom = tx.length ? Date.now() : 0; saveSettings(); } // phones already in use keep the debts they typed by hand; only new entries move them
  const limit = S.limit || 1000;
  const sums = acctSums(tx), bal = S.bal || {};
  const balances = Object.keys(bal).map(a => ({ account: a, balance: Math.round((bal[a] + (sums[a] || 0)) * 100) / 100 }));
  return { today, limit, limitOn: limitFn(S.budget, limit), budget: S.budget || null, payables: S.payables || [], totals: totalsOf(tx, today, rollBudget(S.budget, today)), balances, todayRows: tx.filter(r => r.date === today).sort((a, b) => a.made - b.made), days, quiet, month: { byCategory: byCat, family }, plan,
           fronted: { owesYou: localOwes(owed, tx, S.oweFrom), coming: [] }, bills: { dueSoon: bills }, lists: S.lists, partner: LS.get('partnerGlimpse', null), waiting: 0, local: true, refunds: S.refunds || [], saved: tx, gaps: S.gaps || {}, refused: [],
           ...mood(days, today, limitFn(S.budget, limit), quiet, S.started) };
}
function addNames(l, ppl) { const people = l.people.slice(); ppl.forEach(p => { if (p.name && people.indexOf(p.name) < 0) people.push(p.name); }); return { ...l, people }; }
function withPeople(f, ppl, logs) {
  const list = (f.owesYou || []).map(x => ({ ...x, items: x.items && x.items.slice() })), of = n => list.find(x => x.person === n);
  ppl.forEach(p => { if (p.action === 'set_opening') { const y = of(p.person); if (y) { const v = p.take ? Math.max(0, r2((y.opening || 0) - p.take)) : p.amount; y.owes = r2(y.owes + v - (y.opening || 0)); y.opening = v; } return; } const x = of(p.name); if (x) { x.owes = r2(x.owes + p.amount); x.opening = r2((x.opening || 0) + p.amount); } else list.push({ person: p.name, owes: p.amount, opening: p.amount, note: p.note, since: '', items: [] }); });
  logs.forEach(l => { const x = of(l.who), a = l.type === 'Fronted' ? l.out : l.type === 'Payback' ? -l.in : 0; if (!x || !a) return; x.owes = r2(x.owes + a); if (x.items) x.items.unshift({ date: l.date, what: l.what, note: l.note, amount: a, account: l.account, category: l.category, cid: l.cid, pending: true }); });
  return { ...f, owesYou: list };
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
let budSent = null; // the last budget sent, checked against what the sheet sends back
async function sync() {
  if (syncing || !navigator.onLine) return;
  syncing = true; let more = false;
  try {
    if (S.mode === 'sheet' && S.conn) {
      const held = {}; // changes the sheet's older script can't take yet stay on the phone and go later
      for (;;) {
        const item = LS.get('queue', []).find(x => !held[x.id]); if (!item) break;
        LS.set('queue', LS.get('queue', []).map(x => x.id === item.id ? { ...x, tried: 1 } : x)); // it may reach the sheet even if the answer never comes back
        if (item.body.take) { // taking off an older debt: read the sheet's own figure first, and keep the answer so a second try can't take it twice
          const s0 = await call(S.conn, { action: 'summary' }); if (!s0.ok) throw new Error(s0.error || 'no answer from your sheet');
          const y = (s0.fronted && s0.fronted.owesYou || []).find(x => x.person === item.body.person);
          if (!y || typeof y.opening !== 'number') { LS.set('queue', LS.get('queue', []).filter(x => x.id !== item.id)); continue; }
          item.body = { action: 'set_opening', person: y.person, amount: Math.max(0, r2(y.opening - item.body.take)) };
          LS.set('queue', LS.get('queue', []).map(x => x.id === item.id ? { ...x, body: item.body } : x));
        }
        let r; try { r = await call(S.conn, item.body); } catch (e) { if (item.kind === 'budget') toast('Budget not saved yet: ' + (e.message || 'no answer from your sheet')); throw e; }
        if (item.kind === 'budget') budSent = { body: item.body, r };
        if (!r.ok && /unknown action/.test(r.error || '')) { held[item.id] = 1; if (!sync.told) { sync.told = 1; toast('Saved on this phone. It reaches your sheet after its script update.'); } continue; }
        if (item.kind === 'delete' && !r.ok && /entry not found/.test(r.error || '')) r = { ok: true }; // already gone, which is what was asked
        if (!r.ok && !/row moved|no checkbox|bad row/.test(r.error || '')) { // never dropped: it waits on Home until it is sent again or let go
          LS.set('refused', LS.get('refused', []).concat({ id: item.id, kind: item.kind, body: item.body, error: r.error || 'no reason given', at: todayYmd() }));
          toast('Your sheet did not take something. It is kept on Home');
        }
        let q = LS.get('queue', []).filter(x => x.id !== item.id);
        if (r.ok && /log|edit|del/.test(item.kind)) LS.set('logAt', Date.now());
        if (item.kind === 'log' && r.ok) { const d = acctSums([item.body]); // a balance still waiting must count entries that went ahead of it
          q = q.map(x => held[x.id] && x.kind === 'bal' && !x.body.clear && d[x.body.account] ? { ...x, body: { ...x.body, amount: Math.round((x.body.amount + d[x.body.account]) * 100) / 100 } } : x); }
        LS.set('queue', q);
      }
      const s = await call(S.conn, { action: 'summary' });
      more = LS.get('queue', []).some(x => !held[x.id]); // changed while the sheet was answering: send it now, not next time
      if (s.ok) { LS.set('cache', s); if ('profile' in s) mergeProfile(s.profile); }
      if (budSent) { // say plainly whether the sheet kept the budget, trips included
        const want = (budSent.body.days || []).length, got = s.ok && s.budget ? (s.budget.days || []).length : -1;
        toast(!budSent.r.ok ? 'Not saved. Your sheet said: ' + (budSent.r.error || 'no reason') : got === want ? 'Saved to your sheet' + (want ? ', with ' + want + ' trip' + (want === 1 ? '' : 's') : '') : 'Not saved. Sent ' + want + ' trips, your sheet has ' + Math.max(0, got));
        budSent = null;
      }
    }
    if (S.partnerConn) {
      const m = await model();
      const r = await call(S.partnerConn, { action: 'glimpse_put', glimpse: myGlimpse(m) });
      if (r.ok) LS.set('partnerGlimpse', r.glimpse);
    }
  } catch (e) {
    if (e.auth) toast(e.message);
  } finally { syncing = false; }
  bgRender();
  if (more) return sync();
}
function enqueue(kind, body) { if (kind === 'log' || kind === 'edit' || kind === 'del') LS.set('logAt', Date.now()); const q = LS.get('queue', []); q.push({ id: uid(), kind, body }); LS.set('queue', q); sync(); }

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
function audioAs(type) { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch (e) {} } // iPhone: 'ambient' plays over your music and obeys the silent switch
function ding() { audioAs('ambient'); try { SFX.currentTime = 0; SFX.volume = 0.7; SFX.play().catch(() => {}); } catch (e) {} }
function xp() { return LS.get('xp', 0); }
function gainXp(n) { LS.set('xp', xp() + (n || 1)); pendingLevel = true; }
function levelUp(n) {
  const st = $('#stage'); if (!st) return;
  const fx = document.createElement('div'); fx.className = 'lvfx';
  let h = '<i class="ring"></i>';
  for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2 + Math.random() * .3, d = 90 + Math.random() * 70;
    h += `<b style="--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d * .8}px;--d:${(Math.random() * .15).toFixed(2)}s;--s:${(.6 + Math.random() * .7).toFixed(2)}"></b>`; }
  fx.innerHTML = h + `<span class="lvpill">Level ${n || xp()}!</span>`;
  st.appendChild(fx); st.classList.add('pop');
  const lv = $('.lv', st); if (lv) lv.textContent = 'Lv ' + (n || xp());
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
      if (from.tagName === 'VIDEO' || bufFrom !== from) { bctx.clearRect(0, 0, W, H); const q = Math.min(W, H); bctx.drawImage(from, (W - q) / 2, (H - q) / 2, q, q); bufFrom = from; }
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
let INFROM = 'today'; // where Back on Insights goes
let route = 'today', OPEN = {}; // which folded rows are open
// Colours mean one thing everywhere: green = money you have or paid, red = bills due, blue = everyday, purple = plans and gifts, amber = company money and dogs, pink = family.
const LOOK = { accts: ['green', ico('wallet')], spent: ['blue', ico('chart')], fam: ['pink', ico('home')], savings: ['green', ico('lock')], dates: ['blue', ico('calendar')], bal: ['green', ico('wallet')], profile: ['purple', ico('ipon')], sheet: ['green', ico('sheet')], remind: ['amber', ico('bell')], partner: ['pink', ico('hug')], lists: ['blue', ico('tag')], addplan: ['purple', ico('plus')], holds: ['purple', ico('calc')] };
const CATHUE = { 'Food & coffee': 'amber', 'Groceries & stores': 'green', 'Rides & delivery': 'blue', Shopping: 'pink', Dogs: 'amber', 'Home & repairs': 'green', 'Gifts & occasions': 'purple', 'Fun & travel': 'purple', Subscriptions: 'red', 'Phone & internet': 'red', 'Gym & fitness': 'blue', Health: 'pink', 'Government & tax': 'red', 'Bills & utilities': 'red' };
const secLook = n => /coming in/i.test(n) ? ['green', ico('income')] : /dog|pet/i.test(n) ? ['amber', ico('paw')] : /due|bill/i.test(n) ? ['red', ico('receipt')] : /everyday/i.test(n) ? ['blue', ico('food')] : ['purple', ico('gift')];
const icon = l => l ? `<i class="ic c-${l[0]}${l[2] ? ' face" data-face="' + esc(l[2]) : ''}" aria-hidden="true">${l[1]}</i>${l[2] ? `<i class="pen" aria-hidden="true">${ico('pen')}</i>` : ''}` : '';
// Avatars: a name -> picture number, kept on this phone only.
const FACES = Array.from({ length: 82 }, (_, i) => String(i + 1).padStart(2, '0'));
const faceImg = (n, name) => FACES.indexOf(n) >= 0 ? `<img src="faces/${n}.webp" alt="" loading="lazy">` : /^others?$/i.test(name || '') ? ico('people') : `<em>${esc((name || '?').trim().charAt(0).toUpperCase())}</em>`;
const faceOf = name => (S.avatars || {})[String(name).toLowerCase()] || '';
const faceIcon = name => icon(['green', faceImg(faceOf(name), name), name]);
const faceGrid = cur => FACES.map((n, i) => `<button type="button" class="facepick${n === cur ? ' on' : ''}" data-fp="${n}" aria-label="Avatar ${i + 1}" aria-pressed="${n === cur}">${faceImg(n)}</button>`).join('');
function setFace(name, n) { const a = { ...(S.avatars || {}) }, k = name.toLowerCase(); if (n) a[k] = n; else delete a[k]; S.avatars = a; saveSettings(); }
function askFace(name) {
  const old = document.getElementById('paySheet'); if (old) old.remove();
  const d = document.createElement('dialog'), cur = faceOf(name); d.id = 'paySheet'; d.setAttribute('aria-labelledby', 'psTitle');
  d.innerHTML = `<div class="row"><h2 id="psTitle" tabindex="-1">Avatar for ${esc(name)}</h2><button class="chip small" data-ps="x">Cancel</button></div>
    <div class="faces">${faceGrid(cur)}</div>${cur ? '<button class="btn ghost" data-ps="none">Remove avatar</button>' : ''}`;
  d.onclick = e => {
    const f = e.target.closest('[data-fp]'), b = e.target.closest('[data-ps]'); if (!f && !b && e.target !== d) return;
    d.close(); d.remove();
    if (f) setFace(name, f.dataset.fp); else if (b && b.dataset.ps === 'none') setFace(name, ''); else return;
    render(true);
  };
  document.body.appendChild(d); d.showModal(); $('#psTitle', d).focus();
}
const fold = (id, title, val, body, small, look) => `<details class="fold" id="${id}" data-d="${id}"><summary>${icon(look || LOOK[id])}<span class="grow">${title}${small ? `<small>${small}</small>` : ''}</span>${val ? `<b class="num">${val}</b>` : ''}</summary><div class="inner">${body}</div></details>`;
const line = (l, v, color, hue) => `<div class="mrow">${hue ? `<i class="key c-${hue}"></i>` : ''}<span>${l}</span><b class="num"${color ? ` style="color:var(--${color})"` : ''}>${v}</b></div>`;
// The number pad always ends above Save: on a phone where the page is a little too tall, the keys get shorter instead of hiding under it
function fitPad() {
  const pad = $('#screen .pad'), save = $('#screen .btn[data-act="save"]'); if (!pad || !save || getComputedStyle(save).position !== 'sticky') return;
  const keys = [...pad.children], h = keys[0].offsetHeight;
  const top = innerHeight - parseFloat(getComputedStyle(save).bottom) - save.offsetHeight, over = pad.getBoundingClientRect().bottom + scrollY + 6 - top; // where Save sits, and how far the keys run past it
  const fit = Math.floor(h - over / 4); if (over > 0 && fit >= 36) keys.forEach(k => k.style.setProperty('height', fit + 'px', 'important')); // too small to tap: leave them and let the page scroll
}
// A redraw nobody asked for (timer, coming back to the app) must not throw away a picture being picked or a receipt being typed
let PICK = null;
document.addEventListener('click', e => { if (e.target.matches && e.target.matches('input[type=file]')) PICK = e.target; }, true);
['change', 'cancel'].forEach(k => document.addEventListener(k, e => { if (e.target === PICK) PICK = null; }, true));
function bgRender() { if ((PICK && PICK.isConnected) || (route === 'scan' && SC.kind !== 'check')) return; return render(true); }
async function render(keepScroll) {
  if (!S.mode) return renderWelcome();
  document.body.classList.toggle('welcome', route === 'intake');
  const m = await model();
  const y = window.scrollY;
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.go === route));
  if (route === 'intake') document.body.classList.add('welcome');
  if (S.mode === 'local') LOCALSUMS = acctSums(await dbAll('tx'));
  const fn = { intake: viewIntake, history: viewHistory, insights: viewInsights, scan: viewScan, today: viewHome, log: viewLog, plan: viewPlan, owed: viewOwed, settings: viewSettings }[route] || viewHome;
  if (route === 'log' && keepScroll === true) return; // don't wipe a half-typed entry on background sync
  // keep what someone is typing on the setup screens when a sync redraws them
  const typed = {};
  if (keepScroll && (route === 'intake' || route === 'settings')) document.querySelectorAll('#screen input[id], #screen input[data-bal]').forEach(el => { if (el.type !== 'file' && el.value !== el.defaultValue) typed[el.id || 'b:' + el.dataset.bal] = el.value; }); // only what you typed
  ROWS = []; EA = [];
  $('#screen').innerHTML = fn(m);
  fitPad();
  Object.keys(typed).forEach(k => { const el = k.startsWith('b:') ? document.querySelector(`[data-bal="${CSS.escape(k.slice(2))}"]`) : document.getElementById(k); if (el) el.value = typed[k]; });
  if (GOTO) OPEN[GOTO] = 1;
  document.querySelectorAll('#screen details[data-d]').forEach(d => { d.open = !!OPEN[d.dataset.d]; d.ontoggle = () => { if (d.open) OPEN[d.dataset.d] = 1; else delete OPEN[d.dataset.d]; }; });
  bind(m);
  bindCar();
  startBreath();
  if (keepScroll) window.scrollTo(0, y);
  if (GOTO) { const el = document.getElementById(GOTO); GOTO = ''; if (el) el.scrollIntoView({ block: 'start' }); }
  if (route === 'today' && pendingClip && m.mood !== 'sad') { const c = pendingClip; pendingClip = null; setTimeout(() => playClip(c), 300); }
  if (route === 'today') { pendingLevel = false; const lv = progress(m).level, was = LS.get('lvShown', 0); if (lv !== was) { LS.set('lvShown', lv); if (was && lv > was) setTimeout(() => levelUp(lv), 250); } }
}

function moneyOf(m) { // what is in the accounts, and what is owed on cards
  const b = m.balances || [], own = b.filter(x => !isCredit(x.account)), cr = b.filter(x => isCredit(x.account));
  return { any: !!b.length, own: own.slice().sort((x, y) => y.balance - x.balance), cr, total: own.reduce((t, x) => t + x.balance, 0), owe: cr.reduce((t, x) => t + Math.max(0, -x.balance), 0) };
}
const shortDay = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-PH', { month: 'short', day: 'numeric', timeZone: 'UTC' });
function everydayCard(m) { // the top of Money when no savings are set yet
  const t = m.totals || {}; if (!t.budgetFrom) return '';
  const end = addDays(t.budgetFrom, t.budgetLen - 1); let budget = 0;
  for (let d = t.budgetFrom; d <= end; d = addDays(d, 1)) budget += m.limitOn(d);
  const left = budget - t.everyday;
  return `<div class="card hero"><div class="muted">${left < 0 ? 'Over your everyday budget by' : 'Everyday budget left'}</div>
    <div class="big num" style="color:var(--${left < 0 ? 'bad' : 'good'})">${peso0(Math.abs(left))}</div>
    <div class="bar"><i class="${left < 0 ? 'bad' : ''}" style="width:${budget > 0 ? Math.max(0, Math.min(100, t.everyday / budget * 100)) : 0}%"></i></div>
    <div class="muted">${peso0(t.everyday)} spent of ${peso0(budget)}, until ${esc(shortDay(end))}</div>
    ${m.budget && m.budget.to < m.today ? `<button class="chip small" data-go-in="settings" data-to="dates" style="margin-top:10px">Your last budget ended. Set new dates</button>` : ''}</div>`;
}
function spentPie(cats, t) { // the month by category, each with its share, then the pie
  const top = cats.slice(0, 7), rest = cats.slice(7), slots = catSlots(top), tot = cats.reduce((s, c) => s + t.byCat[c], 0);
  const parts = top.map(c => ({ c, v: t.byCat[c], s: slots[c] })).concat(rest.length ? [{ c: 'Everything else', v: rest.reduce((s, c) => s + t.byCat[c], 0), s: 0 }] : []);
  return parts.map(p => `<div class="mrow"><i class="dot" style="background:${sv(p.s)}"></i><span class="grow">${esc(p.c)}</span><span class="muted num pc">${Math.round(p.v / tot * 100)}%</span><b class="num">${peso(p.v)}</b></div>`).join('')
    + `<div class="spie">${donut(parts, tot, 170)}<div class="muted vtip" aria-live="polite">Tap a slice</div></div>`;
}
function spentFold(m) {
  const t = m.totals || {}; if (!t.budgetFrom) return '';
  const cats = Object.keys(t.byCat).filter(c => t.byCat[c] > 0.004).sort((a, b) => t.byCat[b] - t.byCat[a]);
  const word = new Date(m.today + 'T12:00:00Z').toLocaleDateString('en-PH', { month: 'long', timeZone: 'UTC' });
  return fold('spent', 'Spent in ' + esc(word), peso0(t.own), (cats.length ? spentPie(cats, t) : '<div class="muted">Nothing yet.</div>')
    + (t.fronted > 0 ? line('Paid for others, not in the total', peso(t.fronted)) : '') + (t.job > 0 ? line('AI job costs, not in the total', peso(t.job)) : '')
    + `<button class="chip small" data-go-in="insights">See insights</button> <button class="chip small" data-go-in="history">See every entry</button>`, 'Everything, with bills and gifts');
}
// ---------------- New look: Home, levels, streaks and badges (Me > Look). The classic Today stays as it was ----------------
function progress(m) { // XP, level and streaks worked out from the entries themselves, so they never drift
  const lim = m.limitOn, q = {}; (m.quiet || []).forEach(d => { q[d] = 1; });
  const good = d => (m.days[d] && (m.days[d].n > 0 || q[d]) && m.days[d].mine <= lim(d));
  const keys = Object.keys(m.days).sort().filter(d => d < m.today || good(d));
  let best = 0, run = 0, prev = '', goodN = 0;
  keys.forEach(d => { if (good(d)) { goodN++; run = prev && addDays(prev, 1) === d ? run + 1 : 1; best = Math.max(best, run); prev = d; } else { run = 0; prev = ''; } });
  const bills = (m.payables || []).reduce((t, p) => t + (p.paid || []).length, 0);
  const bonus = [[3, 10], [7, 25], [14, 50], [30, 100]].reduce((t, x) => t + (best >= x[0] ? x[1] : 0), 0);
  const total = xp() + goodN * 5 + bills * 3 + bonus;
  let level = 1, need = 50, left = total; while (left >= need) { left -= need; level++; need = 50 * level; }
  return { total, level, into: left, need, streak: m.streak || 0, best, bills, logs: xp() };
}
const BADGES = [
  { id: 's3', l: '3 days', c: ['#ffb36b', '#e8721c', '#a8480a'], m: 'bronze', ic: 'flame', n: '3', ok: p => p.best >= 3, to: p => (3 - p.best) + ' to go' },
  { id: 's7', l: '7 days', c: ['#ff8a7a', '#e5483a', '#9e2219'], m: 'silver', ic: 'flame', n: '7', ok: p => p.best >= 7, to: p => (7 - p.best) + ' to go' },
  { id: 'bills', l: 'Bills paid', c: ['#5fd796', '#14a358', '#0a6a37'], m: 'gold', ic: 'receipt', ok: p => p.bills >= 5, to: p => (5 - p.bills) + ' to go' },
  { id: 'logs', l: '100 logs', c: ['#8cc2ff', '#3f8ee0', '#1d5aa3'], m: 'gold', ic: 'pencil', ok: p => p.logs >= 100, to: p => (100 - p.logs) + ' to go' },
  { id: 's14', l: '14 days', c: ['#ffd36b', '#f2a600', '#a86f00'], m: 'gold', ic: 'flame', n: '14', ok: p => p.best >= 14, to: p => (14 - p.best) + ' to go' },
  { id: 's30', l: '30 days', c: ['#c9a7ff', '#8a5cf0', '#5130a8'], m: 'gold', ic: 'crown', ok: p => p.best >= 30, to: p => (30 - p.best) + ' to go' },
  { id: 'saver', l: 'Saver', c: ['#ffb3cf', '#e0679b', '#a8366a'], m: 'silver', ic: 'pig', ok: p => p.saved >= 10000, to: p => 'Add ' + peso0(10000 - p.saved) },
  { id: 'settled', l: 'All settled', c: ['#7fe0d0', '#18a89a', '#0b6b62'], m: 'silver', ic: 'heart', ok: p => p.owed <= 0.5, to: p => peso0(p.owed) + ' left' }];
const METAL = { bronze: ['#f7d2a8', '#c98547', '#fbe3c6', '#8f5426'], silver: ['#ffffff', '#b9bec7', '#f4f6f9', '#7d838d'], gold: ['#fff1b8', '#e0a823', '#fff6d6', '#a86f0c'] };
const MICON = {
  flame: '<path d="M0,-21 C9,-11 15,-4 15,5 C15,14 8,20 0,20 C-8,20 -15,14 -15,5 C-15,-3 -10,-8 -6,-14 C-5,-8 -2,-5 1,-4 C2,-11 1,-16 0,-21 Z"/>',
  receipt: '<path d="M-12,-18 H12 V16 L8,13 L4,16 L0,13 L-4,16 L-8,13 L-12,16 Z"/><path d="M-6,0 L-1,5 L7,-5" fill="none" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" class="cut"/>',
  pencil: '<g transform="rotate(45)"><rect x="-5.5" y="-20" width="11" height="28" rx="2"/><path d="M-5.5,8 L5.5,8 L0,19 Z"/><rect x="-5.5" y="-24" width="11" height="5" rx="2" class="cut2"/></g>',
  crown: '<path d="M-17,10 L-19,-10 L-9,-2 L0,-17 L9,-2 L19,-10 L17,10 Z"/><rect x="-17" y="12" width="34" height="6" rx="2"/><circle cx="0" cy="-19" r="3"/><circle cx="-19" cy="-12" r="2.5"/><circle cx="19" cy="-12" r="2.5"/>',
  pig: '<ellipse cx="0" cy="3" rx="17" ry="13"/><path d="M-9,-8 L-13,-17 L-3,-11 Z"/><rect x="-11" y="12" width="5" height="7" rx="2"/><rect x="5" y="12" width="5" height="7" rx="2"/><ellipse cx="17" cy="3" rx="4.5" ry="5"/><rect x="-5" y="-9" width="10" height="2.6" rx="1.3" class="cut2"/><circle cx="7" cy="-2" r="1.8" class="cut2"/>',
  heart: '<path d="M0,17 C-14,7 -19,-1 -19,-8 C-19,-15 -13,-19 -8,-19 C-4,-19 -1,-16 0,-13 C1,-16 4,-19 8,-19 C13,-19 19,-15 19,-8 C19,-1 14,7 0,17 Z"/>' };
function medal(b, k, lockP) {
  const M = METAL[b.m], lock = lockP != null; let rim = '';
  for (let i = 0; i < 32; i++) { const a = i / 32 * Math.PI * 2, r = i % 2 ? 44.5 : 47.5; rim += (i ? 'L' : 'M') + (Math.cos(a) * r).toFixed(2) + ',' + (Math.sin(a) * r).toFixed(2); }
  const p = Math.max(0.02, Math.min(0.98, lockP || 0)), a = p * Math.PI * 2 - Math.PI / 2;
  const arc = lock ? `<circle r="50" fill="none" stroke="var(--line)" stroke-width="4"/><path d="M0,-50 A50,50 0 ${p > .5 ? 1 : 0} 1 ${(Math.cos(a) * 50).toFixed(2)},${(Math.sin(a) * 50).toFixed(2)}" fill="none" stroke="${b.c[1]}" stroke-width="4" stroke-linecap="round"/>` : '';
  return `<svg viewBox="-58 -58 116 134" role="img" aria-label="${b.l}${lock ? ', not earned yet' : ''}"><defs>
  <linearGradient id="mt${k}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${M[0]}"/><stop offset=".38" stop-color="${M[1]}"/><stop offset=".62" stop-color="${M[2]}"/><stop offset="1" stop-color="${M[3]}"/></linearGradient>
  <radialGradient id="cn${k}" cx=".35" cy=".3" r=".85"><stop offset="0" stop-color="${b.c[0]}"/><stop offset=".55" stop-color="${b.c[1]}"/><stop offset="1" stop-color="${b.c[2]}"/></radialGradient>
  <linearGradient id="rb${k}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${b.c[1]}"/><stop offset="1" stop-color="${b.c[2]}"/></linearGradient>
  <filter id="em${k}" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="1.6" stdDeviation=".6" flood-color="${b.c[2]}" flood-opacity=".9"/></filter>
  <filter id="gs${k}"><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncR type="linear" slope=".55" intercept=".42"/><feFuncG type="linear" slope=".55" intercept=".4"/><feFuncB type="linear" slope=".55" intercept=".37"/></feComponentTransfer></filter>
  <filter id="sh${k}" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="3" stdDeviation="2.5" flood-color="#503214" flood-opacity=".22"/></filter></defs>
  ${arc}<g ${lock ? `filter="url(#gs${k})"` : ''}><g filter="url(#sh${k})">
  <path d="M-22,22 L-34,70 L-24,62 L-16,72 L-6,30 Z" fill="url(#rb${k})"/><path d="M22,22 L34,70 L24,62 L16,72 L6,30 Z" fill="url(#rb${k})"/>
  <path d="M-22,22 L-26,38 L-10,32 Z M22,22 L26,38 L10,32 Z" fill="#000" opacity=".15"/><path d="${rim}Z" fill="url(#mt${k})"/></g>
  <circle r="40" fill="none" stroke="${M[3]}" stroke-width="1" opacity=".6"/><circle r="37" fill="url(#cn${k})"/>
  <circle r="37" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="1.4"/><circle r="31" fill="none" stroke="${b.c[2]}" stroke-opacity=".35" stroke-width="1" stroke-dasharray="1.5 2.5"/>
  <g fill="#fff" stroke="${b.c[2]}" filter="url(#em${k})" transform="scale(1.05)">${MICON[b.ic].replace(/class="cut"/g, `stroke="${b.c[1]}"`).replace(/class="cut2"/g, `fill="${b.c[1]}"`)}</g>
  ${b.n ? `<text y="12" text-anchor="middle" font-size="${b.n.length > 1 ? 13 : 15}" font-weight="800" fill="${b.c[2]}">${b.n}</text>` : ''}
  <path d="M-27,-18 A33,33 0 0 1 14,-31 A40,40 0 0 0 -27,-18 Z" fill="#fff" opacity=".35"/></g>
  ${lock ? `<g transform="translate(26,26)"><circle r="11" fill="#fff"/><circle r="9" fill="#2a241d"/><rect x="-4.5" y="-1.5" width="9" height="7" rx="1.5" fill="#fff"/><path d="M-2.8,-1.5 V-4 A2.8,2.8 0 0 1 2.8,-4 V-1.5" fill="none" stroke="#fff" stroke-width="1.6"/></g>` : ''}</svg>`;
}
function badgesCard(m, p) {
  const keep = (m.budget && m.budget.keep) || 0, k0 = LS.get('keep0', null); if (k0 === null && keep) LS.set('keep0', keep);
  p = { ...p, saved: Math.max(0, keep - (k0 === null ? keep : k0)), owed: (m.fronted && m.fronted.owesYou || []).reduce((t, x) => t + Math.max(0, x.owes || 0), 0) };
  const got = LS.get('badges', {}); let fresh = false;
  BADGES.forEach(b => { if (b.ok(p) && !got[b.id]) { got[b.id] = m.today; fresh = true; } }); if (fresh) LS.set('badges', got);
  const prog = { s3: p.best / 3, s7: p.best / 7, s14: p.best / 14, s30: p.best / 30, bills: p.bills / 5, logs: p.logs / 100, saver: p.saved / 10000, settled: 0.5 };
  const list = BADGES.slice().sort((a, b) => !got[a.id] - !got[b.id]);
  return `<div class="card"><div class="row" style="margin-bottom:12px"><b style="font-size:17px">Badges</b><span class="muted" style="font-size:13px">${Object.keys(got).length} of ${BADGES.length}</span></div>
    <div class="badges">${list.map((b, i) => `<div class="bdg ${got[b.id] ? '' : 'lk'}">${medal(b, 'b' + i, got[b.id] ? null : prog[b.id])}<div class="bl">${b.l}</div><div class="bs">${got[b.id] ? esc(shortDay(got[b.id])) : esc(b.to(p))}</div></div>`).join('')}</div></div>`;
}
function ringsRow(m) {
  const t = m.totals || {}, by = t.byCat || {}, cats = Object.keys(by).filter(c => by[c] > 0.004).sort((a, b) => by[b] - by[a]);
  if (!cats.length) return '';
  const tot = cats.reduce((s, c) => s + by[c], 0), slots = catSlots(cats.slice(0, 7)), C = 2 * Math.PI * 24;
  return `<div class="rings" data-go-in="insights">${cats.map(c => { const f = Math.max(0.04, by[c] / tot) * C;
    return `<button class="ring" data-go-in="insights"><svg viewBox="0 0 56 56" aria-hidden="true"><circle cx="28" cy="28" r="24" fill="var(--card)" stroke="var(--line)" stroke-width="4"/><circle cx="28" cy="28" r="24" fill="none" stroke="${sv(slots[c] || 0)}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${f.toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 28 28)"/></svg>
      <span class="re">${ICON[c] || (c === 'Family' ? ico('home') : ico('dots'))}</span><span class="rl">${esc(shortCat(c))}</span><span class="rv">${kfmt(by[c])}</span></button>`; }).join('')}</div>`;
}
const leftLabel = o => o.left >= 0 ? 'Left to spend until ' + esc(shortDay(o.end)) : o.allowed < 0 ? 'Your savings are more than what you have by' : 'Bills are more than you have by';
// Anyone can put a wrong number right from here, without asking for help.
const fixRow = () => `<div class="fixes"><button class="chip small" data-go-in="settings" data-to="bal">Fix a balance</button><button class="chip small" data-go-in="settings" data-to="savings">Some of it isn't mine</button><button class="chip small" data-go-in="settings" data-to="savings">Change savings</button><button class="chip small" data-go-in="owed">Fix a bill</button></div>`;
function workedOut(m, o) { // the sum behind the big number, line by line
  const co = m.budget.co || [], own = m.balances.filter(x => !isCredit(x.account) && co.indexOf(x.account) < 0 && Math.abs(x.balance) > 0.004).map(x => x.account);
  const row = (l, v, c) => `<div class="wrow ${c || ''}"><span>${l}</span><b class="num">${v}</b></div>`, names = o.plans.map(p => esc(p[0]) + ' ' + peso0(p[1])).join(' and ');
  return `${o.plans.length ? `<p class="plansay">${o.tight ? `This also has to cover your plans (${names}), so Ipon trimmed everything by the same share to make it fit.` : `${names} already set aside from the daily amount.`}</p>` : ''}
  ${o.left < 0 ? `<p class="plansay">This compares what's in your accounts with your savings and bills. It doesn't mean you overspent. If something looks wrong, fix it here:</p>${fixRow()}` : ''}
  <details class="worked" data-d="worked"><summary>How I got this</summary>
    ${row(esc(own.join(', ') || 'Your accounts'), peso(o.have))}${o.plus ? row('Money coming in', '+' + peso(o.plus)) : ''}${row('Savings, locked', '−' + peso(o.keep))}${o.hold - o.coBal > 0.004 ? row('Money in there that isn\'t yours', '−' + peso(o.hold - o.coBal)) : ''}
    ${o.bills.length ? row('Bills until ' + esc(shortDay(o.end)), '−' + peso(o.billT)) + o.bills.map(l => row(esc(l[0]), peso(l[1]), 'sub')).join('') : ''}${row(o.left < 0 ? 'Not covered yet' : 'Left to spend', peso(Math.abs(o.left)), 'tot')}
    ${o.left > 0 && o.normal && o.plans.length ? row('How it splits', '') + (o.free - o.left > 0.004 ? row('Already spent today', '−' + peso0(o.free - o.left), 'sub') : '') + row(`${o.normal} normal day${o.normal > 1 ? 's' : ''}, ${peso0(o.perDay)} each`, peso0(o.perDay * o.normal), 'sub') + o.plans.map(p => row(esc(p[0]), peso0(p[1] * o.share), 'sub')).join('') : ''}
    ${o.ask.length ? `<p class="note" style="margin:8px 0 0">Not taken off yet, because Ipon doesn't know the day: ${esc(o.ask.map(x => x.item).join(', '))}.</p>` : ''}
    <p class="note" style="margin:8px 0 0">Bills due on ${esc(shortDay(o.end))} or later aren't taken off here.</p>${o.coBal > 0 ? `<p class="note" style="margin:8px 0 0">${esc(co.join(', '))} isn't in here, and neither are bills paid from it, because you marked it as money that isn't yours to spend.</p>` : ''}${o.left < 0 ? '' : `<p class="note" style="margin:12px 0 6px">Something looks wrong?</p>${fixRow()}`}</details>`;
}
function viewHome(m) {
  const lim = m.limitOn(m.today), spent = (m.days[m.today] || {}).mine || 0, pct = lim > 0 ? Math.min(100, spent / lim * 100) : spent > 0 ? 100 : 0, over = spent > lim;
  const outside = m.todayRows.filter(r => !everyday(r) && (r.type === 'Mine' || r.type === 'Family' || r.type === 'One-off' || r.type === 'Fronted')).reduce((t, r) => t + (+r.out || 0), 0);
  const P = progress(m), o = m.outlook, power = o ? o.left : null;
  const dues = (!m.local && m.bills && m.bills.dueSoon || []).filter(x => !dueDone(m, x)), dueT = dues.reduce((t, x) => t + (+x.amount || 0), 0);
  const todayT = m.todayRows.reduce((t, r) => t + (+r.out || 0) * (r.type === 'Transfer' || r.type === 'Payback' || r.type === 'Income' ? 0 : 1), 0);
  return `<div class="row" style="margin:4px 0 10px"><span class="pill fire">${ico('flame')} ${P.streak} day${P.streak === 1 ? '' : 's'} on track</span><span class="pill lvl">${ico('star')} Level ${P.level}</span></div>
  ${stageHtml(m)}
  <div class="row xpt"><span>Level ${P.level}</span><span>${P.into} of ${P.need} XP to level ${P.level + 1}</span></div>
  <div class="bar xp"><i style="width:${Math.min(100, P.into / P.need * 100)}%"></i></div>
  ${foundCard()}${bwCard()}${refusedCard(m)}${refundCard(m, true)}${askDueCard(m)}${gapsCard(m)}${checksCard(m)}
  <div class="card hero" style="margin-top:12px">
    ${power !== null ? `<div class="muted">${leftLabel(o)}</div>
    <div class="big num" style="color:var(--${power < 0 ? 'bad' : 'good'})">${peso0(Math.abs(power))}</div>
    <div class="muted">${peso(lim)} a day · ${over ? peso(spent - lim) + ' over today' : peso(lim - spent) + ' left today'}</div>`
    : `<div class="muted">${over ? 'Over today by' : 'You can still spend today'}</div><div class="big num" style="${over ? 'color:var(--bad)' : ''}">${peso(Math.abs(lim - spent))}</div><div class="muted">${peso(spent)} spent of ${peso(lim)}</div>`}
    <div class="bar"><i class="${over ? 'bad' : pct >= 80 ? 'warn' : ''}" style="width:${pct}%"></i></div>${o ? workedOut(m, o) : ''}</div>
  ${m.local && m.saved.length >= 5 && (backupDays() < 0 || backupDays() >= 7) ? `<button class="card linkrow" data-go-in="settings" data-to="sheet">${icon(['amber', ico('shield')])}<span class="grow">Back up your records<small>${backupDays() < 0 ? 'No backup yet. Takes 10 seconds' : 'Last one was ' + backupDays() + ' days ago'}</small></span></button>` : ''}
  ${ringsRow(m)}
  ${dues.length ? `<button class="card coming" data-go-in="owed"><i class="ic c-red" aria-hidden="true">${ico('receipt')}</i><span class="grow"><b>Coming up</b><small>${dues.length} bill${dues.length > 1 ? 's' : ''}: ${esc(dues.slice(0, 3).map(x => x.item).join(', '))}</small></span><b class="num">${peso0(dueT)}</b></button>` : ''}
  ${!m.todayRows.length && m.quiet.indexOf(m.today) < 0 ? `<button class="btn ghost" data-act="quiet" style="margin-bottom:12px">I spent nothing today</button>` : ''}
  <div class="card list"><div class="row tdh"><span>Today</span><span class="num">${todayT ? peso(todayT) + ' out' : ''}</span></div>
    ${m.todayRows.length ? m.todayRows.slice().reverse().map(rowHtml).join('') : `<div class="item muted">Nothing yet. Tap + to log.</div>`}
    <button class="linkrow" data-go-in="history"><span class="grow">All past entries</span></button></div>
  ${outside ? `<p class="note">${peso(outside)} of this is family, bills, gifts and the like, so it isn't taken from your daily amount.</p>` : ''}
  ${badgesCard(m, P)}
  ${m.partner ? `<div class="card row"><img src="${art(m.partner.mood || 'happy').img}" alt="" style="width:44px;height:44px;border-radius:14px;background:var(--stage)">
    <div style="flex:1"><b>${esc(m.partner.name)}</b> <span class="muted">today</span></div><div class="num">${peso(m.partner.spent)} <span class="muted">of ${peso(m.partner.limit)}</span></div></div>` : ''}
  ${syncLine(m)}`;
}
// ---- New look for Money, Log, Insights and Me ----
function moneyHeroNL(m) { // spending power on top, then where the rest of the money sits, as tiles
  const o = m.outlook; if (!o) return everydayCard(m);
  const set = o.billT, left = o.left;
  const parts = [[Math.max(0, left), 'var(--s1)'], [o.keep, 'var(--good)'], [o.hold, 'var(--warn)'], [set, 'var(--bad)']].filter(p => p[0] > 0);
  const tot = Math.max(1, parts.reduce((t, p) => t + p[0], 0)), R = 34, C = 2 * Math.PI * R; let at = 0;
  const ring = parts.map(p => { const len = p[0] / tot * C, d = Math.max(0.01, len - (parts.length > 1 ? 2 : 0)), s = `<circle cx="45" cy="45" r="${R}" fill="none" stroke="${p[1]}" stroke-width="12" stroke-dasharray="${d} ${C - d}" stroke-dashoffset="${-at}"/>`; at += len; return s; }).join('');
  const tile = (ic, hue, label, v, sub, act) => `<${act ? `button ${act}` : 'div'} class="mtile"><i class="ic c-${hue}" aria-hidden="true">${ic}</i><span class="ml">${label}</span><b class="num">${v}</b>${sub ? `<small>${sub}</small>` : ''}</${act ? 'button' : 'div'}>`;
  return `<div class="card hero mhero"><div class="row" style="align-items:center">
      <div><div class="muted">${leftLabel(o)}</div>
      <div class="big num" style="color:var(--${left < 0 ? 'bad' : 'good'})">${peso0(Math.abs(left))}</div>
      <div class="muted">${o.perDay > 0 ? peso(o.perDay) + ' a day' : 'Nothing left to spend a day'}</div></div>
      <svg viewBox="0 0 90 90" class="mring" aria-hidden="true"><g transform="rotate(-90 45 45)">${ring}</g></svg></div></div>
    <div class="mtiles">${tile(ico('lock'), 'green', 'Savings', peso0(o.keep), 'Locked')}${o.hold ? tile(ico('company'), 'amber', 'Company money', peso0(o.hold), 'Never counted', 'data-go-in="settings" data-to="savings"') : ''}
      ${tile(ico('receipt'), 'red', 'Bills', peso0(set), o.bills.length + ' until ' + shortDay(o.end), 'data-go-in="owed"')}${tile(ico('wallet'), 'blue', 'Money I have', peso0(o.have), o.plus ? '+' + peso0(o.plus) + ' coming in' : o.coBal ? 'Without money that isn\'t yours' : 'All accounts')}</div>`;
}
const BANK = [ // brand colours and wordmarks, drawn here (not the banks' own logo files)
  [/rcbc/i, '#0b3a8f', '#fff', 'RCBC', 11], [/maya/i, '#0d0d0d', '#2be37a', 'maya', 12], [/mari/i, '#ff6a13', '#fff', 'Mari', 11.5],
  [/atome/i, '#efff4a', '#111', 'atome', 10.5], [/gotyme/i, '#00b3c6', '#fff', 'GoTyme', 9], [/gcash/i, '#0a6cff', '#fff', 'GCash', 9.5],
  [/bpi/i, '#b3171f', '#fff', 'BPI', 13], [/bdo/i, '#0a2f8f', '#ffd400', 'BDO', 13], [/union/i, '#f47a20', '#fff', 'UB', 13],
  [/seabank/i, '#ff5a1f', '#fff', 'Sea', 12], [/cimb/i, '#7a0019', '#fff', 'CIMB', 10.5], [/tonik/i, '#6b2bd9', '#fff', 'tonik', 10.5]];
function bankMark(name) {
  const logo = [[/rcbc/i, 'rcbc'], [/atome/i, 'atome'], [/maya/i, 'maya'], [/gotyme/i, 'gotyme'], [/mari/i, 'mari'], [/gcash/i, 'gcash']].find(l => l[0].test(name));
  if (logo) return `<img class="bank" src="banks/${logo[1]}.png" alt="">`;
  if (/cash|wallet/i.test(name)) return `<i class="bank" style="background:#1f8f4e;color:#fff;--gik:#1f8f4e;--gia:#ffd98f;font-size:20px">${ico('cash')}</i>`;
  const b = BANK.find(x => x[0].test(name)) || (() => { const h = [...name].reduce((t, c) => t + c.charCodeAt(0), 0) % 6, C = ['#3f6fd8', '#d8573f', '#2f9e6a', '#9a5bd8', '#d89a2f', '#2f8fa8'][h]; return [0, C, '#fff', name.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase(), 13]; })();
  return `<i class="bank" style="background:${b[1]};color:${b[2]};font-size:${b[4]}px">${esc(b[3])}</i>`;
}
function accountsNL(m) {
  const b = moneyOf(m);
  if (!b.any) return `<button class="card linkrow" data-go-in="settings" data-to="bal">${icon(LOOK.bal)}<span class="grow">Add your balances<small>Type what's in each account once</small></span></button>`;
  const co = m.budget && m.budget.co || [], isCo = x => co.indexOf(x.account) >= 0, mine = b.own.filter(x => !isCo(x)).reduce((t, x) => t + x.balance, 0);
  const one = (x, cr) => `<div class="acct ${cr ? 'cr' : ''}">${bankMark(x.account)}<span>${esc(x.account)}</span><b class="num" style="${x.balance < 0 && !cr ? 'color:var(--bad)' : ''}">${peso0(cr ? Math.max(0, -x.balance) : x.balance)}</b><small>${cr ? 'You owe' : isCo(x) ? 'Company' : 'Balance'}</small></div>`;
  return `<div class="row" style="margin:18px 4px 8px"><h2 style="margin:0">My accounts</h2><b class="num">${peso0(mine)}</b></div>
    <div class="accts">${b.own.map(x => one(x)).join('')}${b.cr.map(x => one(x, true)).join('')}</div>
    <div class="row" style="justify-content:flex-start;gap:8px;margin:4px 0 6px"><button class="chip small" data-act="moveMoney">${ico('swap')} Move money</button><button class="chip small" data-go-in="settings" data-to="bal">Fix a balance</button></div>`;
}
function catGridNL(m, cats, cur) { // tap a category instead of picking from a list
  const slots = catSlots(cats.slice(0, 7));
  return `<div class="catgrid">${cats.map(c => `<button class="cat ${c === cur ? 'on' : ''}" data-setcat="${esc(c)}"><i style="${c === cur ? `background:${sv(slots[c] || SLOT[c] || 0)};color:#fff` : ''}">${catIcon(c, ico('dots'))}</i><span>${esc(shortCat(c))}</span></button>`).join('')}</div>`;
}
function insightsTopNL(days, past, total, lim) {
  const ev = past.reduce((t, x) => t + x.v, 0), avg = ev / Math.max(1, past.length), over = past.filter(x => x.v > lim(x.d)).length;
  const t = (l, v, c) => `<div class="itile"><small>${l}</small><b class="num" style="${c ? `color:var(--${c})` : ''}">${v}</b></div>`;
  return `<div class="itiles">${t('Spent', peso0(total))}${t('Everyday a day', peso0(avg), avg > lim(days[days.length - 1].d) ? 'bad' : 'good')}${t('Days over', over + ' of ' + past.length, over ? 'bad' : 'good')}</div>`;
}
function meTopNL(m) {
  const P = progress(m);
  return `<div class="card mecard"><img src="${art(m.mood).img}" alt=""><div class="grow"><b>${esc(S.name || 'You')}</b><div class="row" style="justify-content:flex-start;gap:6px;margin-top:6px"><span class="pill fire">${ico('flame')} ${P.streak}</span><span class="pill lvl">${ico('star')} Level ${P.level}</span></div>
    <div class="bar xp" style="margin-top:8px"><i style="width:${Math.min(100, P.into / P.need * 100)}%"></i></div><small class="muted">${P.into} of ${P.need} XP to level ${P.level + 1}</small></div></div>`;
}
const CATIMG = [[/ai job/i, 'ai-job-income'], [/vex pay/i, 'vex-pay']]; // brand marks stay as pictures
const INICO = [[/commission/i, 'commission'], [/goodwill|gift/i, 'gift'], [/other income/i, 'wallet'], [/salary/i, 'salary']];
const catImg = c => { const x = c && CATIMG.find(k => k[0].test(c)); return x ? `<img class="cimg" src="cats/${x[1]}.png" alt="">` : ''; };
const catIcon = (c, fb) => { const x = c && !ICON[c] && INICO.find(k => k[0].test(c)); return catImg(c) || ICON[c] || (x ? ico(x[1]) : fb); };
const remark = r => String(r.note || '').replace(/^Bill: .+?(?: · |$)/, ''); // the app's own label on a logged bill
let ROWS = [];
function rowHtml(r) {
  const inA = +r.in || 0, out = +r.out || 0, i = ROWS.push(r) - 1, debt = (r.type === 'Fronted' || r.type === 'Payback') && r.who;
  return `<div class="item tap" data-act="edit" data-i="${i}"><div class="dot ${debt ? 'face ' : ''}c-${inA ? 'green' : r.type === 'Family' ? 'pink' : CATHUE[r.category] || 'grey'}">${debt ? faceImg(faceOf(r.who), r.who) : isLoan(r) ? ico('loan') : r.type === 'Transfer' ? ico('swap') : r.type === 'Fronted' ? ico('hand') : catIcon(r.category, inA ? ico('income') : ico('dots'))}</div>
    <div class="grow"><div class="t">${esc(r.what || r.description || r.category || r.type)}</div>
    <div class="s">${esc((isLoan(r) ? [r.account, inA ? 'To pay back, not income' : 'Not spending'] : debt ? [r.account, inA ? 'Paid you back' : 'Owes you this'] : [r.account, r.category !== (r.what || r.description) ? r.category : '', r.type !== 'Mine' ? r.type : '', r.who]).filter(Boolean).join(' · '))}</div>
    ${remark(r) && remark(r) !== (r.what || r.description) ? `<div class="s note">${esc(remark(r))}</div>` : ''}</div>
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
// Before the first spend, start on an account that has a balance: a spend from one without it would not lower what is left.
function startAcct(m, list) { const own = (m.balances || []).filter(x => !isCredit(x.account)).map(x => x.account), l = list || m.lists.accounts; return l.indexOf(S.lastAccount) >= 0 ? S.lastAccount : l.find(a => own.indexOf(a) >= 0) || l[0] || 'Cash'; }
function noBal(m, a) { const b = m.balances || []; return b.length > 0 && !b.some(x => x.account === a); }
function newForm(m) { return { amt: '', type: 'Mine', cat: '', acct: startAcct(m), who: '', what: '', date: m.today }; }
function usageSort(list, key) { const u = LS.get('usage', {})[key] || {}; return list.slice().sort((a, b) => (u[b] || 0) - (u[a] || 0)); }
const NOT_SPEND = /income|payback|vex pay|loan or fronted|salary|commission|goodwill|gift \/ /i;
const IN_DEFAULTS = ['Salary', 'Commission', 'Gift / goodwill', 'Other income'];
function inCats(m) {
  const l = m.lists.categories.filter(c => /income|vex pay|salary|commission|goodwill/i.test(c));
  IN_DEFAULTS.forEach(c => { if (!l.some(x => x.toLowerCase() === c.toLowerCase())) l.push(c); });
  return usageSort(l, 'cat');
}
const TYPE_LABEL = { Mine: 'Mine', Family: 'Family', Fronted: 'I paid for someone', 'One-off': 'One-off (big, rare)', Transfer: 'Moved between my accounts', Income: 'I earned it', Payback: 'Someone paid me back' };
// Categories: one swipeable row, five whole ones at a time, so nothing is ever cut off. Swiping only looks, tapping picks.
const SHORT = [[/^gov/i, "Gov't"], [/^subscr/i, 'Subs'], [/^loan or/i, 'Loan'], [/^big one/i, 'Big buy'], [/^ai job/i, 'AI job'], [/^other inc/i, 'Other'], [/^groc/i, 'Grocery']], shortCat = c => (SHORT.find(x => x[0].test(c)) || [0, c.split(/ & | and | ?\/ ?/)[0]])[1];
function catWheel(cats, cur, title) {
  return `<div class="carhd"><b id="carName" class="${cur ? '' : 'muted'}" data-none="${title}">${esc(cur || title)}</b><button class="chip small" data-act="allCats">See all</button></div>
  <div class="carwrap"><div class="car" id="car">${cats.map(c => `<button class="cat c3 ${c === cur ? 'on' : ''}" data-setcat="${esc(c)}" aria-label="${esc(c)}" aria-pressed="${c === cur}"><i>${catIcon(c, ico('dots'))}</i><span>${esc(shortCat(c))}</span></button>`).join('')}</div></div>`;
}
let CAR = null, CARX = 0;
function bindCar() {
  const wh = $('#whos'); if (wh) { wh.scrollLeft = WHOX; const on = wh.querySelector('.on'); if (on) { const l = on.offsetLeft - wh.offsetLeft; if (l < wh.scrollLeft || l + on.offsetWidth > wh.scrollLeft + wh.clientWidth) wh.scrollLeft = Math.max(0, Math.round(l / (wh.clientWidth / 5)) - 2) * wh.clientWidth / 5; } }
  const el = $('#car'); CAR = null; if (!el) return;
  const items = [...el.children], cats = items.map(b => b.dataset.setcat);
  const show = i => { const w = el.clientWidth / 5, x = Math.round(el.scrollLeft / w); if (i < x || i > x + 4) el.scrollLeft = Math.max(0, i - 2) * w; };
  const mark = c => { F.cat = c; const n = $('#carName'); n.textContent = c || n.dataset.none; n.classList.toggle('muted', !c);
    items.forEach((b, i) => { const on = cats[i] === c; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); };
  el.scrollLeft = CARX; if (F.cat) show(cats.indexOf(F.cat));
  el.addEventListener('scroll', () => { CARX = el.scrollLeft; }, { passive: true });
  CAR = { cats, pick: c => { mark(c); show(cats.indexOf(c)); } };
}
function askCat(m) { // every category at once
  const old = document.getElementById('paySheet'); if (old) old.remove();
  const d = document.createElement('dialog'); d.id = 'paySheet'; d.setAttribute('aria-labelledby', 'psTitle');
  d.innerHTML = `<div class="row"><h2 id="psTitle" tabindex="-1">All categories</h2><button class="chip small" data-ps="x">Cancel</button></div>${catGridNL(m, CAR.cats, F.cat)}`;
  d.onclick = e => { const c = e.target.closest('[data-setcat]'); if (!c && !e.target.closest('[data-ps]') && e.target !== d) return; d.close(); d.remove(); if (c && CAR) CAR.pick(c.dataset.setcat); };
  document.body.appendChild(d); d.showModal(); $('#psTitle', d).focus();
}
// Who it is for (or who paid you): the person is picked first, then whether they owe it back.
let WHOX = 0;
function whoStrip(m, isIn) { // "For me" unless you say otherwise; the people only show when it is for someone else
  const isP = WHO_TYPES.indexOf(F.type) >= 0, ppl = m.lists.people.slice().sort((a, b) => /^others?$/i.test(a) - /^others?$/i.test(b)); if (isP && F.who && ppl.indexOf(F.who) < 0) ppl.unshift(F.who);
  const seg = `<div class="seg forseg${isIn && !F.edit ? ' tri' : ''}"><button data-for="me" class="${isP ? '' : 'on'}">${isIn ? 'My income' : 'For me'}</button>${isIn || !famOn() && F.type !== 'Family' ? '' : `<button data-for="family" class="${F.type === 'Family' ? 'on' : ''}">Family</button>`}<button data-for="them" class="${isP && F.type !== 'Family' ? 'on' : ''}">${isIn ? 'Paid me back' : "They'll repay"}</button>${isIn && !F.edit ? '<button data-for="loan">I borrowed it</button>' : ''}</div>`;
  if (!isP) return seg;
  return seg + `<div class="whos" id="whos">${ppl.map(p => `<button class="who ${F.who === p ? 'on' : ''}" data-who="${esc(p)}" aria-pressed="${F.who === p}"><i>${faceImg(faceOf(p), p)}</i><span>${esc(p)}</span></button>`).join('')}<button class="who" data-act="newPerson"><i class="plus">＋</i><span>Add</span></button></div>`;
}
function whoPanel(m, isIn) { // says plainly what the entry does to what they owe
  if (WHO_TYPES.indexOf(F.type) < 0) return '';
  if (F.type === 'Family') return `<p class="whosay">${F.who ? `For ${esc(F.who)}. Nobody owes you.` : 'Tap who it was for, or skip it.'}</p>`;
  if (!F.who) return `<p class="whosay">${isIn ? 'Who paid you?' : 'Who was it for?'} Tap them above.</p>`;
  const x = (m.fronted && m.fronted.owesYou || []).find(y => y.person === F.who), n = esc(F.who), owes = x && x.owes > 0.005 ? x.owes : 0, from = isIn && !F.edit && x && paidFrom(x);
  const say = isIn ? (owes ? `${n} owes you <b>${peso(owes)}</b>.${from && from === F.acct ? ` You paid from ${esc(from)}, so it goes back there.` : ' This comes off it.'}` : `Nothing is listed for ${n}, so this settles an older debt.`) : owes ? `${n} already owes you <b>${peso(owes)}</b>. This adds to it.` : `This goes on what ${n} owes you.`;
  return `<p class="whosay">${say}</p>`;
}
const paidFrom = x => { const c = x.items ? oweLeft(x).find(i => !i.opening) : null; return c && c.account && !isCredit(c.account) ? c.account : ''; }; // the account their oldest unpaid charge came out of
function backInto(m) { // a payback goes back to the account the money came from, unless you picked one
  if (!F || F.edit || F.acctSet) return;
  if (F.acct0 === undefined) F.acct0 = F.acct;
  const x = F.type === 'Payback' && (m.fronted && m.fronted.owesYou || []).find(y => y.person === F.who), a = x && paidFrom(x);
  F.acct = a && m.lists.accounts.indexOf(a) >= 0 ? a : F.acct0;
}
// Money you borrowed: it goes in, and a bill remembers what you owe. Saved as Transfer with nobody in Who, so it is never income or spending.
const LOANBILL = 'Pay-back to '; // the hyphen keeps the sheet from matching everyday notes like "pay" to this bill
const isLoan = r => !!r && r.type === 'Transfer' && !r.who && /^(Borrowed from|Paid back) /.test(r.what || r.description || '');
const loanWho = r => String(r.what || r.description || '').replace(/^(Borrowed from|Paid back) /, '');
const isLoanBill = p => !!p && !!p.month && String(p.item).indexOf(LOANBILL) === 0;
const loanOpen = p => isLoanBill(p) && !p.seen && p.paid.indexOf(p.month) < 0;
const loanOf = (m, who) => (m.payables || []).find(p => loanOpen(p) && p.item === LOANBILL + who);
const loanDate = p => p && p.day ? p.month + '-' + String(Math.min(daysIn(p.month + '-01'), parseInt(p.day, 10) || daysIn(p.month + '-01'))).padStart(2, '0') : '';
function loanMoves(m, who, delta, by) { // what must change in Bills when you owe someone more (+) or less (-). by: the day to pay it back, '' when not sure
  const p = loanOf(m, who), item = LOANBILL + who, d = by || '', when = { day: d ? nth(+d.slice(8)) : '', month: (d || m.today).slice(0, 7), from: '' };
  if (p) { const left = r2(p.amount + delta), keep = by === undefined || !d ? { day: p.day, month: p.month, from: p.from || '' } : when;
    return left > 0.004 ? [{ action: 'pay_save', id: p.id, item, amount: left, ...keep }] : [{ action: 'pay_del', id: p.id }]; }
  if (!(delta > 0.004)) return [];
  const old = by === undefined && (m.payables || []).filter(x => isLoanBill(x) && x.item === item).pop(); // a repayment was taken out of the log, so that debt is open again
  if (old) return [{ action: 'pay_save', id: old.id, item, amount: r2(delta), day: old.day, month: old.month, from: old.from || '' }, { action: 'pay_tick', id: old.id, month: old.month, paid: false }];
  return [{ action: 'pay_save', id: uid(), item, amount: r2(delta), ...when }];
}
function loanShift(m, who, delta, by) { loanMoves(m, who, delta, by).forEach(b => payDo(m, b)); }
function loanForm(m, p) {
  const who = p.item.slice(LOANBILL.length);
  askFix({ title: 'What you owe ' + who, note: 'Paid some of it? Tap its box in Bills instead, so your balance moves too.', save: 'Save',
    fields: [{ id: 'amt', label: 'Still to pay back', money: true, value: String(p.amount) }, { id: 'by', label: 'Pay back by (leave it empty if not sure)', type: 'date', value: loanDate(p) }],
    check: v => pnum(v.amt) ? '' : 'Type how much you still owe.',
    done: v => { payDo(m, { action: 'pay_save', id: p.id, item: p.item, amount: pnum(v.amt), day: v.by ? nth(+v.by.slice(8)) : '', month: (v.by || m.today).slice(0, 7), from: p.from || '' }); toast('Saved'); },
    del: () => { payDo(m, { action: 'pay_del', id: p.id }); toast('Removed'); } });
}
const kindName = t => t === 'Mine' ? 'Normal' : t === 'One-off' ? 'Big one-time' : TYPE_LABEL[t] || t;
function viewLog(m) {
  F = F || newForm(m);
  const loan = isLoan(F.edit), isIn = loan ? +F.edit.in > 0 : IN_TYPES.indexOf(F.type) >= 0, isMove = !loan && F.type === 'Transfer';
  const types = (m.lists.types.length ? m.lists.types : DEFAULT_LISTS.types).filter(t => t !== 'Transfer' && WHO_TYPES.indexOf(t) < 0 && (IN_TYPES.indexOf(t) >= 0) === isIn).sort((a, b) => (b === 'Income') - (a === 'Income'));
  const cats = isIn ? inCats(m) : usageSort(m.lists.categories.filter(c => !NOT_SPEND.test(c)), 'cat');
  const accts = usageSort(m.lists.accounts, 'acct');
  const ed = F.edit;
  const days = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(m.today, -i));
  if (days.indexOf(F.date) < 0) days.push(F.date);
  if (F.type && types.indexOf(F.type) < 0 && WHO_TYPES.indexOf(F.type) < 0) types.push(F.type);
  if (F.cat && cats.indexOf(F.cat) < 0) cats.unshift(F.cat);
  if (F.acct && accts.indexOf(F.acct) < 0) accts.unshift(F.acct);
  const dayName = (d, i) => d === m.today ? 'Today' : d === addDays(m.today, -1) ? 'Yesterday' : niceDate(d);
  const pick = (field, label, opts, cur, shown) => `<label class="pick"><span>${label}</span><b class="${cur ? '' : 'muted'}">${esc(shown || cur || 'Pick one')}</b>
    <select data-f="${field}">${opts.map(o => `<option value="${esc(o[0])}" ${o[0] === cur ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select></label>`;
  const tiles = loan || isMove || types.length < 2 || WHO_TYPES.indexOf(F.type) >= 0 ? [] : [pick('type', 'Kind', types.map(t => [t, kindName(t)]), F.type, kindName(F.type))];
  const catOn = F.type !== 'Transfer' && F.type !== 'Payback' && F.type !== 'Fronted', grid = catOn ? catWheel(cats, F.cat, isIn ? 'What for?' : 'What was it?') : '';
  tiles.push(pick('acct', isIn ? 'Into' : isMove ? 'From' : 'Paid from', accts.map(a => [a, a]), F.acct));
  if (isMove) tiles.push(pick('who', 'To', [['', 'Pick one'], ...accts.filter(a => a !== F.acct).map(a => [a, a + (isCredit(a) ? ' (paying it off)' : '')])], F.who));
  tiles.push(pick('date', 'When', days.map((d, i) => [d, dayName(d, i)]), F.date, dayName(F.date, days.indexOf(F.date))));
  const miss = F.gap && !ed && gapList(m).find(x => x.a === F.acct);
  return `${miss ? `<div class="bubble" style="margin-bottom:10px">${peso(Math.abs(miss.amt))} is missing from ${esc(F.acct)}. Log all of it, or change the amount and log it in parts. Your balance stays the same.</div>` : ''}${F.shot ? `<div class="bubble" style="margin-bottom:10px">I read this from your screenshot. Check each part, fix anything wrong, then tap Save.</div>` : ''}${ed ? `<div class="row" style="margin-bottom:6px"><h1 style="margin:0">Edit entry</h1><button class="chip small" data-act="cancelEdit">Cancel</button></div>` : ''}
  ${loan ? `<p class="note" style="margin:6px 4px 0;text-align:center">${isIn ? `You borrowed this from ${esc(loanWho(ed))}. It is not income.` : `You paid ${esc(loanWho(ed))} back. It is not spending.`}</p>` : `<div class="row logtop"><div class="seg dir"><button data-dir="out" class="${isIn || isMove ? '' : 'on'}">Out</button><button data-dir="in" class="${isIn ? 'on in' : ''}">In</button><button data-dir="move" class="${isMove ? 'on' : ''}">Move</button></div>
    <button class="chip icon" data-act="openScan" aria-label="Log from a screenshot, receipt or list">${ico('camera')} Scan</button></div>`}
  ${ed || F.gap ? '' : '<button class="unsure" data-act="guide">Not sure how to log this?</button>'}
  ${isMove ? '<p class="note" style="margin:6px 4px 0;text-align:center">From one of your accounts to another. It is not spending.</p>' : ''}<div class="amount ${isIn ? 'in' : ''}" id="amt">${F.amt ? (isIn ? '+' : '') + '₱' + esc(Number(F.amt.replace(/\.$/, '')).toLocaleString('en-PH', { minimumFractionDigits: Math.min(2, (F.amt.split('.')[1] || '').length), maximumFractionDigits: 2 })) + (F.amt.endsWith('.') ? '.' : '') : '<span class="muted">₱0</span>'}</div>
  ${!isMove && !loan ? whoStrip(m, isIn) + whoPanel(m, isIn) : ''}${grid}<div class="picks${tiles.length === 3 ? ' three' : ''}">${tiles.join('')}</div>
  <textarea id="what" class="notes" rows="1" placeholder="${isIn ? 'Notes, like who it was from (optional)' : 'Notes or remarks (optional)'}" autocomplete="off" enterkeyhint="done">${esc(F.what)}</textarea>
  <div class="pad">${['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'].map(k => `<button class="key" data-key="${k}"${k === '⌫' ? ' aria-label="Delete"' : ''}>${k === '⌫' ? ico('erase') : k}</button>`).join('')}</div>
  <button class="btn ${isIn ? 'good' : ''}" data-act="save">${ed ? 'Save changes' : isMove ? 'Save the move' : isIn ? 'Save money in' : 'Save'}</button>
  ${ed && splitOf(ed) ? `<button class="btn ghost" data-act="fixSplit" style="margin-top:10px">Fix the whole ${peso(pnum(splitOf(ed).g.total))} split</button>` : ''}${canUnloan(ed) ? `<button class="btn ghost" data-act="unloan" style="margin-top:10px">Not borrowed, ${esc(loanWho(ed))} was paying me back</button>` : ''}${canRedo(ed) ? '<button class="btn ghost" data-act="fixBack" style="margin-top:10px">Choose what this paid for</button>' : ''}${ed ? `<button class="btn ghost danger" data-act="deleteEntry" style="margin-top:10px">Delete this entry</button>` : ''}`;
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
  delete HLOAD[month]; if (route === 'history' || route === 'insights') render(true);
}
function viewHistory(m) {
  HM = HM || m.today.slice(0, 7);
  const h = LS.get('hist', {})[HM];
  if (stale(h)) loadHistory(HM);
  const nav = `<div class="row" style="margin:4px 0 12px"><button class="chip" data-hm="-1" ${h && h.first >= HM ? 'disabled style="opacity:.35"' : ''}>‹</button>
    <b style="font-size:18px">${esc(monthName(HM))}</b><button class="chip" data-hm="1" ${HM >= m.today.slice(0, 7) ? 'disabled style="opacity:.35"' : ''}>›</button></div>`;
  if (!h) return `<div class="row"><h1>History</h1><button class="chip" data-go-in="today">Back</button></div>${nav}<div class="card muted">Loading from your sheet…</div>`;
  const mine = h.rows.filter(r => r.type === 'Mine').reduce((t, r) => t + (+r.out || 0), 0);
  const inn = h.rows.reduce((t, r) => t + (isLoan(r) ? 0 : +r.in || 0), 0); // borrowed money is not yours
  const days = {}; h.rows.forEach(r => { (days[r.date] = days[r.date] || []).push(r); });
  const list = Object.keys(days).sort().reverse().map(d => {
    const spent = days[d].filter(r => r.type === 'Mine').reduce((t, r) => t + (+r.out || 0), 0);
    return `<div class="row" style="margin:16px 4px 6px"><b>${esc(niceDate(d))}</b><span class="muted num">${spent ? peso(spent) + ' yours' : ''}</span></div>
      <div class="card" style="padding:4px 14px">${days[d].map(rowHtml).join('')}</div>`;
  }).join('');
  return `<div class="row"><h1>History</h1><span><button class="chip" data-go-in="insights">Insights</button> <button class="chip" data-go-in="today">Back</button></span></div>${nav}
    <div class="card row"><div><div class="muted">Your spending</div><div style="font-size:24px;font-weight:700" class="num">${peso(mine)}</div></div>
    <div style="text-align:right"><div class="muted">Money in</div><div style="font-size:24px;font-weight:700;color:var(--good)" class="num">${peso(inn)}</div></div></div>
    <div class="muted" style="font-size:13px;margin:0 4px">${h.rows.length} entries</div>
    ${list || '<div class="card muted">Nothing logged this month.</div>'}`;
}
// Insights: where the money goes, and what the month's own numbers show. All worked out on this phone
const SLOT = { 'Food & coffee': 1, 'Gifts & occasions': 2, 'Rides & delivery': 3, 'Gym & fitness': 4, 'Groceries & stores': 5, Health: 6, Family: 7 };
function catSlots(cats) { // a category keeps its colour from month to month; the rest take free slots, then grey
  const used = {}, out = {}; cats.forEach(c => { if (SLOT[c]) { out[c] = SLOT[c]; used[SLOT[c]] = 1; } });
  cats.forEach(c => { if (out[c]) return; for (let s = 1; s <= 7; s++) if (!used[s]) { out[c] = s; used[s] = 1; return; } out[c] = 0; });
  return out;
}
const sv = s => s ? `var(--s${s})` : 'var(--soft)';
// what a cost really is: a coach paid as a bill is fitness, meds paid as a bill are health
function realCat(r) {
  if (r.type === 'Family') return 'Family';
  if (!/^(big one-off|bills & utilities|cash & other|utang \/ loan payment|subscriptions|other|)$/i.test(r.category || '')) return r.category; // only re-sort costs filed under a catch-all
  const t = [r.what, r.description, r.note].join(' ');
  if (/coach|kuya rod|gym|fitness|pilates|trainer(?!.*dog)/i.test(t) && !/dog/i.test(t)) return 'Gym & fitness';
  if (/inject|meds?\b|medicine|pharm|clinic|doctor|dentist|dental|lab test/i.test(t)) return 'Health';
  return r.category || 'Other';
}
const spendRows = rows => rows.filter(r => (+r.out || 0) > 0 && !isLoan(r) && (ownSpend(r) || (r.type === 'Transfer' && !isCredit(r.who) && (S.lists.accounts || []).indexOf(r.who) < 0 && realCat(r) !== r.category)));
function pieParts(rows) {
  const by = {}; rows.forEach(r => { const c = realCat(r); by[c] = (by[c] || 0) + (+r.out || 0); });
  const order = Object.keys(by).sort((a, b) => by[b] - by[a]), top = order.slice(0, 7), rest = order.slice(7);
  const slots = catSlots(top), total = order.reduce((t, c) => t + by[c], 0);
  return { total, order, parts: top.map(c => ({ c, v: by[c], s: slots[c] })).concat(rest.length ? [{ c: 'Everything else', v: rest.reduce((t, c) => t + by[c], 0), s: 0, rest }] : []) };
}
function donut(parts, total, size) {
  const R = 70, C = 2 * Math.PI * R, gap = parts.length > 1 ? 2 : 0; let at = 0;
  const segs = parts.map(p => { const len = p.v / total * C, d = Math.max(0.01, len - gap);
    const s = `<circle cx="90" cy="90" r="${R}" fill="none" stroke="${sv(p.s)}" stroke-width="26" stroke-dasharray="${d} ${C - d}" stroke-dashoffset="${-at}" data-tip="${esc(p.c)}: ${peso0(p.v)}, ${Math.round(p.v / total * 100)}%"><title>${esc(p.c)} ${peso0(p.v)}</title></circle>`;
    at += len; return s; }).join('');
  return `<svg viewBox="0 0 180 180" class="donut" style="width:${size || 190}px" role="img" aria-label="Spending by category"><g transform="rotate(-90 90 90)">${segs}</g>
    <text x="90" y="84" text-anchor="middle" class="dn-l">Spent</text><text x="90" y="106" text-anchor="middle" class="dn-v">${peso0(total)}</text></svg>`;
}
const kfmt = v => v >= 1000 ? (Math.round(v / 100) / 10).toString().replace(/\.0$/, '') + 'k' : String(Math.round(v));
// bars per day with a y axis, an optional dashed limit line with its own tag, and optional marked days
function dayChart(days, o) {
  const n = days.length, L = 30, W = 340, H = 130, lim = o.lim, mx0 = Math.max(1, ...days.map(d => Math.max(d.v, lim ? lim(d.d) : 0)));
  const step = [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000].find(s => mx0 / s <= 4) || 100000, top = Math.ceil(mx0 / step) * step, bw = (W - L) / n;
  const y = v => H - v / top * H;
  let grid = ''; for (let v = 0; v <= top; v += step) grid += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="gl"/><text x="${L - 4}" y="${y(v) + 4}" text-anchor="end" class="ax">${kfmt(v)}</text>`;
  const big = days.reduce((b, d, i) => d.v > days[b].v ? i : b, 0);
  const bars = days.map((d, i) => { const x = L + i * bw, h = Math.max(d.v ? 2 : 0, H - y(d.v)), over = lim && d.v > lim(d.d), mark = o.mark && o.mark(d.d);
    return `<g data-tip="${esc(shortDay(d.d))}: ${peso0(d.v)}${lim ? ' of ' + peso0(lim(d.d)) : ''}${mark ? ' · ' + esc(mark) : ''}"><rect x="${x}" y="0" width="${bw}" height="${H}" fill="transparent"/>
      <rect x="${x + 1}" y="${H - h}" width="${Math.max(1, bw - 2)}" height="${h}" rx="${Math.min(4, (bw - 2) / 2)}" fill="${over ? 'var(--bad)' : mark ? 'var(--s2)' : 'var(--s1)'}"/>
      ${i === big && d.v ? `<text x="${x + bw / 2}" y="${Math.max(10, H - h - 4)}" text-anchor="middle" class="vl">${kfmt(d.v)}</text>` : ''}</g>`; }).join('');
  let path = ''; if (lim) days.forEach((d, i) => { const yy = y(lim(d.d)).toFixed(1); path += (i ? `L${L + i * bw},${yy}` : `M${L},${yy}`) + `L${L + (i + 1) * bw},${yy}`; });
  const ticks = days.map((d, i) => (i === 0 || i === n - 1 || +d.d.slice(8) % 5 === 0) ? `<text x="${L + i * bw + bw / 2}" y="${H + 14}" text-anchor="middle" class="ax">${+d.d.slice(8)}</text>` : '').join('');
  const ly = lim ? y(lim(days[n - 1].d)) : 0;
  return `<svg viewBox="0 -10 ${W} ${H + 28}" class="bars" role="img" aria-label="${esc(o.label || 'Spending each day')}">${grid}${bars}
    ${lim ? `<path d="${path}" fill="none" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="4 3" opacity=".6"/><rect x="${W - 62}" y="${Math.max(0, ly - 17)}" width="62" height="15" rx="4" class="tagbg"/><text x="${W - 31}" y="${Math.max(11, ly - 6)}" text-anchor="middle" class="tg">limit ${kfmt(lim(days[n - 1].d))}</text>` : ''}${ticks}</svg>`;
}
const keyrow = items => `<div class="keys">${items.map(k => `<span><i style="background:${k[1]}"></i>${k[0]}</span>`).join('')}</div>`;
function hbars(list) { // label · bar · value, one row each
  const mx = Math.max(1, ...list.map(x => x[1]));
  return list.map(x => `<div class="cmp"><span>${x[0]}</span><div class="cbar"><i style="width:${Math.max(2, x[1] / mx * 100)}%;background:${x[2] || sv(1)}"></i></div><b class="num">${peso0(x[1])}</b></div>`).join('');
}
const TAG = { d: ['Data shows', 'tg-d'], s: ['Suggests', 'tg-s'], u: ['Not sure yet', 'tg-u'] };
const say = (k, t) => `<p class="say"><span class="tagp ${TAG[k][1]}">${TAG[k][0]}</span>${t}</p>`;
const finding = (head, vis, lines) => `<div class="card lens"><div class="lt">${head}</div>${vis || ''}${lines.join('')}</div>`;
let IV = 'month', IW = 0; // Insights by month or by week (weeks back from this one)
const stale = h => !h || Date.now() - h.at > 60000 || h.at < LS.get('logAt', 0);
function monthRows(mo) { // the month from the sheet, plus entries still on their way
  const h = LS.get('hist', {})[mo]; if (stale(h)) loadHistory(mo); if (!h) return null;
  const have = {}; h.rows.forEach(r => { have[r.id] = 1; });
  const q = LS.get('queue', []).filter(x => x.kind === 'log' && (x.body.date || '').slice(0, 7) === mo && !have['a' + x.body.cid]).map(x => ({ ...x.body, what: x.body.description }));
  return h.rows.concat(q).map(r => ({ ...r, out: +r.out || 0, in: +r.in || 0 }));
}
const ivSeg = () => `<div class="seg" style="margin:2px 0 10px"><button data-iv="week" class="${IV === 'week' ? 'on' : ''}">This week</button><button data-iv="month" class="${IV === 'month' ? 'on' : ''}">Month</button></div>`;
function viewInsights(m) {
  if (IV === 'week') return viewWeek(m);
  HM = HM || m.today.slice(0, 7);
  const h = LS.get('hist', {})[HM]; monthRows(HM);
  const head = `<div class="row"><h1>Insights</h1><button class="chip" data-go-in="${INFROM}">Back</button></div>${ivSeg()}
    <div class="row" style="margin:4px 0 12px"><button class="chip" data-hm="-1" ${h && h.first >= HM ? 'disabled style="opacity:.35"' : ''}>‹</button>
    <b style="font-size:18px">${esc(monthName(HM))}</b><button class="chip" data-hm="1" ${HM >= m.today.slice(0, 7) ? 'disabled style="opacity:.35"' : ''}>›</button></div>`;
  if (!h) return head + '<div class="card muted">Loading from your sheet…</div>';
  const rows = monthRows(HM);
  const all = spendRows(rows), ev = rows.filter(r => everyday(r) && r.out > 0 && r.type === 'Mine');
  const P = pieParts(all), total = P.total;
  if (!total) return head + '<div class="card muted">Nothing spent this month yet.</div>';
  const inCat = (r, p) => p.rest ? p.rest.includes(realCat(r)) : realCat(r) === p.c;
  const legend = P.parts.map(p => { const big = all.filter(r => inCat(r, p)).sort((a, b) => b.out - a.out).slice(0, 4).map(r => line(esc(r.note || r.what || r.description || r.category) + ` <small class="muted">${shortDay(r.date)}</small>`, peso(r.out))).join('');
    return `<details class="lg"><summary><i class="dot" style="background:${sv(p.s)}"></i><span class="grow">${esc(p.c)}</span><span class="muted num">${Math.round(p.v / total * 100)}%</span><b class="num">${peso0(p.v)}</b></summary><div class="inner">${big}</div></details>`; }).join('');
  const last = HM === m.today.slice(0, 7) ? m.today : addDays(addMonth(HM, 1) + '-01', -1), days = [];
  for (let d = HM + '-01'; d <= last; d = addDays(d, 1)) days.push({ d, v: ev.filter(r => r.date === d).reduce((t, r) => t + r.out, 0), all: all.filter(r => r.date === d).reduce((t, r) => t + r.out, 0) });
  const lim = d => m.limitOn ? m.limitOn(d) : 0, past = days.filter(x => x.d < m.today || HM < m.today.slice(0, 7));
  const overN = past.filter(x => x.v > lim(x.d)).length;
  const cards = [];
  // 1. payday effect: how much went out in the 2 days after a pay landed
  const pays = rows.filter(r => r.type === 'Income' && r.in >= 10000).map(r => r.date).filter((d, i, a) => a.indexOf(d) === i);
  if (pays.length) {
    const near = d => pays.some(p => d >= p && d <= addDays(p, 1)), nearTot = days.filter(x => near(x.d)).reduce((t, x) => t + x.all, 0), share = nearTot / total;
    const nd = days.filter(x => near(x.d)).length, perNear = nearTot / Math.max(1, nd), perOther = (total - nearTot) / Math.max(1, days.length - nd);
    if (share >= 0.15) cards.push(finding(`${Math.round(share * 100)}% of the month's spending went out in the 2 days after pay landed`,
      dayChart(days.map(x => ({ d: x.d, v: x.all })), { mark: d => pays.includes(d) ? 'pay landed' : near(d) ? 'day after pay' : '', label: 'All spending each day, pay days marked' }) + keyrow([['Pay day and the day after', 'var(--s2)'], ['Other days', 'var(--s1)']]),
      [say('d', `${peso0(nearTot)} went out on ${nd} day${nd > 1 ? 's' : ''}. That's ${peso0(perNear)} a day, against ${peso0(perOther)} on other days.`),
       say('s', 'Money feels most plentiful right after it lands, so the biggest decisions tend to happen then. This is called the payday effect.')]));
  }
  // 2. family: planned vs not planned
  const fam = rows.filter(r => r.out > 0 && r.type === 'Family'), famPlan = fam.filter(r => r.bill), famOff = fam.filter(r => !r.bill);
  const fT = fam.reduce((t, r) => t + r.out, 0), fP = famPlan.reduce((t, r) => t + r.out, 0), fU = fT - fP;
  if (fT > 0) { const dly = fU / Math.max(1, past.length); cards.push(finding(`${peso0(fT)} went to family, ${peso0(fU)} of it not planned`,
    hbars([['Planned', fP, sv(5)], ['Not planned', fU, 'var(--bad)']]),
    [say('d', `Unplanned family spending came to about ${peso0(dly)} a day${lim(m.today) ? `, ${Math.round(dly / Math.max(1, lim(m.today)) * 100)}% of your daily amount` : ''}.`),
     say('s', 'Spending for family is hard to say no to in the moment, so a share decided before the outing holds better than one decided at the table.')])); }
  // 3. Atome: how fast it refilled after paying it
  const atPay = rows.filter(r => r.type === 'Transfer' && /atome/i.test(r.who) && r.out > 0).sort((a, b) => b.date.localeCompare(a.date))[0];
  if (atPay) { const after = rows.filter(r => /atome/i.test(r.account) && r.out > 0 && r.date >= atPay.date && r.type !== 'Transfer'), aT = after.reduce((t, r) => t + r.out, 0);
    const lastBuy = after.reduce((d, r) => r.date > d ? r.date : d, atPay.date), gap = Math.round((new Date(lastBuy) - new Date(atPay.date)) / 864e5);
    if (aT >= atPay.out * 0.3) cards.push(finding(`Atome was back to ${peso0(aT)} ${gap ? gap + ' day' + (gap > 1 ? 's' : '') : 'the same day'} after you paid it`,
      hbars([['Paid off ' + shortDay(atPay.date), atPay.out, sv(3)], ['New on Atome since', aT, 'var(--bad)']]),
      [say('d', `Biggest since then: ${esc(after.sort((a, b) => b.out - a.out).slice(0, 2).map(r => (r.note || r.what) + ' ' + peso0(r.out)).join(', '))}.`),
       say('s', 'Pay-later moves a cost to next month without making it smaller, and next month\'s pay is the same size.')])); }
  // 4. everyday spending, week by week
  const weeks = []; past.forEach(x => { const w = Math.floor((+x.d.slice(8) - 1) / 7); (weeks[w] = weeks[w] || { from: x.d, v: 0, n: 0, lim: 0 }); weeks[w].v += x.v; weeks[w].n++; weeks[w].lim += lim(x.d); });
  const wk = weeks.filter(Boolean).filter(w => w.n >= 3);
  if (wk.length >= 2) { const a = wk[0].v / wk[0].n, b = wk[wk.length - 1].v / wk[wk.length - 1].n, ch = Math.round((b / Math.max(1, a) - 1) * 100);
    cards.push(finding(`Everyday spending ${ch <= -10 ? 'fell' : ch >= 10 ? 'rose' : 'held'} from ${peso0(a)} to ${peso0(b)} a day`,
      hbars(wk.map(w => ['From ' + shortDay(w.from), w.v / w.n, w.v > w.lim ? 'var(--bad)' : sv(1)])),
      [say('d', `${overN} of ${past.length} days went over your daily amount.`),
       say(ch <= -10 ? 's' : 'u', ch <= -10 ? 'Writing every buy down adds a pause before paying, and it shows most on small buys.' : 'A few weeks is a short sample. Next month will show whether this holds.')])); }
  return head + insightsTopNL(days, past, total, lim) + `<div class="card">${donut(P.parts, total)}<div class="muted vtip" aria-live="polite">Tap a slice or a row</div><div class="legend">${legend}</div></div>
    <h2>Day by day</h2><div class="card">${dayChart(days, { lim, label: 'Everyday spending each day' })}${keyrow([['Under your daily amount', 'var(--s1)'], ['Over', 'var(--bad)']])}<div class="muted vtip" aria-live="polite"></div></div>
    ${cards.length ? '<h2>What the numbers show</h2>' + cards.join('') : '<div class="card muted">Log a few more days and findings will show here.</div>'}`;
}
function viewWeek(m) {
  const dow = d => (new Date(d + 'T12:00:00').getDay() + 6) % 7, mon = addDays(addDays(m.today, -dow(m.today)), -7 * IW), sun = addDays(mon, 6), pmon = addDays(mon, -7);
  const head = `<div class="row"><h1>Insights</h1><button class="chip" data-go-in="${INFROM}">Back</button></div>${ivSeg().replace('This week', 'Week')}
    <div class="row" style="margin:4px 0 12px"><button class="chip" data-iw="1">‹</button><b style="font-size:18px">${esc(shortDay(mon))} to ${esc(shortDay(sun))}</b><button class="chip" data-iw="-1" ${IW <= 0 ? 'disabled style="opacity:.35"' : ''}>›</button></div>`;
  const mos = [...new Set([pmon, mon, sun].map(d => d.slice(0, 7)))], got = mos.map(monthRows);
  if (got.some(x => !x)) return head + '<div class="card muted">Loading from your sheet…</div>';
  const rows = [].concat(...got), lim = d => m.limitOn ? m.limitOn(d) : 0;
  const inW = (r, a, b) => r.date >= a && r.date <= b, wk = rows.filter(r => inW(r, mon, sun)), pw = rows.filter(r => inW(r, pmon, addDays(mon, -1)));
  const all = spendRows(wk), P = pieParts(all), total = P.total;
  const evOf = rs => rs.filter(r => everyday(r) && r.out > 0 && r.type === 'Mine');
  const days = []; for (let d = mon; d <= sun; d = addDays(d, 1)) days.push({ d, v: evOf(wk).filter(r => r.date === d).reduce((t, r) => t + r.out, 0), all: all.filter(r => r.date === d).reduce((t, r) => t + r.out, 0) });
  const past = days.filter(x => x.d <= m.today && (x.d < m.today || x.v > 0));
  if (!total) return head + '<div class="card muted">Nothing spent this week yet.</div>';
  const legend = P.parts.map(p => `<div class="lg"><div class="summ"><i class="dot" style="background:${sv(p.s)}"></i><span class="grow">${esc(p.c)}</span><span class="muted num">${Math.round(p.v / total * 100)}%</span><b class="num">${peso0(p.v)}</b></div></div>`).join('');
  const by = rs => { const o = {}; spendRows(rs).forEach(r => { const c = realCat(r); o[c] = (o[c] || 0) + r.out; }); return o; };
  const A = by(wk), B = by(pw), cats = [...new Set([...Object.keys(A), ...Object.keys(B)])].sort((x, y) => (A[y] || 0) - (A[x] || 0)).slice(0, 5);
  const pT = spendRows(pw).reduce((t, r) => t + r.out, 0), ch = pT ? Math.round((total / pT - 1) * 100) : null;
  const mv = cats.map(c => [c, (A[c] || 0) - (B[c] || 0)]).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]))[0];
  const evW = past.reduce((t, x) => t + x.v, 0), evL = (() => { const n = 7; return evOf(pw).reduce((t, r) => t + r.out, 0) / n; })(), overN = past.filter(x => x.v > lim(x.d)).length;
  const cards = [];
  if (pT) cards.push(finding(`${ch <= -5 ? 'Down' : ch >= 5 ? 'Up' : 'About the same'}: ${peso0(total)} this week against ${peso0(pT)} the week before`,
    cats.map(c => `<div class="cmp2"><span>${esc(c)}</span><div class="cbar"><i style="width:${Math.max(2, (A[c] || 0) / Math.max(1, ...cats.map(k => Math.max(A[k] || 0, B[k] || 0))) * 100)}%;background:${(A[c] || 0) > (B[c] || 0) ? 'var(--bad)' : sv(1)}"></i><i class="was" style="width:${Math.max(2, (B[c] || 0) / Math.max(1, ...cats.map(k => Math.max(A[k] || 0, B[k] || 0))) * 100)}%"></i></div><b class="num">${peso0(A[c] || 0)}</b></div>`).join('') + keyrow([['This week', sv(1)], ['Week before', 'var(--line)'], ['More than last week', 'var(--bad)']]),
    [say('d', mv && Math.abs(mv[1]) >= 100 ? `Biggest change: ${esc(mv[0])}, ${mv[1] > 0 ? 'up' : 'down'} ${peso0(Math.abs(mv[1]))}.` : 'No category moved much.'),
     say(ch !== null && ch >= 15 ? 's' : 'u', ch !== null && ch >= 15 ? 'One big week often comes from one or two buys, not a habit. Check the top items before cutting everyday spending.' : 'One week is a small sample. The month view shows whether it holds.')]));
  if (past.length) cards.push(finding(`${overN} of ${past.length} day${past.length > 1 ? 's' : ''} went over your daily amount`, '',
    [say('d', `Everyday spending came to ${peso0(evW / past.length)} a day${pw.length ? `, against ${peso0(evL)} the week before` : ''}.`),
     say(overN ? 's' : 'd', overN ? 'Days over usually cluster on weekends and outings. Setting the amount for those days before going out holds better than deciding at the table.' : 'Every day stayed under. Keep logging the same way.')]));
  return head + insightsTopNL(days, past.length ? past : days.slice(0, 1), total, lim) + `<div class="card">${donut(P.parts, total)}<div class="muted vtip" aria-live="polite">Tap a slice</div><div class="legend">${legend}</div></div>
    <h2>Day by day</h2><div class="card">${dayChart(days, { lim, label: 'Everyday spending each day' })}${keyrow([['Under your daily amount', 'var(--s1)'], ['Over', 'var(--bad)']])}<div class="muted vtip" aria-live="polite"></div></div>
    ${cards.length ? '<h2>What the numbers show</h2>' + cards.join('') : ''}`;
}
document.addEventListener('click', e => { const g = e.target.closest('[data-tip]'); if (!g) return; const tip = g.closest('.card') && g.closest('.card').querySelector('.vtip'); if (tip) tip.textContent = g.dataset.tip; });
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
      <div class="label">Paid from</div><select id="srAcct">${m.lists.accounts.map(a => `<option ${a === startAcct(m) ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select>
      <button class="btn" style="margin-top:12px" data-act="scanSaveReceipt">Save ${peso(r.total)}</button></div>`
      : `<div class="card">I couldn't find a total. Try scanning again closer to the TOTAL line, or type it on the + screen.</div>`;
  }
  if (SC.res && SC.kind === 'list') {
    out = SC.res.length ? `<div class="card" style="padding:6px 14px">${SC.res.map((x, i) => `<div class="item" style="flex-wrap:wrap"><div class="grow"><input data-swhat="${i}" value="${esc(x.what)}"></div>
      <input data-samt="${i}" inputmode="decimal" value="${x.amount}" style="width:100px;text-align:right"><div style="flex-basis:100%">${catSel(i, x.category)}</div>
      <button class="muted" data-sdel="${i}" aria-label="Remove">Remove</button></div>`).join('')}</div>
      <div class="label">Paid from</div><select id="srAcct">${m.lists.accounts.map(a => `<option ${a === startAcct(m) ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select>
      <button class="btn" style="margin-top:12px" data-act="scanSaveList">Add all ${SC.res.length} (${peso(SC.res.reduce((t, x) => t + (+x.amount || 0), 0))})</button>`
      : `<div class="card">I couldn't find any amounts. Each line needs a number, like "bigas 250".</div>`;
  }
  const tabs = `<div class="seg">${SHOT_READY ? `<button data-skind="check" class="${SC.kind === 'check' ? 'on' : ''}">Missed?</button><button data-skind="shot" class="${SC.kind === 'shot' ? 'on' : ''}">Screenshot</button>` : ''}<button data-skind="receipt" class="${SC.kind === 'receipt' ? 'on' : ''}">Receipt</button><button data-skind="list" class="${SC.kind === 'list' ? 'on' : ''}">Written list</button></div>`;
  if (SC.kind === 'check') return checkView(m, tabs);
  if (SC.kind === 'shot') return `<div class="row"><h1>Scan</h1><button class="chip" data-go-in="log">Back</button></div>${tabs}
  <div class="card scanhelp"><b>Log from a screenshot</b><ol>
    <li>Take a screenshot of the payment in your bank or e-wallet app (GCash, Maya, RCBC…).</li>
    <li>Tap <b>Choose screenshot</b>, pick it, then tap ✓ if it shows.</li>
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
// ---------------- Missed entries: screenshot check + weekly balance check ----------------
function setBal(a, v) {
  if (S.mode === 'sheet') { const q = LS.get('queue', []); q.push({ id: uid(), kind: 'bal', body: { action: 'set_balance', account: a, amount: v } }); LS.set('queue', q); sync(); }
  else { setLocalBal(a, v); saveSettings(); }
}
function matchMissed(items, logged, acct) { // each logged row can match one screenshot row: same amount, same way, within 3 days
  const used = new Set(), dd = (a, b) => Math.abs((new Date(a) - new Date(b)) / 864e5);
  const tryPass = (it, sameAcct) => logged.findIndex((r, i) => !used.has(i) && Math.abs((it.dir === 'in' ? r.in : r.out) - it.amount) < 0.01
    && (!sameAcct || !acct || r.account === acct || (r.type === 'Transfer' && r.who === acct)) && (it.date ? dd(r.date, it.date) <= 3 : true));
  return items.map(it => { let i = tryPass(it, true); if (i < 0) i = tryPass(it, false);
    if (i >= 0) { used.add(i); return { ...it, have: logged[i] }; } return { ...it, have: null, on: true, category: it.dir === 'in' ? '' : IponScan.guessCategory(it.what) }; });
}
async function fromCheck(m, files) {
  SC.busy = true; SC.acct = $('#ckAcct') ? $('#ckAcct').value : SC.acct; render(true);
  let items = [];
  try { for (const f of files) items = items.concat(IponScan.parseHistory(await shotText(f), m.today)); }
  catch (e) { SC.busy = false; render(true); return toast("Couldn't read that picture. Try again."); }
  SC.busy = false;
  const seen = {}; items = items.filter(x => { const k = [x.what, x.amount, x.date].join('|'); if (seen[k]) return false; seen[k] = 1; return true; }); // two overlapping screenshots
  if (!items.length) { render(true); return toast("I couldn't find any transactions. Try a screenshot of the history list."); }
  const mo = m.today.slice(0, 7), months = [addMonth(mo, -1), mo].concat([...new Set(items.map(x => (x.date || mo).slice(0, 7)))]);
  const got = [...new Set(months)].map(monthRows);
  if (got.some(x => !x)) { SC.wait = files; toast('Getting your entries from the sheet…'); return render(true); }
  SC.res = matchMissed(items, [].concat(...got), SC.acct); render(true);
}
function checkView(m, tabs) {
  if (SC.wait) { const f = SC.wait; const mo = m.today.slice(0, 7); if ([addMonth(mo, -1), mo].every(x => LS.get('hist', {})[x])) { SC.wait = null; setTimeout(() => fromCheck(m, f), 0); } }
  const accts = m.lists.accounts, cats = m.lists.categories.filter(c => !/income|payback|vex pay|loan or fronted/i.test(c));
  const res = SC.res, miss = res ? res.filter(x => !x.have) : [];
  const list = res ? `<div class="card list">${res.map((x, i) => x.have
    ? `<div class="item ck done"><span class="ckmark">${ico('check')}</span><div class="grow"><div class="t">${esc(x.what)}</div><div class="s">${x.date ? esc(shortDay(x.date)) + ' · ' : ''}In Ipon${x.have.account !== SC.acct ? ' under ' + esc(x.have.account) : ''}</div></div><b class="num">${peso(x.amount)}</b></div>`
    : `<div class="item ck"><input type="checkbox" data-ckon="${i}" ${x.on ? 'checked' : ''}><div class="grow"><input data-ckwhat="${i}" value="${esc(x.what)}"><div class="s">${x.date ? esc(shortDay(x.date)) : 'Date not shown, will use today'} · <select data-ckcat="${i}">${['', ...cats].map(c => `<option ${c === x.category ? 'selected' : ''} value="${esc(c)}">${c ? esc(c) : 'Pick a category'}</option>`).join('')}</select></div></div><b class="num" style="color:var(--${x.dir === 'in' ? 'good' : 'bad'})">${x.dir === 'in' ? '+' : '−'}${peso(x.amount)}</b></div>`).join('')}</div>
    ${miss.length ? `<button class="btn" data-act="ckSave">Add ${miss.filter(x => x.on).length} missing to Ipon</button>` : `<div class="card tint c-green"><b>Nothing missing.</b> Everything in this screenshot is already in Ipon.</div>`}` : '';
  return `<div class="row"><h1>Scan</h1><button class="chip" data-go-in="log">Back</button></div>${tabs}
  ${res ? `<div class="row" style="margin:4px 4px 10px"><b>${res.length - miss.length} already in Ipon · <span style="color:var(--bad)">${miss.length} missing</span></b><button class="chip small" data-act="ckAgain">Another</button></div>${list}` : `
  <div class="card scanhelp"><b>Find entries you missed</b><ol>
    <li>Open your bank or e-wallet app and go to its transaction history.</li>
    <li>Take a screenshot. Scroll and take more if you want to go further back.</li>
    <li>Pick the account below, then tap <b>Choose screenshots</b>.</li></ol>
    <div class="muted" style="font-size:13px">Ipon shows what's already logged and what's missing. It reads the pictures on your phone; they're never sent or kept.</div></div>
  <div class="label">Which account is this?</div><select id="ckAcct">${accts.map(a => `<option ${a === (SC.acct || startAcct(m)) ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select>
  <label class="btn" style="display:block;text-align:center;margin-top:10px">${SC.busy || SC.wait ? 'Reading…' : 'Choose screenshots'}<input type="file" id="ckIn" accept="image/*" multiple hidden ${SC.busy ? 'disabled' : ''}></label>`}`;
}
async function ckSave(m) {
  const res = SC.res || [], rows = [];
  res.forEach((x, i) => { if (x.have) return; const on = $(`[data-ckon="${i}"]`); if (on && !on.checked) return;
    rows.push({ ...x, what: ($(`[data-ckwhat="${i}"]`) || {}).value || x.what, category: ($(`[data-ckcat="${i}"]`) || {}).value || x.category }); });
  if (!rows.length) return toast('Tick the ones to add');
  ding();
  const og = gapList(m).find(x => x.a === SC.acct), inGap = x => !!og && (x.date || todayYmd()) <= og.at;
  for (const x of rows) await commitEntry(x.dir === 'in' ? { gap: inGap(x), in: x.amount, description: x.what, category: x.category, type: 'Income', account: SC.acct, date: x.date || todayYmd(), note: 'Found in a screenshot' }
                                                         : { gap: inGap(x), out: x.amount, description: x.what, category: x.category, account: SC.acct, date: x.date || todayYmd(), note: 'Found in a screenshot' });
  LS.set('checkDay', todayYmd()); gainXp(rows.length); toast('Added ' + rows.length + ' missed ' + (rows.length > 1 ? 'entries' : 'entry'));
  SC = { kind: 'check', acct: SC.acct }; return go('today');
}
function checksCard(m) { // evening nudge + weekly balance check, on Today / Home
  const out = [], hr = new Date().getHours(), b = (m.balances || []);
  if (hr >= 19 && LS.get('checkDay', '') !== m.today && !m.partnerOnly)
    out.push(`<div class="card ckcard"><i class="ic c-amber" aria-hidden="true">${ico('search')}</i><div class="grow"><b>Missed anything today?</b><small>Screenshot each bank app's history and Ipon finds what's not logged.</small>
      <div class="row" style="justify-content:flex-start;gap:8px;margin-top:8px"><button class="chip small on" data-act="ckOpen">Check now</button><button class="chip small" data-act="ckDone">All logged</button></div></div></div>`);
  const last = LS.get('balAsk', 0);
  if (b.length && Date.now() - last > 6.5 * 864e5) {
    const BC = window.BCK || {};
    out.push(`<div class="card"><div class="row" style="margin-bottom:6px"><b>Weekly balance check</b><button class="chip small" data-act="balLater">Later</button></div>
      <p class="note" style="margin:0 0 8px">Open each app. Does it show the same? A gap means something wasn't logged.</p>
      ${b.map(x => { const cr = isCredit(x.account), want = cr ? Math.max(0, -x.balance) : x.balance, st = BC[x.account];
        return `<div class="balck">${bankMark(x.account)}<div class="grow"><b>${esc(x.account)}</b><small>${cr ? 'You owe' : 'Ipon says'} ${peso(want)}</small>
          ${st === 'diff' ? `<div class="row" style="gap:6px;margin-top:6px"><input data-bcreal="${esc(x.account)}" inputmode="decimal" placeholder="${cr ? 'What you owe in the app' : 'What the app shows'}"></div>
            <div class="row" style="justify-content:flex-start;gap:6px;margin-top:6px"><button class="chip small on" data-bcfix="${esc(x.account)}">Fix the balance</button><button class="chip small" data-bclog="${esc(x.account)}">It's a spend I forgot</button></div>` : ''}</div>
          ${st === 'ok' ? `<span class="ckmark">${ico('check')}</span>` : st === 'diff' ? '' : `<div class="bcbtn"><button class="chip small" data-bcok="${esc(x.account)}">Same</button><button class="chip small" data-bcdiff="${esc(x.account)}">Different</button></div>`}</div>`; }).join('')}
      ${b.every(x => BC[x.account] === 'ok') ? '<button class="btn" data-act="balDone">Done</button>' : ''}</div>`);
  }
  return out.join('');
}
// What is still missing after a balance was typed, and anything the sheet refused. Both stay until dealt with.
const gapList = m => Object.keys(m.gaps || {}).map(a => ({ a, amt: r2(m.gaps[a].amt), at: m.gaps[a].at })).filter(x => Math.abs(x.amt) >= 0.01);
function askGap(m, a, d, date) { // a late entry on an account with something missing: was it already inside the typed balance?
  const g = gapList(m).find(x => x.a === a);
  if (!g || !d || (d < 0) !== (g.amt < 0) || Math.abs(d) > Math.abs(g.amt) + 0.009 || date > g.at) return false;
  return confirm(`Is this part of the ${peso(Math.abs(g.amt))} not logged yet in ${a}?\n\nOK: yes, keep my balance as it is.\nCancel: no, it's a new one.`);
}
function keepLocal(before, after) { S.gaps = S.gaps || {}; S.bal = S.bal || {}; Object.keys(S.gaps).forEach(a => { const d = (after[a] || 0) - (before[a] || 0); if (!d) return; S.bal[a] -= d; S.gaps[a].amt = r2(S.gaps[a].amt - d); if (Math.abs(S.gaps[a].amt) < 0.01) delete S.gaps[a]; }); saveSettings(); }
function setLocalBal(a, v) { // phone-only mode keeps the same record as the sheet
  S.bal = S.bal || {}; S.gaps = S.gaps || {}; const sum = LOCALSUMS[a] || 0;
  if (a in S.bal) { const amt = r2((S.gaps[a] ? S.gaps[a].amt : 0) + v - (S.bal[a] + sum)); if (Math.abs(amt) < 0.01) delete S.gaps[a]; else S.gaps[a] = { amt, at: todayYmd() }; }
  S.bal[a] = v - sum;
}
function gapsCard(m) {
  const g = gapList(m); if (!g.length) return '';
  return `<div class="card"><b>Not logged yet</b><p class="note" style="margin:4px 0 8px">Your balance is right, but your entries don't explain all of it. Logging these won't change your balance.</p>
    ${g.map(x => `<div class="balck">${bankMark(x.a)}<div class="grow"><b>${esc(x.a)}</b><small>${peso(Math.abs(x.amt))} ${x.amt < 0 ? 'went out' : 'came in'}, found ${esc(shortDay(x.at))}</small>
      <div class="row" style="justify-content:flex-start;gap:6px;margin-top:6px"><button class="chip small on" data-gaplog="${esc(x.a)}">Log it</button><button class="chip small" data-gapoff="${esc(x.a)}">Let it go</button></div></div></div>`).join('')}</div>`;
}
const REFUSED = { bal: 'Balance update', limit: 'Daily limit', budget: 'Budget', pay: 'Bill change', due: 'Bill amount', tick: 'Plan tick', person: 'Person', quiet: 'No-spend day', profile: 'Name or family budget', gap: 'Difference', refund: 'Refund', amount: 'Amount fix' };
const WHY = { 'entry not found': 'That entry is no longer in your sheet.', 'need one amount': 'It needs an amount.', 'bill not found': 'That bill is no longer in your sheet.', 'person not found': 'That person is no longer in your sheet.' };
function refusedCard(m) {
  const l = m.refused || []; if (!l.length) return '';
  return `<div class="card"><b>Your sheet didn't take ${l.length > 1 ? 'these' : 'this'}</b><p class="note" style="margin:4px 0 8px">Kept on this phone so nothing gets lost.</p>
    ${l.map(x => { const b = x.body, amt = +b.out || +b.in || +b.amount || 0, name = x.kind === 'log' ? b.note || b.description : x.kind === 'edit' ? 'Edit: ' + (b.note || b.description) : x.kind === 'delete' ? 'Delete: ' + ((b.orig || {}).what || 'entry') : (REFUSED[x.kind] || 'Change') + (b.account || b.person || b.name || b.item ? ': ' + (b.account || b.person || b.name || b.item) : '');
      return `<div class="balck"><div class="grow"><b>${esc(name)}${amt ? ' · ' + peso(amt) : ''}</b><small>${esc(WHY[x.error] || 'Your sheet said: ' + x.error)}</small>
      <div class="row" style="justify-content:flex-start;gap:6px;margin-top:6px">${x.kind === 'edit' && x.error === 'entry not found' ? `<button class="chip small on" data-refnew="${esc(x.id)}">Add as new</button>` : `<button class="chip small on" data-refagain="${esc(x.id)}">Send again</button>`}<button class="chip small" data-refoff="${esc(x.id)}">Remove</button></div></div></div>`; }).join('')}</div>`;
}
function refusedDo(id, how) {
  const l = LS.get('refused', []), x = l.find(y => y.id === id); if (!x) return;
  if (how === 'off' && !confirm('Remove this for good? It was never saved to your sheet.')) return;
  LS.set('refused', l.filter(y => y.id !== id));
  if (how === 'again') enqueue(x.kind, x.body);
  if (how === 'new') { const { row, id: old, orig, ...entry } = x.body; enqueue('log', { ...entry, action: 'log', cid: uid() }); }
  render(true);
}
function balGap(m, a, log) {
  const x = (m.balances || []).find(y => y.account === a), el = $(`[data-bcreal="${CSS.escape(a)}"]`); if (!x || !el) return;
  const raw = +el.value.replace(/[₱,\s]/g, ''); if (!isFinite(raw) || el.value.trim() === '') return toast('Type what the app shows');
  const real = isCredit(a) ? -raw : raw, gap = Math.round((x.balance - real) * 100) / 100;
  if (Math.abs(gap) < 0.01) { window.BCK[a] = 'ok'; return render(true); }
  window.BCK[a] = 'ok';
  if (log) { F = { ...newForm(m), amt: String(Math.abs(gap)), type: gap > 0 ? 'Mine' : 'Income', acct: a, cat: '', what: '', date: m.today, gap: false }; toast('Pick what it was for, then Save'); return go('log'); } // she picks the category and day; never a blind spend
  setBal(a, real); toast('Balance fixed. ' + peso(Math.abs(gap)) + ' is listed as not logged yet'); render(true);
}
window.BCK = {};
function viewPlan(m) {
  const p = m.plan;
  const fam = m.month.family || famBudget() ? `<div class="linkrow plain">${icon(LOOK.fam)}<span class="grow">Family this month</span><b class="num">${peso0(m.month.family)}${famBudget() ? ` <span class="muted">of ${peso0(famBudget())}</span>` : ''}</b></div>` : '';
  const top = `<h1>Money</h1>${moneyHeroNL(m)}${accountsNL(m)}${gapsCard(m)}${owesCard(m)}<div class="card list"><button class="linkrow" data-go-in="insights">${icon(['purple', ico('bulb')])}<span class="grow">Insights<small>Your week and your month, in charts</small></span></button><button class="linkrow" data-act="shareMonth">${icon(['pink', ico('hug')])}<span class="grow">Share my month<small>A picture to send to your partner</small></span></button>${spentFold(m)}${fam}</div>`;
  if (!p) return top;
  const isUsd = i => /\bus ?dollars?\b|\busd\b|\$/i.test(i.item + ' ' + (i.shown || ''));
  const usdTxt = n => '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
  p.sections.forEach(s => {
    const out = []; let pend = null;
    s.items.forEach(i => {
      if (isUsd(i) && !i.total) { pend = i; return; }
      if (pend && !i.total) { i = { ...i, note: [i.note, usdTxt(pend.amount) + ' in US dollars'].filter(Boolean).join(' · '), usd: pend }; pend = null; }
      out.push(i);
    });
    if (pend) out.push({ ...pend, dollars: true });
    s.items = out;
  });
  const o = m.outlook, dues = m.bills && m.bills.dueSoon || [], words = (m.payables || []).filter(x => !x.month).map(x => itemWord(x.item));
  const onBills = i => !m.local && (dues.some(x => x.item.toLowerCase() === i.item.toLowerCase()) || /^subscriptions/i.test(i.item) || words.indexOf(itemWord(i.item)) >= 0);
  const secs = p.sections.map((s, n) => {
    if (o && /^everyday/i.test(s.name)) return ''; // the daily amount on top replaces it
    const inn = /coming in/i.test(s.name), items = inn ? s.items : s.items.filter(i => i.total || !onBills(i)), moved = items.length < s.items.length;
    const list = items.filter(i => !(i.total && moved)), real = list.filter(i => !i.total); if (!real.length) return '';
    const ticks = real.filter(i => i.paid === true || i.paid === false), open = ticks.filter(i => !i.paid && !i.seen), sumOf = a => a.reduce((t, i) => t + (i.dollars ? 0 : i.amount), 0);
    return fold('sec' + n, esc(s.name || 'Plan'), peso0(sumOf(inn || !ticks.length ? real : open)), list.sort((a, b) => !!a.total - !!b.total || !!a.paid - !!b.paid).map(i => {
      const tick = i.paid !== null && i.paid !== undefined && !i.total;
      if (i.seen && !i.paid) i = { ...i, note: ['Logged ' + shortDay(i.seen), i.note].filter(Boolean).join(' · ') };
      return `<div class="item ${i.paid ? 'done' : ''}">${tick ? `<button class="check ${i.paid ? 'on' : ''}" data-tick="${m.local ? i.id : i.row}" data-item="${esc(i.item)}" aria-label="Paid">${i.paid ? ico('check') : ''}</button>` : ''}
      <div class="grow"><div class="t wrap" style="${i.total ? 'font-weight:700' : ''}">${esc(i.item)}</div>${i.when || i.note ? `<div class="s">${esc([i.when, i.note].filter(Boolean).join(' · '))}${i.usd && i.usd.row && !i.usd.fixed ? ` <button class="elink" data-ea="${EA.push({ where: 'plan', row: i.usd.row, item: i.usd.item, amount: i.usd.amount, usd: true }) - 1}">Edit dollars</button>` : ''}</div>` : ''}</div>
      ${i.total || !m.local && (!i.row || i.fixed || /^days\b/i.test(i.item)) ? `<div class="num" style="font-weight:700">${i.dollars ? usdTxt(i.amount) : peso(i.amount)}</div>` : fixable(i.dollars ? usdTxt(i.amount) : peso(i.amount), m.local ? { store: 'plan', id: i.id, item: i.item, amount: i.amount } : { where: 'plan', row: i.row, item: i.item, amount: i.amount, usd: i.dollars })}${m.local ? `<button class="muted" data-del="plan" data-id="${i.id}" aria-label="Remove">×</button>` : ''}</div>`;
    }).join(''), inn || !ticks.length ? '' : open.length ? `${open.length} of ${ticks.length} still to pay` : 'All paid', secLook(s.name || ''));
  }).join('');
  const sum = !o && p.summary.length ? fold('holds', 'If the plan holds', '', p.summary.map(s => line(esc(s.label), peso(s.amount))).join('')) : '';
  const add = m.local ? fold('addplan', 'Add to plan', '', `<input id="pItem" placeholder="Item (like Rent)"><div class="row" style="margin-top:8px"><input id="pAmt" inputmode="decimal" placeholder="Amount"><input id="pSec" placeholder="Group (optional)"></div><button class="btn" style="margin-top:10px" data-act="addPlan">Add</button>`) : '';
  return top + (secs || sum || add ? `<h2>My plans</h2><div class="card list">${secs}${sum}${add}</div>` : '');
}
// What is left on the budget's last day: money now, minus everything still to be paid by then. Money still to come in is not counted.
const itemWord = t => (String(t).toLowerCase().match(/[a-z0-9-]{3,}/g) || []).find(x => !/^(the|monthly|postpaid|one|second|charge)$/.test(x)) || '';
const planRow = (m, name) => { let f = null; (m.plan && m.plan.sections || []).forEach(s => s.items.forEach(i => { if (!f && i.paid !== null && i.paid !== undefined && i.item.toLowerCase() === String(name).toLowerCase()) f = i; })); return f; };
const loggedNow = item => LS.get('queue', []).some(q => q.kind === 'log' && q.body.bill && q.body.note.replace(/^Bill: /, '').split(' · ')[0] === item); // still on its way to the sheet
const dueDone = (m, x) => !!x.seen || loggedNow(x.item) || !!(planRow(m, x.item) || {}).paid;
function outlook(m) {
  const b = m.budget;
  if (!live(b, m.today) || !(+b.keep > 0 || b.on) || !(m.balances || []).length) return null;
  const end = b.to, endDay = +end.slice(8), cur = m.today.slice(0, 7), endMo = end.slice(0, 7), lines = [], later = [];
  const add = (n, v) => { if (v > 0.004) lines.push([n, v]); }, after = (n, v) => { if (v > 0.004) later.push([n, v]); };
  const starts = (t, a) => String(t).toLowerCase().indexOf(a.toLowerCase()) === 0;
  const credit = m.balances.filter(x => isCredit(x.account)), onCredit = t => credit.some(x => starts(t, x.account));
  const co = b.co || [], isCo = a => co.indexOf(a) >= 0, sumB = f => m.balances.filter(x => !isCredit(x.account) && f(x.account)).reduce((t, x) => t + x.balance, 0);
  const have = sumB(a => !isCo(a)), coBal = sumB(isCo); // an account that only holds company money never counts as money to spend
  const dues = !m.local && m.bills && m.bills.dueSoon || [], items = (m.plan && m.plan.sections || []).filter(x => !/coming in/i.test(x.name));
  const coming = (m.plan && m.plan.sections || []).filter(x => /coming in/i.test(x.name)).reduce((l, x) => l.concat(x.items), []).filter(i => i.paid === false);
  const who = m.fronted && m.fronted.owesYou || [];
  const ask = []; // no clear day: never taken off on a guess, Home asks when it is due
  const wholeMo = endDay === daysIn(end);
  const due = (item, text) => { // 'now' before payday, 'later' on payday or after, 'ask' when it is not clear
    const said = (S.dueOn || {})[item.toLowerCase()], d = said && said > addDays(m.today, -45) ? said : dueDay(m, { due: text });
    if (d) return d >= end ? 'later' : 'now';
    const k = dueMonth(m, text); return !k ? 'ask' : k < endMo || k === endMo && wholeMo ? 'now' : k > endMo ? 'later' : 'ask';
  };
  let monthly = 0, months = 0; const once = [], each = [], plans = [];
  for (let mo = cur; mo <= endMo; mo = addMonth(mo, 1)) {
    months++;
    billsFor(m, mo).forEach(p => {
      if (p.done || (p.month && mo !== cur && p.month !== mo)) return;
      if (/company/i.test(p.from) || isCo(p.from)) return; // the company pays this one
      const amt = Math.max(0, p.amount - (p.spent || 0));
      if (credit.some(x => x.account === p.from)) return after(p.item + ', on ' + p.from, amt); // goes on the card's next bill
      if ((!p.month || p.month === endMo) && (!p.from2 ? !wholeMo : p.from2 < endDay && p.to2 >= endDay)) { if (amt > 0.004 && !ask.some(x => x.id === p.id)) ask.push({ kind: 'pay', id: p.id, item: p.item, amount: amt }); return; }
      if (mo === endMo && !(p.month && p.month < mo)) { // an unpaid one from an earlier month is overdue, so it always counts
        if (p.from2 >= endDay) { if (p.from2 === endDay) after(p.item, amt); return; } // due on the last day: that day's pay covers it
      }
      if (p.month) once.push([p.item, amt]); else { monthly += amt; if (amt > 0.004) each.push([p.item, amt]); }
    });
  }
  credit.forEach(c => {
    const owe = Math.max(0, -c.balance), listed = dues.filter(x => starts(x.item, c.account));
    const billed = (m.payables || []).filter(p => p.month && starts(p.item, c.account)); // its bill is in Bills with its own due date, so the monthly bills above already count it
    const openB = billed.filter(p => (p.paid || []).indexOf(p.month) < 0 && !p.seen), openL = listed.filter(x => !dueDone(m, x));
    const inBills = openB.reduce((t, p) => t + Math.max(0, p.amount - (p.spent || 0)), 0);
    const now = Math.min(owe, openL.filter(x => due(x.item, x.due) === 'now').reduce((t, x) => t + x.amount, 0));
    openL.filter(x => due(x.item, x.due) === 'ask').forEach(x => ask.push({ kind: 'due', item: x.item, amount: x.amount }));
    if (!openB.length && !listed.length && !billed.some(p => p.month >= cur) && owe > 0.004) ask.push({ kind: 'card', item: c.account + ', what you owe', account: c.account, amount: owe });
    add(c.account + ' bill', now); after(c.account + ', newer spending', owe - now - inBills);
  });
  dues.forEach(x => {
    if (dueDone(m, x) || onCredit(x.item)) return;
    const w = itemWord(x.item), paidBy = coming.find(i => Math.abs(i.amount - x.amount) < 1 && i.item.toLowerCase().split(/[^a-z0-9]+/).indexOf(w) >= 0);
    if (paidBy) return; // like SSS, paid with company money that is still coming
    const when = due(x.item, x.due); if (when === 'later') return after(x.item, x.amount); if (when === 'ask') return ask.push({ kind: 'due', item: x.item, amount: x.amount });
    const n = (x.item.match(/^owed to (.+)$/i) || [])[1], p = n && who.find(y => y.person.toLowerCase() === n.trim().toLowerCase()); // what they owe you comes off what you owe them
    if (p && p.owes > 0) add(x.item + ', minus what ' + p.person + ' owes you', x.amount - p.owes); else add(x.item, x.amount);
  });
  add('Monthly bills', monthly);
  once.forEach(x => add(x[0], x[1]));
  const names = dues.map(x => x.item.toLowerCase()), words = (m.payables || []).filter(p => !p.month).map(p => itemWord(p.item));
  items.forEach(x => add(x.name || 'Plan', x.items.filter(i => i.paid === false && !i.seen && !i.total && i.amount > 0 && names.indexOf(i.item.toLowerCase()) < 0 && !/^subscriptions/i.test(i.item) && words.indexOf(itemWord(i.item)) < 0 && !onCredit(i.item)).reduce((t, i) => {
    const when = due(i.item, i.when); if (when === 'ask') ask.push({ kind: 'due', item: i.item, amount: i.amount }); return t + (when === 'now' ? i.amount : 0); }, 0)));
  if (famBudget()) { // the last month counts as a half when the budget ends around the middle of it
    const part = months > 1 ? Math.max(0.5, Math.round(endDay / daysIn(end) * 2) / 2) : 0;
    const fam = Math.max(0, famBudget() - m.month.family) + famBudget() * (Math.max(0, months - 2) + part); if (fam > 0.004) plans.push(['Family', fam]);
  }
  let normal = 0; const trip = {};
  for (let d = m.today; d <= end; d = addDays(d, 1)) { const x = b.days.find(y => d >= y.from && d <= y.to); if (x) { const k = x.name || 'Trip'; trip[k] = trip[k] || [0, 0]; trip[k][0] += x.limit; trip[k][1]++; } else normal++; }
  Object.keys(trip).forEach(k => { if (trip[k][0] > 0) plans.push([k + ', ' + trip[k][1] + ' day' + (trip[k][1] === 1 ? '' : 's'), trip[k][0]]); });
  const tripDays = Object.keys(trip).reduce((t, k) => t + trip[k][1], 0), planT = plans.reduce((t, p) => t + p[1], 0);
  const allowed = have - b.keep - (+b.hold || 0) + (+b.plus || 0);
  const billT = lines.reduce((t, l) => t + l[1], 0), left = allowed - billT; // left = what is there after savings and real bills. Trips and family are plans, so they never make it look like the money is gone
  const free = left + ((m.days[m.today] || {}).mine || 0) - m.todayRows.filter(r => everyday(r) && r.type === 'Mine' && isCo(r.account)).reduce((t, r) => t + (+r.out || 0), 0); // today's spending already left the balance
  // When the typed daily limit plus the plans need more than there is, everything is trimmed by the same share. So more money can never mean a smaller daily amount.
  const usual = +m.limit > 0 ? +m.limit : 1000, need = planT + usual * normal, share = need > 0 ? Math.max(0, Math.min(1, free / need)) : 1, tight = share < 1;
  const tripT = Object.keys(trip).reduce((t, k) => t + trip[k][0], 0);
  return { end, have, keep: +b.keep, hold: (+b.hold || 0) + coBal, coBal, plus: +b.plus || 0, allowed, lines, later, normal, free, billT, left, plans, planT, tight, bills: lines.filter(l => l[0] !== 'Monthly bills').concat(each), share, ask, perDay: Math.max(0, Math.floor(!normal ? (tripDays ? tripT / tripDays * share : 0) : tight ? usual * share : (free - planT) / normal)) };
}
// ---- budget dates (Me) ----
let BD = null; // the dates being edited; empty until something is changed
const bdNow = m => BD || (m.budget ? { from: m.budget.from, to: m.budget.to, days: (m.budget.days || []).slice(), keep: m.budget.keep || 0, hold: m.budget.hold || 0, plus: m.budget.plus || 0, co: (m.budget.co || []).slice() } : { from: m.today.slice(0, 7) + '-01', to: m.today.slice(0, 7) + '-' + daysIn(m.today), days: [], co: [] });
const num = q => Math.max(0, +$(q).value.replace(/[₱,\s]/g, '') || 0);
function savingsCard(m) {
  const b = bdNow(m);
  return `<div class="sect"><div class="label" style="margin-top:0">My savings</div><input id="bdKeep" inputmode="decimal" value="${esc(b.keep || '')}" placeholder="Like 100000">
    <div class="muted" style="font-size:13px;margin:4px 2px 0">Ipon never counts this as money you can spend.</div>
    <div class="label">Accounts with money that isn't mine</div><div class="cos">${(m.balances || []).filter(x => !isCredit(x.account)).map(x => `<button class="chip ${b.co.indexOf(x.account) >= 0 ? 'on' : ''}" data-co="${esc(x.account)}" aria-pressed="${b.co.indexOf(x.account) >= 0}">${b.co.indexOf(x.account) >= 0 ? ico('check') + ' ' : ''}${esc(x.account)}</button>`).join('')}</div>
    <div class="muted" style="font-size:13px;margin:4px 2px 0">For work, business or someone else's money. Nothing in or out of these changes what you have left to spend.</div>
    <div class="label">Other people's or work money mixed into my own accounts</div><input id="bdHold" inputmode="decimal" value="${esc(b.hold || '')}" placeholder="0">
    <div class="muted" style="font-size:13px;margin:4px 2px 0">Leave at 0 if there is none.</div>
    <button class="btn" data-act="bdSave" style="margin-top:14px">Save savings</button></div>`;
}
function budgetCard(m) {
  const b = bdNow(m);
  return `<div class="sect"><div class="row" style="gap:10px"><div style="flex:1;min-width:0"><div class="label" style="margin-top:0">Starts</div><input type="date" id="bdFrom" value="${esc(b.from)}"></div><div style="flex:1;min-width:0"><div class="label" style="margin-top:0">Ends</div><input type="date" id="bdTo" value="${esc(b.to)}"></div></div>
    <div class="label">Money coming in that you will spend (optional)</div><input id="bdPlus" inputmode="decimal" value="${esc(b.plus || '')}" placeholder="0">
    <div class="label">Days with a different limit</div>
    ${b.days.length ? b.days.map((x, i) => `<div class="mrow"><span>${esc(x.name || 'Trip')}, ${esc(shortDay(x.from))} to ${esc(shortDay(x.to))}</span><span><button class="num amtfix" data-bded="${i}">${peso(x.limit)} a day<em>Edit</em></button> <button class="muted" data-bdrm="${i}" aria-label="Remove" style="padding:6px 8px">×</button></span></div>`).join('') : '<div class="muted" style="font-size:13px">None. Add one for a trip.</div>'}
    <details class="spent"><summary>Add a trip</summary><input id="bdName" placeholder="Like Manila" style="margin-top:8px">
      <div class="row" style="gap:10px"><div style="flex:1;min-width:0"><div class="label">First day</div><input type="date" id="bdA"></div><div style="flex:1;min-width:0"><div class="label">Last day</div><input type="date" id="bdB"></div></div>
      <div class="label">Limit a day</div><input id="bdLim" inputmode="decimal" placeholder="Like 4000"><button class="btn ghost" data-act="bdAdd" style="margin-top:10px">Add and save trip</button></details>
    <button class="btn" data-act="bdSave" style="margin-top:14px">Save budget dates</button></div>`;
}
function saveBudget(m) { // sends dates, trips and the savings to keep
  const from = $('#bdFrom').value, to = $('#bdTo').value;
  if (!from || !to || to < from) { toast('Check the start and end dates'); return false; }
  if (daysBetween(from, to) > 93) { toast('Keep it to 3 months or less'); return false; }
  // a trip typed into "Add a trip" goes in too, whichever save button was tapped (Wei filled it in and tapped Save budget dates)
  const ta = $('#bdA'), tb = $('#bdB'), tl = $('#bdLim'), tlim = tl ? +String(tl.value).replace(/[₱,\s]/g, '') : 0;
  if (ta && ta.value && tb && tb.value && tlim > 0) {
    if (tb.value < ta.value) { toast('Check the trip: the last day is before the first'); return false; }
    BD = bdNow(m); BD.days.push({ name: $('#bdName').value.trim(), from: ta.value, to: tb.value, limit: tlim });
    ['#bdName', '#bdA', '#bdB', '#bdLim'].forEach(x => { $(x).value = ''; });
  }
  const body = { action: 'set_budget', from, to, days: bdNow(m).days, co: bdNow(m).co, keep: num('#bdKeep'), hold: num('#bdHold'), plus: num('#bdPlus') }; BD = null;
  if (m.local) { S.budget = { from, to, days: body.days, co: body.co, keep: body.keep, hold: body.hold, plus: body.plus, on: !!(S.budget && S.budget.on) }; saveSettings(); } else enqueue('budget', body);
  return true;
}
// ---- bills: what you pay each month ----
let BT = 'pay', BM = null, PF = null; // which half, which month, the bill being added or edited
function applyPay(list, acts) {
  let l = list.map(p => ({ ...p, paid: (p.paid || []).slice() }));
  acts.forEach(b => {
    const p = l.find(x => x.id === b.id);
    if (b.action === 'pay_month') { if (p) { p.amts = { ...(p.amts || {}) }; if (b.amount > 0) p.amts[b.month] = b.amount; else delete p.amts[b.month]; } }
    else if (b.action === 'pay_del') l = l.filter(x => x.id !== b.id);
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
    const own = !p.month && (p.amts || {})[month];
    return { ...p, amount: own || p.amount, usual: own ? p.amount : 0, from2: from, to2: to, seen, done, state };
  }).sort((a, b) => (a.from2 || 99) - (b.from2 || 99) || b.amount - a.amount);
}
const payWhen = (p, month) => !p.from2 ? (p.month ? 'One time' : 'Any day') : shortDay((p.month || month) + '-' + String(p.from2).padStart(2, '0')) + (p.to2 > p.from2 ? ' to ' + p.to2 : '');
const payState = p => p.seen ? 'Charged ' + shortDay(p.seen) : p.done ? 'Paid' : p.spent > 0 ? peso(p.spent) + ' spent so far' : p.state === 'late' ? 'Not seen yet, check it' : p.state === 'now' ? (p.to2 > p.from2 ? 'Due around now' : 'Due today') : p.state === 'soon' ? 'Coming up' : '';
const MON = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec';
const dueDay = (m, x) => { // '' when the sheet has no clear day
  const t = String(x.due || ''), a = t.match(new RegExp('\\b(\\d{1,2}) +(' + MON + ')', 'i')), b = t.match(new RegExp('\\b(' + MON + ')[a-z]*\\.? +(\\d{1,2})(?!\\d)', 'i')), e = t.match(new RegExp('\\bend of +(' + MON + ')', 'i')), yr = (t.match(/\b20\d\d\b/) || [])[0];
  const mo = e ? e[1] : a ? a[2] : b ? b[1] : ''; if (!mo) return '';
  const at = y => { const k = y + '-' + String(MON.split('|').indexOf(mo.toLowerCase()) + 1).padStart(2, '0'); return k + '-' + String(e ? daysIn(k + '-01') : a ? +a[1] : +b[2]).padStart(2, '0'); };
  const now = +m.today.slice(0, 4), one = at(yr || now);
  return !yr && one < addDays(m.today, -180) ? at(now + 1) : one; // "Jan 20" read in December is next month, not last January
};
const dueMonth = (m, text) => { // only a month, like "December" or "Jan 2027"
  const x = String(text || '').trim().match(new RegExp('^(?:in |by |this )?(' + MON + ')[a-z]*\\.?(?: +(20\\d\\d))?$', 'i')); if (!x) return '';
  const now = +m.today.slice(0, 4), at = y => y + '-' + String(MON.split('|').indexOf(x[1].toLowerCase()) + 1).padStart(2, '0'), one = at(x[2] || now);
  return !x[2] && one + '-28' < addDays(m.today, -180) ? at(now + 1) : one;
};
const nth = n => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
let ASK = [];
function askDueCard(m) {
  ASK = m.outlook && m.outlook.ask || []; if (!ASK.length) return '';
  return `<div class="card rf"><b>When are these due?</b><p class="note" style="margin:4px 0 4px">Ipon isn't sure, so nothing is taken off your spending power yet.</p>
  ${ASK.slice(0, 4).map((x, i) => `<div class="balck"><span class="grow"><b>${esc(x.item)}</b><small class="num">${peso(x.amount)}</small></span><button class="chip small on" data-askdue="${i}">Set the day</button></div>`).join('')}${ASK.length > 4 ? `<p class="note" style="margin:4px 0 0">${ASK.length - 4} more after these.</p>` : ''}</div>`;
}
function askDue(m, x) {
  const p = x.kind === 'pay' && (m.payables || []).find(y => y.id === x.id);
  askFix({ title: 'When is it due?', note: `${x.item}, ${peso(x.amount)}. ${p && !p.month ? 'Pick the next day it is due. Ipon will use that day every month.' : 'If it is due before ' + shortDay(m.outlook.end) + ', it comes off your spending power.'}`, save: 'Save the day',
    fields: [{ id: 'day', label: 'Due on', type: 'date', value: m.today }], check: v => /^\d{4}-\d{2}-\d{2}$/.test(v.day) ? '' : 'Pick a day first.',
    done: async v => {
      const day = nth(+v.day.slice(8)), month = v.day.slice(0, 7);
      if (p && !p.month) for (let k = m.today.slice(0, 7); k < month; k = addMonth(k, 1)) if (p.paid.indexOf(k) < 0) await payDo(m, { action: 'pay_tick', id: p.id, month: k, paid: true }); // the next one is in a later month, so nothing is due before it
      if (p) await payDo(m, { action: 'pay_save', id: p.id, item: p.item, amount: p.amount, day, month: p.month ? month : '', from: p.from || '' });
      else if (x.kind === 'card') await payDo(m, { action: 'pay_save', id: uid(), item: x.account + ', ' + monthName(month) + ' bill', amount: x.amount, day, month, from: '' });
      else { S.dueOn = { ...(S.dueOn || {}), [x.item.toLowerCase()]: v.day }; saveSettings(); }
      toast('Saved'); render(true);
    } });
}
const r2 = n => Math.round(n * 100) / 100;
function netDue(m, x) { // "Owed to Pat" minus what Pat owes you
  const n = (String(x.item).match(/^owed to (.+)$/i) || [])[1], p = n && !m.local && (m.fronted && m.fronted.owesYou || []).find(y => y.person.toLowerCase() === n.trim().toLowerCase());
  return p && p.owes > 0.004 && p.owes < x.amount ? { amount: r2(x.amount - p.owes), off: r2(p.owes), person: p.person } : { amount: x.amount, off: 0, person: '' };
}
const dayOpts = v => { // one day per bill. An older range like "11th to 15th" stays until a day is picked
  const t = String(v || '').trim(), end = /month ?end|end of/i.test(t), n = /^\d{1,2}(st|nd|rd|th)?$/i.test(t) ? parseInt(t, 10) : 0, l = [['', "I'm not sure yet"]];
  if (t && !end && !(n > 0 && n < 32)) l.push([t, t]);
  for (let i = 1; i < 32; i++) l.push([nth(i), nth(i)]); l.push(['Month end', 'Last day of the month']);
  const on = end ? 'Month end' : n > 0 && n < 32 ? nth(n) : t; return l.map(o => `<option value="${esc(o[0])}" ${o[0] === on ? 'selected' : ''}>${esc(o[1])}</option>`).join('');
};
function payForm(m) {
  if (PF.due) return `<h2>${esc(PF.item)}</h2><div class="card"><div class="label" style="margin-top:0">How much in total</div><input id="bAmt" inputmode="decimal" value="${esc(PF.amount || '')}" placeholder="0">
    <button class="btn" style="margin-top:14px" data-act="dueSave">Save amount</button><div style="height:8px"></div><button class="btn ghost" data-act="payCancel">Cancel</button></div>`;
  const f = PF, opt = [['', 'Any account']].concat(m.lists.accounts.map(a => [a, a]), [['Company money', 'Company money']]);
  if (f.from && !opt.some(o => o[0] === f.from)) opt.push([f.from, f.from]);
  return `<h2>${f.isNew ? 'Add a bill' : 'Edit bill'}</h2><div class="card">
    <div class="label" style="margin-top:0">What is it</div><input id="bItem" value="${esc(f.item)}" placeholder="Like Netflix">
    <div class="label">How much</div><input id="bAmt" inputmode="decimal" value="${esc(f.amount || '')}" placeholder="0">
    ${f.isNew || f.month ? '' : `<div class="label">Use this amount for</div><select id="bScope"><option value="month">${esc(monthName(BM))} only</option><option value="all">Every month</option></select>
    <div class="muted" style="font-size:13px;margin:4px 2px 0">Usually ${peso(f.usual)}. Pick “only” for a discount or a one-time change.</div>`}
    <div class="label">What day it charges</div><select id="bDay">${dayOpts(f.day)}</select>
    <div class="label">How often</div><select id="bRep"><option value="">Every month</option><option value="${esc(f.month || BM)}" ${f.month ? 'selected' : ''}>Only in ${esc(monthName(f.month || BM))}</option></select>
    <div class="label">Pay from</div><select id="bFrom">${opt.map(o => `<option value="${esc(o[0])}" ${o[0] === f.from ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select>
    <button class="btn" style="margin-top:14px" data-act="paySave">Save bill</button>
    <div style="height:8px"></div><button class="btn ghost" data-act="payCancel">Cancel</button>
    ${f.isNew ? '' : `<div style="height:8px"></div><button class="btn ghost danger" data-act="payDel">Remove this bill</button>`}</div>`;
}
const payBox = (done, attr, off) => `<button class="check ${done ? 'on' : ''}" ${attr} ${off ? 'disabled' : ''} aria-label="Paid">${done ? ico('check') : ''}</button>`;
const payRow = (done, bx, name, when, red, amt, ed) => `<div class="item ${done ? 'done' : ''}">${bx}${name}${when ? `<div class="s" ${red ? 'style="color:var(--bad)"' : ''}>${esc(when)}</div>` : ''}${ed ? '<div class="elink">Edit</div>' : ''}</${name.startsWith('<button') ? 'button' : 'div'}><div class="num" style="font-weight:650">${peso(amt)}</div></div>`;
function payRows(m, mo) { // every bill of the month, for the Bills screen and the shared picture
  const due = !m.local && mo === m.today.slice(0, 7) && m.bills && m.bills.dueSoon || [];
  // one-time dues join the same list; a monthly bill ticked because the due covers it is not shown twice
  const l = billsFor(m, mo).filter(p => !(p.done && due.some(x => itemWord(x.item) === itemWord(p.item) && Math.abs(x.amount - p.amount) < 1)));
  const rows = due.map(x => { const pr = planRow(m, x.item), dn = dueDone(m, x), d = dueDay(m, x), n = dn ? { amount: x.amount } : netDue(m, x);
    return { item: x.item, amt: n.amount, off: n.off ? n.person : '', done: dn, g: d && d <= addDays(m.today, 3) ? 'now' : 'later', day: d || '9', left: n.amount, html: payRow(dn, payBox(dn, pr ? `data-tick="${pr.row}" data-item="${esc(pr.item)}"` : `data-due="${esc(x.item)}"`, dn && (x.seen || !pr)), `<button class="grow paybtn" data-dueedit="${esc(x.item)}"><div class="t wrap">${esc(x.item)}</div>`, x.seen ? 'Paid ' + shortDay(x.seen) : n.off ? `${peso(x.amount)}, minus the ${peso(n.off)} ${n.person} owes you` : x.due || '', false, n.amount, true) }; })
    .concat(l.map(p => ({ item: p.item, amt: p.amount, loan: isLoanBill(p), done: p.done, g: p.state ? 'now' : p.month && !p.from2 && !isLoanBill(p) ? 'buy' : 'later', day: p.from2 ? mo + '-' + String(p.from2).padStart(2, '0') : '9', left: Math.max(0, p.amount - (p.spent || 0)), html: payRow(p.done, payBox(p.done, `data-pay="${esc(p.id)}" data-on="${p.done ? 1 : ''}"`, p.seen), `<button class="grow paybtn" data-payedit="${esc(p.id)}"><div class="t">${esc(p.item)}</div>`,
      p.seen ? 'Paid ' + shortDay(p.seen) : p.done ? '' : [p.month && !p.from2 ? '' : payWhen(p, mo), p.spent > 0 ? peso(p.spent) + ' spent so far' : p.state === 'late' && p.from2 ? 'not logged yet' : '', p.usual ? 'usually ' + peso(p.usual) : '', /company/i.test(p.from) ? 'company pays' : ''].filter(Boolean).join(', '), !p.done && p.state === 'late' && p.from2, p.amount, true) })));
  return rows;
}
function viewPay(m) {
  const cur = m.today.slice(0, 7); if (!BM || BM < cur) BM = cur;
  if (PF) return payForm(m);
  if (!m.payables) return `<div class="card muted">Your bills show here once the sheet has synced.</div>`;
  const rows = payRows(m, BM);
  const far = (m.payables || []).filter(p => loanOpen(p) && p.month > BM); // a debt due in a later month must not disappear from view
  rows.sort((a, b) => a.day.localeCompare(b.day));
  const open = rows.filter(r => !r.done), paid = rows.filter(r => r.done), sum = a => a.reduce((t, r) => t + r.left, 0);
  const group = (k, title, hue) => { const a = open.filter(r => r.g === k); return a.length ? `<section class="card list tint c-${hue}"><div class="ghead"><h2>${title}</h2><b class="num">${peso0(sum(a))}</b></div>${a.map(r => r.html).join('')}</section>` : ''; };
  return `<div class="row" style="margin:4px 0 12px"><button class="chip" data-bm="-1" aria-label="Earlier month" ${BM <= cur ? 'disabled style="opacity:.35"' : ''}>‹</button>
    <b style="font-size:18px">${esc(monthName(BM))}</b><button class="chip" data-bm="1" aria-label="Next month">›</button></div>
  <div class="total"><div class="muted">Still to pay</div><div class="big num">${peso0(sum(open))}</div></div>
  ${group('now', 'Pay now', 'red')}${group('later', BM === cur ? 'Later' : 'Monthly bills', 'blue')}${group('buy', 'To buy', 'purple')}
  ${open.length || far.length ? '' : `<div class="card muted">${rows.length ? 'All paid for this month.' : 'No bills yet.'}</div>`}
  ${paid.length ? `<div class="card list tint c-green">${fold('paid', 'Already paid', String(paid.length), paid.map(r => r.html).join(''), '', ['green', ico('check')])}</div>` : ''}
  ${far.length ? `<section class="card list tint c-blue"><div class="ghead"><h2>Borrowed, due later</h2><b class="num">${peso0(far.reduce((t, p) => t + p.amount, 0))}</b></div>${far.map(p => payRow(false, payBox(false, `data-loan="${esc(p.id)}"`), `<button class="grow paybtn" data-payedit="${esc(p.id)}"><div class="t">${esc(p.item)}</div>`, shortDay(loanDate(p) || p.month + '-01'), false, p.amount, true)).join('')}</section>` : ''}
  <button class="btn ghost" data-act="payNew">Add a bill</button>
  <button class="btn ghost" style="margin-top:8px" data-act="borrow">I borrowed money</button>
  <p class="note">Tap the box when you pay one. Tap Edit to change the amount.</p>`;
}
// ---- paying a bill: ticking it asks for the details and logs it ----
const PAYCAT = [[/carpenter|karpintero|plumber|tubero|electrician|\bhandyman\b|\bmason\b|\bpintor\b|house\s*paint|home\s*improvement|(?:house|home|roof|aircon|bahay)\s*repair|renovat|\bhardware\b|\bsemento\b|\bcement\b|plywood|\byero\b|aircon\s*clean/i, 'Home & repairs'], [/^owed to|utang|\bloan\b/i, 'Utang / loan payment'], [/netflix|hbo|apple|adobe|coursera|canva|claude|google|spotify|youtube|shield/i, 'Subscriptions'], [/globe|smart|wifi|internet|phone|load/i, 'Phone & internet'], [/gym|fitness|coach|rod\b|pilates/i, 'Gym & fitness'], [/injection|medicine|doctor|dentist|dental/i, 'Health'],
  [/\bsss\b|pag-?ibig|philhealth|tax|\bbir\b/i, 'Government & tax'], [/dog|pooch|jooly|vet\b|groom/i, 'Dogs'], [/ticket|flight|hotel|airbnb/i, 'Fun & travel'], [/matcha|milk|coffee/i, 'Groceries & stores'], [/gift|christmas|raffle|tita|lechon|new year/i, 'Gifts & occasions']];
function payCat(m, item, sec, from) {
  const has = c => m.lists.categories.find(x => x.toLowerCase() === c.toLowerCase());
  if (/company/i.test(from || '') && has(JOB)) return has(JOB);
  const hit = PAYCAT.find(p => p[0].test(item)) || PAYCAT.find(p => p[0].test(sec || '')); return hit && has(hit[1]) || has('Bills & utilities') || '';
}
const BILLWORD = /^(bill|bills|owed|payment|monthly|card|credit|loan|utang|the|and|for|from|with)$/;
function sameBill(r, item, cat) { // the entry names the bill, or is your own spending in the bill's category
  const words = t => String(t || '').toLowerCase().split(/[^a-z0-9ñ]+/).filter(w => w.length > 2 && !BILLWORD.test(w));
  const seen = words([r.what || r.description, r.note, r.who].join(' '));
  return words(item).some(w => seen.indexOf(w) >= 0) || (r.type === 'Mine' && !!cat && r.category === cat);
}
function alreadyLogged(m, amount, item, cat) { // the same bill at about the same amount in the last 10 days, so it isn't counted twice
  const h = LS.get('hist', {}), all = m.todayRows.concat(...Object.keys(h).map(k => h[k].rows || []));
  return all.find(r => +r.out > 0 && Math.abs(r.out - amount) <= amount * 0.02 && r.date >= addDays(m.today, -10) && !/^Bill: /.test(r.note || '') && sameBill(r, item, cat));
}
function payLoan(m, p) { // paying back what you borrowed, all of it or a part
  const who = p.item.slice(LOANBILL.length);
  askPay(m, { item: p.item, amount: p.amount, from: p.from, loan: who, done: () => payDo(m, { action: 'pay_tick', id: p.id, month: p.month, paid: true }),
    part: left => payDo(m, { action: 'pay_save', id: p.id, item: p.item, amount: left, day: p.day, month: p.month, from: p.from || '' }) });
}
function askPay(m, it) { // it: item, amount, from, sec, done() ticks it; done is empty when the log itself is the tick
  const old = document.getElementById('paySheet'); if (old) old.remove();
  const card = !it.loan && m.lists.accounts.find(a => isCredit(a) && it.item.toLowerCase().indexOf(a.toLowerCase()) === 0 && /bill/i.test(it.item)); // paying a card moves money, it isn't new spending
  const net = netDue(m, it), plan = r2(Math.max(0, net.amount));
  const accts = m.lists.accounts.filter(a => a !== card), used = (S.payAcct || {})[it.item], from = String(it.from || '').toLowerCase();
  const named = accts.filter(a => from.indexOf(a.toLowerCase()) >= 0).sort((a, b) => from.indexOf(a.toLowerCase()) - from.indexOf(b.toLowerCase()))[0];
  const acct = accts.indexOf(used) >= 0 ? used : named || startAcct(m, accts);
  const cats = m.lists.categories.filter(c => !NOT_SPEND.test(c)), cat = payCat(m, it.item, it.sec, it.from), dup = alreadyLogged(m, plan, it.item, cat);
  const days = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => addDays(m.today, -i)), dayName = (d, i) => i === 0 ? 'Today' : i === 1 ? 'Yesterday' : niceDate(d);
  const pick = (id, label, opts, cur) => `<label class="pick"><span>${label}</span><b>${esc((opts.find(o => o[0] === cur) || ['', 'Pick one'])[1])}</b><select id="${id}">${opts.map(o => `<option value="${esc(o[0])}" ${o[0] === cur ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select></label>`;
  const d = document.createElement('dialog'); d.id = 'paySheet'; d.setAttribute('aria-labelledby', 'pyTitle');
  d.innerHTML = `<div class="row"><h2 id="pyTitle">${esc(it.loan ? 'Pay ' + it.loan + ' back' : it.item)}</h2><button class="chip small" data-py="x">Cancel</button></div>
    ${dup ? `<div class="dupe">You already logged “${esc(remark(dup) || dup.what || dup.description || dup.category)}”, ${peso(dup.out)} from ${esc(dup.account)}, ${esc(shortDay(dup.date))}. If that was this bill, ${it.done ? 'tap “Just tick it”' : 'tap Cancel'} so it isn't counted twice.</div>` : ''}
    <label class="label" for="pyAmt">How much did you pay?</label><input id="pyAmt" class="payamt num" inputmode="decimal" value="${esc(plan || '')}" autocomplete="off">
    <div class="muted" id="pyHint">${it.loan ? 'All of it, or just a part. It is not counted as spending.' : net.off ? `${peso(it.amount)}, minus the ${peso(net.off)} ${esc(net.person)} owes you. Saving this clears both.` : ''}</div>
    <div class="picks">${pick('pyAcct', 'Paid from', accts.map(a => [a, a]), acct)}${pick('pyDate', 'When', days.map((x, i) => [x, dayName(x, i)]), m.today)}${card || it.loan ? '' : pick('pyCat', 'Category', [['', 'Pick one']].concat(cats.concat(cat && cats.indexOf(cat) < 0 ? [cat] : []).map(c => [c, c])), cat)}</div>
    <textarea id="pyNote" class="notes" rows="1" maxlength="120" placeholder="Remarks (optional)"></textarea>
    <button class="btn" data-py="log">Save and log it</button>
    ${it.done ? `<button class="btn ghost" data-py="tick">Just tick it, I already logged it</button>` : ''}`;
  const close = () => { d.close(); d.remove(); };
  const amtOf = () => Math.round((+$('#pyAmt', d).value.replace(/[₱,\s]/g, '') || 0) * 100) / 100;
  d.onchange = e => { if (e.target.tagName === 'SELECT') e.target.parentNode.querySelector('b').textContent = e.target.selectedOptions[0].textContent; };
  d.oninput = e => { if (e.target.id === 'pyAmt') { const a = amtOf(); $('#pyHint', d).textContent = it.loan ? (a > 0 && r2(plan - a) > 0.004 ? `You will still owe ${it.loan} ${peso(r2(plan - a))}.` : a > plan ? `${peso(r2(a - plan))} more than you owe.` : '') : a > 0 && a < plan * 0.95 ? `${peso(plan - a)} less than planned. It will still be ticked as fully paid.` : a > plan * 1.05 ? `${peso(a - plan)} more than planned.` : ''; } };
  d.onclick = async e => {
    if (e.target === d) return close(); // a tap outside
    const b = e.target.closest('[data-py]'); if (!b) return;
    if (b.dataset.py === 'x') return close();
    if (b.dataset.py === 'tick') { close(); it.done(); return toast('Ticked ' + it.item); }
    const out = amtOf(); if (!(out > 0)) { $('#pyHint', d).textContent = 'Type how much you paid first.'; return $('#pyAmt', d).focus(); }
    const note = $('#pyNote', d).value.trim(), account = $('#pyAcct', d).value, date = $('#pyDate', d).value, category = card || it.loan ? '' : $('#pyCat', d).value;
    b.disabled = true; close(); ding();
    S.payAcct = { ...(S.payAcct || {}), [it.item]: account }; saveSettings();
    if (it.loan) {
      await commitEntry({ date, account, description: 'Paid back ' + it.loan, out, type: 'Transfer', note });
      const left = r2(plan - out); gainXp(1); if (left > 0.004) it.part(left); else it.done();
      return toast(left > 0.004 ? `Logged. You still owe ${it.loan} ${peso(left)}` : `Logged. You and ${it.loan} are settled`);
    }
    await commitEntry({ date, account, description: it.item, out: r2(out + net.off), category, type: card ? 'Transfer' : 'Mine', who: card || '', note: 'Bill: ' + it.item + (note ? ' · ' + note : ''), bill: true });
    if (net.off) await commitEntry({ date, account, description: 'Paid back by ' + net.person, in: net.off, category: 'Payback', type: 'Payback', who: net.person, note: 'Taken off what I owed' }); // both sides settle, and the account moves by what was really sent
    gainXp(1); if (it.done) it.done(); else render(true);
    toast('Logged ' + peso(out) + ' and ticked it');
  };
  document.body.appendChild(d); d.showModal(); $('#pyTitle', d).tabIndex = -1; $('#pyTitle', d).focus();
  fitSheet(d);
}
// What one person still owes, item by item, so only what is still unpaid is listed (a partly paid charge shows what is left of it).
// A payback clears the charge it was for: same remark first, then the same amount. Anything left over clears the oldest charges.
const refOf = c => c.opening ? 'Owed from before' : c.note || 'Utang from ' + shortDay(c.date); // the words that tie a payback to what it paid for
function oweLeft(x) {
  const byDate = (a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0, key = t => String(t || '').trim().toLowerCase();
  const old = x.items.slice().reverse().sort(byDate); // items come newest first; same-day ones keep the sheet's order
  const charges = (x.opening > 0 ? [{ date: x.since, what: 'Owed from before', note: x.note, amount: x.opening, opening: true }] : []).concat(old.filter(i => i.amount > 0)).map(c => ({ ...c, left: c.amount }));
  const pays = old.filter(i => i.amount < 0).map(i => ({ date: i.date, note: key(i.note), rest: -i.amount }));
  const use = (p, c) => { const v = Math.min(p.rest, c.left); p.rest = r2(p.rest - v); c.left = r2(c.left - v); };
  const before = (p, c) => c.opening || c.date <= p.date;
  pays.forEach(p => { if (!p.note) return; const l = charges.filter(c => key(refOf(c)) === p.note && before(p, c)), same = l.find(c => Math.abs(c.left - p.rest) < 0.01); if (same) use(p, same); l.forEach(c => use(p, c)); });
  pays.forEach(p => { const c = p.rest > 0 && charges.find(c => before(p, c) && Math.abs(c.left - p.rest) < 0.01); if (c) use(p, c); });
  pays.forEach(p => charges.forEach(c => use(p, c)));
  return charges.filter(c => c.left > 0.004);
}
let OWE = []; // the utang lines on screen, so a tap knows which one to open
function oweBreakdown(x, off) {
  const left = oweLeft(x), sum = left.reduce((t, c) => t + c.left, 0), paid = x.items.filter(i => i.amount < 0).slice(0, 10);
  const row = (c, v, sub) => { const k = OWE.push({ ...c, person: x.person, type: c.amount < 0 ? 'Payback' : 'Fronted' }) - 1; return `<button class="oweline" data-oi="${k}"><span class="grow">${esc(c.what)}${sub ? `<small>${esc(sub)}</small>` : ''}</span><b class="num">${v}</b><em>Edit</em></button>`; };
  return left.map(c => row(c, peso(c.left), [c.opening ? '' : shortDay(c.date), c.note && c.note !== c.what ? c.note : '', c.left < c.amount ? peso(c.left) + ' of ' + peso(c.amount) + ' left' : ''].filter(Boolean).join(' · '))).join('') + line('<strong>Still owes you</strong>', peso(x.owes))
    + (Math.abs(sum - x.owes) > 1 ? `<div class="muted" style="font-size:13px;padding-top:6px">Some entries are older or typed in the sheet by hand, so they are not listed here.</div>` : '')
    + (off ? `<div class="muted" style="font-size:13px;padding-top:6px">Already taken off what you owe ${esc(x.person)} in To pay.</div>` : '')
    + `<div class="owebtns"><button class="chip small" data-paid="${esc(x.person)}">Paid me back</button><button class="chip small" data-more="${esc(x.person)}">Owes me more</button><button class="chip small" data-face="${esc(x.person)}">Change avatar</button></div>`
    + (paid.length ? `<details class="mfold" data-d="pb-${esc(x.person)}"><summary class="mrow"><span>What ${esc(x.person)} already paid</span></summary><div class="inner">${paid.map(c => row(c, peso(-c.amount), [shortDay(c.date), c.note && c.note !== c.what ? c.note : ''].filter(Boolean).join(' · '))).join('')}</div></details>` : '');
}
function askOpening(x) { // what they owed before the app started counting: one number in the sheet
  const old = document.getElementById('paySheet'); if (old) old.remove();
  const d = document.createElement('dialog'); d.id = 'paySheet'; d.setAttribute('aria-labelledby', 'psTitle');
  d.innerHTML = `<div class="row"><h2 id="psTitle">Fix ${esc(x.person)}'s older debt</h2><button class="chip small" data-ps="x">Cancel</button></div>
    <label class="label" for="psAmt">Owed before Ipon started counting</label><input id="psAmt" class="payamt num" inputmode="decimal" autocomplete="off" value="${esc(x.amount)}">
    <div class="muted" id="psHint" style="font-size:13px;min-height:18px;margin:5px 4px 0" aria-live="polite">The full amount, before anything they paid back.</div><button class="btn" data-ps="save">Save</button>`;
  d.onclick = async e => {
    const b = e.target.closest('[data-ps]'); if (e.target !== d && !b) return;
    if (e.target === d || b.dataset.ps === 'x') { d.close(); d.remove(); return; }
    const t = $('#psAmt', d).value.replace(/[₱,\s]/g, ''), v = r2(+t); if (t === '' || !(v >= 0)) { $('#psHint', d).textContent = 'Type a number, or 0 to clear it.'; return; }
    d.close(); d.remove();
    if (S.mode === 'sheet') enqueue('person', { action: 'set_opening', person: x.person, amount: v });
    else { for (const o of await dbAll('owed')) if (o.person.toLowerCase() === x.person.toLowerCase()) await dbDel('owed', o.id); if (v) await dbPut('owed', { id: uid(), person: x.person, owes: v, note: x.note || '' }); }
    toast('Updated'); render(true);
  };
  document.body.appendChild(d); d.showModal(); $('#psAmt', d).focus(); fitSheet(d);
}
function fitSheet(d) { // iPhone: the form always sits between the top of the screen and the keyboard, and scrolls inside itself
  const vv = window.visualViewport; if (!vv) return;
  const fit = () => {
    if (!d.isConnected) { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); return; }
    const up = innerHeight - vv.height > 120;
    d.classList.toggle('kb', up); d.style.marginBottom = (up ? Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)) : 0) + 'px'; d.style.maxHeight = up ? Math.round(vv.height - 8) + 'px' : '';
  };
  const show = () => { const a = document.activeElement; if (!d.classList.contains('kb') || !a || a === d || !d.contains(a)) return; const x = a.getBoundingClientRect(), y = d.getBoundingClientRect(); if (x.top < y.top + 64) d.scrollTop -= y.top + 64 - x.top; else if (x.bottom > y.bottom - 84) d.scrollTop += x.bottom - y.bottom + 84; };
  vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); vv.addEventListener('resize', show); d.addEventListener('focusin', () => setTimeout(show, 50)); fit();
}
function newPerson(m, done, left) { // just a name and a face, from the Log screen
  const old = document.getElementById('paySheet'); if (old) old.remove();
  const d = document.createElement('dialog'); d.id = 'paySheet'; d.setAttribute('aria-labelledby', 'psTitle');
  d.innerHTML = `<div class="row"><h2 id="psTitle">Add a person</h2><button class="chip small" data-ps="x">Cancel</button></div>
    <label class="label" for="psName">Name</label><input id="psName" maxlength="40" autocomplete="off" autocapitalize="words" placeholder="Like Tita Baby">
    <div class="label">Avatar (optional)</div><div class="faces strip">${faceGrid('')}</div>
    <div class="muted" id="psHint" style="font-size:13px;min-height:18px;margin:5px 4px 0" aria-live="polite"></div><button class="btn" data-ps="save">Add</button>`;
  d.onclick = async e => {
    const f = e.target.closest('[data-fp]'), b = e.target.closest('[data-ps]');
    if (f) { const on = !f.classList.contains('on'); d.querySelectorAll('[data-fp]').forEach(x => { const y = x === f && on; x.classList.toggle('on', y); x.setAttribute('aria-pressed', y); }); return; }
    if (e.target === d || (b && b.dataset.ps === 'x')) { d.close(); d.remove(); if (left) left(); return; }
    if (!b) return;
    const typed = $('#psName', d).value.replace(/[=*?~<>"]/g, '').replace(/\s+/g, ' ').replace(/^[ +@-]+/, '').trim(), have = m.lists.people.find(x => x.toLowerCase() === typed.toLowerCase()), name = have || typed;
    if (!name || /^(total|person)$/i.test(name)) { $('#psHint', d).textContent = 'Type their name first.'; return $('#psName', d).focus(); }
    const fp = d.querySelector('[data-fp].on'); if (fp) setFace(name, fp.dataset.fp);
    d.close(); d.remove();
    if (!have) { if (S.mode === 'sheet') enqueue('person', { action: 'add_person', cid: uid(), name, amount: 0, note: '' }); else { S.lists = { ...S.lists, people: S.lists.people.concat(name) }; saveSettings(); } }
    toast(have ? name + ' is already on your list' : name + ' added'); done(name);
  };
  if (left) d.oncancel = () => setTimeout(() => { d.remove(); left(); });
  document.body.appendChild(d); d.showModal(); $('#psName', d).focus();
  fitSheet(d);
}
// ---- "Not sure how to log this?": pick what happened in plain words, answer one question at a time, and it becomes normal entries ----
let G = null; // the answers so far
const GKIND = [['split', ico('receipt'), 'I paid, and some of it is for other people', 'A shared dinner, or something you bought for someone'], ['back', ico('back'), 'Someone paid me back', 'All or part of what they owe you'], ['refund', ico('refund'), 'I got a refund', 'A return, an exchange or a cancelled order'], ['borrow', ico('loan'), 'I borrowed money', 'Someone lent me money and I will pay it back']];
const GSTEPS = { split: ['total', 'what', 'who', 'parts', 'back', 'sum'], back: ['who', 'what', 'amt', 'short', 'extra', 'left', 'sum'], refund: ['landed', 'for', 'amt', 'extra', 'sum'], arrived: ['acct', 'amt', 'rest', 'extra', 'sum'], borrow: ['who', 'amt', 'by', 'sum'] };
const pnum = v => { const n = +String(v === undefined || v === null ? '' : v).replace(/[₱,\s]/g, ''); return n > 0 && isFinite(n) ? r2(n) : 0; };
function evenParts(total, n, me) { // everyone the same; the odd centavos stay with you, or with the last person
  const c = Math.round(total * 100), k = n + (me ? 1 : 0), each = Math.floor(c / k), out = Array(n).fill(each);
  if (!me) out[n - 1] = c - each * (n - 1);
  return out.map(x => x / 100);
}
function guidePlan(g, owed) { // answers -> the entries to log, in plain words too. Adds up exactly or says why not.
  const rows = [], say = [], base = { date: g.date, note: g.note || '' }, old = [];
  const put = r => rows.push({ in: '', out: '', who: '', ...base, ...r });
  if (g.k === 'split') {
    const total = pnum(g.total), parts = g.ppl.map(p => pnum(g.part[p])), others = r2(parts.reduce((a, b) => a + b, 0)), mine = r2(total - others), what = g.note || g.cat;
    if (!(total > 0)) return { err: 'Type the total first.' };
    const zero = g.ppl.find((p, i) => !parts[i]); if (zero) return { err: `Type ${zero}'s part.` };
    if (mine < -0.004) return { err: `The parts are ${peso(-mine)} more than the total.` };
    if (!g.me && mine > 0.004) return { err: `${peso(mine)} is not given to anyone yet.` };
    if (mine > 0.004) { put({ account: g.acct, description: g.cat, out: mine, category: g.cat, type: 'Mine' }); say.push(['Your share', mine]); }
    g.ppl.forEach((p, i) => {
      const how = g.how[p] || 'owes';
      if (how === 'treat') { put({ account: g.acct, description: g.cat, out: parts[i], category: g.cat, ...(S.breadwinner === false ? { type: 'Mine', note: [what, 'for ' + p].filter(Boolean).join(', ') } : { type: 'Family', who: p }) }); say.push([`Your treat for ${p}`, parts[i]]); return; }
      put({ account: g.acct, description: 'Paid for ' + p, out: parts[i], category: 'Loan or fronted', type: 'Fronted', who: p, note: what });
      if (how === 'paid') { put({ account: g.into[p] || g.acct, description: 'Paid back by ' + p, in: parts[i], category: 'Payback', type: 'Payback', who: p, note: what }); say.push([`${p} already paid you`, parts[i]]); } else say.push([`${p} owes you`, parts[i]]);
    });
  } else if (g.k === 'borrow') { // owed here is what you already owe them
    const amt = pnum(g.amt); if (!g.who) return { err: 'Pick who lent it to you.' }; if (!(amt > 0)) return { err: 'Type the amount first.' };
    put({ account: g.acct, description: 'Borrowed from ' + g.who, in: amt, category: '', type: 'Transfer' });
    say.push([`${g.who} lent you`, amt]); if (owed > 0.004) say.push(['You already owed', r2(owed)]); say.push([`You owe ${g.who}`, r2(amt + (owed || 0))]);
  } else {
    const amt = pnum(g.amt), forMe = g.k === 'refund' && g.who === '', list = Math.max(0, r2(owed || 0)), ref = g.k === 'refund', sel = !ref && g.sel || [], fee = g.short === 'fee' ? gShort(g) : 0, paid = r2(amt + fee), sep = g.k === 'back' && !!g.sep, over = forMe ? 0 : sep ? paid : r2(paid - list), extra = over > 0.004 ? over : 0, main = r2(paid - extra); // paid = what comes off their utang, even if a fee ate some of it
    if (!(amt > 0)) return { err: 'Type the amount first.' };
    const income = (a, cat, note) => put({ account: g.acct, description: cat === 'Other income' ? 'Refund' : cat, in: a, category: cat, type: 'Income', note });
    if (forMe) { income(amt, 'Other income', g.note || 'Refund'); say.push(['Refund for you', amt]); return done(); }
    if (extra && !g.extra && !sep) return { over: extra, list };
    const back = extra && (sep || g.extra === 'old') ? paid : main, older = extra && (sep || g.extra === 'old') ? r2(extra + pnum(g.left)) : 0;
    if (back > 0) {
      const bits = {}; let rest = back; sel.forEach(c => { const v = Math.min(rest, c.left); if (v > 0.004) { bits[c.ref] = r2((bits[c.ref] || 0) + v); rest = r2(rest - v); } }); // one entry for each thing it paid for
      if (rest > 0.004) { const k = sep ? 'Owed from before' : g.note || ''; bits[k] = r2((bits[k] || 0) + rest); }
      Object.keys(bits).forEach(k => put({ account: g.acct, description: (ref ? 'Refund for ' : 'Paid back by ') + g.who, in: bits[k], category: 'Payback', type: 'Payback', who: g.who, note: k }));
      say.push([ref ? `Refund, off what ${g.who} owes you` : `${g.who} paid you back`, back]);
      if (fee) { put({ account: g.acct, description: 'Transfer fee', out: fee, category: g.feeCat || 'Cash & other', type: 'Mine', note: 'Transfer fee, ' + g.who + ' paid me back' }); say.push(['Transfer fee', fee]); }
    }
    if (older) { // the payback remembers the older debt it added, so deleting or fixing it takes that debt away too
      old.push({ name: g.who, amount: older });
      const r = rows.filter(x => x.type === 'Payback').pop(); if (r) r.olderBy = r2(older - r.in);
    }
    if (extra && g.extra === 'gift') { income(extra, 'Gift / goodwill', 'Extra from ' + g.who); say.push([`Gift from ${g.who}`, extra]); }
    if (extra && g.extra === 'mine') { income(extra, 'Other income', g.note || 'Refund'); say.push(['Refund you keep', extra]); }
    if (extra && g.extra === 'return') say.push([`Not logged, goes back to ${g.who}`, extra]);
    say.push([`${g.who} still owes you`, r2(list + older - back)]);
    return done(extra && g.extra === 'return' ? { ret: extra } : {});
  }
  return done();
  function done(more) { const net = {}; rows.forEach(r => { net[r.account] = r2((net[r.account] || 0) + (+r.in || 0) - (+r.out || 0)); }); return { rows, say, net, old, over: 0, ...more }; }
}
const canRedo = e => !!e && e.type === 'Payback' && !!e.who && !!(e.pending ? e.cid : e.id) && !splitOf(e) && /^Paid back by /.test(e.what || e.description || '') && e.note !== 'Taken off what I owed';
const canUnloan = e => isLoan(e) && +e.in > 0 && !!(e.pending ? e.cid : e.id);
const gShort = g => { const w = r2((g.sel || []).reduce((t, c) => t + c.left, 0)), v = r2(w - pnum(g.amt)); return v > 0.004 && v <= 50 && v < w * 0.3 ? v : 0; }; // a little less than what they were paying for smells like a transfer fee
const gX = (m, who) => { // what this person owes. While fixing a payback, as if that payback was not there yet
  const x = (m.fronted && m.fronted.owesYou || []).find(y => y.person === who), i = x && x.items && G && G.k === 'back' && G.redo ? x.items.findIndex(k => (k.pending ? 'a' + k.cid : k.id) === G.redo[0]) : -1;
  if (i < 0) return x;
  const o = Math.min(olderIn(G.was), x.opening || 0); // nor the older debt it added
  return { ...x, owes: r2(x.owes - x.items[i].amount - o), opening: r2((x.opening || 0) - o), items: x.items.filter((k, n) => n !== i) };
};
const gCharges = m => { const x = G && gX(m, G.who); return x && x.items ? oweLeft(x).map(c => ({ ref: refOf(c), left: c.left, date: c.opening ? '' : c.date, account: c.opening ? '' : c.account })) : []; };
function paidBack(m, o) { // the one way to log a payback, wherever you start from
  const cats = m.lists.categories, sp = cats.filter(c => !NOT_SPEND.test(c));
  G = { k: 'back', step: 'who', total: '', amt: '', acct: startAcct(m), date: m.today, cat: '', note: '', ppl: [], me: true, part: {}, how: {}, into: {}, who: '', extra: '', sel: [], short: '', left: '', ...o };
  G.feeCat = cats.find(c => /\bfees?\b/i.test(c)) || (cats.indexOf('Cash & other') >= 0 ? 'Cash & other' : sp[sp.length - 1] || 'Cash & other');
  if (G.who) { gWho(m); gStep(m, 1); }
  return openGuide();
}
function gWho(m) { const y = gX(m, G.who), a = y && paidFrom(y); G.sel = []; G.sep = false; G.short = G.extra = G.left = ''; if (!G.typed) G.amt = y && y.owes > 0.005 ? String(r2(y.owes)) : ''; if (!G.acctSet && a && m.lists.accounts.indexOf(a) >= 0) G.acct = a; }
function gSel(m, list) { G.sel = list; G.sep = false; G.short = ''; const w = r2(list.reduce((t, c) => t + c.left, 0)), a = list.length && list[0].account; if (!G.typed && w) G.amt = String(w); if (!G.acctSet && a && !isCredit(a) && m.lists.accounts.indexOf(a) >= 0) G.acct = a; }
const gOwed = (m, who) => { if (G && G.k === 'borrow') { const l = loanOf(m, who); return l ? l.amount : 0; } const x = gX(m, who); return x ? x.owes : 0; };
const dateBox = (attr, v) => `<div class="dbox"><input ${attr} type="date" value="${esc(v || '')}" oninput="this.toggleAttribute('data-on', !!this.value)" ${v ? 'data-on' : ''}><span aria-hidden="true">Tap to pick a day</span></div>`; // an iPhone shows an empty date as a blank box
function borrow(m, o) { G = { k: 'borrow', step: 'who', total: '', amt: '', acct: startAcct(m), date: m.today, cat: '', note: '', ppl: [], me: true, part: {}, how: {}, into: {}, who: '', extra: '', by: '', ...o }; return openGuide(); }
function gStep(m, d) { // the next question, skipping "the extra" when there is none
  const s = GSTEPS[G.rid ? 'arrived' : G.k]; let i = s.indexOf(G.step) + d;
  for (;;) { // questions that do not apply are skipped, both ways
    if (s[i] === 'rest' && !(r2(G.due - pnum(G.amt)) > 0.004)) { G.rest = ''; i += d; }
    else if (s[i] === 'extra' && G.sep || s[i] === 'extra' && !(G.who && r2(pnum(G.amt) + (G.short === 'fee' ? gShort(G) : 0) - Math.max(0, gOwed(m, G.who))) > 0.004)) { G.extra = ''; i += d; }
    else if (s[i] === 'what' && G.k === 'back' && !gCharges(m).length) { gSel(m, []); G.sep = !(gOwed(m, G.who) > 0.004); i += d; }
    else if (s[i] === 'short' && !gShort(G)) { G.short = ''; i += d; }
    else if (s[i] === 'left' && G.extra !== 'old' && !G.sep) { G.left = ''; i += d; }
    else break;
  }
  if (i < 0) G = { ...G, k: '', step: '' }; else G.step = s[i];
}
function guideBody(m) {
  const day = i => i === 0 ? 'Today' : i === 1 ? 'Yesterday' : niceDate(addDays(m.today, -i)), days = Array.from({ length: 31 }, (x, i) => i);
  const pick = (f, label, opts, cur) => `<label class="pick"><span>${label}</span><b>${esc((opts.find(o => o[0] === cur) || opts[0])[1])}</b><select data-gf="${f}">${opts.map(o => `<option value="${esc(o[0])}" ${o[0] === cur ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select></label>`;
  const accts = usageSort(m.lists.accounts, 'acct').map(a => [a, a]), when = () => pick('date', 'When', days.map(i => [addDays(m.today, -i), day(i)]), G.date);
  const money = (f, v) => `<input id="gAmt" data-gf="${f}" class="payamt num" inputmode="decimal" autocomplete="off" placeholder="0" value="${esc(v || '')}" aria-labelledby="psTitle">`;
  const opt = (v, t, s, on) => `<button class="gopt ${on ? 'on' : ''}" data-gv="${esc(v)}"><span class="grow"><b>${t}</b>${s ? `<small>${s}</small>` : ''}</span></button>`;
  const face = (p, on, sub) => `<button class="who ${on ? 'on' : ''}" data-gp="${esc(p)}" aria-pressed="${!!on}"><i>${faceImg(faceOf(p), p)}</i><span>${esc(p)}</span>${sub ? `<b class="num">${sub}</b>` : ''}</button>`;
  const plus = '<button class="who" data-gp-add="1"><i class="plus">＋</i><span>Add</span></button>', next = (t, a) => `<div class="muted" id="psHint" aria-live="polite"></div><button class="btn" data-ps="save" data-g="${a || 'next'}">${t || 'Next'}</button>`;
  const note = ph => `<textarea data-gf="note" class="notes" rows="1" maxlength="150" placeholder="${ph}">${esc(G.note)}</textarea>`;
  const ppl = m.lists.people.slice().sort((a, b) => /^others?$/i.test(a) - /^others?$/i.test(b)), n = esc(G.who);
  if (!G.k) return ['What happened?', GKIND.map(k => `<button class="gopt" data-gk="${k[0]}"><i>${k[1]}</i><span class="grow"><b>${k[2]}</b><small>${k[3]}</small></span></button>`).join('') + '<p class="note" style="margin:10px 4px 0">Anything else goes on the normal Log screen.</p>'];
  if (G.step === 'total') return ['How much did you pay in total?', money('total', G.total) + `<div class="picks" style="margin-top:10px">${pick('acct', 'Paid from', accts, G.acct)}${when()}</div>` + next()];
  if (G.k === 'back' && G.step === 'what') {
    const l = gCharges(m), on = c => G.sel.some(k => k.ref === c.ref && k.date === c.date && k.left === c.left), w = r2(G.sel.reduce((t, c) => t + c.left, 0));
    return [`What did ${n} pay for?`, `<p class="note" style="margin:4px 2px 8px">Tap everything this payment covers. ${n} owes you ${peso(gOwed(m, G.who))} in all.</p>` + l.map((c, i) => `<button class="gopt gtick ${on(c) ? 'on' : ''}" data-gsel="${i}" aria-pressed="${on(c)}"><i>${on(c) ? ico('check') : ''}</i><span class="grow"><b>${esc(c.ref)}</b>${c.date ? `<small>${shortDay(c.date)}</small>` : ''}</span><b class="num">${peso(c.left)}</b></button>`).join('')
      + next(G.sel.length ? 'Next, ' + peso(w) : 'Next') + '<button class="btn ghost" style="margin-top:10px" data-g="unlisted">Something not listed here</button>' + (l.length > 1 ? '<button class="btn ghost" style="margin-top:10px" data-g="oldest">Not sure, start with the oldest</button>' : '')];
  }
  if (G.step === 'short') { const v = peso(gShort(G)); return [`${v} less arrived. Why?`, opt('fee', 'A transfer fee', `${n} is cleared, and the ${v} is logged as a fee`, G.short === 'fee') + opt('owes', `${n} still owes me ${v}`, 'It stays on the list', G.short === 'owes')]; }
  if (G.step === 'left') return [`How much of that does ${n} still owe you?`, `<p class="note" style="margin:4px 2px 8px">After this payment. Type 0 if it is all paid.${gOwed(m, G.who) > 0.004 ? ` Leave out the ${peso(gOwed(m, G.who))} already in your list.` : ''}</p>` + money('left', G.left) + next()];
  if (G.step === 'what') return ['What was it for?', `<div class="gcats">${usageSort(m.lists.categories.filter(c => !NOT_SPEND.test(c)), 'cat').map(c => `<button class="cat c3 ${c === G.cat ? 'on' : ''}" data-gc="${esc(c)}" aria-pressed="${c === G.cat}"><i>${catIcon(c, ico('dots'))}</i><span>${esc(shortCat(c))}</span></button>`).join('')}</div>` + note('What or where, like Dinner (optional)') + next()];
  if (G.k === 'split' && G.step === 'who') return ['Who else was it for?', `<div class="whos wrap">${ppl.map(p => face(p, G.ppl.indexOf(p) >= 0)).join('')}${plus}</div><div class="label">Was some of it for you?</div><div class="seg"><button data-gme="1" class="${G.me ? 'on' : ''}">Yes, part is mine</button><button data-gme="" class="${G.me ? '' : 'on'}">No, all for them</button></div>` + next()];
  if (G.step === 'parts') return ['How much was each part?', `<p class="note" style="margin:4px 2px 8px">I split ${peso(pnum(G.total))} evenly. Change any part that was different.</p>${G.ppl.map(p => `<label class="gpart"><i>${faceImg(faceOf(p), p)}</i><span>${esc(p)}</span><input data-gpart="${esc(p)}" class="num" inputmode="decimal" autocomplete="off" value="${esc(G.part[p] || '')}"></label>`).join('')}<div class="gpart me" id="gRest"></div><button class="chip small" data-g="even">Split evenly again</button>` + next()];
  if (G.step === 'back') return ['Is anyone paying you back?', G.ppl.map(p => { const h = G.how[p] || 'owes'; return `<div class="gback"><div class="gpart"><i>${faceImg(faceOf(p), p)}</i><span>${esc(p)}</span><b class="num">${peso(pnum(G.part[p]))}</b></div><div class="seg">${[['owes', 'Will pay me'], ['paid', 'Already paid'], ['treat', 'My treat']].map(o => `<button data-ghow="${o[0]}" data-p="${esc(p)}" class="${h === o[0] ? 'on' : ''}">${o[1]}</button>`).join('')}</div>${h === 'paid' ? pick('into:' + esc(p), 'It went into', accts, G.into[p] || G.acct) : ''}</div>`; }).join('') + next()];
  if (G.k === 'borrow' && G.step === 'who') return ['Who lent you money?', `<div class="whos wrap">${ppl.map(p => face(p, G.who === p, gOwed(m, p) > 0.005 ? peso0(gOwed(m, p)) : '')).join('')}${plus}</div>` + (G.who ? next() : '')];
  if (G.k === 'borrow' && G.step === 'amt') return [`How much did ${n} lend you?`, money('amt', G.amt) + `<div class="picks" style="margin-top:10px">${pick('acct', 'It went into', accts, G.acct)}${when()}</div>` + note('Notes (optional)') + next()];
  if (G.step === 'by') return ['When will you pay it back?', `<label class="label" for="gBy">Pay back by</label>${dateBox('id="gBy" data-gf="by"', G.by)}` + next() + `<button class="btn ghost" style="margin-top:10px" data-g="noday">I'm not sure yet</button>`];
  if (G.step === 'who') { const o = p => gOwed(m, p), l = ppl.slice().sort((a, b) => (o(b) > 0.005) - (o(a) > 0.005)); return ['Who paid you?', `<div class="whos wrap">${l.map(p => face(p, G.who === p, o(p) > 0.005 ? peso0(o(p)) : '')).join('')}${plus}</div>`]; }
  if (G.step === 'landed') return ['Is the refund in your account already?', opt('yes', 'Yes, I have it', '', G.landed === 'yes') + opt('no', 'Not yet, still waiting', 'Ipon keeps it on Home so you don’t forget', G.landed === 'no')];
  if (G.step === 'acct') return ['Where did it get credited?', m.lists.accounts.map(a => opt(a, esc(a), '', G.acctSet && G.acct === a)).join('')];
  if (G.step === 'rest') { const e = peso(r2(G.due - pnum(G.amt))); return [`What about the other ${e}?`, opt('wait', 'Still coming', `Ipon keeps waiting for ${e}`, G.rest === 'wait') + opt('all', 'That’s all I’m getting', '', G.rest === 'all')]; }
  if (G.step === 'for') return ['Who was the item for?', `<p class="note" style="margin:4px 2px 8px">If you bought it for someone who is paying you back, tap them.</p>${opt('', 'For me', 'Or something I treated someone to', G.forSet && !G.who)}<div class="whos wrap">${ppl.map(p => face(p, G.who === p, gOwed(m, p) > 0.005 ? peso0(gOwed(m, p)) : '')).join('')}</div>`];
  if (G.step === 'amt') { const o = gOwed(m, G.who); return [G.rid ? 'How much arrived?' : G.k === 'refund' ? 'How much was refunded?' : `How much did ${n} pay?`, (G.who ? `<p class="note" style="margin:4px 2px 8px">${o > 0.005 ? `${n} owes you ${peso(o)}.` : `Nothing is listed for ${n} right now.`}</p>` : '') + money('amt', G.amt) + `<div class="picks" style="margin-top:10px">${pick('acct', 'It went into', accts, G.acct)}${when()}</div>` + (G.k === 'back' && G.sel.length ? `<p class="note" style="margin:8px 2px">For ${esc([...new Set(G.sel.map(c => c.ref))].join(', '))}. Type what really arrived, even if a fee was taken out.</p>` : G.k === 'back' && G.sep ? `<p class="note" style="margin:8px 2px">Type what arrived now. Next, I ask how much of it is still left.</p>` : note('Notes (optional)')) + next()]; }
  if (G.step === 'extra') { const e = peso(r2(pnum(G.amt) + (G.short === 'fee' ? gShort(G) : 0) - Math.max(0, gOwed(m, G.who)))); return [`What is the extra ${e}?`, `<p class="note" style="margin:4px 2px 8px">That is more than ${n} owes you.</p>` + (G.k === 'back' ? opt('return', 'A mistake, I’m sending it back', '', G.extra === 'return') + opt('old', 'An older debt I never logged', 'Next, I ask how much is still left', G.extra === 'old') + opt('gift', 'A gift, or they said keep it', '', G.extra === 'gift') : opt('return', `It’s ${n}’s, I’m giving it to them`, 'They already paid you for it', G.extra === 'return') + opt('mine', 'It’s mine to keep', '', G.extra === 'mine'))]; }
  const p = guidePlan(G, gOwed(m, G.who)); if (p.err || !p.rows) return ['Check this', `<p class="gsay">${esc(p.err || 'Something is missing. Go back one step.')}</p>`];
  return ['Is this right?', `<div class="card gsum">${(G.k === 'split' ? [['You paid in total', pnum(G.total), 'total']] : []).concat(p.say).map(s => /still owes you$|^You owe |^You already owed$/.test(s[0]) ? `<div class="wrow"><span>${esc(s[0])}</span><b class="num">${peso(s[1])}</b></div>` : `<button class="wrow gfix" data-gs="${s[2] || (G.k === 'split' ? 'parts' : 'amt')}"><span>${esc(s[0])}</span><b class="num">${peso(s[1])}<em>Edit</em></b></button>`).join('')}</div>${G.rest === 'wait' ? `<p class="gsay">Ipon keeps waiting for the other ${peso(r2(G.due - pnum(G.amt)))}.</p>` : ''}
    ${G.k === 'borrow' ? `<p class="gsay">${G.by ? `Pay it back by ${esc(niceDate(G.by))}.` : gOwed(m, G.who) ? 'The day to pay it back stays the same.' : 'No day set yet. You can add one in Bills.'} It goes in Bills, and it is not counted as income.</p>` : ''}<div class="label">Your accounts</div>${Object.keys(p.net).map(a => `<div class="wrow" style="padding:4px 4px"><span>${esc(a)}</span><b class="num">${p.net[a] < 0 ? '−' : '+'}${peso(Math.abs(p.net[a]))}</b></div>`).join('') || '<p class="note" style="margin:4px">No change.</p>'}
    ${p.rows.filter(x => x.type === 'Payback').length > 1 && G.k === 'back' ? '<p class="gsay">Saved as one entry for each thing it paid for.</p>' : ''}${G.unloan ? `<p class="gsay">You no longer owe ${esc(G.who)} the ${peso(G.unloan)}. This replaces the old entry, so your balance is not counted twice.</p>` : G.k === 'back' && G.redo ? '<p class="gsay">This replaces the old entry, so your balance is not counted twice.</p>' : ''}${p.ret ? `<p class="gsay">Until you send the ${peso(p.ret)} back, your real ${esc(G.acct)} balance will be that much higher than Ipon's. After that they match.</p>` : ''}${p.rows.length ? next(G.redo ? 'Save the fix' : 'Log it', 'log') : G.rid ? next('Done, stop waiting for it', 'log') : '<p class="gsay">There is nothing to log.</p><button class="btn" data-ps="x">Done</button>'}`];
}
async function openGuide() {
  if (!G) return; const m = await model(), had = document.getElementById('paySheet'); if (had) had.remove();
  const d = document.createElement('dialog'); d.id = 'paySheet'; d.className = 'guide'; d.setAttribute('aria-labelledby', 'psTitle');
  const close = () => { G = null; if (d.open) d.close(); d.remove(); }, hint = t => { const h = $('#psHint', d); if (h) h.textContent = t; };
  const rest = () => { const el = $('#gRest', d); if (!el) return; const left = r2(pnum(G.total) - G.ppl.reduce((t, p) => t + pnum(G.part[p]), 0)); el.innerHTML = `<i>${G.me ? ico('ipon') : left ? ico('warn') : ico('check')}</i><span>${left < 0 ? 'Too much by' : G.me ? 'You' : left ? 'Not given to anyone' : 'Adds up'}</span><b class="num">${left || G.me ? peso(Math.abs(left)) : ''}</b>`; el.classList.toggle('bad', left < 0 || !G.me && left > 0); };
  const draw = focus => {
    const [t, b] = guideBody(m);
    d.innerHTML = `<div class="row">${G.k ? '<button class="chip small" data-g="prev">‹ Back</button>' : '<span></span>'}<button class="chip small" data-ps="x">Cancel</button></div><h2 id="psTitle" tabindex="-1">${t}</h2>${b}`;
    rest(); d.scrollTop = 0; const a = $('#gAmt', d); if (focus) (a || $('#psTitle', d)).focus({ preventScroll: true });
  };
  const go1 = n => { gStep(m, n); draw(true); };
  d.oncancel = () => { G = null; setTimeout(() => d.remove()); };
  d.oninput = e => { const t = e.target; if (t.dataset.gpart) { G.part[t.dataset.gpart] = t.value; G.touched = true; rest(); hint(''); } else if (t.dataset.gf && t.tagName !== 'SELECT') { G[t.dataset.gf] = t.value.replace(t.tagName === 'TEXTAREA' ? /\n/g : /$^/, ' '); if (t.dataset.gf === 'amt') { G.extra = G.short = ''; G.typed = true; } hint(''); } };
  d.onchange = e => { const t = e.target; if (t.tagName !== 'SELECT') return; const f = t.dataset.gf; if (f.indexOf('into:') === 0) G.into[f.slice(5)] = t.value; else { G[f] = t.value; if (f === 'acct') G.acctSet = true; } t.parentNode.querySelector('b').textContent = t.selectedOptions[0].textContent; };
  d.onclick = async e => {
    if (e.target === d) return; // a stray tap outside must not lose the answers
    const b = e.target.closest('button'); if (!b) return; const x = b.dataset;
    if (x.ps === 'x') return close();
    if (x.gk === 'back') return paidBack(m, { date: G.date, acct: G.acct });
    if (x.gk) { G = { ...G, k: x.gk, step: GSTEPS[x.gk][0] }; return draw(true); }
    if (x.gpAdd) { newPerson(m, name => { if (G.k === 'split') { if (G.ppl.indexOf(name) < 0) G.ppl.push(name); G.touched = false; } else { G.who = name; G.extra = ''; if (G.k === 'back') gWho(m); } openGuide(); }, openGuide); return; }
    if (x.gp !== undefined) {
      if (G.k === 'split') { const i = G.ppl.indexOf(x.gp); if (i >= 0) G.ppl.splice(i, 1); else G.ppl.push(x.gp); G.touched = false; b.classList.toggle('on', i < 0); b.setAttribute('aria-pressed', i < 0); return hint(''); }
      G.who = x.gp; G.forSet = true; G.extra = ''; if (G.k === 'back') gWho(m);
      return go1(1);
    }
    if (x.gme !== undefined) { G.me = !!x.gme; G.touched = false; d.querySelectorAll('[data-gme]').forEach(y => y.classList.toggle('on', y === b)); return; }
    if (x.gsel !== undefined) { const c = gCharges(m)[+x.gsel], i = G.sel.findIndex(k => k.ref === c.ref && k.date === c.date && k.left === c.left); gSel(m, i >= 0 ? G.sel.filter((k, n) => n !== i) : gCharges(m).filter(k => k.ref === c.ref && k.date === c.date && k.left === c.left || G.sel.some(z => z.ref === k.ref && z.date === k.date && z.left === k.left))); const s = d.scrollTop; draw(); d.scrollTop = s; return; }
    if (x.gc) { G.cat = x.gc; d.querySelectorAll('[data-gc]').forEach(y => { y.classList.toggle('on', y === b); y.setAttribute('aria-pressed', y === b); }); return hint(''); }
    if (x.ghow) { G.how[x.p] = x.ghow; const s = d.scrollTop; draw(); d.scrollTop = s; return; }
    if (x.gv !== undefined) { if (G.step === 'landed') { G.landed = x.gv; if (x.gv === 'yes') return go1(1); const r = { amount: pnum(G.amt) || '', item: G.note, who: '' }; close(); return refundForm(m, r); } if (G.step === 'acct') { G.acct = x.gv; G.acctSet = true; return go1(1); } if (G.step === 'rest') { G.rest = x.gv; return go1(1); } if (G.step === 'short') { G.short = x.gv; return go1(1); } if (G.step === 'for') { G.who = ''; G.forSet = true; } else G.extra = x.gv; return go1(1); }
    if (x.g === 'prev') { if (G.rid && G.step === 'acct' || G.redo && G.step === 'total') return close(); return go1(-1); }
    if (x.gs) { G.step = x.gs; return draw(true); }
    if (x.g === 'even') { G.touched = false; gEven(); return draw(); }
    if (x.g === 'unlisted') { gSel(m, []); G.sep = true; if (!G.typed) G.amt = ''; return go1(1); }
    if (x.g === 'oldest') { gSel(m, []); if (!G.typed) G.amt = String(r2(gOwed(m, G.who))); return go1(1); }
    if (x.g === 'noday') { G.by = ''; return go1(1); }
    if (x.g === 'next') {
      if (G.step === 'by' && !G.by) return hint('Pick a day, or tap “I\'m not sure yet”.');
      if (G.step === 'total' && !pnum(G.total)) return hint('Type the total first.');
      if (G.step === 'amt' && !pnum(G.amt)) return hint('Type the amount first.');
      if (G.k === 'back' && G.step === 'what') { if (!G.sel.length) return hint('Tap what it was for, or “Something not listed here”.'); return go1(1); }
      if (G.step === 'what' && !G.cat) return hint('Tap what it was for.');
      if (G.k === 'split' && G.step === 'who') { if (!G.ppl.length) return hint('Tap at least one person.'); if (!G.touched) gEven(); }
      if (G.step === 'parts') { const p = guidePlan(G); if (p.err) return hint(p.err); }
      return go1(1);
    }
    if (x.g === 'log') { if (b.disabled) return; b.disabled = true; await guideSave(m); }
  };
  document.body.appendChild(d); d.showModal(); draw(true); fitSheet(d);
}
function gEven() { const v = evenParts(pnum(G.total), G.ppl.length, G.me); G.part = {}; G.ppl.forEach((p, i) => { G.part[p] = String(v[i]); }); }
async function guideSave(m) {
  const g = G, p = guidePlan(g, gOwed(m, g.who)); if (!p.rows || !p.rows.length && !g.rid) return;
  const mixed = a => g.k !== 'back' && p.rows.some(r => r.account === a && r.in) && p.rows.some(r => r.account === a && r.out), gap = {};
  if (!g.redo) Object.keys(p.net).forEach(a => { gap[a] = !mixed(a) && askGap(m, a, p.net[a], g.date); }); // asked once for each account, not for every line
  const listed = (m.fronted && m.fronted.owesYou || []).map(x => x.person);
  if (S.mode === 'sheet') [...new Set(p.rows.filter(r => r.type === 'Fronted' || r.type === 'Payback').map(r => r.who))].filter(w => listed.indexOf(w) < 0).forEach(name => enqueue('person', { action: 'add_person', cid: uid(), name, amount: 0, note: '' }));
  if (g.unloan) loanShift(m, g.who, -g.unloan);
  if (g.k === 'borrow') loanShift(m, g.who, pnum(g.amt), g.by);
  for (const o of p.old) await olderDebt(o.name, o.amount);
  const ids = []; for (const r of p.rows) ids.push(await commitEntry({ ...r, gap: gap[r.account] }));
  if (g.redo) for (const id of g.redo) await dropEntry(id); // the new ones are in first, so nothing is ever missing
  if (g.was) await takeOlder(g.was.who, olderIn(g.was));
  const keep = LS.get('splits', []).filter(s => !g.redo || s.ids[0] !== g.redo[0]);
  if (g.k === 'split' && !Object.values(gap).some(Boolean)) keep.push({ ids, g: { ...g, redo: null } });
  LS.set('splits', keep.slice(-40));
  if (g.rid) sendRefund(g.rest === 'wait' ? { action: 'refund_save', id: g.rid, item: g.note || 'Refund', amount: r2(g.due - pnum(g.amt)), who: g.who, since: g.since } : { action: 'refund_del', id: g.rid });
  const u = LS.get('usage', {}); u.cat = u.cat || {}; u.acct = u.acct || {}; if (g.k === 'split') u.cat[g.cat] = (u.cat[g.cat] || 0) + 1; u.acct[g.acct] = (u.acct[g.acct] || 0) + 1; LS.set('usage', u);
  const d = document.getElementById('paySheet'); if (d) { d.close(); d.remove(); }
  G = null; F = null; ding(); gainXp(1); pendingClip = 'ipon/v02-happy.mp4?2';
  toast((g.redo ? 'Fixed' : p.rows.length ? 'Logged' : 'Done') + (S.mode === 'sheet' && !navigator.onLine ? ' · will send when online' : '')); go('today');
}
async function olderDebt(name, amount) { // they paid more than what is listed: the rest was owed from before Ipon knew
  if (S.mode === 'sheet') enqueue('person', { action: 'add_person', cid: uid(), name, amount, note: '' });
  else await dbPut('owed', { id: uid(), person: name, owes: amount, note: '' });
}
// A payback for a debt Ipon never knew adds that debt too. Its ID says how much more (OLD) or less (OLM) than the payback that was, in centavos,
// so it still adds up after the amount is changed, and on any phone. Typed IDs are small letters, so the capitals can't be there by chance.
const olderIn = r => { const k = r && r.type === 'Payback' && /OL([DM])(\d+)$/.exec(r.id || r.cid || ''); return k ? Math.max(0, r2((+r.in || 0) + (k[1] === 'M' ? -1 : 1) * k[2] / 100)) : 0; };
async function takeOlder(name, amount) { // that older debt goes away again
  if (!(amount > 0) || !name) return;
  if (S.mode === 'sheet') return enqueue('person', { action: 'set_opening', person: name, amount: 0, take: amount }); // sync() works out the new figure from the sheet itself
  let rest = amount;
  for (const o of (await dbAll('owed')).filter(o => o.person.toLowerCase() === name.toLowerCase()).reverse()) {
    const v = Math.min(rest, +o.owes || 0); if (!(v > 0)) continue;
    rest = r2(rest - v); if (r2(o.owes - v) > 0) await dbPut('owed', { ...o, owes: r2(o.owes - v) }); else await dbDel('owed', o.id);
  }
}
async function moveOlder(was, now) { // after an edit: same person = only the difference
  const a = olderIn(was), b = olderIn(now), same = was.who === now.who;
  if (same && a === b) return;
  if (same && b > a) return olderDebt(now.who, r2(b - a));
  await takeOlder(was.who, same ? r2(a - b) : a);
  if (!same && b) await olderDebt(now.who, b);
}
function localOwes(owed, tx, from) { // phone only: what was typed by hand, plus everything logged for them since Ipon started adding it up
  const list = [], of = n => { let x = list.find(y => y.person.toLowerCase() === String(n).toLowerCase()); if (!x) list.push(x = { person: n, owes: 0, opening: 0, note: '', since: '', items: [] }); return x; };
  owed.forEach(o => { const x = of(o.person); x.opening = r2(x.opening + (+o.owes || 0)); x.owes = r2(x.owes + (+o.owes || 0)); x.note = x.note || o.note || ''; });
  tx.filter(r => r.who && (r.type === 'Fronted' || r.type === 'Payback') && (r.made === undefined || r.made >= (from || 0))).sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : (b.made || 0) - (a.made || 0))
    .forEach(r => { const x = of(r.who), a = r.type === 'Fronted' ? +r.out || 0 : -(+r.in || 0); x.owes = r2(x.owes + a); x.items.push({ date: r.date, what: r.what, note: r.note, amount: a, account: r.account, category: r.category, id: r.id, made: r.made }); });
  return list;
}
// ---- Refunds on the way: they wait on Home until you say which account got the money ----
function applyRefunds(list, acts) {
  let l = list.slice();
  acts.forEach(b => { if (b.action === 'refund_del') l = l.filter(x => x.id !== b.id); else { const n = { id: b.id, item: b.item, amount: b.amount, who: b.who, since: b.since }, i = l.findIndex(x => x.id === b.id); if (i >= 0) l[i] = n; else l.push(n); } });
  return l;
}
function sendRefund(body) { if (S.mode === 'sheet') enqueue('refund', body); else { S.refunds = applyRefunds(S.refunds || [], [body]); saveSettings(); } }
function refundCard(m, home) {
  const l = m.refunds || []; if (home && !l.length) return '';
  const wait = r => { const n = Math.round((Date.parse(m.today) - Date.parse(r.since)) / 864e5); return n < 1 ? 'since today' : n === 1 ? 'waiting 1 day' : `waiting ${n} days`; };
  return `<div class="card rf"><div class="carhd"><b>${home ? 'Did it arrive yet?' : 'Refunds on the way'}</b>${home ? '' : '<button class="chip small" data-act="refundNew">＋ Add refund</button>'}</div>
  ${l.map(r => `<div class="balck"><button class="grow rfi" data-rfed="${esc(r.id)}"><b>${esc(r.item)} · <span class="num">${peso(r.amount)}</span></b><small>${esc([r.who ? 'For ' + r.who : '', wait(r)].filter(Boolean).join(' · '))} · <u>Edit</u></small></button><button class="chip small on" data-rfin="${esc(r.id)}">It arrived</button></div>`).join('') || '<p class="muted" style="margin:8px 4px 2px;font-size:14px">None right now. Add one and it stays on Home until the money lands.</p>'}</div>`;
}
function refundForm(m, r) { // a new one, or fixing one that is waiting
  askFix({ title: r.id ? 'Fix this refund' : 'Keep track of a refund', note: r.id ? '' : 'It stays on Home until you tap It arrived. It is not counted as your money before that.', save: r.id ? 'Save' : 'Keep track of it',
    fields: [{ id: 'amount', label: 'How much are you getting back?', money: 1, value: r.amount }, { id: 'item', label: 'What was it?', value: r.item, max: 60, ph: 'Like Shoes from the mall' }, { id: 'who', label: 'Who was it for?', opts: [['', 'Me']].concat(m.lists.people.map(p => [p, p])), value: r.who || '' }, { id: 'since', label: 'Waiting since', type: 'date', value: r.since || m.today }],
    done: v => { sendRefund({ action: 'refund_save', id: r.id || uid(), item: v.item || 'Refund', amount: v.amount, who: v.who, since: v.since || m.today }); toast(r.id ? 'Updated' : 'Got it. It is on Home until it lands'); if (r.id) render(true); else go('today'); },
    del: r.id && (() => { if (!confirm('Stop waiting for this refund? Nothing gets logged.')) return false; sendRefund({ action: 'refund_del', id: r.id }); toast('Removed'); render(true); }) });
}
// ---- One small form for fixing any amount that was typed wrong ----
function askFix(o) {
  const old = document.getElementById('paySheet'); if (old) old.remove();
  const d = document.createElement('dialog'); d.id = 'paySheet'; d.setAttribute('aria-labelledby', 'psTitle');
  d.innerHTML = `<div class="row"><h2 id="psTitle">${esc(o.title)}</h2><button class="chip small" data-ps="x">Cancel</button></div>${o.note ? `<p class="note" style="margin:4px 2px 0">${esc(o.note)}</p>` : ''}
    ${o.fields.map(f => `<label class="label" for="fx-${f.id}">${esc(f.label)}</label>${f.opts ? `<select id="fx-${f.id}">${f.opts.map(x => `<option value="${esc(x[0])}" ${x[0] === f.value ? 'selected' : ''}>${esc(x[1])}</option>`).join('')}</select>` : f.type === 'date' ? dateBox(`id="fx-${f.id}"`, f.value) : `<input id="fx-${f.id}" ${f.money ? 'class="payamt num" inputmode="decimal" placeholder="0"' : `maxlength="${f.max || 60}" placeholder="${esc(f.ph || '')}"`} autocomplete="off" value="${esc(f.value || '')}">`}`).join('')}
    <div class="muted" id="psHint" style="font-size:13px;min-height:18px;margin:5px 4px 0;color:var(--bad)" aria-live="polite"></div><button class="btn" data-ps="save">${o.save || 'Save'}</button>${o.del ? '<button class="btn ghost danger" data-ps="del" style="margin-top:8px">Remove</button>' : ''}`;
  d.oninput = () => { $('#psHint', d).textContent = ''; };
  const shut = () => { d.close(); d.remove(); }; d.oncancel = () => setTimeout(() => d.remove());
  d.onclick = async e => {
    const b = e.target.closest('[data-ps]'); if (!b) return;
    if (b.dataset.ps === 'x') return shut();
    if (b.dataset.ps === 'del') { if (o.del() !== false) shut(); return; }
    const v = {}; for (const f of o.fields) { v[f.id] = f.money ? pnum($('#fx-' + f.id, d).value) : $('#fx-' + f.id, d).value.trim(); if (f.money && !v[f.id]) { $('#psHint', d).textContent = 'Type the amount first.'; return; } }
    const bad = o.check && o.check(v); if (bad) { $('#psHint', d).textContent = bad; return; }
    shut(); await o.done(v);
  };
  document.body.appendChild(d); d.showModal(); if (!o.fields[0].value) $('#fx-' + o.fields[0].id, d).focus(); fitSheet(d);
}
let EA = []; // amounts on this screen that can be tapped and fixed
const fixable = (txt, o) => `<button class="num amtfix" data-ea="${EA.push(o) - 1}" aria-label="Fix ${esc(o.item)}">${txt}<em>Edit</em></button>`;
function fixAmount(m, o) {
  const local = o.store; // phone-only items can change their name too
  askFix({ title: local ? 'Fix this' : 'Fix ' + o.item, fields: [{ id: 'amount', label: o.usd ? 'Amount in dollars' : 'How much is it really?', money: 1, value: o.amount }].concat(local ? [{ id: 'item', label: 'Name', value: o.item }] : []),
    done: async v => {
      if (local) { const x = (await dbAll(o.store)).find(y => y.id === o.id); if (x) await dbPut(o.store, { ...x, amount: v.amount, item: v.item || x.item }); }
      else enqueue('amount', { action: 'fix_amount', where: o.where, row: o.row, item: o.item, amount: v.amount });
      toast('Updated'); render(true);
    } });
}
// ---- A split that was wrong from the start: fix the answers once, and its old entries are replaced ----
const splitOf = r => { const id = r && (r.id || r.cid && 'a' + r.cid); return id ? LS.get('splits', []).find(s => s.ids.indexOf(id) >= 0) : null; };
const dropSplit = r => { const s = splitOf(r); if (s) LS.set('splits', LS.get('splits', []).filter(x => x.ids[0] !== s.ids[0])); }; // one part was changed by hand, so the old answers no longer match
async function dropEntry(id) {
  if (S.mode !== 'sheet') return dbDel('tx', id);
  const q = LS.get('queue', []), l = q.find(x => x.kind === 'log' && 'a' + x.body.cid === id);
  if (l) { LS.set('queue', q.filter(x => x !== l && !(x.kind === 'edit' && x.body.id === id))); if (l.tried) enqueue('delete', { action: 'delete', row: 0, id, orig: {} }); return; }
  const c = LS.get('cache', {}), i = (c.fronted && c.fronted.owesYou || []).reduce((l, x) => l.concat(x.items || []), []).concat(c.todayRows || []).find(x => x.id === id);
  enqueue('delete', { action: 'delete', row: i && i.row || 0, id, orig: {} }); patchRows({ id, row: i && i.row }, null);
}
function owesCard(m) { // Money: everyone who owes you, with the add button in plain sight
  const o = (m.fronted && m.fronted.owesYou || []).filter(x => x.owes > 0.005); if (m.local && !o.length) return '';
  return `<div class="card owes"><div class="carhd"><b>Who owes you</b><button class="chip small" data-act="addPerson">＋ Someone owes me</button></div>
  ${o.length ? `<div class="whos">${o.map(x => `<button class="who" data-owes="${esc(x.person)}"><i>${faceImg(faceOf(x.person), x.person)}</i><span>${esc(x.person)}</span><b class="num">${peso0(x.owes)}</b></button>`).join('')}</div>` : '<p class="muted" style="margin:8px 4px 2px;font-size:14px">Nobody right now.</p>'}</div>`;
}
function askPerson(m, who) { // a new name for the list, or more for someone already on it
  const old = document.getElementById('paySheet'); if (old) old.remove();
  const names = m.lists.people.concat((m.fronted && m.fronted.owesYou || []).map(x => x.person)), known = n => names.find(x => x.toLowerCase() === n.toLowerCase()), all = names.filter((x, i) => names.findIndex(y => y.toLowerCase() === x.toLowerCase()) === i); let sel = '';
  const d = document.createElement('dialog'); d.id = 'paySheet'; d.setAttribute('aria-labelledby', 'psTitle');
  d.innerHTML = `<div class="row"><h2 id="psTitle" tabindex="-1">Who owes you?</h2><button class="chip small" data-ps="x">Cancel</button></div>
    ${all.length ? `<div class="whos wrap" id="psWho">${all.map(p => `<button type="button" class="who" data-pp="${esc(p)}" aria-pressed="false"><i>${faceImg(faceOf(p), p)}</i><span>${esc(p)}</span></button>`).join('')}<button type="button" class="who" data-pp="" aria-pressed="false"><i class="plus">＋</i><span>New</span></button></div>` : ''}
    <div id="psNew" ${all.length ? 'hidden' : ''}><label class="label" for="psName">Name</label><div class="nameface"><button type="button" class="ic face c-green" data-ps="face" aria-label="Choose an avatar" aria-expanded="false"><span id="psFace">${ico('ipon')}</span></button><input id="psName" maxlength="40" autocomplete="off" autocapitalize="words" placeholder="Like Tita Baby"></div>
    <div class="faces strip" id="psFaces" hidden>${faceGrid('')}</div></div>
    <label class="label" for="psAmt" id="psAsk">How much do they owe you?</label><input id="psAmt" class="payamt num" inputmode="decimal" autocomplete="off" placeholder="0">
    <div class="muted" id="psHint" style="font-size:13px;min-height:18px;margin:5px 4px 8px" aria-live="polite"></div>
    <textarea id="psNote" class="notes" rows="1" maxlength="100" placeholder="What for (optional)" style="margin-bottom:8px"></textarea>
    <label class="pick"><span>Take it out of an account?</span><b>No, my balances are already right</b><select id="psAcct"><option value="">No, my balances are already right</option>${m.lists.accounts.map(a => `<option value="${esc(a)}">Yes, from ${esc(a)}</option>`).join('')}</select></label>
    <button class="btn" data-ps="save">Add</button>`;
  const close = () => { d.close(); d.remove(); }, hint = t => { $('#psHint', d).textContent = t; };
  const clean = () => sel || $('#psName', d).value.replace(/[=*?~<>"]/g, '').replace(/\s+/g, ' ').replace(/^[ +@-]+/, '').trim(), amtOf = () => r2(+$('#psAmt', d).value.replace(/[₱,\s]/g, ''));
  d.onchange = e => { if (e.target.tagName === 'SELECT') e.target.parentNode.querySelector('b').textContent = e.target.selectedOptions[0].textContent; };
  const say = () => { const k = known(clean()), x = k && (m.fronted && m.fronted.owesYou || []).find(o => o.person === k), a = amtOf(); hint(!k ? '' : x && x.owes > 0.005 ? `${k} already owes you ${peso(x.owes)}.${a > 0 ? ` That makes ${peso(r2(x.owes + a))} in all.` : ' This adds to it.'}` : ''); };
  const choose = n => { sel = n; d.querySelectorAll('[data-pp]').forEach(b => { const on = b.dataset.pp === n; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); $('#psNew', d).hidden = !!n; $('#psAsk', d).textContent = n && (gx(n) > 0.005) ? `How much more does ${n} owe you?` : n ? `How much does ${n} owe you?` : 'How much do they owe you?'; say(); $(n ? '#psAmt' : '#psName', d).focus(); };
  const gx = n => ((m.fronted && m.fronted.owesYou || []).find(o => o.person === n) || {}).owes || 0;
  d.oninput = say;
  d.onclick = async e => {
    if (e.target === d) return close();
    const w = e.target.closest('[data-pp]'); if (w) return choose(w.dataset.pp);
    const f = e.target.closest('[data-fp]');
    if (f) { const on = !f.classList.contains('on'); d.querySelectorAll('[data-fp]').forEach(x => { const y = x === f && on; x.classList.toggle('on', y); x.setAttribute('aria-pressed', y); }); $('#psFace', d).innerHTML = on ? faceImg(f.dataset.fp) : ico('ipon'); $('#psFaces', d).hidden = true; return; }
    const b = e.target.closest('[data-ps]'); if (!b) return;
    if (b.dataset.ps === 'x') return close();
    if (b.dataset.ps === 'face') { const g = $('#psFaces', d); g.hidden = !g.hidden; b.setAttribute('aria-expanded', !g.hidden); return; }
    const typed = clean(), amount = amtOf(), note = $('#psNote', d).value.trim(), account = $('#psAcct', d).value, name = known(typed) || typed;
    if (!name || /^(total|person)$/i.test(name)) { if ($('#psNew', d).hidden) return hint('Tap who owes you, or New.'); hint('Type their name first.'); return $('#psName', d).focus(); }
    if (!(amount > 0)) { hint('Type how much they owe you.'); return $('#psAmt', d).focus(); }
    const fp = !sel && d.querySelector('[data-fp].on'); if (fp) setFace(name, fp.dataset.fp);
    b.disabled = true; close(); ding();
    if (S.mode === 'sheet') enqueue('person', { action: 'add_person', cid: uid(), name, amount: account ? 0 : amount, note: account ? '' : note });
    else { if (!known(typed)) { S.lists = { ...S.lists, people: S.lists.people.concat(name) }; saveSettings(); } if (!account) await dbPut('owed', { id: uid(), person: name, owes: amount, note }); }
    if (account) await commitEntry({ date: m.today, account, description: 'Paid for ' + name, out: amount, category: 'Loan or fronted', type: 'Fronted', who: name, note });
    toast(`Added. ${name} owes you ${peso(amount)}${known(typed) ? ' more' : ''}`); render(true);
  };
  document.body.appendChild(d); d.showModal(); if (who && all.indexOf(who) >= 0) choose(who); else if (!all.length) $('#psName', d).focus(); else $('#psTitle', d).focus();
  fitSheet(d);
}
function viewOwed(m) {
  OWE = [];
  const o = (m.fronted && m.fronted.owesYou || []).filter(x => Math.abs(x.owes) > 0.005);
  const offOf = x => (m.bills && m.bills.dueSoon || []).some(d => !dueDone(m, d) && netDue(m, d).person === x.person);
  const bills = m.bills && m.bills.dueSoon || [], coming = m.fronted && m.fronted.coming || [];
  const list = (arr, f) => arr.length ? arr.map(f).join('') : `<div class="item muted">Nothing here.</div>`;
  const top = `<h1>Bills</h1><div class="seg"><button data-bt="pay" class="${BT === 'pay' ? 'on' : ''}">To pay</button><button data-bt="owed" class="${BT === 'owed' ? 'on' : ''}">Owed to me</button></div>`;
  if (BT === 'pay') return top + viewPay(m);
  return top + `
  <div class="carhd" style="margin:14px 2px 8px"><h2 style="margin:0">Who owes you</h2><button class="chip small" data-act="addPerson">＋ Someone owes me</button></div><div class="card" style="padding:4px 14px">${o.length && o.every(x => x.items) ? o.map((x, i) => fold('owe' + i, esc(x.person), peso(x.owes), oweBreakdown(x, offOf(x)), '', ['green', faceImg(faceOf(x.person), x.person), x.person])).join('') : list(o, x => `<div class="item">${faceIcon(x.person)}<div class="grow"><div class="t">${esc(x.person)}</div>${offOf(x) ? `<div class="s">Already taken off what you owe ${esc(x.person)} in To pay</div>` : x.note ? `<div class="s">${esc(x.note)}</div>` : ''}</div><div class="num" style="font-weight:650">${peso(x.owes)}</div>${m.local ? `<button class="muted" data-del="owed" data-id="${x.id}">×</button>` : ''}</div>`)}</div>
  ${refundCard(m)}
  ${!m.local ? '' : `<h2>You owe / due soon</h2><div class="card" style="padding:4px 14px">${list(bills, x => `<div class="item"><div class="dot">${ico('receipt')}</div><div class="grow"><div class="t">${esc(x.item)}</div>${x.due || x.note ? `<div class="s">${esc([x.due, x.note].filter(Boolean).join(' · '))}</div>` : ''}</div>${fixable(peso(x.amount), { store: 'bills', id: x.id, item: x.item, amount: x.amount })}${m.local ? `<button class="muted" data-del="bills" data-id="${x.id}">×</button>` : ''}</div>`)}</div>`}
  ${coming.length ? `<h2>Money coming in</h2><div class="card" style="padding:4px 14px">${list(coming, x => `<div class="item"><div class="dot">${ico('income')}</div><div class="grow"><div class="t">${esc(x.item)}</div><div class="s">${esc([x.when, x.note].filter(Boolean).join(' · '))}</div></div>${(t => x.row ? fixable(t, { where: 'coming', row: x.row, item: x.item, amount: x.amount, usd: x.cur === 'USD' }) : `<div class="num">${t}</div>`)(x.cur === 'USD' ? esc(x.shown || '$' + x.amount) : peso(x.amount))}</div>`)}</div>` : ''}
  ${m.local ? `<h2>Add something you owe</h2><div class="card">
    <input id="oName" placeholder="Name or bill"><div class="row" style="margin-top:8px"><input id="oAmt" inputmode="decimal" placeholder="Amount"><input id="oNote" placeholder="Note or due date"></div>
    <button class="btn" style="margin-top:10px" data-act="addOwed">Add</button></div>` : ''}`;
}
function viewSettings(m) {
  const sheet = S.mode === 'sheet', b = m.budget;
  return `<h1>Me</h1>${meTopNL(m)}
  <h2>People and avatars</h2>
  <div class="card"><div class="muted" style="font-size:14px;margin:0 2px 2px">Tap someone to change their avatar.</div><div class="whos wrap">${m.lists.people.map(p => `<button class="who" data-face="${esc(p)}"><i>${faceImg(faceOf(p), p)}</i><span>${esc(p)}</span></button>`).join('')}<button class="who" data-act="newPerson"><i class="plus">＋</i><span>Add</span></button></div></div>
  <h2>My money</h2>
  <div class="card list">
  ${fold('savings', 'Savings', b && b.keep ? peso0(b.keep) : 'Not set', savingsCard(m), b && (b.co || []).length ? esc(b.co.join(', ')) + ' not counted as yours' : b && b.hold ? 'Holding ' + peso0(b.hold) + ' that isn\'t yours' : '')}
  ${fold('dates', 'Budget dates', b ? esc(shortDay(b.from)) + ' to ' + esc(shortDay(b.to)) : 'Not set', budgetCard(m))}
  ${fold('bal', 'Account balances', '', `${balanceInputs(m)}<p class="note">Type what's in each account now. Your entries move it from there.</p><button class="btn" data-act="saveBal">Save balances</button>`)}
  </div>
  <h2>The app</h2>
  <div class="card list">
  <button class="linkrow" data-act="intro">${icon(['amber', ico('ipon')])}<span class="grow">Meet Ipon<small>The intro video, 26 seconds</small></span></button>
  <button class="linkrow" data-act="tour">${icon(['amber', ico('guide')])}<span class="grow">How to use Ipon<small>A tap-along guide, about a minute</small></span></button>
  ${fold('profile', 'Profile', esc(S.name || ''), `<div class="label" style="margin-top:0">Your name</div><input id="sName" value="${esc(S.name)}" placeholder="Name">
    ${bwField()}
    <div class="label">Daily limit</div><input id="sLimit" inputmode="decimal" value="${esc(m.limit)}">
    ${m.outlook ? `<p class="note">Not used right now. Ipon works out ${peso(m.outlook.perDay)} a day for you.</p>` : ''}
    <div class="label">Ipon's outfit after 7 good days</div>
    <div class="seg"><button data-outfit="barong" class="${S.outfit !== 'filipiniana' ? 'on' : ''}">Barong</button><button data-outfit="filipiniana" class="${S.outfit === 'filipiniana' ? 'on' : ''}">Filipiniana</button></div>
    <button class="btn" data-act="saveSettings">Save</button>`)}
  ${fold('sheet', sheet ? 'Google Sheet' : 'Backup', '', sheet ? `<button class="btn" data-act="syncNow">Sync now</button><p class="note">This phone keeps a copy so it works offline. Nothing is stored anywhere else.</p><button class="btn ghost" data-act="disconnect">Disconnect this phone</button>`
    : `<p class="note" style="margin-top:0">On this phone now: ${esc(spanOf(m.saved))}.<br>Your records are only on this phone, and an iPhone can lose them. Save a backup file every week.</p>
      <button class="btn" data-act="backup">Save a backup file</button><div style="height:8px"></div>
      <label class="btn ghost" style="display:block;text-align:center">Restore a backup<input type="file" id="restore" accept="application/json,.json" hidden></label><div style="height:8px"></div>
      <button class="btn ghost" data-act="toSheet">Switch to my Google Sheet</button><p class="note">In your sheet: Money app → Connect my phone, then scan. What you logged here stays on this phone.</p>`, !sheet ? (backupDays() < 0 ? 'No backup yet' : backupDays() === 0 ? 'Backed up today' : 'Last backup ' + backupDays() + ' days ago') : sheet ? (m.updated ? 'Updated ' + esc(ago(m.updated)) : 'Not synced yet') : '')}
  ${fold('remind', 'Reminders', LS.get('pushOn', false) ? 'On' : 'Off', remindCard())}
  ${fold('partner', 'Partner', m.partner ? esc(m.partner.name) : '', `<button class="btn" data-act="shareMonth">${ico('hug')} Share my month</button><p class="note">Makes a picture of this month that you can send in any chat.</p>${sheet ? `<p class="note">To swap daily totals inside Ipon instead: in your sheet, Money app → Share a glimpse with my partner. To stop: Money app → Stop sharing.</p>`
            : S.partnerConn ? `<button class="btn ghost" data-act="unpair">Stop sharing</button>`
            : `<p class="note">To swap daily totals inside Ipon instead, your partner shows you a code from their sheet. Scan it to swap totals and Ipon only, never your entries.</p><button class="btn ghost" data-act="pair">Scan partner's code</button>`}`)}
  ${!sheet ? fold('lists', 'Choices on the + screen', '', `${listEditor('accounts', 'Where your money is', 'Your wallets and banks.', 'Like BDO')}
  ${listEditor('categories', 'What you spend on', 'Groups for your spending.', 'Like School')}
  ${listEditor('people', 'People you lend to or spend on', 'For money you lent, got back or spent on family.', 'Like Tita Baby')}`) : ''}
  </div>
  <p class="muted" style="text-align:center;font-size:13px">Ipon ${VERSION}</p>`;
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
function isCredit(a) { return S.credit ? S.credit.indexOf(a) >= 0 || /\bcredit\b/i.test(a) : CREDIT_GUESS.test(a); } // a card added later is named "... Credit", so it counts even when this phone saved its list before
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
      if (clear) { S.bal = S.bal || {}; delete S.bal[a]; if (S.gaps) delete S.gaps[a]; }
      else setLocalBal(a, v);
    }
  });
  saveSettings();
  if (!quiet) { toast(n ? 'Balances saved' : 'Nothing changed'); render(true); }
}
let LOCALSUMS = {};
let SETCO = []; // accounts picked in setup as not yours to spend
let ISTEP = 0;
function viewIntake(m) { // one question at a time. Every answer stays on the page, so finishIntake reads them all at the end
  const note = t => `<div class="muted" style="font-size:14px;margin:8px 2px 0">${t}</div>`, money = !live(m.budget, m.today);
  const st = [
    ['What should I call you?', `<input id="sName" value="${esc(S.name)}" placeholder="Your first name" aria-label="Your name" autocomplete="given-name">`],
    ['Do you help pay for your family?', bwField()],
    ['What is in your accounts now?', `${note('Open your bank apps and copy what each one says. Leave out any you do not want to track.').replace('margin:8px', 'margin:0')}${balanceInputs(m)}${m.local ? `<div class="row" style="margin-top:12px;gap:8px"><input id="ladd-accounts" placeholder="Add a bank or e-wallet" autocomplete="off"><button class="btn ghost" style="width:auto" data-ladd="accounts">Add</button></div>` : ''}`],
    money && ['Is any of it not for spending?', `<div class="label" style="margin-top:0">Accounts that are not your money</div>
      <div class="cos">${m.lists.accounts.filter(a => !isCredit(a)).map(a => `<button class="chip ${SETCO.indexOf(a) >= 0 ? 'on' : ''}" data-setco="${esc(a)}" aria-pressed="${SETCO.indexOf(a) >= 0}">${esc(a)}</button>`).join('')}</div>
      ${note("Tap any account that only holds work, business or someone else's money. If it's all yours, tap Next.")}
      <div class="label">Savings you don't want to touch</div><input id="sKeep" inputmode="decimal" placeholder="0">${note('Only savings inside those accounts. I never count it as money you can spend.')}`],
    money && ['When is your next payday?', `<input type="date" id="sPay" aria-label="Next payday" min="${addDays(m.today, 1)}" value="${m.today.slice(0, 7)}-${daysIn(m.today)}">${note('I will make your money last until then.')}`],
    ['How much do you want to spend a day?', `<input id="sLimit" inputmode="decimal" aria-label="Daily limit" value="${esc(m.limit)}">${note('Everyday spending only, not bills. If you typed what is in your accounts, I work this out for you instead.')}`],
    ['Pick my glow-up outfit', `<div class="seg"><button data-outfit="barong" class="${S.outfit !== 'filipiniana' ? 'on' : ''}">Barong</button><button data-outfit="filipiniana" class="${S.outfit === 'filipiniana' ? 'on' : ''}">Filipiniana</button></div>${note('I wear it after 7 good days in a row.')}`]
  ].filter(Boolean), n = st.length;
  ISTEP = Math.min(ISTEP, n - 1);
  return `<div class="stage small" id="stage"><img id="ipsrc" class="ipsrc" src="ipon/01-hero.jpg" alt=""><canvas id="ipon" class="ipcv" aria-hidden="true"></canvas></div>
  ${st.map((x, k) => `<section data-ist="${k}" ${k === ISTEP ? '' : 'hidden'}>
    <div class="row" style="margin:14px 2px 0"><span class="muted num" style="font-size:14px">Step ${k + 1} of ${n}</span></div><div class="bar" style="height:6px;margin:6px 0 14px"><i style="width:${(k + 1) / n * 100}%"></i></div>
    <h1 tabindex="-1" style="font-size:24px;outline:0">${x[0]}</h1><div class="card">${x[1]}</div>
    <div class="row" style="gap:8px">${k ? '<button class="btn ghost" style="width:auto" data-act="istBack">Back</button>' : ''}<button class="btn" data-act="${k === n - 1 ? 'intakeDone' : 'istNext'}">${k === n - 1 ? 'Finish' : 'Next'}</button></div></section>`).join('')}
  <p class="muted" style="text-align:center;font-size:13px">You can change all of this later in Me.</p>`;
}
function payOk(m) { const to = $('#sPay').value; if (to && to >= m.today && daysBetween(m.today, to) <= 93) return true; toast('Pick a payday in the next 3 months'); return false; }
function intakeGo(d, m) {
  const all = [...document.querySelectorAll('[data-ist]')]; if (d > 0 && $('#sPay', all[ISTEP]) && !payOk(m)) return;
  ISTEP = Math.max(0, Math.min(all.length - 1, ISTEP + d)); all.forEach((x, k) => { x.hidden = k !== ISTEP; });
  window.scrollTo(0, 0); $('h1', all[ISTEP]).focus({ preventScroll: true });
}
function finishIntake(m) {
  const keepEl = $('#sKeep'), keep = keepEl ? num('#sKeep') : 0, to = keepEl ? $('#sPay').value : '', typed = [...document.querySelectorAll('[data-bal]')].some(x => x.value.trim() && !isCredit(x.dataset.bal));
  if (keepEl && (typed || keep) && !payOk(m)) return;
  readProfile(m); saveBalances(m, true);
  if (keepEl && typed) {
    const body = { action: 'set_budget', from: m.today, to, days: [], co: SETCO.filter(a => !isCredit(a)), keep, hold: 0, plus: 0 };
    if (S.mode === 'sheet') enqueue('budget', body); else S.budget = { from: m.today, to, days: [], co: body.co, keep, hold: 0, plus: 0, on: true };
  }
  S.profileDone = true; delete S.setup; ISTEP = 0; saveSettings(); go('today');
}
function pushConn() { return S.mode === 'sheet' ? S.conn : S.partnerConn; }
function remindCard() {
  if (LS.get('pushOn', false)) return `<div style="margin-bottom:10px">Ipon reminds you at 9 PM if you haven't logged yet.</div><button class="btn ghost" data-act="pushOn">Send me a test</button>`;
  if (!pushConn()) return `<div class="muted" style="font-size:14px">Reminders come from a Google Sheet. Connect a sheet, or scan your partner's code, to turn them on.</div>`;
  if (!('Notification' in window) || !('PushManager' in window) || !navigator.standalone && !matchMedia('(display-mode: standalone)').matches)
    return `<div class="muted" style="font-size:14px">Open Ipon from its Home Screen icon to turn on reminders. (iPhone only allows reminders there.)</div>`;
  getPushKey();
  return `<div class="muted" style="font-size:14px;margin-bottom:10px">A nudge at 9 PM if you haven't logged. It never shows amounts.</div><button class="btn ghost" data-act="pushOn">Turn on reminders</button>`;
}
// The sheet's public push key, fetched when Me opens so the tap can go straight to the iPhone's own question.
let pushKey = null;
function getPushKey() { if (!pushKey) pushKey = call(pushConn(), { action: 'push_key' }).then(r => r.key || '').catch(() => { pushKey = null; return null; }); return pushKey; }
function loadScript(src) { return new Promise((res, rej) => { const el = document.createElement('script'); el.src = src; el.onload = res; el.onerror = rej; document.head.appendChild(el); }); }
async function enablePush() {
  const perm = await Notification.requestPermission(); // first, while the tap still counts
  if (perm !== 'granted') return toast('Reminders blocked. Allow them in Settings > Notifications > Ipon.');
  try {
    const key = await getPushKey();
    if (key === null) return toast('No signal. Try again when you are online.');
    if (!key) { pushKey = null; return toast('The sheet needs its update first.'); }
    const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const reg = await navigator.serviceWorker.ready, old = await reg.pushManager.getSubscription();
    if (old) await old.unsubscribe();
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
    const r = await call(pushConn(), { action: 'push_add', endpoint: sub.endpoint });
    if (!r.ok) throw new Error(r.error);
    LS.set('pushOn', true); toast('Reminders on. A first one is on its way now.'); render(true);
  } catch (e) { toast('Reminders did not turn on: ' + String(e.message || e).slice(0, 80)); }
}
function listEditor(key, title, help, ph) {
  return `<div class="sect"><div style="font-weight:700">${esc(title)}</div><div class="muted" style="font-size:13px;margin:2px 0 10px">${esc(help)}</div>
    <div class="chips" style="flex-wrap:wrap">${S.lists[key].map(v => `<span class="chip">${esc(v)} <button data-ldel="${key}" data-v="${esc(v)}" aria-label="Remove ${esc(v)}" style="color:var(--soft);margin-left:4px">×</button></span>`).join('')}</div>
    <div class="row" style="margin-top:4px"><input id="ladd-${key}" placeholder="${esc(ph)}" autocomplete="off"><button class="btn ghost" style="width:auto" data-ladd="${key}">Add</button></div></div>`;
}
// Putting Ipon on the Home Screen. On iPhone the icon keeps its own records, apart from Safari, so this comes before setup.
const UA = String((typeof navigator !== 'undefined' && navigator.userAgent) || ''), IOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1), DROID = /Android/.test(UA);
const installed = () => !!navigator.standalone || matchMedia('(display-mode: standalone)').matches;
let INSTALL = null, STAYWEB = false;
if (typeof addEventListener === 'function') addEventListener('beforeinstallprompt', e => { e.preventDefault(); INSTALL = e; if (!S.mode) renderWelcome(); });
const SHARE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3.5M8 7l4-4 4 4M7 10.5H5.5v10h13v-10H17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>', PLUSBOX = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM12 8.5v7M8.5 12h7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const DOTS = '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="currentColor"><circle cx="5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="19" cy="12" r="1.9"/></g></svg>', VDOTS = DOTS.replace('<g ', '<g transform="rotate(90 12 12)" '), DOWN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9.5 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const PAGEBTN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7.5h14M5 12h14M5 16.5h9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
// What to tap depends on the browser. play = the pretend phone, real = the short list after it, where = the corner the real button is in ('' when it moves around)
function installSteps(ua, ios, droid, canPrompt) {
  if (/FBAN|FBAV|FB_IAB|FBIOS|Instagram|Messenger|Orca-Android|\bLine\/|TikTok|musical_ly|Bytedance|Viber|Snapchat|Twitter|LinkedInApp|\bGSA\//i.test(ua) || (ios && !/Safari\//.test(ua)) || (droid && /; ?wv\)/.test(ua)))
    return { kind: 'inapp', real: [[DOTS, 'Tap the menu', 'Look in a corner of this screen.'], ['↗', `Tap Open in ${ios ? 'Safari' : 'Chrome'}`, 'It may say Open in browser.']] };
  if (!ios && !droid) return null;
  if (droid && canPrompt) return { kind: 'prompt', real: [] };
  const last = ['', 'Tap Add, then open Ipon there', ''], home = ['home', 'There I am! Tap me', 'Open me from here every time.'];
  if (droid) return { kind: 'droid', where: 'tr', play: [['bar', 'Tap the three dots', ''], ['menu', 'Tap Add to Home screen', 'It may say Install app.'], ['card', 'Tap Install', 'It may say Add.'], home], real: [[VDOTS, 'Tap the three dots', ''], [PLUSBOX, 'Add to Home screen', ''], ['', 'Tap Install, then open Ipon there', '']] };
  const other = /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/.test(ua), v = +(/Version\/(\d+)/.exec(ua) || [])[1] || 0, pad = !/iPhone|iPod/.test(ua), dots = !other && !pad && v >= 26, left = dots && v >= 27, // Safari 27 moved Share into the Page Menu, left of the address
     more = dots || other || pad;
  const add = ['list', 'Tap Add to Home Screen', 'On your phone, scroll down to find it.'], view = ['sheet', 'Tap View More', 'It opens the longer list.'], ok = ['add', 'Tap Add', dots ? 'Keep Open as Web App on.' : 'It is at the top right.'];
  const find = dots ? `${left ? 'Left of' : 'Beside'} the address. See Share already? Tap that.` : other && !/CriOS/.test(ua) ? 'By the address, or inside the menu.' : '';
  return { kind: 'ios', bar: other ? 'tl' : pad ? 'tr' : left ? 'bl' : dots ? 'br' : 'bc', where: /CriOS/.test(ua) ? 'tl' : other ? '' : pad ? 'tr' : left ? 'bl' : dots ? 'br' : 'bc',
    play: [['bar', left ? 'Tap the page button' : dots ? 'Tap the three dots' : 'Tap Share', ''], ...(dots ? [['share', 'Now tap Share', '']] : []), ...(more ? [view] : []), add, ok, home],
    real: [left ? [PAGEBTN, 'Tap this, then Share', find] : dots ? [DOTS, 'Tap the dots, then Share', find] : [SHARE, 'Tap Share', find], ...(more ? [[DOWN, 'Tap View More', '']] : []), [PLUSBOX, 'Add to Home Screen', 'Scroll down to find it.'], last] };
}
let PF_AT = 0;
function phoneHtml(g, what) { // a pretend phone with one glowing button, in the place the real one is
  const hot = (x, c, l) => `<button class="pfhot ${c || ''}" data-act="pf"${l ? ` aria-label="${l}"` : ''}>${x}</button>`, gh = x => `<span class="pfgh">${x}</span>`, ln = x => `<span class="pfln">${x}</span>`, me = '<img src="icons/icon-180.png" alt="">';
  const at = g.kind === 'droid' ? 'tr' : g.bar, b = (icon, l, on) => on ? hot(icon, 'sq', l) : gh(icon), first = what === 'bar', adr = '<em>ipon</em>';
  const bar = `<div class="pfbar">${at === 'tl' ? b(SHARE, 'Share', first) + adr + gh(DOTS) : at === 'tr' ? adr + b(g.kind === 'droid' ? VDOTS : SHARE, g.kind === 'droid' ? 'Three dots menu' : 'Share', first) : at === 'bl' ? b(PAGEBTN, 'Page menu', first) + adr + gh('❐') : at === 'br' ? gh('‹') + adr + b(DOTS, 'Three dots menu', first) : gh('‹') + gh('›') + b(SHARE, 'Share', first) + gh('▢') + gh('❐')}</div>`;
  const page = '<div class="pfpg"><b>Ipon</b><i style="width:58%"></i><i style="width:80%"></i><s></s></div>', top = at[0] === 't', ring = (x, l) => `<span class="pfc"><i>${x}</i>${l}</span>`;
  const over = { share: () => `<div class="pfmn ${at}">${hot('Share' + SHARE)}${ln('Add Bookmark')}${ln('Find on Page')}</div>`,
    menu: () => `<div class="pfmn tr">${ln('New tab')}${ln('Bookmarks')}${hot('Add to Home screen')}${ln('Settings')}</div>`,
    card: () => `<div class="pfmn mid"><p>${me}<b>Ipon</b></p>${hot('Install', 'ctr')}</div>`,
    sheet: () => `<div class="pfmn sh"><p>${me}<b>Ipon</b></p><div class="pfcs">${ring('❐', 'Copy')}${ring('▭', 'Send')}${ring('☰', 'Reading List')}<span class="pfc">${hot(DOWN, 'sq', 'View More')}View More</span></div></div>`,
    list: () => `<div class="pfmn sh">${ln('Add to Bookmarks')}${ln('Find in Page')}${ln('Print')}${hot('Add to Home Screen' + PLUSBOX)}</div>`,
    add: () => `<div class="pfmn sh"><div class="row">${gh('Cancel')}${hot('Add')}</div><p>${me}<b>Ipon</b></p></div>` };
  if (what === 'home') return `<div class="pf home">${'<i></i>'.repeat(5)}${hot(me + '<b>Ipon</b>', 'ap')}<i></i><i></i></div>`;
  return `<div class="pf">${top ? bar : ''}${page}${top ? '' : bar}${over[what] ? over[what]() : ''}</div>`;
}
function renderInstall(g) {
  const play = g.play || [], n = play.length, prac = PF_AT < n, st = play[PF_AT], ready = g.kind === 'prompt';
  const rows = g.real.map(x => `<li><i aria-hidden="true">${x[0] || '<img src="icons/icon-180.png" alt="">'}</i><span class="grow">${x[1]}${x[2] ? `<small>${x[2]}</small>` : ''}</span></li>`).join('');
  const title = g.kind === 'inapp' ? 'Open me in your browser' : ready ? 'Put me on your phone' : prac ? st[1] : 'Now do it for real', say = g.kind === 'inapp' ? 'I cannot be added from inside this app.' : ready ? 'I open like an app, even with no signal.' : prac ? st[2] || (PF_AT ? '' : 'Practice first. This phone is pretend.') : g.where ? 'Follow the arrow.' : 'Same taps, on your own screen.';
  $('#screen').innerHTML = `<div class="insthd"><img src="ipon/01-hero.jpg" alt=""><div class="grow"><small>${prac ? 'Put me on your phone' : 'Home Screen'}</small><h1 tabindex="-1">${title}</h1><p>${say || '&nbsp;'}</p></div></div>
  ${prac ? phoneHtml(g, st[0]) + `<div class="pfdots" aria-hidden="true">${play.map((_, k) => `<i class="${k <= PF_AT ? 'on' : ''}"></i>`).join('')}</div>` : rows ? `<ol class="card inst">${rows}</ol>` : ''}
  ${ready ? '<button class="btn" data-act="install">Install Ipon</button>' : ''}${g.kind === 'inapp' ? '<button class="btn" data-act="copyLink">Copy the link instead</button>' : ''}
  <div class="row instbt">${n ? `<button class="btn ghost" data-act="${prac ? 'pfSkip' : 'pfAgain'}">${prac ? 'Skip practice' : 'Practice again'}</button>` : ''}<button class="btn ghost" data-act="stayWeb">Use it here</button></div>
  ${prac ? '' : `<p class="muted" style="text-align:center;font-size:13px;margin:12px 0 0">${IOS ? 'What you log here will not move to the Home Screen by itself.' : 'You can install it later from your browser menu.'}</p>`}
  ${!prac && g.where ? `<div class="instar ${g.where}" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="${g.where[0] === 't' ? 'M12 20V4M5 11l7-7 7 7' : 'M12 4v16M5 13l7 7 7-7'}" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></div>` : ''}`;
  document.body.classList.toggle('arrtop', !prac && !!g.where && g.where[0] === 't'); document.body.classList.toggle('arrbot', !prac && !!g.where && g.where[0] === 'b');
  const again = () => { renderInstall(g); window.scrollTo(0, 0); $('#screen h1').focus({ preventScroll: true }); };
  $('#screen').onclick = async e => {
    const a = e.target.closest('[data-act]'); if (!a) return; const act = a.dataset.act;
    if (act === 'pf') { PF_AT++; again(); }
    else if (act === 'pfSkip') { PF_AT = n; again(); }
    else if (act === 'pfAgain') { PF_AT = 0; again(); }
    else if (act === 'stayWeb') { STAYWEB = true; document.body.classList.remove('arrtop', 'arrbot'); renderWelcome(); window.scrollTo(0, 0); }
    else if (act === 'copyLink') { try { await navigator.clipboard.writeText(location.origin + location.pathname); toast(`Copied. Paste it in ${IOS ? 'Safari' : 'Chrome'}`); } catch (x) { toast('Could not copy. Use the menu instead'); } }
    else if (act === 'install' && INSTALL) { const p = INSTALL; INSTALL = null; p.prompt(); const c = await p.userChoice.catch(() => ({})); if (c.outcome === 'accepted') toast('Now open Ipon from your Home Screen'); else renderWelcome(); }
  };
}
function renderWelcome() {
  document.body.classList.add('welcome');
  const g = !STAYWEB && !FOUND && !installed() && installSteps(UA, IOS, DROID, !!INSTALL); if (g) return renderInstall(g);
  $('#screen').innerHTML = `<h1>Hi, I'm Ipon!</h1>
  <div class="stage" id="stage"><img id="ipsrc" class="ipsrc" src="ipon/01-hero.jpg" alt=""><canvas id="ipon" class="ipcv" aria-hidden="true"></canvas></div><div class="bubble">I grow fluffier when you log and stay on budget.</div>
  ${foundCard()}<h2>Where should your money live?</h2>
  <button class="card" style="width:100%;text-align:left" data-act="startLocal"><b>On this phone</b><div class="muted" style="font-size:14px;margin-top:4px">Easiest. No account, works offline. Only you see it.</div></button>
  <button class="card" style="width:100%;text-align:left" data-act="connect"><b>My Google Sheet</b><div class="muted" style="font-size:14px;margin-top:4px">In your sheet, open Money app → Connect my phone, then scan the code.</div></button>
  <p class="muted" style="text-align:center;font-size:13px">You can change this later in Me.</p>`;
  startBreath();
  $('#screen').onclick = e => { const a = e.target.closest('[data-act]'); if (!a) return; if (a.dataset.act === 'openFound') openFound(); else if (a.dataset.act === 'startLocal') { S.mode = 'local'; S.started = todayYmd(); if (!S.profileDone) S.setup = 1; saveSettings(); go(S.profileDone ? 'today' : 'intake'); } else scan('owner'); };
}

// ---------------- actions ----------------
document.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.matches && e.target.matches('textarea[enterkeyhint="done"]')) { e.preventDefault(); e.target.blur(); } }); // the keyboard's tick means done: close it, no blank line
window.addEventListener('scroll', () => { const a = document.getElementById('amt'); if (a) a.classList.toggle('stuck', a.getBoundingClientRect().top <= (parseFloat(getComputedStyle(a).top) || 0) + .5); }, { passive: true }); // glass only once things slide under it
function bind(m) {
  const sc = $('#screen');
  sc.oninput = e => { const t = e.target; // name and family budget save as you type
    if (t.id === 'sName') { S.name = t.value.trim(); saveSettings(); pushProfile(); }
    if (t.id === 'sFam') { S.familyBudget = +t.value || 0; saveSettings(); pushProfile(); } };
  sc.onchange = e => {
    const t = e.target;
    if (t.id === 'sLimit' && route === 'settings') { readProfile(m); return toast('Daily limit saved'); }
    if (t.id === 'shotIn' && t.files && t.files[0]) return fromShot(m, t.files[0]);
    if (t.id === 'ckIn' && t.files && t.files.length) return fromCheck(m, [...t.files]);
    if (t.id === 'ckAcct') { SC.acct = t.value; return; }
    if (!t.dataset || !t.dataset.f || !F) return;
    F[t.dataset.f] = t.value; F.what = $('#what') ? $('#what').value : F.what;
    if (t.dataset.f === 'type' && (WHO_TYPES.indexOf(t.value) < 0 || t.value === 'Transfer')) F.who = '';
    if (t.dataset.f === 'acct') F.acctSet = true;
    if (t.dataset.f === 'acct' && F.type === 'Transfer' && F.who === t.value) F.who = '';
    render();
  };
  sc.onclick = async e => {
    const fc = e.target.closest('[data-face]'); if (fc) { e.preventDefault(); return askFace(fc.dataset.face); } // preventDefault: the row must not fold open
    const t = e.target.closest('button,[data-act]'); if (!t || t.tagName === 'LABEL') return;
    if (t.id === 'stage' || t.closest('#stage')) return;
    if (t.dataset.key) return key(t.dataset.key);
    if (t.dataset.chip) { const g = t.dataset.chip, v = t.dataset.v; F[g] = F[g] === v && g === 'who' ? '' : v; if (g === 'type' && WHO_TYPES.indexOf(v) < 0) F.who = ''; F.what = $('#what') ? $('#what').value : F.what; return render(); }
    if (t.dataset.for || t.dataset.who !== undefined ) {
      const inn = IN_TYPES.indexOf(F.type) >= 0, fam = F.type === 'Family'; F.what = $('#what') ? $('#what').value : F.what; WHOX = $('#whos') ? $('#whos').scrollLeft : 0;
      if (t.dataset.for === 'loan') return borrow(m, { amt: F.amt, acct: F.acct, date: F.date, note: $('#what') ? $('#what').value.trim() : '' });
      if (t.dataset.for === 'them' && inn && !F.edit) return paidBack(m, { amt: F.amt, typed: +F.amt > 0, acct: F.acct, acctSet: F.acctSet, date: F.date, note: F.what.trim() });
      if (t.dataset.for === 'me') { F.type = inn ? 'Income' : 'Mine'; F.who = ''; if (NOT_SPEND.test(F.cat) !== inn) F.cat = ''; }
      else if (t.dataset.for === 'family') { F.type = 'Family'; if (NOT_SPEND.test(F.cat)) F.cat = ''; } // the person stays, but is optional
      else if (t.dataset.for) { if (WHO_TYPES.indexOf(F.type) < 0 || fam) F.type = inn ? 'Payback' : 'Fronted'; }
      else { F.who = fam && F.who === t.dataset.who ? '' : t.dataset.who; F.type = inn ? 'Payback' : fam ? 'Family' : 'Fronted'; }
      backInto(m); return render();
    }
    if (t.dataset.paid) return paidBack(m, { who: t.dataset.paid });
    if (t.dataset.more) return askPerson(m, t.dataset.more);
    if (t.dataset.oi) { const x = OWE[+t.dataset.oi]; if (x.opening) return askOpening(x); return editRow({ pending: x.pending, cid: x.cid, row: x.row, id: x.id, date: x.date, account: x.account, what: x.what, note: x.note, category: x.category, type: x.type, who: x.person, made: x.made, in: x.amount < 0 ? -x.amount : 0, out: x.amount > 0 ? x.amount : 0 }); }
    if (t.dataset.owes !== undefined) { BT = 'owed'; return go('owed'); }
    if (t.dataset.setcat !== undefined && CAR && CAR.cats.indexOf(t.dataset.setcat) >= 0) return CAR.pick(t.dataset.setcat);
    if (t.dataset.setcat !== undefined) { F.cat = t.dataset.setcat; F.what = $('#what') ? $('#what').value : F.what; return render(); }
    if (t.dataset.dir) { const dir = t.dataset.dir, now = F.type === 'Transfer' ? 'move' : IN_TYPES.indexOf(F.type) >= 0 ? 'in' : 'out'; if (now !== dir) { F.type = { in: 'Income', move: 'Transfer', out: 'Mine' }[dir]; F.cat = ''; F.who = ''; } F.what = $('#what').value; return render(); }
    if (t.dataset.bt) { BT = t.dataset.bt; PF = null; return render(); }
    if (t.dataset.bm) { BM = addMonth(BM, +t.dataset.bm); return render(); }
    if (t.dataset.loan) { const p = (m.payables || []).find(x => x.id === t.dataset.loan); return p && payLoan(m, p); }
    if (t.dataset.pay) {
      const p = billsFor(m, BM).find(x => x.id === t.dataset.pay); if (!p) return;
      const set = paid => payDo(m, { action: 'pay_tick', id: p.id, month: p.month || BM, paid });
      if (t.dataset.on) { set(false); return toast('Unticked. If you logged it, that entry is still in your log.'); }
      if (isLoanBill(p)) return payLoan(m, p);
      return askPay(m, { item: p.item, amount: Math.max(0, p.amount - (p.spent || 0)), from: p.from, done: () => set(true) });
    }
    if (t.dataset.due) { const x = m.bills.dueSoon.find(y => y.item === t.dataset.due); return x && askPay(m, { item: x.item, amount: x.amount }); }
    if (t.dataset.dueedit) { const x = m.bills.dueSoon.find(y => y.item === t.dataset.dueedit); if (x) PF = { due: true, item: x.item, amount: x.amount }; return render(); }
    if (t.dataset.payedit) { const p = m.payables.find(x => x.id === t.dataset.payedit); if (loanOpen(p)) return loanForm(m, p); PF = { ...p, usual: p.amount, amount: !p.month && (p.amts || {})[BM] || p.amount }; return render(); }
    if (t.dataset.tick) {
      let it = null, sec = ''; m.plan.sections.forEach(s => s.items.forEach(i => { if (String(m.local ? i.id : i.row) === t.dataset.tick) { it = i; sec = s.name || ''; } }));
      if (!it || it.paid || it.seen || it.dollars || /coming in/i.test(sec)) return tick(m, t.dataset.tick, t.dataset.item);
      const due = !m.local && (m.bills && m.bills.dueSoon || []).find(x => x.item.toLowerCase() === it.item.toLowerCase());
      return askPay(m, { item: it.item, amount: due ? due.amount : +it.amount || 0, sec, done: () => tick(m, t.dataset.tick, t.dataset.item) });
    }
    if (t.dataset.del) { await dbDel(t.dataset.del, t.dataset.id); return render(true); }
    if (t.dataset.ldel) { const k = t.dataset.ldel; S.lists = { ...S.lists, [k]: S.lists[k].filter(x => x !== t.dataset.v) }; saveSettings(); return render(true); }
    if (t.dataset.ladd) { const k = t.dataset.ladd, v = $('#ladd-' + k).value.trim(); if (!v) return; $('#ladd-' + k).value = ''; if (S.lists[k].indexOf(v) < 0) S.lists = { ...S.lists, [k]: [...S.lists[k], v] }; saveSettings(); toast('Added ' + v); return render(true); }
    if (t.dataset.iv) { IV = t.dataset.iv; IW = 0; return render(true); }
    if (t.dataset.iw) { IW = Math.max(0, IW + +t.dataset.iw); return render(true); }
    if (t.dataset.gaplog) { const g = gapList(m).find(x => x.a === t.dataset.gaplog); if (!g) return; F = { ...newForm(m), amt: String(Math.abs(g.amt)), type: g.amt < 0 ? 'Mine' : 'Income', acct: g.a, gap: true }; return go('log'); }
    if (t.dataset.gapoff) { const a = t.dataset.gapoff; if (!confirm('Stop asking about this? It will never be counted as spending.')) return; if (m.local) { delete S.gaps[a]; saveSettings(); } else enqueue('gap', { action: 'gap_clear', account: a }); return render(true); }
    if (t.dataset.refagain) return refusedDo(t.dataset.refagain, 'again');
    if (t.dataset.refnew) return refusedDo(t.dataset.refnew, 'new');
    if (t.dataset.refoff) return refusedDo(t.dataset.refoff, 'off');
    if (t.dataset.bcok) { window.BCK[t.dataset.bcok] = 'ok'; return render(true); }
    if (t.dataset.bcdiff) { window.BCK[t.dataset.bcdiff] = 'diff'; return render(true); }
    if (t.dataset.bclog) return balGap(m, t.dataset.bclog, true);
    if (t.dataset.askdue) return ASK[+t.dataset.askdue] && askDue(m, ASK[+t.dataset.askdue]);
    if (t.dataset.bcfix) return balGap(m, t.dataset.bcfix, false);
    if (t.dataset.bw) {
      const box = $('#famBox'); if (!box) return setBw(t.dataset.bw === '1');
      S.breadwinner = t.dataset.bw === '1'; saveSettings();
      box.hidden = !famOn(); t.parentElement.querySelectorAll('[data-bw]').forEach(b => { b.classList.toggle('on', b === t); b.setAttribute('aria-pressed', b === t); }); return; // no redraw, so nothing typed is lost
    }
    if (t.dataset.outfit) { S.outfit = t.dataset.outfit; saveSettings(); return render(true); }
    if (t.dataset.skind) { SC = { kind: t.dataset.skind, text: '', res: null }; return render(); }
    if (t.dataset.goIn) { if (t.dataset.goIn === 'history' || t.dataset.goIn === 'insights') HM = null; if (t.dataset.goIn === 'insights') INFROM = route; GOTO = t.dataset.to || ''; return go(t.dataset.goIn); }
    if (t.dataset.hm) { HM = addMonth(HM, +t.dataset.hm); return render(); }
    if (t.dataset.sdel) { scanKeep(); SC.res.splice(+t.dataset.sdel, 1); return render(true); }
    const act = t.dataset.act;
    if (act === 'moveMoney') { F = { ...newForm(m), type: 'Transfer' }; return go('log'); }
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
      toast('Saved ' + peso(amt)); SC = { kind: 'receipt', text: '', res: null }; gainXp(1); pendingClip = 'ipon/v02-happy.mp4?2'; return go('today');
    }
    if (act === 'ckSave') return ckSave(m);
    if (act === 'ckAgain') { SC = { kind: 'check', acct: SC.acct }; return render(); }
    if (act === 'ckOpen') { SC = { kind: 'check', acct: S.lastAccount }; return go('scan'); }
    if (act === 'ckDone') { LS.set('checkDay', m.today); toast('Nice, all logged'); return render(true); }
    if (act === 'balLater') { LS.set('balAsk', Date.now() - 5.5 * 864e5); return render(true); }
    if (act === 'balDone') { LS.set('balAsk', Date.now()); window.BCK = {}; toast('Balances checked'); return render(true); }
    if (act === 'scanSaveList') {
      scanKeep(); const rows = SC.res.filter(x => +x.amount > 0); if (!rows.length) return;
      ding(); S.lastAccount = $('#srAcct').value; saveSettings();
      for (const x of rows) await commitEntry({ out: Math.round(+x.amount * 100) / 100, description: x.what, category: x.category, account: S.lastAccount, note: 'Scanned list' });
      toast('Added ' + rows.length + ' entries'); SC = { kind: 'list', text: '', res: null }; gainXp(rows.length); pendingClip = 'ipon/v02-happy.mp4?2'; return go('today');
    }
    if (act === 'save') { if (+F.amt > 0 && !F.edit) ding(); return saveEntry(m); }
    if (act === 'guide') { G = { k: '', step: '', total: F.amt, amt: F.amt, acct: F.acct, date: F.date, cat: '', note: $('#what') ? $('#what').value.trim() : '', ppl: [], me: true, part: {}, how: {}, into: {}, who: '', extra: '' }; return openGuide(); }
    if (act === 'edit') return editRow(ROWS[+t.dataset.i]);
    if (act === 'cancelEdit') { const b = F.back || 'today'; F = null; return go(b); }
    if (act === 'deleteEntry') return deleteEdit(F.edit);
    if (act === 'unloan') { const e = F.edit, who = loanWho(e); return paidBack(m, { who, amt: String(+e.in), typed: true, acct: e.account || 'Cash', acctSet: true, date: e.date, redo: [e.pending ? 'a' + e.cid : e.id], unloan: +e.in }); }
    if (act === 'fixBack') { const e = F.edit; return paidBack(m, { was: { id: e.id, cid: e.cid, type: e.type, who: e.who, in: +e.in }, who: e.who, amt: String(+e.in), typed: true, acct: e.account || 'Cash', acctSet: true, date: e.date, redo: [e.pending ? 'a' + e.cid : e.id] }); }
    if (act === 'fixSplit') { const s = splitOf(F.edit); if (!s) return; G = { ...JSON.parse(JSON.stringify(s.g)), step: 'total', touched: true, redo: s.ids }; return openGuide(); }
    if (act === 'tour') return startTour();
    if (act === 'intro') return playIntro(true);
    if (act === 'refundNew') return refundForm(m, {});
    if (act === 'saveBal') return saveBalances(m);
    if (act === 'istNext' || act === 'istBack') return intakeGo(act === 'istNext' ? 1 : -1, m);
    if (act === 'intakeDone') return finishIntake(m);
    if (act === 'quiet') {
      if (S.mode === 'sheet') enqueue('quiet', { action: 'quiet', date: m.today }); else await dbPut('quiet', { date: m.today });
      ding(); gainXp(1); pendingClip = 'ipon/v02-happy.mp4?2'; toast('Logged a no-spend day. Ipon is proud.'); return render();
    }
    if (t.dataset.credit) { const a = t.dataset.credit; S.credit = S.credit || m.lists.accounts.filter(isCredit); const i = S.credit.indexOf(a); if (i >= 0) S.credit.splice(i, 1); else S.credit.push(a); saveSettings(); return render(true); }
    if (t.dataset.setco) { const a = t.dataset.setco, on = SETCO.indexOf(a) < 0; SETCO = on ? SETCO.concat(a) : SETCO.filter(x => x !== a); t.classList.toggle('on', on); return t.setAttribute('aria-pressed', on); }
    if (t.dataset.co) { const c = BD = bdNow(m), a = t.dataset.co; c.from = $('#bdFrom').value; c.to = $('#bdTo').value; c.co = c.co.indexOf(a) >= 0 ? c.co.filter(x => x !== a) : c.co.concat(a); if (saveBudget(m)) toast(c.co.indexOf(a) >= 0 ? a + ' no longer counts as yours' : a + ' counts as yours again'); return render(true); }
    if (t.dataset.rfed) { const r = (m.refunds || []).find(x => x.id === t.dataset.rfed); return r && refundForm(m, r); }
    if (t.dataset.rfin) { const r = (m.refunds || []).find(x => x.id === t.dataset.rfin); if (!r) return; G = { k: 'refund', step: 'acct', rid: r.id, due: r.amount, since: r.since, landed: 'yes', forSet: true, who: r.who || '', amt: String(r.amount), note: r.item, acct: '', date: m.today, total: '', cat: '', ppl: [], me: true, part: {}, how: {}, into: {}, extra: '', rest: '' }; return openGuide(); }
    if (t.dataset.ea) return fixAmount(m, EA[+t.dataset.ea]);
    if (t.dataset.bded) { const i = +t.dataset.bded, x = bdNow(m).days[i]; if (!x) return;
      return askFix({ title: 'Fix this trip', fields: [{ id: 'limit', label: 'Limit a day', money: 1, value: x.limit }, { id: 'name', label: 'Name', value: x.name }, { id: 'from', label: 'First day', type: 'date', value: x.from }, { id: 'to', label: 'Last day', type: 'date', value: x.to }],
        check: v => !v.from || !v.to || v.to < v.from ? 'Check the first and last day.' : '', done: v => { BD = bdNow(m); BD.days[i] = v; if (saveBudget(m)) toast('Trip updated'); render(true); } }); }
    if (t.dataset.bdrm) { BD = bdNow(m); BD.from = $('#bdFrom').value; BD.to = $('#bdTo').value; BD.plus = num('#bdPlus'); BD.days.splice(+t.dataset.bdrm, 1); if (saveBudget(m)) toast('Trip removed'); return render(true); }
    if (act === 'bdAdd') {
      const a = $('#bdA').value, b = $('#bdB').value, l = +String($('#bdLim').value).replace(/[₱,\s]/g, '');
      if (!a || !b || b < a) return toast('Pick the first and last day');
      if (!(l > 0)) return toast('Type the limit a day');
      if (!saveBudget(m)) return; // saveBudget adds the typed trip
      toast('Saving the trip…'); return render(true); // saves right away: a trip left unsaved vanished when the app closed
    }
    if (act === 'bdSave') { if (saveBudget(m)) { toast('Saved'); return render(true); } return; }
    if (act === 'saveSettings') { readProfile(m); toast('Saved'); return render(true); }
    if (act === 'saveLists') {
      const sp = v => v.split(',').map(s => s.trim()).filter(Boolean);
      S.lists = { ...S.lists, accounts: sp($('#lAcc').value), categories: sp($('#lCat').value), people: sp($('#lPeo').value) }; saveSettings(); toast('Lists saved'); return;
    }
    if (act === 'pushOn') return enablePush();
    if (act === 'syncNow') { toast('Syncing…'); return sync(); }
    if (act === 'disconnect') { if (confirm('Disconnect this phone from your sheet? Your sheet keeps everything.')) { ['cache', 'queue', 'refused'].forEach(LS.del); delete S.conn; S.mode = null; saveSettings(); render(); } return; }
    if (act === 'pair') return scan('partner');
    if (act === 'toSheet') return scan('owner');
    if (act === 'unpair') { delete S.partnerConn; LS.del('partnerGlimpse'); saveSettings(); return render(true); }
    if (act === 'backup') return backup();
    if (act === 'openFound') return openFound();
    if (act === 'dueSave') {
      const amount = r2(+$('#bAmt').value.replace(/[₱,\s]/g, '')); if (!(amount > 0)) return toast('Type how much it is');
      const item = PF.item; PF = null; enqueue('due', { action: 'due_amount', item, amount }); toast('Saved'); return render(true);
    }
    if (act === 'borrow') return borrow(m);
    if (act === 'shareMonth') return shareMonth();
    if (act === 'payNew') { PF = { isNew: true, id: uid(), item: '', amount: '', day: '', month: '', from: '' }; return render(); }
    if (act === 'payCancel') { PF = null; return render(); }
    if (act === 'payDel') { if (!confirm('Remove ' + PF.item + ' from your bills?')) return; const id = PF.id; PF = null; return payDo(m, { action: 'pay_del', id }); }
    if (act === 'paySave') {
      const item = $('#bItem').value.trim(), amount = +$('#bAmt').value.replace(/[₱,\s]/g, '');
      if (!item) return toast('Type what it is first');
      if (!(amount > 0)) return toast('Type how much it is');
      const f = PF, rep = $('#bRep').value, only = !rep && $('#bScope') && $('#bScope').value === 'month';
      const body = { action: 'pay_save', id: f.id, item, amount: only ? f.usual : amount, day: $('#bDay').value.trim(), month: rep, from: $('#bFrom').value };
      const moved = f.isNew || ['item', 'day', 'month', 'from'].some(k => (body[k] || '') !== (f[k] || '')) || body.amount !== f.usual;
      const had = (f.amts || {})[BM] || 0, want = only && amount !== f.usual ? amount : 0;
      PF = null; toast(want ? `Saved for ${monthName(BM)} only` : 'Saved');
      if (moved) payDo(m, body);
      if (want !== had && !f.isNew) payDo(m, { action: 'pay_month', id: f.id, month: BM, amount: want });
      return render(true);
    }
    if (act === 'addPlan') {
      const item = $('#pItem').value.trim(), amount = +$('#pAmt').value || 0; if (!item) return;
      await dbPut('plan', { id: uid(), item, amount, section: $('#pSec').value.trim() || 'Plan', paid: false, made: Date.now() }); return render(true);
    }
    if (act === 'newPerson') return newPerson(m, name => { if (route !== 'log' || !F) return render(true); const inn = IN_TYPES.indexOf(F.type) >= 0; F.what = $('#what') ? $('#what').value : F.what; F.who = name; F.type = inn ? 'Payback' : F.type === 'Family' ? 'Family' : 'Fronted'; WHOX = 1e5; backInto(m); render(); });
    if (act === 'allCats') return CAR && askCat(m);
    if (act === 'addPerson') return askPerson(m);
    if (act === 'addOwed') {
      const name = $('#oName').value.trim(), amount = +$('#oAmt').value || 0, note = $('#oNote').value.trim(); if (!name) return;
      await dbPut('bills', { id: uid(), item: name, amount, due: note }); return render(true);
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
  const isIn = isLoan(F.edit) ? +F.edit.in > 0 : IN_TYPES.indexOf(F.type) >= 0;
  $('#amt').innerHTML = a ? (isIn ? '+' : '') + '₱' + esc(Number(a.replace(/\.$/, '')).toLocaleString('en-PH', { maximumFractionDigits: 2 })) + (a.endsWith('.') ? '.' : '') : '<span class="muted">₱0</span>';
}
async function saveEntry(m) {
  F.what = $('#what').value.trim();
  const amount = Math.round((+F.amt || 0) * 100) / 100;
  if (!(amount > 0)) return toast('Type an amount first');
  if (isLoan(F.edit)) { // the words and the type stay; what you owe follows the amount
    const o = F.edit, inn = +o.in > 0, d = r2(amount - (+o.in || +o.out));
    if (d) loanShift(m, loanWho(o), inn ? d : -d);
    return saveEdit(o, { date: F.date, account: F.acct, description: o.what || o.description, in: inn ? amount : '', out: inn ? '' : amount, category: '', type: 'Transfer', who: '', note: F.what });
  }
  if (F.type === 'Payback' && !F.edit) return paidBack(m, { who: F.who, amt: F.amt, typed: true, acct: F.acct, acctSet: F.acctSet, date: F.date, note: F.what });
  const isIn = IN_TYPES.indexOf(F.type) >= 0;
  const cat = isIn ? (F.type === 'Payback' ? 'Payback' : F.cat || 'Other income') : F.type === 'Transfer' ? '' : F.type === 'Fronted' ? 'Loan or fronted' : F.cat;
  if (!isIn && F.type !== 'Transfer' && F.type !== 'Fronted' && !F.cat) return toast('Pick what it was first');
  if (F.type === 'Transfer' && (!F.who || F.who === F.acct)) return toast('Pick the account it went to');
  if (WHO_TYPES.indexOf(F.type) >= 0 && F.type !== 'Family' && !F.who && !F.edit) return toast(isIn ? 'Tap who paid you first' : 'Tap who it was for first');
  const who = WHO_TYPES.indexOf(F.type) >= 0 || F.type === 'Transfer' ? F.who : '';
  const label = F.type === 'Transfer' ? (who ? (isCredit(who) ? 'Paid ' + who : 'Moved to ' + who) : 'Moved to another account') : F.type === 'Fronted' ? 'Paid for ' + (who || 'someone') : F.type === 'Payback' ? 'Paid back by ' + (who || 'someone') : cat;
  const entry = { date: F.date, account: F.acct, description: label || F.type, in: isIn ? amount : '', out: isIn ? '' : amount, category: cat, type: F.type, who, note: F.what };
  if (F.edit) { const o = F.edit; if ((o.account || 'Cash') === entry.account && o.type !== 'Transfer' && F.type !== 'Transfer' && askGap(m, entry.account, r2((+entry.in || 0) - (+entry.out || 0) - (+o.in || 0) + (+o.out || 0)), o.date)) entry.gap = true; return saveEdit(o, entry); }
  if (F.gap === true || F.gap === undefined && askGap(m, entry.account, (+entry.in || 0) - (+entry.out || 0), entry.date)) entry.gap = true;
  const cid = uid();
  if (S.mode === 'sheet') enqueue('log', { action: 'log', cid, ...entry });
  else await putLocal({ id: cid, ...entry, what: entry.description, in: +entry.in || 0, out: +entry.out || 0, made: Date.now() });
  const u = LS.get('usage', {}); u.cat = u.cat || {}; u.acct = u.acct || {}; if (F.cat) u.cat[F.cat] = (u.cat[F.cat] || 0) + 1; u.acct[F.acct] = (u.acct[F.acct] || 0) + 1; LS.set('usage', u);
  if (F.type === "Mine" || !S.lastAccount) S.lastAccount = F.acct; saveSettings(); // paying for someone from Maya must not make Maya the default for your own spending
  const bare = !isIn && F.type !== 'Transfer' && noBal(m, F.acct);
  toast('Saved ' + peso(amount) + (S.mode === 'sheet' && !navigator.onLine ? ' · will send when online' : '') + (bare ? `. ${F.acct} has no balance yet. Add it in Me so your totals are right.` : ''), bare ? 6000 : 0);
  F = null; pendingClip = 'ipon/v02-happy.mp4?2'; gainXp(1);
  if (S.partnerConn) setTimeout(sync, 500);
  go('today');
}
// Edits: the sheet finds the row by its Log ID, or by date + amount + description; the phone shows the change at once.
function patchRows(r, entry) {
  const same = x => (r.id && x.id === r.id && (!r.row || x.row === r.row)) || (!r.id && x.row === r.row && x.date === r.date && (+x.in || 0) === (+r.in || 0) && (+x.out || 0) === (+r.out || 0));
  const fix = list => list.map(x => same(x) ? (entry ? { ...x, ...entry, what: entry.description, in: +entry.in || 0, out: +entry.out || 0 } : null) : x).filter(Boolean);
  const c = LS.get('cache', null); if (c) { c.todayRows = fix(c.todayRows || []).filter(x => x.date === c.today);
    const f = c.fronted && c.fronted.owesYou; if (f && r.row) { // what they owe moves at once too
      f.forEach(x => { const i = (x.items || []).findIndex(y => y.row === r.row && (y.id || '') === (r.id || '')); if (i < 0) return; x.owes = r2(x.owes - x.items[i].amount); x.items.splice(i, 1); });
      const x = entry && f.find(y => y.person === entry.who), a = !entry ? 0 : entry.type === 'Fronted' ? +entry.out || 0 : entry.type === 'Payback' ? -entry.in || 0 : 0;
      if (x && a && x.items && !(x.since && entry.date < x.since)) { x.owes = r2(x.owes + a); x.items.push({ date: entry.date, what: entry.description, note: entry.note, amount: a, account: entry.account, category: entry.category, row: r.row, id: r.id }); x.items.sort((p, q) => p.date < q.date ? 1 : p.date > q.date ? -1 : (q.row || 0) - (p.row || 0)); }
    }
    LS.set('cache', c); }
  const h = LS.get('hist', {}); Object.keys(h).forEach(k => { h[k].rows = fix(h[k].rows); h[k].at = 0; }); LS.set('hist', h);
}
async function putLocal({ gap, ...row }) { const before = gap ? acctSums(await dbAll('tx')) : 0; await dbPut('tx', row); if (gap) keepLocal(before, acctSums(await dbAll('tx'))); }
const unsent = r => r.pending ? LS.get('queue', []).findIndex(x => x.kind === 'log' && x.body.cid === r.cid) : -1; // not in the sheet yet: change it right in the queue
async function saveEdit(r, entry) {
  dropSplit(r); const n = unsent(r);
  if (n >= 0) { const q = LS.get('queue', []); q[n].body = { ...q[n].body, ...entry }; LS.set('queue', q); if (q[n].tried) enqueue('edit', { action: 'edit', row: 0, id: 'a' + r.cid, orig: {}, ...entry }); else sync(); }
  else if (S.mode === 'sheet') { if (r.pending) r = { ...r, id: 'a' + r.cid, row: 0 };
    enqueue('edit', { action: 'edit', row: r.row, id: r.id, orig: { date: r.date, in: +r.in || 0, out: +r.out || 0, what: r.what }, ...entry });
    patchRows(r, entry);
  } else await putLocal({ ...r, ...entry, what: entry.description, in: +entry.in || 0, out: +entry.out || 0 });
  await moveOlder(r, { ...r, ...entry });
  const back = F.back || 'today', op = F.open; F = null; toast('Updated'); go(back); if (op) OPEN = op;
}
async function deleteEdit(r) {
  const loan = isLoan(r), older = olderIn(r);
  if (!confirm('Delete this entry? This removes it from ' + (S.mode === 'sheet' ? 'your sheet.' : 'this phone.') + (loan ? ` What you owe ${loanWho(r)} ${+r.in ? 'goes down' : 'goes back up'} by the same amount.` : '') + (older ? ` The older ${peso(older)} that ${r.who} owed, added with it, goes too.` : ''))) return;
  if (loan) loanShift(await model(), loanWho(r), +r.in ? -r.in : +r.out);
  dropSplit(r); if (r.pending) await dropEntry('a' + r.cid);
  else if (S.mode === 'sheet') { enqueue('delete', { action: 'delete', row: r.row, id: r.id, orig: { date: r.date, in: +r.in || 0, out: +r.out || 0, what: r.what } }); patchRows(r, null); }
  else await dbDel('tx', r.id);
  await takeOlder(r.who, older);
  const back = F.back || "today", op = F.open; F = null; toast("Deleted"); go(back); if (op) OPEN = op;
}
function editRow(r) {
  if (r.pending && !r.cid) return toast('Still sending this one. Try again in a moment.');
  if (S.mode === 'sheet' && !r.row && !r.pending) return toast('Sync first, then try again.');
  F = { amt: (a => !a ? '' : a % 1 ? a.toFixed(2) : String(a))(+r.in || +r.out || 0), type: r.type || 'Mine', cat: r.category || '', acct: r.account || 'Cash', who: r.who || '', what: isLoan(r) ? r.note || '' : r.note || ((r.what || r.description) !== r.category && !/^(Paid for|Paid back by|Moved to|Paid \S+$)/.test(r.what || r.description || '') ? r.what || r.description || '' : ''), date: r.date, edit: r, back: route, open: { ...OPEN } };
  go('log');
}
async function commitEntry(e) {
  const cid = uid() + (e.olderBy === undefined ? '' : (e.olderBy < 0 ? 'OLM' : 'OLD') + Math.round(Math.abs(e.olderBy) * 100));
  const entry = { date: e.date || todayYmd(), account: e.account || S.lastAccount || 'Cash', description: e.description || e.category || 'Spending', in: e.in || '', out: e.in ? '' : e.out, category: e.category || '', type: e.type || 'Mine', who: e.who || '', note: e.note || '', ...(e.bill ? { bill: true } : {}), ...(e.gap ? { gap: true } : {}) };
  if (S.mode === 'sheet') enqueue('log', { action: 'log', cid, ...entry });
  else await putLocal({ id: cid, ...entry, what: entry.description, in: +entry.in || 0, out: +entry.out || 0, made: Date.now() });
  return S.mode === 'sheet' ? 'a' + cid : cid; // the ID it gets in the sheet
}
async function tick(m, id, item) {
  if (m.local) { const all = await dbAll('plan'); const it = all.find(x => x.id === id); if (it) { it.paid = !it.paid; await dbPut('plan', it); } return render(true); }
  const row = +id; let cur = false;
  m.plan.sections.forEach(s => s.items.forEach(i => { if (i.row === row) cur = !!i.paid; }));
  enqueue('tick', { action: 'tick', row, item, paid: !cur }); render(true);
}
async function backup() {
  const data = await snapshot();
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const name = 'ipon-backup-' + todayYmd() + '.json';
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: name }); LS.set('backupAt', Date.now()); toast('Backup made'); return render(true); } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); LS.set('backupAt', Date.now()); render(true);
}
async function restore(file) {
  if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    if (d.app !== 'ipon') throw new Error('not an Ipon backup');
    if (!confirm('Replace what is on this phone with the backup from ' + (d.made || '').slice(0, 10) + '?')) return;
    await putBack(d); FOUND = null; toast('Backup restored'); render();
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
  F = { ...newForm(m), amt: String(r.amount), type: isIn ? 'Income' : 'Mine', cat: cats.indexOf(r.category) >= 0 ? r.category : '', acct: r.account || startAcct(m),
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
    if (role === 'owner') { S.mode = 'sheet'; S.conn = conn; LS.del('cache'); (S.refunds || []).forEach(r => enqueue('refund', { action: 'refund_save', ...r })); delete S.refunds; } // refunds still waiting move to the sheet too
    else S.partnerConn = conn;
    if (role === 'owner' && !S.profileDone) S.setup = 1; // closing Ipon halfway comes back to setup
    saveSettings(); toast(role === 'owner' ? 'Connected to your sheet' : 'Sharing glimpses with your partner');
    go(role === 'owner' && !S.profileDone ? 'intake' : 'today'); sync();
  } catch (e) { toast('Could not connect. Check your signal and scan again.'); }
}

// ---------------- where am I ----------------
const SCREENS = { today: 'Home', plan: 'Money', owed: 'Bills', settings: 'Me', history: 'History', insights: 'Insights', scan: 'Scan', intake: 'Setup' };
function whereAmI() { // once the title scrolls away, a bar on top keeps the screen's name and the part you are reading
  const bar = $('#where'), up = $('#toTop'); if (!bar || !up) return;
  const h1 = $('#screen h1'), y = window.scrollY, on = S.mode && route !== 'log' && route !== 'intake' && y > 40 && (!h1 || h1.getBoundingClientRect().bottom < bar.offsetHeight);
  bar.classList.toggle('on', !!on); up.classList.toggle('on', y > window.innerHeight * .5); up.tabIndex = y > window.innerHeight * .5 ? 0 : -1;
  if (up.classList.contains('on')) { // never sit on a button like Save
    const x = up.offsetLeft, t = up.offsetTop, hit = [...document.querySelectorAll('#screen .btn')].map(b => b.getBoundingClientRect()).filter(b => b.width && b.right > x && b.top < t + 56 && b.bottom > t - 8).sort((a, b) => a.top - b.top)[0];
    up.style.translate = hit ? `0 ${Math.round(hit.top - 10 - t - 48)}px` : '';
  }
  if (!on) return;
  let part = route === 'owed' ? (BT === 'pay' ? 'To pay' : 'Owed to me') : '';
  const line = bar.offsetHeight + 24;
  document.querySelectorAll('#screen h2, #screen details.fold[open]').forEach(e => {
    if (!e.offsetParent) return; const b = e.getBoundingClientRect(); if (b.top > line) return;
    if (e.tagName === 'H2') part = e.innerText.trim(); else if (b.bottom > line) { const g = $('summary .grow', e); part = g && g.firstChild ? g.firstChild.textContent.trim() : part; }
  });
  const t = SCREENS[route] || 'Home'; if (bar.dataset.v === t + part) return; bar.dataset.v = t + part;
  bar.innerHTML = `<b>${esc(t)}</b>${part && part !== t ? `<span>${esc(part)}</span>` : ''}`;
}
function toTop() { window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
{ let q = 0; const later = () => { if (!q) q = requestAnimationFrame(() => { q = 0; whereAmI(); }); };
  if (typeof MutationObserver === 'function' && $('#screen') && $('#toTop')) { addEventListener('scroll', later, { passive: true }); addEventListener('resize', later); new MutationObserver(later).observe($('#screen'), { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] }); $('#toTop').onclick = toTop; } }

// ---------------- how-to guide ----------------
// Runs on the real screens: it lights up one real button at a time and waits for the tap. Everything else is covered, and the practice entry is never saved.
// The intro video: once for everybody, the first time they open this version. New people see it before setup. Me > Meet Ipon plays it again.
let INTRO = null, INTROASKED = false;
const SEENBOX = 'iponseen'; // Safari and the Home Screen icon keep separate settings on iPhone, but can share this box, so it does not play twice. Holds only "seen".
async function introAsk() {
  if (S.intro || INTRO || INTROASKED || TOUR || document.querySelector('dialog[open]')) return;
  INTROASKED = true;
  const seen = !S.mode && window.caches ? await Promise.race([caches.match('intro-seen', { cacheName: SEENBOX }).catch(() => null), new Promise(ok => setTimeout(ok, 400))]) : null;
  if (seen || matchMedia('(prefers-reduced-motion: reduce)').matches) { S.intro = 1; saveSettings(); if (S.mode) setTimeout(bwAsk, 300); return; }
  playIntro();
}
function playIntro(again) {
  if (INTRO || document.querySelector('dialog[open]')) return;
  const d = document.createElement('dialog'); d.id = 'intro'; d.setAttribute('aria-label', 'Meet Ipon, a 26 second video');
  d.innerHTML = `<div class="ivbox"><video playsinline webkit-playsinline preload="auto" poster="ipon/intro.jpg"></video>
    <div class="ivbar"><button class="ivb" data-iv="sound"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500z" fill="currentColor"/><path class="ivoff" d="m16 9.500 5 5M21 9.500l-5 5" /><path class="ivon" d="M15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/></svg><span>Tap for sound</span></button><button class="ivb" data-iv="skip">${again ? 'Close' : 'Skip'}</button></div>
    <button class="ivplay" data-iv="play" hidden aria-label="Play the video"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.500v13l11-6.500z" fill="currentColor"/></svg></button>
    <button class="btn ivgo" data-iv="done" hidden>${again ? 'Done' : S.mode ? 'Open my Ipon' : 'Get started'}</button></div>`;
  const v = $('video', d), play = $('.ivplay', d), snd = $('[data-iv="sound"]', d), go = $('.ivgo', d);
  let url = '', late = 0; v.muted = true; v.setAttribute('muted', '');
  const sound = on => { if (on) audioAs('auto'); v.muted = !on; if (on) v.volume = 1; snd.classList.toggle('on', on); $('span', snd).textContent = on ? 'Sound on' : 'Tap for sound'; };
  const end = keep => { // keep = it never got to play, so try again next time
    if (INTRO !== d) return; INTRO = null; clearTimeout(late); v.pause(); v.removeAttribute('src'); v.load(); if (url) URL.revokeObjectURL(url);
    if (!keep && !S.intro) { S.intro = 1; saveSettings(); if (window.caches) caches.open(SEENBOX).then(c => c.put('intro-seen', new Response('1'))).catch(() => {}); }
    if (d.open) d.close(); d.remove(); if (!again && S.mode) setTimeout(bwAsk, 600);
  };
  const start = () => v.play().then(() => { play.hidden = true; }).catch(() => { if (INTRO === d && !v.error) play.hidden = false; }); // Low Power Mode blocks autoplay: show a Play button
  d.onclick = e => { const b = e.target.closest('[data-iv]'); if (!b) return; const k = b.dataset.iv; if (k === 'sound') { sound(v.muted); if (v.paused && !v.ended) start(); } else if (k === 'play') { sound(true); start(); } else end(); };
  d.addEventListener('cancel', e => { e.preventDefault(); end(); });
  v.onplaying = () => clearTimeout(late); v.onended = () => { go.hidden = false; $('.ivbar', d).hidden = true; go.focus({ preventScroll: true }); };
  v.onerror = () => { if (INTRO !== d || !v.getAttribute('src')) return; if (again) toast('The video needs internet the first time'); end(true); };
  late = setTimeout(() => { if (play.hidden && v.readyState < 3) v.onerror(); }, 15000);
  INTRO = d; document.body.appendChild(d); d.showModal(); d.focus();
  const sw = navigator.serviceWorker && navigator.serviceWorker.controller; // iPhone can't play a video straight from the offline copy, so hand it the whole file
  if (!sw) { v.src = 'ipon/intro.mp4?3'; start(); } else fetch('ipon/intro.mp4?3').then(r => { if (!r.ok) throw 0; return r.blob(); }).then(b => { if (INTRO !== d) return; url = URL.createObjectURL(b); v.src = url; start(); }).catch(() => { if (INTRO === d) { if (again) toast('The video needs internet the first time'); end(true); } });
}
// ---- Share my month: a picture of this month, drawn on the phone. It leaves the phone only when the person shares it ----
const SHAREPARTS = [['flow', 'In and out'], ['spend', 'Spending'], ['bills', 'Bills'], ['have', 'Balances and savings'], ['co', 'Company money'], ['owe', 'What I owe'], ['owed', 'Owed to me']];
const OWEDTO = /^owed to (.+)$/i;
function shareData(m, rows) { // the same totals as Insights, Bills and Money
  const co = m.budget && m.budget.co || [], mine = r => co.indexOf(r.account) < 0, sum = (a, k) => r2(a.reduce((t, r) => t + (+r[k] || 0), 0)), kept = l => l.filter(x => x[1] > 0.004);
  const spend = spendRows(rows), pie = pieParts(spend), accts = (m.lists.accounts || []).concat((m.balances || []).map(x => x.account));
  const own = rows.filter(mine), inn = own.filter(r => +r.in > 0);
  const sent = own.filter(r => r.type === 'Transfer' && +r.out > 0 && r.who && !isCredit(r.who) && accts.indexOf(r.who) < 0 && spend.indexOf(r) < 0);
  const ins = kept([['Income', sum(inn.filter(r => r.type === 'Income'), 'in')], ['Refunds and other', sum(inn.filter(r => ['Income', 'Payback', 'Transfer'].indexOf(r.type) < 0), 'in')]]);
  const outs = kept([['Spending', r2(pie.total)], ['Sent to other people', sum(sent, 'out')]]);
  const lent = kept([['I paid for other people', sum(own.filter(r => r.type === 'Fronted'), 'out')], ['People paid me back', sum(inn.filter(r => r.type === 'Payback'), 'in')], ['I borrowed', sum(inn.filter(isLoan), 'in')], ['I paid back', sum(own.filter(isLoan), 'out')]]); // utang only moves money around, so it is never income or spending
  const cats = pie.parts.filter(x => !x.rest).map(x => [x.c, x.v, x.s]).concat(...pie.parts.filter(x => x.rest).map(x => x.rest.map(k => [k, r2(spend.filter(q => realCat(q) === k).reduce((t, q) => t + (+q.out || 0), 0)), 0])));
  const tot = l => r2(l.reduce((t, x) => t + x[1], 0));
  const pr = m.payables ? payRows(m, m.today.slice(0, 7)) : [], local = m.local ? (m.bills && m.bills.dueSoon || []).map(x => ({ item: x.item, amt: +x.amount || 0, left: +x.amount || 0, done: false })) : [];
  const all = pr.concat(local), debt = r => r.loan || OWEDTO.test(r.item), bill = all.filter(r => !debt(r)), open = bill.filter(r => !r.done && r.left > 0.004), paid = bill.filter(r => r.done);
  const by = {}, add = (n, v) => { if (v > 0.004) by[n] = r2((by[n] || 0) + v); };
  (m.payables || []).filter(loanOpen).forEach(p => add(p.item.slice(LOANBILL.length), p.amount));
  all.filter(r => !r.loan && !r.done && OWEDTO.test(r.item)).forEach(r => add(r.item.match(OWEDTO)[1].trim(), r.left));
  const netted = all.filter(r => r.off).map(r => r.off); // already taken off what I owe them
  const owed = kept((m.fronted && m.fronted.owesYou || []).filter(x => netted.indexOf(x.person) < 0).map(x => [x.person, r2(x.owes)])).sort((a, b) => b[1] - a[1]);
  const owe = Object.keys(by).map(k => [k, by[k]]).sort((a, b) => b[1] - a[1]);
  const bal = m.balances || [], b = live(m.budget, m.today) ? m.budget : m.budget || {}, cardL = kept(bal.filter(x => isCredit(x.account)).map(x => [x.account, r2(-x.balance)])).sort((p, q) => q[1] - p[1]);
  const acctL = bal.filter(x => !isCredit(x.account) && co.indexOf(x.account) < 0).map(x => [x.account, r2(x.balance)]).sort((p, q) => q[1] - p[1]), have = tot(acctL);
  // company accounts: their own box, never mixed with personal income and spending
  const coL = bal.filter(x => !isCredit(x.account) && co.indexOf(x.account) >= 0).map(x => [x.account, r2(x.balance)]).sort((p, q) => q[1] - p[1]), work = rows.filter(r => !mine(r));
  const gone = work.filter(r => +r.out > 0), names = {}; gone.filter(r => r.type === 'Fronted').forEach(r => { const n = r.who || 'other people'; names[n] = r2((names[n] || 0) + +r.out); });
  const coLent = kept(Object.keys(names).map(n => ['Lent to ' + n, names[n]])).sort((p, q) => q[1] - p[1]), moved = sum(gone.filter(r => r.type === 'Transfer' && accts.indexOf(r.who) >= 0 && co.indexOf(r.who) < 0), 'out'), used = gone.filter(r => r.type !== 'Fronted' && !(r.type === 'Transfer' && accts.indexOf(r.who) >= 0)); // used = really gone, not lent or moved
  const coM = kept([['Came in this month', sum(work.filter(r => r.type !== 'Transfer' && r.type !== 'Payback'), 'in')], ['Paid back by people', sum(work.filter(r => r.type === 'Payback'), 'in')], ...coLent, ['Moved to my own accounts', moved], ['Spent from it', sum(used, 'out')], ['Work costs I paid myself', sum(own.filter(r => r.category === JOB && r.type !== 'Transfer' && r.type !== 'Fronted'), 'out')]]);
  const took = r2(tot(coLent) + moved), owedAll = tot(owed), coSay = used.length || !took ? '' : !moved ? 'None of it was spent. It was lent, and people owe it back.' : owedAll >= took ? 'Nothing was spent from it. People owe me ' + peso0(owedAll) + ', more than what I took out.' : 'Nothing was spent from it directly.';
  return { coL, coM, coSay, coT: tot(coL), month: m.today.slice(0, 7), today: m.today, name: S.name || '', ins, outs, lent, cats, acctL, cardL, inT: tot(ins), outT: tot(outs), pie, open: open.sort((x, y) => y.left - x.left).map(r => [r.item, r2(r.left)]), openT: r2(open.reduce((t, r) => t + r.left, 0)), paidN: paid.length, paidT: r2(paid.reduce((t, r) => t + r.amt, 0)),
    keep: +b.keep || 0, hold: +b.hold || 0, have, hasBal: bal.length > 0, cards: tot(cardL), owe, oweT: tot(owe), owed, owedT: tot(owed) };
}
const SHC = { bg: '#fbf7f2', card: '#ffffff', ink: '#2a241d', soft: '#5f554a', line: '#ece4da', good: '#0a6b39', bad: '#b3271b', s: ['#a59a8d', '#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2'] }; // always the light look, so it reads the same in any chat
// each part of the picture: [strong colour, soft card colour, little white drawing on a 24 grid]
const SHT = {
  flow: ['#0b7a70', '#dcf3ef', 'M8 19V5M4 9l4-4 4 4M16 5v14M12 15l4 4 4-4'],
  spend: ['#b84e0c', '#fde8d7', 'M12 3a9 9 0 1 0 9 9h-9zM16 3.5A9 9 0 0 1 20.5 8H16z'],
  bills: ['#83600a', '#faefc4', 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6'],
  have: ['#1f5fb8', '#deebfc', 'M4 7h15v12H4zM4 7l11-3v3M15 13h4'],
  cards: ['#ad2d68', '#fce1ec', 'M3 6h18v12H3zM3 10.5h18M6 14.5h4'],
  co: ['#6040bf', '#e9e2fc', 'M3 8h18v11H3zM9 8V5h6v3M3 13h18'],
  lent: ['#48596f', '#e3e8ef', 'M4 9h15M15 5l4 4-4 4M20 16H5M9 12l-4 4 4 4'],
  owe: ['#b3321f', '#fde0db', 'M6 18L18 6M9 6h9v9'],
  owed: ['#1d7038', '#dcf3de', 'M18 6L6 18M15 18H6V9'],
};
function drawShare(c, d, off, img) { // draws top to bottom and returns the height it used
  const W = 1080, P = 48, IN = 44, X = P + IN, R = W - P - IN; let y = 56;
  const font = (px, w) => { c.font = `${w || 400} ${px}px -apple-system, "SF Pro Text", system-ui, "Helvetica Neue", Arial, sans-serif`; };
  const fit = (t, w) => { t = String(t); if (c.measureText(t).width <= w) return t; while (t.length > 1 && c.measureText(t + '…').width > w) t = t.slice(0, -1); return t.trimEnd() + '…'; };
  const wrap = (t, w) => { font(32, 400); const o = []; let ln = ''; t.split(' ').forEach(k => { const n = ln ? ln + ' ' + k : k; if (ln && c.measureText(n).width > w) { o.push(ln); ln = k; } else ln = n; }); return o.concat(ln); };
  const text = (t, x, yy, px, w, col, al, max) => { font(px, w); c.fillStyle = col || SHC.ink; c.textAlign = al || 'left'; c.textBaseline = 'alphabetic'; c.fillText(max ? fit(t, max) : t, x, yy); };
  const box = (x, yy, w, h, r, col) => { c.fillStyle = col; c.beginPath(); c.moveTo(x + r, yy); c.arcTo(x + w, yy, x + w, yy + h, r); c.arcTo(x + w, yy + h, x, yy + h, r); c.arcTo(x, yy + h, x, yy, r); c.arcTo(x, yy, x + w, yy, r); c.closePath(); c.fill(); };
  const head = (k, title, t) => { const q = SHT[k]; box(X, t + 28, 60, 60, 18, q[0]); c.save(); c.translate(X + 10, t + 38); c.scale(40 / 24, 40 / 24); c.lineWidth = 2; c.lineCap = c.lineJoin = 'round'; c.strokeStyle = '#ffffff'; c.stroke(new Path2D(q[2])); c.restore(); text(title, X + 80, t + 72, 40, 720, q[0]); };
  const card = (h, k, body) => { box(P, y, W - 2 * P, h, 40, SHT[k][1]); const top = y; body(top); y = top + h + 28; };
  const row = (n, v, yy, o) => { o = o || {}; font(36, 650); const vw = c.measureText(peso0(v)).width; text(n, X + (o.dot ? 40 : 0), yy, 36, o.w || 400, o.w ? SHC.ink : SHC.soft, 'left', R - X - vw - 30 - (o.dot ? 40 : 0)); if (o.dot) box(X, yy - 24, 24, 24, 8, o.dot); text(peso0(v), R, yy, 36, 650, o.col || SHC.ink, 'right'); };
  const list = (k, title, total, col, items, foot) => { const l = items, n = l.length, fl = [].concat(foot || []).filter(Boolean).reduce((a, t) => a.concat(wrap(t, R - X)), []), h = 112 + n * 60 + fl.length * 46 + (fl.length ? 14 : 0) + (n || fl.length ? 14 : 0);
    card(h, k, t => { head(k, title, t); if (total !== null) text(peso0(total), R, t + 72, 44, 750, col, 'right'); let r = t + 144; l.forEach(x => { row(x[0], x[1], r); r += 60; }); fl.forEach(t2 => { text(t2, X, r, 32, 400, SHC.soft); r += 46; }); }); };
  c.fillStyle = SHC.bg; c.fillRect(0, 0, W, c.canvas.height);
  if (img) { c.save(); box(P, y, 168, 168, 44, '#ffffff'); c.clip(); c.drawImage(img, P, y, 168, 168); c.restore(); }
  text(monthName(d.month), P + 200, y + 82, 66, 780, SHC.ink, 'left', W - 2 * P - 200);
  text((d.name ? d.name + "'s money" : 'My money') + ', as of ' + shortDay(d.today), P + 200, y + 134, 36, 400, SHC.soft, 'left', W - 2 * P - 200); y += 208;
  if (!off.flow) {
    const n = d.ins.length + d.outs.length;
    card(290 + n * 60 + (d.ins.length ? 16 : 0) + (d.outs.length ? 16 : 0) + 66 + 84, 'flow', t => {
      head('flow', 'In and out', t); t += 84; const mid = W / 2 + 20; text('Money in', X, t + 68, 36, 400, SHC.soft); text(peso0(d.inT), X, t + 136, 62, 780, SHC.good, 'left', mid - X - 30); text('Money out', mid, t + 68, 36, 400, SHC.soft); text(peso0(d.outT), mid, t + 136, 62, 780, SHC.ink, 'left', R - mid);
      const mx = Math.max(1, d.inT, d.outT), w = v => Math.max(12, (R - X) * v / mx); box(X, t + 168, R - X, 18, 9, '#ffffff'); if (d.inT) box(X, t + 168, w(d.inT), 18, 9, '#14a358'); box(X, t + 198, R - X, 18, 9, '#ffffff'); if (d.outT) box(X, t + 198, w(d.outT), 18, 9, '#f08a2c');
      let r = t + 276; if (d.ins.length) { d.ins.forEach(x => { row(x[0], x[1], r, { dot: '#14a358' }); r += 60; }); r += 16; } if (d.outs.length) { d.outs.forEach(x => { row(x[0], x[1], r, { dot: '#f08a2c' }); r += 60; }); r += 16; }
      c.fillStyle = '#b9ddd7'; c.fillRect(X, r - 44, R - X, 2); const net = Math.round(d.inT) - Math.round(d.outT); row(!net ? 'Difference' : net > 0 ? 'More in than out' : 'More out than in', Math.abs(net), r + 14, { w: 700, col: net >= 0 ? SHC.good : SHC.bad });
    });
  }
  if (!off.spend) {
    const p = d.pie, n = p.parts.length, k = d.cats.length;
    if (!p.total) card(166, 'spend', t => { head('spend', 'Spending', t); text('Nothing spent yet.', X, t + 136, 34, 400, SHC.soft); });
    else card(112 + 380 + k * 60 + 20, 'spend', t => {
      head('spend', 'Where it went', t); const cx = W / 2, cy = t + 280, rad = 138; let a = -Math.PI / 2; const gap = n > 1 ? 0.018 : 0;
      p.parts.forEach(x => { const len = x.v / p.total * Math.PI * 2; c.beginPath(); c.arc(cx, cy, rad, a + gap / 2, Math.max(a + gap / 2 + 0.005, a + len - gap / 2)); c.lineWidth = 54; c.lineCap = 'butt'; c.strokeStyle = SHC.s[x.s] || SHC.s[0]; c.stroke(); a += len; });
      text('Spent', cx, cy - 18, 32, 400, SHC.soft, 'center'); let px = 46; for (font(px, 780); px > 20 && c.measureText(peso0(p.total)).width > 196; font(px, 780)) px--; text(peso0(p.total), cx, cy + 34, px, 780, SHC.ink, 'center');
      let r = t + 524; d.cats.forEach(x => { row(x[0] + ', ' + (x[1] / p.total < 0.01 ? 'under 1' : Math.round(x[1] / p.total * 100)) + '%', x[1], r, { dot: SHC.s[x[2]] || SHC.s[0] }); r += 60; });
    });
  }
  if (!off.bills) list('bills', 'Bills still to pay', d.openT, d.openT ? SHC.bad : SHC.good, d.open, d.paidN ? `${d.paidN} already paid, ${peso0(d.paidT)}` : d.open.length ? '' : 'No bills this month.');
  if (!off.have && (d.hasBal || d.keep)) {
    const of = [d.keep ? peso0(d.keep) + ' of this is savings' : '', d.hold ? peso0(d.hold) + " is work or other people's money" : ''].filter(Boolean).join(', ');
    if (d.hasBal) list('have', 'In my accounts now', d.have, SHC.ink, d.acctL, of); else list('have', 'Savings I keep aside', d.keep, SHC.good, []);
    if (d.cardL.length) list('cards', 'Owed on credit cards', d.cards, SHC.bad, d.cardL);
  }
  if (!off.co && (d.coL.length || d.coM.length)) list('co', 'Company money', d.coL.length ? d.coT : null, SHC.ink, d.coL.concat(d.coM), [d.coSay, d.coL.length && d.hasBal && !off.have ? peso0(d.have + d.coT) + ' together with my own accounts.' : '']);
  const lent = d.lent.filter(x => !(/borrowed|I paid back/.test(x[0]) ? off.owe : off.owed));
  if (lent.length) list('lent', 'Utang this month', null, '', lent, 'Not counted as income or spending.');
  if (!off.owe) list('owe', 'I owe', d.oweT, d.oweT ? SHC.bad : SHC.good, d.owe, d.owe.length ? '' : 'Nobody right now.');
  if (!off.owed) list('owed', 'Owed to me', d.owedT, SHC.good, d.owed, d.owed.length ? '' : 'Nobody right now.');
  text('Made with Ipon', W / 2, y + 26, 30, 400, SHC.soft, 'center');
  return y + 66;
}
const loadImg = src => new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
async function sharePic(d, off) {
  const img = await loadImg('ipon/01-hero.jpg'), cv = document.createElement('canvas'); cv.width = 1080; cv.height = 10;
  const h = Math.ceil(drawShare(cv.getContext('2d'), d, off, null)); cv.height = h; drawShare(cv.getContext('2d'), d, off, img);
  return new Promise((ok, no) => cv.toBlob(b => b ? ok(b) : no(new Error('no picture')), 'image/png'));
}
async function shareMonth() {
  const old = document.getElementById('paySheet'); if (old) old.remove();
  const d = document.createElement('dialog'); d.id = 'paySheet'; d.className = 'shsheet'; d.setAttribute('aria-labelledby', 'psTitle');
  let url = '', blob = null, data = null, turn = 0, name = '';
  const close = () => { turn = -1; if (url) URL.revokeObjectURL(url); if (d.open) d.close(); d.remove(); };
  const isOff = () => S.shareOff || {};
  const hasCo = () => !!data && !!(data.coL.length || data.coM.length), none = () => SHAREPARTS.every(p => isOff()[p[0]] || (p[0] === 'co' && !hasCo()));
  d.innerHTML = `<div class="row"><h2 id="psTitle" tabindex="-1">Share my month</h2><button class="chip small" data-sh="x">Cancel</button></div>
    <p class="note" style="margin:4px 2px 10px">Only the person you send it to sees it. Tap anything you want to leave out.</p>
    <div class="cos shparts">${SHAREPARTS.map(p => `<button class="chip small ${isOff()[p[0]] ? '' : 'on'}" data-part="${p[0]}" ${p[0] === 'co' ? 'hidden' : ''} aria-pressed="${!isOff()[p[0]]}">${p[1]}</button>`).join('')}</div>
    <div class="shpic" aria-live="polite"><p class="muted">Making your picture…</p></div>
    <div class="shgo"><button class="btn" data-sh="go" disabled>Share</button></div>`;
  document.body.appendChild(d); d.showModal(); $('#psTitle', d).focus();
  const say = t => { $('.shpic', d).innerHTML = `<p class="muted">${esc(t)}</p>`; };
  const paint = async () => {
    const me = ++turn, go = $('[data-sh="go"]', d); go.disabled = true; blob = null;
    if (none()) return say('Everything is left out. Tap at least one to put it back.');
    try {
      const b = await sharePic(data, isOff()); if (me !== turn) return;
      blob = b; if (url) URL.revokeObjectURL(url); url = URL.createObjectURL(b);
      $('.shpic', d).innerHTML = `${data.old ? '<p class="muted">No signal, so newer entries in your sheet may be missing.</p>' : ''}<img src="${url}" alt="${esc(monthName(data.month) + ' summary' + (isOff().flow ? '' : `: ${peso0(data.inT)} in, ${peso0(data.outT)} out`))}">`; go.disabled = false;
    } catch (e) { if (me === turn) say('The picture could not be made. Close this and try again.'); }
  };
  d.oncancel = e => { e.preventDefault(); close(); };
  d.onclick = async e => {
    if (e.target === d) return close();
    const p = e.target.closest('[data-part]'), b = e.target.closest('[data-sh]');
    if (p) { const k = p.dataset.part, o = { ...isOff() }; if (o[k]) delete o[k]; else o[k] = 1; S.shareOff = o; saveSettings(); p.classList.toggle('on', !o[k]); p.setAttribute('aria-pressed', !o[k]); if (data) paint(); return; }
    if (!b) return; if (b.dataset.sh === 'x') return close(); if (!blob) return;
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); close(); return toast('Shared'); } catch (x) { if (x.name === 'AbortError') return; } }
    const a = document.createElement('a'); a.href = url; a.download = name; a.click(); toast('Picture saved'); // no share menu here, like on a computer
  };
  try {
    const mo = todayYmd().slice(0, 7), h0 = () => LS.get('hist', {})[mo]; name = 'ipon-' + mo + '.png';
    for (let i = 0; HLOAD[mo] && i < 80; i++) await new Promise(r => setTimeout(r, 150)); // one is already loading
    if (S.mode !== 'sheet' || stale(h0())) await loadHistory(mo);
    if (turn < 0) return;
    if (!h0()) return say('Your entries could not be loaded. Check your signal and try again.');
    const m = await model(), rows = monthRows(mo); if (turn < 0) return;
    data = shareData(m, rows); data.old = S.mode === 'sheet' && stale(h0()); $('[data-part="co"]', d).hidden = !hasCo(); paint();
  } catch (e) { if (turn >= 0) say('The picture could not be made. Close this and try again.'); }
}
let TOUR = null, TOURASKED = false;
function tourAsk() { if (S.tour) return newsAsk(); // once for everybody, after setup or the next time they open Ipon. "Later" asks once more on another day, then stops
  if (TOURASKED || TOUR || S.tour || (S.tourLater || {}).on === todayYmd() || !S.mode || route !== 'today' || document.querySelector('dialog[open]')) return;
  TOURASKED = true; startTour(true);
}
const borrowSteps = () => [
  { at: 'log', see: '[data-dir="in"]', tap: '[data-dir="in"]', t: 'When you get money', p: 'Tap <b>In</b>.' },
  { at: 'log', see: '.forseg', t: 'Is it yours to keep?', p: '<b>My income</b> is yours. <b>Paid me back</b> asks who paid and what it was for, then takes it off what they owe. <b>I borrowed it</b> is money you have to pay back. Ipon asks who and when, puts it in Bills, and never counts it as income.' }
];
const oweSteps = m => [
  { at: 'owed', see: '[data-bt="owed"]', tap: '[data-bt="owed"]', t: 'Who owes you', p: 'Tap <b>Owed to me</b>.' },
  { at: 'owed', see: '[data-act="addPerson"]', t: 'When someone owes you', p: 'Tap <b>Someone owes me</b>, tap their face, and type how much. If they already owe you, it is added on top. Tap <b>New</b> only for a new person.' },
  { at: 'owed', see: '.fold[id^="owe"] > summary', tap: '.fold[id^="owe"] > summary', t: 'See what it is for', p: 'Tap a name to open it.' },
  { at: 'owed', see: '.fold[open] .owebtns', t: 'When they pay you', p: 'Tap <b>Paid me back</b>, tick what it was for, and type what arrived. If a transfer fee was taken, or they still owe you more, Ipon asks.' }
].filter((x, i) => i < 2 || (m.fronted && m.fronted.owesYou || []).some(y => y.items && Math.abs(y.owes) > 0.005)); // nobody owes yet: nothing to open
function newsAsk() { // one time, only for people who already know Ipon. New people see it in the guide
  if ((S.newBorrow && S.newShare && S.newBack) || TOUR || INTRO || !S.tour || !S.mode || route !== 'today' || document.querySelector('dialog[open]')) return;
  const d = document.createElement('dialog'); d.id = 'paySheet'; d.setAttribute('aria-labelledby', 'psTitle');
  const back = !!(S.newBorrow && S.newShare), pic = !back && !!S.newBorrow; // one thing at a time, the older news first
  d.innerHTML = back ? `<div class="row"><h2 id="psTitle" tabindex="-1">New: easier utang</h2></div>
    <p class="note" style="margin:4px 2px 8px"><b>Someone owes me:</b> tap a face that is already in Ipon. No need to add them again.</p>
    <p class="note" style="margin:4px 2px 8px"><b>Paid me back:</b> one way to log it. Tick what it was for, and Ipon handles transfer fees and what is still left.</p>
    <p class="note" style="margin:4px 2px 12px"><b>Logged it wrong?</b> Open the entry. You can change what it paid for, or turn money you “borrowed” into a payback.</p>
    <button class="btn" data-ps="show">Show me how</button><button class="btn ghost" style="margin-top:10px" data-ps="ok">Got it</button>` : pic ? `<div class="row"><h2 id="psTitle" tabindex="-1">New: Share my month</h2>${icon(['pink', ico('hug')])}</div>
    <p class="note" style="margin:4px 2px 12px">Ipon can now turn this month into one picture for your partner: money in and out, spending, bills, savings and utang. You see it first and choose what to leave out. Find it any time in <b>Money</b>.</p>
    <button class="btn" data-ps="show">See my picture</button><button class="btn ghost" style="margin-top:10px" data-ps="ok">Got it</button>` : `<div class="row"><h2 id="psTitle" tabindex="-1">New: I borrowed money</h2></div>
    <p class="note" style="margin:4px 2px 12px">When someone lends you money, Ipon can now add it to your account and remember that you owe it. It is not counted as income, and paying it back is not counted as spending.</p>
    <button class="btn" data-ps="show">Show me where it is</button><button class="btn ghost" style="margin-top:10px" data-ps="ok">Got it</button>`;
  const seen = show => { if (back) S.newBack = 1; else if (pic) S.newShare = 1; else S.newBorrow = 1; saveSettings(); if (d.open) d.close(); d.remove(); if (show) pic ? shareMonth() : startTour(false, back ? 'back' : 'borrow'); };
  d.onclick = e => { const b = e.target.closest('[data-ps]'); if (b || e.target === d) seen(b && b.dataset.ps === 'show'); };
  d.oncancel = e => { e.preventDefault(); seen(); };
  document.body.appendChild(d); d.showModal(); $('#psTitle', d).focus();
}
function tourSteps(m) {
  const o = m.outlook, tab = r => `.tabs [data-go="${r}"]`;
  return [
    { at: 'today', see: '.card.hero', t: 'What you can spend', p: o ? `This is what you can still spend until ${esc(shortDay(o.end))}, after your savings and bills. The smaller number is your share for each day.` : 'This is what you can still spend today. Once Ipon knows your balances and payday, it works this out for you.' },
    { see: tab('log'), tap: tab('log'), t: 'Log something', p: 'Tap the + button. We will practice, so nothing gets saved.' },
    { at: 'log', see: '.pad', free: '.key', ready: () => F && +F.amt > 0, t: 'Type how much', p: 'Tap any numbers, then tap Next.' },
    { at: 'log', see: '.carwrap', tap: '[data-setcat]', t: 'Pick what it was', p: 'Tap one. Swipe sideways to see more.' },
    { at: 'log', see: '.forseg', t: 'Who was it for?', p: `<b>For me</b> is your own spending. ${famOn() ? '<b>Family</b> is what you pay for your family, and nobody owes you. ' : ''}<b>They'll repay</b> is utang, so Ipon remembers who owes you.` },
    { at: 'log', see: '.picks', t: 'Where it came from', p: '<b>Paid from</b> is the account you used. <b>When</b> is the day, if it was not today.' },
    { at: 'log', see: '[data-act="save"]', tap: '[data-act="save"]', fake: true, t: 'Save it', p: 'Tap Save. This one is practice, so it goes nowhere.' },
    ...borrowSteps(),
    { at: 'log', see: '.logtop, .unsure', t: 'Other ways to log', p: '<b>Move</b> is between your own accounts. <b>Scan</b> reads a screenshot or receipt. For shared bills or refunds, tap <b>Not sure how to log this?</b>' },
    { see: tab('plan'), tap: tab('plan'), t: 'See your money', p: 'Tap Money.' },
    { at: 'plan', see: '.accts, [data-to="bal"]', t: 'Your accounts', p: 'These should match your bank apps. If one is different, something was not logged yet.' },
    { at: 'plan', see: '[data-act="shareMonth"]', t: 'Share your month', p: 'This makes one picture of your month to send to your partner. You see it first, and you choose what to leave out.' },
    { see: tab('owed'), tap: tab('owed'), t: 'See your bills', p: 'Tap Bills.' },
    { at: 'owed', see: '[data-bt="owed"]', tap: '[data-bt="owed"]', t: 'To pay, and owed to you', p: '<b>To pay</b> lists your bills and what you borrowed. Tick one when you have paid it. Now tap <b>Owed to me</b> to see who owes you.' },
    ...oweSteps(m).slice(1),
    { see: tab('settings'), tap: tab('settings'), t: 'Set it up your way', p: 'Tap Me.' },
    { at: 'settings', see: '#savings, #dates, #bal', t: 'What Ipon needs to know', p: 'Your savings, your payday dates and what is in each account. Keep these right and the number on Home will be right.' }
  ];
}
async function startTour(ask, news) {
  if (TOUR) return;
  const m = await model(); if (TOUR) return;
  const el = document.createElement('div'); el.id = 'tour';
  el.innerHTML = `${'<i class="tb"></i>'.repeat(5)}<i class="tring"></i><div class="tbox" role="dialog" aria-modal="true" aria-labelledby="tT" aria-describedby="tP"></div>`;
  document.body.appendChild(el);
  TOUR = { el, m, news, steps: news === 'back' ? [{ see: '.tabs [data-go="owed"]', tap: '.tabs [data-go="owed"]', t: 'Start here', p: 'Tap Bills.' }, ...oweSteps(m)] : news ? [{ see: '.tabs [data-go="log"]', tap: '.tabs [data-go="log"]', t: 'Start here', p: 'Tap the + button.' }, ...borrowSteps()] : tourSteps(m), i: -1, n: 0 };
  document.addEventListener('click', tourClick, true); document.addEventListener('keydown', tourKey, true);
  if (news) { tourStep(0); return tourFrame(); }
  tourBox({ t: ask && !S.tour ? 'Let me show you around' : 'How to use Ipon', p: 'I will light up a button and you tap it. It takes about a minute, and nothing you do here is saved.' }, `<button class="btn ghost" data-tour="${ask ? 'later' : 'quit'}">${ask ? 'Later' : 'Close'}</button><button class="btn" data-tour="next">Start</button>`);
  tourFrame();
}
function tourBox(s, btns, count) {
  const b = $('.tbox', TOUR.el);
  b.innerHTML = `<div class="tb1"><img src="ipon/01-hero.jpg" alt=""><h2 id="tT" tabindex="-1">${s.t}</h2>${count || ''}</div><p id="tP">${s.p}</p><div class="tbtn">${btns}</div>`;
  $('#tT', b).focus({ preventScroll: true });
}
const tourEls = s => s && s.see ? [...document.querySelectorAll(s.see)].filter(e => e.offsetParent !== null || e.closest('.tabs')) : [];
async function tourStep(i) {
  const T = TOUR; if (!T) return;
  if (i >= T.steps.length) {
    T.i = i; T.on = null; T.busy = false; S.tour = 1; S.newBorrow = 1; if (!T.news) S.newShare = S.newBack = 1; saveSettings(); go('today');
    if (T.news === 'back') return tourBox({ t: 'That\'s it!', p: 'If you logged one wrong, open the entry and tap the button under Save to fix it. To see this again, go to <b>Me</b> and tap <b>How to use Ipon</b>.' }, '<button class="btn" data-tour="quit">Done</button>');
    if (T.news) return tourBox({ t: 'That\'s it!', p: 'You can also start from <b>Bills</b>, with <b>I borrowed money</b>. When you pay it back, tick it there.' }, '<button class="btn" data-tour="quit">Done</button>');
    return tourBox({ t: 'You\'re ready!', p: 'Log things when they happen and I will do the math. To see this again, go to <b>Me</b> and tap <b>How to use Ipon</b>.' }, '<button class="btn" data-tour="quit">Done</button>');
  }
  const s = T.steps[i], n = ++T.n; T.i = i; T.on = null; T.busy = true;
  if (s.at && route !== s.at) { if (s.at === 'log') F = null; if (s.at === 'owed') BT = 'pay'; go(s.at); }
  if (s.see.indexOf('data-bt') > 0 && BT !== 'pay') { BT = 'pay'; render(true); }
  let e = []; for (let k = 0; k < 30 && !(e = tourEls(s)).length; k++) { await new Promise(z => setTimeout(z, 80)); if (TOUR !== T || T.n !== n) return; }
  if (!e.length) return tourStep(i + 1); // not on this person's screen
  const box = e[0].getBoundingClientRect();
  if (!e[0].closest('.tabs') && (box.top < 60 || box.bottom > innerHeight * 0.6)) e[0].scrollIntoView({ block: s.at === 'log' ? 'nearest' : 'center' });
  T.on = s; T.busy = false;
  tourBox(s, `<button class="btn ghost" data-tour="skip">Skip guide</button>${s.tap ? '' : `<button class="btn" data-tour="next" ${s.ready && !s.ready() ? 'disabled' : ''}>Next</button>`}`, `<small class="num">${i + 1} of ${T.steps.length}</small>`);
  if (!e[0].closest('.tabs')) { // small phones: slide the lit part up until the box fits beside it
    const q = tourEls(s).map(x => x.getBoundingClientRect()), a = Math.min(...q.map(x => x.top)), z = Math.max(...q.map(x => x.bottom)), h = $('.tbox', T.el).offsetHeight;
    if (z + 30 + h > innerHeight && a - 30 - h < 0) window.scrollBy(0, Math.min(a - 14, z + 30 + h - innerHeight));
  }
}
function tourFrame() { // follows the button even when the screen redraws or scrolls
  const T = TOUR; if (!T) return;
  const W = innerWidth, H = innerHeight, b = $('.tbox', T.el), ring = $('.tring', T.el), p = T.el.querySelectorAll('.tb'), e = tourEls(T.on).map(x => x.getBoundingClientRect());
  const set = (x, l, t, w, h) => { const v = [l, t, Math.max(0, w), Math.max(0, h)].map(Math.round).join(); if (x.dataset.v === v) return; x.dataset.v = v; x.style.cssText = `left:${Math.round(l)}px;top:${Math.round(t)}px;width:${Math.max(0, Math.round(w))}px;height:${Math.max(0, Math.round(h))}px`; };
  let top;
  if (e.length) {
    const g = 6, l = Math.max(4, Math.min(...e.map(x => x.left)) - g), t = Math.max(4, Math.min(...e.map(x => x.top)) - g), R = Math.min(W - 4, Math.max(...e.map(x => x.right)) + g), B = Math.min(H - 4, Math.max(...e.map(x => x.bottom)) + g);
    set(p[0], 0, 0, W, t); set(p[1], 0, B, W, H - B); set(p[2], 0, t, l, B - t); set(p[3], R, t, W - R, B - t);
    set(p[4], l, t, T.on.tap || T.on.free ? 0 : R - l, B - t); set(ring, l, t, R - l, B - t); ring.hidden = false;
    const h = b.offsetHeight; top = B + 14 + h < H - 10 ? B + 14 : t - 14 - h > 10 ? t - 14 - h : H - h - 14;
  } else { set(p[0], 0, 0, W, H); [1, 2, 3, 4].forEach(k => set(p[k], 0, 0, 0, 0)); ring.hidden = true; top = (H - b.offsetHeight) / 2; }
  T.el.classList.toggle('lit', e.length > 0); const am = String(!e.length); if (b.getAttribute('aria-modal') !== am) b.setAttribute('aria-modal', am); // VoiceOver must reach the lit button
  const y = Math.round(top) + 'px'; if (b.style.top !== y) b.style.top = y;
  const nx = T.on && T.on.ready && $('[data-tour="next"]', T.el); if (nx) nx.disabled = !T.on.ready();
  requestAnimationFrame(tourFrame);
}
function tourClick(ev) {
  const T = TOUR; if (!T) return;
  const b = ev.target.closest('[data-tour]'), s = T.on;
  if (b) {
    ev.preventDefault(); ev.stopPropagation(); if (b.disabled || T.busy) return b.dataset.tour === 'skip' ? endTour(true) : undefined;
    const a = b.dataset.tour; return a === 'next' ? tourStep(T.i + 1) : a === 'later' ? laterTour() : endTour(true, a === 'skip');
  }
  const hit = s && !T.busy && ev.target.closest(s.tap || s.free || '#none');
  if (hit && s.free) return;
  if (!hit || s.fake) { ev.preventDefault(); ev.stopPropagation(); }
  if (hit) { T.busy = true; const i = T.i; setTimeout(() => { if (TOUR === T && T.i === i) tourStep(i + 1); }, s.fake ? 60 : 320); }
}
function tourKey(ev) { if (ev.key === 'Escape') { ev.preventDefault(); if (TOUR.i < 0 && $('[data-tour="later"]', TOUR.el)) laterTour(); else endTour(TOUR.i >= 0, TOUR.i >= 0); } }
function laterTour() { const n = ((S.tourLater || {}).n || 0) + 1; S.tourLater = { n, on: todayYmd() }; saveSettings(); endTour(n > 1, n > 1); }
function endTour(done, skipped) {
  const T = TOUR; if (!T) return; TOUR = null; T.el.remove(); F = null; BT = 'pay';
  document.removeEventListener('click', tourClick, true); document.removeEventListener('keydown', tourKey, true);
  if (done && !S.tour) { S.tour = 1; S.newBorrow = S.newShare = S.newBack = 1; saveSettings(); }
  if (T.i >= 0 && route !== 'today') go('today'); if (skipped) toast('It\'s in Me when you need it');
}

// ---------------- shell ----------------
let toastT = null;
function toast(msg, ms) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms || 2600); }
function go(r) { if (r !== route) OPEN = {}; route = r; if (location.hash !== '#' + r) history.replaceState(null, '', '#' + r); window.scrollTo(0, 0); render(); if (r === 'today') setTimeout(bwAsk, 500); }
document.querySelector('.tabs').onclick = e => { const b = e.target.closest('[data-go]'); if (b && S.mode) { if (b.dataset.go === 'log') F = null; go(b.dataset.go); } };
window.addEventListener('hashchange', () => { const r = location.hash.slice(1); if (r && r !== route) go(r); });
window.addEventListener('online', sync);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { bgRender(); sync(); } });
setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 120000);
if ('serviceWorker' in navigator) {
  // get updates on the next open: check for a new version, and reload once when it takes over
  const had = !!navigator.serviceWorker.controller;
  const bootAt = Date.now();
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && Date.now() - bootAt < 4000 && !sessionStorage.getItem('ipon.reloaded')) { sessionStorage.setItem('ipon.reloaded', 1); location.reload(); } });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => { r.update(); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') r.update(); }); }).catch(() => {});
}
if (S.mode === 'local' && !S.started) { S.started = todayYmd(); saveSettings(); }
if (S.mode && S.profileDone === undefined && !S.setup) { S.profileDone = true; saveSettings(); } // people already set up skip the intake
if (location.hash === '#check') { SC = { kind: 'check', acct: S.lastAccount }; location.hash = '#scan'; }
route = (location.hash.slice(1) || 'today'); if (!['today', 'log', 'scan', 'history', 'insights', 'plan', 'owed', 'settings', 'intake'].includes(route)) route = 'today';
if (S.mode && S.setup && !S.profileDone) route = 'intake';
render(); sync(); lookForRecords(); touchSafe(); if (!S.mode || (route === 'today' && !S.intro)) introAsk(); setTimeout(bwAsk, 900);
addEventListener('keydown', e => { if (e.key === 'Tab') document.documentElement.classList.add('keys'); }); // outlines only for people using a real keyboard
addEventListener('pointerdown', () => document.documentElement.classList.remove('keys'), true);

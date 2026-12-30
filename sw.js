// Offline shell: the app's own files only. Never caches calls to the sheet.
const CACHE = 'ipon-1.39.3';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'scan.js', 'manifest.webmanifest',   "icons/icon-180.png", "banks/rcbc.png", "banks/atome.png", "banks/maya.png", "banks/gotyme.png", "banks/mari.png", "banks/gcash.png", "faces/01.webp", "faces/02.webp", "faces/03.webp", "faces/04.webp", "faces/05.webp", "faces/06.webp", "faces/07.webp", "faces/08.webp", "faces/09.webp", "faces/10.webp", "faces/11.webp", "faces/12.webp", "faces/13.webp", "faces/14.webp", "faces/15.webp", "faces/16.webp", "faces/17.webp", "faces/18.webp", "faces/19.webp", "faces/20.webp", "faces/21.webp", "faces/22.webp", "faces/23.webp", "faces/24.webp", "faces/25.webp", "faces/26.webp", "faces/27.webp", "faces/28.webp", "faces/29.webp", "faces/30.webp", "faces/31.webp", "faces/32.webp", "faces/33.webp", "faces/34.webp", "faces/35.webp", "faces/36.webp", "faces/37.webp", "faces/38.webp", "faces/39.webp", "faces/40.webp", "faces/41.webp", "faces/42.webp", "faces/43.webp", "faces/44.webp", "faces/45.webp", "faces/46.webp", "faces/47.webp", "faces/48.webp", "faces/49.webp", "faces/50.webp", "faces/51.webp", "faces/52.webp", "faces/53.webp", "faces/54.webp", "faces/55.webp", "faces/56.webp", "faces/57.webp", "faces/58.webp", "faces/59.webp", "faces/60.webp", "faces/61.webp", "faces/62.webp", "faces/63.webp", "faces/64.webp", "faces/65.webp", "faces/66.webp", "faces/67.webp", "faces/68.webp", "faces/69.webp", "faces/70.webp", "faces/71.webp", "faces/72.webp", "faces/73.webp", "faces/74.webp", "faces/75.webp", "faces/76.webp", "faces/77.webp", "faces/78.webp", "faces/79.webp", "faces/80.webp", "faces/81.webp", "faces/82.webp", "cats/ai-job-income.png", "cats/commission.png", "cats/gift-goodwill.png", "cats/other-income.png", "cats/other-salary.png", "cats/vex-pay.png",  "icons/icon-192.png",  "icons/icon-512.png",  "ipon/01-hero.jpg",  "ipon/intro.jpg",  "ipon/02-proud.jpg",  "ipon/03-worried.jpg",  "ipon/04-scruffy.jpg",  "ipon/05-bald.jpg",  "ipon/06-barong.jpg",  "ipon/07-filipiniana.jpg",  "ipon/v01-idle.mp4",  "ipon/v02-happy.mp4",  "ipon/v03-twist.mp4",  "ipon/v04-proud.mp4",  "ipon/v06-sad.mp4",  "vendor/jsQR.js",];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('ipon-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const media = /\/(ipon|icons|vendor)\//.test(u.pathname);
  const fromCache = () => caches.match(e.request, { ignoreSearch: true });
  const fromNet = () => fetch(e.request, media ? {} : { cache: 'no-cache' }).then(res => {
    if (res.status === 200 && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  });
    // Everything opens from the phone at once; app code also refreshes in the background for next time.
  // (A new version arrives through a new sw.js, which re-downloads every file.)
  e.respondWith(fromCache().then(r => {
    if (!media) { const net = fromNet().catch(() => null); if (!r) return net.then(n => n || caches.match('index.html')); }
    return r || fromNet();
  }));
});

// Reminders (sent by the sheet; the push is empty, so the words are here). iPhone needs a visible notification for every push.
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (err) {}
  const n = d.notification || {};
  e.waitUntil(self.registration.showNotification(n.title || 'Ipon', { body: n.body || 'Log today, or check your bank apps for anything you missed.', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { link: (d.fcmOptions && d.fcmOptions.link) || './#check' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const link = new URL((e.notification.data && e.notification.data.link) || './#check', self.registration.scope).href;
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) { if ('focus' in c) { c.navigate(link).catch(() => {}); return c.focus(); } }
    return clients.openWindow(link);
  }));
});

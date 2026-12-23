// Offline shell: the app's own files only. Never caches calls to the sheet.
const CACHE = 'ipon-1.20.4';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'scan.js', 'manifest.webmanifest',   "icons/icon-180.png", "banks/rcbc.png", "banks/atome.png", "banks/maya.png", "banks/gotyme.png", "banks/mari.png", "banks/gcash.png", "cats/ai-job-income.png", "cats/commission.png", "cats/gift-goodwill.png", "cats/other-income.png", "cats/other-salary.png", "cats/vex-pay.png",  "icons/icon-192.png",  "icons/icon-512.png",  "ipon/01-hero.jpg",  "ipon/02-proud.jpg",  "ipon/03-worried.jpg",  "ipon/04-scruffy.jpg",  "ipon/05-bald.jpg",  "ipon/06-barong.jpg",  "ipon/07-filipiniana.jpg",  "ipon/v01-idle.mp4",  "ipon/v02-happy.mp4",  "ipon/v03-twist.mp4",  "ipon/v04-proud.mp4",  "ipon/v06-sad.mp4",  "vendor/jsQR.js",];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const media = /\/(ipon|icons|vendor)\//.test(u.pathname);
  const fromCache = () => caches.match(e.request, { ignoreSearch: true });
  const fromNet = () => fetch(e.request, media ? {} : { cache: 'no-cache' }).then(res => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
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

// Offline shell: the app's own files only. Never caches calls to the sheet.
const CACHE = 'ipon-1.0.0';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',   "icons/icon-180.png",  "icons/icon-192.png",  "icons/icon-512.png",  "ipon/01-hero.jpg",  "ipon/02-proud.jpg",  "ipon/03-worried.jpg",  "ipon/04-scruffy.jpg",  "ipon/05-bald.jpg",  "ipon/06-barong.jpg",  "ipon/07-filipiniana.jpg",  "ipon/v01-idle.mp4",  "ipon/v02-happy.mp4",  "ipon/v03-twist.mp4",  "ipon/v04-proud.mp4",  "ipon/v06-sad.mp4",  "vendor/jsQR.js",];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const media = /\/(ipon|icons|vendor)\//.test(u.pathname);
  const fromCache = () => caches.match(e.request, { ignoreSearch: true });
  const fromNet = () => fetch(e.request).then(res => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  });
  // Pictures: cache first. App code: network first, so updates arrive; cache when offline.
  e.respondWith(media ? fromCache().then(r => r || fromNet())
                      : fromNet().catch(() => fromCache().then(r => r || caches.match('index.html'))));
});

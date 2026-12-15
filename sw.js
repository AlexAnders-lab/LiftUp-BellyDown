// LiftUp-BellyDown · service worker v10.14
// Новое имя кэша → телефон получит обновлённую версию и удалит старый кэш.
const CACHE_NAME = 'liftup-bellydown-v10.14';
const APP_SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.svg', './icon-512.svg', './bar.webmanifest', './icon-bar.svg', './i18n.js?v=10.14', './install.html', './privacy.html',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-192.png', './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png', './icons/icon-bar-192.png', './icons/icon-bar-512.png', './icons/apple-touch-icon-bar.png',
  './fonts/rubik-cyrillic.woff2', './fonts/rubik-hebrew.woff2', './fonts/rubik-latin.woff2', './fonts/rubik-latin-ext.woff2'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // Страница: сначала сеть (чтобы видеть обновления), без сети — из кэша.
  // install.html и privacy.html кэшируются отдельно, чтобы не подменить главную страницу.
  if (req.mode === 'navigate') {
    const path = new URL(req.url).pathname;
    const page = path.endsWith('/install.html') ? './install.html' : path.endsWith('/privacy.html') ? './privacy.html' : './index.html';
    event.respondWith(
      fetch(req)
        .then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE_NAME).then(c => c.put(page, copy)); } return res; })
        .catch(() => caches.match(page)),
    );
    return;
  }
  // Остальное: сначала кэш.
  event.respondWith(
    caches.match(req).then(cached => cached || fetch(req).then(res => {
      const copy = res.clone();
      caches.open(CACHE_NAME).then(c => c.put(req, copy));
      return res;
    })),
  );
});

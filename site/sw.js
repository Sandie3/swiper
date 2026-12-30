// Caches the app shell only. TMDB requests are never touched, so no token or film data ends up here.
const VERSION = '__VERSION__';       // the deploy workflow puts the commit here, which makes each deploy a new worker
const PREFIX = 'movieswipe-shell-';
const CACHE = PREFIX + VERSION;
const SHELL = [
  './', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/deck.js', 'js/dom.js', 'js/recommend.js', 'js/seen.js', 'js/store.js', 'js/tmdb.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
  'icons/tmdb.svg',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))));
});
self.addEventListener('message', e => { if (e.data === 'activate') self.skipWaiting(); });
self.addEventListener('activate', e => {
  // Other sites share this github.io origin: only remove caches that belong to this app.
  e.waitUntil(caches.keys()
    .then(names => Promise.all(names.filter(n => n.startsWith(PREFIX) && n !== CACHE).map(n => caches.delete(n))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.href.startsWith(self.registration.scope)) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(CACHE).then(c => c.match(key, { ignoreSearch: true })).then(hit => hit || fetch(e.request)));
});

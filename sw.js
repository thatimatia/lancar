'use strict';
// v3: busca sempre a versão nova na rede; a cópia guardada só serve quando está sem internet.
const V = 'lancar-v3';
const ARQ = ['./', 'index.html', 'style.css', 'app.js', 'xlsx.mini.min.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(V).then((c) => Promise.all(ARQ.map((u) => fetch(new Request(u, { cache: 'reload' })).then((r) => { if (r.ok) return c.put(u, r); }).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((resp) => {
    if (resp.ok) { const cp = resp.clone(); caches.open(V).then((c) => c.put(e.request, cp)); }
    return resp;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))));
});

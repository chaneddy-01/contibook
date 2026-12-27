// 인터넷이 끊겨도 한 번 연 악보와 콘티는 볼 수 있게 저장해 둔다.
const APP = 'app-1', FILES = 'files-1';
const SHELL = ['./', 'app.js', 'dom.js', 'store.js', 'viewer.js', 'pdf.js', 'style.css', 'icon.png', 'vendor/pdf.js', 'vendor/pdf.worker.js', 'vendor/pdf-data.json'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL))); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.endsWith('/api/events') || url.pathname.startsWith('/cal/')) return;
  const file = url.pathname.includes('/api/files/'), name = file ? FILES : APP;
  e.respondWith((async () => {
    const cache = await caches.open(name);
    if (file) { const hit = await cache.match(e.request); if (hit) return hit; }
    try {
      const r = await fetch(e.request);
      if (r.ok) e.waitUntil(cache.put(e.request, r.clone()));
      return r;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});

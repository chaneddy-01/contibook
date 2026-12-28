// 인터넷이 끊겨도 앱이 열리게 화면 파일을 저장해 둔다. 악보와 콘티는 store.js가 따로 저장한다.
// 같은 주소(github.io)를 쓰는 다른 앱의 저장분은 건드리지 않는다.
const APP = 'conti-app';
const SHELL = ['./', 'app.js', 'config.js', 'depts.js', 'image.js', 'dom.js', 'store.js', 'viewer.js', 'editor.js', 'marks.js', 'wink.js', 'beta/keys.js', 'beta/transpose.js', 'beta/image.js', 'beta/reader.js', 'pdf.js', 'style.css', 'icon.png', 'app.webmanifest',
  'vendor/supabase.js', 'vendor/pdf.js', 'vendor/pdf.worker.js', 'vendor/pdf-data.json'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'no-cache' }))))); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(APP);
    if (e.request.url.includes('/beta/lib/')) { // 큰 도구는 한 번 받은 것을 계속 쓴다. 도구를 바꿀 때는 파일 이름을 바꾼다
      const kept = await cache.match(e.request, { ignoreSearch: true });
      if (kept) return kept;
    }
    try {
      const r = await fetch(e.request, { cache: 'no-cache' }); // 새로 올린 화면이 바로 보이게, 브라우저가 갖고 있던 것이 최신인지 늘 물어본다
      if (r.ok) e.waitUntil(cache.put(e.request, r.clone()));
      return r;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});

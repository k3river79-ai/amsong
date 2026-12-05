// 앱 파일을 휴대폰에 저장해 두어 인터넷이 없어도 열리게 해요.
const CACHE = 'amsong-v19';
const FILES = ['./', 'index.html', 'app.js?v=19', 'config.js?v=19', 'manifest.webmanifest', 'icon3-192.png', 'icon3-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// 새 버전이 있으면 받아 오고, 인터넷이 없으면 저장된 파일을 보여줘요.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then(res => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});

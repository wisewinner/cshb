// CSHB 서비스 워커: 앱 화면 파일만 저장해 두고(빨리 열리게), 구글·Claude 요청은 건드리지 않는다.
const CACHE = "cshb-v1.0.0";
const FILES = ["./", "index.html", "app.css", "app.js", "core.js", "sheets.js", "claude.js", "platform.js", "config.js",
  "vendor/anthropic-sdk.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("cshb-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || !url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  // 새 버전을 먼저 받아 보고, 인터넷이 안 되면 저장해 둔 것
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("./")))
  );
});

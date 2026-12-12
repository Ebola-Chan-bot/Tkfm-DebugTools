const 目录 = new URL('./', self.location.href);
const 缓存前缀 = `战斗模拟器-${目录.pathname}-`;
const 缓存名称 = `${缓存前缀}__缓存指纹__`;
const 页面 = new URL('./战斗模拟器.html', 目录);
const 资源 = __发布资源__;

self.addEventListener('install', 事件 => {
    事件.waitUntil(caches.open(缓存名称).then(缓存 => 缓存.addAll(资源.map(文件 => new Request(new URL(文件, 目录), { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', 事件 => {
    事件.waitUntil(caches.keys().then(名称列表 => Promise.all(名称列表.filter(名称 => 名称.startsWith(缓存前缀) && 名称 !== 缓存名称).map(名称 => caches.delete(名称)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', 事件 => {
    const 请求 = 事件.request;
    const 地址 = new URL(请求.url);
    if (请求.method !== 'GET' || 地址.origin !== 目录.origin || !地址.pathname.startsWith(目录.pathname)) return;
    if (请求.mode === 'navigate') {
        if (地址.pathname === 页面.pathname) 事件.respondWith(fetch(请求).catch(() => caches.match(页面.href, { cacheName: 缓存名称 })));
        return;
    }
    事件.respondWith(fetch(请求).catch(async 错误 => {
        const 缓存 = await caches.open(缓存名称);
        const 已缓存 = await 缓存.match(请求, { ignoreSearch: true });
        if (已缓存) return 已缓存;
        throw 错误;
    }));
});
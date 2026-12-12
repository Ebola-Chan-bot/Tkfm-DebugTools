self.addEventListener('install', 事件 => 事件.waitUntil(self.skipWaiting()));
self.addEventListener('activate', 事件 => 事件.waitUntil(self.registration.unregister()));
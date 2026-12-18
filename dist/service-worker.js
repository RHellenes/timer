const CACHE_PREFIX = 'interval-timer-';
const CACHE_NAME = `${CACHE_PREFIX}v1`;
const APP_SHELL = Object.freeze([
  '/',
  '/index.html',
  '/styles.css',
  '/src/app.js',
  '/src/bootstrap-state.js',
  '/src/platform-effects.js',
  '/src/timeline.js',
  '/src/timer-config.js',
  '/src/timer-engine.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
]);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_SHELL);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map((name) => caches.delete(name)));
    await clients.claim();
  })());
});

async function navigationResponse(request) {
  try {
    return await fetch(request);
  } catch {
    try {
      const cachedIndex = await caches.match('/index.html');
      if (cachedIndex) return cachedIndex;
    } catch {
      // Cache access can be denied. Return an offline response below.
    }
    return new Response('Timer unavailable offline', {
      status: 503,
      statusText: 'Offline',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

async function cacheFirstResponse(request) {
  try {
    const cached = await caches.match(request);
    if (cached) return cached;
  } catch {
    // A network request can still succeed when Cache Storage is unavailable.
  }

  try {
    return await fetch(request);
  } catch {
    return new Response('Resource unavailable offline', {
      status: 503,
      statusText: 'Offline',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

self.addEventListener('fetch', (event) => {
  if (event.request.mode === 'navigate') {
    event.respondWith(navigationResponse(event.request));
    return;
  }

  let requestUrl;
  try {
    requestUrl = new URL(event.request.url);
  } catch {
    return;
  }
  if (requestUrl.origin === self.location.origin) {
    event.respondWith(cacheFirstResponse(event.request));
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification?.close();
  event.waitUntil((async () => {
    let windowClients = [];
    try {
      windowClients = await clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
    } catch {
      // Fall through and try to open a timer window.
    }

    for (const client of windowClients) {
      let clientUrl;
      try {
        clientUrl = new URL(client.url);
      } catch {
        continue;
      }
      let scopePath = '/';
      try {
        scopePath = new URL(self.registration.scope).pathname;
      } catch {
        // The registered root scope is the safe fallback.
      }
      const scopeIndexPath = `${scopePath.endsWith('/') ? scopePath : `${scopePath}/`}index.html`;
      if (clientUrl.origin === self.location.origin
        && (clientUrl.pathname === scopePath || clientUrl.pathname === scopeIndexPath)
        && typeof client.focus === 'function') {
        try {
          return await client.focus();
        } catch {
          continue;
        }
      }
    }

    if (typeof clients.openWindow === 'function') {
      try {
        return await clients.openWindow('/');
      } catch {
        return undefined;
      }
    }
    return undefined;
  })());
});

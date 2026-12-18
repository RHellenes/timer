import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';

const distUrl = new URL('../dist/', import.meta.url);
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function readDist(relativePath, encoding = null) {
  return readFile(new URL(relativePath, distUrl), encoding ?? undefined);
}

function parseAttributes(tag) {
  return Object.fromEntries(
    [...tag.matchAll(/([\w-]+)=(?:"([^"]*)"|'([^']*)')/g)]
      .map((match) => [match[1], match[2] ?? match[3]]),
  );
}

function tags(html, tagName) {
  return [...html.matchAll(new RegExp(`<${tagName}\\b[^>]*>`, 'gi'))]
    .map((match) => parseAttributes(match[0]));
}

async function evaluateServiceWorker({ caches, clients, fetchImpl } = {}) {
  const source = await readDist('service-worker.js', 'utf8');
  const listeners = new Map();
  const self = {
    location: { origin: 'https://timer.example' },
    registration: { scope: 'https://timer.example/' },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    skipWaiting: async () => {},
  };

  vm.runInNewContext(source, {
    URL,
    Response,
    caches,
    clients,
    fetch: fetchImpl,
    self,
  }, { filename: 'service-worker.js' });

  return listeners;
}

function dispatchExtendable(listener, fields = {}) {
  let lifetimePromise;
  listener({
    ...fields,
    waitUntil(promise) {
      lifetimePromise = Promise.resolve(promise);
    },
  });
  assert.ok(lifetimePromise, 'handler must extend the event lifetime');
  return lifetimePromise;
}

function dispatchFetch(listener, request) {
  let responsePromise;
  listener({
    request,
    respondWith(promise) {
      responsePromise = Promise.resolve(promise);
    },
  });
  assert.ok(responsePromise, 'handled fetch must provide a response');
  return responsePromise;
}

test('manifest declares an installable standalone timer and every icon', async () => {
  const manifest = JSON.parse(await readDist('manifest.webmanifest', 'utf8'));

  assert.equal(manifest.name, 'Interval Timer');
  assert.equal(manifest.short_name, 'Timer');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.match(manifest.theme_color, /^#[0-9a-f]{6}$/i);
  assert.match(manifest.background_color, /^#[0-9a-f]{6}$/i);
  assert.deepEqual(
    manifest.icons.map(({ src, sizes, type }) => ({ src, sizes, type })),
    [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  );
});

for (const [fileName, expectedSize] of [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['apple-touch-icon.png', 180],
]) {
  test(`${fileName} is a valid ${expectedSize} by ${expectedSize} PNG`, async () => {
    const icon = await readDist(`icons/${fileName}`);

    assert.deepEqual(icon.subarray(0, 8), pngSignature);
    assert.equal(icon.subarray(12, 16).toString('ascii'), 'IHDR');
    assert.equal(icon.readUInt32BE(16), expectedSize);
    assert.equal(icon.readUInt32BE(20), expectedSize);
  });
}

test('install precaches the complete local application shell', async () => {
  let openedCacheName;
  let precachedAssets;
  const listeners = await evaluateServiceWorker({
    caches: {
      async open(name) {
        openedCacheName = name;
        return {
          async addAll(assets) {
            precachedAssets = [...assets];
          },
        };
      },
    },
    clients: {},
    fetchImpl: async () => {},
  });

  await dispatchExtendable(listeners.get('install'));
  const modulePaths = (await readdir(new URL('src/', distUrl)))
    .filter((name) => name.endsWith('.js'))
    .map((name) => `/src/${name}`);
  const expectedAssets = [
    '/',
    '/index.html',
    '/styles.css',
    ...modulePaths,
    '/manifest.webmanifest',
    '/icons/icon-192.png',
    '/icons/icon-512.png',
    '/icons/apple-touch-icon.png',
  ];

  assert.match(openedCacheName, /^interval-timer-v\d+$/);
  assert.deepEqual(precachedAssets.toSorted(), expectedAssets.toSorted());
});

test('HTML links install metadata and the Apple touch icon', async () => {
  const html = await readDist('index.html', 'utf8');
  const links = tags(html, 'link');
  const metas = tags(html, 'meta');

  assert.ok(links.some((link) => link.rel === 'manifest' && link.href === '/manifest.webmanifest'));
  assert.ok(links.some((link) => link.rel === 'apple-touch-icon'
    && link.href === '/icons/apple-touch-icon.png'
    && link.sizes === '180x180'));
  assert.ok(metas.some((meta) => meta.name === 'apple-mobile-web-app-capable' && meta.content === 'yes'));
  assert.ok(metas.some((meta) => meta.name === 'apple-mobile-web-app-title' && meta.content === 'Timer'));
});

test('service-worker registration succeeds or degrades without rejecting', async () => {
  const { registerServiceWorker } = await import('../dist/src/app.js');
  const registration = { scope: '/' };
  const calls = [];

  assert.deepEqual(await registerServiceWorker({
    serviceWorker: {
      async register(url) {
        calls.push(url);
        return registration;
      },
    },
  }), { available: true, registration });
  assert.deepEqual(calls, ['/service-worker.js']);
  assert.deepEqual(await registerServiceWorker({}), { available: false });
  assert.deepEqual(await registerServiceWorker({
    serviceWorker: {
      async register() {
        throw new Error('registration blocked');
      },
    },
  }), { available: false, error: 'registration blocked' });
});

test('activate removes old timer caches and preserves unrelated caches', async () => {
  const deleted = [];
  let claimed = 0;
  const cacheNames = ['interval-timer-v0', 'interval-timer-v1', 'another-app-v1'];
  const listeners = await evaluateServiceWorker({
    caches: {
      async keys() {
        return cacheNames;
      },
      async delete(name) {
        deleted.push(name);
        return true;
      },
    },
    clients: {
      async claim() {
        claimed += 1;
      },
    },
    fetchImpl: async () => {},
  });

  await dispatchExtendable(listeners.get('activate'));

  assert.deepEqual(deleted, ['interval-timer-v0']);
  assert.equal(claimed, 1);
});

test('navigations prefer the network and fall back to cached index HTML', async () => {
  const networkResponse = { source: 'network' };
  const cachedIndex = { source: 'cache' };
  let cacheMatches = 0;
  const onlineListeners = await evaluateServiceWorker({
    caches: {
      async match() {
        cacheMatches += 1;
        return cachedIndex;
      },
    },
    clients: {},
    fetchImpl: async () => networkResponse,
  });

  assert.strictEqual(await dispatchFetch(onlineListeners.get('fetch'), {
    mode: 'navigate',
    url: 'https://timer.example/?work=30',
  }), networkResponse);
  assert.equal(cacheMatches, 0);

  let matchedRequest;
  const offlineListeners = await evaluateServiceWorker({
    caches: {
      async match(request) {
        matchedRequest = request;
        return cachedIndex;
      },
    },
    clients: {},
    fetchImpl: async () => {
      throw new Error('offline');
    },
  });

  assert.strictEqual(await dispatchFetch(offlineListeners.get('fetch'), {
    mode: 'navigate',
    url: 'https://timer.example/?work=30',
  }), cachedIndex);
  assert.equal(matchedRequest, '/index.html');
});

test('same-origin shell assets use the cache before the network', async () => {
  const cachedAsset = { source: 'cache' };
  let networkCalls = 0;
  const listeners = await evaluateServiceWorker({
    caches: {
      async match(request) {
        assert.equal(request.url, 'https://timer.example/styles.css');
        return cachedAsset;
      },
    },
    clients: {},
    fetchImpl: async () => {
      networkCalls += 1;
      return { source: 'network' };
    },
  });

  assert.strictEqual(await dispatchFetch(listeners.get('fetch'), {
    mode: 'cors',
    url: 'https://timer.example/styles.css',
  }), cachedAsset);
  assert.equal(networkCalls, 0);
});

test('notification clicks focus an open timer without discarding its query', async () => {
  let closed = 0;
  let focused = 0;
  let opened = 0;
  let matchOptions;
  const openTimer = {
    url: 'https://timer.example/?work=30&rounds=4',
    async focus() {
      focused += 1;
      return this;
    },
  };
  const listeners = await evaluateServiceWorker({
    caches: {},
    clients: {
      async matchAll(options) {
        matchOptions = { ...options };
        return [openTimer];
      },
      async openWindow() {
        opened += 1;
      },
    },
    fetchImpl: async () => {},
  });

  await dispatchExtendable(listeners.get('notificationclick'), {
    notification: {
      close() {
        closed += 1;
      },
    },
  });

  assert.equal(closed, 1);
  assert.equal(focused, 1);
  assert.equal(opened, 0);
  assert.deepEqual(matchOptions, { type: 'window', includeUncontrolled: true });
  assert.equal(openTimer.url, 'https://timer.example/?work=30&rounds=4');
});

test('notification clicks open the timer root when no timer window is open', async () => {
  let openedUrl;
  const listeners = await evaluateServiceWorker({
    caches: {},
    clients: {
      async matchAll() {
        return [{ url: 'https://timer.example/other' }];
      },
      async openWindow(url) {
        openedUrl = url;
      },
    },
    fetchImpl: async () => {},
  });

  await dispatchExtendable(listeners.get('notificationclick'), {
    notification: { close() {} },
  });

  assert.equal(openedUrl, '/');
});

test('notification clicks focus an index client and preserve its query', async () => {
  let focused = 0;
  let opened = 0;
  const indexTimer = {
    url: 'https://timer.example/index.html?work=20&rounds=5',
    async focus() {
      focused += 1;
      return this;
    },
  };
  const listeners = await evaluateServiceWorker({
    caches: {},
    clients: {
      async matchAll() { return [indexTimer]; },
      async openWindow() { opened += 1; },
    },
    fetchImpl: async () => {},
  });

  await dispatchExtendable(listeners.get('notificationclick'), {
    notification: { close() {} },
  });

  assert.equal(focused, 1);
  assert.equal(opened, 0);
  assert.equal(indexTimer.url, 'https://timer.example/index.html?work=20&rounds=5');
});

test('notification clicks continue to another timer client after focus fails', async () => {
  const focusCalls = [];
  let opened = 0;
  const listeners = await evaluateServiceWorker({
    caches: {},
    clients: {
      async matchAll() {
        return [
          { url: 'https://timer.example/?work=10', async focus() { focusCalls.push('first'); throw new Error('gone'); } },
          { url: 'https://timer.example/index.html?work=20', async focus() { focusCalls.push('second'); return this; } },
        ];
      },
      async openWindow() { opened += 1; },
    },
    fetchImpl: async () => {},
  });

  await dispatchExtendable(listeners.get('notificationclick'), {
    notification: { close() {} },
  });

  assert.deepEqual(focusCalls, ['first', 'second']);
  assert.equal(opened, 0);
});

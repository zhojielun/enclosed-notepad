// Opens the pads without network. The API is never cached: the pads keep their own local copy.
const CACHE_NAME = 'enclosed-notepad-1';
const PAGE_KEY = '/__page';

const isAsset = url => url.origin === globalThis.location.origin && url.pathname.startsWith('/assets/');
// The admin page needs the network anyway
const isPage = url => url.origin === globalThis.location.origin && !/^\/(?:admin|api)(?:\/|$)/i.test(url.pathname);

// The same page serves all the addresses
async function savePage(response) {
  if (!response.ok || !response.headers.get('Content-Type')?.includes('text/html')) {
    return;
  }

  const cache = await caches.open(CACHE_NAME);
  const page = await response.text();
  const previousPage = await (await cache.match(PAGE_KEY))?.text();
  const getAssets = text => (text?.match(/\/assets\/[\w.-]+/g) ?? []).join();
  const isUpdated = previousPage !== undefined && getAssets(page) !== getAssets(previousPage);

  if (isUpdated) {
    // Those of the previous version. The current ones come back while the page loads.
    const requests = await cache.keys();
    await Promise.all(requests.filter(({ url }) => isAsset(new URL(url)) && !page.includes(new URL(url).pathname)).map(request => cache.delete(request)));
  }

  await cache.put(PAGE_KEY, new Response(page, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } }));
}

async function fetchPage(event) {
  try {
    const response = await fetch(event.request);
    event.waitUntil(savePage(response.clone()).catch(() => {}));

    // The proxy answers but the server is down
    return [502, 503, 504].includes(response.status) ? await caches.match(PAGE_KEY) ?? response : response;
  } catch (error) {
    const page = await caches.match(PAGE_KEY);

    if (page) {
      return page;
    }

    throw error;
  }
}

async function fetchAsset(event) {
  const cachedResponse = await caches.match(event.request);

  if (cachedResponse) {
    return cachedResponse;
  }

  const response = await fetch(event.request);

  if (response.ok) {
    const copy = response.clone();
    event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy)).catch(() => {}));
  }

  return response;
}

globalThis.addEventListener('install', () => globalThis.skipWaiting());
globalThis.addEventListener('activate', event => event.waitUntil(globalThis.clients.claim()));

globalThis.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  if (event.request.method !== 'GET') {
    return;
  }

  if (event.request.mode === 'navigate' && isPage(url)) {
    event.respondWith(fetchPage(event));
  } else if (isAsset(url)) {
    event.respondWith(fetchAsset(event));
  }
});

// During the first visit, everything was loaded before this script started
globalThis.addEventListener('message', (event) => {
  const saveMissing = async () => {
    const cache = await caches.open(CACHE_NAME);

    if (!await cache.match(PAGE_KEY)) {
      await savePage(await fetch('/'));
    }

    for (const url of event.data.assets.filter(url => isAsset(new URL(url)))) {
      if (!await cache.match(url)) {
        await cache.add(url);
      }
    }
  };

  event.waitUntil(saveMissing().catch(() => {}));
});

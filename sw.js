const CACHE_NAME = 'gestionale-family-19.12.2026_12.30';
const LOCAL_ASSETS = [
    './',
    './index.html',
    './manifest.json',
    './icona-app.jpg'
];

// Moduli ES Firebase: DEVONO essere scaricati in CORS (mai no-cors/opaque, altrimenti il browser blocca l'avvio offline)
const CRITICAL_ESM_ASSETS = [
    'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js',
    'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js',
    'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js'
];

// Risorse essenziali per interfaccia e sicurezza
const CRITICAL_CLASSIC_ASSETS = [
    'https://cdn.tailwindcss.com',
    'https://unpkg.com/lucide@0.500.0/dist/umd/lucide.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/crypto-js/4.1.1/crypto-js.min.js',
    'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap'
];

// Librerie opzionali usate su richiesta (scanner, barcode, export Word/PDF)
const OPTIONAL_ASSETS = [
    'https://cdn.jsdelivr.net/npm/jsbarcode@3.11.5/dist/JsBarcode.all.min.js',
    'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js',
    'https://unpkg.com/docx@7.8.2/build/index.js',
    'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.5.28/jspdf.plugin.autotable.min.js'
];

const isFirebaseEsm = (url) => url.includes('gstatic.com/firebasejs/');

// Helper fetch con timeout rapido
const fetchWithTimeout = (request, timeoutMs = 2500) => {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Network timeout')), timeoutMs);
        fetch(request).then(
            (response) => {
                clearTimeout(timer);
                resolve(response);
            },
            (err) => {
                clearTimeout(timer);
                reject(err);
            }
        );
    });
};

// Rimuove il flag redirected dalle risposte CORS per evitare rifiuti su Safari/iOS e WebView mobile
const toCacheableResponse = async (res) => {
    if (!res || res.type === 'opaque' || !res.redirected) return res;
    const body = await res.clone().arrayBuffer();
    return new Response(body, {
        status: res.status,
        statusText: res.statusText,
        headers: res.headers
    });
};

// Recupera un asset da eventuali cache precedenti come paracadute se la rete mobile cade durante l'aggiornamento
const copyFromPreviousCache = async (cache, url, requireCors) => {
    try {
        const prev = await caches.match(url, { ignoreVary: true });
        if (!prev) return false;
        if (requireCors && (prev.type === 'opaque' || !prev.ok)) return false;
        const cleanPrev = await toCacheableResponse(prev);
        await cache.put(url, cleanPrev.clone());
        return true;
    } catch (e) {
        return false;
    }
};

// Scarica e memorizza un singolo asset con retry per i moduli critici
const cacheAsset = async (cache, url, { requireCors = false, timeoutMs = 15000, retries = 1 } = {}) => {
    const existing = await cache.match(url, { ignoreVary: true });
    if (existing && (!requireCors || (existing.ok && existing.type !== 'opaque'))) {
        return true;
    }

    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            const req = new Request(url, { mode: 'cors' });
            const res = await fetchWithTimeout(req, timeoutMs);
            if (res && res.ok && res.type !== 'opaque') {
                const cleanRes = await toCacheableResponse(res);
                await cache.put(url, cleanRes.clone());
                if (res.url && res.url !== url) {
                    await cache.put(res.url, cleanRes.clone());
                }
                return true;
            }
        } catch (e) {
            if (attempt < retries) {
                await new Promise(r => setTimeout(r, 500));
            }
        }
    }

    // Fallback no-cors consentito SOLO per script/CSS classici, MAI per i moduli ES Firebase
    if (!requireCors) {
        try {
            const reqNoCors = new Request(url, { mode: 'no-cors' });
            const resNoCors = await fetchWithTimeout(reqNoCors, timeoutMs);
            if (resNoCors) {
                await cache.put(url, resNoCors);
                return true;
            }
        } catch (err) {}
    }

    return await copyFromPreviousCache(cache, url, requireCors);
};

const warmAllExternalAssets = async (cache) => {
    // 1. Prima i 3 moduli Firebase ES (vitali per l'avvio a freddo offline)
    await Promise.allSettled(
        CRITICAL_ESM_ASSETS.map(url => cacheAsset(cache, url, { requireCors: true, timeoutMs: 15000, retries: 1 }))
    );
    // 2. Poi Tailwind, Lucide, CryptoJS e Font
    await Promise.allSettled(
        CRITICAL_CLASSIC_ASSETS.map(url => cacheAsset(cache, url, { requireCors: false, timeoutMs: 15000, retries: 1 }))
    );
    // 3. Infine le librerie opzionali
    await Promise.allSettled(
        OPTIONAL_ASSETS.map(url => cacheAsset(cache, url, { requireCors: false, timeoutMs: 12000, retries: 0 }))
    );
};

self.addEventListener('install', (event) => {
    self.skipWaiting();
    event.waitUntil(
        caches.open(CACHE_NAME).then(async (cache) => {
            await cache.addAll(LOCAL_ASSETS);
            await warmAllExternalAssets(cache);
        })
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        (async () => {
            // Verifica che i file critici siano presenti nella nuova cache prima di rimuovere le vecchie
            const currentCache = await caches.open(CACHE_NAME);
            for (const url of CRITICAL_ESM_ASSETS) {
                const hasIt = await currentCache.match(url, { ignoreVary: true });
                if (!hasIt || hasIt.type === 'opaque') {
                    await copyFromPreviousCache(currentCache, url, true);
                }
            }
            for (const url of CRITICAL_CLASSIC_ASSETS) {
                const hasIt = await currentCache.match(url, { ignoreVary: true });
                if (!hasIt) {
                    await copyFromPreviousCache(currentCache, url, false);
                }
            }

            const cacheNames = await caches.keys();
            await Promise.all(
                cacheNames.map((cacheName) => {
                    if (cacheName !== CACHE_NAME) {
                        return caches.delete(cacheName);
                    }
                })
            );
            await self.clients.claim();
        })()
    );
});

// Messaggio di auto-riparazione cache inviato dall'app quando torna online
self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'WARM_CACHE') {
        event.waitUntil(
            caches.open(CACHE_NAME).then(cache => warmAllExternalAssets(cache))
        );
    }
});

self.addEventListener('fetch', (event) => {
    if (event.request.method !== 'GET') return;
    
    const url = event.request.url;
    if (!url.startsWith('http')) return;

    // Ignoriamo le chiamate API di Firebase (gestite dalla cache persistente IndexedDB di Firestore)
    if (url.includes('firestore.googleapis.com')) return;
    if (url.includes('identitytoolkit.googleapis.com')) return;
    if (url.includes('securetoken.googleapis.com')) return;
    if (url.includes('firebaseinstallations.googleapis.com')) return;

    const isSameOrigin = url.startsWith(self.location.origin);
    if (isSameOrigin && url.endsWith('/sw.js')) return;

    const isNavigate = event.request.mode === 'navigate';

    // 1. App principale (index.html e file locali): Cache immediata se offline, altrimenti Network-First (timeout 2.5s)
    if (isNavigate || isSameOrigin) {
        event.respondWith(
            (async () => {
                if (self.navigator && self.navigator.onLine !== false) {
                    try {
                        const networkResponse = await fetchWithTimeout(event.request, 2500);
                        if (networkResponse && networkResponse.status === 200) {
                            const cleanNet = await toCacheableResponse(networkResponse);
                            const cache = await caches.open(CACHE_NAME);
                            cache.put(event.request, cleanNet.clone());
                            return cleanNet;
                        }
                    } catch (err) {
                        // Timeout o assenza di rete: procediamo subito con la cache
                    }
                }

                const cachedRes = (await caches.match(event.request, { ignoreSearch: false, ignoreVary: true }))
                               || (await caches.match(event.request, { ignoreSearch: true, ignoreVary: true }));
                if (cachedRes) return cachedRes;

                if (isNavigate) {
                    return (await caches.match('./index.html', { ignoreVary: true }))
                        || (await caches.match('index.html', { ignoreVary: true }))
                        || (await caches.match('./', { ignoreVary: true }));
                }
                return Response.error();
            })()
        );
        return;
    }

    // 2. Librerie esterne (Firebase SDK, Tailwind, Lucide, Font): Cache-First istantaneo (0ms offline)
    event.respondWith(
        (async () => {
            const esm = isFirebaseEsm(url);
            let cachedRes = (await caches.match(event.request, { ignoreSearch: false, ignoreVary: true }))
                         || (await caches.match(event.request, { ignoreSearch: true, ignoreVary: true }));

            // Non servire mai risposte opache per i moduli ES Firebase
            if (esm && cachedRes && cachedRes.type === 'opaque') {
                cachedRes = null;
            }

            if (cachedRes) {
                // Aggiorna in background solo se online (e senza mai sovrascrivere un modulo ES con risposta opaca)
                if (self.navigator && self.navigator.onLine !== false && !esm) {
                    fetchWithTimeout(event.request, 5000).then(async (netRes) => {
                        if (netRes && (netRes.status === 200 || netRes.type === 'opaque')) {
                            const cleanNet = await toCacheableResponse(netRes);
                            const cache = await caches.open(CACHE_NAME);
                            cache.put(event.request, cleanNet.clone());
                        }
                    }).catch(() => {});
                }
                return cachedRes;
            }

            try {
                const netRes = await fetchWithTimeout(event.request, 8000);
                if (netRes) {
                    const canCache = esm
                        ? (netRes.status === 200 && netRes.type !== 'opaque')
                        : (netRes.status === 200 || netRes.type === 'opaque');
                    if (canCache) {
                        const cleanNet = await toCacheableResponse(netRes);
                        const cache = await caches.open(CACHE_NAME);
                        cache.put(event.request, cleanNet.clone());
                        return cleanNet;
                    }
                }
                return netRes;
            } catch (err) {
                return Response.error();
            }
        })()
    );
});

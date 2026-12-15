/**
 * ============================================================
 * sw.js ― オフライン動作を支える Service Worker（裏方スクリプト）
 * ============================================================
 * Service Worker はページとは別の裏側で動き、通信を仲介して
 * HTML / CSS / JS / 画像をブラウザのキャッシュに保存します。
 */

/** アセット・キャッシュのバージョン（更新時は v26 → v27 のように上げる） */
const ASSET_VERSION = 'v26';
const CACHE_NAME = `campus-wallet-${ASSET_VERSION}`;

/** 初回インストール時にあらかじめ保存しておくアプリ一式のファイル一覧 */
const PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png',
  './css/styles.css?v=26',
  './js/constants.js?v=26',
  './js/domUtils.js?v=26',
  './js/qrCode.js?v=26',
  './js/localAuthStore.js?v=26',
  './js/firebaseConfig.js?v=26',
  './js/storage.js?v=26',
  './js/formulaParser.js?v=26',
  './js/shiftCalculator.js?v=26',
  './js/calculator.js?v=26',
  './js/undoToast.js?v=26',
  './js/expenseCalendarUi.js?v=26',
  './js/csvExporter.js?v=26',
  './js/subTabs.js?v=26',
  './js/modals.js?v=26',
  './js/auth.js?v=26',
  './js/editModal.js?v=26',
  './js/pwa.js?v=26',
  './js/shiftUi.js?v=26',
  './js/shiftController.js?v=26',
  './js/ui.js?v=26',
  './js/app.js?v=26'
];

/**
 * 1. install イベント：初回登録時（または CACHE_NAME 更新時）に1回だけ実行
 * cache: 'reload' でHTTPディスクキャッシュを回避して最新ファイルを取得・保存します。
 */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => {
        const freshRequests = PRECACHE_ASSETS.map((url) => new Request(url, { cache: 'reload' }));
        return cache.addAll(freshRequests);
      })
      .then(() => self.skipWaiting())
  );
});

/**
 * 2. activate イベント：新しい Service Worker が動き出したときに実行
 * 古いバージョンのキャッシュを削除し、開いているタブへ即座に適用します。
 */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

/**
 * 3. fetch イベント：アプリがファイルやページを読み込むたびに実行
 * 画面遷移（HTML）は cache: 'no-cache' で常にサーバー上の更新を確認し、
 * オフライン時のみキャッシュから返します。
 */
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin) return;

  const networkRequest = event.request.mode === 'navigate'
    ? new Request(event.request, { cache: 'no-cache' })
    : event.request;

  event.respondWith(
    fetch(networkRequest)
      .then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const responseClone = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseClone);
          });
        }
        return response;
      })
      .catch(async () => {
        const cached = (await caches.match(event.request))
          || (await caches.match(event.request, { ignoreSearch: true }));
        if (cached) return cached;

        if (event.request.mode === 'navigate') {
          return (await caches.match('./index.html')) || caches.match('./');
        }
        return Response.error();
      })
  );
});

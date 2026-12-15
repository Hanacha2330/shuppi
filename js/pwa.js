/**
 * ============================================================
 * pwa.js ― PWA（iPhone・Android ホーム画面追加・オフライン動作）制御
 * ============================================================
 * Service Worker の登録に加え、Android のネイティブインストールダイアログ起動と、
 * iPhone（Safari等）や非対応ブラウザ向けの案内モーダル表示を行います。
 * スマホでサイト閲覧中は常に「インストール」ボタンからホーム画面へ追加できます。
 */

import { PUBLIC_APP_URL } from './constants.js?v=24';
import { renderQrSvg, downloadQrPng } from './qrCode.js?v=24';
import {
  closeOtherModals,
  bindModalBackdropClose,
  renderInstallModalPlatform,
  setInstallModalVisible
} from './modals.js?v=24';
import { byId, setText, setStatusMessage } from './domUtils.js?v=24';

/**
 * オフライン動作のための Service Worker（sw.js）を登録します。
 */
function registerServiceWorker() {
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('./sw.js?v=24', { scope: './', updateViaCache: 'none' }).catch(() => {
      // 未対応環境や登録失敗時でもアプリ本体の利用は止めない
    });
  }
}

/**
 * すでにホーム画面アイコンから全画面（スタンドアロン）起動しているかを判定します。
 *
 * @returns {boolean}
 */
export function isRunningStandalone() {
  return Boolean(window.navigator.standalone)
    || window.matchMedia?.('(display-mode: standalone)').matches
    || window.matchMedia?.('(display-mode: fullscreen)').matches
    || false;
}

/**
 * 端末OS・スマホ画面・アプリ内ブラウザ（LINE等）かどうかを判定します。
 *
 * @returns {{ platform: 'ios'|'android'|'other', isMobile: boolean, isInAppBrowser: boolean }}
 */
export function detectInstallEnvironment() {
  const ua = (window.navigator.userAgent || '').toLowerCase();
  // iPadOS 13以降は User-Agent が MacIntel になるためタッチ点数も併せて判定する
  const isIos = /iphone|ipad|ipod/.test(ua)
    || (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
  const isAndroid = /android/.test(ua);
  const isTouchNarrowScreen = window.matchMedia?.('(max-width: 768px) and (pointer: coarse)').matches ?? false;
  const isInAppBrowser = /line\/|instagram|fban|fbav|twitter|wv\)/.test(ua);

  const platform = isIos ? 'ios' : (isAndroid ? 'android' : 'other');
  const isMobile = isIos || isAndroid || isTouchNarrowScreen;

  return { platform, isMobile, isInAppBrowser };
}

/**
 * ローカル開発環境（localhost / 127.0.0.1 / ::1 / file:）かどうかを判定します。
 *
 * @returns {boolean}
 */
function isLocalDevEnvironment() {
  if (window.location.protocol === 'file:') return true;
  const host = (window.location.hostname || '').toLowerCase();
  return host === '' || host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

function buildInstallUrl(baseUrl) {
  const clean = String(baseUrl || '').split(/[?#]/)[0];
  return `${clean}?install=1`;
}

function getCurrentAppInstallUrl() {
  if (window.location.protocol === 'file:' || window.location.origin === 'null') {
    return buildInstallUrl(window.location.href);
  }
  return buildInstallUrl(`${window.location.origin}${window.location.pathname}`);
}

async function copyUrlToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Clipboard API 制限時は下のフォールバックを使用
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.setAttribute('aria-hidden', 'true');
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    textarea.remove();
    return Boolean(copied);
  } catch {
    return false;
  }
}

/**
 * iPhone / Android 向けのインストールボタン・QR共有・設定内導線とモーダル操作を初期化します。
 *
 * @returns {{ openedInstallFromQuery: boolean }}
 */
export function setupPWA() {
  registerServiceWorker();

  const headerInstallBtn = byId('btn-install-app');
  const settingsInstallSection = byId('settings-install-section');
  const settingsInstallBtn = byId('btn-settings-install');

  let deferredPrompt = null;
  let useCurrentUrlForQr = false;

  const getActiveQrTargetUrl = () => {
    if (isLocalDevEnvironment() && !useCurrentUrlForQr) {
      return buildInstallUrl(PUBLIC_APP_URL);
    }
    return getCurrentAppInstallUrl();
  };

  const renderQrSection = () => {
    const isLocal = isLocalDevEnvironment();
    const showingPublic = isLocal && !useCurrentUrlForQr;
    const targetUrl = getActiveQrTargetUrl();

    const svgEl = byId('qr-code-svg');
    if (svgEl) {
      renderQrSvg(svgEl, targetUrl);
    }
    setText('qr-target-url', targetUrl);

    const localhostNote = byId('qr-localhost-note');
    if (localhostNote) {
      localhostNote.hidden = !showingPublic;
    }

    const toggleUrlBtn = byId('btn-qr-toggle-url');
    if (toggleUrlBtn) {
      toggleUrlBtn.hidden = !isLocal;
      toggleUrlBtn.textContent = showingPublic ? '現在のURLに切替' : '公開URLに戻す';
    }
  };

  const syncInstallButtonsVisibility = () => {
    const standalone = isRunningStandalone();
    const env = detectInstallEnvironment();

    // スタンドアロン起動時は非表示、ブラウザ閲覧中はスマホ・タブレットなら常にヘッダー表示する
    if (headerInstallBtn) {
      headerInstallBtn.hidden = standalone || (!env.isMobile && !deferredPrompt);
    }
    if (settingsInstallSection) {
      settingsInstallSection.hidden = standalone;
    }
  };

  const openInstallModalForPlatform = (platform, triggerId = 'btn-install-app') => {
    closeOtherModals('install-modal', document.body.dataset.mode);
    setStatusMessage('qr-feedback-msg', '');
    renderQrSection();
    setInstallModalVisible(true, platform, detectInstallEnvironment().isInAppBrowser, triggerId);
  };

  const triggerInstallFlow = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      deferredPrompt = null;
      if (choice?.outcome === 'accepted') {
        syncInstallButtonsVisibility();
        return;
      }
      syncInstallButtonsVisibility();
    }

    const env = detectInstallEnvironment();
    const defaultPlatform = env.platform === 'android' ? 'android' : 'ios';
    openInstallModalForPlatform(defaultPlatform, 'btn-install-app');
  };

  // Android Chrome 等がインストール可能イベントを発火したときにダイアログを保持
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    syncInstallButtonsVisibility();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    syncInstallButtonsVisibility();
  });

  window.addEventListener('pageshow', syncInstallButtonsVisibility);

  headerInstallBtn?.addEventListener('click', triggerInstallFlow);
  settingsInstallBtn?.addEventListener('click', triggerInstallFlow);
  byId('btn-open-qr')?.addEventListener('click', () => {
    openInstallModalForPlatform('qr', 'btn-open-qr');
  });
  byId('btn-settings-open-qr')?.addEventListener('click', () => {
    openInstallModalForPlatform('qr', null);
  });

  // インストール案内モーダル内の iPhone / Android / QRコード タブ切り替え
  byId('install-tab-ios')?.addEventListener('click', () => {
    renderInstallModalPlatform('ios', detectInstallEnvironment().isInAppBrowser);
  });
  byId('install-tab-android')?.addEventListener('click', () => {
    renderInstallModalPlatform('android', detectInstallEnvironment().isInAppBrowser);
  });
  byId('install-tab-qr')?.addEventListener('click', () => {
    setStatusMessage('qr-feedback-msg', '');
    renderQrSection();
    renderInstallModalPlatform('qr', detectInstallEnvironment().isInAppBrowser);
  });

  // QRパネル内のURLコピー・PNG保存・URL切替ボタン
  byId('btn-copy-app-url')?.addEventListener('click', async () => {
    const ok = await copyUrlToClipboard(getActiveQrTargetUrl());
    setStatusMessage(
      'qr-feedback-msg',
      ok ? 'インストール用URLをコピーしました。' : 'URLのコピーに失敗しました。',
      !ok
    );
  });

  byId('btn-download-qr')?.addEventListener('click', async () => {
    try {
      await downloadQrPng(getActiveQrTargetUrl(), 'campus-wallet-qr.png');
      setStatusMessage('qr-feedback-msg', 'QRコード画像（PNG）を保存しました。');
    } catch {
      setStatusMessage('qr-feedback-msg', 'QR画像の保存に失敗しました。', true);
    }
  });

  byId('btn-qr-toggle-url')?.addEventListener('click', () => {
    useCurrentUrlForQr = !useCurrentUrlForQr;
    setStatusMessage('qr-feedback-msg', '');
    renderQrSection();
  });

  // インストール案内モーダルを閉じる操作
  const closeInstallModal = () => setInstallModalVisible(false);
  byId('btn-close-install')?.addEventListener('click', closeInstallModal);
  byId('btn-done-install')?.addEventListener('click', closeInstallModal);
  bindModalBackdropClose('install-modal', closeInstallModal);

  // 設定モーダル「最新版を確認して更新」：入力データを消さずにSWキャッシュのみ更新して再読み込み
  const updateBtn = byId('btn-check-update');
  updateBtn?.addEventListener('click', async () => {
    if (!navigator.onLine) {
      setStatusMessage('update-status-msg', 'オフラインのため最新版を確認できません。', true);
      return;
    }

    updateBtn.disabled = true;
    setStatusMessage('update-status-msg', '最新バージョンを確認しています…');

    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((reg) => reg.update().catch(() => {})));
      }
      if ('caches' in window) {
        const cacheKeys = await caches.keys();
        await Promise.all(cacheKeys.map((key) => caches.delete(key)));
      }
      setStatusMessage('update-status-msg', 'キャッシュを更新しました。画面を再読み込みします…');
      window.setTimeout(() => {
        window.location.reload();
      }, 250);
    } catch {
      updateBtn.disabled = false;
      setStatusMessage('update-status-msg', '更新確認に失敗しました。ページの再読み込みをお試しください。', true);
    }
  });

  syncInstallButtonsVisibility();

  // ?install=1 付きで開かれた場合はクエリを整理し、非スタンドアロン時はインストール案内を表示
  let openedInstallFromQuery = false;
  const params = new URLSearchParams(window.location.search);
  if (params.get('install') === '1') {
    params.delete('install');
    const nextQuery = params.toString();
    const cleanedUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
    try {
      window.history.replaceState(null, '', cleanedUrl);
    } catch {
      // file:// 等で履歴置換できない場合でも処理は継続
    }

    if (!isRunningStandalone()) {
      const env = detectInstallEnvironment();
      const defaultPlatform = env.platform === 'android' ? 'android' : 'ios';
      openInstallModalForPlatform(defaultPlatform, 'btn-install-app');
      openedInstallFromQuery = true;
    }
  }

  return { openedInstallFromQuery };
}

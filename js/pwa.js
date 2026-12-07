/**
 * ============================================================
 * pwa.js ― PWA（iPhone・Android ホーム画面追加・オフライン動作）制御
 * ============================================================
 * Service Worker の登録に加え、Android のネイティブインストールダイアログ起動と、
 * iPhone（Safari等）や非対応ブラウザ向けの案内モーダル表示を行います。
 * スマホでサイト閲覧中は常に「インストール」ボタンからホーム画面へ追加できます。
 */

import {
  closeOtherModals,
  bindModalBackdropClose,
  renderInstallModalPlatform,
  setInstallModalVisible
} from './modals.js?v=21';
import { byId, setStatusMessage } from './domUtils.js?v=21';

/**
 * オフライン動作のための Service Worker（sw.js）を登録します。
 */
function registerServiceWorker() {
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('./sw.js?v=21', { scope: './', updateViaCache: 'none' }).catch(() => {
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
 * iPhone / Android 向けのインストールボタン・設定内導線とモーダル操作を初期化します。
 */
export function setupPWA() {
  registerServiceWorker();

  const headerInstallBtn = byId('btn-install-app');
  const settingsInstallSection = byId('settings-install-section');
  const settingsInstallBtn = byId('btn-settings-install');

  let deferredPrompt = null;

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

    closeOtherModals('install-modal', document.body.dataset.mode);

    const env = detectInstallEnvironment();
    const defaultPlatform = env.platform === 'android' ? 'android' : 'ios';
    setInstallModalVisible(true, defaultPlatform, env.isInAppBrowser);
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

  // インストール案内モーダル内の iPhone / Android 手順タブ切り替え
  byId('install-tab-ios')?.addEventListener('click', () => {
    renderInstallModalPlatform('ios', detectInstallEnvironment().isInAppBrowser);
  });
  byId('install-tab-android')?.addEventListener('click', () => {
    renderInstallModalPlatform('android', detectInstallEnvironment().isInAppBrowser);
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
}

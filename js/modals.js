/**
 * ============================================================
 * modals.js ― 設定・使い方・PWAインストール案内モーダル制御モジュール
 * ============================================================
 * 設定モーダル（モード切替）・モード別の使い方ガイド・
 * スマホ向けインストール案内モーダルの開閉と背面スクロールロックを一元管理します。
 */

import { APP_VERSION, APP_MODES, APP_THEMES, MODE_GUIDE_CONTENT, normalizeMode } from './constants.js?v=27';
import { isGuideDismissed, loadThemePreference } from './storage.js?v=27';
import { byId } from './domUtils.js?v=27';

/** 設定モーダルが開いているかを返します */
export function isSettingsOpen() {
  const el = byId('settings-modal');
  return Boolean(el && !el.hidden);
}

/** 使い方説明モーダルが開いているかを返します */
export function isGuideOpen() {
  const el = byId('usage-guide');
  return Boolean(el && !el.hidden);
}

/** PWAインストール案内モーダルが開いているかを返します */
export function isInstallModalOpen() {
  const el = byId('install-modal');
  return Boolean(el && !el.hidden);
}

/** 編集モーダルが開いているかを返します */
export function isEditModalOpen() {
  const el = byId('edit-modal');
  return Boolean(el && !el.hidden);
}

/** ログイン・マイアカウントモーダルが開いているかを返します */
export function isAuthModalOpen() {
  const el = byId('auth-modal');
  return Boolean(el && !el.hidden);
}

/** 選択日シフト編集ボトムシートが開いているかを返します */
export function isDaySheetOpen() {
  const el = byId('selected-day-modal');
  return Boolean(el && !el.hidden);
}

/** シフト一括登録・コピーモーダルが開いているかを返します */
export function isShiftToolsOpen() {
  const el = byId('shift-tools-modal');
  return Boolean(el && !el.hidden);
}

/**
 * いずれかのモーダルが開いているあいだは背面ページのスクロールを止めます。
 * モーダル間の連続切り替えでもロックが途切れないように一元管理します。
 */
export function syncModalScrollLock() {
  document.body.classList.toggle(
    'modal-open',
    isSettingsOpen()
      || isGuideOpen()
      || isInstallModalOpen()
      || isEditModalOpen()
      || isAuthModalOpen()
      || isDaySheetOpen()
      || isShiftToolsOpen()
  );
}

/**
 * 指定したモーダル以外の開いているモーダルをまとめて閉じます。
 *
 * @param {string|null} [exceptModalId]
 * @param {string} [mode]
 */
export function closeOtherModals(exceptModalId = null, mode = APP_MODES.STUDENT) {
  if (exceptModalId !== 'settings-modal' && isSettingsOpen()) setSettingsVisible(false, mode);
  if (exceptModalId !== 'usage-guide' && isGuideOpen()) setGuideVisible(false, mode);
  if (exceptModalId !== 'install-modal' && isInstallModalOpen()) setInstallModalVisible(false);
  if (exceptModalId !== 'edit-modal' && isEditModalOpen()) setEditModalVisible(false);
  if (exceptModalId !== 'auth-modal' && isAuthModalOpen()) setAuthModalVisible(false);
  if (exceptModalId !== 'selected-day-modal' && isDaySheetOpen()) setDaySheetVisible(false);
  if (exceptModalId !== 'shift-tools-modal' && isShiftToolsOpen()) setShiftToolsVisible(false);
}

/**
 * モーダルの暗い背景（オーバーレイ）をクリックしたときに閉じる処理を共通登録します。
 *
 * @param {string} modalId
 * @param {() => void} onClose
 */
export function bindModalBackdropClose(modalId, onClose) {
  byId(modalId)?.addEventListener('click', (event) => {
    if (event.target.id === modalId) {
      onClose();
    }
  });
}

/**
 * モーダルの表示状態とトリガーボタンの aria-expanded、初期フォーカスを共通更新します。
 */
function toggleOverlayModal(modalId, visible, { triggerId = null, focusId = null, focusSelector = null } = {}) {
  const isVisible = Boolean(visible);
  const modalEl = byId(modalId);
  const triggerEl = triggerId ? byId(triggerId) : null;

  if (modalEl) {
    modalEl.hidden = !isVisible;
  }
  if (triggerEl) {
    triggerEl.setAttribute('aria-expanded', String(isVisible));
  }
  syncModalScrollLock();

  if (isVisible && modalEl) {
    const targetFocus = (focusId ? byId(focusId) : null)
      || (focusSelector ? modalEl.querySelector(focusSelector) : null);
    targetFocus?.focus({ preventScroll: true });
  }
}

/**
 * 設定モーダル内の表示テーマ選択（ライト / ダーク / 端末連動）の見た目を同期します。
 *
 * @param {string} theme
 */
export function renderThemeSelector(theme) {
  const safeTheme = Object.values(APP_THEMES).includes(theme) ? theme : APP_THEMES.LIGHT;
  document.querySelectorAll('#theme-selector .theme-btn[data-theme]').forEach((btn) => {
    const isActive = btn.dataset.theme === safeTheme;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-checked', String(isActive));
  });
}

/**
 * 設定モーダル内のモードカード選択状態・テーマ選択・「切替時に説明を表示」を同期します。
 *
 * @param {string} mode
 */
export function renderSettingsState(mode) {
  const safeMode = normalizeMode(mode);

  document.querySelectorAll('#mode-selector .mode-card[data-mode]').forEach((card) => {
    const isActive = card.dataset.mode === safeMode;
    card.classList.toggle('active', isActive);
    card.setAttribute('aria-checked', String(isActive));
  });

  renderThemeSelector(loadThemePreference());

  const toggleEl = byId('toggle-mode-guide');
  if (toggleEl) {
    toggleEl.checked = !isGuideDismissed(safeMode);
  }

  const labelEl = byId('settings-guide-mode-label');
  if (labelEl) {
    labelEl.textContent = safeMode === APP_MODES.WORKER ? '社会人モード' : '学生モード';
  }

  const verEl = byId('settings-version-label');
  if (verEl) {
    verEl.textContent = `現在 version ${APP_VERSION}`;
  }
}

/**
 * モード別の説明ページ（タイトル・バッジ・リード文・3ステップ）を描画します。
 *
 * @param {string} mode
 */
export function renderGuideContent(mode) {
  const safeMode = normalizeMode(mode);
  const content = MODE_GUIDE_CONTENT[safeMode];

  const badgeEl = byId('usage-guide-badge');
  const titleEl = byId('usage-guide-title');
  const leadEl = byId('usage-guide-lead');
  const stepsEl = byId('usage-guide-steps');
  const noteEl = byId('usage-guide-note');

  if (badgeEl) badgeEl.textContent = content.badge;
  if (titleEl) titleEl.textContent = content.title;
  if (leadEl) leadEl.textContent = content.lead;
  if (noteEl) noteEl.textContent = content.note;

  if (stepsEl) {
    stepsEl.textContent = '';
    content.steps.forEach((step, idx) => {
      const li = document.createElement('li');
      li.className = 'guide-step';

      const numBadge = document.createElement('span');
      numBadge.className = 'guide-step-num num';
      numBadge.textContent = String(idx + 1);

      const textWrap = document.createElement('span');
      const strong = document.createElement('strong');
      strong.textContent = step.label;
      textWrap.appendChild(strong);
      textWrap.appendChild(document.createTextNode(`：${step.text}`));

      li.appendChild(numBadge);
      li.appendChild(textWrap);
      stepsEl.appendChild(li);
    });
  }
}

/**
 * PWAインストール案内モーダル内の iPhone / Android / QRコード タブとアプリ内ブラウザ注意表示を切り替えます。
 *
 * @param {'ios'|'android'|'qr'} platform
 * @param {boolean} [isInAppBrowser]
 */
export function renderInstallModalPlatform(platform, isInAppBrowser = false) {
  const safePlatform = (platform === 'android' || platform === 'qr') ? platform : 'ios';
  const tabs = [
    ['ios', byId('install-tab-ios'), byId('install-panel-ios')],
    ['android', byId('install-tab-android'), byId('install-panel-android')],
    ['qr', byId('install-tab-qr'), byId('install-panel-qr')]
  ];
  const inAppAlert = byId('install-inapp-alert');

  tabs.forEach(([key, tabEl, panelEl]) => {
    const isActive = key === safePlatform;
    if (tabEl) {
      tabEl.classList.toggle('active', isActive);
      tabEl.setAttribute('aria-selected', String(isActive));
    }
    if (panelEl) {
      panelEl.hidden = !isActive;
    }
  });

  if (inAppAlert) {
    inAppAlert.hidden = safePlatform === 'qr' || !isInAppBrowser;
  }
}

/**
 * 設定モーダルの表示／非表示を切り替えます。
 *
 * @param {boolean} visible
 * @param {string} [mode]
 */
export function setSettingsVisible(visible, mode = APP_MODES.STUDENT) {
  if (visible) {
    renderSettingsState(mode);
  }
  toggleOverlayModal('settings-modal', visible, {
    triggerId: 'btn-open-settings',
    focusSelector: '.mode-card.active'
  });
}

/**
 * モード別の説明モーダルの表示／非表示を切り替えます。
 *
 * @param {boolean} visible
 * @param {string} [mode]
 */
export function setGuideVisible(visible, mode = APP_MODES.STUDENT) {
  if (visible) {
    renderGuideContent(mode);
  }
  toggleOverlayModal('usage-guide', visible, {
    triggerId: 'btn-toggle-guide',
    focusId: 'btn-confirm-guide'
  });
}

/**
 * スマホ向け「ホーム画面にインストール」案内モーダルの表示／非表示を切り替えます。
 *
 * @param {boolean} visible
 * @param {'ios'|'android'|'qr'} [platform]
 * @param {boolean} [isInAppBrowser]
 * @param {string} [triggerId]
 */
export function setInstallModalVisible(
  visible,
  platform = 'ios',
  isInAppBrowser = false,
  triggerId = 'btn-install-app'
) {
  if (visible) {
    renderInstallModalPlatform(platform, isInAppBrowser);
  }
  toggleOverlayModal('install-modal', visible, {
    triggerId,
    focusId: 'btn-done-install'
  });
  if (!visible) {
    byId('btn-install-app')?.setAttribute('aria-expanded', 'false');
    byId('btn-open-qr')?.setAttribute('aria-expanded', 'false');
  }
}

/**
 * 固定費・変動費・保存済みシフト編集モーダルの表示／非表示を切り替えます。
 *
 * @param {boolean} visible
 * @param {string|null} [focusId]
 */
export function setEditModalVisible(visible, focusId = null) {
  toggleOverlayModal('edit-modal', visible, {
    focusId: focusId || 'btn-close-edit'
  });
}

/**
 * ログイン／マイアカウントモーダルの表示・非表示を切り替えます。
 *
 * @param {boolean} visible
 * @param {string|null} [focusId]
 */
export function setAuthModalVisible(visible, focusId = null) {
  toggleOverlayModal('auth-modal', visible, {
    triggerId: 'btn-open-auth',
    focusId: focusId || 'btn-close-auth'
  });
}

/**
 * 選択日シフト編集ボトムシートの表示・非表示を切り替えます。
 *
 * @param {boolean} visible
 */
export function setDaySheetVisible(visible) {
  toggleOverlayModal('selected-day-modal', visible, {
    focusId: 'btn-close-day-sheet'
  });
}

/**
 * シフト一括登録・コピーモーダルの表示・非表示を切り替えます。
 *
 * @param {boolean} visible
 */
export function setShiftToolsVisible(visible) {
  toggleOverlayModal('shift-tools-modal', visible, {
    triggerId: 'btn-open-shift-tools',
    focusId: 'btn-close-shift-tools'
  });
}

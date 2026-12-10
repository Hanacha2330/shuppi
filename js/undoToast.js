/**
 * ============================================================
 * undoToast.js ― 削除・一括操作の取り消し（Undo）トースト通知
 * ============================================================
 * 削除や月次リセットなどの操作直後に画面下部へトーストを表示し、
 * 「元に戻す」ボタンから直前のスナップショットへ復元できるようにします。
 */

import { byId } from './domUtils.js?v=22';

let pendingUndoCallback = null;
let autoHideTimerId = null;
let isSetupBound = false;

/**
 * Undoトーストを非表示にし、保留中のタイマーとコールバックを破棄します。
 */
export function hideUndoToast() {
  if (autoHideTimerId !== null) {
    window.clearTimeout(autoHideTimerId);
    autoHideTimerId = null;
  }
  pendingUndoCallback = null;

  const toastEl = byId('undo-toast');
  if (toastEl) {
    toastEl.hidden = true;
    toastEl.classList.remove('is-visible');
  }
}

/**
 * トースト内の「元に戻す」「閉じる」ボタンにクリックイベントを1回だけ登録します。
 */
export function setupUndoToast() {
  if (isSetupBound) return;

  const actionBtn = byId('btn-undo-action');
  const closeBtn = byId('btn-undo-close');
  if (!actionBtn && !closeBtn) return;

  isSetupBound = true;

  if (actionBtn) {
    actionBtn.addEventListener('click', () => {
      const callback = pendingUndoCallback;
      hideUndoToast();
      if (typeof callback === 'function') {
        callback();
      }
    });
  }

  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      hideUndoToast();
    });
  }
}

/**
 * メッセージと復元用コールバックを指定してUndoトーストを表示します。
 * 指定時間（既定 5.5 秒）経過後は自動的に閉じます。
 *
 * @param {string} message
 * @param {Function} onUndo
 * @param {number} [durationMs]
 */
export function showUndoToast(message, onUndo, durationMs = 5500) {
  setupUndoToast();
  hideUndoToast();

  const toastEl = byId('undo-toast');
  const msgEl = byId('undo-toast-msg');
  if (!toastEl || !msgEl) return;

  pendingUndoCallback = typeof onUndo === 'function' ? onUndo : null;
  msgEl.textContent = String(message ?? '');
  toastEl.hidden = false;
  toastEl.classList.add('is-visible');

  const safeDuration = Math.max(1000, Number(durationMs) || 5500);
  autoHideTimerId = window.setTimeout(() => {
    hideUndoToast();
  }, safeDuration);
}

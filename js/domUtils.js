/**
 * ============================================================
 * domUtils.js ― 画面描画・フォーム読み取り共通 DOM ヘルパー
 * ============================================================
 * 各モジュールで重複しがちな要素取得・テキスト更新・XSS対策エスケープ・
 * 入力欄同期を1か所にまとめて保守性を高めています。
 */

/**
 * ID を指定して DOM 要素を取得します。
 *
 * @param {string} id
 * @returns {HTMLElement|null}
 */
export function byId(id) {
  return document.getElementById(id);
}

/**
 * 指定 ID の要素が存在する場合のみ、テキスト内容を安全に更新します。
 *
 * @param {string} id
 * @param {string|number} text
 */
export function setText(id, text) {
  const el = byId(id);
  if (el) {
    el.textContent = String(text ?? '');
  }
}

/**
 * ユーザーが入力した文字を innerHTML に埋め込む際の XSS を防ぐエスケープ処理。
 *
 * @param {unknown} str
 * @returns {string}
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * 入力欄の値を状態と同期します（編集中フィールドのカーソル位置破壊を防ぐ）。
 *
 * @param {HTMLInputElement|HTMLSelectElement|null} el
 * @param {string|number} value
 * @param {boolean} [force]
 */
export function syncInputValue(el, value, force = false) {
  if (!el) return;
  if (!force && document.activeElement === el) return;
  const nextVal = String(value);
  if (el.value !== nextVal) {
    el.value = nextVal;
  }
}

/**
 * 数値入力欄の値を読み取り、指定された最小値〜最大値の範囲に丸めて返します。
 *
 * @param {string} id
 * @param {{ min?: number, max?: number, fallback?: number }} [options]
 * @returns {number}
 */
export function readNumberInput(id, { min = 0, max = Infinity, fallback = 0 } = {}) {
  const el = byId(id);
  const raw = el ? el.value : '';
  if (raw === '') return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

/**
 * 通知・エラーメッセージ要素の表示内容とエラー状態をまとめて更新します。
 * 空文字を渡した場合は要素を非表示にします。
 *
 * @param {string} id
 * @param {string} message
 * @param {boolean} [isError]
 */
export function setStatusMessage(id, message, isError = false) {
  const el = byId(id);
  if (!el) return;
  const text = String(message ?? '').trim();
  el.textContent = text;
  el.classList.toggle('is-error', Boolean(isError));
  el.hidden = text === '';
}

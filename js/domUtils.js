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

function populateTimeOptions(selectEl, count, unitSuffix) {
  if (!selectEl || selectEl.options.length > 0) return;
  for (let i = 0; i < count; i += 1) {
    const val = String(i).padStart(2, '0');
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = `${val}${unitSuffix}`;
    selectEl.appendChild(opt);
  }
}

/**
 * 時（00〜23）と分（00〜59）のプルダウンおよび隠しフィールドへ "HH:MM" を反映します。
 *
 * @param {string} baseId
 * @param {string} [timeStr]
 */
export function setTimeSelectValue(baseId, timeStr = '09:00') {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(timeStr ?? '').trim());
  let hh = '09';
  let mm = '00';
  if (match) {
    const rawH = Number(match[1]);
    const rawM = Number(match[2]);
    if (rawH >= 0 && rawH <= 23 && rawM >= 0 && rawM <= 59) {
      hh = String(rawH).padStart(2, '0');
      mm = String(rawM).padStart(2, '0');
    }
  }

  const normalized = `${hh}:${mm}`;
  const hourEl = byId(`${baseId}-hour`);
  const minEl = byId(`${baseId}-min`);
  const hiddenEl = byId(baseId);
  if (hourEl) hourEl.value = hh;
  if (minEl) minEl.value = mm;
  if (hiddenEl) hiddenEl.value = normalized;
}

/**
 * スマホでネイティブ時刻ダイアログが画面切れする問題を防ぐため、
 * 時・分の2連セレクトを初期化し隠しフィールドと双方向同期させます。
 *
 * @param {string} baseId
 * @param {string} [defaultTime]
 */
export function initTimeSelectGroup(baseId, defaultTime = '09:00') {
  const hourEl = byId(`${baseId}-hour`);
  const minEl = byId(`${baseId}-min`);
  const hiddenEl = byId(baseId);
  if (!hourEl || !minEl || !hiddenEl) return;

  populateTimeOptions(hourEl, 24, '時');
  populateTimeOptions(minEl, 60, '分');
  setTimeSelectValue(baseId, hiddenEl.value || defaultTime);

  const syncHidden = () => {
    hiddenEl.value = `${hourEl.value}:${minEl.value}`;
  };
  hourEl.addEventListener('change', syncHidden);
  minEl.addEventListener('change', syncHidden);
}

const slideAnimationCleanups = new WeakMap();

/**
 * カレンダーグリッドの月切替スライドアニメーション（左右方向）を再生します。
 *
 * @param {HTMLElement|null} element
 * @param {'prev'|'next'|null|undefined} direction
 */
export function triggerCalendarSlideAnimation(element, direction) {
  if (!element || (direction !== 'prev' && direction !== 'next')) return;

  slideAnimationCleanups.get(element)?.();
  element.classList.remove('is-sliding-next', 'is-sliding-prev');
  void element.offsetWidth;

  const animClass = direction === 'prev' ? 'is-sliding-prev' : 'is-sliding-next';
  let timerId = null;

  const cleanup = () => {
    element.classList.remove('is-sliding-next', 'is-sliding-prev');
    element.removeEventListener('animationend', cleanup);
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    if (slideAnimationCleanups.get(element) === cleanup) {
      slideAnimationCleanups.delete(element);
    }
  };

  slideAnimationCleanups.set(element, cleanup);
  element.addEventListener('animationend', cleanup);
  timerId = window.setTimeout(cleanup, 260);
  element.classList.add(animClass);
}

/**
 * カレンダー要素へ左右スワイプ（タッチ＋PCのマウス/ペンドラッグ）による月切替を登録します。
 * スワイプ成立直後の誤タップを防ぐため、キャプチャフェーズでクリックを短時間抑止します。
 *
 * @param {HTMLElement|null} element
 * @param {{
 *   onSwipeLeft?: () => void,
 *   onSwipeRight?: () => void,
 *   threshold?: number,
 *   verticalTolerance?: number
 * }} [options]
 */
export function bindHorizontalSwipe(
  element,
  { onSwipeLeft, onSwipeRight, threshold = 48, verticalTolerance = 1.3 } = {}
) {
  if (!element) return;

  let touchState = null;
  let pointerState = null;
  let suppressClickUntil = 0;

  const isInteractiveField = (target) => Boolean(target?.closest?.('input, select, textarea'));

  const handleSwipeDelta = (dx, dy, minDistance) => {
    if (Math.abs(dx) < minDistance || Math.abs(dx) <= Math.abs(dy) * verticalTolerance) {
      return;
    }
    suppressClickUntil = Date.now() + 350;
    if (dx < 0) {
      onSwipeLeft?.();
    } else if (dx > 0) {
      onSwipeRight?.();
    }
  };

  element.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 1 || isInteractiveField(event.target)) {
      touchState = null;
      return;
    }
    const touch = event.touches[0];
    touchState = {
      startX: touch.clientX,
      startY: touch.clientY,
      lastX: touch.clientX,
      lastY: touch.clientY
    };
  }, { passive: true });

  element.addEventListener('touchmove', (event) => {
    if (!touchState || event.touches.length !== 1) {
      touchState = null;
      return;
    }
    const touch = event.touches[0];
    touchState.lastX = touch.clientX;
    touchState.lastY = touch.clientY;
  }, { passive: true });

  element.addEventListener('touchend', (event) => {
    if (!touchState) return;
    const touch = event.changedTouches?.[0];
    const endX = touch ? touch.clientX : touchState.lastX;
    const endY = touch ? touch.clientY : touchState.lastY;
    const dx = endX - touchState.startX;
    const dy = endY - touchState.startY;
    touchState = null;
    handleSwipeDelta(dx, dy, threshold);
  }, { passive: true });

  element.addEventListener('touchcancel', () => {
    touchState = null;
  }, { passive: true });

  element.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch' || event.button !== 0 || isInteractiveField(event.target)) {
      pointerState = null;
      return;
    }
    pointerState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY
    };
  });

  element.addEventListener('pointerup', (event) => {
    if (!pointerState || event.pointerType === 'touch' || event.pointerId !== pointerState.pointerId) {
      return;
    }
    const dx = event.clientX - pointerState.startX;
    const dy = event.clientY - pointerState.startY;
    pointerState = null;
    handleSwipeDelta(dx, dy, Math.max(64, threshold));
  });

  element.addEventListener('pointercancel', () => {
    pointerState = null;
  });

  element.addEventListener('click', (event) => {
    if (Date.now() < suppressClickUntil) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
    }
  }, true);
}

/**
 * テキストをクリップボードへコピーします（Clipboard API 制限時は textarea 選択でフォールバック）。
 *
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyTextToClipboard(text) {
  const value = String(text ?? '');
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Clipboard API 制限時は下のフォールバックを使用
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = value;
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
 * Blob データを指定ファイル名でブラウザからダウンロードさせます。
 *
 * @param {Blob} blob
 * @param {string} filename
 */
export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

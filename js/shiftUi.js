/**
 * ============================================================
 * shiftUi.js ― カレンダー型シフト・保存済みテンプレート・差し引きの画面描画
 * ============================================================
 * 学生モードの「収入・扶養」タブ内にある、月間カレンダー・スタンプ連続入力・
 * 日別シフト編集・保存済みシフト選択・まかない/交通費差し引きを描画します。
 */

import { SHIFT_DEDUCTION_TYPES } from './constants.js?v=13';
import { formatYen } from './calculator.js?v=13';
import {
  formatYearMonthJa,
  formatDateHeadingJa,
  formatDurationMinutes,
  getDefaultSelectedDateForMonth,
  matchesShiftTemplate
} from './shiftCalculator.js?v=13';

function byId(id) {
  return document.getElementById(id);
}

function setText(id, text) {
  const el = byId(id);
  if (el) el.textContent = text;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatDeductionAmount(amount) {
  return amount > 0 ? `-${formatYen(amount)}` : '¥0';
}

function formatShiftMetaText(detail, timeUnit) {
  const breakNote = detail.breakMinutes > 0 ? ` ・休憩${detail.breakMinutes}分` : '';
  const unitNote = detail.cutMinutes > 0
    ? ` ・${timeUnit}分刻み→${formatDurationMinutes(detail.payableMinutes)}（端数切捨${detail.cutMinutes}分）`
    : ` ・実働${formatDurationMinutes(detail.payableMinutes)}`;
  return `${detail.startTime}〜${detail.endTime}${breakNote}${unitNote}`;
}

/**
 * 1. スタンプ連続入力バー（日付選択 / 保存済みシフト各スタンプ / 消しゴム）を描画します。
 */
function renderStampBar(shiftSummary, activeStamp) {
  const barEl = byId('shift-stamp-bar');
  const hintEl = byId('shift-stamp-hint');
  if (!barEl) return;

  const isSelectMode = !activeStamp || activeStamp === 'select';
  const isEraseMode = activeStamp === 'erase';

  const templateButtons = shiftSummary.templateDetails.map((tpl) => {
    const stampKey = `tpl:${tpl.id}`;
    const isActive = activeStamp === stampKey;
    return `
      <button type="button" class="stamp-chip ${isActive ? 'active' : ''}" data-stamp="${stampKey}">
        <span class="shift-dot shift-color-${tpl.color}" aria-hidden="true"></span>
        <span>${escapeHtml(tpl.label)}</span>
      </button>
    `;
  }).join('');

  barEl.innerHTML = `
    <button type="button" class="stamp-chip ${isSelectMode ? 'active' : ''}" data-stamp="select">日付を選択</button>
    ${templateButtons}
    <button type="button" class="stamp-chip stamp-chip-erase ${isEraseMode ? 'active' : ''}" data-stamp="erase">消しゴム</button>
  `;

  if (!hintEl) return;
  if (isEraseMode) {
    hintEl.textContent = 'カレンダーの日付をタップすると、その日のシフトを消去します。';
    return;
  }
  if (!isSelectMode && activeStamp.startsWith('tpl:')) {
    const targetId = Number(activeStamp.slice(4));
    const matched = shiftSummary.templateDetails.find((tpl) => tpl.id === targetId);
    if (matched) {
      hintEl.textContent = `「${matched.label}（${matched.startTime}〜${matched.endTime}）」選択中：日付をタップして連続ON/OFFできます。`;
      return;
    }
  }
  hintEl.textContent = '日付をタップすると、下の編集エリアで保存済みシフトの選択や新規追加ができます。';
}

/**
 * 2. 7列の月間シフトカレンダーを描画します。
 */
function renderCalendarGrid(shiftSummary, selectedDate) {
  const gridEl = byId('shift-calendar-grid');
  if (!gridEl) return;

  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  gridEl.innerHTML = shiftSummary.calendarCells.map((cell) => {
    if (cell.isEmpty) {
      return '<div class="cal-cell cal-cell-empty" aria-hidden="true"></div>';
    }

    const classes = ['cal-cell'];
    if (cell.weekday === 0) classes.push('is-sun');
    if (cell.weekday === 6) classes.push('is-sat');
    if (cell.date === todayStr) classes.push('is-today');
    if (cell.date === selectedDate) classes.push('is-selected');
    if (cell.shifts.length > 0) classes.push('has-shift');

    const visibleShifts = cell.shifts.slice(0, 2);
    const hiddenCount = cell.shifts.length - visibleShifts.length;
    const pillsHtml = visibleShifts.map((s) => `
      <span class="cal-shift-pill shift-color-${s.color}">${escapeHtml(s.label)}</span>
    `).join('');
    const moreHtml = hiddenCount > 0 ? `<span class="cal-shift-more num">+${hiddenCount}</span>` : '';
    const dayPayHtml = cell.dayPay > 0
      ? `<span class="cal-day-pay num">${formatYen(cell.dayPay)}</span>`
      : '';

    return `
      <button type="button" class="${classes.join(' ')}" data-date="${cell.date}" aria-label="${cell.day}日">
        <span class="cal-day-num num">${cell.day}</span>
        <span class="cal-shift-stack">${pillsHtml}${moreHtml}</span>
        ${dayPayHtml}
      </button>
    `;
  }).join('');
}

/**
 * 3. 選択日のシフト明細と、保存済みシフトからのワンタップ選択リストを描画します。
 */
function renderSelectedDayEditor(shiftSummary, selectedDate) {
  const dayShifts = shiftSummary.monthShiftDetails.filter((s) => s.date === selectedDate);
  const dayTotalPay = dayShifts.reduce((sum, s) => sum + s.pay, 0);

  setText('selected-day-label', `${formatDateHeadingJa(selectedDate) || selectedDate} のシフト`);
  setText('selected-day-pay', dayTotalPay > 0 ? `合計 ${formatYen(dayTotalPay)}` : '登録なし');

  const dayListEl = byId('selected-day-list');
  if (dayListEl) {
    if (dayShifts.length === 0) {
      dayListEl.innerHTML = '<div class="empty-state">この日のシフトはまだありません（下から選んで追加できます）</div>';
    } else {
      dayListEl.innerHTML = dayShifts.map((s) => `
        <div class="list-item">
          <div class="list-left">
            <span class="shift-dot shift-color-${s.color}" aria-hidden="true"></span>
            <div>
              <div class="shift-item-title">${escapeHtml(s.label)}</div>
              <div class="shift-item-meta num">${escapeHtml(formatShiftMetaText(s, shiftSummary.timeUnit))}</div>
            </div>
          </div>
          <div class="list-left">
            <span class="num item-amount">${formatYen(s.pay)}</span>
            <button type="button" class="btn-danger-text" data-action="delete-cal-shift" data-id="${s.id}">削除</button>
          </div>
        </div>
      `).join('');
    }
  }

  // 保存したシフト内容（次回以降もワンタップで選択できるリスト）
  const tplListEl = byId('saved-shift-templates');
  if (!tplListEl) return;

  if (shiftSummary.templateDetails.length === 0) {
    tplListEl.innerHTML = '<div class="empty-state">保存されたシフト内容はありません。下の「+ 新しいシフト内容を追加」から作成できます。</div>';
    return;
  }

  tplListEl.innerHTML = shiftSummary.templateDetails.map((tpl) => {
    const isApplied = dayShifts.some((s) => matchesShiftTemplate(s, tpl));
    const breakNote = tpl.breakMinutes > 0 ? ` ・休憩${tpl.breakMinutes}分` : '';

    return `
      <div class="template-item ${isApplied ? 'is-applied' : ''}">
        <button type="button" class="template-apply-btn" data-action="apply-template" data-template-id="${tpl.id}">
          <span class="shift-dot shift-color-${tpl.color}" aria-hidden="true"></span>
          <span class="template-info">
            <span class="template-title-row">
              <span class="template-name">${escapeHtml(tpl.label)}</span>
              <span class="template-state-badge">${isApplied ? '反映中（タップで解除）' : '+ この日に追加'}</span>
            </span>
            <span class="template-meta num">${escapeHtml(tpl.startTime)}〜${escapeHtml(tpl.endTime)}${breakNote} ・ 1回 ${formatYen(tpl.pay)}</span>
          </span>
        </button>
        <button type="button" class="template-delete-btn" data-action="delete-template" data-id="${tpl.id}" aria-label="${escapeHtml(tpl.label)}を保存リストから削除">×</button>
      </div>
    `;
  }).join('');
}

/**
 * 4. まかない・交通費などの差し引きリストを描画します。
 */
function renderDeductionsList(shiftSummary) {
  setText('shift-deduction-badge', formatDeductionAmount(shiftSummary.deductionTotal));

  const listEl = byId('shift-deduction-list');
  if (!listEl) return;

  if (shiftSummary.deductionDetails.length === 0) {
    listEl.innerHTML = '<div class="empty-state">差し引き項目はありません（まかない・交通費を追加できます）</div>';
    return;
  }

  listEl.innerHTML = shiftSummary.deductionDetails.map((item) => {
    const typeTag = item.type === SHIFT_DEDUCTION_TYPES.PER_SHIFT
      ? `1出勤 ${formatYen(item.amount)} × ${item.appliedDays}日`
      : '月額固定';
    const amountText = formatDeductionAmount(item.monthlyAmount);

    return `
      <div class="list-item">
        <label class="list-left list-label">
          <input type="checkbox" data-action="toggle-deduction" data-id="${item.id}" ${item.active ? 'checked' : ''}>
          <div>
            <div class="${item.active ? '' : 'item-inactive'}">${escapeHtml(item.name)}</div>
            <div class="shift-item-meta num">${escapeHtml(typeTag)}</div>
          </div>
        </label>
        <div class="list-left">
          <span class="num item-amount text-danger">${amountText}</span>
          <button type="button" class="btn-danger-text" data-action="delete-deduction" data-id="${item.id}">削除</button>
        </div>
      </div>
    `;
  }).join('');
}

/**
 * 学生モードの「カレンダー型シフト＋保存シフト選択＋差し引き＋給料見込み」全体を描画します。
 *
 * @param {object} metrics
 * @param {object} shiftUiState
 */
export function renderStudentShiftSection(metrics, shiftUiState = {}) {
  const shiftSummary = metrics.studentShift;
  if (!shiftSummary) return;

  const selectedDate = (
    typeof shiftUiState.selectedDate === 'string'
    && shiftUiState.selectedDate.startsWith(`${shiftSummary.shiftMonth}-`)
  )
    ? shiftUiState.selectedDate
    : getDefaultSelectedDateForMonth(shiftSummary.shiftMonth);

  const monthJa = formatYearMonthJa(shiftSummary.shiftMonth);

  setText('cal-month-title', monthJa);
  setText('shift-total-badge', `${shiftSummary.activeShiftDays}日 / ${shiftSummary.totalHours}時間`);
  setText('shift-month-summary-label', `${monthJa}の給料見込み`);

  renderStampBar(shiftSummary, shiftUiState.activeStamp || 'select');
  renderCalendarGrid(shiftSummary, selectedDate);
  renderSelectedDayEditor(shiftSummary, selectedDate);

  const formEl = byId('shift-form');
  const toggleBtn = byId('btn-toggle-shift-form');
  const isFormOpen = Boolean(shiftUiState.isNewShiftFormOpen);
  if (formEl) formEl.hidden = !isFormOpen;
  if (toggleBtn) {
    toggleBtn.textContent = isFormOpen ? 'フォームを閉じる' : '+ 新しいシフト内容を追加';
    toggleBtn.setAttribute('aria-expanded', String(isFormOpen));
  }

  renderDeductionsList(shiftSummary);

  setText('shift-gross-total', formatYen(shiftSummary.grossPay));
  setText('shift-deduction-total', formatDeductionAmount(shiftSummary.deductionTotal));
  setText(
    'shift-unit-note',
    `${shiftSummary.activeShiftDays}日出勤・実働 ${shiftSummary.totalHours}時間 / ${shiftSummary.timeUnit}分刻みで計算`
  );
  setText('parttime-monthly-total', formatYen(metrics.partTimeMonthly));
}

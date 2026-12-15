/**
 * ============================================================
 * shiftUi.js ― カレンダー型シフト・保存済みテンプレート・差し引きの画面描画
 * ============================================================
 * 学生モードの「収入・扶養」タブ内にある、月間カレンダー・スタンプ連続入力・
 * 日別シフト編集・保存済みシフト選択・まかない/交通費差し引きを描画します。
 */

import { SHIFT_DEDUCTION_TYPES, SHIFT_ADJUSTMENT_SIGNS, getTodayDateString } from './constants.js?v=26';
import { formatYen } from './calculator.js?v=26';
import { byId, setText, escapeHtml } from './domUtils.js?v=26';
import {
  formatYearMonthJa,
  formatDateHeadingJa,
  formatDurationMinutes,
  getDefaultSelectedDateForMonth,
  matchesShiftTemplate
} from './shiftCalculator.js?v=26';

function formatDeductionAmount(amount) {
  return amount > 0 ? `-${formatYen(amount)}` : '¥0';
}

function formatSignedAdjustment(signedAmount) {
  if (signedAmount > 0) return `+${formatYen(signedAmount)}`;
  if (signedAmount < 0) return `-${formatYen(Math.abs(signedAmount))}`;
  return '¥0';
}

function formatShiftMetaText(detail, timeUnit) {
  const wageNote = detail.isCustomWage ? ` ・時給${formatYen(detail.effectiveWage)}` : '';
  const breakNote = detail.breakMinutes > 0 ? ` ・休憩${detail.breakMinutes}分` : '';
  const unitNote = detail.cutMinutes > 0
    ? ` ・${timeUnit}分刻み→${formatDurationMinutes(detail.payableMinutes)}（端数切捨${detail.cutMinutes}分）`
    : ` ・実働${formatDurationMinutes(detail.payableMinutes)}`;
  const nightNote = detail.nightBonusPay > 0 ? ` ・深夜+${formatYen(detail.nightBonusPay)}` : '';
  const overtimeNote = detail.overtimeBonusPay > 0 ? ` ・残業+${formatYen(detail.overtimeBonusPay)}` : '';
  return `${detail.startTime}〜${detail.endTime}${wageNote}${breakNote}${unitNote}${nightNote}${overtimeNote}`;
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
    hintEl.textContent = '消しゴム選択中：日付タップでその日のシフトを消去';
    return;
  }
  if (!isSelectMode && activeStamp.startsWith('tpl:')) {
    const targetId = Number(activeStamp.slice(4));
    const matched = shiftSummary.templateDetails.find((tpl) => tpl.id === targetId);
    if (matched) {
      hintEl.textContent = `「${matched.label}（${matched.startTime}〜${matched.endTime}）」タップで連続ON/OFF`;
      return;
    }
  }
  hintEl.textContent = '左右スワイプで月切替・日付タップで下に詳細表示';
}

/**
 * 2. 7列の月間シフトカレンダーを描画します。
 */
function renderCalendarGrid(shiftSummary, selectedDate) {
  const gridEl = byId('shift-calendar-grid');
  if (!gridEl) return;

  const todayStr = getTodayDateString();

  gridEl.innerHTML = shiftSummary.calendarCells.map((cell) => {
    if (cell.isEmpty) {
      return '<div class="cal-cell cal-cell-empty" aria-hidden="true"></div>';
    }

    if (cell.isOtherMonth) {
      const adjClasses = ['cal-cell', 'is-other-month'];
      if (cell.weekday === 0) adjClasses.push('is-sun');
      if (cell.weekday === 6) adjClasses.push('is-sat');
      return `
        <button type="button" class="${adjClasses.join(' ')}" data-date="${cell.date}" data-other-month="1" aria-label="${cell.date}">
          <span class="cal-day-num num">${cell.day}</span>
        </button>
      `;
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
      <span class="cal-shift-pill shift-color-${s.color}">
        <span class="cal-shift-label">${escapeHtml(s.label)}</span>
        <span class="cal-shift-time num">${escapeHtml(s.startTime)}〜${escapeHtml(s.endTime)}</span>
      </span>
    `).join('');
    const moreHtml = hiddenCount > 0 ? `<span class="cal-shift-more num">+${hiddenCount}件</span>` : '';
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
 * 保存したシフト内容（ワンタップで選択できるテンプレートリスト）を描画します。
 */
function renderSavedTemplatesList(shiftSummary, dayShifts) {
  const tplListEl = byId('saved-shift-templates');
  if (!tplListEl) return;

  if (shiftSummary.templateDetails.length === 0) {
    tplListEl.innerHTML = '<div class="empty-state">保存されたシフト内容はありません。下の「+ 新しいシフト内容を追加」から作成できます。</div>';
    return;
  }

  tplListEl.innerHTML = shiftSummary.templateDetails.map((tpl) => {
    const isApplied = dayShifts.some((s) => matchesShiftTemplate(s, tpl));
    const wageBadge = tpl.isCustomWage
      ? `<span class="tag num">時給${formatYen(tpl.effectiveWage)}</span>`
      : '';
    const breakNote = tpl.breakMinutes > 0 ? ` ・休憩${tpl.breakMinutes}分` : '';
    const bonusNote = [
      tpl.nightBonusPay > 0 ? `深夜+${formatYen(tpl.nightBonusPay)}` : '',
      tpl.overtimeBonusPay > 0 ? `残業+${formatYen(tpl.overtimeBonusPay)}` : ''
    ].filter(Boolean).join(' ・');
    const bonusSuffix = bonusNote ? ` ・${bonusNote}` : '';

    return `
      <div class="template-item ${isApplied ? 'is-applied' : ''}">
        <button type="button" class="template-apply-btn" data-action="apply-template" data-template-id="${tpl.id}">
          <span class="shift-dot shift-color-${tpl.color}" aria-hidden="true"></span>
          <span class="template-info">
            <span class="template-title-row">
              <span class="template-name">${escapeHtml(tpl.label)} ${wageBadge}</span>
              <span class="template-state-badge">${isApplied ? '反映中（解除）' : '+ この日に追加'}</span>
            </span>
            <span class="template-meta num">${escapeHtml(tpl.startTime)}〜${escapeHtml(tpl.endTime)}${breakNote} ・ 1回 ${formatYen(tpl.pay)}${bonusSuffix}</span>
          </span>
        </button>
        <button type="button" class="template-edit-btn" data-action="edit-template" data-id="${tpl.id}" aria-label="${escapeHtml(tpl.label)}を編集">編集</button>
        <button type="button" class="template-delete-btn" data-action="delete-template" data-id="${tpl.id}" aria-label="${escapeHtml(tpl.label)}を保存リストから削除">×</button>
      </div>
    `;
  }).join('');
}

function renderInlineShiftItemHtml(s, timeUnit) {
  return `
    <div class="shift-inline-item">
      <span class="shift-inline-accent shift-color-${s.color}" aria-hidden="true"></span>
      <div class="shift-inline-info">
        <div class="shift-inline-title">${escapeHtml(s.label)}</div>
        <div class="shift-inline-meta num">${escapeHtml(formatShiftMetaText(s, timeUnit))}</div>
      </div>
      <div class="shift-inline-actions">
        <span class="shift-inline-pay num">${formatYen(s.pay)}</span>
        <button type="button" class="btn-edit-text" data-action="edit-cal-shift" data-id="${s.id}">編集</button>
        <button type="button" class="btn-danger-text" data-action="delete-cal-shift" data-id="${s.id}">削除</button>
      </div>
    </div>
  `;
}

/**
 * カレンダー直下の選択日インライン予定パネルを描画します。
 */
function renderInlineSelectedDayPanel(shiftSummary, selectedDate) {
  const dayShifts = shiftSummary.monthShiftDetails.filter((s) => s.date === selectedDate);
  const dayTotalPay = dayShifts.reduce((sum, s) => sum + s.pay, 0);

  setText('shift-inline-day-title', `${formatDateHeadingJa(selectedDate) || selectedDate} のシフト`);
  setText('shift-inline-day-pay', dayTotalPay > 0 ? `合計 ${formatYen(dayTotalPay)}` : '登録なし');

  const listEl = byId('shift-inline-day-list');
  if (!listEl) return;

  if (dayShifts.length === 0) {
    listEl.innerHTML = '<div class="shift-inline-empty">この日のシフトはまだありません（下の「+ シフトを追加」やスタンプから登録できます）</div>';
    return;
  }

  listEl.innerHTML = dayShifts.map((s) => renderInlineShiftItemHtml(s, shiftSummary.timeUnit)).join('');
}

/**
 * 月間リストビュー（日付ごとに時系列グループ化したシフト一覧）を描画します。
 */
function renderShiftMonthList(shiftSummary) {
  const listEl = byId('shift-month-list');
  if (!listEl) return;

  const sortedShifts = [...shiftSummary.monthShiftDetails]
    .sort((a, b) => a.date.localeCompare(b.date) || (a.id - b.id));

  if (sortedShifts.length === 0) {
    listEl.innerHTML = '<div class="shift-inline-empty">この月のシフトはまだ登録されていません。下の「+ シフトを追加」から追加できます。</div>';
    return;
  }

  const grouped = new Map();
  sortedShifts.forEach((shift) => {
    if (!grouped.has(shift.date)) {
      grouped.set(shift.date, []);
    }
    grouped.get(shift.date).push(shift);
  });

  const groupsHtml = [];
  grouped.forEach((items, dateStr) => {
    const dayTotalPay = items.reduce((sum, s) => sum + s.pay, 0);
    const itemsHtml = items.map((s) => renderInlineShiftItemHtml(s, shiftSummary.timeUnit)).join('');
    groupsHtml.push(`
      <div class="shift-month-group">
        <div class="shift-month-date-head">
          <span class="shift-month-date-label">${escapeHtml(formatDateHeadingJa(dateStr) || dateStr)}</span>
          <span class="shift-month-date-pay num">${formatYen(dayTotalPay)}</span>
        </div>
        ${itemsHtml}
      </div>
    `);
  });

  listEl.innerHTML = groupsHtml.join('');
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
          <div class="list-left list-actions">
            <span class="num item-amount">${formatYen(s.pay)}</span>
            <button type="button" class="btn-edit-text" data-action="edit-cal-shift" data-id="${s.id}">編集</button>
            <button type="button" class="btn-danger-text" data-action="delete-cal-shift" data-id="${s.id}">削除</button>
          </div>
        </div>
      `).join('');
    }
  }

  renderSavedTemplatesList(shiftSummary, dayShifts);
}

/**
 * 4. 支給手当（＋）・まかない/交通費などの差し引き（−）リストを描画します。
 */
function renderDeductionsList(shiftSummary) {
  const badgeEl = byId('shift-deduction-badge');
  if (badgeEl) {
    badgeEl.textContent = formatSignedAdjustment(shiftSummary.netAdjustment);
    badgeEl.classList.toggle('text-status-safe', shiftSummary.netAdjustment > 0);
    badgeEl.classList.toggle('text-danger', shiftSummary.netAdjustment < 0);
  }

  const listEl = byId('shift-deduction-list');
  if (!listEl) return;

  if (shiftSummary.deductionDetails.length === 0) {
    listEl.innerHTML = '<div class="empty-state">手当・差し引き項目はありません（交通費支給やまかないを追加できます）</div>';
    return;
  }

  listEl.innerHTML = shiftSummary.deductionDetails.map((item) => {
    const isAllowance = item.sign === SHIFT_ADJUSTMENT_SIGNS.ALLOWANCE;
    const signLabel = isAllowance ? '支給' : '差引';
    const typeTag = item.type === SHIFT_DEDUCTION_TYPES.PER_SHIFT
      ? `1出勤 ${formatYen(item.amount)} × ${item.appliedDays}日`
      : '月額固定';
    const amountText = item.monthlyAmount > 0
      ? `${isAllowance ? '+' : '-'}${formatYen(item.monthlyAmount)}`
      : '¥0';
    const amountCls = isAllowance ? 'text-status-safe' : 'text-danger';

    return `
      <div class="list-item">
        <label class="list-left list-label">
          <input type="checkbox" data-action="toggle-deduction" data-id="${item.id}" ${item.active ? 'checked' : ''}>
          <div>
            <div class="${item.active ? '' : 'item-inactive'}">
              <span class="tag">${signLabel}</span>
              <span>${escapeHtml(item.name)}</span>
            </div>
            <div class="shift-item-meta num">${escapeHtml(typeTag)}</div>
          </div>
        </label>
        <div class="list-left list-actions">
          <span class="num item-amount ${amountCls}">${amountText}</span>
          <button type="button" class="btn-danger-text" data-action="delete-deduction" data-id="${item.id}">削除</button>
        </div>
      </div>
    `;
  }).join('');
}

/**
 * 曜日一括登録パネル内のテンプレート選択肢と曜日ボタン状態を同期します。
 */
function renderBulkShiftControls(shiftSummary, shiftUiState) {
  const selectEl = byId('bulk-shift-template');
  const applyBtn = byId('btn-apply-bulk-shift');
  const templates = shiftSummary.templateDetails || [];

  if (selectEl) {
    const prevVal = selectEl.value;
    if (templates.length === 0) {
      selectEl.innerHTML = '<option value="">先にシフト内容を保存してください</option>';
      selectEl.disabled = true;
    } else {
      selectEl.disabled = false;
      selectEl.innerHTML = templates.map((tpl) => (
        `<option value="${tpl.id}">${escapeHtml(tpl.label)}（${escapeHtml(tpl.startTime)}〜${escapeHtml(tpl.endTime)} / ${formatYen(tpl.pay)}）</option>`
      )).join('');
      if (templates.some((tpl) => String(tpl.id) === prevVal)) {
        selectEl.value = prevVal;
      }
    }
  }
  if (applyBtn) {
    applyBtn.disabled = templates.length === 0;
  }

  const bulkPanel = byId('shift-bulk-panel');
  const bulkToggleBtn = byId('btn-toggle-bulk-shift');
  const isBulkOpen = Boolean(shiftUiState.isBulkPanelOpen);
  if (bulkPanel) bulkPanel.hidden = !isBulkOpen;
  if (bulkToggleBtn) {
    bulkToggleBtn.setAttribute('aria-expanded', String(isBulkOpen));
    bulkToggleBtn.classList.toggle('is-active', isBulkOpen);
  }

  const selectedWeekdays = shiftUiState.bulkWeekdays instanceof Set
    ? shiftUiState.bulkWeekdays
    : new Set(Array.isArray(shiftUiState.bulkWeekdays) ? shiftUiState.bulkWeekdays : []);
  byId('bulk-weekday-picker')?.querySelectorAll('.weekday-btn[data-weekday]').forEach((btn) => {
    const isActive = selectedWeekdays.has(Number(btn.dataset.weekday));
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  });
}

/**
 * 学生モードの「カレンダー型シフト＋保存シフト選択＋手当・差し引き＋給料見込み」全体を描画します。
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
  const summaryLabel = `${monthJa}の給料見込み`;
  const unitNoteText = `${shiftSummary.activeShiftDays}日出勤・実働 ${shiftSummary.totalHours}時間 / ${shiftSummary.timeUnit}分刻みで計算`;
  const payText = formatYen(metrics.partTimeMonthly);

  setText('cal-month-title', monthJa);
  setText('shift-total-badge', `${shiftSummary.activeShiftDays}日 / ${shiftSummary.totalHours}時間`);
  setText('shift-page-pay-label', summaryLabel);
  setText('shift-page-meta', unitNoteText);
  setText('shift-page-pay-val', payText);
  setText('shift-month-summary-label', summaryLabel);

  renderStampBar(shiftSummary, shiftUiState.activeStamp || 'select');
  renderCalendarGrid(shiftSummary, selectedDate);
  renderInlineSelectedDayPanel(shiftSummary, selectedDate);
  renderShiftMonthList(shiftSummary);
  renderBulkShiftControls(shiftSummary, shiftUiState);

  const isListView = shiftUiState.viewMode === 'list';
  const calViewEl = byId('shift-calendar-view');
  const listViewEl = byId('shift-month-list-view');
  if (calViewEl) calViewEl.hidden = isListView;
  if (listViewEl) listViewEl.hidden = !isListView;

  const stampSectionEl = document.querySelector('#tab-shift .shift-stamp-section');
  if (stampSectionEl) stampSectionEl.hidden = isListView;

  const calViewBtn = byId('btn-shift-view-cal');
  const listViewBtn = byId('btn-shift-view-list');
  if (calViewBtn) {
    calViewBtn.classList.toggle('active', !isListView);
    calViewBtn.setAttribute('aria-pressed', String(!isListView));
  }
  if (listViewBtn) {
    listViewBtn.classList.toggle('active', isListView);
    listViewBtn.setAttribute('aria-pressed', String(isListView));
  }

  const isZoomed = Boolean(shiftUiState.isZoomed);
  const wrapEl = byId('shift-calendar-wrap');
  if (wrapEl) {
    wrapEl.classList.toggle('is-zoomed', isZoomed);
  }
  const zoomBtn = byId('btn-shift-zoom');
  if (zoomBtn) {
    zoomBtn.hidden = isListView;
    zoomBtn.textContent = isZoomed ? '標準' : '拡大';
    zoomBtn.setAttribute('aria-pressed', String(isZoomed));
    zoomBtn.classList.toggle('is-active', isZoomed);
  }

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
  const allowanceRow = byId('shift-allowance-row');
  if (allowanceRow) allowanceRow.hidden = shiftSummary.allowanceTotal <= 0;
  setText('shift-allowance-total', `+${formatYen(shiftSummary.allowanceTotal)}`);
  setText('shift-deduction-total', formatDeductionAmount(shiftSummary.deductionTotal));
  setText('shift-unit-note', unitNoteText);
  setText('parttime-monthly-total', payText);
}

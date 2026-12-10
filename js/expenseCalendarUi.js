/**
 * ============================================================
 * expenseCalendarUi.js ― 出費カレンダー＆ノーマネーデー（NMD）描画
 * ============================================================
 * 日別の変動費合計を7列カレンダーで可視化し、今日以前で出費0円の日を
 * 「ノーマネーデー」として自動カウント・ハイライト表示します。
 */

import { WEEKDAY_LABELS_JA } from './constants.js?v=22';
import { formatYen } from './calculator.js?v=22';
import { byId, setText, escapeHtml } from './domUtils.js?v=22';
import { parseYearMonth, formatYearMonth, isValidDateString } from './shiftCalculator.js?v=22';

function resolveSafeTodayString(todayStr) {
  if (isValidDateString(todayStr)) return todayStr;
  const now = new Date();
  const ym = formatYearMonth(now.getFullYear(), now.getMonth() + 1);
  return `${ym}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * 指定月（YYYY-MM）の日別出費合計・7列カレンダーセル・ノーマネーデー日数を算出します。
 *
 * @param {Array} varExpenses
 * @param {string} yearMonth
 * @param {string} [todayStr]
 * @returns {{ yearMonth: string, year: number, month: number, cells: Array<object>, noMoneyDays: number, monthTotal: number }}
 */
export function calcExpenseMonthSummary(varExpenses, yearMonth, todayStr = '') {
  const { year, month } = parseYearMonth(yearMonth);
  const safeYm = formatYearMonth(year, month);
  const monthPrefix = `${safeYm}-`;
  const safeToday = resolveSafeTodayString(todayStr);

  const dailyTotals = new Map();
  const dailyCounts = new Map();
  let monthTotal = 0;

  const safeExpenses = Array.isArray(varExpenses) ? varExpenses : [];
  safeExpenses.forEach((item) => {
    if (!item || !isValidDateString(item.date) || !item.date.startsWith(monthPrefix)) {
      return;
    }
    const amount = Math.max(0, Number(item.amount) || 0);
    dailyTotals.set(item.date, (dailyTotals.get(item.date) || 0) + amount);
    dailyCounts.set(item.date, (dailyCounts.get(item.date) || 0) + 1);
    monthTotal += amount;
  });

  const firstWeekday = new Date(year, month - 1, 1).getDay();
  const daysInMonth = new Date(year, month, 0).getDate();
  const cells = [];

  for (let i = 0; i < firstWeekday; i += 1) {
    cells.push({ isEmpty: true });
  }

  let noMoneyDays = 0;
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${monthPrefix}${String(day).padStart(2, '0')}`;
    const weekday = new Date(year, month - 1, day).getDay();
    const total = dailyTotals.get(date) || 0;
    const count = dailyCounts.get(date) || 0;
    const isToday = date === safeToday;
    const isFuture = date > safeToday;
    const isNoMoneyDay = !isFuture && total === 0;

    if (isNoMoneyDay) {
      noMoneyDays += 1;
    }

    cells.push({
      isEmpty: false,
      date,
      day,
      weekday,
      total,
      count,
      isToday,
      isFuture,
      isNoMoneyDay
    });
  }

  while (cells.length % 7 !== 0) {
    cells.push({ isEmpty: true });
  }

  return {
    yearMonth: safeYm,
    year,
    month,
    cells,
    noMoneyDays,
    monthTotal
  };
}

/**
 * 出費カレンダー・ノーマネーデーバッジ・選択日フィルターバーを画面に描画します。
 *
 * @param {Array} varExpenses
 * @param {{ month?: string, selectedDate?: string }} [expenseCalState]
 * @param {string} [todayStr]
 * @returns {object}
 */
export function renderExpenseCalendar(varExpenses, expenseCalState = {}, todayStr = '') {
  const summary = calcExpenseMonthSummary(varExpenses, expenseCalState?.month, todayStr);
  const selectedDate = isValidDateString(expenseCalState?.selectedDate)
    ? expenseCalState.selectedDate
    : '';

  setText('exp-cal-month-title', `${summary.year}年${summary.month}月`);
  setText('exp-nmd-badge', `ノーマネーデー ${summary.noMoneyDays}日`);

  const gridEl = byId('expense-calendar-grid');
  if (gridEl) {
    gridEl.innerHTML = summary.cells.map((cell) => {
      if (cell.isEmpty) {
        return '<div class="exp-cal-cell exp-cal-cell-empty" aria-hidden="true"></div>';
      }

      const classes = ['exp-cal-cell'];
      if (cell.weekday === 0) classes.push('is-sun');
      if (cell.weekday === 6) classes.push('is-sat');
      if (cell.isToday) classes.push('is-today');
      if (cell.isFuture) classes.push('is-future');
      if (cell.isNoMoneyDay) classes.push('is-nmd');
      if (cell.total > 0) classes.push('has-expense');
      if (cell.date === selectedDate) classes.push('is-selected');

      const amountHtml = cell.total > 0
        ? `<span class="exp-cal-amount num">${escapeHtml(formatYen(cell.total))}</span>`
        : (cell.isNoMoneyDay ? '<span class="exp-cal-nmd-mark num" aria-hidden="true">¥0</span>' : '');

      return `
        <button type="button" class="${classes.join(' ')}" data-date="${cell.date}" aria-label="${cell.day}日（${WEEKDAY_LABELS_JA[cell.weekday]}）">
          <span class="exp-cal-day num">${cell.day}</span>
          ${amountHtml}
        </button>
      `;
    }).join('');
  }

  const filterBarEl = byId('exp-day-filter-bar');
  if (filterBarEl) {
    filterBarEl.hidden = !selectedDate;
  }

  if (selectedDate) {
    const [, m, d] = selectedDate.split('-').map(Number);
    const cellMatch = summary.cells.find((c) => !c.isEmpty && c.date === selectedDate);
    const weekdayLabel = cellMatch
      ? WEEKDAY_LABELS_JA[cellMatch.weekday]
      : WEEKDAY_LABELS_JA[new Date(...selectedDate.split('-').map((n, idx) => (idx === 1 ? Number(n) - 1 : Number(n)))).getDay()];
    const totalSuffix = cellMatch && cellMatch.total > 0 ? `（合計 ${formatYen(cellMatch.total)}）` : '';
    setText('exp-day-filter-label', `${m}月${d}日（${weekdayLabel}）の記録を表示中${totalSuffix}`);
  } else {
    setText('exp-day-filter-label', '');
  }

  return summary;
}

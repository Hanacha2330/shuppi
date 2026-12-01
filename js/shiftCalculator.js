/**
 * ============================================================
 * shiftCalculator.js ― カレンダー型バイトシフト・分刻み・差し引き計算
 * ============================================================
 * 月間カレンダー（日付ごとのシフト）、時給・何分刻み（切り捨て単位）、
 * まかないや交通費などの差し引きから、1か月分のバイト代見込み額を算出します。
 */

import {
  SHIFT_TIME_UNITS,
  DEFAULT_SHIFT_TIME_UNIT,
  SHIFT_DEDUCTION_TYPES,
  SHIFT_COLORS,
  WEEKDAY_LABELS_JA,
  getCurrentYearMonth
} from './constants.js?v=13';

const MINUTES_PER_DAY = 24 * 60;

/**
 * 選択された時間単位（何分刻みか）を安全な候補値に正規化します。
 *
 * @param {unknown} unit
 * @returns {number}
 */
export function normalizeTimeUnit(unit) {
  const num = Number(unit);
  return SHIFT_TIME_UNITS.includes(num) ? num : DEFAULT_SHIFT_TIME_UNIT;
}

/**
 * シフトのラベル色を許可されたカラーキーに正規化します。
 *
 * @param {unknown} color
 * @returns {string}
 */
export function normalizeShiftColor(color) {
  return SHIFT_COLORS.includes(color) ? color : 'navy';
}

/**
 * `"HH:MM"` 形式の時刻文字列を「0:00 からの経過分数（0〜1439）」に変換します。
 * 形式が不正な場合は null を返します。
 *
 * @param {unknown} timeStr
 * @returns {number|null}
 */
export function parseTimeToMinutes(timeStr) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(timeStr ?? '').trim());
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return null;
  }
  return hours * 60 + minutes;
}

/**
 * 分数を日本語の読みやすい時間表記（例: `"4時間15分"` / `"45分"`）へ変換します。
 *
 * @param {number} totalMinutes
 * @returns {string}
 */
export function formatDurationMinutes(totalMinutes) {
  const mins = Math.max(0, Math.round(Number(totalMinutes) || 0));
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;

  if (hours > 0 && rem > 0) return `${hours}時間${rem}分`;
  if (hours > 0) return `${hours}時間`;
  return `${rem}分`;
}

/**
 * `"YYYY-MM"` 形式の文字列を `{ year, month }`（1〜12）に分解します。
 * 不正な値の場合は現在年月を返します。
 *
 * @param {unknown} ymStr
 * @returns {{ year: number, month: number }}
 */
export function parseYearMonth(ymStr) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(ymStr ?? '').trim());
  if (match) {
    return {
      year: Number(match[1]),
      month: Number(match[2])
    };
  }
  const fallback = getCurrentYearMonth();
  const [y, m] = fallback.split('-');
  return { year: Number(y), month: Number(m) };
}

/**
 * 年と月（1〜12）から `"YYYY-MM"` 文字列を作成します。
 *
 * @param {number} year
 * @param {number} month
 * @returns {string}
 */
export function formatYearMonth(year, month) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * 指定月（`"YYYY-MM"`）から前後 `deltaMonths` か月移動した年月を返します。
 *
 * @param {string} ymStr
 * @param {number} deltaMonths
 * @returns {string}
 */
export function shiftYearMonth(ymStr, deltaMonths) {
  const { year, month } = parseYearMonth(ymStr);
  const moved = new Date(year, month - 1 + deltaMonths, 1);
  return formatYearMonth(moved.getFullYear(), moved.getMonth() + 1);
}

/**
 * `"YYYY-MM"` を `"2026年12月"` 形式の日本語表示に変換します。
 *
 * @param {string} ymStr
 * @returns {string}
 */
export function formatYearMonthJa(ymStr) {
  const { year, month } = parseYearMonth(ymStr);
  return `${year}年${month}月`;
}

/**
 * `"YYYY-MM-DD"` 文字列がカレンダー上に実在する日付かを検証します。
 *
 * @param {unknown} dateStr
 * @returns {boolean}
 */
export function isValidDateString(dateStr) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(String(dateStr ?? '').trim());
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dateObj = new Date(year, month - 1, day);
  return (
    dateObj.getFullYear() === year
    && dateObj.getMonth() === month - 1
    && dateObj.getDate() === day
  );
}

/**
 * `"YYYY-MM-DD"` を `"12月5日（土）"` のような見出し文字列に整形します。
 *
 * @param {string} dateStr
 * @returns {string}
 */
export function formatDateHeadingJa(dateStr) {
  if (!isValidDateString(dateStr)) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const weekday = new Date(y, m - 1, d).getDay();
  return `${m}月${d}日（${WEEKDAY_LABELS_JA[weekday]}）`;
}

/**
 * カレンダーで表示中の月に対する初期選択日（今月なら今日、他月なら1日）を返します。
 *
 * @param {string} ymStr
 * @param {Date} [today]
 * @returns {string}
 */
export function getDefaultSelectedDateForMonth(ymStr, today = new Date()) {
  const safeYm = (() => {
    const parsed = parseYearMonth(ymStr);
    return formatYearMonth(parsed.year, parsed.month);
  })();
  if (safeYm === getCurrentYearMonth(today)) {
    return `${safeYm}-${String(today.getDate()).padStart(2, '0')}`;
  }
  return `${safeYm}-01`;
}

/**
 * カレンダー上のシフトが指定テンプレートと一致するか（または同じ勤務内容か）を判定します。
 *
 * @param {object} calShift
 * @param {object} template
 * @returns {boolean}
 */
export function matchesShiftTemplate(calShift, template) {
  if (!calShift || !template) return false;
  return (
    calShift.templateId === template.id
    || (
      calShift.label === template.label
      && calShift.startTime === template.startTime
      && calShift.endTime === template.endTime
      && Number(calShift.breakMinutes) === Number(template.breakMinutes)
    )
  );
}

/**
 * 1回分のシフト（カレンダーの1勤務または保存済みテンプレート）について、
 * 実働時間・分刻み切り捨て・支給見込み額を計算します。
 * 終了時刻が開始時刻より前の場合は日付をまたぐ深夜シフト（例: 22:00〜01:00）として扱います。
 *
 * @param {object} shift
 * @param {number} wage
 * @param {number} timeUnit
 * @returns {object}
 */
export function calcSingleShift(shift, wage, timeUnit) {
  const safeWage = Math.max(0, Number(wage) || 0);
  const safeUnit = normalizeTimeUnit(timeUnit);
  const startMin = parseTimeToMinutes(shift?.startTime);
  const endMin = parseTimeToMinutes(shift?.endTime);
  const breakMinutes = Math.max(0, Math.round(Number(shift?.breakMinutes) || 0));

  let spanMinutes = 0;
  if (startMin !== null && endMin !== null && startMin !== endMin) {
    spanMinutes = endMin > startMin
      ? endMin - startMin
      : (MINUTES_PER_DAY - startMin) + endMin;
  }

  // 拘束時間から休憩を引いた実働分数を求め、選んだ「何分刻み」で切り捨てる
  const actualMinutes = Math.max(0, spanMinutes - breakMinutes);
  const payableMinutes = Math.floor(actualMinutes / safeUnit) * safeUnit;
  const cutMinutes = actualMinutes - payableMinutes;
  const pay = Math.round((safeWage * payableMinutes) / 60);

  return {
    id: shift?.id,
    date: shift?.date || '',
    templateId: shift?.templateId ?? null,
    label: String(shift?.label || 'シフト'),
    startTime: String(shift?.startTime || '00:00'),
    endTime: String(shift?.endTime || '00:00'),
    breakMinutes,
    color: normalizeShiftColor(shift?.color),
    actualMinutes,
    payableMinutes,
    cutMinutes,
    pay
  };
}

/**
 * 指定月（`"YYYY-MM"`）の7列カレンダーセル配列を生成します。
 * 未計算のシフト配列と時給・時間単位を渡しても、calcSingleShift 済みの配列を渡しても動作します。
 *
 * @param {string} ymStr
 * @param {Array} calendarShifts
 * @param {number} [wage]
 * @param {number} [timeUnit]
 * @returns {Array<object>}
 */
export function buildCalendarCells(ymStr, calendarShifts, wage = 0, timeUnit = DEFAULT_SHIFT_TIME_UNIT) {
  const { year, month } = parseYearMonth(ymStr);
  const firstWeekday = new Date(year, month - 1, 1).getDay();
  const daysInMonth = new Date(year, month, 0).getDate();
  const safeShifts = Array.isArray(calendarShifts) ? calendarShifts : [];

  const shiftsByDate = new Map();
  safeShifts.forEach((rawShift) => {
    const detail = typeof rawShift?.payableMinutes === 'number'
      ? rawShift
      : calcSingleShift(rawShift, wage, timeUnit);
    if (!detail.date) return;
    if (!shiftsByDate.has(detail.date)) {
      shiftsByDate.set(detail.date, []);
    }
    shiftsByDate.get(detail.date).push(detail);
  });

  const cells = [];
  for (let i = 0; i < firstWeekday; i += 1) {
    cells.push({ isEmpty: true });
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateStr = `${formatYearMonth(year, month)}-${String(day).padStart(2, '0')}`;
    const weekday = new Date(year, month - 1, day).getDay();
    const dayShifts = shiftsByDate.get(dateStr) || [];
    const dayPay = dayShifts.reduce((sum, s) => sum + s.pay, 0);
    const dayPayableMinutes = dayShifts.reduce((sum, s) => sum + s.payableMinutes, 0);

    cells.push({
      isEmpty: false,
      date: dateStr,
      day,
      weekday,
      shifts: dayShifts,
      dayPay,
      dayPayableMinutes
    });
  }

  while (cells.length % 7 !== 0) {
    cells.push({ isEmpty: true });
  }

  return cells;
}

/**
 * 学生プロファイル全体から、選択月のカレンダーシフト・バイト時間・支給見込み・差し引き合計・
 * 手取り見込みと保存済みテンプレート一覧の詳細をまとめて算出します。
 *
 * @param {object} studentProfile
 * @returns {object}
 */
export function calcStudentShiftSummary(studentProfile) {
  const inc = studentProfile?.income || {};
  const wage = Math.max(0, Number(inc.wage) || 0);
  const timeUnit = normalizeTimeUnit(inc.timeUnit);

  const parsedYm = parseYearMonth(studentProfile?.shiftMonth);
  const shiftMonth = formatYearMonth(parsedYm.year, parsedYm.month);
  const monthPrefix = `${shiftMonth}-`;

  const rawCalendarShifts = Array.isArray(studentProfile?.calendarShifts)
    ? studentProfile.calendarShifts
    : [];
  const rawTemplates = Array.isArray(studentProfile?.shiftTemplates)
    ? studentProfile.shiftTemplates
    : [];
  const rawDeductions = Array.isArray(studentProfile?.shiftDeductions)
    ? studentProfile.shiftDeductions
    : [];

  // 表示・集計対象の月に一致するカレンダーシフトのみを抽出して計算する
  const monthShiftDetails = rawCalendarShifts
    .filter((entry) => typeof entry?.date === 'string' && entry.date.startsWith(monthPrefix))
    .map((entry) => calcSingleShift(entry, wage, timeUnit));

  // まかない・交通費「1出勤ごと」の計算に使うため、実働が1分以上あるユニークな出勤日数を数える
  const activeDates = new Set();
  let totalPayableMinutes = 0;
  let grossPay = 0;

  monthShiftDetails.forEach((detail) => {
    if (detail.payableMinutes > 0 && detail.date) {
      activeDates.add(detail.date);
    }
    totalPayableMinutes += detail.payableMinutes;
    grossPay += detail.pay;
  });

  const activeShiftDays = activeDates.size;

  // 保存済みシフトテンプレートにも「1回あたりの見込み額」を添えて返す
  const templateDetails = rawTemplates.map((tpl) => calcSingleShift(tpl, wage, timeUnit));

  const deductionDetails = rawDeductions.map((item) => {
    const unitAmount = Math.max(0, Math.round(Number(item?.amount) || 0));
    const isPerShift = item?.type === SHIFT_DEDUCTION_TYPES.PER_SHIFT;
    const monthlyAmount = isPerShift ? unitAmount * activeShiftDays : unitAmount;

    return {
      id: item?.id,
      name: String(item?.name || '差し引き'),
      type: isPerShift ? SHIFT_DEDUCTION_TYPES.PER_SHIFT : SHIFT_DEDUCTION_TYPES.MONTHLY,
      amount: unitAmount,
      active: Boolean(item?.active),
      appliedDays: isPerShift ? activeShiftDays : 1,
      monthlyAmount
    };
  });

  const deductionTotal = deductionDetails
    .filter((item) => item.active)
    .reduce((sum, item) => sum + item.monthlyAmount, 0);

  const netPay = Math.max(0, grossPay - deductionTotal);
  const totalHours = Math.round((totalPayableMinutes / 60) * 100) / 100;
  const calendarCells = buildCalendarCells(shiftMonth, monthShiftDetails, wage, timeUnit);

  return {
    shiftMonth,
    wage,
    timeUnit,
    totalHours,
    totalPayableMinutes,
    activeShiftDays,
    grossPay,
    deductionTotal,
    netPay,
    monthShiftDetails,
    calendarCells,
    templateDetails,
    deductionDetails
  };
}

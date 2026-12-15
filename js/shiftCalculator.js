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
  SHIFT_ADJUSTMENT_SIGNS,
  NIGHT_BONUS_RATE,
  OVERTIME_THRESHOLD_MINUTES,
  OVERTIME_BONUS_RATE,
  SHIFT_COLORS,
  WEEKDAY_LABELS_JA,
  getCurrentYearMonth
} from './constants.js?v=27';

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
 * 2つの年月（"YYYY-MM"）を比較して移動方向（'prev' / 'next' / null）を返します。
 *
 * @param {string} fromYm
 * @param {string} toYm
 * @returns {'prev'|'next'|null}
 */
export function getMonthMoveDirection(fromYm, toYm) {
  if (!fromYm || !toYm || fromYm === toYm) return null;
  return toYm < fromYm ? 'prev' : 'next';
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
 * `"HH:MM"` 形式の時刻文字列を検証し、ゼロ埋めした `"HH:MM"` に整えます。
 * 不正な形式の場合は null を返します。
 *
 * @param {unknown} value
 * @returns {string|null}
 */
export function normalizeTimeString(value) {
  const mins = parseTimeToMinutes(value);
  if (mins === null) return null;
  const hours = Math.floor(mins / 60);
  const minutes = mins % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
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
 * 年月文字列を安全な `"YYYY-MM"` 形式に正規化します。
 *
 * @param {unknown} ymStr
 * @returns {string}
 */
export function normalizeYearMonth(ymStr) {
  const { year, month } = parseYearMonth(ymStr);
  return formatYearMonth(year, month);
}

/**
 * カレンダーシフト配列を日付昇順・ID昇順で破壊的に並び替えます。
 *
 * @param {Array} shifts
 * @returns {Array}
 */
export function sortCalendarShifts(shifts) {
  return shifts.sort((a, b) => a.date.localeCompare(b.date) || (a.id - b.id));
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
  const safeYm = normalizeYearMonth(ymStr);
  if (safeYm === getCurrentYearMonth(today)) {
    return `${safeYm}-${String(today.getDate()).padStart(2, '0')}`;
  }
  return `${safeYm}-01`;
}

/**
 * 個別時給の入力値を正規化します（0以下や未指定は null＝基本時給を使う）。
 *
 * @param {unknown} value
 * @returns {number|null}
 */
export function normalizeHourlyWage(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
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
      && normalizeHourlyWage(calShift.hourlyWage) === normalizeHourlyWage(template.hourlyWage)
    )
  );
}

/**
 * 勤務区間 [startMin, startMin + spanMinutes) と深夜帯（22:00〜翌5:00）の重複分数を算出し、
 * 昼間時間帯から優先して休憩を消化した後の実働深夜分数を返します。
 */
function calcNightWorkedMinutes(startMin, spanMinutes, breakMinutes) {
  if (startMin === null || spanMinutes <= 0) return 0;

  const workEnd = startMin + spanMinutes;
  const nightWindows = [
    [0, 300],      // 当日 00:00〜05:00
    [1320, 1740],  // 当日 22:00〜翌 05:00
    [2760, 2880]   // 翌 22:00〜翌 24:00
  ];

  let rawNightSpan = 0;
  nightWindows.forEach(([winStart, winEnd]) => {
    const overlap = Math.min(workEnd, winEnd) - Math.max(startMin, winStart);
    if (overlap > 0) {
      rawNightSpan += overlap;
    }
  });

  const daySpan = Math.max(0, spanMinutes - rawNightSpan);
  const nightBreak = Math.max(0, breakMinutes - daySpan);
  return Math.max(0, rawNightSpan - nightBreak);
}

/**
 * 1回分のシフト（カレンダーの1勤務または保存済みテンプレート）について、
 * 個別時給・分刻み切り捨て・深夜25%割増・8時間超25%残業割増を含めた支給見込み額を計算します。
 *
 * @param {object} shift
 * @param {number} baseWage
 * @param {number} timeUnit
 * @param {object} [options]
 * @returns {object}
 */
export function calcSingleShift(shift, baseWage, timeUnit, options = {}) {
  const { enableNightBonus = true, enableOvertimeBonus = true } = options;
  const customWage = normalizeHourlyWage(shift?.hourlyWage);
  const isCustomWage = customWage !== null;
  const effectiveWage = isCustomWage ? customWage : Math.max(0, Number(baseWage) || 0);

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

  const rawNightWorked = enableNightBonus
    ? calcNightWorkedMinutes(startMin, spanMinutes, breakMinutes)
    : 0;
  const nightMinutes = enableNightBonus
    ? Math.min(payableMinutes, Math.floor(rawNightWorked / safeUnit) * safeUnit)
    : 0;
  const overtimeMinutes = enableOvertimeBonus
    ? Math.max(0, payableMinutes - OVERTIME_THRESHOLD_MINUTES)
    : 0;

  const basePay = Math.round((effectiveWage * payableMinutes) / 60);
  const nightBonusPay = Math.round((effectiveWage * NIGHT_BONUS_RATE * nightMinutes) / 60);
  const overtimeBonusPay = Math.round((effectiveWage * OVERTIME_BONUS_RATE * overtimeMinutes) / 60);
  const pay = basePay + nightBonusPay + overtimeBonusPay;

  return {
    id: shift?.id,
    date: shift?.date || '',
    templateId: shift?.templateId ?? null,
    label: String(shift?.label || 'シフト'),
    startTime: String(shift?.startTime || '00:00'),
    endTime: String(shift?.endTime || '00:00'),
    breakMinutes,
    hourlyWage: customWage,
    effectiveWage,
    isCustomWage,
    color: normalizeShiftColor(shift?.color),
    actualMinutes,
    payableMinutes,
    cutMinutes,
    nightMinutes,
    overtimeMinutes,
    basePay,
    nightBonusPay,
    overtimeBonusPay,
    pay
  };
}

function createAdjacentMonthCell(dateObj) {
  const adjYear = dateObj.getFullYear();
  const adjMonth = dateObj.getMonth() + 1;
  const adjDay = dateObj.getDate();
  return {
    isEmpty: false,
    isOtherMonth: true,
    date: `${formatYearMonth(adjYear, adjMonth)}-${String(adjDay).padStart(2, '0')}`,
    day: adjDay,
    weekday: dateObj.getDay(),
    shifts: [],
    dayPay: 0,
    dayPayableMinutes: 0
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
 * @param {object} [options]
 * @returns {Array<object>}
 */
export function buildCalendarCells(ymStr, calendarShifts, wage = 0, timeUnit = DEFAULT_SHIFT_TIME_UNIT, options = {}) {
  const { year, month } = parseYearMonth(ymStr);
  const firstWeekday = new Date(year, month - 1, 1).getDay();
  const daysInMonth = new Date(year, month, 0).getDate();
  const safeShifts = Array.isArray(calendarShifts) ? calendarShifts : [];

  const shiftsByDate = new Map();
  safeShifts.forEach((rawShift) => {
    const detail = typeof rawShift?.payableMinutes === 'number'
      ? rawShift
      : calcSingleShift(rawShift, wage, timeUnit, options);
    if (!detail.date) return;
    if (!shiftsByDate.has(detail.date)) {
      shiftsByDate.set(detail.date, []);
    }
    shiftsByDate.get(detail.date).push(detail);
  });

  const cells = [];
  for (let i = 0; i < firstWeekday; i += 1) {
    const adjDate = new Date(year, month - 1, 1 - firstWeekday + i);
    cells.push(createAdjacentMonthCell(adjDate));
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateStr = `${formatYearMonth(year, month)}-${String(day).padStart(2, '0')}`;
    const weekday = new Date(year, month - 1, day).getDay();
    const dayShifts = shiftsByDate.get(dateStr) || [];
    const dayPay = dayShifts.reduce((sum, s) => sum + s.pay, 0);
    const dayPayableMinutes = dayShifts.reduce((sum, s) => sum + s.payableMinutes, 0);

    cells.push({
      isEmpty: false,
      isOtherMonth: false,
      date: dateStr,
      day,
      weekday,
      shifts: dayShifts,
      dayPay,
      dayPayableMinutes
    });
  }

  let trailingOffset = 1;
  while (cells.length % 7 !== 0) {
    const adjDate = new Date(year, month - 1, daysInMonth + trailingOffset);
    cells.push(createAdjacentMonthCell(adjDate));
    trailingOffset += 1;
  }

  return cells;
}

function extractShiftCalcContext(studentProfile) {
  const inc = studentProfile?.income || {};
  return {
    wage: Math.max(0, Number(inc.wage) || 0),
    timeUnit: normalizeTimeUnit(inc.timeUnit),
    bonusOpts: {
      enableNightBonus: inc.enableNightBonus !== false,
      enableOvertimeBonus: inc.enableOvertimeBonus !== false
    },
    shiftMonth: normalizeYearMonth(studentProfile?.shiftMonth)
  };
}

/**
 * 表示中の月より前（同じ年の1月〜前月）にカレンダーへ登録されているシフト支給合計を算出します。
 *
 * @param {object} studentProfile
 * @returns {{ year: number, priorGross: number, priorMonthCount: number, priorShiftCount: number }}
 */
export function calcPriorYearShiftGross(studentProfile) {
  const { wage, timeUnit, bonusOpts, shiftMonth } = extractShiftCalcContext(studentProfile);
  const year = Number(shiftMonth.slice(0, 4));
  const yearPrefix = `${year}-`;

  const rawCalendarShifts = Array.isArray(studentProfile?.calendarShifts)
    ? studentProfile.calendarShifts
    : [];

  let priorGross = 0;
  let priorShiftCount = 0;
  const months = new Set();

  rawCalendarShifts.forEach((entry) => {
    if (typeof entry?.date !== 'string') return;
    if (!entry.date.startsWith(yearPrefix)) return;
    const entryMonth = entry.date.slice(0, 7);
    if (entryMonth >= shiftMonth) return;

    const detail = calcSingleShift(entry, wage, timeUnit, bonusOpts);
    priorGross += detail.pay;
    priorShiftCount += 1;
    months.add(entryMonth);
  });

  return {
    year,
    priorGross,
    priorMonthCount: months.size,
    priorShiftCount
  };
}

/**
 * 学生プロファイル全体から、選択月のカレンダーシフト・バイト時間・支給見込み・
 * 手当(＋)／差し引き(−)・手取り見込み・前年累計をまとめて算出します。
 *
 * @param {object} studentProfile
 * @returns {object}
 */
export function calcStudentShiftSummary(studentProfile) {
  const { wage, timeUnit, bonusOpts, shiftMonth } = extractShiftCalcContext(studentProfile);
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
    .map((entry) => calcSingleShift(entry, wage, timeUnit, bonusOpts));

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
  const templateDetails = rawTemplates.map((tpl) => calcSingleShift(tpl, wage, timeUnit, bonusOpts));

  const deductionDetails = rawDeductions.map((item) => {
    const unitAmount = Math.max(0, Math.round(Number(item?.amount) || 0));
    const isPerShift = item?.type === SHIFT_DEDUCTION_TYPES.PER_SHIFT;
    const sign = item?.sign === SHIFT_ADJUSTMENT_SIGNS.ALLOWANCE
      ? SHIFT_ADJUSTMENT_SIGNS.ALLOWANCE
      : SHIFT_ADJUSTMENT_SIGNS.DEDUCT;
    const monthlyAmount = isPerShift ? unitAmount * activeShiftDays : unitAmount;

    return {
      id: item?.id,
      name: String(item?.name || '項目'),
      sign,
      type: isPerShift ? SHIFT_DEDUCTION_TYPES.PER_SHIFT : SHIFT_DEDUCTION_TYPES.MONTHLY,
      amount: unitAmount,
      active: Boolean(item?.active),
      appliedDays: isPerShift ? activeShiftDays : 1,
      monthlyAmount
    };
  });

  const allowanceTotal = deductionDetails
    .filter((item) => item.active && item.sign === SHIFT_ADJUSTMENT_SIGNS.ALLOWANCE)
    .reduce((sum, item) => sum + item.monthlyAmount, 0);

  const deductionTotal = deductionDetails
    .filter((item) => item.active && item.sign === SHIFT_ADJUSTMENT_SIGNS.DEDUCT)
    .reduce((sum, item) => sum + item.monthlyAmount, 0);

  const netAdjustment = allowanceTotal - deductionTotal;
  const netPay = Math.max(0, grossPay + netAdjustment);
  const totalHours = Math.round((totalPayableMinutes / 60) * 100) / 100;
  const calendarCells = buildCalendarCells(shiftMonth, monthShiftDetails, wage, timeUnit, bonusOpts);
  const priorYearSummary = calcPriorYearShiftGross(studentProfile);

  return {
    shiftMonth,
    wage,
    timeUnit,
    enableNightBonus: bonusOpts.enableNightBonus,
    enableOvertimeBonus: bonusOpts.enableOvertimeBonus,
    totalHours,
    totalPayableMinutes,
    activeShiftDays,
    grossPay,
    allowanceTotal,
    deductionTotal,
    netAdjustment,
    netPay,
    monthShiftDetails,
    calendarCells,
    templateDetails,
    deductionDetails,
    priorYearSummary
  };
}

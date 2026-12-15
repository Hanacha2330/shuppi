/**
 * ============================================================
 * storage.js ― プロファイル別データの保存・移行・バックアップ処理
 * ============================================================
 * 学生モードと社会人モードのデータを profiles.student / profiles.worker として
 * それぞれ独立して保存・読み込み・正規化します。
 * 以前のバージョン（フラット構造）で保存されていたデータも自動で移行します。
 */

import {
  APP_MODES,
  STORAGE_KEY,
  ACCOUNT_STORAGE_PREFIX,
  THEME_STORAGE_KEY,
  SHIFT_ZOOM_STORAGE_KEY,
  APP_THEMES,
  GUIDE_DISMISSED_KEYS,
  MAX_DAYS_IN_MONTH,
  MAX_HISTORY_ITEMS,
  SHIFT_TIME_UNITS,
  DEFAULT_SHIFT_TIME_UNIT,
  SHIFT_DEDUCTION_TYPES,
  SHIFT_ADJUSTMENT_SIGNS,
  SHIFT_COLORS,
  normalizeMode,
  getCategoriesForMode,
  getCurrentYearMonth,
  createDefaultData,
  createStudentDefaultProfile,
  createWorkerDefaultProfile
} from './constants.js?v=27';
import {
  isValidDateString,
  parseYearMonth,
  formatYearMonth,
  normalizeYearMonth,
  normalizeTimeString,
  sortCalendarShifts,
  normalizeShiftColor,
  normalizeHourlyWage
} from './shiftCalculator.js?v=27';

let lastGeneratedId = 0;

/** 現在アクティブなアカウントID（null のときはゲスト利用＝従来キーを使用） */
let activeAccountId = null;

function normalizeAccountId(id) {
  if (id === null || id === undefined) return null;
  const trimmed = String(id).trim();
  return trimmed !== '' ? trimmed : null;
}

function getAccountStorageKey(id) {
  return `${ACCOUNT_STORAGE_PREFIX}${id}`;
}

function getActiveStorageKey() {
  return activeAccountId ? getAccountStorageKey(activeAccountId) : STORAGE_KEY;
}

/**
 * 読み書き対象のアカウントIDを切り替えます（null を渡すとゲストモードになります）。
 *
 * @param {string|null|undefined} id
 */
export function setActiveAccountId(id) {
  activeAccountId = normalizeAccountId(id);
}

/**
 * 現在選択されているアカウントIDを返します（ゲスト時は null）。
 *
 * @returns {string|null}
 */
export function getActiveAccountId() {
  return activeAccountId;
}

/**
 * 指定アカウントIDの保存データが localStorage に存在するかを返します。
 *
 * @param {string|null|undefined} id
 * @returns {boolean}
 */
export function hasAccountData(id) {
  const cleanId = normalizeAccountId(id);
  if (!cleanId) return false;
  return readStorage(getAccountStorageKey(cleanId)) !== null;
}

/**
 * ゲスト領域（campus_wallet_simple_v1）に保存されている収支データを
 * 指定アカウントの保存領域へコピーします（すでにアカウントデータがある場合は上書きしません）。
 *
 * @param {string|null|undefined} id
 * @returns {boolean}
 */
export function copyGuestDataToAccount(id) {
  const cleanId = normalizeAccountId(id);
  if (!cleanId || hasAccountData(cleanId)) {
    return false;
  }
  const rawGuest = readStorage(STORAGE_KEY);
  if (!rawGuest) {
    return false;
  }
  try {
    const normalized = normalizeAppData(JSON.parse(rawGuest));
    writeStorage(getAccountStorageKey(cleanId), JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

/**
 * 項目を識別するための一意な数値IDを生成します。
 *
 * @returns {number}
 */
export function generateId() {
  const now = Date.now();
  lastGeneratedId = now > lastGeneratedId ? now : lastGeneratedId + 1;
  return lastGeneratedId;
}

/**
 * 現在選択されているモードに対応するプロファイルオブジェクトを返します。
 *
 * @param {object} appData
 * @returns {object}
 */
export function getActiveProfile(appData) {
  return appData.profiles[normalizeMode(appData?.mode)];
}

function readStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // プライベートブラウズや容量制限時でも画面操作を継続させる
  }
}

function removeStorage(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // 保存できない環境でも画面操作を止めない
  }
}

function resolveId(rawId) {
  const num = Number(rawId);
  return Number.isFinite(num) && num >= 1 ? num : generateId();
}

function toFiniteNumber(value, fallback, min = -Infinity, max = Infinity) {
  if (value === null || value === undefined || value === '') {
    return fallback;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, num));
}

/**
 * プロファイルごとのカスタムカテゴリ一覧とカテゴリ別予算マップを正規化します。
 * 常に「その他」が含まれること、最大20文字・最大20カテゴリに収まることを保証します。
 *
 * @param {unknown} raw
 * @param {string} [mode]
 * @returns {{ categories: string[], categoryBudgets: Record<string, number> }}
 */
export function normalizeProfileCategories(raw, mode = APP_MODES.STUDENT) {
  const safeMode = normalizeMode(mode);
  const defaultCats = getCategoriesForMode(safeMode);
  const rawList = Array.isArray(raw?.categories) && raw.categories.length > 0
    ? raw.categories
    : defaultCats;

  const categories = [];
  const seen = new Set();

  for (const entry of rawList) {
    const name = String(entry ?? '').trim().slice(0, 20);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    categories.push(name);
    if (categories.length >= 20) break;
  }

  if (!seen.has('その他')) {
    if (categories.length >= 20) {
      categories[19] = 'その他';
    } else {
      categories.push('その他');
    }
  }

  const rawBudgets = raw?.categoryBudgets && typeof raw.categoryBudgets === 'object' && !Array.isArray(raw.categoryBudgets)
    ? raw.categoryBudgets
    : {};
  const categoryBudgets = {};
  const allowedSet = new Set(categories);

  for (const [key, val] of Object.entries(rawBudgets)) {
    const catName = String(key ?? '').trim().slice(0, 20);
    if (!catName || !allowedSet.has(catName)) continue;
    const amount = Math.round(toFiniteNumber(val, 0, 0));
    if (amount > 0) {
      categoryBudgets[catName] = amount;
    }
  }

  return { categories, categoryBudgets };
}

/**
 * 両モード共通のリスト配列（固定費・変動費・計算式・履歴）を正規化します。
 */
function normalizeProfileLists(raw, defaults) {
  const fixedExpenses = Array.isArray(raw.fixedExpenses)
    ? raw.fixedExpenses
        .filter((item) => item && typeof item === 'object' && String(item.name || '').trim() !== '')
        .map((item) => ({
          id: resolveId(item.id),
          name: String(item.name).trim(),
          amount: toFiniteNumber(item.amount, 0, 0),
          active: Boolean(item.active)
        }))
    : defaults.fixedExpenses;

  const varExpenses = Array.isArray(raw.varExpenses)
    ? raw.varExpenses
        .filter((item) => item && typeof item === 'object')
        .map((item) => ({
          id: resolveId(item.id),
          date: isValidDateString(item.date) ? item.date : '',
          category: String(item.category || 'その他'),
          memo: String(item.memo || ''),
          amount: toFiniteNumber(item.amount, 0, 0)
        }))
    : defaults.varExpenses;

  const formulas = Array.isArray(raw.formulas)
    ? raw.formulas
        .filter((item) => (
          item
          && typeof item === 'object'
          && String(item.name || '').trim() !== ''
          && String(item.expr || '').trim() !== ''
        ))
        .map((item) => ({
          id: resolveId(item.id),
          name: String(item.name).trim(),
          expr: String(item.expr).trim(),
          unit: String(item.unit || '').trim()
        }))
    : defaults.formulas;

  const history = Array.isArray(raw.history)
    ? raw.history
        .filter((item) => item && typeof item === 'object' && String(item.monthLabel || '').trim() !== '')
        .slice(0, MAX_HISTORY_ITEMS)
        .map((item) => ({
          id: resolveId(item.id),
          monthLabel: String(item.monthLabel).trim(),
          modeLabel: String(item.modeLabel || '記録'),
          totalIncome: toFiniteNumber(item.totalIncome, 0, 0),
          totalExpense: toFiniteNumber(item.totalExpense, 0, 0),
          savedAmount: toFiniteNumber(item.savedAmount, 0)
        }))
    : defaults.history;

  return { fixedExpenses, varExpenses, formulas, history };
}

/** 開始分数と勤務分数から終了時刻 `"HH:MM"` を作ります */
function formatMinutesToTimeString(totalMinutes) {
  const safe = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * 旧バージョン（hours のみ保存）から移行する際、指定時間分のシフト配列を自動生成します。
 */
function buildMigratedShiftsFromHours(legacyHours) {
  const totalMinutes = Math.round(legacyHours * 60);
  if (totalMinutes <= 0) return [];

  // 1日4時間（240分）を基本単位とし、31日に収まらない大きな時間なら1日の勤務時間を増やす
  const unitMinutes = totalMinutes <= 240 * MAX_DAYS_IN_MONTH
    ? 240
    : Math.min(720, Math.ceil(totalMinutes / MAX_DAYS_IN_MONTH));

  const shifts = [];
  const fullDays = Math.min(MAX_DAYS_IN_MONTH, Math.floor(totalMinutes / unitMinutes));
  const remMinutes = totalMinutes - (fullDays * unitMinutes);
  const startBase = 9 * 60;

  if (fullDays > 0) {
    shifts.push({
      id: generateId(),
      label: '移行シフト',
      startTime: '09:00',
      endTime: formatMinutesToTimeString(startBase + unitMinutes),
      breakMinutes: 0,
      days: fullDays,
      active: true
    });
  }
  if (remMinutes > 0) {
    shifts.push({
      id: generateId(),
      label: '移行シフト（端数）',
      startTime: '09:00',
      endTime: formatMinutesToTimeString(startBase + remMinutes),
      breakMinutes: 0,
      days: 1,
      active: true
    });
  }
  return shifts;
}

/**
 * 旧バージョン（v11 の shifts 配列／v10 の hours）を、
 * 新しい「保存済みシフト内容（shiftTemplates）」と「カレンダー上の日別シフト（calendarShifts）」へ変換します。
 */
function convertLegacyShiftsToCalendar(legacyShifts, shiftMonth) {
  const { year, month } = parseYearMonth(shiftMonth);
  const daysInMonth = new Date(year, month, 0).getDate();
  const ymPrefix = formatYearMonth(year, month);

  const templateMap = new Map();
  const shiftTemplates = [];
  const calendarShifts = [];
  let cursorDayIndex = 0;

  legacyShifts.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const startTime = normalizeTimeString(item.startTime);
    const endTime = normalizeTimeString(item.endTime);
    if (!startTime || !endTime) return;

    const label = String(item.label || 'シフト').trim() || 'シフト';
    const breakMinutes = Math.round(toFiniteNumber(item.breakMinutes, 0, 0, 720));
    const key = `${label}|${startTime}|${endTime}|${breakMinutes}`;

    let tpl = templateMap.get(key);
    if (!tpl) {
      tpl = {
        id: resolveId(item.id),
        label,
        startTime,
        endTime,
        breakMinutes,
        hourlyWage: normalizeHourlyWage(item.hourlyWage),
        color: SHIFT_COLORS[shiftTemplates.length % SHIFT_COLORS.length]
      };
      templateMap.set(key, tpl);
      shiftTemplates.push(tpl);
    }

    if (item.active !== false) {
      const daysCount = Math.round(toFiniteNumber(item.days, 1, 1, MAX_DAYS_IN_MONTH));
      for (let i = 0; i < daysCount; i += 1) {
        const dayNum = (cursorDayIndex % daysInMonth) + 1;
        cursorDayIndex += 1;
        calendarShifts.push({
          id: generateId(),
          date: `${ymPrefix}-${String(dayNum).padStart(2, '0')}`,
          templateId: tpl.id,
          label: tpl.label,
          startTime: tpl.startTime,
          endTime: tpl.endTime,
          breakMinutes: tpl.breakMinutes,
          hourlyWage: tpl.hourlyWage,
          color: tpl.color
        });
      }
    }
  });

  sortCalendarShifts(calendarShifts);
  return { shiftTemplates, calendarShifts };
}

/** 学生プロファイルを正規化します */
function normalizeStudentProfile(raw) {
  const defaults = createStudentDefaultProfile();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }

  const rawSettings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  const rawIncome = raw.income && typeof raw.income === 'object' ? raw.income : {};
  const lists = normalizeProfileLists(raw, defaults);
  const categoryData = normalizeProfileCategories(raw, APP_MODES.STUDENT);

  const rawUnit = Number(rawIncome.timeUnit);
  const timeUnit = SHIFT_TIME_UNITS.includes(rawUnit) ? rawUnit : DEFAULT_SHIFT_TIME_UNIT;

  // 表示中・集計対象の年月（"YYYY-MM"）を検証
  const shiftMonth = typeof raw.shiftMonth === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw.shiftMonth)
    ? normalizeYearMonth(raw.shiftMonth)
    : getCurrentYearMonth();

  const hasCalendarShifts = Array.isArray(raw.calendarShifts);
  const hasLegacyShifts = Array.isArray(raw.shifts);
  const legacyHours = toFiniteNumber(rawIncome.hours, 50, 0);

  const normalizeShiftBase = (item) => {
    const startTime = normalizeTimeString(item.startTime);
    const endTime = normalizeTimeString(item.endTime);
    if (!startTime || !endTime) return null;
    return {
      id: resolveId(item.id),
      label: String(item.label || 'シフト').trim() || 'シフト',
      startTime,
      endTime,
      breakMinutes: Math.round(toFiniteNumber(item.breakMinutes, 0, 0, 720)),
      hourlyWage: normalizeHourlyWage(item.hourlyWage),
      color: normalizeShiftColor(item.color)
    };
  };

  let shiftTemplates;
  let calendarShifts;

  if (hasCalendarShifts) {
    // 最新（v12 カレンダー形式）のデータをそのまま正規化
    shiftTemplates = Array.isArray(raw.shiftTemplates)
      ? raw.shiftTemplates
          .filter((item) => item && typeof item === 'object')
          .map((item) => normalizeShiftBase(item))
          .filter(Boolean)
      : defaults.shiftTemplates;

    calendarShifts = sortCalendarShifts(
      raw.calendarShifts
        .filter((item) => item && typeof item === 'object' && isValidDateString(item.date))
        .map((item) => {
          const base = normalizeShiftBase(item);
          if (!base) return null;
          return {
            ...base,
            date: item.date,
            templateId: item.templateId ?? null
          };
        })
        .filter(Boolean)
    );
  } else if (hasLegacyShifts) {
    // 旧（v11 リスト形式）からカレンダー＆テンプレート形式へ自動移行
    const converted = convertLegacyShiftsToCalendar(raw.shifts, shiftMonth);
    shiftTemplates = converted.shiftTemplates;
    calendarShifts = converted.calendarShifts;
  } else if (legacyHours <= 0) {
    shiftTemplates = [];
    calendarShifts = [];
  } else if (legacyHours === 50) {
    shiftTemplates = defaults.shiftTemplates;
    calendarShifts = defaults.calendarShifts;
  } else {
    // 旧（v10 hours のみ）からカレンダー＆テンプレート形式へ自動移行
    const migratedBlocks = buildMigratedShiftsFromHours(legacyHours);
    const converted = convertLegacyShiftsToCalendar(migratedBlocks, shiftMonth);
    shiftTemplates = converted.shiftTemplates;
    calendarShifts = converted.calendarShifts;
  }

  let shiftDeductions;
  if (Array.isArray(raw.shiftDeductions)) {
    shiftDeductions = raw.shiftDeductions
      .filter((item) => item && typeof item === 'object' && String(item.name || '').trim() !== '')
      .map((item) => ({
        id: resolveId(item.id),
        name: String(item.name).trim(),
        sign: item.sign === SHIFT_ADJUSTMENT_SIGNS.ALLOWANCE
          ? SHIFT_ADJUSTMENT_SIGNS.ALLOWANCE
          : SHIFT_ADJUSTMENT_SIGNS.DEDUCT,
        type: item.type === SHIFT_DEDUCTION_TYPES.PER_SHIFT
          ? SHIFT_DEDUCTION_TYPES.PER_SHIFT
          : SHIFT_DEDUCTION_TYPES.MONTHLY,
        amount: Math.round(toFiniteNumber(item.amount, 0, 0)),
        active: item.active !== false
      }));
  } else if (!hasCalendarShifts && !hasLegacyShifts && legacyHours === 50) {
    shiftDeductions = defaults.shiftDeductions;
  } else {
    shiftDeductions = [];
  }

  return {
    settings: {
      savingsGoal: toFiniteNumber(rawSettings.savingsGoal, defaults.settings.savingsGoal, 0),
      autoDaysLeft: rawSettings.autoDaysLeft !== false,
      daysLeft: toFiniteNumber(rawSettings.daysLeft, defaults.settings.daysLeft, 1, MAX_DAYS_IN_MONTH)
    },
    income: {
      wage: toFiniteNumber(rawIncome.wage, defaults.income.wage, 0),
      timeUnit,
      enableNightBonus: rawIncome.enableNightBonus !== false,
      enableOvertimeBonus: rawIncome.enableOvertimeBonus !== false,
      autoSyncYtdFromCalendar: Boolean(rawIncome.autoSyncYtdFromCalendar),
      allowance: toFiniteNumber(rawIncome.allowance, defaults.income.allowance, 0),
      other: toFiniteNumber(rawIncome.other, defaults.income.other, 0),
      wallLimit: toFiniteNumber(rawIncome.wallLimit, defaults.income.wallLimit, 1),
      ytdIncome: toFiniteNumber(rawIncome.ytdIncome, defaults.income.ytdIncome, 0)
    },
    shiftMonth,
    shiftTemplates,
    calendarShifts,
    shiftDeductions,
    ...categoryData,
    ...lists
  };
}

/**
 * 新しく入力したシフト内容を「保存済みシフト（shiftTemplates）」へ追加または重複統合します。
 *
 * @param {object} studentProfile
 * @param {object} draft
 * @returns {object}
 */
export function upsertShiftTemplate(studentProfile, draft) {
  if (!Array.isArray(studentProfile.shiftTemplates)) {
    studentProfile.shiftTemplates = [];
  }

  const label = String(draft.label || 'シフト').trim() || 'シフト';
  const startTime = normalizeTimeString(draft.startTime) || '09:00';
  const endTime = normalizeTimeString(draft.endTime) || '17:00';
  const breakMinutes = Math.max(0, Math.round(Number(draft.breakMinutes) || 0));
  const hourlyWage = normalizeHourlyWage(draft.hourlyWage);
  const color = normalizeShiftColor(draft.color);

  const existing = studentProfile.shiftTemplates.find((tpl) => (
    tpl.label === label
    && tpl.startTime === startTime
    && tpl.endTime === endTime
    && Number(tpl.breakMinutes) === breakMinutes
    && normalizeHourlyWage(tpl.hourlyWage) === hourlyWage
  ));

  if (existing) {
    existing.color = color;
    return existing;
  }

  const created = {
    id: generateId(),
    label,
    startTime,
    endTime,
    breakMinutes,
    hourlyWage,
    color
  };
  studentProfile.shiftTemplates.push(created);
  return created;
}

/** 社会人プロファイルを正規化します */
function normalizeWorkerProfile(raw) {
  const defaults = createWorkerDefaultProfile();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }

  const rawSettings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  const rawWorker = raw.workerIncome && typeof raw.workerIncome === 'object' ? raw.workerIncome : {};
  const lists = normalizeProfileLists(raw, defaults);
  const categoryData = normalizeProfileCategories(raw, APP_MODES.WORKER);

  const allowedFamilyTypes = ['single', 'spouse', 'spouse_teen'];
  const familyType = allowedFamilyTypes.includes(rawWorker.familyType)
    ? rawWorker.familyType
    : defaults.workerIncome.familyType;

  return {
    settings: {
      payday: Math.round(toFiniteNumber(rawSettings.payday, defaults.settings.payday, 0, MAX_DAYS_IN_MONTH)),
      autoDaysLeft: rawSettings.autoDaysLeft !== false,
      daysLeft: toFiniteNumber(rawSettings.daysLeft, defaults.settings.daysLeft, 1, MAX_DAYS_IN_MONTH),
      savingsGoal: toFiniteNumber(rawSettings.savingsGoal, defaults.settings.savingsGoal, 0),
      investGoal: toFiniteNumber(rawSettings.investGoal, defaults.settings.investGoal, 0),
      creditPending: toFiniteNumber(rawSettings.creditPending, defaults.settings.creditPending, 0)
    },
    workerIncome: {
      grossSalary: toFiniteNumber(rawWorker.grossSalary, defaults.workerIncome.grossSalary, 0),
      overtimePay: toFiniteNumber(rawWorker.overtimePay, defaults.workerIncome.overtimePay, 0),
      deductionRate: toFiniteNumber(rawWorker.deductionRate, defaults.workerIncome.deductionRate, 0, 100),
      otherNetIncome: toFiniteNumber(rawWorker.otherNetIncome, defaults.workerIncome.otherNetIncome, 0),
      simType: rawWorker.simType === 'sidejob' ? 'sidejob' : 'furusato',
      annualGross: toFiniteNumber(rawWorker.annualGross, defaults.workerIncome.annualGross, 0),
      familyType,
      furusatoDonated: toFiniteNumber(rawWorker.furusatoDonated, defaults.workerIncome.furusatoDonated, 0),
      ytdSideProfit: toFiniteNumber(rawWorker.ytdSideProfit, defaults.workerIncome.ytdSideProfit, 0)
    },
    ...categoryData,
    ...lists
  };
}

/**
 * 読み込んだデータ（最新プロファイル構造・旧フラット構造の両方）を検証し、
 * 安全な `{ mode, profiles: { student, worker } }` 構造へ変換します。
 *
 * @param {unknown} raw
 * @returns {object}
 */
export function normalizeAppData(raw) {
  const defaults = createDefaultData();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }

  const mode = normalizeMode(raw.mode);

  // 新形式（profiles.student / profiles.worker）の場合
  if (raw.profiles && typeof raw.profiles === 'object') {
    return {
      mode,
      profiles: {
        student: normalizeStudentProfile(raw.profiles.student),
        worker: normalizeWorkerProfile(raw.profiles.worker)
      }
    };
  }

  // 旧形式（フラット構造）からの自動マイグレーション
  if (mode === APP_MODES.WORKER) {
    return {
      mode,
      profiles: {
        student: normalizeStudentProfile({ income: raw.income }),
        worker: normalizeWorkerProfile(raw)
      }
    };
  }

  return {
    mode,
    profiles: {
      student: normalizeStudentProfile(raw),
      worker: normalizeWorkerProfile({ workerIncome: raw.workerIncome })
    }
  };
}

/**
 * localStorage から収支データを読み込みます（アカウント別キー／ゲスト共通キーを自動選択）。
 *
 * @returns {object}
 */
export function loadAppData() {
  try {
    const raw = readStorage(getActiveStorageKey());
    if (!raw) return createDefaultData();
    return normalizeAppData(JSON.parse(raw));
  } catch {
    return createDefaultData();
  }
}

/**
 * 収支データを JSON 文字列に変換して localStorage へ保存します。
 *
 * @param {object} data
 */
export function saveAppData(data) {
  try {
    writeStorage(getActiveStorageKey(), JSON.stringify(data));
  } catch {
    // プライベートブラウズや容量制限時でも画面操作を継続させる
  }
}

/**
 * 「はじめての使い方」ガイドの非表示設定をモード別に取得します。
 *
 * @param {string} [mode]
 * @returns {boolean}
 */
export function isGuideDismissed(mode = APP_MODES.STUDENT) {
  return readStorage(GUIDE_DISMISSED_KEYS[normalizeMode(mode)]) === '1';
}

/**
 * 「次回から表示しない」の設定をモード別に保存（または解除）します。
 *
 * @param {string} mode
 * @param {boolean} dismissed
 */
export function setGuideDismissed(mode, dismissed) {
  const key = GUIDE_DISMISSED_KEYS[normalizeMode(mode)];
  if (dismissed) {
    writeStorage(key, '1');
  } else {
    removeStorage(key);
  }
}

/**
 * 表示テーマ設定（light / dark / system）を読み込みます。
 *
 * @returns {string}
 */
export function loadThemePreference() {
  const raw = readStorage(THEME_STORAGE_KEY);
  return Object.values(APP_THEMES).includes(raw) ? raw : APP_THEMES.LIGHT;
}

/**
 * 表示テーマ設定（light / dark / system）を localStorage に保存します。
 *
 * @param {string} theme
 */
export function saveThemePreference(theme) {
  const safeTheme = Object.values(APP_THEMES).includes(theme) ? theme : APP_THEMES.LIGHT;
  writeStorage(THEME_STORAGE_KEY, safeTheme);
}

/**
 * シフトカレンダーの拡大表示設定を読み込みます。
 *
 * @returns {boolean}
 */
export function loadShiftZoomPreference() {
  return readStorage(SHIFT_ZOOM_STORAGE_KEY) === '1';
}

/**
 * シフトカレンダーの拡大表示設定を localStorage に保存します。
 *
 * @param {boolean} isZoomed
 */
export function saveShiftZoomPreference(isZoomed) {
  writeStorage(SHIFT_ZOOM_STORAGE_KEY, isZoomed ? '1' : '0');
}

/**
 * 両モードを含む現在の全データをバックアップ用JSON文字列へ変換します。
 *
 * @param {object} appData
 * @returns {string}
 */
export function serializeBackupData(appData) {
  return JSON.stringify(
    {
      version: 2,
      exportedAt: new Date().toISOString(),
      data: appData
    },
    null,
    2
  );
}

/**
 * バックアップJSONテキストを検証し、安全なアプリデータへ変換します。
 *
 * @param {string} jsonText
 * @returns {object}
 */
export function parseBackupJson(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('JSONファイルの形式が正しくありません');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('バックアップデータの形式が不正です');
  }

  const payload = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
  const hasExpectedKeys = 'profiles' in payload
    || 'settings' in payload
    || 'income' in payload
    || 'workerIncome' in payload;
  if (!hasExpectedKeys) {
    throw new Error('Campus Wallet のバックアップファイルではありません');
  }

  return normalizeAppData(payload);
}

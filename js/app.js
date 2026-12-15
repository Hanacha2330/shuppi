/**
 * ============================================================
 * app.js ― アプリの起動口（イベント処理と状態管理）
 * ============================================================
 * 設定モーダルでのモード切替・モード別説明ページ表示・収支入力・
 * バックアップ処理をまとめて管理します。
 */

import {
  APP_MODES,
  APP_THEMES,
  DEFAULT_WALL_LIMIT,
  DEFAULT_SHIFT_TIME_UNIT,
  DEFAULT_WORKER_DEDUCTION_RATE,
  MAX_DAYS_IN_MONTH,
  MAX_HISTORY_ITEMS,
  normalizeMode,
  getCurrentYearMonth,
  getTodayDateString,
  createDefaultProfile,
  createEmptyProfile,
  getCategoriesForMode,
  getFormulaPresetsForMode,
  getRemainingDaysForCycle
} from './constants.js?v=27';
import {
  generateId,
  getActiveProfile,
  loadAppData,
  saveAppData,
  normalizeProfileCategories,
  isGuideDismissed,
  setGuideDismissed,
  loadThemePreference,
  saveThemePreference,
  serializeBackupData,
  parseBackupJson
} from './storage.js?v=27';
import { calcMetrics } from './calculator.js?v=27';
import {
  normalizeTimeUnit,
  shiftYearMonth,
  isValidDateString,
  getDefaultSelectedDateForMonth,
  getMonthMoveDirection,
  calcPriorYearShiftGross
} from './shiftCalculator.js?v=27';
import { setupUndoToast, showUndoToast } from './undoToast.js?v=27';
import { exportVarExpensesCsv, exportStudentShiftsCsv } from './csvExporter.js?v=27';
import { setupPWA } from './pwa.js?v=27';
import { restoreInitialAccountSession, setupAuth } from './auth.js?v=27';
import {
  isSettingsOpen,
  isGuideOpen,
  isInstallModalOpen,
  isEditModalOpen,
  isAuthModalOpen,
  isDaySheetOpen,
  isShiftToolsOpen,
  closeOtherModals,
  bindModalBackdropClose,
  renderThemeSelector,
  setSettingsVisible,
  setGuideVisible,
  setInstallModalVisible,
  setAuthModalVisible,
  setDaySheetVisible,
  setShiftToolsVisible
} from './modals.js?v=27';
import { openEditModal, closeEditModal, bindEditModalActions } from './editModal.js?v=27';
import {
  byId,
  readNumberInput,
  initTimeSelectGroup,
  bindHorizontalSwipe,
  triggerCalendarSlideAnimation,
  triggerBlobDownload
} from './domUtils.js?v=27';
import { setupShiftActions } from './shiftController.js?v=27';
import { setupSubTabs, switchSubTab } from './subTabs.js?v=27';
import {
  renderApp,
  applyTheme,
  switchTab,
  insertVariableAtCursor,
  showBackupFeedback
} from './ui.js?v=27';

restoreInitialAccountSession();

/** アプリ全体で共有する現在のデータ状態 */
let appData = loadAppData();

/** カレンダーUIの一時操作状態（選択日・表示形式・スタンプ種別・スタンプバー開閉・フォーム開閉・曜日一括登録） */
const shiftUiState = {
  selectedDate: getDefaultSelectedDateForMonth(appData.profiles.student.shiftMonth),
  viewMode: 'calendar',
  activeStamp: 'select',
  isStampBarOpen: false,
  isNewShiftFormOpen: false,
  isBulkPanelOpen: true,
  bulkWeekdays: new Set()
};

/** 出費カレンダー・カテゴリ管理UIの一時操作状態 */
const expenseUiState = {
  month: getCurrentYearMonth(),
  selectedDate: '',
  isCatManagerOpen: false
};

function cloneAppDataSnapshot() {
  return JSON.parse(JSON.stringify(appData));
}

function showUndoForSnapshot(message, snapshot, extraRestoreFn = null) {
  showUndoToast(message, () => {
    appData = snapshot;
    if (typeof extraRestoreFn === 'function') {
      extraRestoreFn();
    }
    commit({ forceSyncInputs: true });
  });
}

function renderAllViews(options = {}) {
  renderApp(appData, { ...options, shiftUiState, expenseUiState });
}

function ensureValidSelectedDate() {
  const month = appData.profiles.student.shiftMonth;
  if (!shiftUiState.selectedDate || !shiftUiState.selectedDate.startsWith(`${month}-`)) {
    shiftUiState.selectedDate = getDefaultSelectedDateForMonth(month);
  }
}

function commit(options = {}) {
  ensureValidSelectedDate();
  saveAppData(appData);
  renderAllViews(options);
}

function bindLiveInputs(ids, handler) {
  ids.forEach((id) => {
    const el = byId(id);
    if (!el) return;
    el.addEventListener('input', () => handler(false));
    el.addEventListener('change', () => handler(true));
  });
}

/**
 * 変動費を1件追加する共通処理（ホームのクイックメモ・出費管理タブの両方から利用）。
 */
function addVarExpenseEntry(catSelectId, amountInputId, memoInputId = null, dateInputId = null) {
  const catEl = byId(catSelectId);
  const amountEl = byId(amountInputId);
  const memoEl = memoInputId ? byId(memoInputId) : null;
  const dateEl = dateInputId ? byId(dateInputId) : null;
  if (!catEl || !amountEl) return;

  const amount = Number(amountEl.value);
  if (!Number.isFinite(amount) || amount <= 0) return;

  const rawDate = dateEl ? dateEl.value.trim() : '';
  const date = isValidDateString(rawDate) ? rawDate : getTodayDateString();

  getActiveProfile(appData).varExpenses.push({
    id: generateId(),
    date,
    category: catEl.value,
    memo: memoEl ? memoEl.value.trim() : '',
    amount
  });

  if (memoEl) memoEl.value = '';
  amountEl.value = '';
  commit();
}

/**
 * リストコンテナ内のチェックボックスON/OFF（data-action / data-id）を共通で処理するヘルパー。
 */
function bindListToggle(listId, actionName, getListFn) {
  byId(listId)?.addEventListener('change', (event) => {
    const target = event.target.closest(`[data-action="${actionName}"]`);
    if (!target) return;
    const id = Number(target.dataset.id);
    const list = getListFn();
    const item = Array.isArray(list) ? list.find((entry) => entry.id === id) : null;
    if (!item) return;
    item.active = target.checked;
    commit();
  });
}

/**
 * 指定配列プロパティから ID 一致項目を除外し、削除できたかを返します。
 */
function removeItemById(owner, prop, id) {
  const list = owner?.[prop];
  if (!Array.isArray(list)) return false;
  const beforeLen = list.length;
  owner[prop] = list.filter((entry) => entry.id !== id);
  return owner[prop].length !== beforeLen;
}

/**
 * リストコンテナ内の削除ボタン（data-action / data-id）を共通で処理するヘルパー。
 */
function bindListDelete(listId, actionName, deleteFn, undoMessage = '') {
  byId(listId)?.addEventListener('click', (event) => {
    const btn = event.target.closest(`[data-action="${actionName}"]`);
    if (!btn) return;
    const snapshot = undoMessage ? cloneAppDataSnapshot() : null;
    const deleted = deleteFn(Number(btn.dataset.id));
    if (deleted === false) return;
    commit();
    if (snapshot && undoMessage) {
      showUndoForSnapshot(undoMessage, snapshot);
    }
  });
}

/** 学生モードのホーム設定を更新します */
function handleStudentSettingsUpdate(forceSyncInputs) {
  const stu = appData.profiles.student;
  stu.settings.savingsGoal = readNumberInput('input-stu-savings-goal', { min: 0, fallback: 0 });
  if (stu.settings.autoDaysLeft === false) {
    stu.settings.daysLeft = readNumberInput('input-stu-days-left', {
      min: 1,
      max: MAX_DAYS_IN_MONTH,
      fallback: 1
    });
  }
  commit({ forceSyncInputs });
}

/** 社会人モードのホーム設定を更新します */
function handleWorkerSettingsUpdate(forceSyncInputs) {
  const wk = appData.profiles.worker;
  if (wk.settings.autoDaysLeft === false) {
    wk.settings.daysLeft = readNumberInput('input-wk-days-left', {
      min: 1,
      max: MAX_DAYS_IN_MONTH,
      fallback: 1
    });
  }
  wk.settings.savingsGoal = readNumberInput('input-wk-savings-goal', { min: 0, fallback: 0 });
  wk.settings.investGoal = readNumberInput('input-invest-goal', { min: 0, fallback: 0 });
  wk.settings.creditPending = readNumberInput('input-credit-pending', { min: 0, fallback: 0 });
  commit({ forceSyncInputs });
}

/** 学生モードの収入・シフト計算単位・割増設定・扶養の壁設定を更新します */
function handleStudentIncomeUpdate(forceSyncInputs) {
  const inc = appData.profiles.student.income;
  inc.wage = readNumberInput('inc-wage', { min: 0, fallback: 0 });
  inc.timeUnit = normalizeTimeUnit(
    readNumberInput('inc-time-unit', { min: 1, fallback: DEFAULT_SHIFT_TIME_UNIT })
  );
  const nightEl = byId('inc-night-bonus');
  const overtimeEl = byId('inc-overtime-bonus');
  if (nightEl) inc.enableNightBonus = Boolean(nightEl.checked);
  if (overtimeEl) inc.enableOvertimeBonus = Boolean(overtimeEl.checked);

  inc.allowance = readNumberInput('inc-allowance', { min: 0, fallback: 0 });
  inc.other = readNumberInput('inc-other', { min: 0, fallback: 0 });
  inc.wallLimit = readNumberInput('wall-limit', { min: 1, fallback: DEFAULT_WALL_LIMIT });
  if (!inc.autoSyncYtdFromCalendar) {
    inc.ytdIncome = readNumberInput('ytd-income', { min: 0, fallback: 0 });
  }
  commit({ forceSyncInputs });
}

/** 社会人モードの給与・控除・副業設定を更新します */
function handleWorkerIncomeUpdate(forceSyncInputs) {
  const wkInc = appData.profiles.worker.workerIncome;
  wkInc.grossSalary = readNumberInput('wk-gross-salary', { min: 0, fallback: 0 });
  wkInc.overtimePay = readNumberInput('wk-overtime-pay', { min: 0, fallback: 0 });
  wkInc.deductionRate = readNumberInput('wk-deduction-rate', {
    min: 0,
    max: 100,
    fallback: DEFAULT_WORKER_DEDUCTION_RATE
  });
  wkInc.otherNetIncome = readNumberInput('wk-other-net', { min: 0, fallback: 0 });
  wkInc.annualGross = readNumberInput('wk-annual-gross', { min: 0, fallback: 0 });
  wkInc.furusatoDonated = readNumberInput('wk-furusato-donated', { min: 0, fallback: 0 });
  wkInc.ytdSideProfit = readNumberInput('wk-ytd-side-profit', { min: 0, fallback: 0 });

  const simTypeEl = byId('wk-sim-type');
  if (simTypeEl) {
    wkInc.simType = simTypeEl.value === 'sidejob' ? 'sidejob' : 'furusato';
  }
  const familyEl = byId('wk-family-type');
  if (familyEl) {
    wkInc.familyType = familyEl.value;
  }

  commit({ forceSyncInputs });
}

/**
 * 設定モーダル（モード切替カード・案内表示トグル）および
 * モード別の説明ページモーダルの操作をまとめて登録します。
 */
function bindSettingsAndGuideActions() {
  const closeSettings = () => setSettingsVisible(false, appData.mode);

  // ヘッダー「設定」ボタン
  byId('btn-open-settings')?.addEventListener('click', () => {
    closeOtherModals('settings-modal', appData.mode);
    setSettingsVisible(true, appData.mode);
  });

  // 設定モーダルを閉じる操作（×ボタン / 閉じるボタン / 外側の暗い背景クリック）
  byId('btn-close-settings')?.addEventListener('click', closeSettings);
  byId('btn-done-settings')?.addEventListener('click', closeSettings);
  bindModalBackdropClose('settings-modal', closeSettings);

  // 設定モーダル内のモードカード（学生モード / 社会人モード）クリック時の切り替え
  byId('mode-selector')?.addEventListener('click', (event) => {
    const card = event.target.closest('.mode-card[data-mode]');
    if (!card) return;

    const nextMode = normalizeMode(card.dataset.mode);
    if (appData.mode === nextMode) {
      closeSettings();
      return;
    }

    // モードを切り替えてデータを保存・画面を再描画し、設定モーダルを閉じる
    appData.mode = nextMode;
    commit({ forceSyncInputs: true });
    setSettingsVisible(false, nextMode);

    // 切り替えたモードの案内ページが非表示設定でなければ、専用の説明ページを開く
    if (!isGuideDismissed(nextMode)) {
      setGuideVisible(true, nextMode);
    }
  });

  // 設定モーダル内「起動・切替時に説明ページを表示」チェックボックス
  byId('toggle-mode-guide')?.addEventListener('change', (event) => {
    setGuideDismissed(appData.mode, !event.target.checked);
  });

  // ヘッダー「使い方」ボタン：現在モードの説明ページを開閉する
  byId('btn-toggle-guide')?.addEventListener('click', () => {
    closeOtherModals('usage-guide', appData.mode);
    setGuideVisible(!isGuideOpen(), appData.mode);
  });

  // 説明ページを閉じる操作（×ボタン / 外側の暗い背景 / 確認しました）
  const hideGuide = () => setGuideVisible(false, appData.mode);
  byId('btn-close-guide')?.addEventListener('click', hideGuide);
  bindModalBackdropClose('usage-guide', hideGuide);
  byId('btn-confirm-guide')?.addEventListener('click', hideGuide);

  // 説明ページ「次回から表示しない」：現在モードの案内だけを次回以降スキップする
  byId('btn-dont-show-guide')?.addEventListener('click', () => {
    setGuideDismissed(appData.mode, true);
    hideGuide();
  });

  // Escape キーで開いているモーダルを閉じる
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (isEditModalOpen()) {
      closeEditModal();
    } else if (isDaySheetOpen()) {
      setDaySheetVisible(false);
    } else if (isShiftToolsOpen()) {
      setShiftToolsVisible(false);
    } else if (isAuthModalOpen()) {
      setAuthModalVisible(false);
    } else if (isInstallModalOpen()) {
      setInstallModalVisible(false);
    } else if (isGuideOpen()) {
      setGuideVisible(false, appData.mode);
    } else if (isSettingsOpen()) {
      closeSettings();
    }
  });
}

/**
 * 設定モーダル内のダークモード切替と、OSテーマ（端末連動）変更への追従を登録します。
 */
function bindThemeActions() {
  applyTheme(loadThemePreference());

  byId('theme-selector')?.addEventListener('click', (event) => {
    const btn = event.target.closest('.theme-btn[data-theme]');
    if (!btn) return;
    const nextTheme = Object.values(APP_THEMES).includes(btn.dataset.theme)
      ? btn.dataset.theme
      : APP_THEMES.LIGHT;

    saveThemePreference(nextTheme);
    applyTheme(nextTheme);
    renderThemeSelector(nextTheme);
  });

  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (loadThemePreference() === APP_THEMES.SYSTEM) {
      applyTheme(APP_THEMES.SYSTEM);
    }
  });
}

function bindTabEvents() {
  document.querySelector('.tab-bar-inner')?.addEventListener('click', (event) => {
    const btn = event.target.closest('.tab-btn[data-target]');
    if (!btn) return;
    switchTab(btn.dataset.target);
  });

  document.querySelectorAll('[data-switch-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchTab(btn.dataset.switchTab);
    });
  });

  setupSubTabs();

  const bindGoalBoxToggle = (btnId, bodyId) => {
    byId(btnId)?.addEventListener('click', () => {
      const btn = byId(btnId);
      const body = byId(bodyId);
      if (!btn || !body) return;
      const nextOpen = body.hidden;
      body.hidden = !nextOpen;
      btn.setAttribute('aria-expanded', String(nextOpen));
      btn.classList.toggle('is-open', nextOpen);
    });
  };
  bindGoalBoxToggle('btn-toggle-stu-goal-box', 'stu-goal-box-body');
  bindGoalBoxToggle('btn-toggle-wk-goal-box', 'wk-goal-box-body');
}

function bindSettingsInputs() {
  bindLiveInputs(['input-stu-savings-goal', 'input-stu-days-left'], handleStudentSettingsUpdate);

  byId('toggle-stu-auto-days')?.addEventListener('change', (event) => {
    const stu = appData.profiles.student;
    const isAuto = Boolean(event.target.checked);
    stu.settings.autoDaysLeft = isAuto;
    if (isAuto) {
      stu.settings.daysLeft = getRemainingDaysForCycle(0);
    }
    commit({ forceSyncInputs: true });
  });

  // 社会人モード：給料日を変えたら次の締めまでの残り日数を自動再計算する
  byId('select-payday')?.addEventListener('change', (event) => {
    const payday = readNumberInput('select-payday', { min: 0, max: MAX_DAYS_IN_MONTH, fallback: 0 });
    const wkSettings = appData.profiles.worker.settings;
    wkSettings.payday = Math.round(payday);
    wkSettings.daysLeft = getRemainingDaysForCycle(wkSettings.payday);
    event.target.blur();
    commit({ forceSyncInputs: true });
  });

  byId('toggle-wk-auto-days')?.addEventListener('change', (event) => {
    const wk = appData.profiles.worker;
    const isAuto = Boolean(event.target.checked);
    wk.settings.autoDaysLeft = isAuto;
    if (isAuto) {
      wk.settings.daysLeft = getRemainingDaysForCycle(wk.settings.payday);
    }
    commit({ forceSyncInputs: true });
  });

  bindLiveInputs(
    ['input-wk-days-left', 'input-wk-savings-goal', 'input-invest-goal', 'input-credit-pending'],
    handleWorkerSettingsUpdate
  );
}

function bindIncomeInputs() {
  bindLiveInputs(
    [
      'inc-wage',
      'inc-time-unit',
      'inc-night-bonus',
      'inc-overtime-bonus',
      'inc-allowance',
      'inc-other',
      'wall-limit',
      'ytd-income'
    ],
    handleStudentIncomeUpdate
  );

  // 扶養の壁：カレンダーの前月まで累計をワンタップ取り込み＆自動連動トグル
  byId('btn-sync-ytd-from-calendar')?.addEventListener('click', () => {
    const stu = appData.profiles.student;
    const prior = calcPriorYearShiftGross(stu);
    stu.income.ytdIncome = prior.priorGross;
    commit({ forceSyncInputs: true });
  });

  byId('toggle-auto-ytd-sync')?.addEventListener('change', (event) => {
    appData.profiles.student.income.autoSyncYtdFromCalendar = Boolean(event.target.checked);
    commit({ forceSyncInputs: true });
  });

  bindLiveInputs(
    [
      'wk-gross-salary',
      'wk-overtime-pay',
      'wk-deduction-rate',
      'wk-other-net',
      'wk-sim-type',
      'wk-annual-gross',
      'wk-family-type',
      'wk-furusato-donated',
      'wk-ytd-side-profit'
    ],
    handleWorkerIncomeUpdate
  );
}

function bindExpenseSections() {
  // 変動費フォームの日付欄に今日の日付を初期セット
  const newVarDateEl = byId('new-var-date');
  if (newVarDateEl && !newVarDateEl.value) {
    newVarDateEl.value = getTodayDateString();
  }

  // クイック出費メモ（メモ・金額チップ・最近の出費ワンタップ）
  byId('quick-expense-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    addVarExpenseEntry('quick-cat', 'quick-amount', 'quick-memo');
  });

  byId('quick-amount-chips')?.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-quick-add]');
    const amountEl = byId('quick-amount');
    if (!chip || !amountEl) return;

    const action = chip.dataset.quickAdd;
    if (action === 'clear') {
      amountEl.value = '';
      amountEl.focus();
      return;
    }

    const delta = Number(action);
    if (!Number.isFinite(delta) || delta <= 0) return;
    const current = Math.max(0, Number(amountEl.value) || 0);
    amountEl.value = String(current + delta);
  });

  byId('quick-recent-chips')?.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-recent-amount]');
    if (!chip) return;
    const amount = Math.round(Number(chip.dataset.recentAmount) || 0);
    if (amount <= 0) return;

    getActiveProfile(appData).varExpenses.push({
      id: generateId(),
      date: getTodayDateString(),
      category: String(chip.dataset.recentCat || 'その他'),
      memo: String(chip.dataset.recentMemo || ''),
      amount
    });
    commit();
  });

  // 固定費の追加・ON/OFF切替・編集・削除
  byId('fixed-expense-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const nameEl = byId('new-fixed-name');
    const amountEl = byId('new-fixed-amount');
    if (!nameEl || !amountEl) return;

    const name = nameEl.value.trim();
    const amount = Number(amountEl.value);
    if (!name || !Number.isFinite(amount) || amount <= 0) return;

    getActiveProfile(appData).fixedExpenses.push({
      id: generateId(),
      name,
      amount,
      active: true
    });
    nameEl.value = '';
    amountEl.value = '';
    commit();
  });

  bindListToggle('fixed-list', 'toggle-fixed', () => getActiveProfile(appData).fixedExpenses);
  byId('fixed-list')?.addEventListener('click', (event) => {
    const editBtn = event.target.closest('[data-action="edit-fixed"]');
    if (!editBtn) return;
    openEditModal(appData, 'fixed', Number(editBtn.dataset.id));
  });
  bindListDelete(
    'fixed-list',
    'delete-fixed',
    (id) => removeItemById(getActiveProfile(appData), 'fixedExpenses', id),
    '固定費を1件削除しました'
  );

  // 支出カレンダー（ノーマネーデー・月移動・スワイプ切替・日付絞り込み）
  const moveExpenseMonth = (nextYm, direction = null) => {
    expenseUiState.month = nextYm;
    if (expenseUiState.selectedDate && !expenseUiState.selectedDate.startsWith(`${nextYm}-`)) {
      expenseUiState.selectedDate = '';
    }
    renderAllViews();
    triggerCalendarSlideAnimation(byId('expense-calendar-grid'), direction);
  };

  byId('btn-exp-cal-prev')?.addEventListener('click', () => {
    moveExpenseMonth(shiftYearMonth(expenseUiState.month, -1), 'prev');
  });
  byId('btn-exp-cal-next')?.addEventListener('click', () => {
    moveExpenseMonth(shiftYearMonth(expenseUiState.month, 1), 'next');
  });
  byId('btn-exp-cal-today')?.addEventListener('click', () => {
    const prevYm = expenseUiState.month;
    const todayYm = getCurrentYearMonth();
    expenseUiState.selectedDate = '';
    moveExpenseMonth(todayYm, getMonthMoveDirection(prevYm, todayYm));
  });

  bindHorizontalSwipe(byId('expense-calendar-grid'), {
    onSwipeLeft: () => moveExpenseMonth(shiftYearMonth(expenseUiState.month, 1), 'next'),
    onSwipeRight: () => moveExpenseMonth(shiftYearMonth(expenseUiState.month, -1), 'prev')
  });

  byId('expense-calendar-grid')?.addEventListener('click', (event) => {
    const cell = event.target.closest('.exp-cal-cell[data-date]');
    if (!cell) return;
    const dateStr = cell.dataset.date;
    if (!isValidDateString(dateStr)) return;

    if (expenseUiState.selectedDate === dateStr) {
      expenseUiState.selectedDate = '';
    } else {
      expenseUiState.selectedDate = dateStr;
      const dateInput = byId('new-var-date');
      if (dateInput) dateInput.value = dateStr;
    }
    renderAllViews();
  });

  byId('btn-exp-filter-clear')?.addEventListener('click', () => {
    expenseUiState.selectedDate = '';
    renderAllViews();
  });

  byId('btn-exp-goto-var')?.addEventListener('click', () => {
    switchSubTab('expense', 'exp-pane-var');
  });

  // カスタムカテゴリ＆月予算管理
  byId('btn-toggle-cat-manager')?.addEventListener('click', () => {
    expenseUiState.isCatManagerOpen = !expenseUiState.isCatManagerOpen;
    renderAllViews();
  });

  const handleAddCategory = () => {
    const inputEl = byId('cat-new-name');
    if (!inputEl) return;
    const name = inputEl.value.trim().slice(0, 20);
    if (!name) return;

    const profile = getActiveProfile(appData);
    const normalized = normalizeProfileCategories(profile, appData.mode);
    if (normalized.categories.includes(name) || normalized.categories.length >= 20) {
      inputEl.value = '';
      return;
    }

    const otherIdx = normalized.categories.indexOf('その他');
    if (otherIdx >= 0) {
      normalized.categories.splice(otherIdx, 0, name);
    } else {
      normalized.categories.push(name);
    }
    profile.categories = normalized.categories;
    profile.categoryBudgets = normalized.categoryBudgets;
    inputEl.value = '';
    commit({ forceSyncInputs: true });
  };

  byId('btn-add-category')?.addEventListener('click', handleAddCategory);
  byId('cat-new-name')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleAddCategory();
    }
  });

  const handleCatBudgetChange = (event, forceSyncInputs) => {
    const inputEl = event.target.closest('.cat-budget-input[data-action="cat-budget"]');
    if (!inputEl) return;
    const cat = inputEl.dataset.cat;
    if (!cat) return;

    const profile = getActiveProfile(appData);
    if (!profile.categoryBudgets || typeof profile.categoryBudgets !== 'object') {
      profile.categoryBudgets = {};
    }
    const rawVal = Number(inputEl.value);
    if (Number.isFinite(rawVal) && rawVal > 0) {
      profile.categoryBudgets[cat] = Math.round(rawVal);
    } else {
      delete profile.categoryBudgets[cat];
    }
    commit({ forceSyncInputs });
  };

  byId('cat-budget-list')?.addEventListener('input', (event) => handleCatBudgetChange(event, false));
  byId('cat-budget-list')?.addEventListener('change', (event) => handleCatBudgetChange(event, true));

  byId('cat-budget-list')?.addEventListener('click', (event) => {
    const delBtn = event.target.closest('[data-action="delete-category"]');
    if (!delBtn) return;
    const cat = delBtn.dataset.cat;
    if (!cat || cat === 'その他') return;

    const profile = getActiveProfile(appData);
    const normalized = normalizeProfileCategories(profile, appData.mode);
    if (!normalized.categories.includes(cat)) return;

    const snapshot = cloneAppDataSnapshot();
    profile.categories = normalized.categories.filter((c) => c !== cat);
    profile.categoryBudgets = normalized.categoryBudgets;
    delete profile.categoryBudgets[cat];
    commit({ forceSyncInputs: true });
    showUndoForSnapshot(`カテゴリ「${cat}」を削除しました`, snapshot);
  });

  byId('btn-reset-categories')?.addEventListener('click', () => {
    const snapshot = cloneAppDataSnapshot();
    const profile = getActiveProfile(appData);
    profile.categories = [...getCategoriesForMode(appData.mode)];
    profile.categoryBudgets = {};
    commit({ forceSyncInputs: true });
    showUndoForSnapshot('カテゴリと月予算を初期値に戻しました', snapshot);
  });

  // 変動費の追加・編集・削除
  byId('var-expense-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    addVarExpenseEntry('new-var-cat', 'new-var-amount', 'new-var-memo', 'new-var-date');
  });

  byId('var-list')?.addEventListener('click', (event) => {
    const editBtn = event.target.closest('[data-action="edit-var"]');
    if (!editBtn) return;
    openEditModal(appData, 'var', Number(editBtn.dataset.id));
  });

  bindListDelete(
    'var-list',
    'delete-var',
    (id) => removeItemById(getActiveProfile(appData), 'varExpenses', id),
    '変動費を1件削除しました'
  );
}

function pushCurrentMonthHistorySnapshot(profile) {
  const metrics = calcMetrics(appData);
  const now = new Date();
  const monthLabel = `${now.getFullYear()}年${now.getMonth() + 1}月`;
  const modeLabel = appData.mode === APP_MODES.WORKER ? '社会人' : '学生';
  const totalExpense = metrics.fixedTotal + metrics.varTotal;
  const savedAmount = metrics.totalIncome - totalExpense;

  profile.history.unshift({
    id: generateId(),
    monthLabel,
    modeLabel,
    totalIncome: metrics.totalIncome,
    totalExpense,
    savedAmount
  });
  profile.history = profile.history.slice(0, MAX_HISTORY_ITEMS);
}

function bindHistorySection() {
  byId('btn-record-history')?.addEventListener('click', () => {
    pushCurrentMonthHistorySnapshot(getActiveProfile(appData));
    commit();
  });

  byId('btn-start-new-month')?.addEventListener('click', () => {
    if (!window.confirm('今月の収支を履歴に保存し、変動費をリセットして新しい月を始めますか？')) {
      return;
    }

    const snapshot = cloneAppDataSnapshot();
    const prevExpenseUi = { ...expenseUiState };
    const prevSelectedShiftDate = shiftUiState.selectedDate;

    const profile = getActiveProfile(appData);
    pushCurrentMonthHistorySnapshot(profile);
    profile.varExpenses = [];

    const currentYm = getCurrentYearMonth();
    appData.profiles.student.shiftMonth = currentYm;
    shiftUiState.selectedDate = getDefaultSelectedDateForMonth(currentYm);
    expenseUiState.month = currentYm;
    expenseUiState.selectedDate = '';

    commit({ forceSyncInputs: true });
    showUndoForSnapshot('新しい月を開始しました（先月分を履歴に保存）', snapshot, () => {
      expenseUiState.month = prevExpenseUi.month;
      expenseUiState.selectedDate = prevExpenseUi.selectedDate;
      shiftUiState.selectedDate = prevSelectedShiftDate;
    });
  });

  bindListDelete(
    'history-list',
    'delete-history',
    (id) => removeItemById(getActiveProfile(appData), 'history', id),
    '月次履歴を1件削除しました'
  );
}

function bindFormulaActions() {
  byId('var-chips')?.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-var]');
    if (!chip) return;
    insertVariableAtCursor(byId('formula-expr'), chip.dataset.var);
  });

  byId('formula-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const nameEl = byId('formula-name');
    const unitEl = byId('formula-unit');
    const exprEl = byId('formula-expr');
    if (!nameEl || !unitEl || !exprEl) return;

    const name = nameEl.value.trim();
    const expr = exprEl.value.trim();
    if (!name || !expr) return;

    getActiveProfile(appData).formulas.push({
      id: generateId(),
      name,
      unit: unitEl.value.trim(),
      expr
    });
    nameEl.value = '';
    unitEl.value = '';
    exprEl.value = '';
    commit();
    switchSubTab('formula', 'formula-pane-list');
  });

  byId('btn-add-mode-presets')?.addEventListener('click', () => {
    const profile = getActiveProfile(appData);
    const presets = getFormulaPresetsForMode(appData.mode);
    let added = 0;

    presets.forEach((preset) => {
      const exists = profile.formulas.some((entry) => entry.expr === preset.expr);
      if (!exists) {
        profile.formulas.push({
          id: generateId(),
          ...preset
        });
        added += 1;
      }
    });
    if (added > 0) {
      commit();
    }
  });

  bindListDelete(
    'formula-list',
    'delete-formula',
    (id) => removeItemById(getActiveProfile(appData), 'formulas', id),
    '計算式を1件削除しました'
  );
}

function bindBackupAndResetActions() {
  byId('btn-export-json')?.addEventListener('click', () => {
    const jsonStr = serializeBackupData(appData);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const dateStamp = new Date().toISOString().slice(0, 10);
    triggerBlobDownload(blob, `campus-wallet-backup-${dateStamp}.json`);

    showBackupFeedback('学生・社会人両方のバックアップ（JSON）を書き出しました。');
  });

  byId('btn-export-expense-csv')?.addEventListener('click', () => {
    const profile = getActiveProfile(appData);
    const modeLabel = appData.mode === APP_MODES.WORKER ? 'worker' : 'student';
    const count = exportVarExpensesCsv(profile.varExpenses, modeLabel);
    showBackupFeedback(`変動費明細（${count}件）をCSVで書き出しました。`);
  });

  byId('btn-export-shift-csv')?.addEventListener('click', () => {
    const count = exportStudentShiftsCsv(appData.profiles.student);
    showBackupFeedback(`表示中の月のシフト明細（${count}件）をCSVで書き出しました。`);
  });

  const fileInput = byId('input-import-file');
  byId('btn-import-json')?.addEventListener('click', () => {
    if (!fileInput) return;
    fileInput.value = '';
    fileInput.click();
  });

  fileInput?.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      appData = parseBackupJson(text);
      shiftUiState.activeStamp = 'select';
      expenseUiState.selectedDate = '';
      commit({ forceSyncInputs: true });
      showBackupFeedback('バックアップからデータを復元しました。');
    } catch (err) {
      showBackupFeedback(err.message || 'バックアップの復元に失敗しました。', true);
    }
  });

  const resetCurrentProfile = (buildProfileFn, confirmSuffix, undoMessage) => {
    const modeName = appData.mode === APP_MODES.WORKER ? '社会人モード' : '学生モード';
    if (!window.confirm(`${modeName}${confirmSuffix}`)) return;
    const snapshot = cloneAppDataSnapshot();
    const prevStamp = shiftUiState.activeStamp;
    appData.profiles[appData.mode] = buildProfileFn(appData.mode);
    shiftUiState.activeStamp = 'select';
    expenseUiState.selectedDate = '';
    commit({ forceSyncInputs: true });
    showBackupFeedback('');
    showUndoForSnapshot(`${modeName}${undoMessage}`, snapshot, () => {
      shiftUiState.activeStamp = prevStamp;
    });
  };

  byId('btn-reset-sample')?.addEventListener('click', () => {
    resetCurrentProfile(createDefaultProfile, 'のデータだけを初期サンプルに戻しますか？', 'を初期サンプルに戻しました');
  });

  byId('btn-clear-all')?.addEventListener('click', () => {
    resetCurrentProfile(createEmptyProfile, 'のデータだけをゼロにリセットしますか？', 'のデータをリセットしました');
  });
}

function init() {
  const pwaState = setupPWA();
  setupUndoToast();
  setupAuth({
    getCurrentMode: () => appData.mode,
    onAccountChange: () => {
      appData = loadAppData();
      shiftUiState.activeStamp = 'select';
      expenseUiState.selectedDate = '';
      ensureValidSelectedDate();
      renderAllViews({ forceSyncInputs: true });
    }
  });
  initTimeSelectGroup('shift-start', '17:00');
  initTimeSelectGroup('shift-end', '21:30');
  initTimeSelectGroup('edit-tpl-start', '17:00');
  initTimeSelectGroup('edit-tpl-end', '21:30');
  bindThemeActions();
  bindSettingsAndGuideActions();
  bindEditModalActions(() => appData, () => commit());
  bindTabEvents();
  bindSettingsInputs();
  bindIncomeInputs();
  setupShiftActions({
    getAppData: () => appData,
    shiftUiState,
    commit,
    renderAllViews,
    cloneAppDataSnapshot,
    showUndoForSnapshot,
    ensureValidSelectedDate,
    bindListToggle,
    bindListDelete,
    removeItemById
  });
  bindExpenseSections();
  bindHistorySection();
  bindFormulaActions();
  bindBackupAndResetActions();

  ensureValidSelectedDate();
  renderAllViews({ forceSyncInputs: true });

  // 現在のモードの説明ページが非表示でなければ初回案内を表示する（?install=1 表示時は除外）
  if (!pwaState?.openedInstallFromQuery && !isGuideDismissed(appData.mode)) {
    setGuideVisible(true, appData.mode);
  }
}

init();

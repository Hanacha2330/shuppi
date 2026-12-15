/**
 * ============================================================
 * shiftController.js ― 学生モードのシフト操作イベント管理
 * ============================================================
 * 月移動・スワイプ切替・表示形式トグル（カレンダー／リスト）・スタンプ連続入力・
 * 日別シート・曜日一括登録・シフト表コピー・テンプレート／手当差し引き操作をまとめます。
 */

import {
  SHIFT_DEDUCTION_TYPES,
  SHIFT_ADJUSTMENT_SIGNS,
  WEEKDAY_LABELS_JA,
  getCurrentYearMonth
} from './constants.js?v=27';
import {
  generateId,
  upsertShiftTemplate
} from './storage.js?v=27';
import {
  normalizeShiftColor,
  normalizeHourlyWage,
  parseTimeToMinutes,
  parseYearMonth,
  formatYearMonth,
  shiftYearMonth,
  isValidDateString,
  getDefaultSelectedDateForMonth,
  getMonthMoveDirection,
  matchesShiftTemplate,
  sortCalendarShifts,
  calcStudentShiftSummary
} from './shiftCalculator.js?v=27';
import {
  closeOtherModals,
  bindModalBackdropClose,
  setDaySheetVisible,
  setShiftToolsVisible
} from './modals.js?v=27';
import { openEditModal } from './editModal.js?v=27';
import {
  byId,
  readNumberInput,
  setStatusMessage,
  bindHorizontalSwipe,
  triggerCalendarSlideAnimation,
  copyTextToClipboard
} from './domUtils.js?v=27';

function appendCalendarShift(stu, draft, dateStr, templateId = null) {
  stu.calendarShifts.push({
    id: generateId(),
    date: dateStr,
    templateId,
    label: draft.label,
    startTime: draft.startTime,
    endTime: draft.endTime,
    breakMinutes: draft.breakMinutes,
    hourlyWage: draft.hourlyWage ?? null,
    color: draft.color
  });
  sortCalendarShifts(stu.calendarShifts);
}

function readShiftDraftFromForm() {
  const labelEl = byId('shift-label');
  const colorEl = byId('shift-color');
  const startEl = byId('shift-start');
  const endEl = byId('shift-end');
  const wageEl = byId('shift-custom-wage');
  if (!startEl || !endEl) return null;

  const startTime = startEl.value.trim();
  const endTime = endEl.value.trim();
  const startMin = parseTimeToMinutes(startTime);
  const endMin = parseTimeToMinutes(endTime);
  if (startMin === null || endMin === null || startMin === endMin) return null;

  return {
    label: labelEl?.value.trim() || 'シフト',
    color: normalizeShiftColor(colorEl?.value),
    startTime,
    endTime,
    breakMinutes: Math.round(readNumberInput('shift-break', { min: 0, max: 720, fallback: 0 })),
    hourlyWage: normalizeHourlyWage(wageEl?.value)
  };
}

function resetNewShiftForm(shiftUiState) {
  const labelEl = byId('shift-label');
  const breakEl = byId('shift-break');
  const wageEl = byId('shift-custom-wage');
  if (labelEl) labelEl.value = '';
  if (breakEl) breakEl.value = '0';
  if (wageEl) wageEl.value = '';
  shiftUiState.isNewShiftFormOpen = false;
}

function formatMonthlyShiftText(stu) {
  const summary = calcStudentShiftSummary(stu);
  if (summary.monthShiftDetails.length === 0) return '';

  const { year, month } = parseYearMonth(summary.shiftMonth);
  const lines = summary.monthShiftDetails.map((s) => {
    const [, m, d] = s.date.split('-').map(Number);
    const weekday = new Date(year, m - 1, d).getDay();
    const wdLabel = WEEKDAY_LABELS_JA[weekday] || '';
    return `${m}/${d}(${wdLabel}) ${s.startTime}〜${s.endTime} ${s.label}`;
  });

  return [
    `【${year}年${month}月 シフト予定】`,
    ...lines,
    `合計：${summary.activeShiftDays}日 / ${summary.totalHours}時間`
  ].join('\n');
}

/**
 * 学生モードのシフト操作（カレンダー／リスト切替・スワイプ・スタンプ・日別シート・
 * 曜日一括登録・コピー・テンプレート作成・手当/差し引き）をまとめて登録します。
 *
 * @param {object} ctx
 */
export function setupShiftActions(ctx) {
  const {
    getAppData,
    shiftUiState,
    commit,
    renderAllViews,
    cloneAppDataSnapshot,
    showUndoForSnapshot,
    ensureValidSelectedDate,
    bindListToggle,
    bindListDelete,
    removeItemById
  } = ctx;

  const stuProfile = () => getAppData().profiles.student;

  const toggleTemplateOnDate = (dateStr, tpl) => {
    const stu = stuProfile();
    const alreadyExists = stu.calendarShifts.some((s) => s.date === dateStr && matchesShiftTemplate(s, tpl));
    if (alreadyExists) {
      stu.calendarShifts = stu.calendarShifts.filter((s) => !(s.date === dateStr && matchesShiftTemplate(s, tpl)));
    } else {
      appendCalendarShift(stu, tpl, dateStr, tpl.id);
    }
    commit();
  };

  const eraseShiftsOnDate = (stu, dateStr) => {
    if (stu.calendarShifts.length === 0) return false;
    const snapshot = cloneAppDataSnapshot();
    const beforeCount = stu.calendarShifts.length;
    stu.calendarShifts = stu.calendarShifts.filter((s) => s.date !== dateStr);
    if (stu.calendarShifts.length === beforeCount) return false;
    commit();
    showUndoForSnapshot(`${dateStr} のシフトを消去しました`, snapshot);
    return true;
  };

  const applyStampOnDate = (stu, dateStr, stamp) => {
    if (!stamp.startsWith('tpl:')) return false;
    const tplId = Number(stamp.slice(4));
    const tpl = stu.shiftTemplates.find((t) => t.id === tplId);
    if (!tpl) {
      shiftUiState.activeStamp = 'select';
      return false;
    }
    toggleTemplateOnDate(dateStr, tpl);
    return true;
  };

  const moveMonth = (nextYm, direction = null, targetDate = null) => {
    stuProfile().shiftMonth = nextYm;
    shiftUiState.selectedDate = (
      typeof targetDate === 'string'
      && targetDate.startsWith(`${nextYm}-`)
      && isValidDateString(targetDate)
    )
      ? targetDate
      : getDefaultSelectedDateForMonth(nextYm);
    commit();
    triggerCalendarSlideAnimation(byId('shift-calendar-grid'), direction);
  };

  byId('btn-cal-prev')?.addEventListener('click', () => {
    moveMonth(shiftYearMonth(stuProfile().shiftMonth, -1), 'prev');
  });
  byId('btn-cal-next')?.addEventListener('click', () => {
    moveMonth(shiftYearMonth(stuProfile().shiftMonth, 1), 'next');
  });
  byId('btn-cal-today')?.addEventListener('click', () => {
    const prevYm = stuProfile().shiftMonth;
    const todayYm = getCurrentYearMonth();
    moveMonth(todayYm, getMonthMoveDirection(prevYm, todayYm));
  });

  bindHorizontalSwipe(byId('shift-calendar-wrap'), {
    onSwipeLeft: () => moveMonth(shiftYearMonth(stuProfile().shiftMonth, 1), 'next'),
    onSwipeRight: () => moveMonth(shiftYearMonth(stuProfile().shiftMonth, -1), 'prev')
  });

  byId('btn-toggle-shift-view')?.addEventListener('click', () => {
    shiftUiState.viewMode = shiftUiState.viewMode === 'list' ? 'calendar' : 'list';
    renderAllViews();
  });

  byId('btn-toggle-stamp-bar')?.addEventListener('click', () => {
    shiftUiState.isStampBarOpen = !shiftUiState.isStampBarOpen;
    if (!shiftUiState.isStampBarOpen) {
      shiftUiState.activeStamp = 'select';
    }
    renderAllViews();
  });

  const closeShiftTools = () => setShiftToolsVisible(false);
  byId('btn-open-shift-tools')?.addEventListener('click', () => {
    closeOtherModals('shift-tools-modal', getAppData().mode);
    setShiftToolsVisible(true);
  });
  byId('btn-close-shift-tools')?.addEventListener('click', closeShiftTools);
  byId('btn-done-shift-tools')?.addEventListener('click', closeShiftTools);
  bindModalBackdropClose('shift-tools-modal', closeShiftTools);

  byId('shift-stamp-bar')?.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-stamp]');
    if (!chip) return;
    shiftUiState.activeStamp = chip.dataset.stamp;
    renderAllViews();
  });

  byId('shift-calendar-grid')?.addEventListener('click', (event) => {
    const cell = event.target.closest('.cal-cell[data-date]');
    if (!cell) return;
    const dateStr = cell.dataset.date;
    if (!isValidDateString(dateStr)) return;

    const stu = stuProfile();
    const cellMonth = dateStr.slice(0, 7);
    const isOtherMonth = cell.dataset.otherMonth === '1' || cellMonth !== stu.shiftMonth;
    const prevSelectedDate = shiftUiState.selectedDate;
    const stamp = shiftUiState.activeStamp;

    if (isOtherMonth) {
      const direction = getMonthMoveDirection(stu.shiftMonth, cellMonth);
      stu.shiftMonth = cellMonth;
      shiftUiState.selectedDate = dateStr;

      if (stamp === 'erase') {
        if (!eraseShiftsOnDate(stu, dateStr)) commit();
        triggerCalendarSlideAnimation(byId('shift-calendar-grid'), direction);
        return;
      }
      if (!applyStampOnDate(stu, dateStr, stamp)) {
        commit();
      }
      triggerCalendarSlideAnimation(byId('shift-calendar-grid'), direction);
      return;
    }

    shiftUiState.selectedDate = dateStr;

    if (stamp === 'erase') {
      if (!eraseShiftsOnDate(stu, dateStr)) {
        renderAllViews();
      }
      return;
    }
    if (applyStampOnDate(stu, dateStr, stamp)) {
      return;
    }

    renderAllViews();
    if (dateStr === prevSelectedDate) {
      setDaySheetVisible(true);
    }
  });

  const openDaySheetForSelectedDate = () => {
    ensureValidSelectedDate();
    renderAllViews();
    setDaySheetVisible(true);
  };
  byId('btn-inline-add-shift')?.addEventListener('click', openDaySheetForSelectedDate);
  byId('btn-list-add-shift')?.addEventListener('click', openDaySheetForSelectedDate);
  byId('btn-close-day-sheet')?.addEventListener('click', () => {
    setDaySheetVisible(false);
  });
  bindModalBackdropClose('selected-day-modal', () => {
    setDaySheetVisible(false);
  });

  ['selected-day-list', 'shift-inline-day-list', 'shift-month-list'].forEach((listId) => {
    byId(listId)?.addEventListener('click', (event) => {
      const editBtn = event.target.closest('[data-action="edit-cal-shift"]');
      if (!editBtn) return;
      openEditModal(getAppData(), 'cal-shift', Number(editBtn.dataset.id));
    });

    bindListDelete(
      listId,
      'delete-cal-shift',
      (id) => removeItemById(stuProfile(), 'calendarShifts', id),
      'シフトを1件削除しました'
    );
  });

  byId('btn-copy-shift-text')?.addEventListener('click', async () => {
    const text = formatMonthlyShiftText(stuProfile());
    if (!text) {
      setStatusMessage('shift-copy-status', '表示中の月にコピーできるシフトがありません。', true);
      return;
    }
    const ok = await copyTextToClipboard(text);
    setStatusMessage(
      'shift-copy-status',
      ok ? '今月のシフト予定をクリップボードにコピーしました。' : 'コピーに失敗しました。',
      !ok
    );
  });

  byId('btn-toggle-bulk-shift')?.addEventListener('click', () => {
    shiftUiState.isBulkPanelOpen = !shiftUiState.isBulkPanelOpen;
    renderAllViews();
  });

  byId('bulk-weekday-picker')?.addEventListener('click', (event) => {
    const btn = event.target.closest('.weekday-btn[data-weekday]');
    if (!btn) return;
    const wd = Number(btn.dataset.weekday);
    if (shiftUiState.bulkWeekdays.has(wd)) {
      shiftUiState.bulkWeekdays.delete(wd);
    } else {
      shiftUiState.bulkWeekdays.add(wd);
    }
    renderAllViews();
  });

  byId('btn-apply-bulk-shift')?.addEventListener('click', () => {
    const stu = stuProfile();
    const tplId = Number(byId('bulk-shift-template')?.value);
    const tpl = stu.shiftTemplates.find((t) => t.id === tplId);
    if (!tpl) {
      setStatusMessage('shift-copy-status', '先にシフト内容を1つ以上保存してください。', true);
      return;
    }
    if (shiftUiState.bulkWeekdays.size === 0) {
      setStatusMessage('shift-copy-status', '登録する曜日を1つ以上選択してください。', true);
      return;
    }

    const { year, month } = parseYearMonth(stu.shiftMonth);
    const ymPrefix = formatYearMonth(year, month);
    const daysInMonth = new Date(year, month, 0).getDate();
    const snapshot = cloneAppDataSnapshot();
    let addedCount = 0;

    for (let day = 1; day <= daysInMonth; day += 1) {
      const weekday = new Date(year, month - 1, day).getDay();
      if (!shiftUiState.bulkWeekdays.has(weekday)) continue;
      const dateStr = `${ymPrefix}-${String(day).padStart(2, '0')}`;
      const alreadyExists = stu.calendarShifts.some((s) => s.date === dateStr && matchesShiftTemplate(s, tpl));
      if (alreadyExists) continue;
      appendCalendarShift(stu, tpl, dateStr, tpl.id);
      addedCount += 1;
    }

    if (addedCount === 0) {
      setStatusMessage('shift-copy-status', '選択した曜日にはすでに同じシフトが登録されています。');
      return;
    }

    commit();
    setStatusMessage('shift-copy-status', `${addedCount}日分のシフトを一括登録しました。`);
    showUndoForSnapshot(`${addedCount}日分のシフトを一括登録しました`, snapshot);
  });

  byId('saved-shift-templates')?.addEventListener('click', (event) => {
    const applyBtn = event.target.closest('[data-action="apply-template"]');
    if (applyBtn) {
      const tplId = Number(applyBtn.dataset.templateId);
      const tpl = stuProfile().shiftTemplates.find((t) => t.id === tplId);
      if (!tpl) return;
      ensureValidSelectedDate();
      toggleTemplateOnDate(shiftUiState.selectedDate, tpl);
      return;
    }

    const editBtn = event.target.closest('[data-action="edit-template"]');
    if (editBtn) {
      openEditModal(getAppData(), 'template', Number(editBtn.dataset.id));
      return;
    }

    const delBtn = event.target.closest('[data-action="delete-template"]');
    if (delBtn) {
      const id = Number(delBtn.dataset.id);
      const stu = stuProfile();
      const snapshot = cloneAppDataSnapshot();
      const prevStamp = shiftUiState.activeStamp;
      if (!removeItemById(stu, 'shiftTemplates', id)) return;
      if (shiftUiState.activeStamp === `tpl:${id}`) {
        shiftUiState.activeStamp = 'select';
      }
      commit();
      showUndoForSnapshot('保存済みシフトを削除しました', snapshot, () => {
        shiftUiState.activeStamp = prevStamp;
      });
    }
  });

  byId('btn-toggle-shift-form')?.addEventListener('click', () => {
    shiftUiState.isNewShiftFormOpen = !shiftUiState.isNewShiftFormOpen;
    renderAllViews();
  });

  byId('shift-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const draft = readShiftDraftFromForm();
    if (!draft) return;

    const stu = stuProfile();
    ensureValidSelectedDate();
    const shouldSaveTemplate = Boolean(byId('shift-save-template')?.checked);
    const savedTpl = shouldSaveTemplate ? upsertShiftTemplate(stu, draft) : null;

    appendCalendarShift(stu, draft, shiftUiState.selectedDate, savedTpl ? savedTpl.id : null);
    resetNewShiftForm(shiftUiState);
    commit();
  });

  byId('btn-save-template-only')?.addEventListener('click', () => {
    const draft = readShiftDraftFromForm();
    if (!draft) return;

    upsertShiftTemplate(stuProfile(), draft);
    resetNewShiftForm(shiftUiState);
    commit();
  });

  byId('shift-deduction-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const nameEl = byId('deduct-name');
    const signEl = byId('deduct-sign');
    const typeEl = byId('deduct-type');
    const amountEl = byId('deduct-amount');
    if (!nameEl || !typeEl || !amountEl) return;

    const name = nameEl.value.trim();
    const amount = Math.round(Number(amountEl.value));
    if (!name || !Number.isFinite(amount) || amount <= 0) return;

    const sign = signEl?.value === SHIFT_ADJUSTMENT_SIGNS.ALLOWANCE
      ? SHIFT_ADJUSTMENT_SIGNS.ALLOWANCE
      : SHIFT_ADJUSTMENT_SIGNS.DEDUCT;
    const type = typeEl.value === SHIFT_DEDUCTION_TYPES.PER_SHIFT
      ? SHIFT_DEDUCTION_TYPES.PER_SHIFT
      : SHIFT_DEDUCTION_TYPES.MONTHLY;

    stuProfile().shiftDeductions.push({
      id: generateId(),
      name,
      sign,
      type,
      amount,
      active: true
    });

    nameEl.value = '';
    amountEl.value = '';
    commit();
  });

  bindListToggle('shift-deduction-list', 'toggle-deduction', () => stuProfile().shiftDeductions);
  bindListDelete(
    'shift-deduction-list',
    'delete-deduction',
    (id) => removeItemById(stuProfile(), 'shiftDeductions', id),
    '手当・差し引き項目を削除しました'
  );
}

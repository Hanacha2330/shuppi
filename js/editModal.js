/**
 * ============================================================
 * editModal.js ― 固定費・変動費・シフトの共通編集モーダル制御
 * ============================================================
 * 一覧画面の「編集」ボタンから呼ばれ、1つの共通モーダル（#edit-modal）で
 * 項目の種別（fixed / var / template / cal-shift）に応じた入力欄を切り替えて保存します。
 */

import { getTodayDateString } from './constants.js?v=22';
import { getActiveProfile } from './storage.js?v=22';
import {
  normalizeShiftColor,
  normalizeHourlyWage,
  parseTimeToMinutes,
  isValidDateString,
  matchesShiftTemplate,
  sortCalendarShifts
} from './shiftCalculator.js?v=22';
import { setEditModalVisible, bindModalBackdropClose } from './modals.js?v=22';
import { byId, readNumberInput, setTimeSelectValue } from './domUtils.js?v=22';

/** 現在編集モーダルで開いている対象種別とID */
const editState = {
  type: null,
  id: null
};

/**
 * 共通編集モーダルを閉じ、編集対象状態をリセットします。
 */
export function closeEditModal() {
  editState.type = null;
  editState.id = null;
  setEditModalVisible(false);
}

/**
 * 固定費 / 変動費 / 保存済みシフト / カレンダー日別シフト の編集モーダルを開きます。
 *
 * @param {object} appData
 * @param {'fixed'|'var'|'template'|'cal-shift'} type
 * @param {number} id
 */
export function openEditModal(appData, type, id) {
  const profile = getActiveProfile(appData);
  const fixedBox = byId('edit-fields-fixed');
  const varBox = byId('edit-fields-var');
  const tplBox = byId('edit-fields-template');
  const syncRow = byId('edit-tpl-sync-row');
  const titleEl = byId('edit-modal-title');
  if (!fixedBox || !varBox || !tplBox) return;

  fixedBox.hidden = true;
  varBox.hidden = true;
  tplBox.hidden = true;
  if (syncRow) syncRow.hidden = false;

  if (type === 'fixed') {
    const item = profile.fixedExpenses.find((entry) => entry.id === id);
    if (!item) return;
    editState.type = 'fixed';
    editState.id = id;
    if (titleEl) titleEl.textContent = '固定費を編集';
    fixedBox.hidden = false;
    byId('edit-fixed-name').value = item.name;
    byId('edit-fixed-amount').value = String(item.amount);
    setEditModalVisible(true, 'edit-fixed-name');
    return;
  }

  if (type === 'var') {
    const item = profile.varExpenses.find((entry) => entry.id === id);
    if (!item) return;
    editState.type = 'var';
    editState.id = id;
    if (titleEl) titleEl.textContent = '変動費を編集';
    varBox.hidden = false;
    byId('edit-var-date').value = item.date || getTodayDateString();
    const catSelect = byId('edit-var-cat');
    if (catSelect) {
      const targetCat = String(item.category || 'その他');
      const hasOption = Array.from(catSelect.options).some((opt) => opt.value === targetCat);
      if (!hasOption) {
        const extraOpt = document.createElement('option');
        extraOpt.value = targetCat;
        extraOpt.textContent = targetCat;
        catSelect.appendChild(extraOpt);
      }
      catSelect.value = targetCat;
    }
    byId('edit-var-memo').value = item.memo || '';
    byId('edit-var-amount').value = String(item.amount);
    setEditModalVisible(true, 'edit-var-amount');
    return;
  }

  if (type === 'template') {
    const tpl = appData.profiles.student.shiftTemplates.find((entry) => entry.id === id);
    if (!tpl) return;
    editState.type = 'template';
    editState.id = id;
    if (titleEl) titleEl.textContent = '保存済みシフトを編集';
    tplBox.hidden = false;
    if (syncRow) syncRow.hidden = false;
    byId('edit-tpl-label').value = tpl.label;
    byId('edit-tpl-color').value = tpl.color;
    setTimeSelectValue('edit-tpl-start', tpl.startTime);
    setTimeSelectValue('edit-tpl-end', tpl.endTime);
    byId('edit-tpl-break').value = String(tpl.breakMinutes);
    byId('edit-tpl-wage').value = tpl.hourlyWage ? String(tpl.hourlyWage) : '';
    byId('edit-tpl-sync-month').checked = true;
    setEditModalVisible(true, 'edit-tpl-label');
    return;
  }

  if (type === 'cal-shift') {
    const calShift = appData.profiles.student.calendarShifts.find((entry) => entry.id === id);
    if (!calShift) return;
    editState.type = 'cal-shift';
    editState.id = id;
    if (titleEl) titleEl.textContent = 'この日のシフトを編集';
    tplBox.hidden = false;
    if (syncRow) syncRow.hidden = true;
    byId('edit-tpl-label').value = calShift.label;
    byId('edit-tpl-color').value = calShift.color;
    setTimeSelectValue('edit-tpl-start', calShift.startTime);
    setTimeSelectValue('edit-tpl-end', calShift.endTime);
    byId('edit-tpl-break').value = String(calShift.breakMinutes);
    byId('edit-tpl-wage').value = calShift.hourlyWage ? String(calShift.hourlyWage) : '';
    setEditModalVisible(true, 'edit-tpl-label');
  }
}

function saveFixedEdit(profile) {
  const item = profile.fixedExpenses.find((entry) => entry.id === editState.id);
  const name = byId('edit-fixed-name')?.value.trim();
  const amount = Number(byId('edit-fixed-amount')?.value);
  if (!item || !name || !Number.isFinite(amount) || amount <= 0) return false;

  item.name = name;
  item.amount = Math.round(amount);
  return true;
}

function saveVarEdit(profile) {
  const item = profile.varExpenses.find((entry) => entry.id === editState.id);
  const rawDate = byId('edit-var-date')?.value.trim();
  const cat = byId('edit-var-cat')?.value;
  const memo = byId('edit-var-memo')?.value.trim() || '';
  const amount = Number(byId('edit-var-amount')?.value);
  if (!item || !Number.isFinite(amount) || amount <= 0) return false;

  item.date = isValidDateString(rawDate) ? rawDate : '';
  if (cat) item.category = cat;
  item.memo = memo;
  item.amount = Math.round(amount);
  return true;
}

function saveTemplateEdit(appData) {
  const stu = appData.profiles.student;
  const tpl = stu.shiftTemplates.find((entry) => entry.id === editState.id);
  if (!tpl) return false;

  const label = byId('edit-tpl-label')?.value.trim() || 'シフト';
  const color = normalizeShiftColor(byId('edit-tpl-color')?.value);
  const startTime = byId('edit-tpl-start')?.value.trim();
  const endTime = byId('edit-tpl-end')?.value.trim();
  const startMin = parseTimeToMinutes(startTime);
  const endMin = parseTimeToMinutes(endTime);
  if (startMin === null || endMin === null || startMin === endMin) return false;

  const breakMinutes = Math.round(readNumberInput('edit-tpl-break', { min: 0, max: 720, fallback: 0 }));
  const hourlyWage = normalizeHourlyWage(byId('edit-tpl-wage')?.value);
  const shouldSyncMonth = Boolean(byId('edit-tpl-sync-month')?.checked);
  const prevSnapshot = { ...tpl };

  tpl.label = label;
  tpl.color = color;
  tpl.startTime = startTime;
  tpl.endTime = endTime;
  tpl.breakMinutes = breakMinutes;
  tpl.hourlyWage = hourlyWage;

  if (shouldSyncMonth) {
    const monthPrefix = `${stu.shiftMonth}-`;
    stu.calendarShifts.forEach((calShift) => {
      if (calShift.date.startsWith(monthPrefix) && matchesShiftTemplate(calShift, prevSnapshot)) {
        calShift.templateId = tpl.id;
        calShift.label = tpl.label;
        calShift.color = tpl.color;
        calShift.startTime = tpl.startTime;
        calShift.endTime = tpl.endTime;
        calShift.breakMinutes = tpl.breakMinutes;
        calShift.hourlyWage = tpl.hourlyWage;
      }
    });
  }
  return true;
}

function saveCalShiftEdit(appData) {
  const stu = appData.profiles.student;
  const calShift = stu.calendarShifts.find((entry) => entry.id === editState.id);
  if (!calShift) return false;

  const label = byId('edit-tpl-label')?.value.trim() || 'シフト';
  const color = normalizeShiftColor(byId('edit-tpl-color')?.value);
  const startTime = byId('edit-tpl-start')?.value.trim();
  const endTime = byId('edit-tpl-end')?.value.trim();
  const startMin = parseTimeToMinutes(startTime);
  const endMin = parseTimeToMinutes(endTime);
  if (startMin === null || endMin === null || startMin === endMin) return false;

  calShift.label = label;
  calShift.color = color;
  calShift.startTime = startTime;
  calShift.endTime = endTime;
  calShift.breakMinutes = Math.round(readNumberInput('edit-tpl-break', { min: 0, max: 720, fallback: 0 }));
  calShift.hourlyWage = normalizeHourlyWage(byId('edit-tpl-wage')?.value);
  sortCalendarShifts(stu.calendarShifts);
  return true;
}

/**
 * 共通編集モーダルの保存・キャンセル・閉じるイベントを登録します。
 *
 * @param {() => object} getAppData
 * @param {() => void} onCommit
 */
export function bindEditModalActions(getAppData, onCommit) {
  byId('btn-close-edit')?.addEventListener('click', closeEditModal);
  byId('btn-cancel-edit')?.addEventListener('click', closeEditModal);
  bindModalBackdropClose('edit-modal', closeEditModal);

  byId('edit-item-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const appData = getAppData();
    const profile = getActiveProfile(appData);

    let saved = false;
    if (editState.type === 'fixed') {
      saved = saveFixedEdit(profile);
    } else if (editState.type === 'var') {
      saved = saveVarEdit(profile);
    } else if (editState.type === 'template') {
      saved = saveTemplateEdit(appData);
    } else if (editState.type === 'cal-shift') {
      saved = saveCalShiftEdit(appData);
    }

    if (saved) {
      closeEditModal();
      onCommit();
    }
  });
}

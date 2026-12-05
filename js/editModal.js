/**
 * ============================================================
 * editModal.js ― 固定費・変動費・保存済みシフトの共通編集モーダル制御
 * ============================================================
 * 一覧画面の「編集」ボタンから呼ばれ、1つの共通モーダル（#edit-modal）で
 * 項目の種別（fixed / var / template）に応じた入力欄を切り替えて保存します。
 */

import { getTodayDateString } from './constants.js?v=16';
import { getActiveProfile } from './storage.js?v=16';
import {
  normalizeShiftColor,
  normalizeHourlyWage,
  parseTimeToMinutes,
  isValidDateString,
  matchesShiftTemplate
} from './shiftCalculator.js?v=16';
import { setEditModalVisible } from './modals.js?v=16';
import { byId, readNumberInput } from './domUtils.js?v=16';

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
 * 固定費 / 変動費 / 保存済みシフト のいずれかの編集モーダルを開きます。
 *
 * @param {object} appData
 * @param {'fixed'|'var'|'template'} type
 * @param {number} id
 */
export function openEditModal(appData, type, id) {
  const profile = getActiveProfile(appData);
  const fixedBox = byId('edit-fields-fixed');
  const varBox = byId('edit-fields-var');
  const tplBox = byId('edit-fields-template');
  const titleEl = byId('edit-modal-title');
  if (!fixedBox || !varBox || !tplBox) return;

  fixedBox.hidden = true;
  varBox.hidden = true;
  tplBox.hidden = true;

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
    byId('edit-var-cat').value = item.category;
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
    byId('edit-tpl-label').value = tpl.label;
    byId('edit-tpl-color').value = tpl.color;
    byId('edit-tpl-start').value = tpl.startTime;
    byId('edit-tpl-end').value = tpl.endTime;
    byId('edit-tpl-break').value = String(tpl.breakMinutes);
    byId('edit-tpl-wage').value = tpl.hourlyWage ? String(tpl.hourlyWage) : '';
    byId('edit-tpl-sync-month').checked = true;
    setEditModalVisible(true, 'edit-tpl-label');
  }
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
  byId('edit-modal')?.addEventListener('click', (event) => {
    if (event.target.id === 'edit-modal') closeEditModal();
  });

  byId('edit-item-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const appData = getAppData();
    const profile = getActiveProfile(appData);

    if (editState.type === 'fixed') {
      const item = profile.fixedExpenses.find((entry) => entry.id === editState.id);
      const name = byId('edit-fixed-name')?.value.trim();
      const amount = Number(byId('edit-fixed-amount')?.value);
      if (!item || !name || !Number.isFinite(amount) || amount <= 0) return;

      item.name = name;
      item.amount = Math.round(amount);
      closeEditModal();
      onCommit();
      return;
    }

    if (editState.type === 'var') {
      const item = profile.varExpenses.find((entry) => entry.id === editState.id);
      const rawDate = byId('edit-var-date')?.value.trim();
      const cat = byId('edit-var-cat')?.value;
      const memo = byId('edit-var-memo')?.value.trim() || '';
      const amount = Number(byId('edit-var-amount')?.value);
      if (!item || !Number.isFinite(amount) || amount <= 0) return;

      item.date = isValidDateString(rawDate) ? rawDate : '';
      if (cat) item.category = cat;
      item.memo = memo;
      item.amount = Math.round(amount);
      closeEditModal();
      onCommit();
      return;
    }

    if (editState.type === 'template') {
      const stu = appData.profiles.student;
      const tpl = stu.shiftTemplates.find((entry) => entry.id === editState.id);
      if (!tpl) return;

      const label = byId('edit-tpl-label')?.value.trim() || 'シフト';
      const color = normalizeShiftColor(byId('edit-tpl-color')?.value);
      const startTime = byId('edit-tpl-start')?.value.trim();
      const endTime = byId('edit-tpl-end')?.value.trim();
      const startMin = parseTimeToMinutes(startTime);
      const endMin = parseTimeToMinutes(endTime);
      if (startMin === null || endMin === null || startMin === endMin) return;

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

      closeEditModal();
      onCommit();
    }
  });
}

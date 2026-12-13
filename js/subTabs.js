/**
 * ============================================================
 * subTabs.js ― タブ内サブタブ切り替え共通モジュール
 * ============================================================
 * シフト・出費管理・収入・計算式の各タブ内にある .sub-tabs バーと
 * 対応する [data-subtab-pane-group][data-subtab-pane] パネルを切り替えます。
 */

/**
 * 指定グループのアクティブなサブタブと表示パネルを切り替えます。
 *
 * @param {string} groupName
 * @param {string} paneId
 */
export function switchSubTab(groupName, paneId) {
  if (!groupName || !paneId) return;

  document
    .querySelectorAll(`[data-subtab-group="${groupName}"] [data-subtab-target]`)
    .forEach((btn) => {
      const isActive = btn.dataset.subtabTarget === paneId;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    });

  document
    .querySelectorAll(`[data-subtab-pane-group="${groupName}"][data-subtab-pane]`)
    .forEach((pane) => {
      pane.hidden = pane.dataset.subtabPane !== paneId;
    });
}

/**
 * ページ内のすべての .sub-tabs[data-subtab-group] に対して
 * 委譲クリックイベントを登録します。
 */
export function setupSubTabs() {
  document.querySelectorAll('.sub-tabs[data-subtab-group]').forEach((bar) => {
    if (bar.dataset.subtabsBound === 'true') return;
    bar.dataset.subtabsBound = 'true';

    bar.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-subtab-target]');
      if (!btn || !bar.contains(btn)) return;

      const groupName = bar.dataset.subtabGroup;
      const paneId = btn.dataset.subtabTarget;
      if (groupName && paneId) {
        switchSubTab(groupName, paneId);
      }
    });
  });
}

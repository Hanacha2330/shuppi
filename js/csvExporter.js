/**
 * ============================================================
 * csvExporter.js ― Excel対応（UTF-8 BOM付き）CSVダウンロード処理
 * ============================================================
 * 変動費明細および学生モードの月間シフト明細を RFC 4180 準拠の CSV として
 * 生成し、ブラウザからファイルダウンロードできるようにします。
 */

import { calcStudentShiftSummary } from './shiftCalculator.js?v=22';

/**
 * RFC 4180 に準拠して CSV の1セル分をクォート・エスケープします。
 *
 * @param {unknown} val
 * @returns {string}
 */
function escapeCsvCell(val) {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * UTF-8 BOM（\uFEFF）付き CSV ファイルを生成してダウンロードを実行します。
 *
 * @param {string} filename
 * @param {Array<Array<unknown>>} rows
 */
function downloadCsvFile(filename, rows) {
  const csvContent = rows
    .map((row) => row.map((cell) => escapeCsvCell(cell)).join(','))
    .join('\r\n');

  const blob = new Blob([`\uFEFF${csvContent}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 変動費リストを CSV ファイルとしてダウンロードします。
 *
 * @param {Array} varExpenses
 * @param {string} [modeLabel]
 * @returns {number} 出力した明細件数
 */
export function exportVarExpensesCsv(varExpenses, modeLabel = '') {
  const safeList = Array.isArray(varExpenses) ? varExpenses : [];
  const header = ['日付', 'カテゴリ', 'メモ', '金額(円)'];
  const rows = [
    header,
    ...safeList.map((item) => [
      item?.date || '',
      item?.category || 'その他',
      item?.memo || '',
      Math.round(Number(item?.amount) || 0)
    ])
  ];

  const safeMode = String(modeLabel || '').trim().replace(/[\\/:*?"<>|\s]+/g, '-');
  const today = new Date().toISOString().slice(0, 10);
  const filename = safeMode
    ? `campus-wallet-expenses-${safeMode}-${today}.csv`
    : `campus-wallet-expenses-${today}.csv`;

  downloadCsvFile(filename, rows);
  return safeList.length;
}

/**
 * 学生プロファイルの表示月シフト明細を CSV ファイルとしてダウンロードします。
 *
 * @param {object} studentProfile
 * @returns {number} 出力したシフト件数
 */
export function exportStudentShiftsCsv(studentProfile) {
  const summary = calcStudentShiftSummary(studentProfile);
  const header = [
    '日付',
    'シフト名',
    '開始時刻',
    '終了時刻',
    '休憩(分)',
    '実働(分)',
    '適用時給(円)',
    '深夜割増(円)',
    '残業割増(円)',
    '支給見込み(円)'
  ];

  const rows = [
    header,
    ...summary.monthShiftDetails.map((detail) => [
      detail.date,
      detail.label,
      detail.startTime,
      detail.endTime,
      detail.breakMinutes,
      detail.payableMinutes,
      detail.effectiveWage,
      detail.nightBonusPay,
      detail.overtimeBonusPay,
      detail.pay
    ])
  ];

  downloadCsvFile(`campus-wallet-shifts-${summary.shiftMonth}.csv`, rows);
  return summary.monthShiftDetails.length;
}

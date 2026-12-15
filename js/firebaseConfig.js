/**
 * ============================================================
 * firebaseConfig.js ― Firebase 接続設定（画面からの貼り付け・上書き対応）
 * ============================================================
 * Googleログインおよびクラウドアカウント認証を使うための設定ファイルです。
 *
 * 【セキュリティについて】
 * このファイルの値（apiKey / projectId 等）は「どの Firebase アプリに繋ぐか」を
 * 表す公開前提の識別情報であり、秘密のパスワードではありません。
 * 不正利用の防止は Firebase 管理画面の「承認済みドメイン（hanacha2330.github.io 等）」
 * によってサーバー側で行われます。
 *
 * 【未設定時の動作】
 * Firebase 設定が未入力でも、ローカルアカウント（メール＋パスワード）および
 * ゲストモードはそのまま即座に利用できます。
 */

import { FIREBASE_OVERRIDE_KEY } from './constants.js?v=24';

/** CDN から読み込む Firebase JavaScript SDK のバージョン */
export const FIREBASE_SDK_VERSION = '13.4.0';

/**
 * Firebase コンソールで取得した Web アプリ設定の既定値。
 * 未設定のままでもローカルアカウント／ゲストモードとして問題なく動作します。
 */
export const FIREBASE_CONFIG = {
  apiKey: '',
  authDomain: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: ''
};

const CONFIG_KEYS = [
  'apiKey',
  'authDomain',
  'projectId',
  'storageBucket',
  'messagingSenderId',
  'appId'
];

const REQUIRED_KEYS = ['apiKey', 'authDomain', 'projectId'];

function isValidConfigValue(value) {
  const val = String(value ?? '').trim();
  return val !== ''
    && !val.startsWith('YOUR_')
    && !val.startsWith('ここに');
}

function normalizeFirebaseConfigObject(rawObj) {
  const normalized = {};
  for (const key of CONFIG_KEYS) {
    normalized[key] = typeof rawObj?.[key] === 'string' ? rawObj[key].trim() : '';
  }
  return normalized;
}

function hasRequiredFirebaseFields(config) {
  return REQUIRED_KEYS.every((key) => isValidConfigValue(config?.[key]));
}

function readCustomFirebaseConfig() {
  try {
    const raw = localStorage.getItem(FIREBASE_OVERRIDE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const normalized = normalizeFirebaseConfigObject(parsed);
    return hasRequiredFirebaseFields(normalized) ? normalized : null;
  } catch {
    return null;
  }
}

/**
 * 現在有効な Firebase 設定オブジェクト（画面から保存された上書き設定を優先）を返します。
 *
 * @returns {{ apiKey: string, authDomain: string, projectId: string, storageBucket: string, messagingSenderId: string, appId: string }}
 */
export function getActiveFirebaseConfig() {
  const custom = readCustomFirebaseConfig();
  if (custom) {
    return custom;
  }
  return normalizeFirebaseConfigObject(FIREBASE_CONFIG);
}

/**
 * 画面上から保存されたカスタム Firebase 設定が存在するかを返します。
 *
 * @returns {boolean}
 */
export function hasCustomFirebaseConfig() {
  return Boolean(readCustomFirebaseConfig());
}

/**
 * Firebase 認証機能に必要な最低限の設定値（apiKey / authDomain / projectId）が
 * 入力済みかどうかを返します。
 *
 * @returns {boolean}
 */
export function isFirebaseConfigured() {
  return hasRequiredFirebaseFields(getActiveFirebaseConfig());
}

/**
 * JSON 文字列または Firebase コンソールのスニペット（`const firebaseConfig = { ... };`）から
 * eval / new Function を一切使わずに安全に文字列プロパティを抽出します。
 *
 * @param {string} rawInput
 * @returns {Record<string, string>}
 */
function parseFirebaseSnippetSafely(rawInput) {
  const text = String(rawInput ?? '').trim();
  if (!text) {
    throw new Error('Firebase 設定テキストを入力してください。');
  }

  // 1. そのまま JSON として解釈できる場合
  try {
    const jsonParsed = JSON.parse(text);
    if (jsonParsed && typeof jsonParsed === 'object' && !Array.isArray(jsonParsed)) {
      return normalizeFirebaseConfigObject(jsonParsed);
    }
  } catch {
    // JSオブジェクト形式のスニペットとしてフォールバック抽出する
  }

  // 2. JSオブジェクトリテラルから既知キーの文字列値のみ安全に抽出
  const extracted = {};
  for (const key of CONFIG_KEYS) {
    const pattern = new RegExp(
      `(?:^|[\\s,{;])${key}\\s*:\\s*(?:"([^"\\r\\n]*)"|'([^'\\r\\n]*)'|\`([^\`\\r\\n]*)\`)|(?:^|[\\s,{;])(?:"${key}"|'${key}')\\s*:\\s*(?:"([^"\\r\\n]*)"|'([^'\\r\\n]*)'|\`([^\`\\r\\n]*)\`)`,
      'm'
    );
    const match = pattern.exec(text);
    if (match) {
      const value = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? match[6] ?? '';
      extracted[key] = String(value).trim();
    } else {
      extracted[key] = '';
    }
  }

  return normalizeFirebaseConfigObject(extracted);
}

/**
 * 貼り付けられた Firebase 設定を検証し、localStorage へ安全に保存します。
 *
 * @param {string} rawInput
 * @returns {{ apiKey: string, authDomain: string, projectId: string, storageBucket: string, messagingSenderId: string, appId: string }}
 */
export function saveCustomFirebaseConfig(rawInput) {
  const parsed = parseFirebaseSnippetSafely(rawInput);

  if (!hasRequiredFirebaseFields(parsed)) {
    throw new Error('apiKey・authDomain・projectId の3項目が見つかりません。Firebase のウェブアプリ設定をそのまま貼り付けてください。');
  }

  try {
    localStorage.setItem(FIREBASE_OVERRIDE_KEY, JSON.stringify(parsed));
  } catch {
    throw new Error('ブラウザの保存領域に Firebase 設定を書き込めませんでした。');
  }

  return parsed;
}

/**
 * localStorage に保存されたカスタム Firebase 設定を削除します。
 */
export function clearCustomFirebaseConfig() {
  try {
    localStorage.removeItem(FIREBASE_OVERRIDE_KEY);
  } catch {
    // プライベートブラウズ等で削除できなくても処理を継続させる
  }
}

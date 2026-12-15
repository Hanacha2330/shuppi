/**
 * ============================================================
 * localAuthStore.js ― ローカルアカウント保存＆SHA-256ハッシュ補助
 * ============================================================
 * Firebase 未設定時でも安全にメール＆パスワード認証を行えるよう、
 * 端末内アカウントの保存・セッション管理・ソルト付きSHA-256ハッシュ生成
 * （Web Crypto API ＋ 純JSフォールバック）を提供します。
 */

import { LOCAL_ACCOUNTS_KEY, LOCAL_SESSION_KEY } from './constants.js?v=27';

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function rotr(value, shift) {
  return (value >>> shift) | (value << (32 - shift));
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Web Crypto API が利用できない HTTP 環境等向けの純粋 JS SHA-256 フォールバック実装。
 *
 * @param {string} text
 * @returns {string}
 */
function sha256PureJsHex(text) {
  const utf8 = new TextEncoder().encode(String(text ?? ''));
  const bitLen = utf8.length * 8;
  const paddedLen = Math.ceil((utf8.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(utf8);
  buf[utf8.length] = 0x80;

  const view = new DataView(buf.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  const hash = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ]);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = hash;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }

  return Array.from(hash, (word) => word.toString(16).padStart(8, '0')).join('');
}

async function sha256Hex(text) {
  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    try {
      const encoded = new TextEncoder().encode(String(text ?? ''));
      const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
      return bytesToHex(new Uint8Array(digest));
    } catch {
      // セキュアコンテキスト外などで失敗した場合は純粋JS実装へフォールバック
    }
  }
  return sha256PureJsHex(text);
}

/**
 * 暗号論的乱数を使ってソルト・ローカルUID用の16進文字列を生成します。
 *
 * @param {number} [byteLength]
 * @returns {string}
 */
export function generateRandomHex(byteLength = 8) {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(bytes);
}

/**
 * ソルトとパスワードを結合した SHA-256 ハッシュを返します。
 *
 * @param {string} salt
 * @param {string} password
 * @returns {Promise<string>}
 */
export async function hashPasswordWithSalt(salt, password) {
  return sha256Hex(`${salt}:${password}`);
}

function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/**
 * 登録済みローカルアカウント一覧を取得します。
 *
 * @returns {Array<object>}
 */
export function readLocalAccounts() {
  const list = readJsonStorage(LOCAL_ACCOUNTS_KEY, []);
  return Array.isArray(list) ? list : [];
}

/**
 * ローカルアカウント一覧を localStorage へ保存します。
 *
 * @param {Array<object>} accounts
 * @returns {boolean}
 */
export function writeLocalAccounts(accounts) {
  return writeJsonStorage(LOCAL_ACCOUNTS_KEY, accounts);
}

/**
 * 保存済みのローカルログインセッションを読み込みます。
 *
 * @returns {{ uid: string, email: string, displayName: string }|null}
 */
export function readLocalSession() {
  const session = readJsonStorage(LOCAL_SESSION_KEY, null);
  if (!session || typeof session !== 'object' || Array.isArray(session)) {
    return null;
  }
  const uid = String(session.uid || '').trim();
  const email = String(session.email || '').trim();
  if (!uid || !email) return null;
  return {
    uid,
    email,
    displayName: String(session.displayName || '').trim()
  };
}

/**
 * 現在のローカルログインセッションを localStorage へ保存します。
 *
 * @param {object} user
 * @returns {boolean}
 */
export function writeLocalSession(user) {
  return writeJsonStorage(LOCAL_SESSION_KEY, {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName || ''
  });
}

/**
 * 保存済みのローカルログインセッションを削除します。
 */
export function clearLocalSession() {
  try {
    localStorage.removeItem(LOCAL_SESSION_KEY);
  } catch {
    // プライベートブラウズ等で削除できない場合も処理を継続する
  }
}

/**
 * ローカルアカウントの保存レコードから auth モジュール共通の user オブジェクトを生成します。
 *
 * @param {object} record
 * @returns {object}
 */
export function buildLocalUserObject(record) {
  return {
    uid: record.uid,
    email: record.email,
    displayName: record.displayName || '',
    photoURL: '',
    providerData: [{ providerId: 'local' }]
  };
}

/**
 * 指定ユーザーオブジェクトがローカルアカウントかどうかを判定します。
 *
 * @param {object|null} user
 * @returns {boolean}
 */
export function isLocalUser(user) {
  return Array.isArray(user?.providerData)
    && user.providerData.some((p) => p?.providerId === 'local');
}

/**
 * UID に一致するローカルアカウントを検索します。
 *
 * @param {string} uid
 * @returns {object|null}
 */
export function findLocalAccountByUid(uid) {
  return readLocalAccounts().find((acct) => acct && acct.uid === uid) || null;
}

/**
 * メールアドレス（大文字小文字を区別しない）でローカルアカウントを検索します。
 *
 * @param {string} email
 * @returns {object|null}
 */
export function findLocalAccountByEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return null;
  return readLocalAccounts().find((acct) => String(acct?.email || '').toLowerCase() === normalized) || null;
}

/**
 * 指定 UID のローカルアカウントの表示名を更新して保存します。
 *
 * @param {string} uid
 * @param {string} nextName
 * @returns {boolean}
 */
export function updateLocalAccountDisplayName(uid, nextName) {
  const updated = readLocalAccounts().map((acct) => (
    acct?.uid === uid ? { ...acct, displayName: nextName } : acct
  ));
  return writeLocalAccounts(updated);
}

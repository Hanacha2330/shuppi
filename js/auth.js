/**
 * ============================================================
 * auth.js ― ローカルアカウント・Google・Firebaseメール認証モジュール
 * ============================================================
 * Firebase 未設定の状態でも即座に使える「ローカルアカウント（端末内保存・
 * SHA-256＋ソルトハッシュ認証）」と、画面から Firebase 設定を貼り付けることで
 * 有効化できる「Googleログイン／Firebaseメール認証」の両方を統合管理します。
 *
 * オフライン起動時でもアプリ本体が確実に動くよう、Firebase SDK は必要な
 * タイミングで動的に読み込む安全設計にしています。
 */

import { LOCAL_ACCOUNTS_KEY, LOCAL_SESSION_KEY } from './constants.js?v=24';
import {
  FIREBASE_SDK_VERSION,
  getActiveFirebaseConfig,
  isFirebaseConfigured,
  hasCustomFirebaseConfig,
  saveCustomFirebaseConfig,
  clearCustomFirebaseConfig
} from './firebaseConfig.js?v=24';
import {
  setActiveAccountId,
  getActiveAccountId,
  hasAccountData,
  copyGuestDataToAccount
} from './storage.js?v=24';
import {
  closeOtherModals,
  bindModalBackdropClose,
  setAuthModalVisible
} from './modals.js?v=24';
import { byId, setText, setStatusMessage, syncInputValue } from './domUtils.js?v=24';

/** 認証状態（ゲスト利用時は null） */
let currentUser = null;

/** ログインモーダル内のメールタブ状態（signin / signup） */
let activeAuthTab = 'signin';

/** Firebase 設定ドロワーの開閉状態 */
let isFirebaseSetupOpen = false;

/** 通信中ロックフラグ（二重送信を防止） */
let isBusy = false;

/** Firebase 新規登録中のデータ移行・プロフィール更新が完了するまでリスナー反映を保留するフラグ */
let suppressAuthListener = false;

/** 初期化済み Firebase Auth インスタンスのキャッシュ */
let sdkPromise = null;

/** Firebase onAuthStateChanged の解除関数 */
let unsubscribeAuthState = null;

/** アカウント切り替え時に app.js へ通知するコールバック */
let onAccountChangeCallback = null;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

function generateRandomHex(byteLength = 8) {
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

async function hashPasswordWithSalt(salt, password) {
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

function removeStorageItem(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // プライベートブラウズ等で削除できない場合も処理を継続する
  }
}

function readLocalAccounts() {
  const list = readJsonStorage(LOCAL_ACCOUNTS_KEY, []);
  return Array.isArray(list) ? list : [];
}

function writeLocalAccounts(accounts) {
  return writeJsonStorage(LOCAL_ACCOUNTS_KEY, accounts);
}

function readLocalSession() {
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

function writeLocalSession(user) {
  return writeJsonStorage(LOCAL_SESSION_KEY, {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName || ''
  });
}

function buildLocalUserObject(record) {
  return {
    uid: record.uid,
    email: record.email,
    displayName: record.displayName || '',
    photoURL: '',
    providerData: [{ providerId: 'local' }]
  };
}

function isLocalUser(user) {
  return Array.isArray(user?.providerData)
    && user.providerData.some((p) => p?.providerId === 'local');
}

/**
 * 起動時（app.js の loadAppData 実行前）に呼び出し、ローカルアカウントの
 * セッションがあれば同期的に復元して保存領域を切り替えます。
 *
 * @returns {object|null}
 */
export function restoreInitialAccountSession() {
  if (isFirebaseConfigured()) {
    setActiveAccountId(null);
    return null;
  }

  const session = readLocalSession();
  if (!session) {
    setActiveAccountId(null);
    return null;
  }

  const accounts = readLocalAccounts();
  const matched = accounts.find((acct) => acct && acct.uid === session.uid);
  if (!matched) {
    removeStorageItem(LOCAL_SESSION_KEY);
    currentUser = null;
    setActiveAccountId(null);
    return null;
  }

  currentUser = buildLocalUserObject(matched);
  setActiveAccountId(currentUser.uid);
  return currentUser;
}

/**
 * 現在のユーザー状態を反映し、アカウント保存先が変わった場合はアプリ画面へ通知します。
 */
function applyUserSession(user, { notify = true } = {}) {
  currentUser = user || null;
  const nextUid = currentUser?.uid || null;
  const changed = getActiveAccountId() !== nextUid;
  setActiveAccountId(nextUid);
  renderAuthUi();
  if (notify && changed && typeof onAccountChangeCallback === 'function') {
    onAccountChangeCallback(currentUser);
  }
}

/**
 * 画像URLが安全な https URL か検証し、不正なスキームを弾きます。
 *
 * @param {unknown} rawUrl
 * @returns {string}
 */
function getSafePhotoUrl(rawUrl) {
  const trimmed = String(rawUrl ?? '').trim();
  return /^https:\/\//i.test(trimmed) ? trimmed : '';
}

/**
 * ユーザー名またはメールアドレスからアイコン表示用の頭文字を1文字作ります。
 *
 * @param {object|null} user
 * @returns {string}
 */
function getUserInitial(user) {
  const source = String(user?.displayName || user?.email || '').trim();
  if (!source) return 'U';
  return source.charAt(0).toUpperCase();
}

/**
 * 連携されているログイン方式の日本語ラベルを返します。
 *
 * @param {object|null} user
 * @returns {string}
 */
function getProviderLabel(user) {
  const providers = Array.isArray(user?.providerData) ? user.providerData : [];
  if (providers.some((p) => p?.providerId === 'google.com')) {
    return 'Googleアカウント連携';
  }
  if (providers.some((p) => p?.providerId === 'password')) {
    return 'Firebaseメール登録';
  }
  if (providers.some((p) => p?.providerId === 'local')) {
    return 'ローカルアカウント（端末保存）';
  }
  return 'アカウント連携中';
}

/**
 * アイコン画像要素（<img>）と頭文字バッジ（<span>）の表示を切り替えます。
 */
function renderAvatarPair(imgId, initialId, user) {
  const imgEl = byId(imgId);
  const initialEl = byId(initialId);
  if (!imgEl || !initialEl) return;

  const safeUrl = getSafePhotoUrl(user?.photoURL);
  if (safeUrl) {
    imgEl.referrerPolicy = 'no-referrer';
    imgEl.src = safeUrl;
    imgEl.hidden = false;
    initialEl.hidden = true;
    return;
  }

  imgEl.hidden = true;
  imgEl.removeAttribute('src');
  initialEl.textContent = getUserInitial(user);
  initialEl.hidden = false;
}

function renderAccountSlot(guestIconId, imgId, initialId, user) {
  const guestIcon = byId(guestIconId);
  const imgEl = byId(imgId);
  const initialEl = byId(initialId);

  if (user) {
    if (guestIcon) guestIcon.hidden = true;
    renderAvatarPair(imgId, initialId, user);
    return;
  }

  if (guestIcon) guestIcon.hidden = false;
  if (imgEl) {
    imgEl.hidden = true;
    imgEl.removeAttribute('src');
  }
  if (initialEl) initialEl.hidden = true;
}

/**
 * モーダル内の通知メッセージを表示（または非表示）にします。
 *
 * @param {string} message
 * @param {boolean} [isError]
 */
function showAuthFeedback(message, isError = false) {
  setStatusMessage('auth-feedback-msg', message, isError);
}

function setFirebaseSetupDrawerOpen(open) {
  isFirebaseSetupOpen = Boolean(open);
  const panel = byId('firebase-setup-panel');
  const toggleBtn = byId('btn-toggle-firebase-setup');
  if (panel) panel.hidden = !isFirebaseSetupOpen;
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(isFirebaseSetupOpen));

  if (isFirebaseSetupOpen) {
    const inputEl = byId('firebase-config-input');
    if (inputEl && !inputEl.value.trim() && hasCustomFirebaseConfig()) {
      inputEl.value = JSON.stringify(getActiveFirebaseConfig(), null, 2);
    }
  }
}

/**
 * Firebase Authentication のエラーコードを日本語の案内文に変換します。
 *
 * @param {unknown} error
 * @returns {string}
 */
function mapAuthErrorMessage(error) {
  const code = String(error?.code || '');
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'ログインがキャンセルされました。';
    case 'auth/popup-blocked':
      return 'ポップアップがブロックされたため、リダイレクト画面へ切り替えます…';
    case 'auth/unauthorized-domain':
      return 'このURLはまだ Firebase の承認済みドメインに登録されていません。Firebase 管理画面でドメインを追加してください。';
    case 'auth/operation-not-allowed':
      return 'このログイン方法は Firebase 管理画面でまだ有効化されていません。Authentication の設定を確認してください。';
    case 'auth/invalid-email':
      return 'メールアドレスの形式が正しくありません。';
    case 'auth/user-disabled':
      return 'このアカウントは現在無効になっています。';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'メールアドレスまたはパスワードが正しくありません。';
    case 'auth/email-already-in-use':
      return 'このメールアドレスはすでに登録されています。「ログイン」タブをお試しください。';
    case 'auth/weak-password':
      return 'パスワードは6文字以上で設定してください。';
    case 'auth/too-many-requests':
      return '試行回数が多すぎます。しばらく時間をおいてから再度お試しください。';
    case 'auth/network-request-failed':
      return 'ネットワークに接続できません。通信環境を確認してください。';
    default:
      return '認証処理に失敗しました。時間をおいて再度お試しください。';
  }
}

/**
 * Google 公式 CDN から Firebase App / Auth SDK を動的に読み込みます。
 * 未設定または取得失敗時は Promise を reject し、再試行できるようキャッシュをクリアします。
 */
async function loadFirebaseAuthModules() {
  if (!isFirebaseConfigured()) {
    throw new Error('FIREBASE_NOT_CONFIGURED');
  }
  const activeConfig = getActiveFirebaseConfig();
  if (!sdkPromise) {
    const baseUrl = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;
    sdkPromise = Promise.all([
      import(`${baseUrl}/firebase-app.js`),
      import(`${baseUrl}/firebase-auth.js`)
    ])
      .then(async ([appMod, authMod]) => {
        let app;
        if (appMod.getApps().length > 0) {
          const existing = appMod.getApp();
          const sameConfig = existing.options?.apiKey === activeConfig.apiKey
            && existing.options?.projectId === activeConfig.projectId;
          if (sameConfig) {
            app = existing;
          } else {
            await appMod.deleteApp(existing);
            app = appMod.initializeApp(activeConfig);
          }
        } else {
          app = appMod.initializeApp(activeConfig);
        }
        const auth = authMod.getAuth(app);
        auth.languageCode = 'ja';
        return { auth, authMod };
      })
      .catch((err) => {
        sdkPromise = null;
        throw err;
      });
  }
  return sdkPromise;
}

/**
 * Firebase の認証状態監視リスナーを動的に開始します（設定保存時にも再呼び出し可能）。
 */
function attachFirebaseAuthListener() {
  if (!isFirebaseConfigured()) return;

  if (typeof unsubscribeAuthState === 'function') {
    unsubscribeAuthState();
    unsubscribeAuthState = null;
  }

  loadFirebaseAuthModules()
    .then(async ({ auth, authMod }) => {
      try {
        const redirectResult = await authMod.getRedirectResult(auth);
        if (redirectResult?.user) {
          applyUserSession(redirectResult.user);
          showAuthFeedback('Googleアカウントでログインしました。');
        }
      } catch (redirectErr) {
        showAuthFeedback(mapAuthErrorMessage(redirectErr), true);
      }

      unsubscribeAuthState = authMod.onAuthStateChanged(auth, (user) => {
        if (suppressAuthListener) return;
        applyUserSession(user || null);
      });
    })
    .catch(() => {
      // オフライン時やCDN読み込み失敗時もアプリ本体・ゲスト利用には影響させない
    });
}

/**
 * ネットワーク必須の Firebase 認証アクション前のチェックを行います。
 *
 * @returns {boolean}
 */
function ensureOnlineForFirebaseAction() {
  if (!navigator.onLine) {
    showAuthFeedback('オフラインのため Firebase 認証通信ができません。通信環境を確認してください。', true);
    return false;
  }
  return true;
}

function setBusyState(busy) {
  isBusy = Boolean(busy);
  renderAuthUi();
}

/**
 * ヘッダー・設定モーダル・ログインモーダル全体のアカウント表示を最新状態へ同期します。
 */
export function renderAuthUi() {
  const configured = isFirebaseConfigured();
  const customSaved = hasCustomFirebaseConfig();
  const signedIn = Boolean(currentUser);

  // 1. ヘッダーボタン表示
  byId('btn-open-auth')?.classList.toggle('is-signed-in', signedIn);
  renderAccountSlot('header-auth-guest-icon', 'header-auth-avatar-img', 'header-auth-avatar-initial', currentUser);
  setText('header-auth-label', signedIn ? (currentUser.displayName || 'アカウント') : 'ログイン');

  // 2. 設定モーダル上部のアカウント状態カード
  renderAccountSlot('settings-auth-guest-icon', 'settings-auth-avatar-img', 'settings-auth-avatar-initial', currentUser);
  setText('settings-auth-name', signedIn ? (currentUser.displayName || 'アカウントユーザー') : 'ゲスト利用中');
  setText(
    'settings-auth-sub',
    signedIn ? (currentUser.email || getProviderLabel(currentUser)) : 'ログインなしで利用中（データはこの端末に保存）'
  );
  setText('btn-settings-open-auth', signedIn ? 'マイアカウント' : 'ログイン');

  // 3. ログイン / マイアカウントモーダル本体
  setText('auth-modal-title', signedIn ? 'マイアカウント' : 'ログイン / 新規登録');

  const modeBadgeEl = byId('auth-mode-badge');
  if (modeBadgeEl) {
    modeBadgeEl.textContent = configured
      ? 'Firebase連携モード'
      : 'ローカルアカウント（今すぐ利用可）';
    modeBadgeEl.classList.toggle('is-firebase', configured);
  }

  const setupNoticeEl = byId('auth-setup-notice');
  if (setupNoticeEl) {
    setupNoticeEl.hidden = configured || signedIn;
  }

  const guestView = byId('auth-view-guest');
  const accountView = byId('auth-view-account');
  if (guestView) guestView.hidden = signedIn;
  if (accountView) accountView.hidden = !signedIn;

  // タブ切り替え（ログイン / 新規登録）
  const isSignInTab = activeAuthTab !== 'signup';
  const signInTabBtn = byId('auth-tab-signin');
  const signUpTabBtn = byId('auth-tab-signup');
  const signInForm = byId('auth-signin-form');
  const signUpForm = byId('auth-signup-form');
  if (signInTabBtn) {
    signInTabBtn.classList.toggle('active', isSignInTab);
    signInTabBtn.setAttribute('aria-selected', String(isSignInTab));
  }
  if (signUpTabBtn) {
    signUpTabBtn.classList.toggle('active', !isSignInTab);
    signUpTabBtn.setAttribute('aria-selected', String(!isSignInTab));
  }
  if (signInForm) signInForm.hidden = !isSignInTab;
  if (signUpForm) signUpForm.hidden = isSignInTab;

  // Firebase設定ドロワーの開閉状態同期
  const setupPanel = byId('firebase-setup-panel');
  const toggleSetupBtn = byId('btn-toggle-firebase-setup');
  if (setupPanel) setupPanel.hidden = !isFirebaseSetupOpen;
  if (toggleSetupBtn) toggleSetupBtn.setAttribute('aria-expanded', String(isFirebaseSetupOpen));

  // ログイン済みプロフィール表示
  if (signedIn) {
    renderAvatarPair('account-avatar-img', 'account-avatar-initial', currentUser);
    setText('account-display-name', currentUser.displayName || 'アカウントユーザー');
    setText('account-email', currentUser.email || 'メールアドレス未設定');
    setText('account-provider-badge', getProviderLabel(currentUser));
    syncInputValue(byId('auth-profile-name-input'), currentUser.displayName || '');
  }

  // ボタンの有効/無効状態同期（ローカルアカウントモードでもメール系フォームは常に操作可能）
  [
    'btn-auth-google',
    'btn-auth-signin-submit',
    'btn-auth-signup-submit',
    'btn-auth-signout',
    'btn-auth-save-name',
    'btn-save-firebase-config'
  ].forEach((btnId) => {
    const btn = byId(btnId);
    if (btn) btn.disabled = isBusy;
  });

  // パスワード再設定メールは Firebase 設定時のみ表示
  const resetBtn = byId('btn-auth-reset-password');
  if (resetBtn) {
    resetBtn.hidden = !configured;
    resetBtn.disabled = isBusy || !configured;
  }

  const clearConfigBtn = byId('btn-clear-firebase-config');
  if (clearConfigBtn) {
    clearConfigBtn.disabled = isBusy || !customSaved;
  }
}

/**
 * Google アカウントでログインを実行します。
 * Firebase 未設定時は設定パネルを開いて案内を表示します。
 */
async function handleGoogleSignIn() {
  if (isBusy) return;

  if (!isFirebaseConfigured()) {
    setFirebaseSetupDrawerOpen(true);
    renderAuthUi();
    showAuthFeedback(
      'Googleログインを使うには、下の「Googleログインを設定する（Firebase設定）」にウェブアプリ設定を貼り付けて保存してください（メールアドレスでのログイン・新規登録は設定不要ですぐ使えます）。'
    );
    byId('firebase-config-input')?.focus({ preventScroll: true });
    return;
  }

  if (!ensureOnlineForFirebaseAction()) return;

  showAuthFeedback('');
  setBusyState(true);
  try {
    const { auth, authMod } = await loadFirebaseAuthModules();
    const provider = new authMod.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      const result = await authMod.signInWithPopup(auth, provider);
      if (result?.user) {
        applyUserSession(result.user);
      }
      showAuthFeedback('Googleアカウントでログインしました。');
    } catch (popupErr) {
      if (
        popupErr?.code === 'auth/popup-blocked'
        || popupErr?.code === 'auth/operation-not-supported-in-this-environment'
      ) {
        showAuthFeedback('Google認証画面へ移動しています…');
        await authMod.signInWithRedirect(auth, provider);
        return;
      }
      throw popupErr;
    }
  } catch (err) {
    showAuthFeedback(mapAuthErrorMessage(err), true);
  } finally {
    setBusyState(false);
  }
}

/**
 * メールアドレスとパスワードで既存アカウントにログインします（ローカル／Firebase 自動切替）。
 *
 * @param {SubmitEvent} event
 */
async function handleEmailSignIn(event) {
  event.preventDefault();
  if (isBusy) return;

  const emailEl = byId('auth-signin-email');
  const passEl = byId('auth-signin-password');
  const email = String(emailEl?.value || '').trim();
  const password = String(passEl?.value || '');

  if (!email || !password) {
    showAuthFeedback('メールアドレスとパスワードの両方を入力してください。', true);
    return;
  }
  if (!EMAIL_PATTERN.test(email)) {
    showAuthFeedback('メールアドレスの形式が正しくありません。', true);
    emailEl?.focus();
    return;
  }

  // Firebase 設定済みの場合はクラウド認証を使用
  if (isFirebaseConfigured()) {
    if (!ensureOnlineForFirebaseAction()) return;
    showAuthFeedback('');
    setBusyState(true);
    try {
      const { auth, authMod } = await loadFirebaseAuthModules();
      const credential = await authMod.signInWithEmailAndPassword(auth, email, password);
      if (passEl) passEl.value = '';
      if (credential?.user) {
        applyUserSession(credential.user);
      }
      showAuthFeedback('メールアドレスでログインしました。');
    } catch (err) {
      showAuthFeedback(mapAuthErrorMessage(err), true);
    } finally {
      setBusyState(false);
    }
    return;
  }

  // ローカルアカウントモード（オフライン・設定不要で即時動作）
  showAuthFeedback('');
  setBusyState(true);
  try {
    const normalizedEmail = email.toLowerCase();
    const accounts = readLocalAccounts();
    const matched = accounts.find((acct) => String(acct?.email || '').toLowerCase() === normalizedEmail);
    if (!matched || !matched.salt || !matched.passwordHash) {
      showAuthFeedback('メールアドレスまたはパスワードが正しくありません。', true);
      return;
    }

    const candidateHash = await hashPasswordWithSalt(matched.salt, password);
    if (candidateHash !== matched.passwordHash) {
      showAuthFeedback('メールアドレスまたはパスワードが正しくありません。', true);
      return;
    }

    const user = buildLocalUserObject(matched);
    writeLocalSession(user);
    if (passEl) passEl.value = '';
    applyUserSession(user);
    showAuthFeedback('ログインしました（この端末のアカウントデータを読み込みました）。');
  } finally {
    setBusyState(false);
  }
}

/**
 * メールアドレスとパスワードで新しいアカウントを登録してログインします（ローカル／Firebase 自動切替）。
 *
 * @param {SubmitEvent} event
 */
async function handleEmailSignUp(event) {
  event.preventDefault();
  if (isBusy) return;

  const nameEl = byId('auth-signup-name');
  const emailEl = byId('auth-signup-email');
  const passEl = byId('auth-signup-password');
  const confirmEl = byId('auth-signup-password-confirm');
  const migrateEl = byId('auth-signup-migrate');

  const displayName = String(nameEl?.value || '').trim().slice(0, 32);
  const email = String(emailEl?.value || '').trim();
  const password = String(passEl?.value || '');
  const confirmPassword = String(confirmEl?.value || '');
  const shouldMigrateGuest = Boolean(migrateEl?.checked);

  if (!email || !EMAIL_PATTERN.test(email)) {
    showAuthFeedback('有効なメールアドレスを入力してください。', true);
    emailEl?.focus();
    return;
  }
  if (password.length < 6) {
    showAuthFeedback('パスワードは6文字以上で入力してください。', true);
    passEl?.focus();
    return;
  }
  if (password !== confirmPassword) {
    showAuthFeedback('確認用パスワードが一致していません。', true);
    confirmEl?.focus();
    return;
  }

  const clearSignupInputs = () => {
    if (nameEl) nameEl.value = '';
    if (emailEl) emailEl.value = '';
    if (passEl) passEl.value = '';
    if (confirmEl) confirmEl.value = '';
  };

  // Firebase 設定済みの場合はクラウド認証を使用
  if (isFirebaseConfigured()) {
    if (!ensureOnlineForFirebaseAction()) return;
    showAuthFeedback('');
    setBusyState(true);
    suppressAuthListener = true;
    try {
      const { auth, authMod } = await loadFirebaseAuthModules();
      const credential = await authMod.createUserWithEmailAndPassword(auth, email, password);
      if (displayName && credential?.user) {
        await authMod.updateProfile(credential.user, { displayName });
      }
      const user = auth.currentUser || credential?.user;
      if (user?.uid && shouldMigrateGuest && !hasAccountData(user.uid)) {
        copyGuestDataToAccount(user.uid);
      }
      clearSignupInputs();
      if (user) {
        applyUserSession(user);
      }
      showAuthFeedback('アカウントを登録してログインしました。');
    } catch (err) {
      showAuthFeedback(mapAuthErrorMessage(err), true);
    } finally {
      suppressAuthListener = false;
      setBusyState(false);
    }
    return;
  }

  // ローカルアカウントモード（オフライン・設定不要で即時登録）
  showAuthFeedback('');
  setBusyState(true);
  try {
    const normalizedEmail = email.toLowerCase();
    const accounts = readLocalAccounts();
    const duplicate = accounts.some((acct) => String(acct?.email || '').toLowerCase() === normalizedEmail);
    if (duplicate) {
      showAuthFeedback('このメールアドレスはすでに登録されています。「ログイン」タブをお試しください。', true);
      return;
    }

    const salt = generateRandomHex(8);
    const passwordHash = await hashPasswordWithSalt(salt, password);
    const uid = `local_${generateRandomHex(8)}`;
    const newRecord = {
      uid,
      email,
      displayName: displayName || email.split('@')[0],
      salt,
      passwordHash,
      createdAt: new Date().toISOString()
    };

    accounts.push(newRecord);
    if (!writeLocalAccounts(accounts)) {
      showAuthFeedback('ブラウザの保存領域にアカウント情報を保存できませんでした。', true);
      return;
    }

    if (shouldMigrateGuest) {
      copyGuestDataToAccount(uid);
    }

    const user = buildLocalUserObject(newRecord);
    writeLocalSession(user);
    clearSignupInputs();
    applyUserSession(user);
    showAuthFeedback('ローカルアカウントを作成してログインしました。');
  } finally {
    setBusyState(false);
  }
}

/**
 * 入力中のメールアドレス宛にパスワード再設定メールを送信します（Firebase 設定時のみ）。
 */
async function handlePasswordReset() {
  if (isBusy || !isFirebaseConfigured()) return;
  if (!ensureOnlineForFirebaseAction()) return;

  const emailEl = byId('auth-signin-email');
  const email = String(emailEl?.value || '').trim();
  if (!email) {
    showAuthFeedback('再設定メールを送るメールアドレスを入力欄に入れてから押してください。', true);
    emailEl?.focus();
    return;
  }

  showAuthFeedback('');
  setBusyState(true);
  try {
    const { auth, authMod } = await loadFirebaseAuthModules();
    await authMod.sendPasswordResetEmail(auth, email);
    showAuthFeedback(`${email} 宛にパスワード再設定メールを送信しました。`);
  } catch (err) {
    showAuthFeedback(mapAuthErrorMessage(err), true);
  } finally {
    setBusyState(false);
  }
}

/**
 * ログイン中アカウントの表示名を更新します（ローカル／Firebase 両対応）。
 *
 * @param {SubmitEvent} event
 */
async function handleProfileNameUpdate(event) {
  event.preventDefault();
  if (isBusy || !currentUser) return;

  const nameInput = byId('auth-profile-name-input');
  const nextName = String(nameInput?.value || '').trim().slice(0, 32);
  if (!nextName) {
    showAuthFeedback('表示名を入力してください。', true);
    nameInput?.focus();
    return;
  }

  showAuthFeedback('');
  setBusyState(true);
  try {
    if (isLocalUser(currentUser) || !isFirebaseConfigured()) {
      const accounts = readLocalAccounts();
      const updatedAccounts = accounts.map((acct) => (
        acct?.uid === currentUser.uid ? { ...acct, displayName: nextName } : acct
      ));
      writeLocalAccounts(updatedAccounts);
      currentUser = { ...currentUser, displayName: nextName };
      writeLocalSession(currentUser);
      renderAuthUi();
      showAuthFeedback('表示名を更新しました。');
      return;
    }

    if (!ensureOnlineForFirebaseAction()) return;
    const { auth, authMod } = await loadFirebaseAuthModules();
    if (!auth.currentUser) {
      showAuthFeedback('ログイン状態が確認できません。再度ログインしてください。', true);
      return;
    }
    await authMod.updateProfile(auth.currentUser, { displayName: nextName });
    currentUser = auth.currentUser;
    renderAuthUi();
    showAuthFeedback('表示名を更新しました。');
  } catch (err) {
    showAuthFeedback(mapAuthErrorMessage(err), true);
  } finally {
    setBusyState(false);
  }
}

/**
 * ログアウトしてゲスト利用状態に戻ります（アカウント別データ・ゲストデータはそれぞれ保持）。
 */
async function handleSignOut() {
  if (isBusy || !currentUser) return;

  showAuthFeedback('');
  setBusyState(true);
  try {
    if (!isLocalUser(currentUser) && isFirebaseConfigured()) {
      const { auth, authMod } = await loadFirebaseAuthModules();
      await authMod.signOut(auth);
    }
    removeStorageItem(LOCAL_SESSION_KEY);
    applyUserSession(null);
    showAuthFeedback('ログアウトしました（ゲスト利用に戻りました）。');
  } catch (err) {
    showAuthFeedback(mapAuthErrorMessage(err), true);
  } finally {
    setBusyState(false);
  }
}

/**
 * 入力欄に貼り付けられた Firebase 設定を保存し、認証UIとSDK監視を即時更新します。
 */
function handleSaveFirebaseConfig() {
  if (isBusy) return;
  const inputEl = byId('firebase-config-input');
  const raw = String(inputEl?.value || '');

  try {
    saveCustomFirebaseConfig(raw);
    sdkPromise = null;
    setStatusMessage(
      'firebase-config-status',
      'Firebase設定を保存しました。GoogleログインとFirebaseメール認証が利用できます。'
    );
    showAuthFeedback('');
    renderAuthUi();
    attachFirebaseAuthListener();
  } catch (err) {
    setStatusMessage('firebase-config-status', err?.message || 'Firebase設定を保存できませんでした。', true);
  }
}

/**
 * 保存済みのカスタム Firebase 設定を削除し、ローカルアカウントモードへ戻します。
 */
function handleClearFirebaseConfig() {
  if (isBusy) return;

  clearCustomFirebaseConfig();
  if (typeof unsubscribeAuthState === 'function') {
    unsubscribeAuthState();
    unsubscribeAuthState = null;
  }
  sdkPromise = null;

  const inputEl = byId('firebase-config-input');
  if (inputEl) inputEl.value = '';

  if (currentUser && !isLocalUser(currentUser)) {
    applyUserSession(null);
  } else if (!isFirebaseConfigured()) {
    restoreInitialAccountSession();
    renderAuthUi();
  } else {
    renderAuthUi();
  }

  setStatusMessage(
    'firebase-config-status',
    'カスタムFirebase設定を解除しました（ローカルアカウントモードに戻りました）。'
  );
  showAuthFeedback('');
}

/**
 * 画像読み込み失敗時に頭文字アイコンへ安全に切り替えるイベントを登録します。
 */
function bindAvatarErrorFallbacks() {
  [
    ['header-auth-avatar-img', 'header-auth-avatar-initial'],
    ['settings-auth-avatar-img', 'settings-auth-avatar-initial'],
    ['account-avatar-img', 'account-avatar-initial']
  ].forEach(([imgId, initialId]) => {
    const imgEl = byId(imgId);
    imgEl?.addEventListener('error', () => {
      imgEl.hidden = true;
      imgEl.removeAttribute('src');
      const initialEl = byId(initialId);
      if (initialEl) {
        initialEl.textContent = getUserInitial(currentUser);
        initialEl.hidden = false;
      }
    });
  });
}

/**
 * ログイン・マイアカウント機能のイベント登録と Firebase Auth 監視を開始します。
 *
 * @param {{ getCurrentMode?: () => string, onAccountChange?: (user: object|null) => void }} [options]
 */
export function setupAuth({ getCurrentMode, onAccountChange } = {}) {
  onAccountChangeCallback = typeof onAccountChange === 'function' ? onAccountChange : null;

  const openAuthModal = () => {
    closeOtherModals('auth-modal', getCurrentMode?.());

    showAuthFeedback('');
    setStatusMessage('firebase-config-status', '');
    renderAuthUi();

    const defaultFocusId = currentUser
      ? 'btn-auth-done'
      : (isFirebaseConfigured() ? 'btn-auth-google' : 'auth-signin-email');
    setAuthModalVisible(true, defaultFocusId);
  };

  const closeAuthModal = () => {
    setAuthModalVisible(false);
  };

  byId('btn-open-auth')?.addEventListener('click', openAuthModal);
  byId('btn-settings-open-auth')?.addEventListener('click', openAuthModal);
  byId('btn-close-auth')?.addEventListener('click', closeAuthModal);
  byId('btn-auth-continue-guest')?.addEventListener('click', closeAuthModal);
  byId('btn-auth-done')?.addEventListener('click', closeAuthModal);
  bindModalBackdropClose('auth-modal', closeAuthModal);

  byId('auth-tab-signin')?.addEventListener('click', () => {
    activeAuthTab = 'signin';
    showAuthFeedback('');
    renderAuthUi();
    byId('auth-signin-email')?.focus({ preventScroll: true });
  });
  byId('auth-tab-signup')?.addEventListener('click', () => {
    activeAuthTab = 'signup';
    showAuthFeedback('');
    renderAuthUi();
    byId('auth-signup-name')?.focus({ preventScroll: true });
  });

  byId('btn-auth-google')?.addEventListener('click', handleGoogleSignIn);
  byId('auth-signin-form')?.addEventListener('submit', handleEmailSignIn);
  byId('auth-signup-form')?.addEventListener('submit', handleEmailSignUp);
  byId('btn-auth-reset-password')?.addEventListener('click', handlePasswordReset);
  byId('auth-profile-form')?.addEventListener('submit', handleProfileNameUpdate);
  byId('btn-auth-signout')?.addEventListener('click', handleSignOut);

  byId('btn-toggle-firebase-setup')?.addEventListener('click', () => {
    setFirebaseSetupDrawerOpen(!isFirebaseSetupOpen);
    setStatusMessage('firebase-config-status', '');
    renderAuthUi();
    if (isFirebaseSetupOpen) {
      byId('firebase-config-input')?.focus({ preventScroll: true });
    }
  });
  byId('btn-save-firebase-config')?.addEventListener('click', handleSaveFirebaseConfig);
  byId('btn-clear-firebase-config')?.addEventListener('click', handleClearFirebaseConfig);

  bindAvatarErrorFallbacks();
  renderAuthUi();

  // Firebase 設定済みのときだけバックグラウンドで認証状態を監視する
  if (isFirebaseConfigured()) {
    attachFirebaseAuthListener();
  }
}

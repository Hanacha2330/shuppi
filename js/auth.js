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

import {
  generateRandomHex,
  hashPasswordWithSalt,
  readLocalAccounts,
  writeLocalAccounts,
  readLocalSession,
  writeLocalSession,
  clearLocalSession,
  buildLocalUserObject,
  isLocalUser,
  findLocalAccountByUid,
  findLocalAccountByEmail,
  updateLocalAccountDisplayName
} from './localAuthStore.js?v=26';
import {
  FIREBASE_SDK_VERSION,
  getActiveFirebaseConfig,
  isFirebaseConfigured,
  hasCustomFirebaseConfig,
  saveCustomFirebaseConfig,
  clearCustomFirebaseConfig
} from './firebaseConfig.js?v=26';
import {
  setActiveAccountId,
  getActiveAccountId,
  hasAccountData,
  copyGuestDataToAccount
} from './storage.js?v=26';
import {
  closeOtherModals,
  bindModalBackdropClose,
  setAuthModalVisible
} from './modals.js?v=26';
import { byId, setText, setStatusMessage, syncInputValue } from './domUtils.js?v=26';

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

  const matched = findLocalAccountByUid(session.uid);
  if (!matched) {
    clearLocalSession();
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
    const matched = findLocalAccountByEmail(email);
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
    const duplicate = findLocalAccountByEmail(email);
    if (duplicate) {
      showAuthFeedback('このメールアドレスはすでに登録されています。「ログイン」タブをお試しください。', true);
      return;
    }
    const accounts = readLocalAccounts();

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
      updateLocalAccountDisplayName(currentUser.uid, nextName);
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
    clearLocalSession();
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

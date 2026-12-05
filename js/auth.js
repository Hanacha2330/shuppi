/**
 * ============================================================
 * auth.js ― Google・メールアドレス認証＆マイアカウント表示モジュール
 * ============================================================
 * Firebase Authentication（ブラウザ用公式 ES Module CDN）を利用して、
 * Google ログイン、メールアドレス＆パスワードでのログイン・新規登録、
 * パスワード再設定メール送信、マイアカウント表示、ログアウトを管理します。
 *
 * オフライン起動時や Firebase 未設定時でもアプリ本体が確実に動くよう、
 * Firebase SDK は必要なタイミングで動的に読み込む安全設計にしています。
 */

import {
  FIREBASE_SDK_VERSION,
  FIREBASE_CONFIG,
  isFirebaseConfigured
} from './firebaseConfig.js?v=16';
import {
  isSettingsOpen,
  isGuideOpen,
  isInstallModalOpen,
  isEditModalOpen,
  setSettingsVisible,
  setGuideVisible,
  setInstallModalVisible,
  setEditModalVisible,
  setAuthModalVisible
} from './modals.js?v=16';
import { byId, setText } from './domUtils.js?v=16';

/** 認証状態（未ログイン時は null） */
let currentUser = null;

/** ログインモーダル内のメールタブ状態（signin / signup） */
let activeAuthTab = 'signin';

/** 通信中ロックフラグ（二重送信を防止） */
let isBusy = false;

/** 初期化済み Firebase Auth インスタンスのキャッシュ */
let sdkPromise = null;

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
    return 'メールアドレス登録';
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

/**
 * モーダル内の通知メッセージを表示（または非表示）にします。
 *
 * @param {string} message
 * @param {boolean} [isError]
 */
function showAuthFeedback(message, isError = false) {
  const el = byId('auth-feedback-msg');
  if (!el) return;
  const text = String(message ?? '').trim();
  el.textContent = text;
  el.classList.toggle('is-error', Boolean(isError));
  el.hidden = text === '';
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
  if (!sdkPromise) {
    const baseUrl = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;
    sdkPromise = Promise.all([
      import(`${baseUrl}/firebase-app.js`),
      import(`${baseUrl}/firebase-auth.js`)
    ])
      .then(([appMod, authMod]) => {
        const app = appMod.getApps().length > 0
          ? appMod.getApp()
          : appMod.initializeApp(FIREBASE_CONFIG);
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
 * 認証の通信前チェックを行い、未設定・オフライン時はわかりやすい案内を表示します。
 *
 * @returns {boolean}
 */
function ensureAuthReadyForNetworkAction() {
  if (!isFirebaseConfigured()) {
    showAuthFeedback(
      'Firebase の設定がまだ入力されていないため、ログインは有効になっていません（ゲスト利用はそのまま使えます）。',
      true
    );
    return false;
  }
  if (!navigator.onLine) {
    showAuthFeedback('オフラインのためログイン通信ができません。通信環境を確認してください。', true);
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
  const signedIn = Boolean(currentUser);

  // 1. ヘッダーボタン表示
  const headerBtn = byId('btn-open-auth');
  const headerGuestIcon = byId('header-auth-guest-icon');
  const headerAvatarImg = byId('header-auth-avatar-img');
  const headerInitial = byId('header-auth-avatar-initial');
  if (headerBtn) {
    headerBtn.classList.toggle('is-signed-in', signedIn);
  }
  if (signedIn) {
    if (headerGuestIcon) headerGuestIcon.hidden = true;
    renderAvatarPair('header-auth-avatar-img', 'header-auth-avatar-initial', currentUser);
    setText('header-auth-label', currentUser.displayName || 'アカウント');
  } else {
    if (headerGuestIcon) headerGuestIcon.hidden = false;
    if (headerAvatarImg) {
      headerAvatarImg.hidden = true;
      headerAvatarImg.removeAttribute('src');
    }
    if (headerInitial) headerInitial.hidden = true;
    setText('header-auth-label', 'ログイン');
  }

  // 2. 設定モーダル上部のアカウント状態カード
  const settingsGuestIcon = byId('settings-auth-guest-icon');
  const settingsAvatarImg = byId('settings-auth-avatar-img');
  const settingsInitial = byId('settings-auth-avatar-initial');
  if (signedIn) {
    if (settingsGuestIcon) settingsGuestIcon.hidden = true;
    renderAvatarPair('settings-auth-avatar-img', 'settings-auth-avatar-initial', currentUser);
    setText('settings-auth-name', currentUser.displayName || 'アカウントユーザー');
    setText('settings-auth-sub', currentUser.email || getProviderLabel(currentUser));
    setText('btn-settings-open-auth', 'マイアカウント');
  } else {
    if (settingsGuestIcon) settingsGuestIcon.hidden = false;
    if (settingsAvatarImg) {
      settingsAvatarImg.hidden = true;
      settingsAvatarImg.removeAttribute('src');
    }
    if (settingsInitial) settingsInitial.hidden = true;
    setText('settings-auth-name', 'ゲスト利用中');
    setText('settings-auth-sub', 'ログインなしで利用中（データはこの端末に保存）');
    setText('btn-settings-open-auth', 'ログイン');
  }

  // 3. ログイン / マイアカウントモーダル本体
  setText('auth-modal-title', signedIn ? 'マイアカウント' : 'ログイン / 新規登録');

  const configNoticeEl = byId('auth-config-notice');
  if (configNoticeEl) {
    configNoticeEl.hidden = configured || signedIn;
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

  // ログイン済みプロフィール表示
  if (signedIn) {
    renderAvatarPair('account-avatar-img', 'account-avatar-initial', currentUser);
    setText('account-display-name', currentUser.displayName || 'アカウントユーザー');
    setText('account-email', currentUser.email || 'メールアドレス未設定');
    setText('account-provider-badge', getProviderLabel(currentUser));
  }

  // ボタンの有効/無効状態同期
  const disableAuthActions = isBusy || !configured;
  [
    'btn-auth-google',
    'btn-auth-signin-submit',
    'btn-auth-signup-submit',
    'btn-auth-reset-password'
  ].forEach((btnId) => {
    const btn = byId(btnId);
    if (btn) btn.disabled = disableAuthActions;
  });

  const signOutBtn = byId('btn-auth-signout');
  if (signOutBtn) signOutBtn.disabled = isBusy;
}

/**
 * Google アカウントでログインを実行します（ポップアップがブロックされた環境はリダイレクトへフォールバック）。
 */
async function handleGoogleSignIn() {
  if (isBusy || !ensureAuthReadyForNetworkAction()) return;

  showAuthFeedback('');
  setBusyState(true);
  try {
    const { auth, authMod } = await loadFirebaseAuthModules();
    const provider = new authMod.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await authMod.signInWithPopup(auth, provider);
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
 * メールアドレスとパスワードで既存アカウントにログインします。
 *
 * @param {SubmitEvent} event
 */
async function handleEmailSignIn(event) {
  event.preventDefault();
  if (isBusy || !ensureAuthReadyForNetworkAction()) return;

  const emailEl = byId('auth-signin-email');
  const passEl = byId('auth-signin-password');
  const email = String(emailEl?.value || '').trim();
  const password = String(passEl?.value || '');

  if (!email || !password) {
    showAuthFeedback('メールアドレスとパスワードの両方を入力してください。', true);
    return;
  }

  showAuthFeedback('');
  setBusyState(true);
  try {
    const { auth, authMod } = await loadFirebaseAuthModules();
    await authMod.signInWithEmailAndPassword(auth, email, password);
    if (passEl) passEl.value = '';
    showAuthFeedback('メールアドレスでログインしました。');
  } catch (err) {
    showAuthFeedback(mapAuthErrorMessage(err), true);
  } finally {
    setBusyState(false);
  }
}

/**
 * メールアドレスとパスワードで新しいアカウントを登録してログインします。
 *
 * @param {SubmitEvent} event
 */
async function handleEmailSignUp(event) {
  event.preventDefault();
  if (isBusy || !ensureAuthReadyForNetworkAction()) return;

  const nameEl = byId('auth-signup-name');
  const emailEl = byId('auth-signup-email');
  const passEl = byId('auth-signup-password');
  const confirmEl = byId('auth-signup-password-confirm');

  const displayName = String(nameEl?.value || '').trim();
  const email = String(emailEl?.value || '').trim();
  const password = String(passEl?.value || '');
  const confirmPassword = String(confirmEl?.value || '');

  if (!email) {
    showAuthFeedback('メールアドレスを入力してください。', true);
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

  showAuthFeedback('');
  setBusyState(true);
  try {
    const { auth, authMod } = await loadFirebaseAuthModules();
    const credential = await authMod.createUserWithEmailAndPassword(auth, email, password);
    if (displayName && credential?.user) {
      await authMod.updateProfile(credential.user, { displayName });
      currentUser = auth.currentUser || credential.user;
    }
    if (nameEl) nameEl.value = '';
    if (emailEl) emailEl.value = '';
    if (passEl) passEl.value = '';
    if (confirmEl) confirmEl.value = '';
    showAuthFeedback('アカウントを登録してログインしました。');
  } catch (err) {
    showAuthFeedback(mapAuthErrorMessage(err), true);
  } finally {
    setBusyState(false);
  }
}

/**
 * 入力中のメールアドレス宛にパスワード再設定メールを送信します。
 */
async function handlePasswordReset() {
  if (isBusy || !ensureAuthReadyForNetworkAction()) return;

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
 * ログアウトしてゲスト利用状態に戻ります（端末内の収支データはそのまま残ります）。
 */
async function handleSignOut() {
  if (isBusy || !isFirebaseConfigured()) return;

  showAuthFeedback('');
  setBusyState(true);
  try {
    const { auth, authMod } = await loadFirebaseAuthModules();
    await authMod.signOut(auth);
    showAuthFeedback('ログアウトしました（ゲスト利用に戻りました）。');
  } catch (err) {
    showAuthFeedback(mapAuthErrorMessage(err), true);
  } finally {
    setBusyState(false);
  }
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
 * @param {{ getCurrentMode?: () => string }} [options]
 */
export function setupAuth({ getCurrentMode } = {}) {
  const openAuthModal = () => {
    const mode = getCurrentMode?.();
    if (isSettingsOpen()) setSettingsVisible(false, mode);
    if (isGuideOpen()) setGuideVisible(false, mode);
    if (isInstallModalOpen()) setInstallModalVisible(false);
    if (isEditModalOpen()) setEditModalVisible(false);

    showAuthFeedback('');
    renderAuthUi();

    const defaultFocusId = currentUser
      ? 'btn-auth-done'
      : (isFirebaseConfigured() ? 'btn-auth-google' : 'btn-auth-continue-guest');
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
  byId('auth-modal')?.addEventListener('click', (event) => {
    if (event.target.id === 'auth-modal') {
      closeAuthModal();
    }
  });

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
  byId('btn-auth-signout')?.addEventListener('click', handleSignOut);

  bindAvatarErrorFallbacks();
  renderAuthUi();

  // Firebase 設定済みのときだけバックグラウンドで認証状態を監視する
  if (isFirebaseConfigured()) {
    loadFirebaseAuthModules()
      .then(async ({ auth, authMod }) => {
        try {
          const redirectResult = await authMod.getRedirectResult(auth);
          if (redirectResult?.user) {
            currentUser = redirectResult.user;
            showAuthFeedback('Googleアカウントでログインしました。');
          }
        } catch (redirectErr) {
          showAuthFeedback(mapAuthErrorMessage(redirectErr), true);
        }

        authMod.onAuthStateChanged(auth, (user) => {
          currentUser = user || null;
          renderAuthUi();
        });
      })
      .catch(() => {
        // オフライン時やCDN読み込み失敗時もアプリ本体・ゲスト利用には影響させない
      });
  }
}

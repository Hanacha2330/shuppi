/**
 * ============================================================
 * firebaseConfig.js ― Firebase 接続設定（あとから貼り付ける場所）
 * ============================================================
 * Googleログインおよびメール＆パスワード認証を使うための設定ファイルです。
 *
 * 【セキュリティについて】
 * このファイルの値（apiKey / projectId 等）は「どの Firebase アプリに繋ぐか」を
 * 表す公開前提の識別情報であり、秘密のパスワードではありません。
 * 不正利用の防止は Firebase 管理画面の「承認済みドメイン（hanacha2330.github.io 等）」
 * によってサーバー側で行われます。
 *
 * 【設定手順】
 * 1. Firebase Console (https://console.firebase.google.com/) で無料プロジェクトを作成
 * 2. 「ウェブアプリ（</>）」を追加し、表示される firebaseConfig の各値を下に貼り付け
 * 3. Authentication → Sign-in method で「Google」と「メール/パスワード」を有効化
 * 4. Authentication → Settings → 承認済みドメイン に「hanacha2330.github.io」を追加
 */

/** CDN から読み込む Firebase JavaScript SDK のバージョン */
export const FIREBASE_SDK_VERSION = '13.4.0';

/**
 * Firebase コンソールで取得した Web アプリ設定をここに設定します。
 * 未設定（空文字）のままでも、ゲストモードとして問題なくアプリを利用できます。
 */
export const FIREBASE_CONFIG = {
  apiKey: '',
  authDomain: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: ''
};

/**
 * ログイン機能に必要な最低限の Firebase 設定値が入力済みかどうかを返します。
 *
 * @returns {boolean}
 */
export function isFirebaseConfigured() {
  const requiredKeys = ['apiKey', 'authDomain', 'projectId', 'appId'];
  return requiredKeys.every((key) => {
    const val = String(FIREBASE_CONFIG[key] ?? '').trim();
    return val !== ''
      && !val.startsWith('YOUR_')
      && !val.startsWith('ここに');
  });
}

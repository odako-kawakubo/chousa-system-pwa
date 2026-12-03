/**
 * アプリ全体で共有する基本設定。
 * version は利用者へ表示する版、revision は同一version内の更新判定に使う。
 * HTMLへ番号を直書きしない。
 * v0.2.0.6 Q-22 建材IDの固有化・入力ID/表示No.の同期競合保護。
 */
export const appConfig = {
  appName: '調査システムPWA',
  version: '0.2.0.6',
  revision: '',
  mode: 'stable'
};

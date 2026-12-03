/**
 * アプリ全体で共有する基本設定。
 * version は利用者へ表示する版、revision は同一version内の更新判定に使う。
 * HTMLへ番号を直書きしない。
 * v0.2.0.4 Q-12 Undo/Redoを操作差分に限定し他端末の変更を保護。
 */
export const appConfig = {
  appName: '調査システムPWA',
  version: '0.2.0.4',
  revision: '',
  mode: 'stable'
};

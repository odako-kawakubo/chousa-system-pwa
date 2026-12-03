/**
 * アプリ全体で共有する基本設定。
 * version は利用者へ表示する版、revision は同一version内の更新判定に使う。
 * HTMLへ番号を直書きしない。
 * v0.2.0.3 写真の案件帰属・他端末表示・看板編集の整合性修正。
 */
export const appConfig = {
  appName: '調査システムPWA',
  version: '0.2.0.3',
  revision: '',
  mode: 'stable'
};

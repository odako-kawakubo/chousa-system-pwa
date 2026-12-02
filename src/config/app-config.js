/**
 * アプリ全体で共有する基本設定。
 * version は利用者へ表示する版、revision は同一version内の更新判定に使う。
 * HTMLへ番号を直書きしない。
 * v0.2.0 保存・同期安定化、複数棟・帳票・オフライン復元を統合した確定版候補。
 */
export const appConfig = {
  appName: '調査システムPWA',
  version: '0.2.0',
  revision: '',
  mode: 'stable'
};

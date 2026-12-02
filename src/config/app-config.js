/**
 * アプリ全体で共有する基本設定。
 * version は利用者へ表示する版、revision は同一version内の更新判定に使う。
 * HTMLへ番号を直書きしない。
 * v0.2.0.2 Q-07・Q-21 保存・同期・再起動時のデータ保護。
 */
export const appConfig = {
  appName: '調査システムPWA',
  version: '0.2.0.2',
  revision: '',
  mode: 'stable'
};

/**
 * アプリ全体で共有する基本設定。
 * version は利用者へ表示する版、revision は同一version内の更新判定に使う。
 * HTMLへ番号を直書きしない。
 * v0.2.0.1 開発基盤・共通CI・公開フロー整備（機能変更なし）。
 */
export const appConfig = {
  appName: '調査システムPWA',
  version: '0.2.0.1',
  revision: '',
  mode: 'stable'
};

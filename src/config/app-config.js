/**
 * アプリ全体で共有する基本設定。
 * version は利用者へ表示する版、revision は同一version内の更新判定に使う。
 * HTMLへ番号を直書きしない。
 * v0.2.0.11 Q-01 建材リストの端末保存失敗を検出・通知し、未確定の画面変更を防ぐ。
 */
export const appConfig = {
  appName: '調査システムPWA',
  version: '0.2.0.11',
  revision: '',
  mode: 'stable'
};

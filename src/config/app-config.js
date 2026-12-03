/**
 * アプリ全体で共有する基本設定。
 * version は利用者へ表示する版、revision は同一version内の更新判定に使う。
 * HTMLへ番号を直書きしない。
 * v0.2.0.5 Q-09 仕上表の構造追加の耐久保存・ID境界保護。
 */
export const appConfig = {
  appName: '調査システムPWA',
  version: '0.2.0.5',
  revision: '',
  mode: 'stable'
};

# CLAUDE.md — 技術構成文書（全AI共通）

この文書は、ChatGPT・Claude・Codexを含む**すべてのAIが参照する技術構成文書**です（ファイル名は既存のまま維持）。
作業権限・承認・開発フローは扱いません。それらは `docs/DEVELOPMENT_RULES.md` に従ってください。

@AGENTS.md

（↑ Claude Code が AGENTS.md を自動で取り込むための記述。他のAIは AGENTS.md を直接読む）

> 記載と現行コード（`src/`・`firebase.json`・`tests/`・GitHub Actions）が異なる場合は、現行コードを確認してユーザーに報告してください。この文書だけを根拠に構成を戻さないでください。

## 1. システム概要

- 小田原鉱石株式会社向けの石綿（アスベスト）事前調査の現場記録PWA
- HTML / CSS / JavaScript（ES Modules）。ビルドツール・bundlerは使わない
- Firebase Hostingで静的配信
- 業務データの正本はFirestore。端末内保存（IndexedDB）でオフライン作業と通信復帰後の同期を行う
- OneDrive：写真保存・案件情報連携・バックアップ
- Firebase AuthとMicrosoft Graph/MSALによる認証・外部連携（それぞれの認証責務を区別する）
- 複数端末（iPad・PC・スマートフォン）での共同編集

## 2. `src/` が唯一の正本

- アプリ本体の開発・修正はすべて `src/` 配下で行う。
- `firebase.json` の `hosting.public` は `"src"`。公開先を `.` に戻さない。デプロイ時に `src/` を直下へ展開する処理を追加しない。
- リポジトリ直下にアプリ本体のコピー（`app.html`・`js/`・`css/` 等）を作らない。
- 旧版（v0.15.10等）はこのリポジトリで管理しない。過去の挙動の確認には、ユーザーから提供された旧版ファイルを使う。

| URL | 実ファイル |
|---|---|
| `/` | `src/index.html`（`./app.html` へ遷移） |
| `/app.html` | `src/app.html` |
| `/js/...` `/css/...` `/config/...` | `src/` 配下の同名パス |
| `/version.json` | `src/version.json` |
| `/service-worker.js` | `src/service-worker.js` |

2026-12-02のdevelop直下には `404.html` が残るが、`manifest.json`・`service-worker.js` は存在しない。Hosting公開対象は `src/` のため直下の404.htmlも配信対象外。

## 3. モジュール構成

`src/app.html` は画面の土台に留め、機能ロジックを巨大なinline scriptに戻さない。

| ディレクトリ | 責務 |
|---|---|
| `src/js/app-init.js` | アプリ起動の唯一の入口 |
| `src/js/ui/` | タブ・ドロワー・モーダル・認証UI等の共通部品 |
| `src/js/finish-table/` | 仕上表のstate / view-model / renderer / controller / actions / history、建材使用箇所の導出 |
| `src/js/materials/` | 簡易リスト・建材リスト・統合／削除 |
| `src/js/records/` | Recordの構造・生成・正規化 |
| `src/js/store/` | Record Store |
| `src/js/projects/` | 案件・棟の管理、受信差分の適用 |
| `src/js/sync/` | 未送信キュー・同期 |
| `src/js/local-data/` | 案件データの端末保存（IndexedDB）、旧保存の取り込み、起動時の読込 |
| `src/js/firestore/` | Firestoreリポジトリ |
| `src/js/output/` | PDF・印刷・Excel出力（表示用の派生処理） |
| `src/js/record-view/` | レコード確認画面 |
| `src/config/` | Firebase / Microsoft / アプリ設定 |
| `src/css/` | 機能単位のスタイル |
| `src/js/photos/` | 写真管理・編集・表示・保存 |
| `src/js/camera/` | 撮影・電子看板 |
| `src/js/onedrive/` | OneDrive接続・ファイル操作 |
| `src/js/excel/` | Excel連携・転記 |
| `src/js/analysis/` | 分析結果取り込み |
| `src/js/settings/` | 設定管理 |
| `src/js/auth/` | 認証 |
| `src/js/pwa/` | PWA関連処理 |

### 責務の分離

- Store：Recordの保持・更新・購読
- ViewModel：Recordから表示用データを作る
- Renderer：DOMを描画する（Storeを直接書き換えない）
- Controller：ユーザー操作とStore更新をつなぐ
- 永続化・同期：対応するsync / firestoreモジュールが担う

## 4. Record方針

主Recordは次の3種類のみ。独立した部屋Recordは作らない。派生できる値は正本Recordから派生させ、同じ情報を複数の正本として持たない。

### finishRecord（仕上表）

- 1入力枠 = 1仕上表レコード（ランタイム上）
- **Firestoreへは疎保存**：初期構造はコードで生成して保存せず、変更されたレコードと、追加構造の復元に必要な最小限のレコードだけを保存する
- 部屋IDは構造に基づく。**部屋の途中挿入とIDの再採番は廃止**し、部屋は末尾追加を基本とする
- 建材との紐付けは `materialId`
- 内部IDを写真看板・帳票にそのまま表示しない

### materialRecord（建材）

- `materialId` は固定。建材No.は現在の一覧位置
- 部位・使用箇所はfinishRecordから派生する。現行main・developの `serializeMaterialRecord` は `part` と `usageLocation` をFirestoreへ保存している。保存継続の要否・受信後の再計算との整合性は未確認事項としてHANDOFFに記録する。
- 通常UIは `status = active` のみ表示。`merged` / `deleted` は履歴として残す
- 建材・採取・分析は案件全体で共通（棟に属さない）

### photoRecord（写真）

- 写真本体（端末IndexedDB・OneDrive）とFirestoreのメタ情報を分離
- 目視写真：部屋・部位の位置情報を基準にし、`materialId` を正本として持たない。v0.2.0では区分・部屋位置・部位枠に加え、B棟以降の棟IDも含む。A棟は従来キーと互換。部位枠1〜4は部位枠で、5〜6は実際の部位名も含めて識別する（`records/photo-record.js` の `getVisualPhotoTargetKey`）。
- 採取写真：`materialId`、採取場所（部屋の内部参照を保持）、採取枝番、試料No.、部位、撮影区分
- 撮影区分のUI表示：施工前 / 施工中 / 施工後 / 断面

### 複数棟（v0.2.0正式版）

- 1案件に複数棟。棟IDと棟名称を分ける（名称は表示用で、IDを変えない）
- A棟は従来IDとの互換を維持し、B棟以降は棟を識別できるIDにする
- 仕上表と写真タブの棟選択は独立
- 棟削除機能はなし。棟追加はUndo/Redoの対象外
- オフラインで複数端末が同じ案件に同時追加した場合のID衝突は、運用で回避する（検出機能はない）

## 5. 保存・同期の原則

### 確定済みの基本設計

- Firestoreを業務データの正本とし、端末スナップショット・未送信キューで圏外作業と復帰同期を扱う。
- 仕上表は疎保存と変更履歴、建材・写真はレコードと更新時刻による同期を基本とする。
- 項目単位の競合処理には `fieldEditedAt` を使う。全経路の正しさは別途検証する。

### 端末保存（v0.2.2.21〜、レビュー前）

- 案件・3レコード・同期位置（`project-store.js`）、未送信（`unsent-queue.js`）、仕上表の同期用控え（`project-record-persistence.js`）はメモリ上で同期的に更新する。IndexedDBへの書込は `local-data/local-persistence.js` だけが行う。
- 変更側は `markLocalDataDirty()` で登録する。書込は案件単位で、その時点の全変更を1つのtransactionにまとめる。変わったレコードだけを書く。
- `persisted: true` は「保存対象として受け付けた」こと。**保存の完了が必要な処理は `flushLocalData()` を待つ**（案件を閉じる・切り替える、作成・読込・削除、ページ移動、再読み込み、送信前、未送信の消去前）。
- 編集処理の途中で保存完了を待たない。待つ間に次の入力が古い内容から作られ、先の入力が消える（`tests/quick-edit-safety.mjs`）。
- 案件データをlocalStorageへ書かない。旧保存は初回起動で1回だけ取り込み、変更も削除もしない。
- 同じ案件は1画面だけで開く。古い画面からの保存は拒否する。

### v0.2.0で本番反映された保存・同期の実装（自動テスト合格、実機の詳細は未確認）

以下はv0.2.0の実装方針。公開・CI合格と全異常系の実機検証は区別する。今後の未確認事項はHANDOFFを参照する。

- 端末への永続化を先に行い、その後にネットワーク送信する
- 未送信キューの削除は、送信した内容と一致する場合に限る（送信中の新しい編集を消さない）
- 受信データは、端末に永続化できたことを確認してから同期カーソルを進める
- 関連する複数レコードの変更は、一つの操作としてまとめて永続化・送信する
- 帳票用の集約処理は表示用の派生処理とし、元レコード・ID・同期データへ書き戻さない

## 6. UI上の注意

- 仕上表・建材リストでは、Apple Pencilの単純タップとスクロールドラッグを区別し、ドラッグ中に編集を開始しない
- 編集セルの再描画でカーソル位置や選択状態を壊さない

## 7. 認証・秘密情報

- Microsoft Graphのaccess tokenの保存先・寿命・ログ出力は現行認証コードを確認する。秘密情報を永続化・出力する変更は承認なしに行わない。
- client secret・service account key・access token等をコミットしない
- Firebase Web API keyはクライアント設定として扱う

## 8. バージョン表記の更新箇所

バージョンを変更するときは、次の箇所を同時に更新する（Service Workerのキャッシュ更新に必要）。

- `src/config/app-config.js`
- `src/version.json`
- `src/service-worker.js`

## 9. ローカル確認とテスト

- リポジトリ直下に `package.json` はなく、静的配信構成である
- ローカル確認：

```bash
cd src
python -m http.server 8000
# http://localhost:8000/ から index.html 経由で app.html が開く
```

- テスト：`tests/*.mjs` をNode.js（22・24）で実行する。標準CIの実行内容の正本は `.github/workflows/test-work.yml` とする。技術運用の詳細は `docs/TECHNICAL_OPERATIONS.md` を参照する。全ての過去テストを無条件に一括実行するのではなく、現行ワークフローの対象と追加検証を確認する。

## 10. その他

- ユーザー向け文言・コードコメント・開発メモは原則として日本語
- `docs/` には過去の計画メモも含まれる。古い文書だけを根拠に構成を変更しない

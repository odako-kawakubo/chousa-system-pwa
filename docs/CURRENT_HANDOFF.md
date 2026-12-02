# しらべ — 現在地

> **上書き型の文書。** 古い進捗は整理し、現在進行中の作業は作業単位のブロックで保持する。各担当は自分のブロックだけ更新し、共通欄は実際のGitHubの状態から更新する。更新直前に最新版を取得し、並行作業を上書きしない。履歴はコミットと変更履歴で追う。
> 承認時・完了時・中断時に更新する。更新の内容は完了報告（DEVELOPMENT_RULES 7.3）と同じ。
> 再開時は、記録・ユーザーの最新指示・実際のGitHub上の状態を照合してから継続する。

最終確認：2026-12-02　更新者：ChatGPT（A＋B引継ぎ・develop実装確認）

## 1. バージョン・ブランチ・共通状況

| 項目 | 内容 |
|---|---|
| 本番（main） | v0.2.0 / `7ad51610469c92c0373a62347f5e5f08bdc52626`（今回変更なし） |
| 開発（develop） | v0.2.0.1 / `34ee5fcae3b679bbc68b4ca9ac6db26bde4f4580`（検証済み公開対象SHA。後続の完了記録コミットは別） |
| レビュー（review/current） | v0.2.0.1 / `34ee5fcae3b679bbc68b4ca9ac6db26bde4f4580`（公開成功） |
| main・developの関係 | 検証済みSHA時点でdevelopが13コミット先行・behind 0。差分は文書・Workflow・テスト、src/差分なし |
| 本番デプロイ | [run 46783881696](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46783881696) 成功 |
| develop CI | [run 46818635439](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46818635439) Node 22・24成功（v0.2.0.1） |
| review | [run 46818686774](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46818686774) 共通CI・Firebase配信成功。従来URL。実機未確認 |
| 正式版タグ | タグ参照一覧は空、v0.2.0タグ参照404。未作成 |
| 次の開発 | 通常開発へ移行。次回レビュー版はv0.2.0.2を想定 |

## 2. 作業別ブロック（承認範囲・状態）

### v0.2.0 複数棟・保存同期・正式版反映（別スレッド担当）

- 状況：ユーザーから正式版反映完了の報告あり。本番公開とCIの成功、当時のmain・developの一致をGitHubで確認した。その後レビュー用Actionsのみ変更した。以前の11Mの不合格は現在のCI結果ではない。
- 実装対象（履歴から確認）：複数棟、関連レコードの一括処理、未送信キュー、受信・復元・同期カーソル、保存失敗の保護、回帰テスト。
- 承認範囲の詳細・実機検証結果：担当スレッドの記録と最新のユーザー指示を照合すること。過去の承認を次の作業に流用しない。
- 今後の確認：Firestore実通信、オフライン再起動・通信復帰、複数端末の共同編集、複数棟と帳票の実機回帰。全項目の実施済み判定は本スレッドでは未確認。
- 建材の派生値 `part`・`usageLocation` がFirestoreに保存される設計意図と、仕上表・受信後の再計算の整合性を確認候補とする（修正は別途承認）。
- v0.1.9.1のM-01〜M-09、H-01〜H-06の逐条の完了判定は未確認。

### 開発体制・関連6文書の改定（本スレッド担当）

- 承認済み：main→develop取り込み、開発用CIとレビュー公開の分離、review/current新設、対象 `87de0bcb` のレビュー公開。今回の文書更新を進める指示あり。main・本番・Firebase設定・アプリ本体の変更は対象外。
- 実施結果：mainをdevelopへfast-forward（`ca6f9db1` → `7ad51610`）。旧自動レビュー公開が起動したため、以後は分離構成へ移行した。
- `a6f91287`：レビュー自動公開をdevelopから分離、旧 `deploy-review.yml` をdevelopから削除。`review` 単体は既存review/*との競合で作成不可（HTTP 422）。ユーザー承認後、`87de0bcb` で `review/current` に統一。
- developのCI合格、承認前の自動公開が起動しないこと、review/currentの新設と承認後のfast-forward、公開前再テスト、固定URLでの公開成功を確認。ユーザーは実機起動を確認済み。詳細な機能テストは未実施。
- 状況：3ブランチ構成は動作確認済み。6文書の更新案を作成。文書の適用・プロジェクト指示の差し替えが残る。

### A＋B 開発基盤・安全な実機テスト環境整備（引継ぎ担当）

- 承認：2026-12-02、A＋Bの実装・テストを進める指示あり。ユーザーが承認済み範囲の引継ぎ・再承認不要を明示。対象は旧Workflow整理、共通CI、公開保護・AI権限、タグ運用確認、既存Firebase内のテスト案件／OneDrive分離の確認・整備。Firebaseプロジェクト完全分離、PWA更新、保存同期・Record仕様の変更、レビュー公開・本番公開は対象外。
- 再開時：develop `27d9b016bc29d728bd3ca85a1c389fe69b00bde2`、リポジトリ読取・push・Actions結果とログ取得可。管理設定の実際のアクセスは制限あり（下記）。main/review/currentは変更しない。
- A-1／A-2実施済み：develop・review・今後のmainの回帰テストを `tests/run-regression.sh` に共通化、旧本番の14ステップを `tests/run-legacy-regression.sh` へ移行。固定版チェックを動的整合・本番正式版ゲートへ整理。旧11D/E/FもCIに追加、11Cは11A経由、11Mはintegration-sharedで置換し旧ファイル削除。旧14Workflowをdevelopから削除（旧ブランチは保持）。旧grep検証は同等の挙動テストが整うまで保持。
- A-3実施済み（develop上の構成のみ）：main公開前の現在SHA照合、Node 22/24共通CI、review公開jobだけにstatuses: writeを限定。新 `workflow-contract.mjs` で3本の起動条件・SHA照合を検証。main・review/currentは既存の公開済みコミットのまま。
- A-4未完了：3ブランチprotected=false、rulesets空。接続のリポジトリ情報はadmin/push=trueだが、main保護詳細APIは403、review/current詳細はURL制約400。管理設定の書込みツールなし。旧Workflowのリポジトリ側無効化、main・review/currentの保護、通常AIと限定公開権限の分離は管理者側の残作業。mainに旧deploy-review.ymlと旧同名レビュー手動経路が残る。
- A-5確認済み：タグ一覧は空、v0.2.0タグ参照404。本番SHA `7ad51610` に対するタグ作成は未実施（タグ作成手段なし）。
- B確認・モック検証済み：FirestoreのtestProjectsルート、3Record・履歴・端末・テスト削除、同一IDの異環境キュー拒否、サンプルのOneDrive非接続を `tests/environment-boundaries.mjs` で検証。通常の案件作成・一覧はproduction固定、OneDriveはtest/production共通ルートと案件ID別binding。稼働中のFirestoreルール・実権限・テスト用OneDriveルートは未確認。既存アプリで安全な実通信テストの分離は未完了。実データへの書込みや削除は行っていない。
- テスト経過：`d2c5ed7c` [46815235910](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46815235910) 合格。全CI共通化 `a21bd3db` [46815616843](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46815616843) 不合格（旧11F写真テストの旧引数・保存経路依存）。現行挙動に合わせたテスト修正 `45895348` [46815787124](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46815787124) Node 22/24合格。旧Workflow削除と境界テスト `bc0541d1` [46816051361](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46816051361) 不合格（新テストのYAML抽出不具合）。抽出修正 `a6c0fc8a` [46816125460](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46816125460) Node 22/24合格、両方のログで新境界検証・旧本番検証の実行を確認した。
- 対応上の判断：一時的にdevelopのCI結果をcommit statusへ書くjobを追加したが、実行一覧APIで取得できることが判明し、権限最小化のため削除した。旧テストの必要な検証を無効化して合格させる変更は行っていない。
- 状態：Aのdevelopコード整備・共通CI・Bの非接続モック検証は合格。2026-12-02のユーザー最新指示により、開発継続性を最優先し、ブランチ保護・AI権限は現行維持。Firebase・OneDriveも現行構成を維持し、サンプル案件・専用テスト案件を活用する。専用環境新設・ルーティング改修・実機機能検証は開発基盤の完了条件から外す。実案件での試験は禁止、実通信時の対象案件・保存先確認は引き続き必要。旧公開経路の管理側無効化は未実施、使用禁止を維持し次回承認済みmain更新時に新設定へ置換。タグは次回正式版から対応。管理APIの403は管理設定に限られ、通常開発を止める理由にしない。新共通CIによるレビュー公開の実行確認のみ残る。公開は別途承認。

- 最終整理：develop `c41c69c3006c6f1b77c66e93a6731a70600e0240` のCI [46816320817](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46816320817) Node 22/24合格、main/review/currentは従来SHAのまま。3Workflowの起動条件を再照合。今回のユーザー指示に沿って担当ブロックを更新し、他担当の記録は保持する。下部の旧検討事項は本ブロックの最新決定を優先する。src/・版番号・権限・公開環境は変更しない。

- 追加承認（2026-12-02）：ユーザーがv0.2.0.1の版番号更新、自動テスト合格後のreview/currentへのfast-forward・レビュー公開を明示承認。基点 `a97ef7978c133ab337d7f4b6f99b6941ef10b6ce` のCI [46818239784](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46818239784) Node 22/24合格。変更は版番号・アプリキャッシュ名・本担当記録のみ。main、本番公開、機能変更、データ構造変更は対象外。版更新後のCI結果を確認してから公開する。

- 完了（2026-12-02）：v0.2.0.1、公開対象SHA `34ee5fcae3b679bbc68b4ca9ac6db26bde4f4580`。develop CI [46818635439](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46818635439) とレビュー公開 [46818686774](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46818686774) はNode 22/24・SHA照合・Firebase配信すべて成功。review/currentを非強制fast-forwardし、firebase-review statusで従来URLを確認。有効期限2027-01-01（CLI表示）。配信先version.jsonとService Workerの直接取得はWebツールのアクセス制約で未確認、端末キャッシュ・実機機能は未検証。main `7ad51610469c92c0373a62347f5e5f08bdc52626` / v0.2.0は変更なし。開発基盤の承認範囲は完了、通常開発へ移行可。旧公開経路・権限設定・タグは前記方針に従う。今回の完了記録のみdevelopに追記し、review/currentは公開済みSHAを保持する。

### 途中報告後の作業継続ルールの明文化（本スレッド担当）

- 承認：2026-12-02、ユーザーが AGENTS.md と DEVELOPMENT_RULES.md への追記を承認。文書のみ変更し、A＋B担当の作業範囲・アプリ本体・ワークフロー・公開設定・main・review/currentは変更しない。
- 開始時：develop `26970dae0be11c450fc1eeaafba8d1d47fcf4deb`、[CI 46813513510](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46813513510) 合格。現行の全ワークフローの起動条件を照合し、developへの文書pushはテストのみと確認。
- 変更：AGENTS.md の最重要原則と DEVELOPMENT_RULES.md 2.3に、途中報告後の継続・次の作業を宣言するだけでの終了禁止・実行不能時の具体的な報告を追記。文書の差分確認と反映後CIで検証する。
- 本コミットのCI結果は反映後にGitHubで確認する。レビュー公開・本番公開は対象外。並行するA＋Bの進捗は上の担当ブロックを参照。

## 3. main側修正の取り込み

v0.1.9.11.1〜11.3の修正とv0.2.0本番公開時のワークフロー修正はdevelopへ取り込み済み。新しいレビュー用ワークフローはdevelopのみで確定、mainには次回の正式版・本番公開承認時に取り込む。今後の本番個別修正は取り込み要否を記録する。

## 4. 次の作業

1. 6文書を確認し、developに反映する。文書コミットと検証済みアプリ・公開SHAを区別する。
2. 文書反映後のCI・レビュー未公開を確認する。
3. ChatGPTプロジェクト指示を差し替え、新ルールで次の開発を開始する。

## 5. 別途検討事項（未承認）

- **優先度高：安全な実機テスト環境。** Firestoreのテスト案件作成経路・アクセス権限と、OneDrive側のテスト案件／保存先の分離を確認・整備する。現時点で通常案件作成はproduction。外部非接続サンプルでは実通信検証はできない。本番案件での試験は行わない。今後の優先課題として扱い、既に公開済みのv0.2.0に遡って確定条件とはしない。
- **優先度高：公開権限の技術的保護。** review/current・mainのブランチ保護と、旧公開経路の停止・整理を別途確認する。現在の承認は運用ルールによるもので、GitHub側の強制的な承認ゲートは未整備。
- **優先度高：mainのブランチ保護、AIツールの権限設定。**
- Firebase環境自体の分離、旧ワークフローの整理、`test-work.yml` の名称変更。

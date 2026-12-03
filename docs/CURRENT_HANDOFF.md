# しらべ — 現在地

> **上書き型の文書。** 古い進捗は整理し、現在進行中の作業は作業単位のブロックで保持する。各担当は自分のブロックだけ更新し、共通欄は実際のGitHubの状態から更新する。更新直前に最新版を取得し、並行作業を上書きしない。履歴はコミットと変更履歴で追う。
> 承認時・完了時・中断時に更新する。更新の内容は完了報告（DEVELOPMENT_RULES 7.3）と同じ。
> 再開時は、記録・ユーザーの最新指示・実際のGitHub上の状態を照合してから継続する。

最終確認：2026-12-03　更新者：ChatGPT（Q-22 R001方式への仕様修正・未確定条件の整理）

## 1. バージョン・ブランチ・共通状況

| 項目 | 内容 |
|---|---|
| 本番（main） | v0.2.0 / `7ad51610469c92c0373a62347f5e5f08bdc52626`（今回変更なし） |
| 開発（develop） | v0.2.0.6 / `dea2bdff63ec8e669f06c52e6c9356ac79103d84`（Q-22修正・自動テスト合格。HANDOFF追記は別コミット） |
| レビュー（review/current） | v0.2.0.5 / `012b2315c434318f77ceb6224b703ab8381cec5b`（Firebase配信成功・実機未確認） |
| main・developの関係 | Q-22のCI合格時点でdevelopはreview/currentより5コミット先行、behind 0（HANDOFF追記前）。mainは変更なし |
| 本番デプロイ | [run 46783881696](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46783881696) 成功 |
| develop CI | [run 47012745591](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47012745591) Node 22・24とも成功（Q-22 v0.2.0.6開発版） |
| review | [run 47009295004](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47009295004) v0.2.0.5 Node 22/24・Firebase配信成功（firebase-review status成功） |
| 正式版タグ | タグ参照一覧は空、v0.2.0タグ参照404。未作成 |
| 次の開発 | Q-22はユーザー指示により建材IDをR001方式へ再確定。現在のM-UUID試作は置換待ち。R番号帯の事前予約に伴う欠番・オフライン端末の制約について方針確認が必要。公開禁止 |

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


### v0.2.0.2 Q-07・Q-21 端末データ保護（本スレッド担当）

- 承認：2026-12-03、ユーザーがQ-07とQ-21を一組の修正範囲として承認し、開発版の番号更新を指示。対象は案件JSON取込時の未送信データ保護、Firestore送信ack前後の端末Snapshot・未送信キューの整合性、同内容の受信時の保存、直接関係するテスト・版番号・引継ぎ記録。UI仕様・Record ID/構造・OneDrive・他のQ項目・レビュー公開・本番公開は対象外。
- 開始時：develop `d9be446d78c49e80445257f57beea834d42264ba`。GitHubの読取・書込権限、Actions結果・ログ取得を確認。開発CIはdevelop pushのテストのみで公開は起動しない。
- Q-07：`src/js/sync/unsent-queue.js`に案件単位の単一永続書込み `replaceUnsentForProject` を追加。`src/js/projects/project-transfer.js`で破壊的な全削除→個別追加を廃止し、環境区分を検証。受信側の未送信Recordと端末側の未送信RecordをSnapshotへ重ね、同一Recordは端末側を優先。キューを先に安全に確定しSnapshot確定を確認、失敗時は旧キューの復旧を試みる。クラッシュ窓では未送信キューを残し再起動時の復元を可能にする。
- Q-21：`src/js/firestore/firestore-repository.js`で送信成功後の未送信キューack前に、`src/js/sync/project-record-persistence.js`のSnapshot永続化ガードを呼ぶ。保存失敗時はキューを削除せず、Firestore送信成功とローカル確定失敗を区別する。`src/js/projects/project-record-apply.js`で受信内容が同一でも端末Snapshot保存を確認し、失敗時はdurable=falseにする。`src/js/projects/project-store.js`で既存Snapshot保存失敗時のメモリ上のロールバックを整備。
- v0.2.0.2：`src/config/app-config.js`、`src/version.json`、`src/service-worker.js` の版表示とキャッシュ名を整合。
- テスト：`tests/integration-shared.mjs`に失敗注入・案件間分離・JSON取込ロールバック・ローカル優先・ack前のSnapshot確定検証を追加。`tests/run-legacy-regression.sh`の旧実装に依存した文字列検査を新方式へ更新。Snapshot保存失敗時の旧テスト期待値を、ロールバックする安全仕様へ更新。既存チェックの無効化はなし。
- 開発コミット：実装 `8b8c76b560218d3e0fb8e27506c76093bdcdc489`、テスト期待値修正 `f291f49b1d9bd1c86189f06e4490e3a30746e387`。実装直後のCI [46996407439](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46996407439) は旧Snapshot失敗期待値（メモリ保持）により不合格。修正後の [46996487938](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46996487938) はNode 22/24とも合格、Q-07/Q-21専用テストのPASSをジョブログで確認。
- 未実施：Firestore実通信、実iPad/PC/スマートフォンでの圏外再起動・二端末編集・端末強制終了、保存容量不足の実機検証。稼働中Firestore権限とOneDrive分離は未確認のため、本番案件で試験しない。
- レビュー公開：2026-12-03、ユーザーが直前に提示したv0.2.0.2のレビュー公開を明示承認。公開対象 `b083e3c62b93c8be457df2917cdcc062ccc9ab6c` はdevelopのCI [46996599902](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46996599902) のNode 22/24合格済み。review/currentの旧SHA `34ee5fcae3b679bbc68b4ca9ac6db26bde4f4580` から非強制fast-forwardし、レビュー公開Actions [46996802877](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46996802877) のNode 22/24・deploy-reviewがすべてsuccess。GitHub commit status `firebase-review` がsuccessで固定URL `https://odako-chousa-system-pwa--review-t7h7oo97.web.app` を返した。レビュー配信は完了。
- 公開後検証：配信先 `version.json` / `service-worker.js` の直接取得はWeb側アクセス制約により未確認。iPad・PC・スマートフォンでの実機起動、圏外再起動、複数端末同期、Firestore実通信は未検証。レビューと本番はFirebaseプロジェクトが共通であるため、実案件をテストに使用しない。main `7ad51610469c92c0373a62347f5e5f08bdc52626` は変化なし。本番公開・版の正式確定は未承認、未実施。
- HANDOFF追記のためのdevelopの新規コミットは公開対象とは別であり、review/currentは検証済みSHA `b083e3c62b93c8be457df2917cdcc062ccc9ab6c` を維持する。


### v0.2.0.3 写真保存・他端末表示・看板編集（本スレッド担当）

- 承認：2026-12-03、Q-11・他端末の写真/サムネイル取得不良・拡大画像表示・看板編集で前画像が残る不具合を同じ開発版で修正する提示に対し、ユーザーが「うんそれでいこうかな」と回答。解析で判明した原因と関連する既存経路までを対象とする。Q-17など新調査モード、PDF性能、写真ID/Recordスキーマ変更、OneDrive既存ファイルの移動・削除、レビュー/本番公開は対象外。
- 開始時：develop `1d73d3c7a965433d069f0831457c29463784d3e8`、review/current `b083e3c62b93c8be457df2917cdcc062ccc9ab6c`、main `7ad51610469c92c0373a62347f5e5f08bdc52626`。GitHubのread/push権限とActions結果・ジョブログ取得を確認。developのpushは共通テストのみで公開なし。
- Q-11：`photo-record-actions.js`の外部取込とカメラ保存で開始時の案件IDを保持、IndexedDB `saveCapturedPhoto`に明示指定して別案件のBlob/Record誤帰属を防ぐ。案件切替後は現在の写真Store・previewへ混入させず、開始案件への写真メタデータ同期を後送。IndexedDBがBlob+Recordを一括保存するため旧追加 `updateCameraPhotoRecord` 重複書込を除去。`camera-controller.js`もシャッター開始時の案件を引き継ぎ、`photo-controller.js`のpicker contextに開始案件IDを保持。
- 他端末表示：`photo-remote-reader.js`で既存OneDrive物理参照優先。参照欠落または404時のみ、その案件の対象画像種別フォルダで正式名/写真ID由来の衝突回避名が一意一致するファイルを読み取り取得。曖昧な複数一致は拒否。Graph thumbnailが失敗した場合、完成画像本体を取得して一覧表示を試行。Graph権限、認証、OneDrive folder接続、404/参照不足の理由をUIへ区別表示。
- 画像復元：`photo-viewer-source.js`・`photo-original-source.js`は他案件projectIdのBlobを使用せず、ファイル参照が欠けていても上記の一意探索を試みる。見つけたdriveId/itemIdで端末cacheへ保存。IndexedDB読込・保存失敗時も取得済みBlobの表示を妨げない（実cache失敗はconsoleで通知）。OneDriveやFirestoreの業務データは直接変更しない。永続的なFirestore参照の自動補修はこの版では実施しない。
- UI：`photo-preview-manager.js`・`photo-renderer.js`・`photo-interactions.js`・`photo-viewer.js`・`photo-controller.js`・`css/photos.css`でサムネイルと拡大写真の失敗理由・再取得操作を追加。失敗ループを止め、明示的な再試行と新しい参照到着で再取得できる。通常の画像がある場合は従来どおり表示。
- 看板編集：`photo-board-editor.js`で写真/編集session切替時に旧canvasをクリアし、session/image revisionで非同期の古いdecode結果を破棄。読み込み中の画面表示を追加。既存の写真元画像・編集Recordは変更なし。
- v0.2.0.3：`src/config/app-config.js`、`src/version.json`、`src/service-worker.js`の版とキャッシュ名を更新。
- テスト：新規`tests/photo-safety-v0203.mjs`を共通テストへ統合。旧`tests/multi-building-11F-photo.mjs`はIndexedDB重複書込除去に合わせ操作順の期待値のみ更新。旧`tests/run-legacy-regression.sh`は旧`const stored = ...`文字列検査を、案件IDチェック付きStore反映の検証へ変更。無関係な回帰検査の無効化はなし。
- 実装：develop `6cc1ea27ac1517ddaefeaec1e06ee12fac934130`。Actions [47000963275](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47000963275) はNode.js 22・24とも成功。両ログでOneDrive参照探索/サムネfallback/403/404/曖昧一致、他案件画像cache隔離、保存失敗、Q-11複数写真+撮影案件切替、看板旧decode防止の専用テストPASSを確認。
- 未実施：現物のOneDrive/Microsoft Graph実通信、稼働中Firestoreの写真Record参照状態、画像の実機表示・実端末キャッシュ更新、同時複数端末、実案件での検証は未実施。既存OneDriveファイルとFirestore業務データを操作・削除していない。サムネイルの「常時表示」はOneDriveが利用でき、参照または一意探索が成立する場合の期待動作で、権限不足や一致なしは失敗表示とする。
- 2026-12-03追加要望：正式版v0.2.0で同じ案件の写真サムネイルが表示されず、看板編集で黒画面になる一方、レビュー版v0.2.0.2は編集可能とのユーザー報告。mainとreview/currentの看板編集・元画像取得コードが同一であることを確認。端末側ブラウザストレージ/同期Snapshot・OneDrive認証/参照IDなどの違いを疑うが、実端末内の状態は読めないため根本原因は未確定。ユーザーの「それも込みで修正」「どんどん進めよう」の方針に従い、承認済みv0.2.0.3写真読取・安全表示範囲で追加修正。
- 追加修正：`photo-board-editor.js`・`photo-board-editor-interactions.js`・`photo-controller.js`・`css/photos.css`で、元画像取得/デコードの失敗時に黒Canvasを放置せず、失敗理由・再取得ボタンを表示。画像が準備できるまで編集/保存を止め、古いentryは有効化しない。初回読込失敗後も編集UIを維持し、閉じるか再取得を選べる。スワイプによる別写真移動・後続再取得を可能にする。元画像未準備では `saveSession_` を拒否。`photo-remote-reader.js`でレガシーの文字列 `undefined`/`null` を有効OneDrive itemIdと認めず、既存の案件フォルダ一意探索へ渡す。OneDrive既存ファイルやFirestore業務データへの書込みはしていない。
- 追加テスト：`tests/photo-safety-v0203.mjs`へ旧参照欠損からの一意探索、originalフォルダ確認、読込失敗中の安全な編集UI・再取得成功、初回読込失敗時の画面維持、disabled既存状態の復元、実イベント経由の再取得ボタン動作を追加。Actions [47002810949](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47002810949) はテスト用表示関数の引数デフォルト不一致（本体ではなくmockの問題）で不合格、テストstubを仕様どおりに修正後 [47002891589](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47002891589) と [47002980979](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47002980979) はともにNode.js 22/24が合格。最終ジョブログで写真専用新規ケースをPASS確認。
- 追加コミット：本体/テスト `b0c68f67e8284a0db02d252b7105ad5d088cbb3f`、テストstub修正 `f4d23325ddfdda1cffd6c99f04aa40486bd9ba15`、再取得イベント検証 `ffd724f40d4e022fbfa89df0ea4221fdf02a943d`。
- 確認事項：元画像がMicrosoft認証・権限・未接続binding等で取得不可なら自動復旧は保証できない。レビュー版と正式版のデータ差による実症状の根本原因は未確認であり、「正式版問題解消」とは扱わない。Service Workerのキャッシュ削除・端末データ消去など未送信データを破壊し得る操作は未実施。安全なテスト用OneDrive/Firestore分離が未確認なので本番案件での試験はしない。
- **レビュー公開完了（2026-12-03）**：ユーザーから「うんレビュー公開していいよ」と明示承認。developのCI合格済み `ffbd39410bf754d0f7217900b5f9a1fc8e09e918` へreview/currentを旧 `b083e3c62b93c8be457df2917cdcc062ccc9ab6c` から非強制fast-forward。GitHub Actions [47003675964](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47003675964) にてNode.js 22/24テスト・deploy-reviewすべて成功、GitHub `firebase-review` commit status成功。固定公開URL `https://odako-chousa-system-pwa--review-t7h7oo97.web.app/app.html`（Firebase CLIログのChannel URLが一致）。CLIによる公開成功は確認したが公開先 `version.json` 直接取得はWebツールのアクセス制約で失敗。FirebaseのCloud上のアプリと実機表示・OneDrive実通信・元の正式版固有問題の回復は未確認。main `7ad51610469c92c0373a62347f5e5f08bdc52626` は変更なし。正式版確定・本番公開は未承認・未実施。

### v0.2.0.4 Q-12 仕上表Undo/Redoの他端末編集保護（本スレッド担当）

- 承認：前段でQ-12を次の優先作業と説明したところ、ユーザーは「うん続けて進めていこう」と開発継続を指示。その後、現行コード解析と5項目（現状原因・変更点・範囲・対象外・検証）で修正対象を説明。対象はQ-12の差分Undo/Redo、競合・保存失敗・通常入力・構造追加・写真参照の保護。Q-09/Q-22の実装、新機能、Firestoreデータ移行、レビュー・正式版公開は対象外。
- 原因：旧`finish-table-history.js`は全finish/materialのbefore Snapshotのみ記録。controllerがUndo/Redo時`replaceAll`し、別端末の変更や新規Recordを消去した状態を正本として差分同期していた。通常focusoutは変更をStoreへ確定する前に履歴記録していたため、新差分方式のままではUndoできない経路があった。
- 修正：`finish-table-history.js`は変更前後の履歴と案件IDを保持し、Undo/Redoは`peek`→差分キュー確定・Store変更→`commitUndo/Redo`の順に履歴cursor移動。`finish-table-history-persistence.js`は当該操作で変えた項目とRecord IDだけを復元し、無関係な遠隔項目・部屋・建材を保護。同じ項目が競合（同じ値で新しい編集時刻を含む）した場合は`HISTORY_CONFLICT`で全操作を中止。新規建材Undoはstatus tombstoneとして同期し、他のfinish/photo Recordが参照する建材は削除拒否。新規部屋Undoも他端末/写真の使用中は削除を拒否する一方、既存部屋の入力行Undoは維持。通常blurと候補選択/明示確定は保存後の差分を履歴にする。遠隔受信が編集中に割り込んだ場合、その入力のUndo履歴を登録しない安全側の動作とする。
- 影響ファイル：`src/js/finish-table/{finish-table-history.js,finish-table-history-persistence.js,finish-table-controller.js,finish-table-edit-session.js,finish-table-interactions.js}`、`src/js/projects/project-record-apply.js`、`src/config/app-config.js`、`src/version.json`、`src/service-worker.js`。旧全Store`replaceAll`復元経路を除去。既存Record ID、Firestoreフィールド形式、OneDrive、写真データの削除・移動はしない。バージョン表記を0.2.0.4に更新。
- テスト：`tests/history-safety-v0204.mjs`を新設し`tests/run-regression.sh`へ統合。`tests/integration-shared.mjs`・`tests/run-legacy-regression.sh`は全Store復元を前提とする古い文字列検査を新動作検査へ置換（実際の履歴テストは強化）。別端末の無関係なセル/部屋/建材・同Recordの別項目の保持、同項目競合、同値timestamp競合、保存失敗時のcursor保護、複数Undo/Redo、構造Record、関連写真/建材、通常blurと明示確定、遠隔割込、案件切替をMockで確認。最終GitHub Actions [47006893913](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47006893913) Node.js 22/24とも成功。Q-12専用ケースのPASSと既存回帰成功を確認。
- CI途中の不合格：[47006496754](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47006496754) は同値遠隔更新のテスト後のfixture状態を次へ持ち越した期待値のズレ。続く[47006583344](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47006583344)で合格。[47006745497](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47006745497)は写真リンク付き入力行Undoケース追加後、プロジェクト切替テストで空の履歴からUndoしようとしたfixture不整合。fixtureを分離して[47006893913](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47006893913)で合格。合格のために実動作を緩めていない。
- 完了時の対象コミット：`62c1c1540bb83f2969ae4c68ae9b38981cbc47a9`（handoff記録コミットは別）。変更の起点は`83f5cf66679c01ab8b7e5b616935cba4cb4d1e4b`。
- 未確認：実Firestore・実iPad/PC同時編集、競合の実時刻・再起動・圏外復帰、巨大構造の一括キュー限度、未送信キューの実端末耐久性。構造追加自体の疎保存欠損/ID境界はQ-09の別修正範囲。実通信を伴う実機テストは安全に分離した案件・OneDrive保存先を準備するまでしない。レビュー公開済み。正式版mainは未変更。Firestore実通信・実機共同編集は未確認。

- **Q-12レビュー公開（2026-12-03）**：ユーザー「運公開して次に進もう」をv0.2.0.4のレビュー公開と次項目Q-09の解析着手として承認確認。開発済みコミット`8380d434202f1e631b7abac60accfb3aa0892739`にreview/currentを旧`ffbd39410bf754d0f7217900b5f9a1fc8e09e918`から非強制fast-forward。GitHub Actions [47007361022](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47007361022)：Node 22/24・deploy-reviewの3 jobすべてsuccess、GitHub commit status `firebase-review=success`。Firebase CLI `Deploy complete!`、固定Channel URL `https://odako-chousa-system-pwa--review-t7h7oo97.web.app`、expires 2027-01-02 00:57:08 UTC。レビューアプリ `https://odako-chousa-system-pwa--review-t7h7oo97.web.app/app.html`。mainはv0.2.0 `7ad51610469c92c0373a62347f5e5f08bdc52626`のまま。アプリの直接HTTP取得と実機動作、実Firestoreは未確認。正式版確定・本番公開は別承認。

### v0.2.0.5 Q-09 仕上表構造保存・位置ID上限（本スレッド担当）

- **承認範囲**：2026-12-03、Q-09の5項目（現状・原因、変更点、対象・影響、対象外、検証・完了条件）を提示し、ユーザーが「うんお願い」で実装承認。階・部屋・行追加の疎保存マーカー、ローカル保存失敗時の反映防止、最大99の部屋位置と行位置、対応するUndo/Redo、複数棟・オフライン/再起動模擬の回帰テスト。Q-22、写真、新機能、Firestoreスキーマ変更、既存ID再採番、レビュー公開、本番公開は対象外。
- **原因**：旧`finish-table-structure-actions.js`は複数の階段/屋上追加で先頭の部屋602を保存しており、追加した最大部屋を疎復元できなかった。全追加経路はStoreを先に更新し、非同期保存`persistAddedStructureMarker`/単発`persistFinishForProject`の失敗で画面と再起動後の構造が乖離し得た。部屋採番に現在の件数を使用すると欠番を再利用し、99部屋/99行の容量境界を越すと位置IDが衝突する。
- **実装① 構造追加**：`src/js/finish-table/finish-table-persistence.js`に`commitAddedFinishStructure`を導入し、追加予定RecordのID重複を事前検査。既存`getRequiredStructureRecordIds`で最大部屋・最大行のマーカーを選び、初期値との差がある部屋代表602も含めて`queueRelatedRecordsForProject`で一括原子的にローカル未送信保存したあとだけfinish Storeへ反映。旧`persistAddedStructureMarker`を廃止。サンプル案件はOneDrive/Firestoreへ送らずローカルのみ追加。編集内容や既存Record ID、Firestore形式を変更しない。
- **実装② ID境界**：`src/js/finish-table/finish-table-structure-actions.js`は単一/複数追加すべて上記共通処理へ統一。新しい部屋位置を現在の件数からではなく、現在の最大番号から採番。既存に不正位置があれば追加を拒否し、最大部屋99・最大入力行99を事前検証。最後の部屋、既存の欠番、同じ部屋の6部位、内部/地下/階段/屋上/外部、棟ごとのID分離に対応。元の`finishId`・`roomPosition`の形式は変更しない。Controllerでは追加失敗を画面メッセージで通知して履歴へ積まない。
- **実装③ Undo/Redo**：`src/js/finish-table/finish-table-history-persistence.js`の構造追加Undoでは、従来全新規セルへdeleteを送っていたのを必要な疎構造マーカー・保存済みRecordへ限定。Redoでも新規空欄セル全件をsetせず疎マーカーだけ送る。これにより97室の構造追加（1,164件のローカルセル）でも、関連未送信書込み上限450件を越えず戻る/進むを実行できる。Q-12で導入した競合保護・写真参照保護は維持。
- **変更ファイル**：`src/js/finish-table/finish-table-structure-actions.js`、`finish-table-persistence.js`、`finish-table-controller.js`、`finish-table-history-persistence.js`、`src/version.json`、`src/config/app-config.js`、`src/service-worker.js`、`tests/run-regression.sh`、`tests/finish-structure-v0205.mjs`（新設）、`tests/history-safety-v0204.mjs`（history-persistenceが追加した依存関数をmockへ注入。既存テストを削除/緩和していない）。
- **検証済み**：Q-09の実コードを利用したMock環境で、既存2階段+3室、既存2屋上+3室、外部5番の部屋表示、地上/地下階追加、フロア内追加、603行マーカーと6部位復元、欠番時のID非再利用、部屋99/行99上限、不正レガシー位置、別棟Bの独立採番、サンプルのローカル動作、保存エラー時の無変更を検証。97室一括追加・疎Undo・疎Redoで各1マーカー操作を検証。`restoreFinishRecordsFromSparse`は実際のモジュールを使用し、Firestoreやブラウザストレージへは通信していない。
- **コミット・CI**：Q-09実装`c10fe6e743ddd8506693e15ac5140a24507d59eb`、大量Undo/Redo最適化`6af7d8b4a97c09840b429cfa430eaf0b9e76be58`。GitHub Actions [47008407024](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47008407024) と最終 [47008728049](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47008728049) はいずれもNode.js 22/24成功、Q-09および既存Q-12テストPASSをジョブログで確認。
- **未確認/リスク**：端末ブラウザIndexedDB/localStorageの実耐久性、Firebase/Firestore実通信、複数端末同時追加でのID重複（別監査項目の共同編集・採番問題）、大量案件でのUI体感、実機の通信断→復帰→再起動。実通信を要するテスト先の安全分離は未整備であり、本番案件への試験書込みはしていない。
- **公開状況**：2026-12-03ユーザー「うんお願い進めていこう」をv0.2.0.5レビュー公開・Q-22次の解析の承認として受領。review/currentを `8380d434202f1e631b7abac60accfb3aa0892739` → `012b2315c434318f77ceb6224b703ab8381cec5b` へ非強制fast-forward。[47009295004](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47009295004) でNode 22/24とFirebase deploy 3 job成功、GitHub commit status `firebase-review=success`、CLI `Deploy complete!`。レビューアプリ https://odako-chousa-system-pwa--review-t7h7oo97.web.app/app.html 、ホスティングChannel URL同一、期限 2027-01-02 01:11:07 UTC。実機・直接HTTP版取得とFirestore実通信は未確認。main v0.2.0 `7ad51610469c92c0373a62347f5e5f08bdc52626` は変更なし。正式版確定・本番公開は別承認。

### Q-22仕様変更：建材IDはR001形式を維持（2026-12-03）

- **最新指示が優先**：ユーザー「採番はR001の方式で仕組みを改善しようよ」。`materialId`を新規建材も`R001`,`R002`…形式とし、システムが追跡する唯一の不変建材IDとして使用する。追加の`M-UUID`内部ID導入案は撤回。
- **現在のdevelopとの差**：develop v0.2.0.6 `812a98d42d4c38b39291805efd34be622d0cc7c6`には新規`M-UUID`採番コードが残っている。これは承認済みの最終仕様ではない。review/current v0.2.0.5、main v0.2.0はR形式のまま。**M-UUIDを含むv0.2.0.6をレビュー・本番公開しないこと**。
- **技術的な前提**：2端末が初めて同じ案件を圏外で同時に登録するとき、厳密に連番・ID固定・重複なしをすべて実現するには、端末がオフラインに入る前に重複しない番号帯を中央で原子的に予約しておく等の事前調整が必要。未予約の端末へ圏外で番号を無制限発行することはできない。
- **有力な設計案（未確定）**：Firestore transactionで案件ごとの番号帯を端末に予約し、その番号帯を耐久保存して圏外で消費する。欠番・飛び番、端末初回オンライン接続・番号帯枯渇時の扱い、新旧版並行利用、旧端末の未送信R番号の衝突防止を仕様確定する。既存Rの再採番、写真・仕上表参照の書換え、無承認本番データ移行はしない。
- **停止理由**：欠番・飛び番をユーザーが認めるかで仕様が変わる。個別R番号の固定・オフライン登録・厳密連続採番の3条件にはトレードオフがあり、無断の仕様変更や危険な新規採番コードは実装しない。上記仕様の確認後にQ-22のM-UUID開発変更を正しいR方式へ**置換**し、CI合格まで進める。

### v0.2.0.6 Q-22 複数端末での建材内部ID重複防止（本スレッド担当）

- **承認・対象**：2026-12-03、Q-22の現状、変更点、影響範囲、対象外、検証条件を提示。ユーザー「うんすすめていこう」によりdevelopでの実装・自動テストを承認。建材登録・削除済み再登録、仕上表・写真の内部ID参照、表示用入力ID/建材No、同期・復元・Excel/PDF等の既存データ互換を対象。レビュー・main公開、既存R型一括再採番・移行、無関係な新機能は承認外。
- **原因**：旧`nextMaterialId`は端末ローカルの最大R番号+1。2端末が独立したスナップショット/オフラインで新規登録すると同じFirestore material document IDになり、`batch.set`で上書きし得た。`inputId`と`materialNo`および建材名称末尾も同時重複する。旧hydrateは`R数字`以外のmaterialIdを配列順から暫定inputIdへ変換するため、新不変IDには独立した入力番号の保存が必要。
- **実装① 内部ID**：`src/js/records/material-identity.js`を新設。ブラウザ`crypto.randomUUID()`を用いて新規建材の`M-UUID`を発行し、安全なUUIDを生成できない端末では登録失敗として停止（Date/Math.randomによる弱い代替をしない）。`finish-table-cell-actions.js`の仕上表からの新規登録と`materials/material-operations.js`の削除済み建材再登録で共通採番。既存`R001`等は一括変更せず、そのまま読み書きする。削除/統合済みのID再利用をしない。
- **実装② 表示番号/名称の衝突保護**：`reconcileMaterialNumbers`で、端末が受信した同一案件のmaterialId集合に対し、既存R型の入力番号を最優先、新M型の重複入力番号はmaterialId順で次の未使用整数に割当てる。active建材のmaterialNo重複も後方へ割当てる。同時オフラインで同一名称/枝番を登録した場合、新M型の名称を次の枝番へ決定的に再割当て。**別Recordの内部materialIdは統合も再採番もしない。** 旧R型の名称を自動変更しない。現在の画面の入力番号を変更する可能性があるため、現場導入前に利用者への表示と認識の仕組みを実機確認する必要がある。
- **実装③ 同期/復元**：`src/js/firestore/record-serializer.js`に従来の`sortOrder`とは独立した`inputId`数値フィールドを追加（既存レコードの読取を維持、旧レコードはR番号から復元）。`src/js/sync/project-record-persistence.js`で新IDを保存済みinputIdからhydrateし、重複番号を純粋関数で再計算。`src/js/sync/record-field-merge.js`のmaterialフィールドマージ対象にinputIdを追加。`src/js/projects/project-record-apply.js`は変更した番号・名称に`fieldEditedAt`を付け、材料Storeの新しい番号に対応して仕上表`inputId`表示をmaterialId参照から更新。Snapshotの永続保存に成功した場合だけ、補正済みmaterialを各内部IDで再送。仕上表・写真の`materialId`は変更しない。
- **実装④ オフライン**：`src/service-worker.js`のv0.2.0.6 cacheへ`material-identity.js`を追加。アプリのversion設定も`src/config/app-config.js`・`src/version.json`で統一。旧`nextMaterialId`は他モジュール/既存テストとの互換のため純粋helperとして残すが、新規登録2経路からは呼ばない。
- **テスト/ログ**：`tests/material-identity-v0206.mjs`新設し`tests/run-regression.sh`へ統合。100個のUUID固有性、2端末で同一inputId/materialNo/建材名称を登録しても別々のmaterialIdが保持されること、旧R番号の維持、削除済み番号の再利用防止、部分同期→全件同期での番号確定、旧remoteフィールドとのmerge、実`applyProjectRecordChanges`関数にmaterial deltaを通した受信・仕上表表示番号更新・Snapshot保存成功前の補正再送禁止、実`registerMaterialForCell`を2独立端末モックで実行した同時登録と未送信キュー保存失敗時のStoreロールバックを検証。保存先/端末はMockで、本番Firestore/OneDriveへ書き込みなし。
- **CI履歴**：初回実装`c56ff755aa9282bee9149fb4340fc35a8232482d`のCI [47012243739](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47012243739) は新JSモジュールのService Worker precache漏れで不合格。修正`1b12cc803b7ebe67d5bfacb6959904106ff5bafb`で [47012330404](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47012330404) Node 22/24とも合格。実listenerテスト追加`741c551956bac101035f4f696a30ea707d080561`で [47012551547](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47012551547) 合格。登録実関数テスト追加`dea2bdff63ec8e669f06c52e6c9356ac79103d84`で最終 [47012745591](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47012745591) Node 22/24とも成功。Q-22専用全ケースのPASSをジョブログで確認。既存テストの削除/緩和なし。
- **重大な公開前確認（混在バージョン）**：正式版mainはv0.2.0で、`R数字`でない`M-UUID`を入力番号へ復元できず配列indexのfallbackを用いる。新レビューv0.2.0.6を既存の本番案件で利用すると、正式版v0.2.0から同じ案件を開いた場合に入力IDの誤認や誤参照の危険がある。レビュー/本番はFirebaseとFirestoreを共有するため、**同じ本番案件での新旧版混在利用は不可**。既存本番案件での試験登録を禁止。専用testProjectsとOneDriveルートの完全分離、旧版同時使用対策と段階的展開の可否を確認するまでは実業務への適用を安全と認定しない。
- **未実施**：実ブラウザ/端末でのUUID生成・画面挙動、稼働Firestoreセキュリティルール、`inputId`追加フィールドの書込み権限、通信断→復帰→再起動、異なる旧/新版同時使用、端末間で訂正値が反映されるまでの体験、Excel/PDF帳票実機確認、持続的なSync収束の実通信テスト。UUIDの衝突確率は非常に低いが、絶対ゼロの数学的保証ではない。現行CIはモックのみで、実サーバー/アプリの完全な安全性は未確認。
- **公開状況**：developのみv0.2.0.6。review/currentはv0.2.0.5 `012b2315c434318f77ceb6224b703ab8381cec5b`、mainはv0.2.0 `7ad51610469c92c0373a62347f5e5f08bdc52626`のまま。レビュー公開・正式版確定・本番公開は未承認・未実施。

## 3. main側修正の取り込み

v0.1.9.11.1〜11.3の修正とv0.2.0本番公開時のワークフロー修正はdevelopへ取り込み済み。新しいレビュー用ワークフローはdevelopのみで確定、mainには次回の正式版・本番公開承認時に取り込む。今後の本番個別修正は取り込み要否を記録する。

## 4. 次の作業

1. 最新指示に合わせ、materialIdはR001形式・不変・案件内一意のままとする。R番号の端末間予約方式に必要な「欠番・飛び番」などの利用者判断を確認し、R方式の採番・Firestore原子予約・端末ローカル予約・同期と再起動・失敗時の仕様を確定する。
2. M-UUIDベースのv0.2.0.6試作を新仕様へ置換し、2端末・圏外・再起動・番号帯枯渇・同期・旧データ互換性のモックテストを追加してCI成功までdevelopで検証する。M-UUID試作をそのままレビューへfast-forwardしない。
3. テスト用Firestore/OneDrive接続先の完全分離が確認できない限り実通信テストで本番案件へ書込みせず、端末Storageを削除しない。レビュー・正式版公開は別途承認。

## 5. 別途検討事項（未承認）

- **優先度高：安全な実機テスト環境。** Firestoreのテスト案件作成経路・アクセス権限と、OneDrive側のテスト案件／保存先の分離を確認・整備する。現時点で通常案件作成はproduction。外部非接続サンプルでは実通信検証はできない。本番案件での試験は行わない。今後の優先課題として扱い、既に公開済みのv0.2.0に遡って確定条件とはしない。
- **優先度高：公開権限の技術的保護。** review/current・mainのブランチ保護と、旧公開経路の停止・整理を別途確認する。現在の承認は運用ルールによるもので、GitHub側の強制的な承認ゲートは未整備。
- **優先度高：mainのブランチ保護、AIツールの権限設定。**
- Firebase環境自体の分離、旧ワークフローの整理、`test-work.yml` の名称変更。

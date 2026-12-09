# しらべ — 技術運用（環境・URL・ワークフロー）

最終照合：2026-12-09（v0.2.2緊急修正の本番Hosting配信成功、実機は未確認。後半には過去の経緯も残す）
環境情報はこの文書に集約し、他の文書には書かない。権限ルールは [DEVELOPMENT_RULES.md](./DEVELOPMENT_RULES.md)、現在地は [CURRENT_HANDOFF.md](./CURRENT_HANDOFF.md)。
**記載は確認済みの事実に限る。** 未確認の事項は「未確認」と明記する。秘密鍵・トークンは記録しない。

## 1. 基本構成

| 項目 | 内容 |
|---|---|
| GitHubリポジトリ | `odako-kawakubo/chousa-system-pwa` |
| Firebaseプロジェクト | `odako-chousa-system-pwa`（本番・レビューで**共通**） |
| Hosting公開対象 | `src/`（`firebase.json` の `public: "src"`） |

## 2. 公開環境

| 環境 | 用途 | URL | 状態 |
|---|---|---|---|
| 本番（live） | mainの正式版 | `https://odako-chousa-system-pwa.web.app/app.html` | **v0.2.2** 本番Actions [48235407514](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48235407514) 成功（2026-12-09、main `e92e9659`）。配信先独立HTTP/実機は未確認 |
| review（常設） | 標準レビュー環境・別Hostingサイトのlive | `https://odako-shirabe-review.web.app/app.html` | v0.2.1.1 常設サイトへの初回配信成功（[run 47266526274](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47266526274)）。実機ログイン未確認 |
| review（旧preview） | 移行中の旧URL・期限付き | `https://odako-chousa-system-pwa--review-t7h7oo97.web.app/app.html` | 最終配信2026-12-04、期限2027-01-03 02:47:49 UTC。削除せず保持 |
| v0163a | 旧レビュー環境（保持） | `https://odako-chousa-system-pwa--v0163a-djc70l4o.web.app/app.html` | 新規公開に使わない |
| review-photo-pdf | 旧レビュー環境（保持） | `https://odako-chousa-system-pwa--review-photo-pdf-amypbo0x.web.app` | 新規公開に使わない |

- 公開前に、対象のブランチ・コミット・バージョン・チャンネル・有効期限を確認する。
- 公開後に、Actionsの結果・公開URL・配信バージョン・Service Workerのキャッシュを確認する。
- URLが存在することは、最新版が公開済みであることを意味しない。

## 3. データの分離（重要）

- レビュー環境と本番は**同じFirebaseプロジェクト・同じ接続設定**を使用する。Hostingチャンネルだけでは業務データは分離されない。
- Firestoreには本番 `projects` とテスト `testProjects` の参照分岐がある。テスト区分のRecord・変更履歴・同期端末・削除経路も `testProjects` 配下となることをモックテストで確認した。
- 通常の新規作成・OneDrive案件作成は `project-factory.js` で `environment: 'production'`。仮案件番号の照会もproduction、`firestore-project-list.js` の案件一覧も `projects` のみ。現行UIから安全にテスト案件を新規作成・選択する経路は確認できない。
- OneDriveの `connectCurrentProjectOneDrive` はサンプルを除外するが、test/productionでルートを分岐しない。`getUsableSurveyRoot` と案件IDごとの既存bindingを使用するため、Firestore側だけtestにしてもOneDriveの保存先は分離されない。写真送信・システムデータバックアップも含めて本番保存先への書き込みを防ぐ必要がある。
- 端末の案件・未送信管理はprojectIdを使用する。同じIDの未送信Recordに異なる環境区分が来た場合は拒否するが、案件ID全体の環境別名前空間を保証する設計ではない。テスト用には本番と衝突しない固有IDが必要。
- リポジトリにFirestoreルールの正本はなく、`firebase.json` はHosting設定のみ。稼働中のFirestoreセキュリティルール、テストアカウント権限、OneDriveテスト用ルートとアクセス権は未確認。
- **現時点で安全に使用できるのは外部非接続のサンプル。** `tests/environment-boundaries.mjs` はSDK・ストレージをモック化して参照先、削除ガード、キュー衝突、サンプルのOneDrive非接続を検証する。実サーバーの権限・書込隔離は証明しない。通常の案件作成をテストに使わない。実案件・本番フォルダへの試験書込みは禁止。

### 実通信テストを解禁するための確認項目（未実施）

1. Firestoreの稼働中ルールとテストアカウントのアクセス権を管理画面で確認し、専用のテスト案件IDで `testProjects` のみ読み書きできることを確認する。
2. 本番とは異なるOneDriveテストルート（driveId/itemId）を準備し、専用アカウントの権限と本番側への書込み拒否を確認する。既存本番案件のbindingを流用しない。
3. テスト案件の作成・選択、保存先ルーティング、写真・バックアップ・統合経路、オフライン再開と案件IDの衝突回避について、必要なPWA変更の範囲を提示し承認を得る。既存Firebase内での分離を優先する。
4. 先に外部非接続テスト、次に専用のテスト案件で単一端末・複数端末・通信断復帰・写真送信を検証し、実際の接続先と書込み先を記録する。試験データの削除は対象を照合したうえで別途承認する。

## 4. GitHub Actions

### 現行の自動テスト・公開構成（2026-12-04）

| ワークフロー | 起動条件 | 内容 |
|---|---|---|
| `.github/workflows/test-work.yml` | developへのpush／developでの手動テスト | Node.js 22・24の共通回帰テストのみ |
| `.github/workflows/firebase-hosting-review.yml` | review/currentへのpush | 承認SHAがdevelopの祖先であることを照合し、共通CI合格後、現在のreview/currentとSHA一致・版整合を確認して常設review専用Hostingサイトのliveへ公開 |
| `.github/workflows/firebase-hosting-deploy.yml` | mainへのpush | 共通CI合格後に正式版番号・設定を検証。公開直前にmainの現在SHAと一致することを確認し本番へ公開 |

- 3本とも共通実行入口は `bash tests/run-regression.sh`。本番CIに蓄積されていた14ステップの検証は `tests/run-legacy-regression.sh` へ移した。旧grep検証は代替挙動テストが整うまで保持し、固定版番号検査のみ共通の数値版整合検査と本番の正式版条件へ置換した。
- 旧11C/11D/11E/11Fの回帰検証も維持。11Cは11Aから実行する。旧11Mのモーダル・OneDriveルート・版整合検証は `integration-shared.mjs` が引き継ぐ。旧写真テストは現行のローカル保存・案件固定・関連Recordキューの挙動検証へ更新した。
- `tests/workflow-contract.mjs` で3本の起動条件、共有CI、公開前のSHA照合を検証する。`tests/environment-boundaries.mjs` で外部非接続の環境境界を検証する。
- developの旧14ワークフローは削除済み（Git履歴に保持）。旧 `deploy-review.yml` は以前の移行時にdevelopから削除済み。
- developへのpushで実行されたのは自動テストのみ。CI [46816125460](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46816125460) は対象 `a6c0fc8a91ac64d5bcedea0c2550ea7670940694` のNode.js 22・24が合格。
- レビュー用のステータス書込み権限は公開jobだけに限定した。develop CIはcontents: readのみ。Actionsのpush起動結果は実行一覧APIとjobログから取得できる。
- **2026-12-04更新**：承認済みのreview/current `7f4edb4` を常設Hostingサイト `odako-shirabe-review` のliveに配信成功（[Actions 47266526274](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47266526274)）。Node 22/24、SHA照合、215ファイル配信、GitHub status成功。**mainは変更なし。** 今後もreview/current更新には個別承認が必要。新URLの端末・ログイン動作は未確認。

### 公開操作と残っている旧経路

- develop CI合格後、対象SHA・変更点・結果を示し公開承認を得る。review/currentへ非強制fast-forwardした後、公開用Actionsが再テストして配信する。本番は正式版・本番公開承認後のみmainへ反映する。
- 旧review/*・work/*等のブランチは保持する。旧ワークフローがそれらやmain・現review/currentに残るため、developからの削除だけで全リポジトリの旧公開経路が無効化されたことにはならない。
- 旧14本のうち11本は旧公開経路（deploy-review-11g〜11m、firebase-hosting-preview-v0163a、firebase-hosting-review-photo-pdf-11a、review-v01911d、review-v01911f）。mainには旧 `deploy-review.yml` の手動公開も残る。不要な旧ワークフローのリポジトリ側無効化は未実施。
- main上の旧 `firebase-hosting-review.yml` にはworkflow_dispatchも残る。同名の新レビュー経路があるため、この標準名を一律無効化しない。承認された次回main更新で新設定へ置換するまで旧手動実行を禁止する。

### 公開権限・タグ（管理設定の残作業）

- 2026-12-02、ブランチ一覧でmain・review/current・developはいずれもprotected=false、ルールセット一覧は空。接続のリポジトリ情報はpush/admin=trueだが、管理APIによるmain保護詳細の取得はHTTP 403（Resource not accessible by integration）、review/current詳細取得はURL制約400。管理設定の書込み手段もない。強制的な承認ゲートは未整備。
- 管理者側でmain/review/currentへの更新権限を承認済み公開担当または限定された公開用認証に絞ること、強制push・削除の禁止、対象SHAのCI・承認照合が必要。通常開発用のAI権限と公開権限を分ける。review/currentの承認済みSHAへのfast-forwardを壊さない設定を確認する。
- タグ参照一覧は空で、`refs/tags/v0.2.0` は404。正式版タグは未作成。確認済み本番SHAは `7ad51610469c92c0373a62347f5e5f08bdc52626`。タグ作成は実施していない（作成手段なし）。既存タグの移動・削除は個別承認が必要。

### 標準CIの実行方法

リポジトリ直下でNode.js 22または24を使用し、次を実行する。

```bash
bash tests/run-regression.sh
```

これは自動テストのみであり、Firebase Hostingデプロイや実Firestore・OneDrive通信は行わない。

## 5. 認証方式（成功実績のある方式）

レビュー・本番のデプロイでは次の方式を使う。

1. GitHub Secrets `FIREBASE_SERVICE_ACCOUNT_ODAKO_CHOUSA_SYSTEM_PWA` を、Actions Runner上の**一時ファイル**に書き込む（ログやリポジトリへ出さない）
2. 一時ファイルを `GOOGLE_APPLICATION_CREDENTIALS` に設定する
3. CLIはバージョン固定の `firebase-tools@15.34.0` を使う

成功実績：
- レビュー公開（review-photo-pdf）：2026-11-10 [run 42726165029](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/42726165029)
- 本番公開：2026-11-10 [run 42738988045](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/42738988045)

現行developの `firebase-hosting-review.yml` も同じ方式であることを確認済み（2026-12-02）。

- v0.2.0 本番公開成功：[run 46783881696](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46783881696)
- 旧develop自動公開成功：[run 46808039535](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46808039535)（移行前の記録）。
- 新経路のreview公開成功：[run 46810116017](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/46810116017)、対象 `87de0bcb98f1c079961c04f6b1ce9ef530f8eded`。commit status `firebase-review` から従来URLと一致することを確認。ユーザー実機起動確認済み。全機能・Service Workerキャッシュの詳細確認は未実施。

## 6. 障害事例と教訓

### 11A レビュー公開の失敗（2026-11-11、[run 42981775791](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/42981775791)）

- `FirebaseExtended/action-hosting-deploy@v0`（CLI 15.35.0）を使ったワークフローで、HTTP 403（`serviceusage.services.get` の拒否）が発生した。
- IAM設定が変更された証拠はなく、成功済みの方式との差が原因の候補だった。
- **教訓**：デプロイに失敗したら、IAM権限の追加を提案する前に、直近の成功例とワークフロー・認証方式・CLIの差を確認する。

## 7. この文書の更新

- ワークフロー・認証・Firebase構成・公開環境に、ユーザー承認済みの確定変更があった場合に更新する。
- 成功を記録するときは、ActionsのURLと確認日を添える。
- 進捗・未解決事項は `CURRENT_HANDOFF.md` に書く。

# しらべ — 技術運用（環境・URL・ワークフロー）

最終照合：2026-12-02（3ブランチ構成の動作確認後・適用前確認版）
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
| 本番（live） | mainの正式版 | `https://odako-chousa-system-pwa.web.app/app.html`（既定サイトからの推定、実配信未確認） | v0.2.0公開Actions成功（配信画面未確認） |
| review | 標準レビュー環境 | `https://odako-chousa-system-pwa--review-t7h7oo97.web.app/app.html`（コミットstatusの公開先に基づく） | v0.2.0公開Actions成功、ユーザー実機起動確認済み |
| v0163a | 旧レビュー環境（保持） | `https://odako-chousa-system-pwa--v0163a-djc70l4o.web.app/app.html` | 新規公開に使わない |
| review-photo-pdf | 旧レビュー環境（保持） | `https://odako-chousa-system-pwa--review-photo-pdf-amypbo0x.web.app` | 新規公開に使わない |

- 公開前に、対象のブランチ・コミット・バージョン・チャンネル・有効期限を確認する。
- 公開後に、Actionsの結果・公開URL・配信バージョン・Service Workerのキャッシュを確認する。
- URLが存在することは、最新版が公開済みであることを意味しない。

## 3. データの分離（重要）

- レビュー環境と本番は**同じFirebaseプロジェクト・同じ接続設定**を使用する。配信先は分かれているが、**Hostingチャンネルだけでは業務データは分離されない**。
- Firestoreの区分：本番データ `projects`、テストデータ `testProjects`。
- 通常の案件作成は `project-factory.js` で `environment: production` となる。`testProjects` はリポジトリの分岐として存在するが、テスト案件作成経路・権限・OneDrive側の分離は未確認。実機テストは接続先と分離を確認済みのテスト案件、または外部非接続のサンプルを使う。本番案件を使用しない。
- そのため、レビュー公開は個別承認とする（DEVELOPMENT_RULES 2章）。
- Firestoreセキュリティルールの内容：**未確認**。
- 環境の分離（レビュー用Firebaseプロジェクトなど）は別途検討事項。

## 4. GitHub Actions

| ワークフロー | 起動条件 | 内容 |
|---|---|---|
| `.github/workflows/test-work.yml` | developへのpush | Node.js 22・24で構文・モジュール依存・Service Workerのオフライン資材・回帰テストを検証。名称の `work` は旧運用の名残 |
| `.github/workflows/firebase-hosting-review.yml` | **review/currentへのpush**（develop側の新構成） | 承認対象SHAをチェックアウト、developの祖先であることを確認、Node.js 22・24で再テスト、対象SHAとreview/currentの一致・版番号を確認し、reviewチャンネルに公開（30日） |
| `.github/workflows/firebase-hosting-deploy.yml` | **mainへのpush** | テストと本番の自動デプロイ。文書だけの変更でも本番デプロイが起動する |

### 公開操作と移行状態

- developでCI合格後、変更点・結果・対象SHAを報告し、公開承認を得る。AIはreview/currentの現在SHAと対象SHAを比較し、承認済みdevelopコミットへ非強制fast-forwardする。直接開発はしない。公開用Actionsが再テストしてから配信し、`firebase-review` のcommit statusとActionsで対象SHA・公開結果・URLを確認する。
- developへのpushによるレビュー自動公開は停止済み。旧 `deploy-review.yml` はdevelopから削除済み。mainには旧設定が残るため、旧手動公開経路を使用しない。mainへの設定取り込みは次回の正式版・本番公開承認時に行う。mainの設定・本番公開は今回変更しない。
- review/currentの新設・非強制更新・公開は2026-12-02に実動作確認済み。旧review/*は保存したまま。レビューURLとFirebase設定は変更していない。

版ごとの旧ワークフロー（`test-only-11g.yml`・`test-only-11h.yml`・`firebase-hosting-preview-*.yml` 等）の整理は別途検討事項。上表は新体制の主要ワークフロー。旧ワークフローの起動条件・競合は公開前に実際の設定を確認する。

### 標準CIの実行方法

テスト対象・実行コマンドの正本は `.github/workflows/test-work.yml` とする。文書に全コマンドを転記しない。ローカルでの確認例（リポジトリ直下、現行CIと同じNode.js環境）：

```bash
node --check src/service-worker.js
# 対象の実在するテストファイルを指定する例
node tests/integration-shared.mjs
```

構文・依存関係・オフライン資材・回帰テストの全体を再現する際は現行ワークフローを参照する。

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

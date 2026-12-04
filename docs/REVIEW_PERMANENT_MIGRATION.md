# SHIRABE 常設レビュー環境への移行手順

作成日：2026-12-04　最終確認：2026-12-04　状態：**常設Hostingサイトの初回配信成功／実機・ログイン動作は未確認**

## 1. 目的と公開先

- Firebaseプロジェクトは現行の `odako-chousa-system-pwa` を使う。
- 正式版：デフォルトHostingサイトのliveチャンネル `https://odako-chousa-system-pwa.web.app/app.html`。既存の `firebase.json` と `main` の公開ワークフローを変更しない。
- 常設レビュー版：**別の**Hostingサイト `odako-shirabe-review` のliveチャンネル `https://odako-shirabe-review.web.app/app.html`。ユーザーのFirebase管理画面でサイト追加を確認し、2026-12-04のGitHub Actionsで初回配信成功。アプリ実機・ログイン動作は未検証。
- 現行レビュー：旧プレビューチャンネルの `https://odako-chousa-system-pwa--review-t7h7oo97.web.app/app.html` は動作確認が終わるまで維持する（最後の配信の期限：2027-01-03 02:47:49 UTC）。
- Hostingだけの分離。Firebase Authentication / Firestore / OneDrive は同じ実接続先であり**業務データは分離されない**。外部非接続のサンプルだけで動作確認する。

## 2. FirebaseとMicrosoft Entra側の初期設定（ユーザー報告による完了／実ログインは未検証）

1. Firebaseプロジェクト `odako-chousa-system-pwa` に **追加のHostingサイト** を `odako-shirabe-review` というIDで作成する。サイトIDはFirebase全体で重複不可・30文字以下。利用できなければ代替IDを決め、`.firebaserc` とワークフローのサイトIDを同時に修正してから進める。
   - FirebaseコンソールのHostingから追加、または権限のある環境で `firebase hosting:sites:create odako-shirabe-review --project odako-chousa-system-pwa`。
   - 既存のデフォルトHostingサイトを削除したり、置換したりしない。
2. Firebase Authentication → Settings → Authorized domains に `odako-shirabe-review.web.app` を追加し、FirebaseのMicrosoft OAuthポップアップログインが新URLで動くことを確認する。既存許可ドメインは削除しない。
3. Microsoft Entra（Microsoft Graph用アプリ登録）のSPAリダイレクトURIに `https://odako-shirabe-review.web.app/app.html` を追加する。トップページからもMSALのログイン・ログアウトを開始する場合はそのパスも確認する。コードは `window.location.origin + window.location.pathname` を使用している。既存URIは削除しない。
4. Firebaseサービスアカウントに新サイトの参照・配信権限があることを確認する。接続・権限・公開結果が未確認ならreview/currentを更新しない。

## 3. GitHub側の構成（develop・review/currentに反映済み）

- `.firebaserc` に `review-live` → `odako-shirabe-review` のターゲットを追加。
- `firebase.review.json` に `target: review-live` を設定。元の `firebase.json` のheaders/public/ignoreを完全に継承し、PWAキャッシュを維持する。
- `.github/workflows/firebase-hosting-review.yml` は引き続き **review/currentの承認済みfast-forward時のみ**起動し、Node22/24の共有回帰とSHA照合に合格してから、`firebase deploy --only hosting:review-live --config firebase.review.json --project odako-chousa-system-pwa` を実行する。サイト存在チェックで失敗したときも、本番サイトへの代替デプロイはしない。
- `main` の `.github/workflows/firebase-hosting-deploy.yml` は変更なし。正式版は従来どおりデフォルト `firebase.json` で配信。
- `tests/workflow-contract.mjs` でレビュー/本番のターゲット分離と設定一致を検証。

## 4. 切り替えゲート（1〜3完了、4〜5は未完了）

1. 新サイト・Firebase Auth許可ドメイン・Entra URIを設定し、アクセス権を確認する。
2. developの共有CI成功とreview候補コミットの差分・SHA確認。
3. **レビュー公開の個別承認**を得て `review/current` を非強制fast-forwardし、新ワークフローの3job（Node22/24・deploy）の完了を確認。
4. 新URLで `version.json`・アプリ起動・Firebaseログイン・Graphログイン・サンプル案件・オンライン/圏外・PWA更新・リロードを確認。実案件/新規案件/OneDrive本番への試験書込みをしない。
5. 新サイトが安定するまで旧previewを削除しない。旧URLを恒久URLとして案内しない。移行完了後に運用文書を更新する。

## 5. 実施記録と未検証事項

- **サイト作成**：ユーザーのFirebase Hosting画面で `odako-shirabe-review` サイト、2つのドメイン、初回リリース待機を確認。
- **Firebase Auth**：承認済みドメインに `odako-shirabe-review.web.app` が追加された画面を確認。
- **Microsoft Entra**：ユーザーの「おけ」をSPAリダイレクトURI追加完了の報告として受領。管理画面の実設定は未取得。Graphログイン実動作は未確認。
- **GitHubでの公開承認**：ユーザー「うんすすめていこう」を個別レビュー公開の承認として適用。承認対象 `7f4edb4cffde822bd0ba7f18b644abf0f6a7f13b`。既存review/current `dd90d27` からSHA照合・force=falseでfast-forward成功。
- **初回Hosting配信**：[GitHub Actions run 47266526274](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47266526274) Node.js 22/24両方success、deploy-review success。CLIログに `hosting[odako-shirabe-review]: release complete`、`Deploy complete!`、`Hosting URL: https://odako-shirabe-review.web.app` を確認。配信対象は215ファイル。GitHub commit statusのターゲット `https://odako-shirabe-review.web.app/app.html` 記録を確認。**既存本番mainは変更なし。**
- **未検証**：公開URLのブラウザからの直接取得はこのツール環境で不可。PC/iPhone/iPadの新URL起動、`version.json`、Firebase Auth/Graphログイン、PWAのホーム登録と圏外復帰は未確認。本番接続先を使用するため、試験書込は行わない。
- **旧preview**：`https://odako-chousa-system-pwa--review-t7h7oo97.web.app/app.html` は削除せず、期限2027-01-03 02:47:49 UTCまで保持。新規のreview/current更新は常設Hostingサイトliveへ配信する。

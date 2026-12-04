# SHIRABE 常設レビュー環境への移行手順

作成日：2026-12-04　状態：**GitHub側の準備のみ（Firebase側のサイト作成・認証設定・実配信は未実施）**

## 1. 目的と公開先

- Firebaseプロジェクトは現行の `odako-chousa-system-pwa` を使う。
- 正式版：デフォルトHostingサイトのliveチャンネル `https://odako-chousa-system-pwa.web.app/app.html`。既存の `firebase.json` と `main` の公開ワークフローを変更しない。
- 常設レビュー版：**別の**Hostingサイト `odako-shirabe-review` のliveチャンネル `https://odako-shirabe-review.web.app/app.html`。ユーザーがFirebaseでサイトを作成するまでは、このURLが実際に利用可能とは限らない。
- 現行レビュー：旧プレビューチャンネルの `https://odako-chousa-system-pwa--review-t7h7oo97.web.app/app.html` は動作確認が終わるまで維持する（最後の配信の期限：2027-01-03 02:47:49 UTC）。
- Hostingだけの分離。Firebase Authentication / Firestore / OneDrive は同じ実接続先であり**業務データは分離されない**。外部非接続のサンプルだけで動作確認する。

## 2. FirebaseとMicrosoft Entra側で必要な初期設定（未実施）

1. Firebaseプロジェクト `odako-chousa-system-pwa` に **追加のHostingサイト** を `odako-shirabe-review` というIDで作成する。サイトIDはFirebase全体で重複不可・30文字以下。利用できなければ代替IDを決め、`.firebaserc` とワークフローのサイトIDを同時に修正してから進める。
   - FirebaseコンソールのHostingから追加、または権限のある環境で `firebase hosting:sites:create odako-shirabe-review --project odako-chousa-system-pwa`。
   - 既存のデフォルトHostingサイトを削除したり、置換したりしない。
2. Firebase Authentication → Settings → Authorized domains に `odako-shirabe-review.web.app` を追加し、FirebaseのMicrosoft OAuthポップアップログインが新URLで動くことを確認する。既存許可ドメインは削除しない。
3. Microsoft Entra（Microsoft Graph用アプリ登録）のSPAリダイレクトURIに `https://odako-shirabe-review.web.app/app.html` を追加する。トップページからもMSALのログイン・ログアウトを開始する場合はそのパスも確認する。コードは `window.location.origin + window.location.pathname` を使用している。既存URIは削除しない。
4. Firebaseサービスアカウントに新サイトの参照・配信権限があることを確認する。接続・権限・公開結果が未確認ならreview/currentを更新しない。

## 3. GitHub側の準備（developのみに変更）

- `.firebaserc` に `review-live` → `odako-shirabe-review` のターゲットを追加。
- `firebase.review.json` に `target: review-live` を設定。元の `firebase.json` のheaders/public/ignoreを完全に継承し、PWAキャッシュを維持する。
- `.github/workflows/firebase-hosting-review.yml` は引き続き **review/currentの承認済みfast-forward時のみ**起動し、Node22/24の共有回帰とSHA照合に合格してから、`firebase deploy --only hosting:review-live --config firebase.review.json --project odako-chousa-system-pwa` を実行する。サイト存在チェックで失敗したときも、本番サイトへの代替デプロイはしない。
- `main` の `.github/workflows/firebase-hosting-deploy.yml` は変更なし。正式版は従来どおりデフォルト `firebase.json` で配信。
- `tests/workflow-contract.mjs` でレビュー/本番のターゲット分離と設定一致を検証。

## 4. 切り替えゲート（未実施）

1. 新サイト・Firebase Auth許可ドメイン・Entra URIを設定し、アクセス権を確認する。
2. developの共有CI成功とreview候補コミットの差分・SHA確認。
3. **レビュー公開の個別承認**を得て `review/current` を非強制fast-forwardし、新ワークフローの3job（Node22/24・deploy）の完了を確認。
4. 新URLで `version.json`・アプリ起動・Firebaseログイン・Graphログイン・サンプル案件・オンライン/圏外・PWA更新・リロードを確認。実案件/新規案件/OneDrive本番への試験書込みをしない。
5. 新サイトが安定するまで旧previewを削除しない。旧URLを恒久URLとして案内しない。移行完了後に運用文書を更新する。

## 5. 未検証事項

- `odako-shirabe-review` サイトIDの利用可否、実際のFirebaseサイト作成・DNS配信、権限、Auth/Graph設定、新URLからのログインは未確認。
- GitHub CIはコードと公開設定の静的整合性を検証するのみで、実Firebaseへの配信や端末動作を証明しない。

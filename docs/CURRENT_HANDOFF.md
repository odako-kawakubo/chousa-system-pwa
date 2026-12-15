# しらべ — 現在地

> **上書き型の文書。** 古い進捗は整理し、現在進行中の作業は作業単位のブロックで保持する。各担当は自分のブロックだけ更新し、共通欄は実際のGitHubの状態から更新する。更新直前に最新版を取得し、並行作業を上書きしない。履歴はコミットと変更履歴で追う。
> 承認時・完了時・中断時に更新する。更新の内容は完了報告（DEVELOPMENT_RULES 7.3）と同じ。
> 再開時は、記録・ユーザーの最新指示・実際のGitHub上の状態を照合してから継続する。

最終確認：2026-12-09　更新者：ChatGPT（v0.2.2緊急修正・本番公開結果確認）

## 1. バージョン・ブランチ・共通状況

| 項目 | 内容 |
|---|---|
| 本番（main） | **v0.2.2** / `e92e9659ca87414e7d04bf5f19f68c9a3bd8e579`（試料採取写真右上番号の緊急修正、2026-12-09 Firebase Hosting live配信成功） |
| 開発（develop） | 次回開発候補v0.2.2.1（容量超過／写真重複対策、CI検証中）。常設レビュー配信コード `7f4edb4cffde822bd0ba7f18b644abf0f6a7f13b` 以降はドキュメントのみ更新（最新SHAはdevelopを参照） |
| レビュー（review/current） | **v0.2.1.1** / `7f4edb4cffde822bd0ba7f18b644abf0f6a7f13b`（2026-12-04 常設Hostingサイトへ初回配信成功。新URLの実機・ログイン未確認） |
| main・developの関係 | mainは緊急修正版v0.2.2。developにはP1改善（表示版v0.2.1.1）が先行しており、今回の試料No.修正のdevelop取り込み・レビュー改番は未着手。review/currentはv0.2.1.1のまま。 |
| 本番デプロイ | [run 48235407514](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48235407514) v0.2.2のNode22/24・stable-version gate・Firebase Hosting live配信成功 |
| develop CI | [run 47266742741](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47266742741) 常設Hosting配信後の文書更新までNode 22・24とも成功（本ルール改定コミットのCIは別途確認） |
| review | [run 47266526274](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47266526274) v0.2.1.1 Node 22/24と**常設Hostingサイト**への配信成功（`https://odako-shirabe-review.web.app/app.html`）。旧reviewプレビューチャンネルは期限2027-01-03まで保持 |
| 正式版タグ | v0.2.1タグは未作成（現コネクタにタグ作成機能なし）。本番コミットSHAを記録し、対応可能な管理手段で後日作成する |
| 次の開発 | **正式版v0.2.2への緊急修正をdevelopにも取り込み、レビュー版のv0.2.2.xへの改番方針を決める必要がある（未実施）。** P1の実機確認、バックアップ・復旧・緊急運用の設計は残る。レビューと本番はFirestore・OneDrive共通のため実案件への試験書込は禁止。正式版タグ未作成。 |

## 2. 作業別ブロック（承認範囲・状態）

### 【単体カメラ：v68.2.0レビュー／v68.2本番公開】2026-12-15／再実行も本番Pagesデプロイ失敗・停止
- **承認**：ユーザー「レビューを68.2.0で 本番を68.2で公開しよう」により、カメラのレビュー・本番公開を個別承認。旧形式案件の手動削除、互換処理撤去は実施対象外。
- **ブランチ・コード**：開始時 main=`5db661f339d14017a44329925d62ef02a64cf803`、review/v65.1=`72fef60c18eacf3a1b0f7ccfc08edebd12eef0e4`、develop=`179e5854c92cc494104b2d285f5ca21cab03af37`。カメラrepo読書き権限・Actions結果・ログ取得可能。現行workflow確認済み：develop pushはCIのみ、review/v65.1 pushはreview-pages.yml、main pushはpages.ymlで公開。Pagesはmainルート＋reviewサブディレクトリを結合配信。
- **レビュー公開成功**：本番候補v68.2はdevelop `179e5854c92cc494104b2d285f5ca21cab03af37`、CI [49485515396](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/49485515396) Node22/24とも成功。さらにレビュー向けの版番号3ファイル(version.json/js/app-version.js/service-worker.js)だけv68.2.0にしたdevelop `ebb149da14a2a24a298c27e4fa073e4677fc9f4d` はCI [49486534173](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/49486534173) Node22/24 success。review/v65.1をexpected_sha付き非force FFで同SHAに更新。レビュー配信 [49486610629](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/49486610629) success、URL `https://odako-kawakubo.github.io/electronic-board-camera/review/`。review枝番は68.2.0。
- **本番側の現在地（要注意）**：mainをexpected_sha付き非force FFで `179e5854c92cc494104b2d285f5ca21cab03af37` へ更新。main上のversion.json=68.2を確認。しかし本番公開Actions [49486703051](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/49486703051) はfailure。combined Pages artifact build/uploadはsuccess（artifact 16854225961がAPIで存在確認済み）だが `actions/deploy-pages@v4` が「Found 0 artifact(s)」「No artifacts named github-pages were found for this workflow run」で失敗。GitHub artifact列挙の一時的な不整合が疑われるが未確定。**mainは新コミットだが本番Pages配信は未成功で、実際の配信版は未確認。** 正式ルール6.2(6)のデプロイ失敗停止条件のため、ワークフロー設定変更・再実行・再デプロイはせず停止。公開成功と扱わない。
- **再実行結果（2026-12-15）**：ユーザー「うんお願い」で、失敗した本番Actions [49486703051](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/49486703051) の再実行を個別承認。GitHub Actions write操作 `rerun_failed_workflow_run_jobs` がsuccess、run_attempt=2。再実行でもbuild/uploadはsuccessだがdeploy-pages@v4がfailure。初回のartifact 0件と異なり、再実行ログは `Multiple artifacts named "github-pages" were unexpectedly found ... Artifact count is 2`。実行APIのartifact一覧でも同名2件（ID 16854225961 / 16853827645、いずれも未期限切れ）を確認。**同名artifact重複が再試行を妨げるため、設定変更やartifact削除、追加再デプロイは未承認として停止。** mainはv68.2コミット `179e5854c92cc494104b2d285f5ca21cab03af37`、review/v65.1はv68.2.0コミット `ebb149da14a2a24a298c27e4fa073e4677fc9f4d`。実配信版は未確認。
- **残作業・再開条件**：公開用artifact重複への対処方法（失敗runのartifact整理後再実行、または新規workflow runなど）と必要な操作権限・安全性を確認し、ユーザーの別途承認を得る。現時点では本番Pages配信成功と扱わない。本番正式タグ、端末実機、旧形式案件の削除、互換処理撤去、OneDrive実送信・写真保存実機検証は未実施。

### 【単体カメラ：v68.2 本番公開前準備】2026-12-15／develop CI合格・本番公開承認待ち
- **承認・範囲**：ユーザー「おっけ本番公開前まで進めていこう」により、レビュー確認済みv68.1.4を基に正式版候補v68.2の番号整合・既存テスト・本番公開承認待ちまで承認。mainへの反映、レビュー再公開、旧形式案件の端末内削除、互換コード撤去は含まれない。
- **GitHub・公開条件**：カメラrepo読取・push権限・Actions確認可。develop pushは `.github/workflows/develop-checks.yml` でNode22/24自動テストのみ。review/v65.1 pushはreview Pages公開、main pushは本番Pages公開。作業開始時main=`5db661f339d14017a44329925d62ef02a64cf803`、review/v65.1=`72fef60c18eacf3a1b0f7ccfc08edebd12eef0e4`、developも同SHA。main..develop ahead53/behind0（既存レビュー変更を含む）。
- **実施済み**：カメラdevelopの `version.json`・`js/app-version.js`・`service-worker.js` の旧版68.1.4表記とキャッシュ名を68.2へ改番。最終書込コミット `179e5854c92cc494104b2d285f5ca21cab03af37`。今回アプリ挙動、PhotoStore、OneDrive、削除ガードは変更なし。main/reviewブランチは更新していない。
- **完了結果**：最終CI [49485515396](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/49485515396) はコミット `179e5854c92cc494104b2d285f5ca21cab03af37` に対してNode22/24両方success。develop版番号3ファイルとも68.2整合を取得確認。main・review/v65.1は変更なし。次は本番公開の個別承認待ち。配信HTTP・実機確認、旧形式案件削除、互換コード整理は未実施。

### 【単体カメラ：旧形式1案件の端末手動削除許可】2026-12-14／develop v68.1.4 CI合格・レビュー公開承認待ち
- **ユーザー承認と実際の前提**：旧形式案件は残り1件で写真も本人確認済み、今後旧形式写真は増えず「削除していい」。対象はユーザーが過去案件整理から手動選択した、caseIdが確定する旧形式写真を含む案件の端末内削除。旧形式のOneDrive送信照合のみ必須判定から除外し、警告付き最終確認を行う。新形式の送信済み／画像整合性、現在作業中案件／セッション不明／送信処理中のブロックは維持。通常のアルバム削除には旧形式解禁を波及させない。自動削除・OneDrive上の削除・形式変換・案件番号の変更・未紐付け旧写真の件名推測削除は行わない。
- **原因と実装対象**：現行js/case-cleanup.jsのlegacyStorage一律blockedと、js/photo-state.jsのdeleteManyでの旧形式拒否が二重にある。PhotoStore.deletePhotoは写真、同期、Blob実体のIndexedDB削除を同一transactionで行う。修正対象はcase-cleanup.js、photo-state.js、対応テスト。写真破損防止、写真が残った場合は案件メタ情報を残して再試行可能にする。レビュー公開・本番公開は別承認。
- **版番号の整合**：ユーザーの先の指示「次からそうしよう」に基づき、共通DEVELOPMENT_RULES.mdの4.2に**単体カメラだけ**正式版2区切り・レビュー候補3区切りの例外を追記（親repo develop `2a7555a7d79d6b67a8ff62574becccf28787b7a3`）。しらべの形式は不変。レビュー候補はv68.1.4、正式版候補v68.2。以前の版名は変更しない。
- **実装結果（2026-12-14）**：カメラdevelop `72fef60c18eacf3a1b0f7ccfc08edebd12eef0e4`。js/case-cleanup.jsで旧形式の送信照合不可だけを手動整理時に許容し、旧形式件数と送信未確認を表示、削除確認に警告を追加。caseId・案件セッション・画像整合性・現在案件・送信中のガードと新形式送信/版照合を維持。js/photo-state.jsのdeleteManyに案件整理専用の旧形式許可オプションを導入し、他の削除経路では旧形式削除禁止を維持。photo-store.js既存のIDB同一transaction削除を利用、外部送信先は削除しない。test/case-cleanup.mjs・tests/photo-blob-state.mjsで旧形式紐付けありの手動削除成功、紐付けなしの保持、通常削除での拒否、新形式保護を確認。version.json/js/app-version.js/service-worker.jsはv68.1.4へ更新。
- **自動テスト／公開（2026-12-14）**：カメラdevelop Actions [49244125481](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/49244125481) Node22/24成功。mainは`5db661f339d14017a44329925d62ef02a64cf803`、review/v65.1は`073c32c6fcaf6476cf134c32f21b8dc38923fe46`で変更なし。**レビュー公開・本番公開は未実施**。端末で実際の旧形式写真と案件削除の実機確認は未実施。合格済みSHAを提示し、レビュー公開の個別承認を求める。

- **レビュー公開承認・反映（2026-12-14）**：ユーザー「うんお願い」によりv68.1.4のレビュー公開を個別承認。カメラdevelop SHA `72fef60c18eacf3a1b0f7ccfc08edebd12eef0e4`、Node22/24 CI [49244125481](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/49244125481) success、review/v65.1旧SHA `073c32c6fcaf6476cf134c32f21b8dc38923fe46`からahead7/behind0、review-pages.ymlはreview/v65.1へのpushでGitHub Pages公開しmainもcheckoutすることを確認。expected_sha付き非force fast-forward成功、review/v65.1は対象SHA、version.json=68.1.4。公開Actions [49246508493](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/49246508493)はsuccess。checkout main/review、combined Pages artifact作成、upload、Deploy to GitHub Pagesの各stepもsuccess。公開設定URLは `https://odako-kawakubo.github.io/electronic-board-camera/review/`。独立HTTP取得と実機画面での配信版・削除動作は未確認。mainは `5db661f339d14017a44329925d62ef02a64cf803` で変更なし。実機の旧形式案件削除、本番公開は未実施。

### 【単体カメラ：文字サイズ表示・編集中操作】2026-12-14／レビューPages配信成功・ユーザー端末で未確認（調査中）
- **今回の承認済み範囲**：ユーザー「シンプルに現在の文字サイズ出して」「編集中でも文字サイズ変えれる仕様にする方向」「まとめて3でいいよ」と承認。v68.1.0.2でCI合格済みの①写真保存保護②編集完了後のプレビューサイズ復帰③看板描画倍率統一を保持し、④件名/住所/採取箇所名/試料No./日付の選択文字サイズ数値表示⑤項目別編集中のA+/A-/リセット操作（フォーカス維持・値反映）⑥5項目の上下限・再描画・リセットを回帰検証。次レビュー候補はv68.1.0.3。現行の文字サイズ上下限や画像保存形式、OneDrive・IndexedDB仕様は変えない。
- **反映済み／確認中**：カメラdevelop v68.1.0.3 コード変更（js/board.js・index.html・styles/app.css）、テスト拡張（tests/board-render-consistency.mjs）、バージョン3ファイル更新。編集時のサイズ変更ボタンは多重イベント+入力欄blurの共通bindTapから分離し、pointerdownでフォーカスを保持、click単独で変更。ラベルと現在設定値を即時表示。入力中の実機操作は未確認。途中CIで追加テストのmock不足が失敗し修正済み。最終CI結果確認後に成果SHAと公開承認要否を報告。
- **完了結果（2026-12-14）**：カメラdevelopコミット `073c32c6fcaf6476cf134c32f21b8dc38923fe46`、GitHub Actions [49233524311](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/49233524311) で Node22/24両方success。最初の失敗は新しいテスト環境のmock不足（undoBoardEdit未定義）、修正して再試験合格。1〜3件の既存修正と既存回帰テストを維持。2026-12-14ユーザー「うん公開お願い」でレビュー公開を個別承認。カメラ公開経路review/v65.1を照合し非force fast-forward実施。iPhone実機の文字サイズ・撮影保存・OneDrive送信は未確認。
- **レビュー公開結果（2026-12-14）**：ユーザー承認後、`review/v65.1` を旧 `22bfa78cdc42145b86af01c7149cfbb6e2d7f1aa` からCI合格済み `073c32c6fcaf6476cf134c32f21b8dc38923fe46` へ非force fast-forward。差分はahead29/behind0。カメラの現行review-pages.ymlはreview/v65.1 pushで公開（共通正式ルールのreview/currentとは名称差があるため既存カメラ経路を使用）。公開Actions [49237572845](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/49237572845) success、GitHub環境URL `https://odako-kawakubo.github.io/electronic-board-camera/review/`。ワークフローの配信成功まで確認、URLの独立HTTP読み取り・iPhone実機操作は未確認。 その後ユーザーより「公開できてない」と報告。再調査でカメラdevelop/review/v65.1とも対象SHA、review-pages Actions success、Pages公開artifactあり、後続のmain/reviewの上書きワークフローなしを確認。外部URLの直接HTTP確認はwebツールでアクセス不可、containerはDNS解決不可のため未検証。公開完了の断定を撤回し、端末側表示状況（旧版/404/起動不可）とversion.jsonの配信実態の確認が残る。main本番は変更なし。今後は実機で①写真保存②項目完了後のプレビュー③撮影と保存看板④文字サイズ変更を確認。

### 【単体カメラ：現場撮影保存・編集UI・看板一致修正】2026-12-14／develop v68.1.0.2 CI合格・レビュー公開承認待ち
- **承認範囲**：ユーザーが正式版v68.1.0で①写真保存できずOneDriveにもなく2端末で発生、②住所等を編集後に右側プレビューが小さいまま、③撮影中と撮影後の看板の改行位置等が一致しない、と報告。ユーザー「それでやってみようか」「うん進めていこう」で、レビューv68.1.0.1を基盤に3件の原因修正と回帰テストを承認。看板は共通Canvasを維持し文字/余白/罫線を一様倍率へ統一。保存は画像生成・IndexedDB・画面反映を切り分け、失敗時の画像保護と再試行を優先。次レビュー候補v68.1.0.2、その後正式版希望v68.2.0。レビュー・本番公開と正式確定は別途個別承認。
- **現状／原因候補**：カメラmain v68.1.0 5db661f339d14017a44329925d62ef02a64cf803、develop/review v68.1.0.1 22bfa78cdc42145b86af01c7149cfbb6e2d7f1aa。GitHub読書き・CI取得可。develop pushはテストのみ。camera.jsは元/完成の別動画フレームをCanvas化してBase64二本を保持、PhotoState.addNew()は保存成功後のUI例外で失敗表示し得る。board.jsは描画関数共通だが異なるサイズで文字の最低px値と余白が再計算され、改行がずれる可能性。finishSingleBoardEditField()はCSS class解除後にCanvas再計測を予約しない。2端末でOneDriveにも写真がないためUIだけの問題とは断定しない。
- **安全と現在地**：既存写真・写真ID・OneDrive送信状態・オフライン動作維持。自動削除・移行をしない。解析から実装・テストへ進行中。実機・実通信は未確認。

- **実装結果（2026-12-14）**：カメラrepo develop f0c293b1dd6d7b0f428ea19c3aac1fcef840bc38（v68.1.0.2）。変更12ファイル21コミット（直前レビュー候補v68.1.0.1から）。js/board.js：390×242基準の共通Canvas座標で文字・余白・罫線を描いてからctx.scaleで出力サイズへ統一し、撮影時/保存画像の改行計算を一致させる。項目別編集の終了時に再描画しvisualViewport resizeも監視。js/camera.js：撮影時の案件と看板を固定、videoから元フレームを1回だけ取得し合成画像を生成。二本のJPEGを順次toBlobで生成しBase64文字列のメモリ負荷を抑える。保存失敗時は撮影確認画像を保持して同一写真ID/Blobで再試行可能にする。フォント読込後に画面看板を再描画。写真保存後の補助UIエラーを保存失敗と混同しない。js/photo-record.js：ネイティブJPEG Blob対応。js/photo-state.js：保存コミット後の画面読込例外は保存済みとして扱い、一覧の再読込とOneDrive同期の再判定を行う。旧形式互換処理の追加なし。既存写真の削除・移行なし。
- **テスト／公開状況（2026-12-14）**：追加テストtests/camera-capture.mjs（単一元フレーム/Blob保存/同一画像での保存再試行）、tests/board-render-consistency.mjs（出力倍率による文字組み不変/個別編集完了後の再描画）。既存tests/photo-blob-store.mjs（Native Blob元画像・完成画像）、tests/photo-blob-state.mjs（UI再読込に失敗してもOneDrive再判定通知）拡張。カメラdevelop [GitHub Actions 49224455078](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/49224455078) Node22/24両方success。途中版番号3ファイル不一致とテストfixture未更新で失敗があったが、最終合格。対象コミットf0c293b1dd6d7b0f428ea19c3aac1fcef840bc38。main 5db661f339d14017a44329925d62ef02a64cf803（正式v68.1.0）維持、review/v65.1 22bfa78cdc42145b86af01c7149cfbb6e2d7f1aa（公開済みv68.1.0.1）維持。レビュー公開・本番公開・タグ作成は未実施。iPhone実機/実OneDrive通信での再現・解消は未検証、2端末で発生した原因は確定していない。レビュー公開の個別承認を待つ。正式版目標v68.2.0。

### 【単体カメラ：端末保存情報・案件整理の2本柱】2026-12-11／v68.1.0.1レビュー公開成功・v68.1.1正式版候補
- **承認と対象**：ユーザー「端末保存の項目の情報と案件整理機能の2本」「互換処理はもう考えなくていい」「うん進めていこう」「これって同時進行できる？」。対象は単体カメラv68.1.0の(1)端末保存状態・写真実容量/内訳・推定空き・容量不足案内、(2)案件別写真実容量・OneDrive送信状態に基づく整理候補/手動削除安全性。旧Base64互換を新たな管理UI/計算の対象に含めない。**既存データの自動削除・移行はしない**。OneDrive上のデータを削除しない。しらべは参考であり今件では変更しない。
- **実装前の確認**：カメラdevelop/mainとも `5db661f339d14017a44329925d62ef02a64cf803`（v68.1.0）。GitHub読書き権限・develop CI Actions取得可能。develop pushは自動テストのみ、main/review pushはPages公開起動。`storage-manager.js`は画像メタ情報の`completedBytes/originalBytes`から集計、`case-cleanup.js`も同様に案件容量を算出し、実Blobと不一致を検出できない。`photo-store.js`にBlob実体、`photoSync`にアップロード状態がある。独立モジュールの整理を並行し、共通の読み取り専用実測で照合する。UI警告は撮影妨害しない頻度とし、未送信/不明・不整合の写真がある案件は整理不可とする。自動削除は実施しない。既存ブランチの他担当作業を上書きしない。
- **現在地**：読み取り解析と変更設計。2本の統合テスト後に合格SHAを提示し、レビュー公開は個別承認を得る。本番公開は別途承認。



- **実装結果（2026-12-11）**：カメラrepo develop `22bfa78cdc42145b86af01c7149cfbb6e2d7f1aa`（v68.1.0.1）。2本柱の共通読取基盤として `js/photo-store.js` にIndexedDBのBlob実体を走査する `inspectBlobInventory` を追加し、画像本体は呼出元へ保持しない。①`js/storage-manager.js` は完成画像・元画像・孤立/所属不一致Blobの実サイズと欠損数を表示し、ブラウザ推定容量80%以上または推定撮影可能枚数100枚未満で設定内の控えめな整理案内を表示、既存の「過去案件を端末から整理」へ誘導。②`js/case-cleanup.js` は案件容量を実Blobから算出、画像欠損・所属不一致・孤立データが関係する案件の削除をブロック。過去案件の選択・再確認・端末のみ削除の既存フローを保持。旧Base64の表示・容量推定は新しい端末保存UI対象から除外（ただし既存データを強制削除したり、不明データの上書きを許すことはしない）。新たな自動削除やOneDrive変更はなし。`tests/storage-diagnostics.mjs`新設、`tests/photo-blob-store.mjs`・`tests/case-cleanup.mjs`に実容量/孤立・所属不一致保護のテスト追加、CIワークフローに組込み。HTMLで整理案内を追加。正式版との差分は17コミット、11ファイル。
- **テスト／公開状態（2026-12-11）**：候補 `22bfa78c` の[develop Actions 48715658150](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48715658150)でNode.js 22/24とも**success**。途中のcase-cleanupテスト未対応と容量警告テストの期待値設定でCI失敗があったが、fixture/期待値の修正と追加テストを経て最終合格。現行mainは正式v68.1.0 `5db661f339d14017a44329925d62ef02a64cf803`、review/v65.1は旧レビューv68.0.1 `7d94ff3abb07883a8690f70eb54d34d51c79a5e6`で不変。**今回のレビュー公開・本番公開は未実施・個別承認待ち**。iPhone実機での容量表示・警告発火・案件整理安全判定、ブラウザ/OneDriveの実通信は未検証。ブラウザquotaはオリジン全体の推定値であり端末の絶対的な空き容量ではない。旧形式残存データの自動移行/削除を行わない。残作業はレビュー公開承認→実機確認→正式版確定・公開の個別承認。

- **レビュー公開の個別承認（2026-12-11）**：ユーザー「68.1.1でいいよ公開しよう」。直前に提示されたレビュー公開への承認として扱い、v68.1.1は次回正式版の指定番号とする。正式運用ルールではレビュー候補は4区切りのため、今回のレビュー実機確認は既存v68.1.0.1を維持。カメラrepo develop候補 `22bfa78cdc42145b86af01c7149cfbb6e2d7f1aa`、review/v65.1旧SHA `7d94ff3abb07883a8690f70eb54d34d51c79a5e6`、main `5db661f339d14017a44329925d62ef02a64cf803`、CI Actions 48715658150成功を確認。review/v65.1 pushはGitHub Pagesレビュー配信を起動。**レビュー公開のみ承認。本番mainは未承認・変更しない。**

- **レビュー公開成功（2026-12-11）**：カメラrepo `review/v65.1` を旧 `7d94ff3abb07883a8690f70eb54d34d51c79a5e6` からCI合格済み `22bfa78cdc42145b86af01c7149cfbb6e2d7f1aa`（レビュー版v68.1.0.1）へexpected_sha付きforce:falseでfast-forward。GitHub Actions [48716267269](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48716267269) のbuild・artifact・Deploy to GitHub Pagesまでsuccess、workflowもcompleted/success。review SHA一致・main `5db661f339d14017a44329925d62ef02a64cf803`（v68.1.0）維持を確認。レビューURL `https://odako-kawakubo.github.io/electronic-board-camera/review/`。次回正式版番号はユーザー希望v68.1.1で、実機確認後に正式版確定・本番公開の個別承認を得る。iPhoneの実機容量・孤立Blob判定・案件整理の実操作は未確認。タグ・本番公開は未実施。

### 【単体カメラ：Blob保存基盤移行】2026-12-11／正式版v68.1.0公開成功・ユーザー動作問題なし報告
- **承認範囲**：ユーザー「よしやってみようか」で、2026-12-11に提示した単体カメラv68.0基準のBlob化（画像・写真情報・photoSync分離、案件単位読み込み、サムネイルは完成画像を直接表示、撮影・取込・編集・共有・送信・案件整理の対応、版管理と重複送信防止、不要なBase64保存処理の置換、開発CI）を承認。写真ID・画質・元画像解放ルール・OneDrive保存先・UIは維持。旧形式の自動変換・自動削除、外部連携は対象外。レビュー公開・正式版確定・本番公開の承認は含まれない。
- **基準**：カメラrepo `odako-kawakubo/electronic-board-camera` develop `8078a885d172b4473f950bf0ab5fae939082e29c`（v68.0）。コード解析時にphoto-stateが全案件のBase64を保持し、表示・編集・OneDrive送信・エクスポートがDataURLを参照することを確認。既存写真と送信状態の自動削除禁止、未送信や曖昧な送信結果は安全側で停止する。
- **状態**：正式ルール・ブランチ・CIトリガーを確認し、実装開始。開発中の変更・テスト結果・停止理由はこのブロックに追記する。他担当のブロックは上書きしない。



- **実装の到達点（2026-12-11）**：カメラrepo develop `7d94ff3abb07883a8690f70eb54d34d51c79a5e6`、レビュー候補表示v68.0.1。基準v68.0から19コミット、15ファイル変更（photo-store/state/viewer/album/onedrive-sync/storage-manager/case-cleanup、テスト、版番号など）。`photos`・`photoBlobs`・`photoSync`に分離、完成画像の現在案件分のみObjectURL表示、元画像は送信検証後解放、版照合と未確定アップロードの自動再送抑止。旧形式は自動消去・自動変換せず、編集・削除を保護。プレビュー・外部出力をBlobへ更新。
- **自動テスト**：カメラ develop [Actions 48679152927](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48679152927) のNode22・24ともsuccess。追加テスト`photo-blob-store.mjs`（IndexedDB模擬・原子的保存/失敗rollback/版一致/旧形式保護）、`photo-blob-state.mjs`（案件別読込/URL解放/編集失敗復帰）、`photo-blob-sync.mjs`（Blob送信・OneDrive結果不明時の重複防止・編集中版一致）がsuccess。途中の版番号3ファイル不一致コミットはCI失敗したが最終コミットは合格。実機、実OneDrive通信、ブラウザのIndexedDBを使った統合試験は未実施。
- **レビュー公開の個別承認（2026-12-11）**：Blob化レビュー候補v68.0.1（カメラdevelop `7d94ff3abb07883a8690f70eb54d34d51c79a5e6`）について、ユーザー「よしやっていこうか」でレビュー公開を承認。正式版v68.0とレビュー版が同一オリジン・同一IndexedDBを共有し、レビューを実機で開くと旧正式版がVersionErrorとなる可能性、旧Base64写真は自動移行せず読取不能の可能性を事前説明済み。公開前にカメラreview/v65.1のSHA、develop対象SHA、main維持、CI Node22/24成功、レビューpushがPagesレビュー公開を起動するワークフローを確認。**レビュー公開のみ許可。本番公開は未承認。**
- **停止条件／重大な公開前リスク**：カメラ Pages `.github/workflows/pages.yml`・`review-pages.yml` でmainはルート、レビューは同一オリジンの`/review/`に配信される。両版とも同じIndexedDB名`electronic-board-camera-prototype`を使う。Blob化ではDB version 3→4のため、レビューを開くだけで共用DBがv4に上がり、従来の正式版v68.0（v3でopen）が`VersionError`で使えなくなる可能性がある。規則6.2のデータ互換性／不可逆操作の危険として**この時点で作業を停止**。レビュー・本番公開は未実施。回避案：レビューと正式版のIndexedDBを別名に隔離（ただし保存領域・セッション・OneDriveの分離範囲を確認し、追加の環境/運用仕様変更の承認が必要）。ユーザーの追加判断を得るまで書込み・公開を継続しない。

- **レビュー公開成功（2026-12-11）**：ユーザー個別承認後、カメラ `review/v65.1` を旧 `ae3f39af300d0d54cfa9d8b0e52f72b272ea676b` からCI合格済みのBlob v68.0.1 `7d94ff3abb07883a8690f70eb54d34d51c79a5e6` に、expected_shaを指定して**非強制fast-forward成功**。[GitHub Actions 48708150629](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48708150629) はレビューサイトのビルド、Pages artifactアップロード、Deploy to GitHub Pagesを含めてjob conclusion=success。レビューURL `https://odako-kawakubo.github.io/electronic-board-camera/review/`。公開後にreview SHA一致、mainがv68.0 `8078a885d172b4473f950bf0ab5fae939082e29c` のままを確認。サイト直接HTTPと端末での版表示・撮影/画像Blob保存・オフライン/OneDrive実通信は**未確認**。レビュー起動で同一オリジンDBがv4となり旧正式版v68.0が使用不可となるリスク、旧Base64画像の非表示・未送信の危険があるため、テスト端末で既存未送信写真なしを確認し、非本番のテスト案件のみ使用。レビュー動作が合格しても本番公開は**別途個別承認が必要**。

- **ユーザー実機確認報告（2026-12-11）**：ユーザー「今のところ問題ないな動作確認クリアしてる」と報告。レビューv68.0.1について現時点で不具合報告なし・ユーザー確認合格として記録。具体的な端末/機能ごとの個別結果や実OneDrive通信は独立に取得しておらず、全項目の実測証跡があると断定しない。開発側CIはNode 22/24 success（run 48679152927）、レビュー配信success（run 48708150629）、対象SHA `7d94ff3abb07883a8690f70eb54d34d51c79a5e6`。正式版mainはv68.0のまま。本番公開は個別承認待ちで、承認後も事前にmainとの差分・ワークフロー起動条件・SHA・既存保存データの注意点を照合する。

- **正式版公開の個別承認（2026-12-11）**：ユーザーはレビューv68.0.1実機について問題なし・合格と報告し、「うん進めていこう」で正式版反映を明示承認。正式版番号はv68.1.0。レビュー合格 `7d94ff3abb07883a8690f70eb54d34d51c79a5e6` から版番号関連3ファイルのみ変更したカメラdevelop候補 `5db661f339d14017a44329925d62ef02a64cf803` を対象とする。develop Actions 48709115101でNode22/24 success。main旧SHA `8078a885d172b4473f950bf0ab5fae939082e29c`、mainとの差分ahead20/behind0、reviewはv68.0.1を保持。main pushでGitHub Pages本番配信が起動することを確認。旧Base64の非移行・同一IndexedDB更新のリスクは説明済み。実OneDrive通信などの個別検証証跡は未取得。本番公開結果は別途記録する。

- **正式版公開成功（2026-12-11）**：個別公開承認に基づき、単体カメラ `main` を旧v68.0 `8078a885d172b4473f950bf0ab5fae939082e29c` からBlob正式版v68.1.0 `5db661f339d14017a44329925d62ef02a64cf803` へexpected_sha付きforce:falseでfast-forward成功。開発 `develop` 同SHA。レビュー `review/v65.1` は動作確認済みv68.0.1 `7d94ff3abb07883a8690f70eb54d34d51c79a5e6` のまま保持。本番 [Actions 48709194739](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48709194739) の Pages build/artifact/Deploy to GitHub Pagesを含む全ジョブsuccess。事前の [develop CI 48709115101](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48709115101) はNode22/24ともsuccess、レビュー版からのコード差分は版番号関連3ファイルのみ。本番URL `https://odako-kawakubo.github.io/electronic-board-camera/`。実機の正式版表示・端末写真保持・OneDrive実送信・圏外再起動は公開後未確認で、ユーザーによる確認が必要。旧Base64写真の新方式非対応・未送信写真リスクは残る。元画像解放後の看板再編集はOneDrive接続が必要。GitHub正式版タグは現行の接続ツールにタグ作成機能がなく未作成（対象SHAを記録）。次作業：端末でv68.1.0反映と既存写真/新規テスト撮影を確認し問題があれば個別解析。

- **正式版公開後のユーザー確認（2026-12-11）**：ユーザー「現状問題ないね」と報告。v68.1.0正式公開後、現時点で不具合報告なし。Blob化の実装・develop Node22/24 CI合格・レビュー公開とユーザー動作確認・本番GitHub Pages配信成功までを一区切りとする。正式版の端末版表示の個別確認、実OneDrive通信、圏外再起動、旧Base64未送信データの有無は個別証跡なしとして未確認のまま保持。旧形式の自動移行は未実装、正式版タグは未作成。追加の公開や改修は実施しない。

### 【単体カメラ：v68.0正式版候補の準備】2026-12-10／本番公開成功・実機未確認
- **承認範囲**：単体カメラ v67.1.9 の正式版移行準備を提案し、ユーザー「68.0にしていいよ」により正式版番号をv68.0に指定。今回の承認は版番号の統一と最終自動テスト・候補提示までとし、mainへの本番公開は個別承認待ち。新機能の追加・保存形式変更・実案件への書込は対象外。
- **対象と実装**：カメラrepo `odako-kawakubo/electronic-board-camera` developのv67.1.9 `ae3f39af300d0d54cfa9d8b0e52f72b272ea676b` を基準に、`version.json`、`js/app-version.js`、`service-worker.js`（キャッシュ名・版コメント）のみをv68.0に統一。最終候補 `8078a885d172b4473f950bf0ab5fae939082e29c`。3コミット、変更3ファイルだけで、業務ロジック・IndexedDB・写真・OneDrive送信の処理変更なし。
- **テスト**：[カメラ develop Actions 48497069748](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48497069748) のNode22/24両方success。JS構文、シェル参照、版整合、案件整理、PWAライフサイクル、network-first/圏外キャッシュ、PWA更新回帰の全ステップsuccess。中間コミット`7b79659a`では3ファイルの版番号が一時不一致となりCI failure、最終候補では修正・合格。実機の圏外起動、既存写真保持、OneDrive実通信、本番配信後の版表示は未検証。
- **公開と残件**：確認時 mainはv67.1 `f08e3c82281ebd19e193f05c34b29cf2153b861c`、review/v65.1はv67.1.9 `ae3f39af300d0d54cfa9d8b0e52f72b272ea676b`。mainへのpushで`.github/workflows/pages.yml`がGitHub Pages本番配信を自動起動するため**本番公開の個別承認前にはmainを更新しない**。正式公開時は事前にmainとdevelopの差分・最新SHAを再確認し、対象コミットを固定して承認を得る。写真個別削除は再現しないため別課題として保留。



- **正式公開（2026-12-10・ユーザー個別承認）**：最終候補 `8078a885d172b4473f950bf0ab5fae939082e29c` のCI成功とmainとの差分ahead14/behind0（13ファイル）を提示し、ユーザー「うんお願い」でv68.0本番公開を個別承認。公開直前にカメラmain旧SHA `f08e3c82281ebd19e193f05c34b29cf2153b861c`、develop対象SHA、review/v65.1 `ae3f39af`、main pushがGitHub Pages公開を起動する `.github/workflows/pages.yml`、書き込み権限を再照合。expected_shaを指定しforce:falseでmainを対象SHAへfast-forward成功。mainの対象SHA再取得確認。[本番Actions 48497857508](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48497857508) のDeploy to GitHub Pagesステップはsuccess。正式URL `https://odako-kawakubo.github.io/electronic-board-camera/`。レビュー版v67.1.9は維持。実機の版切替・オフライン起動・写真保存・OneDrive送信の今回検証は未実施。次のBlob保存方式移行は別開発とし、未承認・未実装。

### 【単体カメラ：更新処理の既存コード置換】v67.1.9（2026-12-10／develop CI合格・レビュー公開成功・実機未確認）
- **承認範囲**：ユーザーはしらべとカメラの現行PWA更新方式比較を受けて「そうだねそれでいこうか」と承認。オンライン時は配信資材を優先、圏外時はキャッシュで起動、Worker切替が不確定でも通常reloadと再起動後の版照合で検証し、写真・案件・OneDrive送信状態は削除しない。ユーザーの追加確認「新モジュールはよいが、古い処理を残して新コードを継ぎ足していないか」について、旧処理の置換と不要ロジック削除を実施。前回までの全コードに重複がないことを保証する意味ではない。ユーザー「レビュー公開しよう」でv67.1.9のレビュー公開を個別承認。本番公開の承認は未取得。
- **解析**：しらべの `src/js/app-update.js`、`src/js/pwa/pwa-controller.js`、`src/service-worker.js` とカメラ `js/pwa-controller.js`、`service-worker.js` をdevelop上で比較。カメラはJS等をcache-firstにする分岐があり、更新準備不成立を明示エラーで中断。しらべは同一オリジン資材をnetwork-firstとし、Worker切替を確認できなくても一度reloadして再起動後に実行版を照合。カメラ実機のv65.33表示と更新準備エラーの直接原因・ネットワークログは未取得。
- **実装**：カメラrepo `odako-kawakubo/electronic-board-camera` develop `ae3f39af300d0d54cfa9d8b0e52f72b272ea676b`、v67.1.9。既存 `js/pwa-controller.js` の更新フローを全面整理・置換し、Worker切替を確認できなくても一度reload後のversion照合で判定、失敗時は警告のみ・自動再試行ループ禁止。既存 `service-worker.js` から `shouldUseNetworkFirst` と `cacheFirstAppRequest` を削除し、同一オリジンのnetwork-firstと圏外キャッシュfallbackへ統一。写真・IndexedDB・localStorageの破棄やSWの一括解除なし。版番号 `version.json`、`js/app-version.js`、SWを整合。
- **変更ファイル・テスト**：`js/pwa-controller.js`、`service-worker.js`、`version.json`、`js/app-version.js`、`tests/pwa-update-lifecycle.mjs`（更新待機、既にactive、切替遅延・worker不在時の一度だけreloadと未成功警告を検証）、新規 `tests/sw-cache-strategy.mjs`（通信優先・圏外キャッシュ復帰・外部originを介入しない）、`.github/workflows/develop-checks.yml`（古いキャッシュ優先関数の削除を検証）。GitHub Actions [48492559900](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48492559900) の Node22/24とも構文、版番号、案件整理、PWA更新、ネットワーク優先オフライン復帰の全ステップsuccess。実機更新・オフライン起動・iPhone既存キャッシュからの脱出は未検証。
- **公開・次**：カメラ `develop` のみ変更。カメラ `review/v65.1` はv67.1.8 `89b60c28ba4f1edf1458a1ee10fb247b50b25720`、`main` はv67.1 `f08e3c82281ebd19e193f05c34b29cf2153b861c` のまま。次はレビュー公開の個別承認を得てから対象SHAへ非強制fast-forwardし、Pages配信・iPhone実機・既存写真の保持を確認。既存データ削除・再インストールは行わない。


### 【単体カメラ：過去案件の端末内一括整理】v67.1.8（2026-12-10／develop CI合格・レビュー公開成功・実機未確認）
- **承認範囲**：単体カメラの過去案件一括削除をしらべの容量整理方式（最終変更日優先、複数選択、削除直前再検査、現在案件・未送信保護、端末のみ削除）に揃える。ユーザー「うんそれでいいとおもう」で承認。写真単体の削除不具合は正式版・レビュー版で再現せず保留。OneDriveファイル・フォルダ削除、本番公開は未承認。ユーザー「うんおねがい」でv67.1.8のレビュー公開を個別承認。
- **現状・実装**：カメラrepo `odako-kawakubo/electronic-board-camera` develop 最終コミット `89b60c28ba4f1edf1458a1ee10fb247b50b25720`（実装 `f8eeb063b996e0c3c01d6879088bbbd5b24e82cf`、キャッシュ番号修正 `89b60c28`）。設定画面「過去案件を端末から整理」から、最終撮影等の古い順、案件ID・写真枚数・概算容量・削除可否を一覧表示し、複数選択と最終確認後に端末内の写真／OneDrive送信メタデータ／案件セッション／看板入力／採取箇所履歴を整理。現在案件、案件セッション不明、OneDrive未送信・参照ID未確認・処理中、チュートリアル、caseIdを持たない旧写真は保護。OneDrive送信ルーチンには端末整理用の排他ロックを追加。削除直前再検査、部分失敗時は残り案件・写真を保護し結果表示。案件採番カウンタ、OneDrive上のデータ、本番mainは変更なし。
- **変更ファイル**：カメラ `js/case-cleanup.js`（新規）、`js/photo-onedrive-sync.js`、`index.html`、`styles/app.css`、`service-worker.js`、`js/app-version.js`、`version.json`、`tests/case-cleanup.mjs`（新規）、`.github/workflows/develop-checks.yml`。写真形式・DBスキーマ・通常の個別写真削除は変更なし。版番号は `67.1.8` に整合。
- **テスト**：初回 Actions [48487607031](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48487607031) はSWキャッシュ文字列の旧版残留で版番号整合チェック失敗、コード修正済み。最終 [48487678366](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48487678366) の Node 22/24 とも構文、参照、版整合、新規案件整理の削除ガード・失敗・レガシー安全性、PWA更新回帰が全てsuccess（job結果を確認）。iPhone実機の画面・タップ・保存容量解放量、OneDrive実通信、再起動後の写真削除状態は未確認。
- **公開・次**：カメラdevelopのみ更新。review `review/v65.1` はv67.1.7 `d79e87d514f9ee040fb0cb1704f8b4529b7111d9`、mainはv67.1 `f08e3c82281ebd19e193f05c34b29cf2153b861c` のまま。レビュー公開は最終CI済み `89b60c28` へのfast-forwardを**個別承認待ち**。現行レビューPWA実機では旧データを消さず、可能なら独立したテスト案件だけで削除を確認する。実案件を使った試験削除はしない。


### 【単体カメラ：PWA更新状態の判定改善】v67.1.7（2026-12-10／レビュー公開成功・実機未確認）
- **承認範囲**：v67.1.6レビュー版で「アップデート」を押した後に汎用「通信状態を確認して」エラーが出る。GitHub v67.1.3以降のPWA更新フロー解析を提示、ユーザー「うんそれですすめていこう」でv67.1.7の更新状態判定・失敗理由表示・写真等を消さない再試行を承認。ユーザー「うんお願い」によりレビュー公開を個別承認。本番公開は未承認。
- **解析と実装**：カメラrepo `odako-kawakubo/electronic-board-camera` develop `68d02e28887cd9676012eef50bdf2f90beddfde4`。対象 `js/pwa-controller.js` でwaiting / installing / controllerchangeに加え200msごとの制御状態再確認を実施。既にactiveに遷移した場合、元のcontrollerとの相違を要求し、更新後のページ再読み込みと版照合で確定。activationの欠落イベント・タイムアウトを保守的に判定し、失敗時の原因文字列を表示。更新中の写真、IndexedDB、localStorage、Cache Storageの一括消去・Service Worker解除はしない。版番号 `67.1.7` とキャッシュ名を `version.json` / `js/app-version.js` / `service-worker.js` で整合。
- **動作回帰テスト**：develop `d79e87d514f9ee040fb0cb1704f8b4529b7111d9` に `tests/pwa-update-lifecycle.mjs` を追加し、`.github/workflows/develop-checks.yml` のNode22/24ジョブで実行。待機中workerの切替成功、既にactiveのケース、切替不成立の失敗表示・リロード抑止・検証キー消去をVMモックで検証。[Actions 48479247117](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48479247117) Node22/24ともsuccess。先行コミットの[Actions 48479190356](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48479190356) もsuccess。
- **公開と残課題**：review `review/v65.1` をv67.1.6 `d3eeadfb47cabc215bac02e9aa381031ded3b060` から対象SHA `d79e87d514f9ee040fb0cb1704f8b4529b7111d9` に非強制fast-forward成功。Pages [run 48479487003](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48479487003) はdeployジョブを含めsuccess。レビューURL `https://odako-kawakubo.github.io/electronic-board-camera/review/`。main v67.1は変更なし。実機の原因ログ・実配信経路のSW制御変化は未検証。既存v67.1.6の古い更新コードからv67.1.7への初回移行時に旧不具合が残る可能性があるため、SafariのレビューURL直接開き直しで端末データを保持した状態の復旧確認が必要。

### 【単体カメラ：看板編集ヘッダー折返し修正】v67.1.6（2026-12-10／レビュー公開完了・実機未確認）
- **承認範囲**：ユーザーの実機画像で看板編集左ヘッダー「看板編集」「入力完了」が折り返す不具合。ユーザー「いや文字小さくしていいよ／入力完了に関しては完了でいいよ」の指示に従い、横並びのまま縮小しラベル変更。文字入力本体・看板プレビュー・写真保存・OneDrive・本番公開は対象外。
- **実装**：単体カメラrepo `odako-kawakubo/electronic-board-camera` develop `d3eeadfb47cabc215bac02e9aa381031ded3b060`。ヘッダー間隔8→6px、タイトル18→15px・折返し禁止、入力完了→完了（14→13px・折返し禁止）、入力時のモードバッジ幅・余白・フォントを縮小。PWAキャッシュ更新を確実にするため版番号・SWをv67.1.6に整合。変更ファイル `index.html` `styles/app.css` `version.json` `js/app-version.js` `service-worker.js`。保存データ仕様変更なし。
- **テスト**：develop Actions [48476466693](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48476466693) のNode.js 22・24ともsuccess。静的CIはiPhoneでの文字の折返し表示までは保証しない。実機再確認待ち。
- **公開**：ユーザー「おけ公開して」によりレビュー公開承認。レビュー `review/v65.1` を `87bbfb7fa8b3e57afb86f439adb780d12c3fb5e8` から最終 `d3eeadfb47cabc215bac02e9aa381031ded3b060` へ、ahead1 / behind0を照合して非強制fast-forward成功。Pages [Deploy review site to Pages 48477476614](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48477476614) はdeployジョブを含めsuccess。レビューURL `https://odako-kawakubo.github.io/electronic-board-camera/review/`。main正式版v67.1は変更なし。

### 【単体カメラ：看板編集1項目入力＋撮影左ボタン改善】v67.1.5（2026-12-10／レビュー公開）
- **承認と対象**：ユーザー「まあ一回やってみようかそれで」で、入力中だけ左の看板編集フォームを1項目表示にし中央の看板プレビューを維持する案を承認。続いて「うんおねがい」で撮影画面左「場所・検体・看板」ボタン間隔と展開後▲▼の操作性調整を承認。ユーザー「うんこうかいしよう」でv67.1.5のレビュー公開を承認。本番公開、写真保存データ・OneDrive・削除処理は対象外。
- **実装**：単体カメラrepo `odako-kawakubo/electronic-board-camera` developの `94a00f7d8af45d76de2f11d4ec444987b24985d2`（左側1項目入力）、`d9caff4369c20daaa60f53720eceeb50df2f8db3`（v67.1.5版整合）、最終 `87bbfb7fa8b3e57afb86f439adb780d12c3fb5e8`（メイン間隔8→12px、展開操作間隔3→6px、左側スクロールの連鎖抑制）。変更ファイル `index.html`、`js/board.js`、`styles/app.css`、`version.json`、`js/app-version.js`、`service-worker.js`。写真の保存形式変更なし。
- **開発テスト**：[Develop checks 48474476741](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48474476741) Node22/24とも成功（静的回帰）。iPhone実機のキーボード・カーソル・看板プレビュー維持・タップ判定・履歴ボタンは未検証。
- **レビュー公開**：カメラrepoではレビュー公開ブランチが共通ルール例の `review/current` ではなく `review/v65.1`。review `0bd1962f4d82e92009cea9d1cb454f7a63a5ee4b` から最終SHAへ、ahead3 / behind0を照合して非強制fast-forward完了。GitHub Pages [Deploy review site to Pages 48475104712](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48475104712) を検証対象。レビューURL `https://odako-kawakubo.github.io/electronic-board-camera/review/`。main正式版 `f08e3c82281ebd19e193f05c34b29cf2153b861c`（v67.1）は無変更。
- **残課題**：レビュー実機で入力欄が隠れないか、1項目入力中の文字カーソル操作と中央プレビュー、入力完了後の一覧復帰、採取箇所履歴、撮影画面左ボタンのタップ範囲を確認。実際の座標ずれ原因は未確定。


### 【単体カメラ：採取箇所名履歴ボタン】2026-12-10／v67.1.4 レビュー公開完了・実機未確認

- **承認範囲**：`odako-kawakubo/electronic-board-camera` の看板編集UIでサンプリング時の採取箇所名に案件別履歴ボタンを追加（ユーザー「それでやってみよう」）。候補はボタン押下時のみ開き、選択後に入力とプレビューへ反映。ユーザー「うん4でいこう」により次レビュー版番号を `v67.1.4` とし、直前のレビュー公開確認を継続。写真一括削除修正・過去案件一括削除・キーボード／スクロール修正・撮影左操作ボタン当たり判定調整は今回対象外。
- **変更・コミット**：カメラrepo `develop` の履歴UI実装 `4a253f23e6c9e43296cd9d7c6b9c08ff65552364`、版番号・SW cache整合 `0bd1962f4d82e92009cea9d1cb454f7a63a5ee4b`。変更ファイル `index.html` `js/board.js` `styles/app.css` `version.json` `js/app-version.js` `service-worker.js`。既存localStorageの案件別履歴を利用、保存形式・写真・OneDriveデータは変更なし。
- **テスト**：GitHub Actions [Develop checks 48471817509](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48471817509) のNode 22/24は構文・アプリ参照・版整合・PWA静的回帰が全項目success。履歴UIの実機タッチ・キーボード・候補表示の動的操作は未検証。
- **レビュー公開**：カメラrepo現行レビュー公開経路は `review/v65.1` へのpush（しらべ共通ルール例 `review/current` と異なる）。レビュー枝 `b9474fb593e2ae5b8cca2c4dfd0c7abcb120aa4f` を上記CI合格コミットへ非強制fast-forward。GitHub Actions [Deploy review site to Pages 48471869156](https://github.com/odako-kawakubo/electronic-board-camera/actions/runs/48471869156) はsuccess。レビューURL `https://odako-kawakubo.github.io/electronic-board-camera/review/`。main正式版v67.1に変更なし。レビューサイト実機起動・表示版・Service Workerキャッシュの実機確認は未実施。
- **次の作業**：ユーザーがiPhoneでv67.1.4の履歴ボタン表示と候補選択を確認し、問題があれば原因解析から対応。次回UI改善として入力欄のキーボード隠れ、カーソル操作中の左リスト飛び、撮影画面左ボタンの当たり判定と間隔を別承認の修正範囲で検討。複数写真削除の既知不具合と過去案件一括削除は未実装。


### 【端末容量超過・OneDrive写真重複防止】v0.2.2.1（2026-12-09／develop CI合格・レビュー公開承認待ち）

- **承認範囲**：3端末同時撮影時に端末CでlocalStorage容量超過が発生し、OneDriveへ写真は格納されたが写真メタ情報が共有されず、未送信のまま別名で重複アップロード。過去に開いた案件を端末Cから整理すると同期回復。ユーザー「番号は0.2.2.1…解析から」「うんそしたらそれで進めてみようか」でv0.2.2.1として①端末Snapshot容量の見える化、②容量不足時写真送信停止、③OneDrive送信済みIDを用いた安全な後送、④保存方式再設計のための測定を承認。今回は自動削除、実案件試験、review/main公開の承認なし。
- **解析**：端末Snapshotは`project-store.js`で全案件を単一localStorageキーに毎回JSON保存、Firestore未送信キュー・疎finish cache・診断ログも別localStorageキー。写真Blobと送信状態はIndexedDB。送信側はOneDriveアップロード後にphotoRecordとqueueの書込が失敗するとpending継続し、同名衝突時に別名再送し得た。写真が既にOneDriveに存在しているため今次作業は自動回収・削除はしない。
- **実装中**：developへv0.2.2正式版の試料No.表示修正をピンポイントで移植（チュートリアル改善はそのまま）。版番号`v0.2.2.1`とSW APP_CACHEを一致させた。容量超過時にsnapshot書込み失敗を通知し写真アップロード前の端末永続化確認に失敗したら安全停止。OneDriveアップロードのverified itemIdをIndexedDBへ先に永続化し、photoRecord／Firestore後送が失敗しても次回はitemIdから存在確認・メタデータ再試行のみ行う。送信済みか識別できないファイル名衝突では番号付きコピーを増やさず停止し、別写真が既知である衝突のみ決定的別名を1回試す。端末容量UIからlocalStorageキー別・案件別・IndexedDB写真サイズ・browser origin概算を読み取り専用で計測可能。
- **テスト結果**：新規 `tests/device-storage-photo-resume-v0221.mjs`（容量不足の送信停止、送信済みIDのverified receipt経由後送、未知の同名409停止、案件Snapshotの失敗時ブロック維持、localStorage容量内訳）と既存 `tests/output-sampling-number-hotfix.mjs`を共通回帰に登録。初回 [48238239111](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48238239111) はテストに「既知の別写真」を混入させたためunknown 409期待と不一致で失敗、テストデータを修正。最終コードコミット `0a90b26f8344e3a0e1ccf0358226ae0c4f2c0a6b` に対する [develop CI 48238328851](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48238328851) はNode22/24とも全回帰success。ジョブログで新規5検証とWorkflow contractのPASSを確認。外部ネットワーク・実Firestore/OneDrive・端末実機テストは未実施。
- **GitHub確認**：GitHub連携によるブランチ書込・Actions結果とジョブログ取得成功。コンテナからGitHub直接git接続は `Could not resolve host: github.com`。旧develop Actions実行が長時間in_progressとなり最新CIが一時pendingだったが解消。review/currentからdevelopはahead33/behind0のfast-forward可能。ただしreview公開は未承認。

- **保留する設計変更**：単一localStorage案件Snapshotの分割・IndexedDBへの移行は、端末の実容量内訳を計測する前には実施しない。既存のオフライン案件・未送信キュー・写真を移行中に失う恐れがあるため、移行・再起動・複数端末復旧の検証手順とロールバックを固める必要がある。
- **次の検証**：review公開承認が得られたらCI済みコード `0a90b26` へreview/currentを非強制fast-forwardし、常設レビューHostingの公開Actionsを確認する。その後、外部非接続サンプル・端末容量UIで実測し保存形式移行の影響範囲と安全な旧データ引継ぎを設計。実測前にlocalStorage案件Snapshotを自動削除・移行しない。
- **ブランチ・公開**：mainはv0.2.2 `e92e9659`のまま、review/currentはv0.2.1.1 `7f4edb4`のまま。developとmainは独立履歴でdiverged、mainの該当業務ロジックのみ手移植（ブランチ履歴改変なし）。review/currentの更新は必ず別途承認と履歴・CI条件の照合後に行う。タグ未作成。


- **2026-12-10追加承認・方針変更**：ユーザーは「不具合でアプリを入れ直すと未送信写真が失われうる」点を重視し、「容量不足でも可能な限りOneDriveへの写真退避を優先し、重複送信は防ぐ」「端末容量・未送信写真があるときはデータ消去・再インストールを避けるよう警告する」方針で「その方針で進めよか」と承認。これにより、以前の「端末Snapshotの保存失敗を理由に写真送信を一律停止」は**撤回**。元画像/完成画像の端末保持、既存Firestore/OneDriveの保存先、端末案件の自動削除なしの方針を維持。
- **追加実装（develop、レビュー・本番未公開）**：`src/js/photos/photo-onedrive-sync.js` のlocalStorage Snapshot保存失敗だけによる写真送信ゲートを削除し、写真Blob/OneDriveの送信済みreceipt（IndexedDB）を活用。OneDrive送信直後はreceiptを先に保存し、Firestore/queue反映失敗後の再試行は写真本体の再アップロードを避けてメタデータの再送を行う既存処理を維持。同名・正体不明のOneDrive 409は重複防止のため停止を維持。`project-store.js`の不要になった事前保存判定関数を削除（保存失敗記録自体は保持）。`sync-ui.js`では保存エラー時「端末保存エラー」を表示し、端末容量ダイアログに「未送信写真の可能性・アプリ削除やデータ消去をしない」警告を追加。既存の読み取り専用容量計測・案件別写真/レコード量表示は保持。
- **修正コミット・検証**：実装/テストをdevelopに反映。最終コード候補 `76a533575b3c28da78581f8e50f1194b81c72961`。テスト `tests/device-storage-photo-resume-v0221.mjs` を「localStorageの保存失敗時も写真退避を試みる → IDB receipt確保 → Firestore写真情報失敗 → 再開時に同一写真を再送しない」に変更。途中の `39ef4cb1` に対するActions run 48470331723はsuccess、後続の更新によって中間CIはcancelledとなった。最終候補のActions run 48470487400は本記録時点でpending・**未確認**。GitHub Actionsはdevelopへのpushで共通回帰テストのみ。実機・外部OneDrive/Firestore通信は未実施。
- **未完了・次の判断**：最新CIのNode22/24結果を確認し、不合格なら修正・再検証。容量の事前警告閾値は実端末で使用量を測定してから確定する（保存エラーの警告は今回反映）。写真撮影後のIndexedDB保存確認、通信断からの復旧、同名409の動作はレビュー実機確認が必要。実機テストは隔離された環境または外部非接続サンプルに限定。CI合格後はテスト済みSHAを提示し、review/current公開は個別承認を受ける。mainは触らない。


- **2026-12-10追加承認：容量警告POPから過去案件整理（最終変更日優先）**：通常の案件削除はそのまま残す。警告POPに案件別の最終変更日時・端末容量・送信状態、複数選択による端末削除を追加する。ユーザー「現状削除できるよね？それはそのままでいい」「容量の大きさというよりは最終変更日が古い順」「うんそれでいこう」で承認。現在案件・未送信レコード・未送信写真・同期完了未確認の案件は警告経路から削除不可。テスト案件は既存経路がFirestoreも削除するため警告経路からは除外し、Firestore・OneDriveへの書込み禁止。日付不明は末尾、同日のみ容量降順。端末データは自動削除しない。
- **実装状態（developのみ）**：`src/js/projects/project-storage-cleanup.js`でレコードのupdatedAt/lastEditedAt/fieldEditedAtから最終変更日時を導出し、案件Snapshot・未送信キュー・IndexedDB Blob送信状況を確認。削除直前の再検査に成功した場合だけ`project-store.js`のrollback付き端末Snapshot削除後、元画像・完成画像を既存`deleteLocalPhotoData`で削除。`photo-local-store.js`は旧projectId空欄Blobも検査。`sync-ui.js`で端末容量の明細と選択候補を表示し、仮の事前注意基準はlocalStorage概算3MiB、またはブラウザorigin目安80%、実保存エラーでは即警告。1案件1セッション原則のPOPと手動の「端末容量」を併用。`src/service-worker.js`に新規モジュールをオフラインキャッシュ登録。`tests/storage-cleanup-v0221.mjs`を共通回帰に追加。既存のサイドパネル削除フローは変更しない。
- **残作業・検証**：最終コード候補は `539040b1304c9462a5c6ef54277e937d5732505a`（削除後の候補選択復帰・保存エラー即時警告まで含む）。Actions run `48472402279` は本記録時点でpending。Node22/24の結果、特に新規テスト・SWキャッシュ契約の確認が必要。実端末で日時の表示の正しさ（RecordのupdatedAtが編集日時として妥当か）、IDB容量確認、未送信保護、削除後の再計測、iPadでの警告の邪魔にならなさを確認する。過去案件の安全な同期完了判定は現行の端末syncMetaとキューに基づく保守的な近似であり、サーバーとの最新突合ではない。警告閾値は端末実測後に調整する。レビュー・本番公開は未承認。


- **2026-12-10厳格自動テスト・停止（写真消失リスク）**：ユーザー「そうだね厳しめにテストしてみて」で容量警告と写真保存の異常系テスト強化を承認。外部非接続モックのみ。`tests/storage-failure-matrix-v0221.mjs`（候補表示後の未送信増加、IDB/キュー読取不能、Snapshot保存失敗、写真削除失敗、古い順、現行案件保護）と`tests/photo-upload-failure-matrix-v0221.mjs`（オフライン・接続復帰・Firestore参照失敗後のreceipt再送、IDB receipt保存失敗、OneDrive実在確認不能、revision変更、削除済写真）を追加して`tests/run-regression.sh`に登録。最終テスト追加コード `f3a5bb905ed3b53fb333d77fef5a3a402262037f` の [Actions run 48474599968](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48474599968) はNode.js 22/24ともsuccess。実Firestore/OneDrive通信・iPad等の実機確認は未実施。
- **追加の危険発見・修正前停止**：現行`project-storage-cleanup.js`の削除可否は`entry.syncMeta.hasSyncedOnce`（過去の一度の同期）と`listUnsent`空、IndexedDB写真Blobの`uploadStatus !== 'uploaded'`件数のみを検査する。追加の故障注入で「hasSyncedOnce=true、未送信キュー空、Blob uploaded相当、photoRecordにoriginalItemId/completedItemIdが無い」という状態でも`canDelete=true`を確認。**当該photoRecordのクラウド退避を確認せず端末削除できる可能性**があり、実データ喪失リスクがある。既存テストが全PASSでもこの安全性は保証されない。DEVELOPMENT_RULES 6.2の不可逆操作リスクにより、削除経路の追加修正とレビュー公開を停止。次に必要なのはクラウド参照の照合/安全な削除可否基準の明確化・修正範囲提示・ユーザー承認。自動削除、review/current、main、実データは変更していない。


- **2026-12-10追加承認・安全判定の調整／合格**：厳格テストで判明した「photoRecordのOneDrive保存先IDが不明でも削除可能」の件について、ユーザーは「厳しすぎる気もするな」と指摘し、「**未送信レコード・未送信写真が明確に存在する場合は削除不可**、**保存先IDだけ不明な場合はリスク警告・明示確認後に端末削除可能**」を「そうだねそれでいこうか」で承認。既存サイドパネル案件削除の動作は変更せず、容量警告からの整理機能だけを修正。`project-storage-cleanup.js` に `unverifiedPhotoCount` を加え、photoRecordにoriginalItemId/completedItemIdがどちらも無い場合だけ注意対象とする。削除実行側も `allowUnverifiedPhotos` を省略時falseにし、明示承認なしでは消せない。`sync-ui.js` は警告件数を表示し、全体削除確認とは別に該当案件の「復元できなくなる可能性」への同意を要求。削除直前に再検査し、未送信キュー・Blob pending、読み取り不可、同期状態未確認の制限は維持。テスト `storage-cleanup-v0221.mjs` の正常系に確認済みIDを設定し、`storage-failure-matrix-v0221.mjs` に「保存先ID不明は警告付き許可」「承認しても未送信を消せない」異常系を追加。最終コードコミット `edc29ba18f1a136fc4e262a9d772e38e4982f330`。この後developに文書更新コミット `df1d77e33c8b3214ef7864063f2c59ddf7134f54` が並行反映され、[Actions run 48475161275](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48475161275) はNode.js 22/24ともsuccess。実機・実Firestore/OneDrive通信は未実施。OneDriveにファイルが存在する保証はなく、利用者への警告により判断する設計。review/current・mainへの公開は未承認。


- **2026-12-10 レビュー公開完了（ユーザー個別承認）**：ユーザー「おけ反映しよう」でv0.2.2.1のレビュー公開を承認。公開直前にdevelop `321dfcfe6bbfebf11242354d35f32c52b808bcdf` の [Actions 48475283362](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48475283362) がNode22/24ともsuccess、review/current旧 `7f4edb4cffde822bd0ba7f18b644abf0f6a7f13b` からdevelopへの比較がahead71/behind0、版番号・SWとも0.2.2.1、review/currentへのpushだけがレビュー配信を起動することを確認。expected SHA付きforce:falseでreview/currentを `321dfcfe` へfast-forward成功。[レビューActions 48475551495](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48475551495) はtest(22)、test(24)、deploy-review全てsuccess。Firebaseログで217ファイル、`hosting[odako-shirabe-review]: release complete`、`Deploy complete!`、`Hosting URL: https://odako-shirabe-review.web.app` を確認。レビューURL `https://odako-shirabe-review.web.app/app.html`。mainは `e92e9659ca87414e7d04bf5f19f68c9a3bd8e579` のまま変更なし。レビューと本番はFirestore/OneDriveを共有するため実案件への試験書込禁止。実機での機能確認、配信先の独立HTTP取得、実Firestore/OneDrive通信は未実施。正式版確定・main公開には別承認が必要。

### 【緊急修正：試料採取写真の試料No.】v0.2.2（2026-12-09／本番公開完了）

- **承認範囲**：現行正式版v0.2.1から試料採取写真PDF右上の番号を建材No.ではなく写真タブと同じ試料No.に変更する緊急修正。ユーザー「ちょっとそれ入れ込もうか」「うん続けて」で実装・検証を承認。候補 `e92e9659ca87414e7d04bf5f19f68c9a3bd8e579` とCI合格を提示後、「うんお願い」でmainへの本番公開を個別承認。
- **実装**：main `5840dfa622d003d35be96343e5e2615bb387472c` を基点に `fix/v0.2.2-sampling-photo-number` で修正。試料No.を現在の採取対象建材の連番から算出。写真レコードの古いsampleNo/sampleBaseNo優先を出力から削除。PDF右上を「案件番号-試料No. 採取枝番」に統一。Record・Firestore・OneDrive・保存・同期・写真撮影・チュートリアルには変更なし。
- **変更ファイル**：`src/js/output/output-format.js`、`src/js/output/output-view-model.js`、`src/config/app-config.js`、`src/version.json`、`src/service-worker.js`、`tests/material-r-number-v0206.mjs`、`tests/output-sampling-number-hotfix.mjs`、`tests/run-regression.sh`、`tests/run-legacy-regression.sh` の9ファイル。旧テストが期待していた建材No.を現在仕様へ変更（検証削除・緩和なし）。一時的に追加したfixブランチのテスト用Workflowは最終候補から削除済み。
- **テスト**：fixブランチの [Actions 48235138676](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48235138676) でNode22/24全回帰成功。初回は旧テストの期待値不一致、2回目は一時Workflowが通常3本構成テストに衝突、修正の上で合格。実機・実Firestore/OneDrive通信は行っていない。
- **本番公開**：main旧SHA `5840dfa622d003d35be96343e5e2615bb387472c` を照合、main...fixはahead12/behind0・9ファイルのみ。2026-12-09 mainをexpected SHA付き・force:falseで `e92e9659ca87414e7d04bf5f19f68c9a3bd8e579` へfast-forward成功。[本番Actions 48235407514](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48235407514) はNode22/24テスト・SHAチェック・deployすべてsuccess。Firebase CLIログで215ファイル、`hosting[odako-chousa-system-pwa]: release complete`、`Deploy complete!`、`https://odako-chousa-system-pwa.web.app` を確認。mainの `version.json` とService Worker `chousa-app-v0.2.2` 整合確認。
- **残課題**：実機PWAの更新・採取写真PDF表示の確認は未実施。deploy先ファイルの独立HTTP取得は未確認。正式タグv0.2.2は未作成（接続ツールにタグ作成手段なし）。review/currentはv0.2.1.1 `7f4edb4` のまま。本番修正はdevelopにも取り込む必要があるが、P1先行変更・レビュー番号の改番と競合しうるため **この公開承認だけではdevelopの再ベースやレビュー公開は行わない**。次の開発前にdevelopへの取り込み方法とレビューv0.2.2.xへの改番を整理する。

### 【バージョン命名ルール改定】2026-12-04（文書のみ・ユーザー承認済み）

- **合意内容**：現行正式版v0.2.1を起点にレビュー版v0.2.1.1→v0.2.1.2→v0.2.1.3…と修正・改善を積み重ね、まとめて次の正式版v0.2.2として確定する。v0.2.2公開後のレビュー初回はv0.2.2.0、以降v0.2.2.1…と続け、次の正式版はv0.2.3。4桁目は公開済み正式版からのレビュー更新を表し、レビューで開発する次期正式版の番号を先取りしない。
- **変更対象と承認**：ユーザー「解釈違いがあったかそこは変更しよう」により、`docs/DEVELOPMENT_RULES.md` 4.2の正式ルール改定と本HANDOFFへの記録を承認。今回の作業は文書のみ。既存のコード版表示v0.2.1.1・Service Worker・テスト・Firebase設定・review/current・mainは変更しない。
- **今後**：バックアップ／復旧／緊急運用は設計段階。実装前に5項目の変更範囲・検証条件を提示して別途承認を得る。次のレビュー版はv0.2.1.2を候補とするが、開発と公開の許可をこの文書改定から推定しない。過去の版番号と履歴はその時点の事実として保持する。

### 【常設レビュー環境への移行】2026-12-04（初回配信成功／実機確認待ち）

- ユーザー「常設レビュー環境にしていこう」で、期限付きreviewプレビューチャンネルから**別Hostingサイトのliveチャネル**へ移行方針決定。Firebase Hosting liveは期限なし。ユーザーのFirebase画面でサイト `odako-shirabe-review` の作成と認証許可ドメイン追加を確認。Entra SPAリダイレクトURI追加はユーザーの「おけ」で完了報告、実ログイン未検証。
- 実装コード `7f4edb4cffde822bd0ba7f18b644abf0f6a7f13b`。専用 `firebase.review.json`、`.firebaserc` ターゲット、レビュー公開ワークフロー、契約テスト、`docs/REVIEW_PERMANENT_MIGRATION.md` を準備。通常の `firebase.json`、本番デプロイworkflow、`src/`、`main` を変更しない。
- ユーザー「うんすすめていこう」を常設レビューへの個別公開承認として扱い、review/currentを`dd90d27`から`7f4edb4`へSHA照合・force=falseでfast-forward。 [run 47266526274](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47266526274) でNode22/24・deploy-reviewすべて成功。Firebaseログに`hosting[odako-shirabe-review]: release complete`、`Deploy complete!`、`Hosting URL: https://odako-shirabe-review.web.app`。旧previewサイトは削除せず。
- **新URLは `https://odako-shirabe-review.web.app/app.html`**。実機ブラウザ起動、Firebase Auth/Graphログイン、PWA/オフライン操作は未確認。レビューと本番はFirestore/OneDriveを共有するため実案件へのテスト書込みは禁止。



### 【P1 チュートリアル改善】v0.2.1.1（2026-12-04／review公開完了・実機確認待ち）

- **範囲と実装**：基本チュートリアル43ステップ（既存ID・順序・操作ステップ維持）の案内文を画面幅に依存しない表現に調整し、機能別ガイド5項目（仕上表／建材リスト／写真の管理3画面／分析結果／帳票の出力）を追加。GitHub実装コミット `ac2a9e16197342a5cc8ec285ea3c30ce52eb2879`。変更は`src/app.html`、`src/css/guide.css`、`src/js/guide/guide-controller.js`、`src/js/guide/operation-guide-data.js`、`src/js/guide/tutorial-steps-output.js`、`src/js/guide/tutorial-steps-photos.js` の6件。既存保存・同期・Firebase・OneDrive処理は変更なし。
- **版番号更新**：ユーザー承認「0.2.1.0の追加だから0.2.1.1」に従い、`src/config/app-config.js`・`src/version.json`・`src/service-worker.js`・`tests/material-r-number-v0206.mjs` の4件だけを`v0.2.1.1`へ統一したコミット `dd90d274d9b1d5b49dce74c299b0a4d9ee368098`。P1機能自体の追加修正なし。
- **自動テスト**： [develop run 47254048374](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47254048374) Node 22/24とも成功。ユーザー「うん公開しようか」によりreview公開を別途明示承認。公開前確認でdevelop head `dd90d27`、review旧head `3183f1d`、main `5840dfa`、review...対象はahead19/behind0、共有回帰合格を確認。
- **レビュー配信**：`review/current` を旧headのexpected SHA付き・`force:false`で `dd90d27`へfast-forward。`main`は変更なし。 [review run 47254240315](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47254240315) は test(22)、test(24)、deploy-review すべてsuccess。配信ログ：`Deploy complete!`、215ファイル、Firebase Hosting version `75a1045fc7dcd951`、固定レビューURL `https://odako-chousa-system-pwa--review-t7h7oo97.web.app/app.html`、期限2027-01-03 02:47:49 UTC。配信成功は実機での機能保証を意味しない。
- **残件・注意**：PC/iPhone/iPadの版表示・5機能別ガイド・写真ガイド3画面・基本43手順・狭幅と横向き・出力タブ・再起動/圏外起動・PWAキャッシュ更新を外部非接続サンプルで確認。レビューと本番のFirebase・OneDriveは共通であり実案件/新規案件の試験書込は禁止。既存ホームアプリの削除前に端末内・未送信データを保全。正式版v0.2.1のmainとタグ未作成状況はそのまま。


### 【正式版公開】v0.2.1（2026-12-03／main反映・Firebase Hosting live配信成功、実機確認待ち）

- **今回の承認範囲**：ユーザー「では正式版行こうか」を、直前に案内した『3区切りへの統一・再テスト・公開候補の確定準備』を進める指示として実施。**mainへのpushは本番自動デプロイのため、リリース対象SHAと結果を提示したのち別途明示承認を得る**。レビューをv0.2.1.1に更新する意図はなく、レビューv0.2.1.0は旧ホーム登録名で維持。
- **実施変更**：`src/config/app-config.js`、`src/version.json`、`src/service-worker.js`の版コメント・APP_CACHE、`tests/material-r-number-v0206.mjs`の期待値をv0.2.1.1→**v0.2.1**に統一。最終コードSHA `807a2f96efee135230d997f930106edb0325b376`。作業前のdevelop SHA `adbd7ef10a524f440a43f2c5d6139cb62a51a722`との比較で変更は上記4ファイルのみ（4コミット）。業務ロジック／Record／Firestore／OneDrive／CSS／アプリ内の表示名には変更なし。
- **含める既存改善**：v0.2.0.1〜v0.2.0.12の既存レビュー済み品質改善（写真の端末保存・閲覧／Q-01通常編集保存失敗対策／Q-07・Q-21データ保護／Q-09仕上表構造保存／Q-12 Undo/Redo競合保護／Q-22のR001採番運用維持／G1保存整合性／G2仕上表処理／G3表示・PDF／G4 Q-18 Store通知・共通化／v0.2.0.12のホーム起動障害修正）。**Q-19 CSS整理、G5新調査モードは含めない**。今回正式版のみの追加としてPWAホーム登録名をSHIRABE（manifest name・short_name、iOS meta）に変更する。レビューには反映していない。
- **検証**：[develop CI run 47052457961](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47052457961)でNode.js 22・24とも全共有回帰テストsuccess。GitHubで`src/version.json`・appConfig.version・Service Worker APP_CACHEのv0.2.1一致、appConfig.mode=stable・revision空、manifest SHIRABEの設定を再取得確認。本番Actions`firebase-hosting-deploy.yml`はmainへのpush時に同じ全テスト・3区切り版番号の条件・exact main SHAを検証後、本番Hostingへ自動配信する。
- **未検証・注意**：Chromeで前版ホーム操作が復旧した旨のユーザー報告はあるが、v0.2.1正式版の本番サイト・iOS/Androidホーム登録名・iPad・圏外起動/更新・本番Firestore/OneDrive実通信・複数端末共同編集の今回の実機検証は**未実施**。reviewと本番はFirebase/OneDriveの業務データを共有するため、実案件への試験書込みは禁止。既存ホームアイコンは改名の自動反映が保証されず、端末内未送信データの保全前にPWAを削除しない。
- **本番公開（2026-12-03・ユーザー個別承認済み）**：公開前に候補`5840dfa622d003d35be96343e5e2615bb387472c`が最新developと同一、main旧headが`7ad51610469c92c0373a62347f5e5f08bdc52626`、main...developのahead 160/behind0とSHA祖先関係、[develop CI 47052600439](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47052600439) Node 22/24両成功、version.json・appConfig.version・Service Worker APP_CACHE v0.2.1一致、manifest name/short_name SHIRABE・iOS meta設定一致を再確認。直前の公開可否質問へのユーザー「うんおねがい」を本番公開の個別承認として受け、`main`を旧headのexpected_sha付き・`force:false`で上記候補へfast-forward成功。 [本番Actions run 47052853564](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47052853564) はtest(22)・test(24)（各stable-version gate含む）・deployすべてsuccess。Firebase CLIログで`Deploy complete!`、`hosting[odako-chousa-system-pwa] release complete`、215ファイルを`src`から配信、Hosting URL `https://odako-chousa-system-pwa.web.app`を確認。GitHub mainのversion.jsonは0.2.1、manifest name/short_nameはSHIRABE。比較でmainと公開前develop commitは同一。review/currentは0.2.1.0で従来登録名維持。
- **公開後の確認範囲・残件**：公開サイトのHTTPレスポンス（/version.json・/manifest.json）の独立取得はツール環境のDNS/取得制約で未実施（CLI配信成功とmain上の版設定までは実証）。ユーザーPC/iPhone/iPadの起動・登録名・オフライン/再起動・Service Worker更新挙動は未確認。Firestore/OneDriveはレビューと本番で同じため、試験には外部非接続サンプルを使い、実案件に試験書込しない。既存PWAを削除する前に未送信・端末内データの保全を確認する。正式版タグv0.2.1は未作成：現在のGitHubコネクタにタグ作成APIがないため、今後利用可能な管理手段で上記本番SHAに作成する（タグを作成済みと扱わない）。


### 【ホーム登録名】SHIRABE／正式版v0.2.1のみ（2026-12-03／develop CI合格、レビュー公開は行わない）

- **依頼・目的**：ユーザー「正式版に行く前にホームに登録したときの名前変えたい SHIRABEにして」。端末ホーム画面にインストール／追加するときの表示名だけを大文字「SHIRABE」に統一する。アプリ内の操作画面名・ブラウザタブtitle・アイコン・保存／同期・Record・CSS・業務処理は変更しない。
- **現状・原因**：既存`src/manifest.json`は`name: アスベスト調査システムPWA`、`short_name: 調査システム`。`src/index.html`と`src/app.html`は同manifestを参照するがAppleのホーム登録名指定がない。
- **実装（開発承認範囲）**：`src/manifest.json`の`name`・`short_name`をともに`SHIRABE`へ変更。`src/index.html`・`src/app.html`双方のheadに`apple-mobile-web-app-title=SHIRABE`のmetaを追加。レビュー候補として版表示`src/config/app-config.js`・`src/version.json`・SWのコメントとAPP_CACHEをv0.2.1.0→**v0.2.1.1**へ更新。固定版テスト`tests/material-r-number-v0206.mjs`の期待値をv0.2.1.1へ更新し、`tests/run-regression.sh`にmanifestと両HTMLの登録名をチェックする回帰検証を追加。最終コードSHA `b6c8e8baea7d6e41b3fc1fe33ea60fb5ba02791b`。GitHub比較で変更ファイルは当該8件のみと確認。
- **自動検証**：[develop run 47051396767](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47051396767)でNode.js 22・24両方success。新設の「PWA install name: SHIRABE (manifest and iOS metadata) PASS」および既存のアプリ・R001・同期等の回帰テストに合格。Firebase・OneDriveの実通信／実機ホーム登録名の更新を確認したわけではない。
- **端末側の注意**：既にホーム画面に追加済みの名称はOS・ブラウザによって自動更新されない場合がある。再追加が必要でも、既存インストールを削除する前に未送信データ・端末内データの保全を確認する。安全性が確認できないままPWAを削除しない。
- **最終方針の再確認（ユーザー承認）**：ユーザー「正式版だけでいいんだけどねSHIRABEにかえるのは」→「そう それですすめよう」により、**SHIRABEの名称変更は正式版v0.2.1にだけ取り込み**、レビュー版v0.2.1.0を従来名のまま維持する。従ってv0.2.1.1をレビュー公開する計画は取り下げる。GitHubを再取得し、review/currentのmanifestが旧名称、developのmanifestがSHIRABE、mainのmanifestが旧名称であることを確認。実装済みの命名設定はdevelopに保持し、正式版公開時の変更に含める。レビュー/本番が現時点で未変更であることはGitHub上で確認済み。
- **公開・次工程**：当面review/current（v0.2.1.0）とmain（v0.2.0）は変更しない。developのv0.2.1.1は未公開の中間コードであり、本番版ではない。正式版を確定する際に版番号3ファイル（app-config / version.json / Service Worker）と固定版番号テストを**v0.2.1に統一し、全自動テスト**を実施する。SHIRABEを取り込む最終リリース候補のSHAを提示して正式版確定を承認してもらい、その後に**本番公開の個別承認**を得てmainへ反映する。正式版用の端末ホーム登録名変更は実機未確認であり、既存PWAを削除する前に端末内データ・未送信データを保護する。

### 【正式版準備】v0.2.1（2026-12-03／v0.2.1.0レビュー公開済み・本番未公開）

- **ユーザー方針**：ユーザー「CSSは今は不要」「正式版0.2.1にむけてすすめよう」。次期正式版番号はユーザー指定の**v0.2.1**。DEVELOPMENT_RULESのv0.2.1「本番の緊急修正版」は例示であり、今回の通常の次期正式版として使う旨を確定時に記録する（既存開発ルールの無断改定はしない）。
- **対象**：本番v0.2.0（main SHA `7ad51610469c92c0373a62347f5e5f08bdc52626`）からレビュー済みv0.2.0.12（review/current SHA `108fc1a8007ab366244206d58d0afbe40173f216`）までの承認済み改善。G1保存整合性、G2仕上表性能、G3表示/PDF、G4 Q-18 Store通知、Q-01/Q-09/Q-11/Q-12/Q-22等の各修正とv0.2.0.12ホーム起動例外修正。リリースに無関係な新機能は加えない。
- **取り込まない項目**：Q-19 CSS整理は2026-12-03に再調査した結果、ユーザー「そんなに必要じゃなければいまはいいんじゃない？」により**今は修正せず現状維持**。G5の簡易調査モード新設も今回は見送る。ユーザーの業務要件整理では簡易調査＝工事内容・施工範囲を聞き弊社が対象建材を選定、採取・分析・調査成果物を作成するもの。既存の仕上表/建材リスト/写真をスマホで使う方針を検討中。強制的な調査モード切替は不要そうだが**未実装・G5正式確定ではない**。工作物は別途検討。R001の採番方式と担当分担の運用を維持。
- **差分監査（2026-12-03）**：GitHub compare `main...develop`はahead 131 / behind 0、90ファイル。src内の保存・写真・UI・PDF・版設定・サービスワーカー、テスト、docsに加えて**Actionsのデプロイ/テストワークフロー変更**を含む。compare `review/current...develop`はahead 3 / behind 0で変更ファイルは`docs/CURRENT_HANDOFF.md`のみ（この段階の確認時）。本番との差分が大きいため、CI成功＝全端末実機完了とはしない。
- **自動テスト既確認**：レビュー配信対象v0.2.0.12に対して [review run 47043574958](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47043574958)でNode.js 22/24のテスト・レビュー配信とも成功。developの最新文書更新 [run 47044518564](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47044518564)もNode.js 22/24成功。ユーザーはChromeで操作復旧を確認（「おお動いた動いた」）。スマホ/iPadでの全画面操作や実データ通信まで確認されたわけではない。
- **正式版候補作成（承認・実施済み）**：ユーザー「うんおねがい」により、提示済みの『v0.2.1候補をdevelopに作成して全自動テストまで』を承認。`src/config/app-config.js` の表示版、`src/version.json`、`src/service-worker.js` のコメント・`APP_CACHE`、`tests/material-r-number-v0206.mjs` の固定版番号期待値を `0.2.0.12`→`0.2.1`へ更新。コード変更最終SHA `83731302dd0d81ef531863b333b7cf4e5f529898`。GitHub比較でこの作業の変更ファイルが上記4件のみと確認。既存の保存・同期・Record構造・業務処理・CSS・Service Worker更新アルゴリズム・公開ワークフローへの今回の変更なし。正式版差分と仕様/変更履歴の最終確定、開発ルールの例示との整合は今後の正式版確定工程で扱い、ルールを無断改定しない。
- **v0.2.1候補 CI合格**：GitHub Actions [run 47048829179](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47048829179)でNode.js 22と24の共通回帰がともにsuccess。R001採番・未送信キュー保護・起動サンプル・画像/仕上表/帳票・Workflow contractなど既存検証が通過。GitHub上で新しい3つの版表示・キャッシュ名・固定版番号期待値が0.2.1で一致することを再取得確認。実Firestore/OneDriveや実端末の網羅確認は未実施。
- **段階と停止条件**：①develop正式版候補作成と共通CIは完了。②固定候補SHA `83731302dd0d81ef531863b333b7cf4e5f529898`を提示し、**レビュー公開の個別承認待ち**。③承認後にreview/currentを指定SHAへforceなしfast-forwardしレビュー実機確認、④正式版確定の承認、⑤mainの更新＝本番デプロイについて**別途個別承認**。現行mainへのpushは本番自動デプロイを起動する。今回`src/`・`tests/`は承認範囲の4ファイルだけ更新済み。`review/current`・`main`は変更していない。後続のHANDOFF追記はdevelopの文書コミットのみ。
- **レビュー版命名ルール承認・改番（2026-12-03）**：ユーザー「レビュー版は0.2.1.0とかにできる？」「うんごめんそれで進めてくれる」により、レビュー候補を`v0.2.1.0`、レビュー中に修正する場合は`v0.2.1.1`以降、確定後の正式版を`v0.2.1`とするルールに合意。`docs/DEVELOPMENT_RULES.md`の4.2を更新。`src/config/app-config.js`・`src/version.json`・`src/service-worker.js`（コメント・APP_CACHE）・`tests/material-r-number-v0206.mjs`（JSONの厳密な版一致を検査）を`0.2.1`から`0.2.1.0`へ更新。コード変更最終コミットは`2d1c4974e36b9dd4fcc9cfcb76cbff8cfba84e7b`。Record・写真・UI・CSS・保存・同期等の業務機能への今回の変更なし。旧`83731302`はv0.2.1の**過去の候補**でありレビュー公開対象ではない。今回の実装承認はdevelop変更とCIまでで、**review/currentへの公開もmainへの本番公開も承認されていない**。
- **v0.2.1.0 レビュー公開完了（2026-12-03）**：ユーザー「うんすすめていこう」で直前の『レビュー版をv0.2.1.0へ更新していい？』を明示承認。公開前に`develop` headが`3183f1d4a1221c998dbb660e83d4a983991e064a`、review/current旧headが`108fc1a8007ab366244206d58d0afbe40173f216`、差分がahead16/behind0であること、[develop CI run 47049584523](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47049584523)がNode 22・24成功、version・appConfig・Service Worker APP_CACHEが全て0.2.1.0と一致を確認。`review/current`をexpected旧SHA・force:falseで承認済み`3183f1d4`へfast-forward成功。 [レビューActions run 47049988035](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47049988035)はNode 22/24・deploy-reviewがすべてsuccess。Firebase CLIログで`Deploy complete!`、215ファイル、Hosting version `0a46f107ffb17ca7`、固定URL `https://odako-chousa-system-pwa--review-t7h7oo97.web.app/app.html`、期限2027-01-02 06:26:46 UTC、GitHub commit status `firebase-review=success`と一致を確認。公開先reviewの`src/version.json`も0.2.1.0をGitHubで確認。`main`はv0.2.0のまま未変更。**配信成功は実機起動・機能確認ではない**。Firestore/OneDriveは本番共用のため、レビュー上での実案件への試験書込み禁止。
- **最終確認項目**：ホーム全ボタン・サンプル起動、仕上表/建材/写真/帳票とR001、写真代表・看板、保存失敗・Undo/Redo、既存案件読込と圏外再起動の互換性、iPhone/iPad/PCの主要画面、更新後のSW切替・未送信キュー保護。自動テストと外部非接続サンプルで確認できる部分を先行し、Firestore/OneDriveは本番とレビューが共通のため実案件に試験書込みをしない。実通信・複数端末の未検証範囲は公開判断時に明記する。タグ作成手段・正式版タグの現状は別途確認し、未作成を作成済みとしない。
- **現在地**：v0.2.1.0はreview/currentでFirebaseレビュー配信成功。developはHANDOFF文書更新以外は同一コード。main v0.2.0未変更。Chrome/iPhone/iPad実機の画面確認、SW更新、実通信・複数端末検証、正式版確定、v0.2.1への改番、本番公開とタグ作成は未実施。

### 【優先障害】v0.2.0.11更新後の操作不能 → v0.2.0.12でChrome復旧確認（2026-12-03）

- **実機症状・確定証拠**：ユーザー報告「アップデート後、仕上表やボタンを押せず、バージョン確認ボタンだけ反応する」。Chromeでreview v0.2.0.11を直接開いても再現。F12 Consoleの実エラー：`Uncaught Error: 案件がありません。`、stack `refreshMaterialUsageDerivedFields (material-usage-derived.js:63:38) → seedInitialFinishRecords (finish-table-sample-seed.js:264:3) → initializeSampleProjectSnapshot (sample-session.js:19:3) → initHome (home-init.js:24:3)`。バージョンボタンは`initHome`先頭で登録されるが、新規作成等のボタンは末尾`initializeHome`で登録されるため、途中の例外で全操作が停止する。エラーログと経路のコード照合で直接原因を特定。以前に起こった類似不具合のすべてが同一原因かは不明。
- **導入時点の特定**：v0.2.0.6/7の`refreshMaterialUsageDerivedFields`は実案件なしでもサンプルの派生値をStoreへ計算可能だった。v0.2.0.8 G1で保存成功後のStore更新へ変更し、`shouldPersist`が真で現在案件なしなら`throw new Error('案件がありません。')`を追加。一方、`finish-table-sample-seed.js`側はv0.2.0.6〜11を通して`refreshMaterialUsageDerivedFields('seed-initial-finish')`を呼び続けていた。したがってv0.2.0.8以降の保存チェックとサンプル起動の組合せが直接原因。v0.2.0.11のStore notifier自体は当該例外の直接原因ではない。
- **修正・レビュー公開承認**：ユーザーに直接原因、対象ファイル、変更前後、非対象、テスト条件を提示し「うんすすめていいよ」でdevelopでのコード修正・自動テストを承認。合格コミットとレビュー公開の個別確認後、ユーザー「うんおねがい」でv0.2.0.12のレビュー公開を承認。本番公開やデータ削除は未承認。
- **修正内容**：`src/js/finish-table/finish-table-sample-seed.js`のサンプル派生値呼出を`refreshMaterialUsageDerivedFields('seed-initial-finish', { persist: false })`に変更。**サンプルのpart・usageLocationは再計算し、現在案件がないときもエラーにせず、未送信キュー・Firestoreを変更せず、fieldEditedAtを更新しない。**`src/js/finish-table/material-usage-derived.js`の実案件保存ガードと通常の保存パスはそのまま維持。
- **回帰テスト**：`tests/home-startup-sample-v02012.mjs`を追加。実際の`refreshMaterialUsageDerivedFields`・`seedInitialFinishRecords`・`initializeSampleProjectSnapshot`・`initHome`の関数コードをメモリ上の依存で実行。①実案件未選択の永続化を拒否、②サンプルの派生値だけ計算しQueue呼出0・timestamp無変更・Store清掃、③ホーム初期化を最後まで通し、`home-controller.js`の実`bindHomeEvents`で新規作成・サンプル・チュートリアルのクリックが動作することを検証。Firestore/OneDrive/LocalStorageへの実通信・実書込なし。`tests/run-regression.sh`に構文チェック・実行を追加、旧テストは削除/緩和なし。
- **開発版・未変更範囲**：v0.2.0.12で`src/config/app-config.js`・`src/version.json`・`src/service-worker.js`の版を更新。実装コード最終`069a9400ad5e5f76f64adeac42297f2a549a1a9a`（HANDOFF追記は別）。実案件保存/同期、Record構造、R001採番、写真ルール、CSS、Service Workerの更新アルゴリズムは変更なし。本番v0.2.0は不変。
- **テスト合格**：Actions [47042570781](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47042570781)、対象コミット`934ae16670cb68c02d61f5c7147278561831e0bc`。Node 22・24ともsuccess、ログで①無案件時の実案件保存禁止、②全ホームボタン登録・クリック、③サンプル派生値算出・外部保存なし・編集時刻不変を確認。既存の全体回帰も成功。途中Actions [47042175507](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47042175507)・[47042274755](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47042274755)は後続pushによりcancelled。**実機復旧は未確認。** v0.2.0.12のレビュー配信は後段で成功確認済み。
- **レビュー公開完了（2026-12-03）**：`review/current`を`8c16e1da80427eba557c1e616ff349ac084f73fc`からCI合格済み`108fc1a8007ab366244206d58d0afbe40173f216`へexpected SHA照合・forceなしfast-forward。developとの同一コミット確認。Actions [47043574958](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47043574958)でNode.js 22/24とdeploy-reviewが全てsuccess、Hosting 215ファイル、`Deploy complete!`、`firebase-review=success`確認。固定URL `https://odako-chousa-system-pwa--review-t7h7oo97.web.app/app.html`、有効期限`2027-01-02 05:35:16 UTC`、Hosting version `8b6805a71aecf761`。CSS変更なし。main未変更。
- **Chrome復旧確認（2026-12-03）**：ユーザーがv0.2.0.12レビュー版の再確認後「おお動いた動いた」と回答。以前の『バージョン確認だけ動き他のボタンが無反応』の症状がChromeで解消したことを確認として記録。個々のボタン・サンプル内全操作・iOSホーム画面アプリ・長時間運用・実通信は別途未検証であり、全面的な実機検証完了とはみなさない。
- **残課題・方針**：以前のアップデート経路のSW切替未確認reloadは独立した潜在リスクとして残るが、今回の直接原因ではなく今回の修正対象外。端末保存・未送信キュー・写真・キャッシュを消去しない。G5のコード解析・変更範囲提示は再開可能、実装・レビュー公開・本番反映は個別承認が必要。Q-19 CSSは後日別工程。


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

### Q-22 v0.2.0.6 建材IDのR方式維持・担当分担運用（本スレッド担当）

- **最新のユーザー指示（2026-12-03）を優先**：「建材IDはシステムが追跡できるためのR001形式」「採番はR001の方式で改善」「採番重複は運用でカバー」「3人で現場に行っても、仕上表入力・写真撮影・図面記入で分担」。同じ案件の仕上表入力・建材登録・R番号の採番は**担当1名（1端末の登録作業）**に集約。写真担当は既存の建材IDを参照するのみ、図面担当は図面を記入する。複数端末同時の建材登録を要求しない。R番号の飛び番・欠番を伴う事前予約は不要。
- **IDの仕様**：建材の唯一の識別キー`materialId`は、既存/新規とも`R001`→`R002`…という案件内の最大R番号+1。番号確定後は変更しない。仕上表`materialId`と採取写真`materialId`はこの値を参照し、別の内部IDを追加しない。削除状態でRecordが残っている番号も次の採番の最大値計算に含む。既存材料を別の部屋に関連づけても新IDを発行しない。
- **実装の訂正**：初回Q-22で試作した`M-UUID`採番・同期時の入力ID/建材No/名称の自動再割当て・serializerのinputId新フィールド・関連field merge変更は、最新指示に反するため**採用しない**。developコミット`0050c5fcb87d88f8808a3f23afa57bb0756a6635`で、`finish-table-cell-actions.js`、`materials/material-operations.js`、`sync/project-record-persistence.js`、`projects/project-record-apply.js`、`firestore/record-serializer.js`、`sync/record-field-merge.js`をレビュー済みv0.2.0.5と同じ実装に差し替えた。`src/js/records/material-identity.js`と`tests/material-identity-v0206.mjs`は削除。Service Workerから不要なJS precacheを除去し、表示バージョン0.2.0.6を維持（同番号は未公開）。古い同期・写真・既存FirestoreレコードIDは変更せず、移行を実施していない。
- **実用上の制約を明記**：同じ案件で仕上表担当が**同時に複数端末から別々に**新規建材を登録すると、双方が同じR番号を発行し得る。これは運用で禁止する前提であり、コードがこの危険を自動的に防ぐわけではない。担当者交代時には前任端末の未送信を同期/引継ぎ確認してから次担当が新規登録する。写真・図面などの別担当が同一案件を操作すること自体は禁止しない。
- **検証**：`tests/material-r-number-v0206.mjs`を新設、`tests/run-regression.sh`へ登録。IDのR連番・欠番時の最大+1、削除済み番号の非再利用、実`registerMaterialForCell`を使った単一担当者のR016/R017登録、既存建材再参照では追加採番しないこと、写真RecordはR IDを使い採番しないこと、端末Snapshotからの次番号、material serializerのR保持、関連Recordローカル一括キューが失敗した際のStore復元、`reregisterDeletedMaterial`もR採番であること、UUID関連参照が残っていないことを検証。CI [47016725259](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47016725259) Node 22・24とも成功。初期UUID版の過去のCI成功は**採用済み仕様の証明ではない**。
- **変更ファイル**：上述の6モジュール、Service Worker、`src/config/app-config.js`、`tests/run-regression.sh`、`tests/material-r-number-v0206.mjs`、不要な試作2ファイルの削除。独自Firestore schema変更・OneDrive変更・番号帯予約・アカウント単位の担当ロック・UI役割制限は追加しない。
- **未確認**：実現場の写真担当と仕上表担当の端末間同期、PC/iPad・圏外復帰・担当交代時の引継ぎ、実Firestore/OneDrive通信と帳票の実機動作。既存本番案件を実通信テストには使わない。端末キャッシュやIndexedDBを消去しない。review/currentはv0.2.0.6 `46fd8cba2d8ebebbbffe40deea3b4b2f92f75ba3`へユーザーの「そしたら公開しよう」をレビュー公開承認として非強制fast-forward済み。mainはv0.2.0 `7ad51610469c92c0373a62347f5e5f08bdc52626`のまま。正式版確定・公開は別承認。
- **レビュー公開結果（2026-12-03）**：レビュー用`review/current`を`012b2315c434318f77ceb6224b703ab8381cec5b`から`46fd8cba2d8ebebbbffe40deea3b4b2f92f75ba3`へ**force=false・expected SHA照合・Fast-forward**で更新。公開 [run 47019036832](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47019036832) のNode 22/24両方success、deploy-review success、Firebase CLI `Deploy complete!`・commit status `firebase-review=success` を確認。公開先：https://odako-chousa-system-pwa--review-t7h7oo97.web.app/app.html （Firebase提示のチャンネル期限 2027-01-02 02:22:21 UTC）。GitHub/CLI経由の配信確認であり、ユーザー端末上での最新バージョン表示・SWキャッシュ更新・実画面動作は未確認。本番main/Firestore/OneDriveのレコードは変更なし。今回のレビュー更新は静的配信のみ（レビューと本番はFirebase/Firestore共通なので、実案件でレビューを使った試験書込みは禁止）。

### v0.2.0.8 G1 保存整合性（Q-02／Q-06／Q-08、本スレッド担当）

- **承認**：2026-12-03、G1の現状・変更・影響範囲・対象外・テスト条件を提示し、ユーザー「うんおっけーすすめて」で③実装〜⑤再検証を承認。同日の別途指示「おけすすめていいよ」でv0.2.0.8レビュー公開とG2解析を承認。本番公開・Firestore/OneDriveの実通信検証は承認対象外。
- **開始時**：develop v0.2.0.7、review/current v0.2.0.7、main v0.2.0。AGENTS・DEVELOPMENT_RULES・CLAUDE・TECHNICAL_OPERATIONS・CURRENT_HANDOFFを参照。GitHubコネクタ経由で読取・更新・Actions結果とジョブログ取得を実施。コンテナからのgit直接通信はDNS解決不可のためコネクタを使用。
- **Q-02**：`material-list-persistence.js` に`commitMaterialRecordBatch`と`commitPreparedMaterialRecordBatch`を追加。`normalizeActiveMaterialNumbers`は先にRecord候補を作り、全件を単一未送信キュー操作に確定後だけStoreに反映。`material-list-edit-actions.js`の採取自動入力も準備・編集時刻確定・一括キュー後Store反映に統一。単一編集Q-01の経路は維持。
- **Q-06**：`analysis-import-controller.js` のPDF結果反映で、全件をStoreへ先書込み／個別persistする旧処理を廃止。選択対象をRecord IDでまとめ、同じ永続キュー一括確定を経てStore更新。失敗時は一件も画面確定しない。結果取込UI・PDF解析方式は不変。
- **Q-08**：`material-usage-derived.js` の部位・使用箇所派生を候補Record配列から計算する`deriveMaterialUsageChanges`に分離。`finish-table-cell-actions.js` の通常セル確定は、候補の仕上表疎Recordと派生material Recordをまとめて未送信キューへ確定してから両Storeを更新。新規建材登録の独立した既存一括保存/ロールバックは維持。`finish-table-edit-session.js`で編集保存失敗時の警告・画面再描画を追加。
- **互換性**：R001採番・material/finish/photoのRecord IDとFirestoreスキーマ・仕上表疎保存・OneDrive・複数端末担当分担運用は変更なし。sampleは外部送信しない。関連保存の書き込みコスト上限450は既存仕様のまま。
- **バージョン**：v0.2.0.8、`src/config/app-config.js`・`src/version.json`・`src/service-worker.js`の表示とキャッシュ名を整合。
- **テスト**：`tests/g1-save-consistency-v0208.mjs`を追加して失敗時のStore不変、派生値の事前準備、finish/materialの単一キュー確定、分析取込の保存経路を検証。`tests/run-regression.sh`で実行。`tests/material-r-number-v0206.mjs`の版番号期待値のみ更新。最初のCI [47023356158](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47023356158) は旧回帰チェックと編集時刻の責務分担により不合格。編集時刻の計算をpersistenceへ戻し、次のCI [47023443229](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47023443229) はテスト関数抽出のexport扱いで不合格。テスト抽出側を修正。最終 [47023557456](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47023557456) はNode.js 22/24両方success。既存回帰を削除・無効化していない。
- **最終実装コミット**：`6a4418d0e69cb86101905684143fe4a4d10ba635`（HANDOFF更新は別コミット）。レビュー公開対象は記録更新済み `aba745ac7753841acde58ae7d65706618bfef0aa`。mainはv0.2.0で不変。
- **レビュー公開完了（2026-12-03）**：`review/current`を `538f3f1076a1ff5ef533e6b29736d3101f3979e9` から `aba745ac7753841acde58ae7d65706618bfef0aa` へexpected SHA指定・forceなしfast-forward。変更時のdevelopと同一コミットを確認。Actions [47023895193](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47023895193) でNode.js 22/24・deploy-reviewすべてsuccess。ログでFirebase Hosting `Deploy complete!`、status `firebase-review=success`、固定URL `https://odako-chousa-system-pwa--review-t7h7oo97.web.app`、expires 2027-01-02 02:58:32 UTCを確認。本番mainは不変。
- **未実施**：実Firestore通信、圏外強制終了・実機再起動、複数端末編集、OneDrive連携・保存容量不足の実機、公開サイトの端末操作検証。本番公開・タグ作成なし。
- **次**：レビュー版v0.2.0.8を外部非接続サンプルで実機検証する。G2（Q-10/Q-23）は現行コードを解析し、変更点5項目を提示して実装承認を得る。

### G2 仕上表処理効率（Q-10／Q-23、v0.2.0.9開発・自動テスト完了）

- **承認**：2026-12-03、G2の現状・変更点・対象と影響・対象外・検証条件を提示後、ユーザー「うん進めていこう」で実装・テストを承認。別途指示「うんおけ続けていこう」でv0.2.0.9レビュー公開とG3コード解析を承認。本番公開・実Firestore/OneDrive通信は対象外。
- **開始時**：developはv0.2.0.8（G1公開後のHANDOFF更新分だけレビュー版から先行）、review/currentはv0.2.0.8、mainはv0.2.0。運用文書と現行のQ-10/Q-23経路を照合。GitHubコネクタでdevelopへ修正・CI確認。main/review/currentは変更しない。
- **Q-10**：`src/js/finish-table/material-usage-derived.js` の`deriveMaterialUsageChanges`に任意の`materialIds`絞り込みを追加。全件再計算は従来互換の既定動作として残す。通常セル編集は`src/js/finish-table/finish-table-cell-actions.js`で変更前後の両materialIdを指定し、部屋No.・部屋名の変更は安全のため全件を指定する。`src/js/finish-table/finish-table-room-actions.js`の部屋共通変更では、その部屋に関連する建材IDだけを計算対象にする。G1で解消済みの「その他」部位の二重呼び出しは再改修しない。保存・通知・UI契約は維持。
- **Q-23**：`src/js/sync/finish-sparse-structure.js`でactiveな部屋、棟/階・エリア別最大番号、必須構造ID、部屋602 carrierをSnapshot単位で索引化。`sparseFinishRecordsFromFull`は索引を1回だけ作成してRecord判定へ再利用。`restoreFinishRecordsFromSparse`は部屋ごとに全Recordを繰り返し走査せず、602 carrierの部屋別索引から一度のmap走査で部屋共通値を展開。`src/js/finish-table/finish-table-persistence.js`の構造変更一括差分では変更前/後の索引をそれぞれ1回作成して共有する。単体の公開APIは互換。
- **互換性**：finish疎保存Recordのset/delete判定、602正本・603追加行、複数棟/A棟旧ID、Undo/Redo・未送信キュー・Record構造・Firestore・OneDrive・R001採番・UI出力は不変。旧コードの重複走査のみ削除。外部の実データへ読み書きしていない。
- **テスト**：`tests/g2-finish-performance-v0209.mjs`を追加し、実データ型912件の仕上表（うち疎Record32件）について従来型の1件ずつの判定と新しい索引方式の疎出力完全一致を検証。Node 22 CIログの参考測定では逐次判定117.95ms、索引方式0.42ms。実データや端末によって変わる参考値であり速度保証ではない。602 carrierの2棟別復元、603追加行と602優先、全件派生結果と2建材限定の結果一致（使用箇所表示計算20/1000回）、変更前後materialId対象指定、部屋名変更時の安全な全件対象を検証。既存`tests/finish-structure-v0205.mjs`は新索引依存を渡すよう更新。`tests/run-regression.sh`にテストを登録。`tests/material-r-number-v0206.mjs`は版番号期待値のみ更新。
- **テスト経過**：最初のCI [47024647971](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47024647971) は`tests/integration-shared.mjs`の旧呼出文字列チェックが不合格。保存契約・関連Record一括キュー・ロールバック等はその停止位置までPASS。旧チェックを、関連するmaterialIdのみを渡すこと・関連Record一括キュー・失敗時ロールバックを確認する新仕様のチェックへ更新し、必要検証を削除していない。修正後 [47024722213](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47024722213) でNode.js 22・24とも全体回帰success。
- **開発版**：v0.2.0.9。`src/config/app-config.js`、`src/version.json`、`src/service-worker.js`の版表示・キャッシュ名を一致。最終実装コミット`aada8e8de864c065cfbd2963bb74f0a615865642`（HANDOFF更新は別コミット）。
- **レビュー公開完了（2026-12-03）**：`review/current` を `aba745ac7753841acde58ae7d65706618bfef0aa` から `19775e826a880d8654bf1feba82151300cfa4689` へ expected_sha指定・forceなしfast-forward。更新後のdevelopと同一コミットを確認。Actions [47025178859](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47025178859) でNode.js 22/24とdeploy-reviewすべてsuccess。ログ `Deploy complete!`、status `firebase-review=success`、固定URL `https://odako-chousa-system-pwa--review-t7h7oo97.web.app`、期限 `2027-01-02 03:08:19 UTC`、Hosting version `c085e6ec8784ac2e` を確認。
- **未実施**：Firebase・OneDrive実通信、実端末大規模仕上表・再起動・圏外復旧・複数端末での性能/整合性、本番公開。レビュー環境はHosting公開成功のみで、実機表示・操作確認なし。本番案件による試験は禁止。
- **次**：v0.2.0.9のレビュー版を外部非接続サンプルで実機確認。G3はQ-04/Q-13/Q-20のコード解析に基づく変更点を5項目で提示して実装承認を得る。

### G3 表示・PDF性能（Q-04／Q-13／Q-20、v0.2.0.10開発・CI完了）

- **承認**：2026-12-03、G3の現状・原因・変更点・対象・対象外・テスト条件を提示後、ユーザー「うんすすめていこう」で実装・自動テストを承認。その後のユーザー「うん進めよう」でv0.2.0.10レビュー公開とG4の解析を承認。本番公開・実Firestore/OneDrive通信は承認外。
- **開始時**：develop v0.2.0.9（前回HANDOFF追記分だけレビューから先行）、review/current v0.2.0.9、main v0.2.0。developのAGENTS/DEVELOPMENT_RULES/CLAUDE/CURRENT_HANDOFF/TECHNICAL_OPERATIONSと現行Q-04/Q-13/Q-20のソース・既存回帰テストを確認。GitHubコネクタの読取・contents更新・Actions取得で作業。
- **Q-04 実装**：`src/js/projects/project-session.js`の案件開始処理で`prepareMaterialListProjectData`と`refreshDerivedFinishInputIds`、仕上表初期描画はそのまま実施。非表示の建材・Record・写真・設定を無条件更新しないよう選択中タブで分岐。表示中が出力タブなら`renderOutputTab`で最新案件のViewModelへ更新。建材リストには既存のtab-change復帰描画あり。`src/js/materials/material-operations-controller.js`・`src/js/settings/settings-controller.js`・`src/js/record-view/record-view-controller.js`に必要なタブ表示時の最新Store再描画を接続。Record確認はクリック専用listenerをtab-changeへ置換し、プログラムからの切替にも対応。写真は既存のタブ復帰処理を使用。
- **Q-13 実装**：`src/js/output/output-controller.js`の`outputTabIsVisible`を境界とし、非表示中のStore通知はdirtyだけ保持。非表示状態ではDOM全置換・ViewModel構築・写真source準備・PDF生成を始めない。タブ表示後、2フレームのレイアウト確定を経て最新Storeから初回PDF生成。表示中の通知はrequestAnimationFrame 1回へ合流。既存の設定UI・タブ復帰・出力操作は維持。タブから離れる際に生成予約を取り消し古いプレビューを無効化。
- **Q-20 実装**：`src/js/output/output-pdf-preview-controller.js`で全面更新時に既存debounceを取消し、設定入力のdebounce予約開始時点で旧serialを無効化。PDF完了時は旧serial・旧rendererを確認して結果を破棄。`src/js/output/output-pdf-preview.js`はPDF.js読み込み中のdestroyを認識し、loadingTask取消、破棄後の遅いPDF取得結果の廃棄、二重destroyの冪等化を追加。タブ表示直後のStore連続通知も初回表示と合流。同期的なベクターPDF構築の中断機能は追加しておらず、古い結果の表示を防ぐ方式。
- **対象外・互換性**：PDF/印刷/Excelの出力内容、PDFページ/ズーム、編集draft・写真選択・Undo/Redo、R001採番、Record schema、Firestore・OneDrive・オフライン/未送信キュー、画面デザイン、チュートリアルは変更なし。独立したExport処理は実行時最新ViewModelを使う既存経路を維持。
- **テスト**：`tests/g3-view-pdf-performance-v02010.mjs`を新規追加。案件開始時のRecord整備を維持し非表示画面を再描画しない検証（finish/materials/records/photos/settings/sync）、タブ復帰更新契約、非表示中の生成予約0、6件の表示中Store通知を1回の描画へ集約、予約取消、遅い旧PDFが最新PDFを上書きしないこと、debounce取消、PDF.js読み込み中の二重destroyと新host保護をモックで検証。出力controllerの独立Export入口も確認。`tests/run-regression.sh`へNode syntax/実行を追加。`tests/material-r-number-v0206.mjs`はバージョン期待値だけ更新。既存レガシー検証は削除/緩和していない。
- **開発バージョン**：v0.2.0.10。`src/config/app-config.js`、`src/version.json`、`src/service-worker.js`の表示・キャッシュ版を統一。実装コミット`0464026d18dec8671995afed93a2efff2110e126`（HANDOFF追記は後続コミット）。
- **CI合格**：[run 47033753763](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47033753763) Node.js 22・24とも全体回帰success。Node 24のログでG3専用テスト5項目のPASSを確認（他の旧テストも成功）。テストは実機・実PDF生成ではなくモックと既存出力回帰による自動検証。
- **レビュー公開完了（2026-12-03）**：`review/current`を`19775e826a880d8654bf1feba82151300cfa4689`から`0c89de9fec1f5db02745711213647493dba2b008`へexpected SHA指定・forceなしfast-forward。更新後のdevelopと同一コミットを確認。Actions [47035031481](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47035031481)でNode.js 22/24とdeploy-review全てsuccess。ログで`Deploy complete!`、Firebase Hosting version `909e64b5de0e1893`、固定URL `https://odako-chousa-system-pwa--review-t7h7oo97.web.app`、有効期限2027-01-02 04:25:20 UTC、commit status `firebase-review=success`を確認。mainは変更なし。
- **未実施**：Firebase・OneDriveの実通信、大規模現場案件・実機の初期表示/性能、端末別PDFページ描画や画像大量配置、複数端末・通信断復帰の実機、本番公開・タグ作成。Hostingデプロイ成功は実機動作検証を意味しない。本番案件での試験書込は禁止。
- **次**：v0.2.0.10レビュー版は外部非接続サンプルで実機起動・操作を確認する。G4（Q-18/Q-19）は現行コード・CSSに基づく5項目の変更案を提示し、別承認で実装へ進む。

### G4 Store・CSSの重複整理（Q-18／Q-19、解析・設計段階）

- **承認範囲**：2026-12-03、G4全体の実装範囲を提示した後、ユーザーが「CSSは慎重にね」と条件を付けて作業継続に応答。Store側Q-18を進め、CSS側Q-19は安全な同一宣言を確証できないため無変更。ユーザー「CSSあとで改めてやろう」でQ-19を後日対応に分離。別途「公開していいよ」によりG4 v0.2.0.11のレビュー公開を承認。本番公開は未承認。
- **Q-18 調査結果**：`src/js/store/finish-record-store.js`（62行）、`material-record-store.js`（148行）、`photo-record-store.js`（236行）は、独立したMap、購読listener配列、batchDepth、pendingNotify、notify/subscribe/batch、getAll/get、exportSnapshot/replaceAll/clearAllなど同種の骨格を各自実装。一方、materialはfindByInputId/findByName、finishは空欄Record維持、photoはcreatePhotoRecord・代表写真の0/1件正規化・論理削除・グループ再選定・planSetとsetRepresentativeを持つため、すべてのCRUDを共通化するのは適切でない。
- **Q-18 変更案**：副作用を持たない通知管理の薄い共通ヘルパーを新設し、3 Storeが同一のsubscribe/unsubscribe・ネストbatch・通知保留・notify:falseを共有する。各StoreのMap・Record ID・snapshotの正規化・独自検索・photo代表写真ルールはそのまま保持。通知の実行順序と回数を厳密に守る。Map・CRUDまでの汎用Store化はテスト実績と保守負担を見て必要なら別判断し、原則今回見送る。
- **Q-19 調査結果**：アプリ起動HTMLは`common.css`, `layout.css`, `finish-table.css`, `record-view.css`, `material-list.css`, `material-operations.css`, `photos.css`, `camera.css`, `settings.css`, `pwa-offline.css`, `guide.css`を順番に読込。出力タブの`output.css`はJSが遅延で追加。CSSでは重複selectorが複数あるが、`layout.css`の`.tabs`（通常と<=850px）、`material-list.css`の`.material-list-table`（通常と<=850px）、`photos.css`の`.photo-target-layout`（通常・<=850px・横スマホ）、`settings.css`の`.settings-subtabs`（通常・<=640px）、`output.css`の`.output-pdf-host`（通常・<=700px）は意図的なレスポンシブ上書き。さらに`layout.css`の`.photo-preview-body`を`photos.css`がPhotoViewer用途で上書きする例や、特殊なtheme/data-building属性、:is(...)の複合selectorがあり、単純な同名抽出で重複判定すると誤る。
- **Q-19 変更案**：①CSSの読み込み順・メディア条件・スコープ・詳細度を基準に上書きを分類、②同じ条件・同じ値の実質的な重複と古い不要宣言だけを統合、③共通スタイルは既存CSS変数を活用する。意図的なレスポンシブ、ライト/ダーク、複数棟色、写真Viewerの固定ダーク表示、sticky要素、iPad Safari入力、後読みの出力CSSは保持。アプリ全体のclass名変更やデザイン変更はしない。
- **対象・影響範囲**：Store 3モジュールと小さな通知ヘルパー、利用側の通知検証。CSSは`layout.css`/`photos.css`/`settings.css`/`finish-table.css`/`material-list.css`などのうち重複が実際に確認できた箇所だけ。データ保存・同期・record schema・OneDrive・Firebase・Service Worker変更なし（実装後は通常のアプリcache版を更新）。
- **検証・完了条件**：3 Storeでsubscribe/unsubscribe、set/remove、batchネスト・例外、通知0/1回、snapshot置換 notify:false、clearAllの動作が旧実装と完全一致。写真代表の0/1正規化・削除/移動・planSet・復元、material検索・finish空欄Recordの回帰。CSSは同じセレクタ条件ごとの宣言比較、375/650/850/1024px・横向き・iPad・PC、明暗テーマ、複数棟カラー、写真・Viewer、設定・建材リストの視覚/操作回帰。自動テストではソース・computed style相当のモック検証を行い、実機目視はレビュー公開後別途実施。
- **Q-18実装（2026-12-03）**：`src/js/store/record-store-notifier.js`を追加し、`finish-record-store.js`・`material-record-store.js`・`photo-record-store.js`の共通部分（順序付きsubscribe/unsubscribe、通知、ネストbatch、例外時finally）だけを共通化。Map、set/remove、snapshot復元、finish空欄、material検索、photo代表選択/削除/planSetは維持。旧重複通知関数を削除。外部データ構造・同期API変更なし。
- **Q-19 CSS慎重対応**：`common.css`, `layout.css`, `finish-table.css`, `record-view.css`, `material-list.css`, `material-operations.css`, `photos.css`, `camera.css`, `settings.css`, `pwa-offline.css`, `guide.css`, `output.css`のselector重複とCSS宣言を確認。単純な同一ルール内の完全重複は検出されず、重複に見える箇所はレスポンシブ・状態別・後続の上書きを含む。この段階ではCSSを削除・統合せず差分ゼロとする。端末・ブラウザ別computed styleや画面を比較せずにCSS削除しない。Q-19の安全確認は残課題。
- **テスト追加**：`tests/g4-record-store-notifier-v02011.mjs`に購読順・解除・ネストbatch・例外後通知、3 Storeの独立通知、finish空欄とsilent置換、material検索・R番号、写真代表0/1・planSet・論理削除・復元を追加。`tests/run-regression.sh`に構文検査・実行を追加。新helperを`src/service-worker.js`のAPP_SHELLへ登録し、`src/config/app-config.js`/`src/version.json`/SWをv0.2.0.11に統一。`tests/material-r-number-v0206.mjs`はバージョン期待値のみ更新。
- **途中点検と修正**：初回のStore共通化で写真Storeの通知以外の補助関数`clone`・`getGroupRecords`・`normalizeRepresentativeForGroup`・`normalizeAllRepresentatives`を誤って除去していたことをコード点検で発見。旧レビュー版から４関数を機能変更せず復元し、コミット`74afd1832c5fa2cef91f37270e18295a7b0c29f2`に反映。初回Actions [47036228600](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47036228600)は後続pushによりcancelled。引き継ぎ更新後のrun [47036367816](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47036367816)も後続修正pushにより置換された。
- **自動テスト合格（2026-12-03）**：最終コード修正コミット`74afd1832c5fa2cef91f37270e18295a7b0c29f2`でActions [47036817647](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47036817647)がNode.js 22・24ともsuccess。G4専用testで通知順・batch・エラー処理・3 Storeと代表写真の動作を検証。既存の全体回帰もPASS。HANDOFF追記は後続コミット。本番main v0.2.0、review/current v0.2.0.10は変更なし。
- **レビュー公開完了（2026-12-03）**：`review/current`を`0c89de9fec1f5db02745711213647493dba2b008`から承認済み`8c16e1da80427eba557c1e616ff349ac084f73fc`へexpected SHA指定・forceなしfast-forward。更新直後のdevelopと同一コミットを確認。Actions [47039046964](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47039046964) でNode.js 22/24両方success、deploy-review success。ログで`Deploy complete!`、Firebase Hosting version `74adf1a99f9a063e`、固定URL `https://odako-chousa-system-pwa--review-t7h7oo97.web.app`、期限2027-01-02 04:58:15 UTC、commit status`firebase-review=success`を確認。CSSの差分はゼロ。mainは変更なし。
- **未実施**：実端末での表示・操作確認、Q-19 CSS実装（後日別工程）、Firestore・OneDrive実通信、本番公開・タグ作成。レビューHosting配信成功は実機動作の確認を意味しない。
- **次**：外部非接続サンプルでG4のStore/写真代表選択等を実機確認。Q-19のCSSは後日改めて対応。G5は次の検討グループだが解析・仕様確認・実装承認は別途必要。


### G5 調査モード別仕様（Q-05/Q-14/Q-15/Q-16/Q-17、2026-12-03コード解析のみ）

- **再開指示・承認境界**：ユーザーがv0.2.0.12レビュー版のChromeで「おお動いた動いた」と操作復旧を確認後、「うん続けていこう」とG5の継続を依頼。G5は**現行コードの解析と仕様の整理のみ**。実装・版番号更新・レビュー/本番公開の承認はない。
- **Q項目の意味**：Q-05は写真・帳票と調査箇所の依存関係、Q-14は案件単位の調査モード識別、Q-15はモード別タブ・機能切替、Q-16は仕上表以外の調査箇所入力UI、Q-17はモード別写真・帳票出力。
- **既定方針**：建築物・簡易・工作物の3モード想定。簡易調査は自社調査資格者が限られた範囲（例：壁1検体）を調査し報告する。**簡易を先行**し、既存Record基盤を極力流用する。工作物は調査対象の構造・必要項目・UIが未確定なので**今の段階で新規Record構造・ID・保存仕様を決定しない**。しらべと顧客側の単体カメラアプリの利用主体も混同しない。
- **Q-14 調査結果**：`src/js/projects/project-factory.js`の`projectType:'temporary'|'formal'`は仮案件と正式OneDrive案件を区別する値であり調査モードではない。`src/js/demo/sample-project.js`のsampleも別目的。案件新規作成は`project-creation.js`で常に`createDefaultFinishRecords()`を投入し、メタデータをFirestoreへ保存。`project-store.js`はproject fieldsをSnapshot内へ保持し更新できる。調査モードを追加するなら既存projectTypeを流用せず**別の案件メタデータ項目を設計し、既存案件の既定動作を建築物として保持する**ことが候補。ただしメタデータ追加は別途仕様・保存同期影響の承認を要する。
- **Q-15 調査結果**：`src/app.html`に仕上表/建材リスト/写真/調査図/同期/設定/Recordタブが固定。共通`src/js/ui/tabs.js`の`showTab`はIDで全タブ表示を切替え、`chousa:tab-change`で各タブの最新描画を通知。調査モードに基づいたタブ表示・利用権限・復帰先制御は存在しない。表示だけ隠して保存制御を変えない設計は避け、既存の写真・設定・出力・チュートリアルの更新契約と合わせて検討。
- **Q-05/Q-16 調査結果**：`src/js/finish-table/material-usage-derived.js`の建材の部位・使用箇所派生と採取場所候補は仕上表Recordへ依存。`src/js/photos/photo-view-model.js`の目視写真対象`buildRoomList/buildVisualTargets`もfinishの部屋・部位を基準に構築し、`photo-record.js`のvisual Recordが`buildingId/areaCode/roomPosition/partSlot`で所属を参照する。**仕上表なしの簡易入力を追加するだけでは目視写真の所属先を確定できない**。一方、採取写真は`materialRecord`の採取数・採取場所1〜3・部位と`photoRecord.materialId/samplingBranch`を参照し、既存の入力項目を活用できる可能性がある。調査箇所をどこに保持し目視写真をどう扱うか、先に業務仕様を決める。
- **Q-17 調査結果**：`src/js/output/output-view-model.js`の建材リスト出力はmaterialRecord中心だが、部屋/部位別帳票はfinishRecord起点、建材写真帳はfinish上の使用位置からvisual写真候補を求める。採取写真帳はmaterialRecord中心。現行`buildOutputViewModel`は同じ5種を無条件に構築しておりモード別の対象帳票選別はない。簡易調査の報告書に何を載せるか確定後、ViewModel境界で表示対象を決定する必要がある。
- **設計上の推奨分割**：G5-A「簡易調査」＝案件ごとのモード区分/既存案件互換、必要最小限の調査箇所入力、タブの利用範囲、既存建材/採取写真/指定された帳票の出力を1仕様として確定し、その後に5項目の変更案を提示。G5-B「工作物調査」＝調査対象の単位・位置/部位・写真対応・報告書を先に仕様化し、Record/同期変更の要否を改めて判断。仮仕様だけで実装しない。
- **未確定の業務要件**：簡易調査での目視写真帳の要否、仕上表なしでの調査箇所の入力表現と既存建材との対応、提出帳票の範囲、工作物の対象・階層/部位・採取管理。これらを確定するまでRecord項目や写真所属の推測実装はしない。
- **対象外・検証条件**：現行建築物モード、過去案件、R001採番、Record構造、Firestore/OneDrive/オフライン/未送信キュー、写真代表・帳票の内容を**無承認で変更しない**。G5の仕様確定・実装承認後は既存建築物の全回帰、簡易案件の作成→入力→写真→帳票→復元、タブ/写真所属の不整合、実データを使わないモックテストが完了条件。実機と外部通信は分離。Q-19 CSSはユーザーの希望で後日別工程。
- **現在地**：v0.2.0.12はdevelop/reviewで利用、Chromeで復旧をユーザー確認済み。今回のG5は読み取り解析のみで**アプリコードとCSS・版番号・review/current・mainへの変更なし**。次は簡易調査の業務要件を絞って5項目の実装変更案を一括提示し、明示承認後にコード修正へ進む。

### v0.2.0.7 Q-01 建材リスト通常編集の保存失敗対策（本スレッド担当）

- **承認**：2026-12-03、ユーザー「うんすすめていいよ」。前会話のQ-01修正範囲（通常の建材リスト編集を端末へ確定した後に表示変更、失敗時の未変更・警告、圏外・再起動・保存障害の自動テスト）に対する開発承認。Q-02一括更新仕様の改変、Firestoreデータ構造変更、R採番変更、写真/OneDrive変更、レビュー/正式版公開は未承認。
- **変更方針**：`setAndPersistMaterialRecord`で先に`queueRelatedRecordsForProject`の耐久`putUnsentBatch`へ対象material1件を確定し、成功後にだけStoreへ反映。登録失敗は例外を上位へ通知して従来値を維持。sampleは外部キュー送信しない。建材リストUIの通常編集5経路はエラーをcatchし、通知・該当行再描画・RecordView更新。オフライン時は耐久キューの成功をもってローカル変更を有効にする。関連操作の一括保存経路は流用するが、Q-02の複数建材まとめ処理はこの修正対象外。
- **実装対象**：`src/js/materials/material-list-persistence.js`, `src/js/materials/material-list-controller.js`, `tests/material-save-v0207.mjs`, `tests/run-regression.sh`, `tests/material-r-number-v0206.mjs`（版番号の期待値のみ更新）、版番号3ファイル。バージョンv0.2.0.7。develop上のみ。保存されるFirestore schema、Record IDは不変。
- **検証目標**：未送信キュー書込/読取失敗時にStore/キュー/通知が変わらない、圏外成功と再起動復元、通常編集アクション複数種、サンプル隔離、画面警告・再描画、R001互換、共通CI Node 22/24。実Firestore/OneDrive通信、実端末試験、レビュー/本番公開は実施しない。
- **完了（開発・自動テスト）**：develop `4a563d0e221e9167ad6fde077322f66a7a09e4b5`、[CI run 47021013524](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47021013524) Node 22/24とも成功。新規テスト `material-save-v0207.mjs` は、実 `queueRelatedRecordsForProject` + `unsent-queue.js` + `material-record-store.js` をモック端末保存領域で結合し、圏外キュー保存、容量不足/キュー読取失敗時のStore不変・通知なし、未送信内容の保持、R番号と未送信データの再起動復元、サンプル非送信、実edit-actionsの名称/備考/分析結果/採取部位/選択controlエラー、UI警告・正本行再描画を検証。既存 Q-22 の版番号期待値だけv0.2.0.7に更新し、全体回帰テストも合格。
- **保留/未実施**：Q-02の `normalizeActiveMaterialNumbers` は依然として変更Recordを個別保存、`applyMaterialSamplingAutofill` も複数Record一括確定ではない。Q-01の単一編集経路とは別途検討。同期・再起動はモックのみで、実FireStore/OneDrive通信・実機・耐久ストレージ故障は未検証。review/currentはv0.2.0.7へユーザーの同意後にレビュー公開済み。mainはv0.2.0のまま未更新。正式版公開は別承認。

- **v0.2.0.7 レビュー公開（2026-12-03）**：ユーザー「うんそれでいいんだけど」を直前の「v0.2.0.7レビュー版へ公開してからQ-02へ進めますか？」への承認として適用。`review/current`を`46fd8cba2d8ebebbbffe40deea3b4b2f92f75ba3`から`538f3f1076a1ff5ef533e6b29736d3101f3979e9`へ旧SHA確認付き、forceなしFast-forwardで移動。公開 [run 47021629374](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/47021629374) のNode 22/24・deploy-review全部success、GitHub status `firebase-review=success`、Firebase CLI `Deploy complete!`。公開URL https://odako-chousa-system-pwa--review-t7h7oo97.web.app/app.html （チャンネル期限 2027-01-02 02:41:29 UTC）。実端末のSW更新・実機操作・Firestore/OneDrive実通信は未確認。本番mainは変更していない。

### Q-01〜Q-23 開発グループ化案（2026-12-03、設計整理のみ・実装未承認）

- **目的**：ユーザー「ある程度まとめられないかな？同じ系統を」に従い、1件ごとのレビュー公開ではなく、共通処理・影響範囲に従って関連Qをまとめ、**グループ単位で実装・CI・レビュー公開**する計画案を提示。前回監査正本は2026-12-02の`shirabe_v0.2.0.1_code_audit(1).md`（監査時点develop `d9be446`）。各グループ着手時に現行developとの差分、実際に残る不具合、既対応箇所を再確認する。まとめること自体は新たな実装承認・公開承認ではない。
- **G1 保存・整合性／優先**：Q-02（建材No.正規化・採取自動入力の複数Record一括確定）、Q-06（分析取込結果の全件確定と失敗表示）、Q-08（仕上表セルと建材派生値の関連保存）。Q-01/Q-07/Q-21は対応済みとして回帰対象。異なるモジュールでも失敗時の確定境界を共通に確認する。内部コミット・テストは経路別に分け、最後にグループ単位でまとめる。**このG1の新規コード修正はまだ承認されていない**。
- **G2 仕上表の処理効率**：Q-10（二重派生計算）、Q-23（疎保存・復元の重複走査）。Q-09/Q-12は対応済みとして大量Record・Undo/Redo・復元の回帰テストに含む。
- **G3 表示・PDF性能**：Q-04（案件開始時のビュー更新）、Q-13（非表示帳票の再構築）、Q-20（PDFプレビュー非表示・連続生成）。計測を行い、不要な仕事だけ削減。データ・出力内容は変えない。
- **G4 重複整理・CSS**：Q-18（3 Storeの共通処理抽出候補）、Q-19（CSS重複・上書き）。既存表示と通知の動作を保持し、不要な共通化をしない。
- **G5 調査モード別仕様**：Q-05/Q-14/Q-15/Q-16/Q-17。簡易調査・工作物調査の具体仕様が決まってから設計・承認。まだ実装しない。
- **維持・完了枠**：Q-03は監査上「維持」で、汎用トランザクションへの全面置換はしない。Q-11は実装済み。Q-22はR001不変・単一担当採番・端末間の担当交代は運用フォローで確定。レビュー段階まで済んだ項目を、グループ化を理由に再改修しない。
- **グループごとの進め方**：解析→5項目の変更点と全対象Qを一括提示→グループ実装承認→developで段階的コミット→全回帰＋専用テスト→グループごとに個別レビュー公開承認→review/currentへfast-forward。正式版mainの公開は別承認。未送信保存と実通信の試験では本番案件・OneDrive保存先を使わない。

## 3. main側修正の取り込み

v0.1.9.11.1〜11.3の修正とv0.2.0本番公開時のワークフロー修正はdevelopへ取り込み済み。新しいレビュー用ワークフローはdevelopのみで確定、mainには次回の正式版・本番公開承認時に取り込む。今後の本番個別修正は取り込み要否を記録する。

## 4. 次の作業

**P1チュートリアル改善とv0.2.1.1版番号更新がdevelopに反映・共有回帰テスト合格、review/currentへのFirebase配信も成功。main正式版v0.2.1は変更なし。次はPC/iPhone/iPadのレビュー実機確認（5機能別ガイド・基本43ステップ・再起動/圏外起動）。テストは外部非接続サンプル限定で実案件・OneDrive書込禁止。正式版v0.2.1タグ未作成。Q-19 CSSとG5新機能は対象外。**

1. v0.2.0.8 G1（Q-02/Q-06/Q-08）はdevelopテスト合格・レビュー公開済み。外部非接続サンプルで建材入力・仕上表・分析取込・保存失敗表示を確認する。Firestore/OneDriveが本番共通のため、実案件の試験書込みをしない。
2. Q-01〜Q-23はG1〜G5の系統別に進める。G1〜G4（G4はQ-18のみ）はレビュー公開済み。Q-19はCSS慎重指示により後日別工程。G5未着手。Q-01/Q-07/Q-21は回帰対象のみ。
3. Q-22はR001方式と担当分担運用を維持。強制同期待ち・番号帯予約・別の内部ID導入はしない。実Firestore/OneDrive通信・実機共同編集は安全に分離した環境が整うまで未実施。正式版v0.2.0は変更なし。

## 5. 別途検討事項（未承認）

- **優先度高：安全な実機テスト環境。** Firestoreのテスト案件作成経路・アクセス権限と、OneDrive側のテスト案件／保存先の分離を確認・整備する。現時点で通常案件作成はproduction。外部非接続サンプルでは実通信検証はできない。本番案件での試験は行わない。今後の優先課題として扱い、既に公開済みのv0.2.0に遡って確定条件とはしない。
- **優先度高：公開権限の技術的保護。** review/current・mainのブランチ保護と、旧公開経路の停止・整理を別途確認する。現在の承認は運用ルールによるもので、GitHub側の強制的な承認ゲートは未整備。
- **優先度高：mainのブランチ保護、AIツールの権限設定。**
- Firebase環境自体の分離、旧ワークフローの整理、`test-work.yml` の名称変更。


### v0.2.2.2 端末容量UI移設（2026-12-10／本スレッド担当）

- **承認**：ユーザー「端末の枠があるでしょ？そこの端末名の下？」「うんそれでいこう」。対象は「設定 → 同期システム → 端末」枠の端末名の下へ、既存の端末容量画面の入口を移設すること。実データの同期や保存スキーマ変更、容量詳細内訳の新規分析機能は後続のユーザー「とりあえず分析だね」で追加承認。レビュー・本番公開は今回の実装範囲外。
- **対応**：`src/js/settings/settings-renderer.js`の端末カードへ入口ボタンを追加。`src/js/ui/sync-ui.js`のヘッダーボタン生成を廃止し、設定カード側のイベント委譲へ変更。既存の容量モーダル・計測・過去案件整理・容量不足時の自動警告は維持。版番号とSWキャッシュをv0.2.2.2へ更新。
- **検証**：`tests/device-storage-photo-resume-v0221.mjs`に端末カード内の配置・ヘッダー旧入口排除・クリック経路・容量警告残存の回帰アサーションを追加。GitHub Actions develop共通CI結果と画面実機確認は別途照合。Firestore/OneDrive実通信・実機は今回未検証。
- **開発コミット**：UI・版・テスト修正末尾 `000cbe9c884850fe34ef162840ccc185bf225c0b`。ユーザーの個別承認があるまで`review/current`・`main`への反映は禁止。

- **追加承認範囲（2026-12-10）**：案件Snapshotの仕上表・建材・写真Record・案件基本情報・同期メタ・JSON構造の容量内訳、および既存Firestore疎保存ルールを用いた仕上表削減試算を端末容量画面へ読み取り専用で表示。対象は`src/js/projects/device-storage-usage.js`、`src/js/ui/sync-ui.js`、回帰テスト。保存データの削減・移行、同期仕様変更、IndexedDB移行、公開は対象外。
- **追加実装**：カテゴリ別のJSON推定容量、合計整合、疎保存件数と潜在削減量を計算。既存端末保存データは更新しない。削減試算は復元の安全性を示すものではないとUIに明記。追加コード末尾コミット`aaeb49134e87e707984bac1980b21512b5f069c0`。共通CIは追加コミットの実行結果を別途確認。

- **再テスト・開発完了**：版番号期待値が旧v0.2.2.1のままのためCI run 48487328642 はNode22/24とも失敗。`tests/material-r-number-v0206.mjs`の版番号期待値のみv0.2.2.2へ更新した修正コミット `87716e074c8a09d93c304b085a9f0cbba82a1de7` で [CI run 48487888608](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48487888608) のNode.js 22/24両方successをジョブ結果で確認。レビュー公開未承認、実機未検証。次はレビュー公開の個別承認待ち。

- **レビュー公開完了（2026-12-10）**：ユーザー「うん公開していいよ」により、承認済みSHA `66db35c7e3d4fcd34ae661cb19984055bba89690` を旧review/current `321dfcfe6bbfebf11242354d35f32c52b808bcdf` からforceなし、expected_sha照合付きFast-forwardで反映。公開前develop CI [48487984980](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48487984980) Node22/24 success。review Actions [48489279397](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48489279397) Node22/24およびdeploy-review全ジョブsuccess、Firebase CLI `Deploy complete!`、公開URL `https://odako-shirabe-review.web.app/app.html`、GitHub `firebase-review` status success確認。レビュー版v0.2.2.2。実機の新規表示・実端末測定は未検証。mainは未変更。次は実機で「設定→同期システム→端末→端末の保存容量」の内訳・疎保存試算を確認し、データを変更せず測定結果に基づき保存設計を検討。


### v0.2.2.3 写真Record項目別容量診断（2026-12-10／本スレッド担当）

- **承認・目的**：PC実測で案件260824074の写真Record176件が0.76 MB（Snapshot全体1.28 MBの約59%）。ユーザー「うんおねがい」は直前の「写真Recordの項目別容量を測定する」を対象とした承認。目的は肥大化の内訳を計測することであり、削除・圧縮・移行の実装許可ではない。
- **変更範囲**：`src/js/projects/device-storage-usage.js`で写真Record配列を読み取り、UTF-16換算の用途別カテゴリ容量、項目別上位10件、空欄文字列・null・空配列・空オブジェクト数と容量を計算。JSON構造分も計上して合計と一致させる。`src/js/ui/sync-ui.js`の「設定→同期システム→端末→端末の保存容量」に表示。写真ID、ファイル名、パス、その他の個別値は表示せず、未知の項目名も「その他の項目」に集約。v0.2.2.3へ版番号、SWキャッシュ、固定版番号テストを整合。
- **安全性・対象外**：既存SnapshotとFirestore/OneDrive/IndexedDB/未送信キューは読み取り専用。データ項目削除、疎保存の端末適用、移行、同期ロジック、レビュー・本番公開は対象外。「空欄容量」は削除可能量とは断定しない。
- **検証・完了条件**：モックRecordで項目別容量合計がJSON実サイズと一致、計測時に元Recordを変えない、フィールド値漏えい防止、空欄計数、既存一括回帰をNode22/24で合格させる。実機の端末容量測定、実Firestore/OneDriveは未実施。
- **develop実装末尾**：`9363c6e3600ad3d0ef547815649113254bba3b7c`（コード・テスト）。開発CI確認中。review/current・mainには未反映。公開はユーザーの個別承認が必要。

- **v0.2.2.3 レビュー公開完了（2026-12-10）**：ユーザー「うんおねがい」（直前のレビュー公開確認への承認）。対象 `09700802a9820c9e17aa8bd8cae7811302c8cde6` は公開前develop最新と一致、develop CI [48492694612](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48492694612) Node22/24 success。review/currentを旧 `66db35c7e3d4fcd34ae661cb19984055bba89690` からforceなし・expected_sha一致Fast-forwardで対象SHAに移動。レビュー公開Actions [48493231551](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48493231551) でNode22/24とdeploy-reviewすべてsuccess、Firebase CLI `Deploy complete!`、Hosting URL `https://odako-shirabe-review.web.app/app.html`、firebase-review status successを確認。mainは未変更。PCでのv0.2.2.3写真Record項目別実測は未確認。次は端末で診断結果を確認し、削減策を別途解析・承認。


### v0.2.2.4 IndexedDB比較用複製（2026-12-11／本スレッド担当）

- **承認範囲**：前スレッドで提示した「第1段階：既存端末SnapshotをIndexedDBに比較用複製し、新旧Record・復元内容を照合。通常保存の切替は行わない」に対してユーザー「おはよう 続きからやっていこう 複製する感じなんだね」。本段階の実装とdevelopでのモックテストのみ。レビュー公開・本番公開は未承認。
- **実装内容**：`src/js/projects/snapshot-mirror-comparison.js`に手動起動の複製機能を追加。旧`chousa-local-projects-v0161b`を読み取るのみで、別DB `chousa-snapshot-comparison-v1` の `projects` / `records` に案件情報・3Record配列を保存し、読み戻して配列順・空Record・項目データのJSON一致を比較。比較中に元Snapshotが更新された場合は成功扱いしない。比較用DBはアプリ復元・同期に一切使用しない。操作は`設定→同期システム→端末→端末の保存容量`に追加した手動ボタンだけ。元のlocalStorage・未送信キュー・既存写真IndexedDB・Firestore・OneDriveへの書込・削除なし。モーダルでは結果件数・元JSON容量推定・処理時間・一致/不一致のみ表示。
- **対象ファイル**：新規`src/js/projects/snapshot-mirror-comparison.js`、`tests/snapshot-mirror-v0224.mjs`。変更`src/js/ui/sync-ui.js`、`tests/run-regression.sh`、版番号関連3ファイル（`src/config/app-config.js`、`src/version.json`、`src/service-worker.js`）及び固定版番号テスト。レビュー候補`v0.2.2.4`。
- **検証**：初回CI run 48669856576 は新規モックの`structuredClone`呼出方法不備で22/24失敗、修正後run 48669966164 は失敗時メッセージのテスト期待値不一致で失敗。修正後のdevelopコミット`82f4ea5e821e411b297546f5f9ee1775a7c66236`、CI [48670038810](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48670038810) Node.js 22・24両方success。モックでの複製・復元・空欄保持・元データ非変更・IndexedDBオープン失敗を検証。実機ブラウザIndexedDB・実案件の複製・圏外起動と所要時間は未検証。
- **制限・次の判断**：現段階は全Recordを比較用DBへ複製するだけで、通常の書き込み負荷はまだ減らない。Record単位の差分更新・端末起動時の復元・未送信キューとの一括確定・旧localStorage削除は対象外。実機試験前に個別レビュー公開承認が必要。main未変更。

- **v0.2.2.4 レビュー公開完了（2026-12-11）**：ユーザー「とりあえずやってみようか」は直前のv0.2.2.4常設レビュー公開確認への個別承認。公開対象 `b28b69f6999d5a6ab342a327bf27ce350192405c` は公開前develop最新と一致。develop CI [48670140087](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48670140087) Node.js 22/24 successを確認し、review/currentを旧 `09700802a9820c9e17aa8bd8cae7811302c8cde6` からforceなし・expected_sha照合で対象SHAへFast-forward。レビュー公開CI [48671164679](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48671164679) Node.js 22/24およびdeploy-reviewすべてsuccess。Firebase CLI `Deploy complete!`・Hosting URL `https://odako-shirabe-review.web.app/app.html`・GitHub `firebase-review` status successを確認。mainは未変更。次はPC実機で手動複製して比較結果を確認する。比較用IndexedDBは既存データの復元・同期には不使用。実機結果はまだ未確認。


### v0.2.2.5 IndexedDB差分保存の独立検証（2026-12-11／本スレッド担当）

- **承認**：ユーザー「うんすすめていこう」は、前回提示の「v0.2.2.5差分保存エンジンの検証版：比較用データでRecordの追加・更新・削除・複数件変更・復元を試す。旧localStorage正本、通常保存・Firestore同期・OneDrive・未送信キューへの接続は行わない」という開発範囲の承認。レビュー・本番公開は未承認。
- **前提確認**：PC実機でv0.2.2.4の手動複製は案件1件／852 Record／1.28 MB、複製・読戻し・比較46.8msで一致（ユーザー提供結果）。また現行`finish-record.js`ではfinishIdは「位置を表す可変ID」。途中行挿入等でIDが変更された場合は、旧ID削除＋新ID追加として検知する。任意の構造編集が必ず1Record書込みで済むとは扱わない。
- **実装**：`src/js/projects/snapshot-delta-experiment.js`を新設。通常の復元・同期経路から参照しない別DB `chousa-snapshot-delta-test-v1` に案件メタ情報（Recordの元配列順を含む）と、finishId/materialId/photoIdキーのRecordを分離して格納。前後Snapshotから追加・更新・削除だけを計算し、単一IndexedDB transactionで差分を適用。適用前後に全件復元し、JSON一致を確認。不正な重複ID／欠損IDは拒否。初期化用の独立した全件投入関数あり。旧`snapshot-mirror-comparison.js`は従来どおり保持。新機能の画面UIは追加しない。
- **変更ファイル**：新規`src/js/projects/snapshot-delta-experiment.js`、`tests/snapshot-delta-v0225.mjs`、変更`tests/run-regression.sh`、`src/config/app-config.js`、`src/version.json`、`src/service-worker.js`、`tests/material-r-number-v0206.mjs`（版期待値のみ）。レビュー候補の版番号はv0.2.2.5。不要な旧処理の追加・置換なし（従来の比較用検証を維持）。
- **検証結果**：develop対象コミット`b819f039eb3d49756f597b91ed8042ebaeb637e0`、GitHub Actions [48672718937](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48672718937) のNode 22/24両方success。差分0件、1件変更、途中挿入、複数種類変更・削除、前提不一致拒否、保存トランザクション中断後の再試行、Record欠損拒否、元Snapshot非変更をモックテスト。既存共通回帰も成功。
- **未検証・対象外**：実ブラウザでのv0.2.2.5検証、圏外実機・実データ差分保存性能、Firestore・OneDrive実通信、未送信キューとの原子的な保存、通常保存の切替、旧localStorage削除、review/currentとmain更新は未実施。現時点で通常の書込み負荷は改善しない。
- **次の判断**：本エンジンは独立の検証APIであり、画面操作用ボタンはない。レビュー公開しても通常UIから実機の差分保存試験を開始できない。実機試験用UIを作るか、次の保存切替設計へ進むかを別途範囲提示し承認を得る。レビュー公開も個別承認が必要。


- **追加実測とv0.2.2.5レビュー公開（2026-12-11）**：ユーザー提供のPC実測は2案件（260701014：仕上696・建材40・写真272／260824074：仕上612・建材64・写真176）、計1,860 Record、元Snapshot 2.93 MB、全件比較用複製・読戻し・比較106.6ms、JSON一致。旧localStorage 3.51 MB。これはv0.2.2.4全件複製の実測であり、v0.2.2.5差分書込みの実測ではない。ユーザー「これを元に公開して比較しようか」をv0.2.2.5のレビュー公開の個別承認として適用。develop対象 `8b359d6819beab18aa315e0603e97552dd7c5cf3` CI [48672863943](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48672863943) Node22/24 successを確認。review/current旧 `b28b69f6999d5a6ab342a327bf27ce350192405c` から対象SHAへ非強制Fast-forward（expected_sha一致、ahead10/behind0）成功。review Actions [48673880564](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48673880564) Node22/24、deploy-reviewすべてsuccess。レビューURL `https://odako-shirabe-review.web.app/app.html`、main未変更。**現在のv0.2.2.5は差分保存エンジンだけで操作用UIがないため、レビュー公開だけではユーザーが差分実測を開始できない。** 次のUI設計／実装は別途範囲承認後。実案件への新規テスト書込みや通常保存・同期の変更は行わない。


### v0.2.2.6 IndexedDB差分保存 実機比較UI（2026-12-11／本スレッド担当）

- **承認**：ユーザー「ボタンまで実装してほしかったな 次に進もう」は直前に提示したv0.2.2.6の「端末の保存容量画面へ実機差分比較ボタンを追加し、1件・複数件の差分書込時間と復元一致を確認する」開発範囲への承認として扱う。レビュー公開・本番公開は未承認。
- **変更**：`src/js/projects/snapshot-delta-benchmark.js`を追加し、既存Snapshotを読み取り専用で取得して別の検証DB `chousa-snapshot-delta-test-v1` へ初期化。複製側だけに1件・最大10件の人工変更を施し、差分書込、読戻し、JSON一致、Record書込件数と所要時間を計測。試験終了時は検証専用DBのデータを消去する。`snapshot-delta-experiment.js`に検証領域の後片付けを追加。`src/js/ui/sync-ui.js`の「設定→同期システム→端末→端末の保存容量」に「IndexedDB差分保存を比較」ボタンと結果欄を追加。従来の全件比較ボタンも維持。`tests/snapshot-delta-v0225.mjs`に実機比較操作のモック回帰を追加。アプリ版・SWキャッシュ・固定版番号テストをv0.2.2.6へ統一。
- **安全条件**：旧localStorageへの書込、未送信キュー・写真Blob・Firestore・OneDrive・通常保存・復元への接続はなし。元Snapshotが計測途中で変化した場合は不一致扱い。実案件の内容や写真パスは結果表示しない。検証用DBへの複製は端末内に一時的に保存される。
- **開発末尾**：`c8d2ff582d2cf5431c5c2f03d22452c04182d336`。共通CI run [48674378089](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48674378089) は記録時点でpending、合否未確認。Node22/24合格を確認するまでレビュー公開不可。
- **未確認・次工程**：実ブラウザでの比較速度、再起動・圏外、複数端末、保存切替時の同期整合性は未確認。review/current・mainは変更しない。CI合格後にレビュー公開の個別承認を求める。


- **v0.2.2.6 レビュー公開完了（2026-12-11）**：ユーザー「テスト合格したら公開しよう」でNode22/24全合格を条件にv0.2.2.6常設レビュー公開を個別承認。develop最新 `2d6ff44c472df2af165b1b6008619f0040eb94da` の [CI 48674454807](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48674454807) Node22/24 successを確認。review/current旧 `8b359d6819beab18aa315e0603e97552dd7c5cf3` と対象SHAを照合し、ahead12/behind0を確認後、expected_sha付き・force:falseでFast-forward成功。公開 [Actions 48675252511](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48675252511) はNode22/24およびdeploy-reviewの全ジョブsuccess、review/currentは対象SHA一致、review上の`src/version.json`はv0.2.2.6。常設レビューURL `https://odako-shirabe-review.web.app/app.html`。main本番未変更。実端末での画面表示・1件/最大10件差分比較・SW更新・オフライン復元・Firestore/OneDrive実通信は未検証。次は「設定→同期システム→端末→端末の保存容量→IndexedDB差分保存を比較」で実測結果を確認する。検証DB以外への人工変更は行わない。


### v0.2.2.7 IndexedDB Record保存基盤 A段階（2026-12-11／本スレッド担当）

- **承認**：ユーザー「とりあえずやってみよう」は直前に提示したA段階の範囲（将来の通常保存向けIndexedDB保存・復元基盤を独立実装。Record追加/更新/削除、再起動復元、失敗時の整合性検証。既存保存・未送信キュー・Firestore/OneDriveへは接続しない）を対象とする。レビュー公開・本番公開は未承認。
- **事前確認**：developのAGENTS.md→DEVELOPMENT_RULES.md→CLAUDE.md→CURRENT_HANDOFF.md→TECHNICAL_OPERATIONS.md確認。GitHub pull/push/admin権限・Actions結果取得可能。developのCI成功。developへのpushは自動テストのみ、review/currentへのpushが自動レビュー公開、mainへのpushが本番公開という起動条件を確認した。
- **実装**：`src/js/projects/record-persistence-idb.js`を新設（独立DB `chousa-record-persistence-v1`。比較用`chousa-snapshot-delta-test-v1`とは分離）。明示的な`createRecordPersistence({idbFactory})`からだけ使用。3 Record（finish/material/photo）をID・配列順で保持し、案件情報と同期メタ情報を含む単一IndexedDB readwrite transactionで初期化または差分更新。追加・更新・削除・並び順変更に対応。初期登録済み案件への再初期化は禁止。expectedRevisionが不一致なら変更拒否。1案件を再オープンして全件復元可能。保存失敗時はトランザクションを中断し一部確定を防止。ID欠損・重複・不正な並び順を検証。実行入口はアプリに組み込まず、通常保存・同期経路に触れていない。
- **ファイル**：新規`src/js/projects/record-persistence-idb.js`、`tests/record-persistence-idb-v0227.mjs`、変更`tests/run-regression.sh`、`src/config/app-config.js`、`src/version.json`、`src/service-worker.js`（新モジュールをオフラインキャッシュ追加）、`tests/material-r-number-v0206.mjs`（版番号整合）。バージョンv0.2.2.7。
- **検証結果**：developコミット`2430a63bdc5820f88b67e7883aa1afb798bfc79e`、GitHub Actions [48677217892](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48677217892) Node.js 22・24ともにsuccess。モックで初期化と再登録拒否、1件更新、複数Record変更・削除・並び替え、写真削除、案件・同期メタの保存、別インスタンスからの復元、古いrevisionの拒否、不正入力拒否、書込み失敗時のロールバック、他案件分離、旧localStorageや未送信キューに触れないことを検証。実ブラウザのIndexedDB・実案件の運用確認ではない。
- **未実施**：通常の端末保存／復元への接続、旧localStorage正本の切替・削除、未送信キュー統合、Firestore・OneDrive変更、実機ブラウザ復元、複数タブ競合試験、圏外復元、review/current更新、main更新。次は独立基盤と旧Snapshotの並行比較（B段階）の変更点提示と承認後に実装。現状では通常保存負荷の削減はまだ発生しない。


### v0.2.2.7 A段階実機検証UIを同一バージョンへ統合（2026-12-11／本スレッド担当）

- **承認**：ユーザー「うんそれでいこう」は「v0.2.2.7のままA段階の実機テスト機能（ボタン・再起動復元・圏外確認・結果コピー）を追加、CIを再実施、合格コミットについてレビュー公開の個別承認を求める」という直前提示範囲への承認。レビュー公開・本番公開は未承認。
- **実装**：`src/js/projects/record-persistence-device-check.js`新設。専用固定ID `__SHIRABE_A_STAGE_TEST_V0227__` （環境test、isSample=true）に限定して、既存`record-persistence-idb.js`のAPIで初期保存、3Record種別の1件更新・追加・削除、構造順変更、project/syncMeta差分、書込後の復元内容を検証。途中の失敗から再実行可能、検証完了後の再実行は不一致を検出して追加変更しない。検証済みRecordをIndexedDBに残して再起動・圏外時の読み戻しに利用（テスト専用Recordのみ。業務Recordではない）。
- **実機UI**：`src/js/ui/sync-ui.js` の既存「端末の保存容量」内に「IndexedDB保存基盤 A段階 実機テスト」を追加。「保存・更新・削除をテスト」「再起動後の復元を確認」「結果をコピー」ボタンと結果欄、圏外操作手順を追加。既存の全件複製・差分性能比較UIは維持。`src/service-worker.js`には新モジュールをapp shell登録（バージョン表記は既存v0.2.2.7を維持）。
- **テスト**：`tests/record-persistence-device-check-v0227.mjs`新規、`tests/run-regression.sh`へ登録。専用データだけの保存、異常時の既存データ保護、再実行、復元・圏外モック、復元不一致拒否、ボタン配置・イベントを検証。developの最終コード変更 `2c703d173ce637978323edac78a2f352d87919c3` を包含する後続他作業ドキュメントコミット `5b4b11fac4535c824838207620effa508bb9c9db` のGitHub Actions [48678350699](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48678350699) Node22/24いずれもsuccess。コード変更後に別作業のHANDOFF更新が入り、上書きせず最新版から本ブロックだけを追記。
- **実機試験手順**：レビュー公開後「設定→同期システム→端末→端末の保存容量→保存・更新・削除をテスト」を実行して合格結果を確認。アプリを完全に閉じ再起動後、「再起動後の復元を確認」を押して合格確認。さらに通信を切り、オフラインでアプリを再起動できた場合に同ボタンを押して合格確認し、「結果をコピー」で報告。navigator.onLineの表示だけでは圏外起動成功の証拠とはしない。
- **対象外・未確認**：実ブラウザ上の保存・再起動・圏外起動は未検証。IndexedDB本体の通常保存・復元切替、Firestore・OneDrive通信、未送信キュー/カーソル移行、旧localStorage削除、B段階の並行保存は今回変更しない。review/current・mainは未変更。常設レビュー公開は個別承認後のみ。


- **v0.2.2.7 A段階レビュー公開完了（2026-12-11）**：ユーザー「うんおねがい」を直前提示のv0.2.2.7（IndexedDB保存基盤とA段階実機テストボタンを同版に含む）常設レビュー公開の個別承認として適用。develop対象 `d0ad78ebacb3381dc7e5d860c3566928078e2eb4` のCI [48678447343](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48678447343) Node22/24両方success確認。review/current旧 `2d6ff44c472df2af165b1b6008619f0040eb94da` との差分はahead17/behind0（Fast-forward可能）、`expected_sha`照合・`force:false`で対象へ反映成功。公開用 [Actions 48678823171](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48678823171) はNode22/24とdeploy-reviewがすべてsuccess。review/currentのSHA一致、`src/version.json`がv0.2.2.7と確認。常設レビューURL `https://odako-shirabe-review.web.app/app.html`。main本番未変更。実機ブラウザ・再起動・圏外検証は未実施。レビュー環境で「設定→同期システム→端末→端末の保存容量→保存・更新・削除をテスト→アプリ再起動→再起動後の復元を確認→圏外再起動後の復元確認→結果をコピー」の順にユーザーが検証する。今回の実測は将来の通常保存切替の保証とは扱わない。


### v0.2.2.7 保存容量モーダルスクロール不具合の修正（2026-12-11／本スレッド担当）

- **承認**：ユーザー「結果下までスクロールできない後ろが動いちゃう」に対して、現行原因と「v0.2.2.7のまま保存容量モーダル本文をスクロール可能にし背景を固定。ヘッダー・閉じる／再計測ボタンは保持。保存・同期のデータ処理に触れない」と5項目で変更点を提示し、ユーザー「うんお願い」で実装・自動テストを承認。レビュー・本番公開は未承認。
- **原因・実装**：`src/css/layout.css`で`#deviceStorageUsageModal > .shared-project-card > .manual-offline-message`の本文をflex伸縮・min-height:0・overflow-y:auto・overscroll-behavior:contain・iOS慣性スクロールへ変更。従来の外枠`overflow:hidden`による本文下部の到達不能を修正。背景固定処理`src/js/ui/modal.js`は従来の案件モーダル固定機構を利用し、`src/js/ui/sync-ui.js`の保存容量モーダルのみ`data-lock-background-scroll`相当datasetでオプトイン。閉じた際に元のスクロール位置・body/htmlのstyleを復元。ほかのモーダルへの背景固定挙動を変更しない。
- **テスト**：`tests/device-storage-dialog-scroll-v0227.mjs`新設、`tests/run-regression.sh`に追加。保存容量モーダルでの背景固定・二重open・close復元、従来案件モーダルと通常モーダルの動作互換、本文のスクロールCSSとA段階ボタンの保持を検証。初回 [Actions 48708488041](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48708488041) は既存integrationモックにdatasetがなく失敗。次の [48708565134](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48708565134) はモックにelement.idがなく既存案件モーダル固定を判定できず失敗。修正では既存modalIdによる案件モーダル判定を維持し、新しいオプトインのみoptional datasetに切り分けた。テスト削除・緩和なし。
- **最終結果**：developコミット`3306f6c9f430a567091bc5741ddcc9dca6b10eaa`、[Actions 48708629706](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48708629706) Node.js 22・24ともにsuccess。レビュー版`review/current`は旧`d0ad78ebacb3381dc7e5d860c3566928078e2eb4`のまま、main変更なし。PC／iPhoneでの実スワイプはレビュー公開後に確認。A段階保存処理・Firestore・OneDrive・未送信キューは変更なし。


- **v0.2.2.7 スクロール修正版レビュー再公開完了（2026-12-11／本スレッド担当）**：ユーザー「うんおねがい」で、直前に提示した保存容量モーダルのスクロール修正版v0.2.2.7の常設レビュー公開を個別承認。公開対象はdevelopコミット `d9373679b82b5a03d1e9c05da67f9b0d9418abb2`（GitHub Actions [48708716123](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48708716123) Node22/24 success）。review/current旧 `d0ad78ebacb3381dc7e5d860c3566928078e2eb4` からの比較はahead12/behind0、対象SHA・expected_sha照合のうえforce:falseでfast-forward成功。公開用Actions [48709206720](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48709206720) のtest (22)、test (24)、deploy-reviewはいずれもsuccess。review/currentのSHAと`src/version.json`のv0.2.2.7一致を確認。常設レビューURL `https://odako-shirabe-review.web.app/app.html`。mainへの変更なし。developには公開承認対象より新しい別作業の引継ぎ文書コミットが存在するが、公開対象へは含めず保持。実機のモーダル内スクロール・背景固定、A段階保存・再起動・圏外復元は未確認。次にユーザー実機確認。


### v0.2.2.8 B段階 IndexedDB並行保存と実機検証UI（2026-12-11／本スレッド担当）

- **承認**：A段階の実機ログ（通常復元・オフライン保存／復元一致、専用1案件4Record、revision2）を受け、ユーザー「おけすすめていこう」を、直前に示したB段階（旧localStorage正本のままIndexedDB Record差分を並行保存し、両方の内容を実機で確認。B段階も検証ボタンまで含める）の実装・自動テストの承認として適用。レビュー公開・本番公開は未承認。
- **現行原因／方針**：`project-store.js`の`persistLocalProjects`は全案件SnapshotをlocalStorageへ同期的に保存し、同期カーソル等の成否判定はその成功に依存。`record-persistence-idb.js`はA段階で独立しており未接続。B段階ではlocalStorage保存成功後のみ非同期で影のIndexedDBへ反映し、ローカル正本・未送信キュー・同期ACKの挙動を変更しない。B段階は通常保存処理の負荷削減を目的とせず、差分書込件数・整合性・失敗時の安全性を検証する。
- **実装**：新`src/js/projects/record-persistence-parallel.js`に`createParallelRecordMirror`／`scheduleParallelRecordMirror`／`compareParallelRecordStorage`を追加。各案件の3 RecordでIDごとに追加・更新・削除と配列順を比較し、案件情報・同期メタ情報を旧localStorageに合わせて`record-persistence-idb.js`へ初期反映／差分適用。保存後のIndexedDB復元一致を確認、失敗時は「不一致・反映失敗」とし、次回の再実行で回復可能。非同期処理を直列化し順序を維持。新規の自動起動経路は`project-store.js`の既存localStorage成功直後のみ（影の失敗が旧保存の成功扱いを取り消さないよう防御）。A段階テストIDは独立して保持。
- **実機UI**：`src/js/ui/sync-ui.js`「端末の保存容量」へ「IndexedDB並行保存 B段階 実機比較」「並行保存・復元一致を確認」「比較結果をコピー」を追加。現在のlocalStorage Snapshotを読み取って影のIndexedDBへ初期/差分反映し、案件・Record数・書込件数・所要時間・不一致件数を表示。個別の建材や案件内容、写真パス等は表示しない。再起動・圏外での同じ比較手順も表示。Sourceは書き換えない。
- **対象外**：IndexedDB正本への切替、旧localStorage削除、Firestore/OneDriveの実通信・未送信キュー／同期カーソルの保存先変更、複数端末間の保存整合性保証、写真Blobの移行、本番案件への人工変更。影のコピーのみ追加し、B段階の段階的検証に限定。
- **ファイル**：新規`src/js/projects/record-persistence-parallel.js`、`tests/record-persistence-parallel-v0228.mjs`、変更`src/js/projects/project-store.js`、`src/js/ui/sync-ui.js`、`src/config/app-config.js`、`src/version.json`、`src/service-worker.js`（新モジュールをオフラインキャッシュ）、`tests/material-r-number-v0206.mjs`、`tests/run-regression.sh`。レビュー候補v0.2.2.8。
- **検証結果**：初期反映、無変更0件、1件変更、追加・削除・並び替え、同期メタ更新、連続変更の直列化、影の障害後の再試行、不一致検出、元localStorageの更新競合検出、旧localStorage失敗時は並行保存を呼ばないこと、UIボタンとキャッシュを共通回帰で検証。初回CIで旧単独テストに並行関数が存在せず失敗し、影の呼び出しを旧保存成功判定から防御的に分離して修正。次のCIでテスト上のRecord件数期待値を誤って7件にして失敗（追加1件・削除1件で計8件が正しい）、正しい期待値へ修正。最新コードコミット`c06f8c6cd7783f04f171b78c041a1862c5f2aa58`、GitHub Actions [48710959706](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48710959706) Node.js 22・24ともにsuccess。旧回帰を無効化・緩和せずに修正。
- **未実施**：実機でv0.2.2.8の画面表示・実案件の読み取りからの一致・再起動／圏外再比較、実際の保存時間測定、review/current・main更新は未実施。実機テストが完了するまでB段階全体の合格・保存切替は宣言しない。全CI合格済みの対象SHAを示してレビュー公開の個別承認を得る。


- **v0.2.2.8 B段階レビュー公開完了（2026-12-11／本スレッド担当）**：ユーザー「うんお願い」を、直前提示のB段階並行保存・実機比較UIの常設レビュー公開に対する個別承認として扱う。公開対象develop `4f9d2e9acf22108aedaaa6bfbe8a7eaaa16c4b65` のGitHub Actions [48711041666](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48711041666) Node.js 22/24ともsuccess確認。review/current旧 `d9373679b82b5a03d1e9c05da67f9b0d9418abb2` に対しahead21/behind0、expected_sha照合・force:falseで承認済み対象へfast-forward成功。公開用 [Actions 48711629472](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48711629472) はtest(22)/test(24)/deploy-reviewすべてsuccess。review/currentの対象SHAと`src/version.json`の0.2.2.8を確認。mainは`e92e9659ca87414e7d04bf5f19f68c9a3bd8e579`のまま。レビューURL `https://odako-shirabe-review.web.app/app.html`。実機でのIndexedDB影の保存一致、再起動・圏外の動作は未確認。次は「設定→同期システム→端末→端末の保存容量→IndexedDB並行保存 B段階 実機比較→並行保存・復元一致を確認→比較結果をコピー」で実測。通常localStorageが正本のまま、Firestore/OneDriveの実通信試験・保存先切替は未実施。


### v0.2.2.9 B段階 差分書込実機テスト追加（2026-12-11／本スレッド担当）
- **承認**：ユーザー「うんおねがい」は直前に提示したB段階差分書込の実機検証機能（検証用に複製したRecordを1件・10件変更し、それぞれ1件・10件の差分書込、再読込一致、元Snapshotの不変を確認。実案件や通常保存・同期に触れない）の実装と自動テストの承認。レビュー公開・main本番公開は未承認。
- **現状と分離**：v0.2.2.8の実機確認ではPC・iPadそれぞれでlocalStorageとIndexedDBの2案件の保存内容が一致。iPad初期2,021件保存後の無変更0件、PCも無変更0件。ただし変更1件／10件時の差分件数は実機では未確認。既存`record-persistence-parallel.js`の差分・復元APIをそのまま利用し、通常IndexedDB（`chousa-record-persistence-v1`）には触れない。
- **実装**：新`src/js/projects/parallel-delta-device-check.js`。専用DB `chousa-b-delta-device-test-v0229` にのみIndexedDBのopenを転送する隔離factoryと、人工的な12件のfinishRecord・専用test projectを作成。初期12件を保存→1件人工変更／復元一致→元に戻す→10件人工変更／復元一致→元に戻す→無変更0件を検証。変更/書込件数・所要時間を返す。実行前とfinallyで専用DBを削除。localStorageのSnapshotを開始前／終了後に読み取り、不変でなければ失敗。実業務Record、Firestore、OneDrive、未送信キュー、既存B段階の鏡像DBには書込まない。
- **UI**：`src/js/ui/sync-ui.js`「IndexedDB並行保存 B段階 実機比較」に「1件・10件の差分書込をテスト」を追加し、既存の表示欄とコピー機能を共用。並行比較ボタンと専用試験ボタンは動作中に両方無効化。結果には初期複製12件、1件／10件変更の書込件数・復元一致・所要時間・無変更時0件、元Snapshot不変、試験DB削除を表示。
- **変更箇所**：新`src/js/projects/parallel-delta-device-check.js`、`tests/parallel-delta-device-check-v0229.mjs`。変更`src/js/ui/sync-ui.js`、`src/config/app-config.js`、`src/version.json`、`src/service-worker.js`（検証moduleをoffline shell登録）、`tests/material-r-number-v0206.mjs`、`tests/run-regression.sh`。版番号はv0.2.2.9。
- **検証**：独立のfixtureと既存B段階差分エンジンのmock persistenceで初期12件、1件・10件の差分更新、元への復帰、無変更0件、復元一致、localStorage不書込、失敗時も試験DBを削除、Snapshotが検証中に変更された場合の拒否、専用DB名へのopen転送、UI表示とオフラインキャッシュ登録を検証。developコードコミット`fe4a127dd8ea8664722831493e104bc676c06f59`、GitHub Actions [48713143735](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48713143735) Node22/24両方success。
- **対象外・未実施**：端末・圏外でのv0.2.2.9専用試験は未実施。実際の2,021件の差分性能やC段階への本番保存切替は未検証。review/current・main未変更。CI合格済み対象コミットを確認のうえレビュー公開承認を別途求める。


- **v0.2.2.9 B段階差分検証の常設レビュー公開完了（2026-12-11／本スレッド担当）**：ユーザー「うんお願い」を直前提示のv0.2.2.9常設レビュー公開の個別承認として適用。ユーザーは実機確認に使用する案件を別案件へ変更予定だが、1件・10件差分検証は専用の人工12 Recordだけで実行され、通常案件を変更しない。公開対象のdevelop `1912d151b28655842ad00de48df90ba5b227e9ef` はGitHub Actions [48713216037](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48713216037) Node.js 22/24ともsuccess。review/current旧 `4f9d2e9acf22108aedaaa6bfbe8a7eaaa16c4b65` との比較はahead10/behind0、expected_sha照合・force:falseで承認済み対象へfast-forward成功。公開用 [Actions 48713632377](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48713632377) のtest (22)、test (24)、deploy-reviewはいずれもsuccess。review/currentが対象SHAと一致、`src/version.json`がv0.2.2.9であることを確認。main `e92e9659ca87414e7d04bf5f19f68c9a3bd8e579` 変更なし。レビューURL `https://odako-shirabe-review.web.app/app.html`。実機の1件・10件差分書込、再読込一致、専用検証DBの削除確認は未実施。次はユーザーが「設定→同期システム→端末→端末の保存容量→IndexedDB並行保存 B段階 実機比較→1件・10件の差分書込をテスト→比較結果をコピー」で確認する。通常案件の実データを人工変更したりFirestore/OneDriveへ試験書込みしない。


### v0.2.2.10 C1 端末Snapshot復元経路・移行準備の読み取り専用検証（2026-12-11／本スレッド担当）
- **承認範囲**：ユーザー「うんお願い」は、直前提示したC1「保存・復元経路整備、旧データ互換と失敗時復旧の確認、自動テスト」を承認。C2の端末保存正本切替、Firestore/OneDrive、未送信キュー、同期ACK・カーソル、旧localStorage削除、review/current公開、main本番公開は未承認。今回は切替に先立つ読取／移行判定機能に限定。
- **現行状態**：Firestoreが業務正本、端末内の従来Snapshot正本は`project-store.js`が起動時に同期的に読む`chousa-local-projects-v0161b`（localStorage）。同ファイルは全案件Snapshot保存の成功に同期・カーソル側の処理が依存し、成功後のIndexedDB並行保存は非同期で失敗を保存成否に混ぜない。`unsent-queue.js`も別途localStorage保存。したがってC1ではこの通常経路を変えずに、IDB読取の準備判定を独立させた。
- **実装**：新`src/js/projects/project-snapshot-transition.js`に`readLegacySnapshotForTransition`（localStorage旧Snapshotを読込、欠損／不正JSON／案件ID重複／Record ID欠損・重複／読込不可を区別し、空配列を誤って復元成功としない）と`assessSnapshotTransition`（既存`record-persistence-idb.js`の`restoreProject`だけを呼び、案件・3Record・同期メタの構造内容一致を確認、欠損／不一致／読込エラーを件数で返し、比較途中に旧Snapshotが変わればblockedにする）を追加。DB修正・自動修復・IDBからの実際の起動復元切替は未実装。プロパティ構築順だけが異なる既存IDB復元でも各フィールドの実内容で比較する。
- **UI**：`src/js/ui/sync-ui.js`「端末の保存容量」に「C1 移行前の復元安全確認」と「復元・移行準備を確認」「確認結果をコピー」を追加。表示は件数だけで、ID／業務フィールド値を記載しない。結果がreadyでも「移行準備判定のみ」と明示。異常時は「切替保留」。元のSnapshot／IndexedDB／Firestore／OneDrive／未送信キューは読み取り専用。通常B段階の並行保存は引き続き有効。
- **変更範囲**：新`src/js/projects/project-snapshot-transition.js`と`tests/project-snapshot-transition-v02210.mjs`、変更`src/js/ui/sync-ui.js`、`src/config/app-config.js`、`src/version.json`、`src/service-worker.js`（新モジュールをキャッシュ）、`tests/material-r-number-v0206.mjs`、`tests/run-regression.sh`、`tests/parallel-delta-device-check-v0229.mjs`（固定期待版番号の更新のみ）。候補版v0.2.2.10。
- **テスト**：旧Snapshot正常／欠損／不正・ID重複／権限による読込不可、IDB復元一致・Record／メタ整合、IDB欠損／古いデータ／読込失敗、再起動相当の再取得、比較中のlocalStorage変化拒否、旧localStorageとIndexedDBに書き込まないこと、C1 UI・Service Workerキャッシュと旧保存／未送信経路の維持をテスト。最初の共通CI [48715375459](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48715375459) は旧B段階テストがv0.2.2.9固定のため不合格。旧テストの挙動検証を削除・弱体化せず期待値を現行版へ更新し、`e29546f66f438a6e852717dc95a98ec0e16b0635` にてGitHub Actions [48715438071](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48715438071) Node22/24ともsuccess。
- **未完了・次段階**：実機でC1読取／オフライン再起動の照合は未確認。既存localStorageが古い・IDB不足・破損の場合も、C1は自動修復／切替しない。C2へ進む前に旧Snapshotからの安全な移行・双方向破損時の復旧、書込ACKの原子性、同期カーソル・未送信キュー、案件削除後の孤立IDBデータの扱いを別途解析し承認が必要。review/current・main未変更。まずCI合格済みC1候補のレビュー公開を個別承認で判断する。


- **v0.2.2.10 C1復元安全確認・常設レビュー公開完了（2026-12-11／本スレッド担当）**：ユーザー「うんおねがい」を直前提示したv0.2.2.10 C1レビュー公開への個別承認として適用。承認対象developコミット `c80a79b86f68dd25746c3375e69925df0b5cc7e4` はGitHub Actions [48715512115](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48715512115) のNode.js 22/24両方success。レビュー旧 `1912d151b28655842ad00de48df90ba5b227e9ef` に対しahead14/behind0。developの最新 `87a201dd2672decef8bc538d860c176c499f1167` は別PJの引継ぎ文書更新のみで承認対象より1コミット新しいため公開対象へ含めなかった。review/currentにexpected_sha照合・force:falseで承認対象へfast-forward成功。公開用 [Actions 48716064825](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/48716064825) のtest(22)、test(24)、deploy-reviewすべてsuccess。review/current SHA=`c80a79b86f68dd25746c3375e69925df0b5cc7e4`、`src/version.json`=`0.2.2.10`一致確認。mainは`e92e9659ca87414e7d04bf5f19f68c9a3bd8e579`で変更なし。レビューURL `https://odako-shirabe-review.web.app/app.html`。今回のC1は読取専用でlocalStorageの通常保存・起動復元、IndexedDBの並行保存、Firestore/OneDrive・未送信キュー・ACK・カーソルを変更しない。実機の「設定→同期システム→端末→端末の保存容量→C1 移行前の復元安全確認→復元・移行準備を確認→確認結果をコピー」、再起動／圏外での照合は未実施。C2移行・本番公開は未承認。


### v0.2.2.11 C2前半 非同期保存・復元・案件削除の準備（2026-12-14／本スレッド担当）
- **承認**：C2解析後、現行の全案件localStorage Snapshot・B段階IndexedDB並行保存・同期カーソル／未送信ACKの依存を示し、C2前半「保存完了を待つ非同期API、復元・失敗時保護、案件削除時の整合性を整備し、通常保存先の切替はまだしない」を5項目で提示。ユーザー「ちょっとそこらへんは難しくてわからないや しんじるよｗ 進めていこう」でC2前半の実装／自動テストを承認。レビュー公開・本番公開、通常保存先切替は未承認。
- **現行の危険点**：`project-store.js`のlocalStorage保存は同期的で、`saveProjectSnapshotWithStatus`の`persisted`は受信後カーソル保存やACK前の復元Snapshot確保などの同期処理のガード。B段階`record-persistence-parallel.js`は失敗時もlocalStorage成功を取り消さない非同期の影保存。`unsent-queue.js`は別localStorageキーで永続化するため、IDX保存完了前のACKや通常起動復元の切替は禁止。
- **変更**：`src/js/projects/record-persistence-idb.js`へ `removeProject(projectId, {expectedRevision})` を追加。確認済みrevision必須で、案件メタと同案件に所属する全Recordのみを単一IndexedDB transactionで削除。古いrevision／DB失敗では一切削除せず、他案件を残す。現在のアプリの案件削除処理とは未接続。
- **新モジュール**：`src/js/projects/project-snapshot-async-gateway.js`。明示生成したgatewayを通した非同期処理だけを対象に、①`persistVerified`は元Snapshotトークン照合→既存差分mirror保存完了をawait→IDB再読込一致→元Snapshotトークン再照合後のみ成功、②`restoreVerified`はRecord順・案件・同期メタを含む復元一致を要求、③`removeVerified`は呼び出し元の削除可否チェックとrevisionガードを必須にする。内部操作は直列化し、失敗結果はsuccessを返さない。**現行project-store・起動時復元・未送信キュー・Firestore ACK／カーソルへの配線は行っていない。** 今後通常保存に接続する際はB段階singletonと新gatewayの並列書込競合防止と、localStorage／IDBの移行完了判定、旧データ保持、未送信保護の統合が別途必要。
- **テスト**：`tests/record-persistence-idb-v0227.mjs`にIDB案件削除revision不一致・transaction失敗ロールバック・他案件の隔離・所属Record全削除・再実行を追加。新`tests/project-snapshot-async-gateway-v02211.mjs`で保存完了を待ってから成功扱い、復元一致、呼出元改変の防御、元Snapshotトークン変化／保存失敗を拒否、削除チェックとrevisionガード、他案件保持を検証。`tests/run-regression.sh`へ登録。v0.2.2.11整合として`src/config/app-config.js`、`src/version.json`、`src/service-worker.js`（新モジュールをオフラインキャッシュ）、旧固定バージョン期待テスト3件を更新。旧回帰は削除していない。
- **初期進捗**：developコードコミット `c288410122a26fa9d4b3337983faa8058d86e59d` に反映。GitHub Actions [49236389791](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/49236389791) は直近確認時pendingで結果未確定。他作業の開発内容を上書きせず、developへのpushで自動テストのみ起動する構成を確認済み。
- **未完了**：C2前半の最新コミットCI結果待ち。成功後に最終SHAを確認し、レビュー公開の個別承認を求める。PC/iPad実機・Firestore通信試験・通常保存先切替・旧localStorage削除は未実施。


- **v0.2.2.11 C2前半 常設レビュー公開完了（2026-12-14／本スレッド担当）**：ユーザー「合格してたら公開していいよ」はv0.2.2.11 C2前半についてCI全合格を条件とする常設レビュー公開承認。最初のdevelop CI [49236623452](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/49236623452) および後続[49237697048](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/49237697048) は新ゲートウェイの同期的削除ガード例外をtest側でassert.rejectsしていたためNode22/24ともfailure。削除を拒否する実装は正しく、`tests/project-snapshot-async-gateway-v02211.mjs`の期待を`assert.throws`へ変更（検証弱体化なし）。修正版develop `fc6eb0b6a570401e2e09e3286e97c77b9ac5ac58` のGitHub Actions [49240937333](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/49240937333) Node22/24ともsuccessを確認。旧review/current `c80a79b86f68dd25746c3375e69925df0b5cc7e4` からahead22/behind0で、間に別作業のCURRENT_HANDOFF追記があるが対象アプリコード変更はC2前半のみ。expected_sha一致・force:falseでreview/currentを承認SHAへfast-forward。公開用 [Actions 49241055104](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/49241055104) test(22)、test(24)、deploy-review全てsuccess。review/currentが`fc6eb0b6a570401e2e09e3286e97c77b9ac5ac58`、`src/version.json`=`0.2.2.11` と一致。mainは`e92e9659ca87414e7d04bf5f19f68c9a3bd8e579`で変更なし。レビューURL `https://odako-shirabe-review.web.app/app.html`。C2前半は明示呼び出し用の非同期gatewayとIndexedDB案件削除APIの整備までで、現在の通常保存経路・未送信キュー・ACK・同期カーソル・起動復元・Firestore/OneDriveは未変更。実機の新API動作、C2後半の保存先切替、本番公開は未実施。次の保存先切替には改めて変更範囲を提示・承認取得。


### v0.2.2.12 C2後半・通常保存との安全な接続（2026-12-14／本スレッド担当）
- **承認**：C2後半の現行コード解析後、ユーザー「うんおねがいすすめていこう」は、通常保存とIndexedDBを安全につなぐ段階的実装・旧保存への復旧経路・保存失敗/同期カーソル/未送信保護と再起動/圏外の回帰テストの承認。**IndexedDBへの端末正本の全面切替と旧localStorage削除は今回の範囲外**。レビュー公開・本番公開も未承認。
- **実装**：`record-persistence-parallel.js`が既存B段階の直列保存キュー`getSharedParallelRecordMirror()`を公開し、`project-snapshot-async-gateway.js`のデフォルトfactoryも同じキューを使用。従来の独立mirror生成は廃止し、同一IndexedDBへの並行書込・revision競合を防止する。
- **通常保存経路への接続**：`project-store.js`に`saveProjectSnapshotWithMirrorCheck`を追加。既存`saveProjectSnapshotWithStatus`で従来localStorage保存が確定したときだけ、同一B段階キューによる復元の読み取り専用照合を非同期起動する。起動時・sync上のpersisted/ACK/カーソル判定は従来localStorage成功を正とし、IndexedDBが使用不能でも保存成功は取り消さない。監査初期化エラーは診断ログに記録する。`project-controller.js`でFirestore初回復元とfull-type復元の2つの実保存入口をこの関数に切替。新`project-snapshot-mirror-audit.js`はSnapshotをコピーして共有キュー完了後に比較し、比較中にlocalStorageが更新された場合はstale、不一致はmismatched、失敗はerror、正常一致はmatchedとして診断ログへ記録。**監査は未送信キュー・Firestore/OneDriveに書かず、同期の成否を変えない**。
- **テスト**：新`tests/project-snapshot-mirror-audit-v02212.mjs`で一致・不一致・比較中更新・IndexedDB失敗・旧Snapshot欠損/破損・監査自体が新規書込を起こさないこと・共有キューの使用を確認。新`tests/project-store-mirror-integration-v02212.mjs`では実`project-store.js`の関数を外部非接続モックで実行し、Firestore復元由来の通常保存、圏外/再起動相当のlocalStorage復元、保存容量エラー時のメモリと端末Snapshotロールバック、同期カーソル保存失敗時に位置を進めないこと、IndexedDB利用不可でも旧端末Snapshot保存成功を維持することを検証。旧C2前半テストは独立mirror生成の期待を共有キュー必須に修正（挙動検証の削除なし）。`tests/run-regression.sh`に新2件を登録。`src/config/app-config.js`、`src/version.json`、`src/service-worker.js`と版番号期待テストをv0.2.2.12へ整合、監査モジュールをService Workerのオフラインキャッシュに追加。
- **途中テスト修正**：初回CI [49251072932](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/49251072932) は旧C2テストが独立mirror生成を期待して失敗。共有キュー必須検査へ変更して [49251163518](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/49251163518) Node22/24成功。その後追加した実Store統合テストはfixtureが`cloneRecords`の補助フィールドと診断ログ順を省略しており [49251334386](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/49251334386) Node22/24失敗。fixtureと期待順序を正しい既存Store動作に合わせて修正し、コードコミット`24d0cb5c749f73f07f101bdd40da70e51600f376`の [49251475927](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/49251475927) はNode22/24ともsuccess。
- **未実施**：通常編集の全呼び出し元を非同期IDB成否によるACK判定へ置換すること、端末正本のIndexedDB切替・旧localStorage削除、IDBからの実際の起動復元、実機PC/iPadでの保存監査・圏外再起動/実通信試験は未実施。今後の正本切替にはデータ移行/失敗時復帰/同期キューの原子性を追加で検証し承認が必要。review/current・main更新なし。CI合格済み候補へのレビュー公開は個別承認を求める。


- **v0.2.2.12 C2後半・通常保存IndexedDB照合の常設レビュー公開完了（2026-12-15／本スレッド担当）**：ユーザー「うんお願い」は直前に提示したv0.2.2.12レビュー公開への個別承認。対象developコミット `e06868a76c256910879a0700727abd01320d37aa` に対しGitHub Actions [49251604784](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/49251604784) Node.js 22/24がsuccess。旧review/current `fc6eb0b6a570401e2e09e3286e97c77b9ac5ac58` に対しahead27/behind0、対象コミットを固定しexpected_sha照合・force:falseでreview/currentへfast-forward成功。公開用 [Actions 49485541612](https://github.com/odako-kawakubo/chousa-system-pwa/actions/runs/49485541612) のtest(22)、test(24)、deploy-reviewすべてsuccess。review/currentのSHA=`e06868a76c256910879a0700727abd01320d37aa`、`src/version.json`=0.2.2.12、Service Worker `chousa-app-v0.2.2.12`を照合。main SHA=`e92e9659ca87414e7d04bf5f19f68c9a3bd8e579`で変更なし。レビューURL `https://odako-shirabe-review.web.app/app.html`。今回のC2はFirestoreからの初回・full-type復元時の通常localStorage保存後にIndexedDB再読込の監査を行う変更であり、**端末正本は依然localStorage、同期ACK／カーソル／未送信キューは従来どおり**。実機PC/iPadでの保存・再起動・圏外・同期の確認は未実施。FirestoreとOneDriveのテスト用データ分離が未確認のため、実業務案件への試験書込は行わない。IndexedDB正本切替・旧localStorage削除・main公開は未承認。

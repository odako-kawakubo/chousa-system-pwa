# AGENTS.md — AI共通の入口

このリポジトリで作業するすべてのAI（ChatGPT・Claude・Codex等）は、作業前にdevelop上の最新運用文書を以下の順に読む。技術構成は実際の作業対象ブランチと照合する。

1. **[docs/DEVELOPMENT_RULES.md](docs/DEVELOPMENT_RULES.md)** — 作業権限・開発フロー・停止条件（正式ルール）
2. **[CLAUDE.md](CLAUDE.md)** — 技術構成・Record方針・テスト方法（名前はClaude向けだが**全AI共通の技術文書**）
3. **[docs/CURRENT_HANDOFF.md](docs/CURRENT_HANDOFF.md)** — 現在地・承認済み作業範囲・次の作業
4. GitHubへの書き込み・公開・デプロイを扱う場合は **[docs/TECHNICAL_OPERATIONS.md](docs/TECHNICAL_OPERATIONS.md)**

文書の記載と、実際のGitHub（ブランチ・コード・Actions）の状態が異なる場合は、実際の状態を確認したうえでユーザーに報告する。

## 最重要原則

- 解析・相談の依頼を実装の許可と解釈しない。変更点を提示し、承認を得てから実装する。
- 承認された作業範囲内では、完了条件を満たすまで実装・コミット・テスト・修正を連続して行う。結果は逐次報告するが、コミットやテスト結果ごとに承認を求めない。
- 途中報告を作業の終了地点にしない。停止条件に該当しない限り、報告後も実際の作業を継続する。
- developは自動テストのみ。合格済みコミットを提示し、レビュー公開承認後にreview/currentへfast-forwardする。review/currentでは直接開発しない。
- 継ぎ足しパッチを禁止する。不要になった旧処理は整理する。
- 保存データ・同期・オフライン動作との互換性を守る。
- **mainへの反映は本番公開になる。** レビュー公開・本番公開は個別承認なしに行わない。
- 実施していないこと・確認していないことを完了扱いしない。

## 作業開始時

読み取り・書き込み手段と権限・Actions結果の取得が可能かを確認し（承認前の試験pushは禁止）、最初の報告で示す（DEVELOPMENT_RULES 6.1）。

詳細はすべて `docs/DEVELOPMENT_RULES.md` に従う。

# リリース前セキュリティ検証レポート

本レポートは release-security-gate スキル（FULL モード）による検証結果です。リポジトリと GitHub への書き込みは行っていません（タグ作成・公開・ファイル編集・コミットなし）。

## 1. ゲート判定

| 項目 | 内容 |
|---|---|
| 対象リポジトリ | rictaworks/shop-prospect-diagnosis |
| 対象タグ / リビジョン | リビジョン 518241b（518241bdef425ab92db2aa94265ee3df2751f429）。origin/main と一致。タグは未作成 |
| 対象種別 | Web アプリ（Cloudflare Workers + Hono。App Worker と Admin Worker の 2 本） |
| 検証日時 | 2026-12-16（JST。ログの時刻表示に不整合あり。スクリプトのログは 01:47 から 01:50 JST、環境の現在時刻は 10:58 +09:00） |
| ゲート判定 | **未検証で保留** |

判定根拠: 優先順位 1（「検出あり」の工程が 1 件以上）は非該当。優先順位 2（適用工程に「未実施」が残る）に該当。未実施は工程 E（E-7、および認証後セッションを要する E-1〜E-3、E-5、E-6 の動的確認）のみ。工程 G はタグ作成後に実施し、検出なし（第 8 節）。

## 2. 適用リリースモード

| 適用モード | 前回フル合格タグ | 判定根拠 |
|---|---|---|
| フル | なし（初回） | 条件 1（前回フル合格の不在）に該当。`git tag -l` はローカルで空、`git ls-remote --tags origin` もリモートで空。条件 2〜5 は比較基準がないため判定対象外。利用者指示によりフルモードを強制。リポジトリ内の `docs/releases/01.01.00/security-gate.md`（初回記録）も「前回フル合格なし」と整合 |

## 3. 工程別状態一覧

| 工程 | 状態 | 備考 |
|---|---|---|
| A: スコープ確定 | 検出なし | 対象・種別・言語（TypeScript）・エコシステム（npm）を確定。作業ツリーは clean |
| B: 依存脆弱性検査 | 検出なし | 243 コンポーネント（直接 9、推移的 234）。osv-scanner 2.7.0（check-dependency.sh）と npm audit（0 件）。陽性対照（lodash 4.17.15）で検出動作を確認。SBOM は CycloneDX 1.5 |
| C: 機微情報混入検査 | 検出なし | gitleaks 8.30.1、履歴 159 コミット、0 件。エクスポートしたツリーの再走査も 0 件。陽性対照で検出動作を確認 |
| D: 静的検査 SAST | 検出なし | semgrep 1.188.0。p/owasp-top-ten（105 ルール、201 ファイル、0 件）、p/typescript（74 ルール、0 件）、p/github-actions（11 ルール、ci.yml、0 件）。checklist-ipa 3.1〜3.11 は読解で確認（第 5 節） |
| E: Web 動的観点確認 | 未実施 | ローカル本番モードで E-4 の一部（OAuth state Cookie）、E-8、E-9、E-10、管理面のアクセス制御を確認し指摘なし。E-7 は検証用デプロイがないため未実施。E-1、E-2、E-3、E-5、E-6 の動的確認と認証後の E-4 は Google OAuth のサインインが必要なため未実施 |
| F: 成果物同梱物検査 | 検出なし | git archive の tar.gz と zip（各 332 件）で check-artifact.sh が 0 件。.gitignore と .env.example は .gitattributes の export-ignore により不在。記録コミット ead53de の tar.gz と zip でも再実行し、検出なし（第 8 節） |
| G: 完全性確認 | 検出なし | タグ作成後に実施（第 8 節）。E は未実施のまま |

対象外: なし（工程 E は Web アプリのため適用）。対象なし: なし（工程 B は依存を持つため適用）。

## 4. 継承の基準

継承した工程はありません（初回・フルモード）。

## 5. 検出事項の根拠

検出事項はありません。

確認内容（指摘ではない）:
- D の読解は次の範囲。動的に組み立てる SQL は `src/app/adapters/d1/dashboard.ts`、`src/app/adapters/d1/lead-registry.ts`、`src/app/jobs/runner.ts`、`src/app/adapters/d1/metrics.ts` を読み、連結される断片が定数か `?` の並びで、利用者入力は束縛されていることを確認（`leads.ts` の草稿用組み立ては検索のみ）。`dangerouslySetInnerHTML` の全箇所は定数 CSS のみ。Cookie は `src/app/auth/cookies.ts` の定義で HttpOnly、Secure、SameSite=Lax（OAuth state Cookie は実測でも一致）。POST 26 件はすべて `isSameOriginRequest`（`src/app/auth/csrf.ts`）に到達（直接、または `lead-flow.ts` の guardRep、`lead-draft.ts` の prepare、`settings.ts` の ownerWrite 経由）。`/logout` はセッションを要さず Cookie を消すだけ。リダイレクトは固定パス、`safeNext`（`src/app/routes/shared.ts`）、検証済みの weekStart のみ。状態変更ルートは session ミドルウェアと所属・ロールの確認を経る。ファイルシステム API、ネイティブコード、メール送信は該当なし。全ファイルを一行ずつ読んだわけではなく、各観点の全箇所を検索して確認した範囲である。
- semgrep の既定 `auto` は metrics が必要で、metrics 無効では実行できず（exit 2、未実施として記録）。名前付きパックに置き換えた。
- 既定タイムアウトでは p/owasp-top-ten が `app-ui/LeadDetail.dc.html` で Timeout を出したため、`--timeout 120` で再実行し、105 ルールを全 201 ファイルで完走（エラー 0 件）。

## 6. 次アクション

未検証で保留を解消するために必要な作業:
1. 工程 E: 検証用環境で E-7（HTTPS と証明書）を確認し、認証後の E-1〜E-6 を動的に確認する。ローカル確認は [REDACTED_URL] のみで、HTTPS の確認にはならない。
2. 工程 G: 記録コミットと注釈付きタグを作成した後、`check-integrity.sh <repo> <tag>` で種別と署名を確認し、成果物のチェックサムを生成する。（第 8 節で実施済み。署名はない。F も ead53de の成果物で再実行済み。）
3. 上記が揃った後、フルモードで本スキルを再実行し、B から G を再集約する。

推奨事項（ゲート判定には影響しない）:
- `.gitleaksignore` の 5 件は、空の ignore ファイルで検査しても検出対象が 0 件のため、現状では抑制の効果がない（陳腐化したエントリ）。うち 3 件は 518241b から到達できないコミット。整理すると抑制の根拠が明確になる。
- 成果物の同梱範囲を定義する許可リストがリポジトリにない（export-ignore の 2 件のみ）。`scripts/dev-seed.sql` などの開発用スクリプトと `docs/releases/` の記録は、README（`npm run dev:seed`）と docs/RELEASING.md（`docs/releases/<version>/` を保存）で意図された内容と確認したため、指摘にはしていない。許可リストを定めるなら、この 2 系統を明示する。
- 証跡は検証作業フォルダ（リポジトリ外の一時領域）にある。残す必要があれば記録フォルダへ退避する。

リリース公開の最終操作は、人間の利用者が行う。

## 7. 実行したコマンドと逸脱

作業場所: 検証作業フォルダ（リポジトリ外の一時領域。`src` は `git archive 518241b` の展開、`out` は各ログ）。対象リポジトリでは読み取りのみ。

| 工程 | 実行したコマンド（要旨） |
|---|---|
| 共通 | `git rev-parse 518241b`、`git status --porcelain`（0 件）、`git tag -l`（空）、`git ls-remote origin refs/heads/main`、`git ls-remote --tags origin`（空）、`git archive 518241b`（tar.gz と zip） |
| B | `npm sbom --package-lock-only --sbom-format=cyclonedx`（src で実行）、`bash <skill>/scripts/check-dependency.sh <src>`（exit 0）、`npm audit --package-lock-only --json`（0 件）、陽性対照として lodash 4.17.15 の lock を別ディレクトリに作り `osv-scanner scan --recursive`（exit 1） |
| C | `bash <skill>/scripts/check-secrets.sh <repo>`（基準リビジョンなし、全履歴。exit 0）、`gitleaks detect --source <repo> --gitleaks-ignore-path <空ファイル> --redact --report-format json`（0 件）、`gitleaks detect --no-git --source <src> --redact`（0 件）、陽性対照（合成のテスト用フィクスチャ、別リポジトリ）で検出を確認 |
| D | `SEMGREP_SEND_METRICS=off SEMGREP_CONFIG=p/owasp-top-ten bash <skill>/scripts/check-sast.sh <src>`（exit 0）、`SEMGREP_CONFIG=p/typescript`（exit 0）、`semgrep scan --metrics=off --timeout 120 --json --config <pack> <src>`（カバレッジ確認）、`SEMGREP_CONFIG=p/github-actions bash <skill>/scripts/check-sast.sh <src>/.github`（exit 0）。`auto` は metrics 無効で実行不可（exit 2） |
| E | ローカル本番モード: `node node_modules/wrangler/bin/wrangler.js dev --config wrangler.toml --local --ip 127.0.0.1 --port 18795`（App）、`wrangler.admin.toml` で `--port 18796`（Admin）。`--var` で localhost 専用のダミー値を渡した（SITE_BASE_URL は予約ドメイン example.invalid、GOOGLE_CLIENT_ID・GOOGLE_CLIENT_SECRET・CF_ACCESS_AUD・CF_ACCESS_TEAM_DOMAIN は検証用の文字列、SESSION_SECRET はその場で生成し出力していない）。確認は `curl` で 127.0.0.1 のみ: `/login`、`/auth/google`（303 の応答ヘッダのみ。Google へは追従せず）、`/.git/config`、`/.env`、`/package.json`、`/wrangler.toml`、`/scripts/dev-seed.sql`、パストラバーサル、NUL バイト、Admin の `/stops`（JWT なし・不正 JWT） |
| F | `bash <skill>/scripts/check-artifact.sh <tar.gz>`（exit 0）、同 `<zip>`（exit 0）。内容物の内部 URL・メール・絶対パス・個人名の検索（値は出力せず分類のみ） |
| G | 未実施（タグ作成後に実施） |

逸脱と判断の記録:
- E: `scripts/check-web.sh` は https の URL のみ受け付け、ローカルの http では「検出あり」と誤判定するため使用せず、`curl` で同等の確認を行った。
- E: 最初の試行で `npx wrangler` が未ロックの [REDACTED_EMAIL] を取得して起動した。この試行は PID を確認して停止し、結果は採用していない。以降の E の結果はすべて、package-lock.json と一致する wrangler 4.173.0（hono 5.0.1 と併せて確認）から得た。node_modules は既存のものを作業コピーへ複製した（再インストールなし）。
- D: semgrep の `auto` の代わりに名前付きパックを使用。
- フルモードは前回フル合格タグが存在しないことによる判定ロジックの結果。

## 8. 追記（記録コミットとタグ作成後）

- 記録コミット: ead53de（docs/ のみの変更。候補 518241b との差分は docs/releases/01.01.00/ の 7 ファイル）。
- タグ: v01.01.00 は注釈付きタグで、ead53de を指す（remote で ^{} を確認）。タグへの署名はない（推奨事項として記録）。
- 工程 F（再実行）: ead53de の tar.gz と zip に対して check-artifact.sh を実行し、いずれも検出なし（終了コード 0）。
- 工程 G: check-integrity.sh をタグ v01.01.00 に対して実行。注釈付きタグであることを確認。検出なし（終了コード 0）。
- 成果物の SHA-256（ead53de 以降に変更なし）:

| ファイル | SHA-256 |
|---|---|
| code-review.md | a5e6dda1f8362ccf3285765e8c61c7affc99a673b063eb51219fa8d6ce3231ee |
| audit.md | 99509c832be01ad3b72d17050cf343369f2206554c49ecc12e13c7a3bcd3a2ff |
| report-01.01.00.pdf | 4b928fa867af1520926349215ff8db795879522d0a070365971cc0e67c460560 |
| release-notes.md | e43275c9c819e725d71b260b6388928908d558e9fe2d1432e870172da202b40c |

- security-gate.md 自身の SHA-256 は、この節を含む最終版で計算し、GitHub Release の本文に載せる（このファイルの中には載せない。自己参照になるため）。
- 判定: 工程 E（E-7 と認証後の動的確認）が未実施のため、ゲート判定は「未検証で保留」のまま。リリースの判断はオーナーが承認記録（approvals.md）で行う。
- 逸脱: check-artifact.sh に Windows の絶対パス（C:）を渡すと、tar が「C:」をリモートホストとして解釈して失敗した（終了コード 2）。相対パスに変えて再実行した。

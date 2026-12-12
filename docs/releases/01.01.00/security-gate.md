# リリース前セキュリティ検証レポート

本レポートは release-security-gate スキルによる検証結果です。記載形式は `references/report-format.md` の定義に従います。

## 1. ゲート判定

| 項目 | 内容 |
|---|---|
| 対象リポジトリ | rictaworks/shop-prospect-diagnosis |
| 対象タグ / リビジョン | `origin/main` 22b07c528c2ed51a5ed88a3f2634eb707445f6f3（リリース予定 v01.01.00。タグは未作成） |
| 対象種別 | Web アプリ / API（Cloudflare Workers: App Worker・管理画面 Worker・静的サイト Worker） |
| 検証日時 | 2026-12-13 01:49〜02:02 JST |
| ゲート判定 | 未検証で保留 |

判定理由: 「検出あり」の工程はありません。工程 E・F・G に「未実施」が残るため、判定規則の優先順位 2 により「未検証で保留」です。

- 工程 E: 観点 E-7（HTTPS 利用と証明書）を確認できる https の配備がなく、未確認のまま残っています。
- 工程 F: Release に添付する audit.md・security-gate.md・PDF の最終版が、まだ作成されていません。
- 工程 G: タグ v01.01.00 がまだ存在しません。

本レポートは、以前の実行（e1fc728、8077bff、0e5190d）の結果を継承していません。検出なしとした項目は、すべて今回実行し、証跡ファイルを保存したものに限ります。証跡ファイルのパスは、検証作業フォルダ（リポジトリ外）からの相対パスで示します。リポジトリ内のファイルはリポジトリ相対パスで示します。

候補について: 依頼時点の main は 1c2cefc でしたが、`git fetch` 後の `origin/main` は 22b07c5 でした。1c2cefc から 22b07c5 への差分は 1 コミットで、変更は `docs/releases/01.01.00/` の code-review.md・release-notes.md・user-test.md の 3 ファイルだけです（`evidence/A-scope.txt`）。スキルの規定（`git fetch` 後の `origin/main`）に従い、22b07c5 を候補としました。

## 2. 適用リリースモード

| 適用モード | 前回フル合格タグ | 判定根拠 |
|---|---|---|
| フル | なし（初回） | 条件 1（前回フル合格の不在）に該当: 公開済みのリリース・タグなし（`evidence/A-scope.txt`、`evidence/A-releases.txt`）。以前の実行はいずれも合格ではない。条件 2〜5 は、条件 1 によりフルモードが確定するため判定に用いていない |

## 3. 工程別状態一覧

| 工程 | 状態 | 備考 |
|---|---|---|
| A: スコープ確定 | 検出なし | 候補 22b07c5（`git fetch` 後の `origin/main`。ローカル main と一致、作業ツリーに変更なし）。公開リポジトリ、実行アカウントの権限は ADMIN。タグ・リリースなし。対象種別は Web アプリ / API と確定 |
| B: 依存脆弱性検査 | 検出なし | npm のみ（`package-lock.json`）。243 パッケージ（直接 9、実行時依存は hono のみ）。osv-scanner 2.7.0（`check-dependency.sh` 経由、終了コード 0）と npm audit（全深刻度 0 件）。SBOM は CycloneDX 1.5、243 コンポーネント |
| C: 機微情報混入検査 | 検出なし | gitleaks 8.30.1。候補の履歴（ツールの表示は 90 commits scanned）、全 ref（184 commits scanned）、候補のツリー、いずれも 0 件。`.gitleaksignore` を使わない走査でも 0 件 |
| D: 静的検査 SAST | 検出なし | semgrep 1.188.0（`--config auto`。表示は「Ran 261 rules on 199 files: 6 findings」）。6 件は IPA 第 3 章の項目外または誤検知（第 7 節）。第 3 章 3.1〜3.11 を読解で確認し、指摘なし |
| E: Web 動的観点確認 | 未実施 | ローカル開発サーバー（本番モード）で E-1〜E-6・E-8〜E-10 を確認し、指摘なし。E-7（HTTPS と証明書）は確認できる https の配備がなく未確認。所有者による対象外の承認もない |
| F: 成果物同梱物検査 | 未実施 | 候補のソースアーカイブ（tar.gz・zip）と `docs/releases/01.01.00/` の既存 7 ファイルを検査。禁止パターンの同梱なし。ただし、添付予定の audit.md・security-gate.md・PDF は差し替え前で、最終版がまだない |
| G: 完全性確認 | 未実施 | タグ v01.01.00 が存在しないため、`check-integrity.sh` は終了コード 2（未実施）。候補の資料の SHA-256 を記録し、ソースアーカイブを再生成してハッシュの一致を確認した |

## 4. 継承の基準

継承した工程はありません（初回・フルモード）。

## 5. 検出事項の根拠

検出事項はありません。

## 6. 次アクション

- 工程 E（未実施。観点 E-7）: この OSS は各運用者が自分の環境へ配備し、Release を公開しても何も配備されません（`docs/RELEASING.md`）。そのため、検証できる https の配備がありません。スキルの規則では、「対象外」は対象種別が Web でない場合だけです。未確認の観点が残る限り、工程 E は「未実施」になります。次のどちらかを、人間の利用者が決めてください。(a) 保守者自身の配備があれば、所有者の了解のうえで `check-web.sh <https URL>` を実行し、ブラウザで証明書を受動的に確認する。(b) 本リリースのゲートで E-7 をどう扱うかを決め、その判断を承認記録（`docs/releases/01.01.00/approvals.md`）に残す。(b) の場合も、スキルの規則上、工程 E の状態は「未実施」のままです。
- 工程 F（未実施）: 本実行の結果で audit.md・security-gate.md・PDF を差し替え、docs だけのコミットを作った後に、次を確認してください。Release に添付する全ファイル（release-notes.md、code-review.md、audit.md、security-gate.md、PDF）とタグのコミットのソースアーカイブを列挙し、第 7 節の工程 F と同じ観点で再検査する。とくに、現行の audit.md 6 行目には、作業環境のディレクトリの絶対パス（個人名は含まない汎用のパス）があります。差し替え後のファイルに残っていないことを確認してください。
- 工程 G（未実施）: 注釈付きタグ v01.01.00 を作成した後に、次を確認してください。`check-integrity.sh <リポジトリ> v01.01.00` を実行する。タグが注釈付きであることを確認する。`git diff --name-only 22b07c5 v01.01.00` で、タグの指すコミットと 22b07c5 の差分が `docs/` 配下だけであることを確認する。添付ファイルの SHA-256 一覧を Release に掲載する計画を確認する。
- 推奨事項（ゲート判定には影響しない）: `.github/workflows/ci.yml` のアクションをコミット SHA で固定する（semgrep の 5 件）。タグの差し替えを防ぐルールセットを検討する（現在ルールセットなし）。コミット・タグ署名、Artifact Attestations は未導入。`src/app/routes/auth.ts` 109 行目の OAuth コールバック失敗時のログ理由を、例外メッセージではなく固定コードにする。チェックサムの公開手順を `docs/RELEASING.md` に追記する。
- 上記を実施した後、フルモードで本スキルを再実行し、工程 B〜G を再検証してください。

判定が「合格」以外のため、リリース公開へ進める根拠は記載しません。リリース公開の最終操作は、合格時も人間の利用者が行います。

## 7. 工程別の実施内容と証跡

### 工程 A（スコープ確定）

- `git fetch --prune --tags` の後、`origin/main` = ローカル main = HEAD = 22b07c5。作業ツリーに変更はない。全履歴は 95 コミット（うちマージ 2）。ローカル・リモートともにタグなし（`evidence/A-scope.txt`）。
- `gh release list` は空（`evidence/A-releases.txt`）。公開リポジトリで、実行アカウントの権限は ADMIN、既定ブランチは main（`evidence/A-repo.json`）。
- 対象種別: `wrangler.toml`（App Worker、Hono の JSX サーバー描画、D1、Cron）、`wrangler.admin.toml`（管理画面 Worker、Cloudflare Access）、`wrangler.site.toml`（静的サイト、Workers Static Assets）から、Web アプリ / API と確定した。
- 実施上の注記: `--prune` により、GitHub 側ですでに削除済みのブランチ 26 本の、ローカルの追跡参照（`origin/claude/issue-*`）が除かれた。GitHub 上のブランチと、main の履歴は変わっていない（`evidence/A-scope.txt`）。

### 工程 B（依存脆弱性検査）

- 対象: 候補を `git archive` で展開したツリー。マニフェストは `package.json` と `package-lock.json` だけ（`evidence/B/manifests.txt`）。Dockerfile・他のエコシステムはない。
- `check-dependency.sh`（osv-scanner 2.7.0、`scan --recursive`）: 243 パッケージを走査し「No issues found」、終了コード 0（`evidence/B/check-dependency.log`、`evidence/B/osv-version.txt`）。2026-12-13 01:50 JST に、オンラインの OSV に照合。
- `npm audit --package-lock-only --json`（npm 11.19.1）: info・low・moderate・high・critical がすべて 0（`evidence/B/npm-audit.json`、`evidence/B/summary.txt`）。
- SBOM: `npm sbom --sbom-format cyclonedx`。CycloneDX 1.5、243 コンポーネント（`evidence/B/sbom-cyclonedx.json`）。ロックファイルの 243 パッケージと一致。
- 依存階層: 直接依存 9（実行時は hono 5.0.1 だけ、ほかは開発時依存）。ロックファイル上の推移的依存を含む 243 パッケージのうち、dev 以外は hono だけ（`evidence/B/npm-ls-depth0.txt`、`evidence/B/npm-ls-prod.txt`、全ツリーは `evidence/B/npm-ls-all.txt`、`npm ls` の終了コード 0）。
- 補足: Dependabot alerts はこのリポジトリで無効（API が 403。`evidence/B/dependabot-open.json`）。判定には用いていない。

### 工程 C（機微情報混入検査）

| 走査 | 範囲 | 結果 | 証跡 |
|---|---|---|---|
| `check-secrets.sh`（gitleaks detect） | リポジトリの全 ref | 184 commits scanned、no leaks found、終了コード 0 | `evidence/C/check-secrets-all-refs.log` |
| gitleaks git `--log-opts=<候補>` | 候補から到達できる履歴 | 90 commits scanned、no leaks found | `evidence/C/gitleaks-history-candidate.log` |
| gitleaks git `--log-opts=--all`、空の ignore ファイル | 全 ref、`.gitleaksignore` なし | 184 commits scanned、no leaks found | `evidence/C/gitleaks-all-noignore.log` |
| gitleaks dir | 候補のツリー（`.gitleaksignore` あり / なし） | no leaks found | `evidence/C/gitleaks-tree.log`、`evidence/C/gitleaks-tree-noignore.log` |

- `git rev-list --count` は候補 95、全 ref 217（`evidence/C/commit-count.txt`）。gitleaks の表示する走査コミット数（90・184）とは一致しない。上の表には、ツールの表示した数をそのまま記載した。
- `.gitleaksignore` は 5 行。いずれも `test/` 配下のテスト用ダミー値で、規則は generic-api-key（`evidence/C/gitleaksignore-summary.txt`）。ignore を使わない走査でも 0 件だった。
- 履歴に追加されたパスのうち、環境設定・鍵の名前に当たるものは `.env.example` だけ。中身は `APP_ENV` の 1 行だけ。ツリーに秘密鍵の見出しはない（`evidence/C/path-pattern-check.txt`）。

### 工程 D（静的検査 SAST）

- `check-sast.sh`（semgrep 1.188.0、`--config auto`）は、指摘ありの終了コード 1 を返した（`evidence/D/check-sast.log`）。同じ設定の JSON 出力は「Ran 261 rules on 199 files: 6 findings」、エラー 0（`evidence/D/semgrep-auto.json`、`evidence/D/semgrep-summary.txt`）。
- 6 件の評価:
  - github-actions-mutable-action-tag 5 件（`.github/workflows/ci.yml` 20・21・45・46・58 行目）: アクションをタグで参照している。サプライチェーンの強化項目で、IPA 第 3 章の項目外。推奨事項として記録した。
  - detect-non-literal-regexp 1 件（`src/app/adapters/gemini.ts` 210 行目）: パターンはリポジトリの `config/gemini.json` の固定値で、リクエスト入力は届かない。誤検知。
- IPA 第 3 章の読解（`evidence/D/reading-review.md`、`evidence/D/reading-grep.txt`）:

| 項目 | 結果 | 根拠の箇所 |
|---|---|---|
| 3.1 SQL インジェクション | 指摘なし | D1 の全クエリが `prepare().bind()`。動的な断片（`src/app/adapters/d1/dashboard.ts`、`lead-registry.ts`、`src/app/jobs/runner.ts`）は固定文字列だけで、値はバインド。検索は `instr()` |
| 3.2 OS コマンド | 該当箇所なし | 外部コマンドの起動なし（Workers） |
| 3.3 パス名 | 該当箇所なし | ファイルシステムへのアクセスなし |
| 3.4 セッション管理 | 指摘なし | `crypto.getRandomValues`、ログインごとの sid 再発行、HMAC 署名と期限、ログアウト時のサーバー側失効（`src/app/auth/session.ts`、`src/app/routes/auth.ts`）、`__Host-`・HttpOnly・Secure・SameSite=Lax（`src/app/auth/cookies.ts`）、state・nonce・PKCE |
| 3.5 XSS | 指摘なし | JSX の自動エスケープ。`raw()` は DOCTYPE の固定文字列だけ。`dangerouslySetInnerHTML` は nonce 付きの固定スタイルだけ。nonce 付きの CSP |
| 3.6 CSRF | 指摘なし | 状態を変える全 POST で Origin を照合（直接、または `lead-flow.ts` の guardRep・`lead-draft.ts` の prepare・`settings.ts` の ownerWrite 経由）。opt-out の POST は認証なしのトークン方式で、Turnstile が失敗時に拒否 |
| 3.7 HTTP ヘッダ | 指摘なし | Hono の API だけを使う。リダイレクト先は固定パスか ID。`next` は `safeNext`（`src/app/routes/shared.ts` 103 行目）で検証 |
| 3.8 メールヘッダ | 該当箇所なし | メール送信なし |
| 3.9 クリックジャッキング | 指摘なし | 3 つの Worker とも frame-ancestors 'none'。管理画面 Worker と静的サイトは X-Frame-Options DENY |
| 3.10 バッファオーバーフロー | 該当箇所なし | TypeScript だけ。ネイティブコードなし |
| 3.11 アクセス制御 | 指摘なし | セッションガード、`resolveAccess`（`src/app/routes/lead-detail.ts` 111 行目）による所属・担当の確認、Owner 限定の書き込み、管理画面 Worker の Access JWT 検証 |

- 観察（IPA 第 3 章の指摘ではない）: `src/app/routes/auth.ts` 109 行目は、OAuth の失敗理由として例外メッセージをログに出す。

### 工程 E（Web 動的観点確認）

- 環境: 候補のツリーのコピーに、ロックファイルと一致する既存の node_modules を複写し（インストール・ダウンロードはしていない）、wrangler 4.173.0 で起動した。D1 は検証作業フォルダ内の `--persist-to` に作り、migration 0001〜0012 と開発用の初期データを適用した（`evidence/E/migrate.log`、`evidence/E/seed.log`）。秘密値はすべて起動ごとに生成した使い捨ての値。wrangler のログに出た値は伏せ字にした。
- 起動と停止: 自分で起動したプロセスだけを、プロセス ID 指定の `taskkill /T` で子プロセスごと停止した（`evidence/E/pids.log`）。終了後、ポート 8791〜8794 の待ち受けはない（`evidence/E/ports-final.txt`）。
- App Worker（`APP_ENV=production`、ローカル HTTPS、ポート 8791）: `evidence/E/app-check.json`、`evidence/E/app-check-summary.txt`、`evidence/E/app-db-after.json`。
  - 42 応答のすべてに、Strict-Transport-Security（max-age=15552000; includeSubDomains）、Content-Security-Policy（frame-ancestors 'none'）、X-Content-Type-Options、X-Frame-Options（SAMEORIGIN）が付いていた。Server・X-Powered-By ヘッダはなかった。
  - サインアウトと古い Cookie の再送: Origin のない POST /logout と別 Origin の POST /logout は 403 で、セッションは有効のままだった。同一 Origin の POST /logout は 303 で `/login` へ移り、Cookie を Max-Age=0 で消去した。古い Cookie を再送すると、GET 7 ページはすべて 303 で `/login` へ移った。POST /workspaces も 303 で `/login` へ移り、データベースに、目印の名前のワークスペースは作られなかった（0 件）。`revoked_sessions` は 1 件。同じユーザーの別セッションは 200 のままだった。改ざんした Cookie、期限切れの Cookie、別の鍵で署名した Cookie も、303 で `/login` へ移った。
  - マークアップを含むパラメータ: opt-out の `token`（GET。属性を抜ける形も含む）、opt-out の POST、`/invite/<token>`（2 形）、`/login?next=`（`javascript:` を含む）。どれもマークアップがエスケープされずに返ることはなかった。opt-out の POST は、Turnstile の失敗で 403 になった。
  - 不明なパス: `/nope`、`/.env`、`/.git/config`、`/wrangler.toml`、`/.dev.vars`、`/package.json`、`/src/...`、`/admin`、エンコードしたトラバーサル。すべて 404 の汎用ページで、スタックトレースはなかった。サインインした Rep が、所属しないワークスペースを開くと 404 だった。
- 管理画面 Worker（ポート 8793。`APP_ENV=production` と使い捨ての Access 設定。チームドメインは予約済みの .test 名で、外部へは通信しない）: `evidence/E/admin-check.json`。
  - 応答 17 件。トークンなし: GET 4 パス（`/stops`、`/incidents`、`/nope`、`/.env`）と POST /stops は、すべて 401 `access_token_missing`。
  - 偽造トークン: `alg: none`、HS256、形式不正、2 セグメントは 403 `access_token_invalid`。RS256 にランダムな署名を付けたものは、証明書を取得できず 503 `access_certs_unavailable`（失敗時に拒否する動作）。どの応答にもデータは含まれていなかった。この環境では証明書の取得先がないため、RS256 の署名検証そのものは動的には確認していない（読解は工程 D の 3.11）。
  - すべての応答に、HSTS（max-age=31536000）、CSP（frame-ancestors 'none'）、nosniff、X-Frame-Options DENY が付いていた。開発モードの 200（`/stops`）と 404 でも同じだった。
- 静的サイト Worker（候補から `scripts/build-site.mjs` で作った 17 ファイル。ポート 8791）: `evidence/E/site-check.json`、`evidence/E/site-check2.json`、`evidence/E/site-build-files.txt`。
  - 末尾スラッシュ付きのベース URL は 200。末尾スラッシュなしは 307 で、スラッシュ付きへ移った（クエリは保持）。`index.html`、`manual` も 307。ベース配下の応答 17 件のすべてに、4 つのセキュリティヘッダが 1 回ずつ付いていた（ベース外の 3 件は本番では Worker に届かない）。
  - 不明なパス、ディレクトリ（一覧表示なし）、`.env`、`.git/config`、`_headers`、`wrangler.site.toml` は、ベース配下ではすべて 404 で、ヘッダ付きだった。
  - 補足: ベース外の `/_headers` は 404（本文なし、ヘッダなし）。本番の route はベース配下だけを Worker へ送るため、この URL は Worker に届かない。エンコードしたスラッシュ（`..%2f`）を含むパスは 307 になり、同一オリジンのベース外のパスへ移る。リダイレクト先は、すべて同一オリジンだった（`evidence/E/site-check2.json`）。
- `check-web.sh` は実行していない。対象は https の URL ですが、検証できる https の配備がないためです。ヘッダの確認は、上のスクリプトで全応答に対して行った。
- 観点別の状況: E-1（3.1 の読解とマークアップ入力）、E-2、E-3、E-4、E-5（パスワードなし。Google OAuth に委ねる。本番モードでは開発用の自動ログインが効かず、未サインインは 303）、E-6、E-8、E-9、E-10 は、確認して指摘なし。E-7 は未確認。

### 工程 F（成果物同梱物検査）

- ソースアーカイブ: 候補から `git archive` で tar.gz と zip を作った。399 エントリ（追跡ファイル 325 とディレクトリ）。tar と zip の一覧は一致した（`evidence/F/source-tar-list.txt`、`evidence/F/tar-zip-compare.txt`）。`check-artifact.sh` は両方とも終了コード 0。システム設定の改行変換を切った（`core.autocrlf=false`）アーカイブも、同じ結果だった（`evidence/F/check-artifact-*.log`、`evidence/F/lf-list-compare.txt`）。
- 内容の走査（`evidence/F/source-content-scan.json`）: プライベート IP・`*.workers.dev`・ユーザー名を含むホームディレクトリは見つからなかった。メールアドレスは、プロジェクトの連絡先ドメインと、テスト用の例示ドメインだけだった。ローカルの絶対パスは 1 件だけで、`docs/releases/01.01.00/audit.md` 6 行目（差し替え予定のファイル。汎用のディレクトリ名で、個人名は含まない）。
- 許可リスト: `.gitattributes` の export-ignore も、npm の `files` もない（`private: true`）。そのため、拒否リストの観点だけで判定した。ソースアーカイブには `test/`・`scripts/`（開発用の初期データを含む）・`.github/` が入っているが、公開リポジトリの全体を配布するソースアーカイブとして意図したものと判断した。
- 添付ファイル（`docs/releases/01.01.00/` の 7 ファイル、`evidence/F/attachments-content-scan.json`）:
  - release-notes.md、code-review.md、user-test.md、approvals.md: ローカルパス・個人名を含むメールアドレスなし。
  - report-01.01.00.pdf: e1fc728 時点の旧版。メタデータは Author・Creator が anonymous、Producer は ReportLab。URI・JavaScript・埋め込みファイル・起動アクションなし（`evidence/F/report-pdf-objects.txt`、`evidence/F/report-pdf-text.txt`）。
  - audit.md・security-gate.md・PDF は、本実行の出力で差し替える予定の旧版で、最終版がまだない。このため、工程 F は「未実施」。

### 工程 G（完全性確認）

- `check-integrity.sh <リポジトリ> v01.01.00`: 「指定されたタグが存在しません」、終了コード 2（`evidence/G/check-integrity.log`）。ローカル・リモートともにタグなし（`evidence/G/tag-and-commit.txt`）。
- 候補コミットに署名はない（`%G?` = N）。リポジトリのルールセットはない（`evidence/G/rulesets.json`）。ワークフローに attestation・cosign・provenance の設定はない。
- SHA-256（改行変換なし、`core.autocrlf=false`。`evidence/G/SHA256SUMS.candidate-lf.txt`）:

| ファイル | SHA-256 |
|---|---|
| `source-22b07c528c2ed51a5ed88a3f2634eb707445f6f3.tar.gz`（`git archive`、接頭辞 `shop-prospect-diagnosis-<候補>/`） | 9f260e086f1c64b98f82a770ac11b25c228f1477e11d9d2520de166d4c1985d9 |
| `source-22b07c528c2ed51a5ed88a3f2634eb707445f6f3.zip`（同上） | 7592a3f7f02e3b138188089b013599b62b4173bbfa041fd97c0f3b1e21cb8599 |
| approvals.md | 0e7561c9c172e13b10af6aad81bcb2d043d7c35b27f7854228f1aadd0a04725f |
| audit.md（旧版） | dce401c69dab422a28d623c010d686f795e1810cd00c24920099ad4c5ef882c5 |
| code-review.md | a9818ff6439c83126e4a43fcc13ae460d7bfe5e773320d1ca2aa63c284d32bc6 |
| release-notes.md | 909447b98f33d578ba0c7fd455f8e261004295992b188a27dced31156b84e938 |
| report-01.01.00.pdf（旧版） | 5b4eedad5a9756ae386311e41e172f0884090953381adc66bebba3f6d3607fe8 |
| security-gate.md（旧版） | 0eabeab16173e2619efa545aff81a58064f6eab9b8c1cff787eaf1e5dc2bb07c |
| user-test.md | b524d203140b6c2cfe4920d2a6e1cad9e0c64907e813faaa02afd6a1cfca7565 |

- 再現性: 同じコマンドでアーカイブを再生成し、ハッシュが一致した（`evidence/G/regen-compare-lf.txt`）。この PC のシステム設定は `core.autocrlf=true` です。最初に作ったアーカイブはテキストが CRLF に変わっていたため、ハッシュが異なる（`evidence/G/SHA256SUMS.candidate.txt`）。改行を除いた内容は、Git の blob と一致した（`evidence/G/eol-check.txt`）。GitHub がタグから自動生成するアーカイブとの一致は、タグがないため確認していない。添付ファイルの blob ID は `evidence/G/attachment-blob-ids.txt`。
- チェックサムの公開: `docs/RELEASING.md` に、チェックサム一覧を公開する手順の記載はない（推奨事項）。

## 8. 実行上の注記

- スキルの補助スクリプトのログの時刻は、「JST」と表示されているが、この環境（Git Bash）では UTC の値だった（`TZ=Asia/Tokyo` が効かない）。本レポートの日時は、Python で求めた JST で記載した。
- 依頼にあった「Verification performed」表の更新と、audit.md・security-gate.md・PDF の差し替えは、本実行の範囲外です（判定では差し替え前として扱った）。

## 9. 反証確認

本節は、本レポートの公開用写しを作る際に、別の確認者が各工程の主張と証跡を git・gh・コードで照合した結果である。ゲート判定（未検証で保留）と各工程の状態は変更していない。証跡ファイルは検証作業フォルダ（リポジトリ外）にあり、公開物には含まれない。

照合して一致したもの:

- 候補 22b07c5 は、照合時点でもローカル main・origin/main・GitHub 上の main と一致した。リリース監査も同じ候補を対象としている。
- 本文の数値（コミット 95・マージ 2・全 ref 217、パッケージ 243・SBOM 243、semgrep「Ran 261 rules on 199 files: 6 findings」と 6 件の位置、gitleaks 184・90、App Worker の応答 42 件と 36 項目の確認、管理画面 Worker の応答 17 件、静的サイトのベース配下の応答 17 件、アーカイブ 399 エントリ（ディレクトリ 74・ファイル 325））は、証跡と一致した。
- 添付予定 7 ファイルの SHA-256 は、候補コミットの blob から再計算した値と一致した。`core.autocrlf=false` で作り直したソースアーカイブ（tar.gz・zip）の SHA-256 も、本文の値と一致した。
- semgrep の detect-non-literal-regexp は、パターンが `config/gemini.json` の固定値から来ることをコードで確認した（誤検知の判断は妥当）。`src/app/routes/auth.ts` 109 行目は、例外メッセージを失敗理由として渡している。
- wrangler のサーバーログ中の秘密値は伏せ字になっていた。照合時点で、ポート 8790〜8794 に待ち受けはなかった。

誤りまたは証跡の不足:

- 工程 C の「`.env.example` の中身は `APP_ENV` の 1 行だけ」は、保存した証跡（`evidence/C/path-pattern-check.txt`）にファイルの中身が含まれず、証跡がない。git で確認すると、中身はコメント 2 行と設定 1 行（`APP_ENV`）で、設定の行は 1 行だけである。
- 工程 G の「ワークフローに attestation・cosign・provenance の設定はない」は、保存した証跡がない。照合では、候補の `.github/` に該当する語は見つからなかった。
- 工程 F の「メールアドレスは、プロジェクトの連絡先ドメインと、テスト用の例示ドメインだけ」は正確ではない。走査結果（`evidence/F/source-content-scan.json`）には、テストのリテラル `a@b.com`（`test/core/url.test.ts` 80 行目）の `b.com` も含まれる。これは予約済みの例示ドメインではないが、URL 正規化が mailto を拒否することを確かめる値で、個人情報ではない。
- 工程 E の静的サイトの確認スクリプトは、2 項目を不合格と記録していた（`/_headers` がベース外でヘッダなし、`..%2f_headers` が期待した 404 ではなく 307）。本文は両者を補足として説明し、指摘なしと判断しているが、スクリプト上は不合格だったことを明記していない。判断の根拠（本番の route はベース配下だけを Worker へ送る、リダイレクト先は同一オリジン）は妥当である。
- 工程 E の `/invite/<token>` の 2 件は、どちらも 404（招待が見つからない）だった。有効な招待トークンの画面にマークアップが反映されるかは、この確認では試されていない。
- 工程 B の `npm ls` は、展開した候補ではなく作業用クローンで実行されている。ロックファイルが同一であることは `evidence/B/summary.txt` に記録されている。
- 推奨事項のうち、アクションのコミット SHA 固定と OAuth 失敗ログの固定コード化は、すでに Issue #137 と #136 として登録され、リリースノート案の既知の不具合に載っている。本文はこのことに触れていない。
- 工程 G の SHA-256 の表のうち、`approvals.md`・`code-review.md`・`release-notes.md` の値は、候補 22b07c5 の時点のものである。その後の記録の更新で内容が変わったため、Release に添付するファイルの値とは一致しない。添付時に取り直すこと。

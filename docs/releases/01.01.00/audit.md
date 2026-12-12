# リリース検証報告書

## 1. ヘッダ

| 項目 | 値 |
|---|---|
| 対象リポジトリ | shop-prospect-diagnosis（GitHub 公開リポジトリ、既定ブランチ main） |
| リリース候補 | 22b07c528c2ed51a5ed88a3f2634eb707445f6f3（origin/main の先頭、予定版 01.01.00） |
| 比較基準 | 4ea7925d280df3411586ce2d98681d85ff3681e0（リポジトリの初期コミット） |
| 監査モード | フル監査（公開済みリリース・タグが存在しない初回リリース） |
| 監査範囲 | 全要点（R1〜R8） |
| 実行モード | フル（gh CLI と GITHUB_TOKEN の双方が利用可能。GITHUB_TOKEN は証拠収集のプロセスにのみ設定し、値は出力・記録していない） |
| レジストリ版 | 1.0.0 |
| 実行日時 | 2026-12-13 01:49（JST） |
| スキルバージョン | 01.02.00 |

適用した既定値・解釈（SR-8）:

- リリース候補は、`git fetch` 後の origin/main の先頭（22b07c5）とした。作業依頼時点の main は 1c2cefc であったが、その後に 22b07c5（docs/releases/01.01.00/ の 3 ファイルのみを変更するコミット）が追加されていた（証拠 E-SUP-14）。
- 比較基準は、公開済みタグが無いため初期コミットとした（`collection.git.base.initial_commit: true`）。
- 証拠収集の結果、`release_notes` と `attachments` の 2 区分は `not_published`（GitHub Release が未公開）として欠損した。本報告書では「リリースノート案」を、候補コミット E-COMMIT-EC32D00F568543BB のツリーに含まれる `docs/releases/01.01.00/release-notes.md` と解釈して判定に用いた。添付物は未公開のため、添付物の実体を要する基準は判定不能とした。
- `scripts/collect_evidence` が収集しない種別（CI 実行の結論、依存関係一覧、脆弱性情報、秘密情報の走査結果、Issue の状態等）は、Phase 2 で読み取り専用のコマンドにより補助的に収集し、`E-SUP-*` の識別子を付けて証拠集合に加えた（6 章）。各補助証拠は監査作業記録（リポジトリ外の `audit-evidence/`）に保存した。
- 作業ツリーに未コミット変更は無い（`collection.git.uncommitted_changes: false`）。
- 保存先は依頼者が指定したパス（リポジトリ外）である。

本監査で扱いを保留とした記録（依頼条件による）:

- `docs/releases/01.01.00/audit.md`、`security-gate.md`、`report-01.01.00.pdf` は e1fc728 を対象とした旧版であり、本監査とセキュリティゲートの出力および新しい PDF で差し替える予定である。`approvals.md` の「Verification performed」表も同じ docs のみのコミットで更新する予定である。これらは「未完了（予定）」として扱い、不適合とはしていない。

## 2. 検証結論

**検証結論: 条件付合格**

要旨: Blocker 0 件、Major 0 件、Minor 1 件、判定不能 5 件である。候補コミットは main の履歴に実在し、候補コミットに対する CI（test・e2e）は成功している。初期コミットから候補までの 95 コミットはすべて証拠に含まれる。リリースノート案の主張（ライセンス、マイグレーション 0001〜0012、3 つの JSON エンドポイント、既知の不具合 9 件がすべて未解決の Issue であること等）は観測できる事実と一致した。gitleaks による履歴走査と npm audit の結果、秘密情報と既知の脆弱性は検出されなかった。指摘は Minor 1 件で、セキュリティ応答ヘッダー（Strict-Transport-Security を含む）を送る挙動がリリースノート案に記載されていないことである。判定不能は、GitHub Release が未公開で添付物の実体を確認できないこと（R1-03・R2-04・R3-03・R8-03 の添付物部分）と、リリース規程が求める本監査・セキュリティゲート・PDF の記録が候補時点では未完了（予定）であること（R8-02）による。これらを解消するには、記録の差し替え後に、添付物を付けた Release 案に対して添付物の確認を行う必要がある。

## 3. 監査要点別サマリ

| 要点コード | 要点名称 | 適合 | 不適合 | 判定不能 | 対象外 |
|---|---|---|---|---|---|
| R1 | 実在性 | 3 | 0 | 1 | 0 |
| R2 | 網羅性 | 2 | 1 | 1 | 0 |
| R3 | 正確性 | 2 | 0 | 1 | 0 |
| R4 | 帰属の適切性 | 3 | 0 | 0 | 0 |
| R5 | 権利の適切性 | 3 | 0 | 0 | 0 |
| R6 | 評価の妥当性 | 3 | 0 | 0 | 0 |
| R7 | 表示の妥当性 | 3 | 0 | 0 | 0 |
| R8 | 準拠性・安全性 | 2 | 0 | 2 | 0 |
| 計 | | 21 | 1 | 5 | 0 |

フル監査のため、全体基準も全件判定した（対象外 0 件）。

### 3.1 基準ごとの判定

| 基準ID | 判定 | 根拠 | 証拠ID |
|---|---|---|---|
| R1-01 | 適合 | 候補 22b07c5 はコミットとして実在し、origin/main の先頭と一致する | E-COMMIT-EC32D00F568543BB, E-SUP-01 |
| R1-02 | 適合 | リリースノート案の各機能・既知の不具合は、マージ済み PR 76 件または未解決 Issue に対応付く（PR #155 のサインアウト時の失効、PR #147 の OpenAPI、PR #114〜#131 の製品ページ等） | E-COMMIT-EC32D00F568543BB, E-PR-3B982A68DF32E254, E-PR-CDE052C393DBEB89, E-PR-1FCC4445C39C729B, E-SUP-04, E-SUP-05, E-SUP-07 |
| R1-03 | 判定不能 | Release 未公開のため添付物の一覧・チェックサムが取得できない。`verify_artifacts` は `valid: true` だが、照合対象の添付物証拠が 0 件で（`matched: []`）、実体の確認にならない | E-SUP-16 |
| R1-04 | 適合 | 候補コミットに対する CI 実行 48999456650（workflow CI、event push）が実在し、`conclusion: success`、ジョブ test・e2e とも success | E-CI_RUN-BD692F65564D8454, E-SUP-02 |
| R2-01 | 適合 | `git rev-list` の 95 コミットと証拠のコミット 95 件が一致する（欠落 0、余剰 0）。うちマージコミット 2 件 | E-COMMIT-1A2353497D984C6D, E-COMMIT-EC32D00F568543BB, E-SUP-01 |
| R2-02 | 不適合 | マージ済み PR 76 件のうち 74 件はリリースノート案の記載に対応付くが、PR #154（管理画面 Worker の Strict-Transport-Security）と PR #158（末尾スラッシュなし URL のセキュリティヘッダー）は対応する記載が無い（指摘 F-01） | E-PR-FA584832C80EF937, E-PR-2AEAD443566AD59D, E-SUP-05, E-SUP-15 |
| R2-03 | 適合 | 変更ファイル 325 件の領域（src/app、src/admin、site、migrations、SPEC/api、config、README）は、リリースノート案の機能・導入手順の記載範囲に含まれる | E-COMMIT-EC32D00F568543BB, E-SUP-01, E-SUP-06 |
| R2-04 | 判定不能 | 規程（docs/RELEASING.md）は必須添付物 4 種を定めるが、Release 未公開で添付物が存在しない。加えて監査・セキュリティゲートの記録と PDF は差し替え予定である | E-SUP-03, E-SUP-13 |
| R3-01 | 適合 | ライセンス MIT、マイグレーション 0001〜0012、OpenAPI のパス 3 件、`SITE_APP_ORIGIN` がコード・設定に存在しないこと、wrangler.site.toml の route と zone_name、日次 Cron、既知の不具合 9 件がすべて OPEN であることを確認した。未解決 Issue の一覧も同じ 9 件である | E-COMMIT-EC32D00F568543BB, E-CI_RUN-BD692F65564D8454, E-SUP-06, E-SUP-07 |
| R3-02 | 適合 | 版 01.01.00 は規程の初期値と一致し、package.json の version は規程どおり 1.1.0 である。日付 2026-12-13（JST）は候補コミットの日時（2026-12-13 01:45 +09:00）と矛盾しない。タグは未作成（ローカル・リモートとも 0 件） | E-COMMIT-EC32D00F568543BB, E-SUP-01, E-SUP-06 |
| R3-03 | 判定不能 | 添付物が未公開で、名称・形式を実体と照合できない | E-SUP-03, E-SUP-16 |
| R4-01 | 適合 | 比較基準は初期コミット 4ea7925。範囲内のコミットはすべて 01.01.00 の開発履歴で、Revert や cherry-pick の痕跡は無い。未解決の不具合は既知の不具合として次版へ送られている | E-COMMIT-1A2353497D984C6D, E-SUP-01, E-SUP-07 |
| R4-02 | 適合 | 初回リリースであり、リリースノート案の記載はすべて比較基準 4ea7925 以降の差分範囲内の変更である | E-COMMIT-EC32D00F568543BB, E-SUP-05 |
| R4-03 | 適合 | 取り消し・取り込み直しのコミットは無い。PR #130 は claude/issue-125 へマージされたが、そのマージコミット 475530b は main から到達可能で証拠に含まれる | E-COMMIT-2373EA9361566A86, E-PR-D1547069AC9024D9, E-SUP-01, E-SUP-04 |
| R5-01 | 適合 | LICENSE は MIT License、package.json の license は MIT。README と製品ページも MIT と記載する | E-COMMIT-EC32D00F568543BB, E-SUP-06, E-SUP-09 |
| R5-02 | 適合 | package-lock.json（lockfileVersion 3）の 243 件すべてに license がある。実行時依存は hono（MIT）の 1 件のみで、LGPL-3.0-or-later・MPL-2.0 等は開発時依存に限られ、リポジトリに同梱されない。サードパーティのコード・フォントのファイルは同梱されていない（Font Awesome と Google Fonts は外部 URL からの読み込み） | E-SUP-08, E-SUP-09 |
| R5-03 | 適合 | フル監査のため、差分で追加された依存は全依存と同一であり、R5-02 と同じ確認で全件のライセンスが把握されている | E-SUP-08 |
| R6-01 | 適合 | 公開済みの版が無いため、利用者に対する破壊的変更は存在しない。リリース前のコードから導入した運用者向けの注意（migration 0012 の先行適用、SITE_APP_ORIGIN の廃止）は記載されている | E-COMMIT-EC32D00F568543BB, E-PR-3B982A68DF32E254, E-SUP-06 |
| R6-02 | 適合 | docs/RELEASING.md は刻みの意味規則と「The first release is 01.01.00」を定めており、初回リリースの 01.01.00 はこれと一致する | E-COMMIT-EC32D00F568543BB, E-SUP-13 |
| R6-03 | 適合 | 影響範囲は、リリースノート案の既知の不具合・検証の範囲、code-review.md の範囲別の記録、user-test.md の PR #154・#155・#158 の結果、および候補の CI 成功で説明されている | E-CI_RUN-BD692F65564D8454, E-PR-FA584832C80EF937, E-PR-3B982A68DF32E254, E-PR-2AEAD443566AD59D, E-SUP-13 |
| R7-01 | 適合 | 分類（Summary / Features / Installing and migrations / Known issues / Verification）は初回リリースの内容と一致する | E-COMMIT-EC32D00F568543BB, E-SUP-05 |
| R7-02 | 適合 | 公開済みの版に対する破壊的変更は無い。リリース前のデプロイに必要な対応は「Installing and migrations」に明示されている | E-COMMIT-EC32D00F568543BB, E-SUP-06 |
| R7-03 | 適合 | 新規導入時のマイグレーション 0001〜0012、リリース前のコードからの更新時の migration 0012、SITE_BASE_URL、wrangler.site.toml のゾーン変更が記載されている | E-COMMIT-EC32D00F568543BB, E-SUP-06 |
| R8-01 | 適合 | docs/RELEASING.md（版の形式・タグ形式・必須添付物・記録・デプロイしないこと）と CLAUDE.md の開発フロー・リリース節が存在する | E-COMMIT-EC32D00F568543BB, E-SUP-13 |
| R8-02 | 判定不能 | 規程は「監査とセキュリティゲートを候補コミットに対して実施し、その記録を docs/ に commit してからタグを作る」ことを求める。候補時点の audit.md・security-gate.md は e1fc728 を対象とした旧版で、PDF も旧版であり、承認記録のタグ作成は「not yet given」である。手続の完了を示す記録が候補時点では未完了（予定）のため、適合とも不適合とも確認できない。code-review.md と user-test.md は 1c2cefc までの範囲を記録している | E-COMMIT-EC32D00F568543BB, E-COMMIT-A5E288B312F5E25B, E-SUP-13, E-SUP-14 |
| R8-03 | 判定不能 | gitleaks 8.30.1（`gitleaks git --redact --log-opts=<候補>`、リポジトリの .gitleaksignore を適用）は「90 commits scanned」「no leaks found」で、差分とリリースノート案から秘密情報は検出されなかった。添付物は未公開で内容を取得できないため、基準全体としては判定不能とした | E-SUP-10, E-SUP-03 |
| R8-04 | 適合 | npm 11.19.1 の `npm audit --package-lock-only --json` は脆弱性 0 件（info・low・moderate・high・critical いずれも 0） | E-SUP-08, E-SUP-11 |

## 4. 指摘事項一覧

| 指摘ID | 重大度 | 基準ID | 事実 | 証拠ID | 是正の方向性 |
|---|---|---|---|---|---|
| F-01 | Minor | R2-02 | 3 つの Worker がセキュリティ応答ヘッダーを送り、そのうち管理画面 Worker（PR #154）と静的サイト（site/_headers、PR #158）は `Strict-Transport-Security: max-age=31536000` を返す。リリースノート案にはこの挙動の記載が無い（Verification 節で「デプロイ先の応答ヘッダーは未確認」とあるのみ）。README は静的サイトについてのみ HSTS に触れている | E-PR-FA584832C80EF937, E-PR-2AEAD443566AD59D, E-SUP-05, E-SUP-15 | リリースノート案の Features または Installing 節に、各 Worker がセキュリティ応答ヘッダー（HSTS は max-age 1 年、includeSubDomains なし）を送ることを 1 行加える。docs のみの変更で、今すぐ是正できる |

### 4.1 助言（検証結論の算定に影響しない）

| 助言ID | 関連基準 | 内容 | 証拠ID |
|---|---|---|---|
| A-01 | R8-02 | code-review.md は、6120359..1c2cefc の範囲について code-review スキルを実行せず、PR #158 のレビューとセキュリティレビューで代えたと記録している。開発フローは code-review を audit の前に置くため、approvals.md の「Deviations from the development rules」にもこの扱いを記載することを勧める | E-SUP-13, E-PR-2AEAD443566AD59D |
| A-02 | R8-04 | Dependabot alerts がこのリポジトリで無効である（API が 403 で "Dependabot alerts are disabled" を返す）。公開後の既知脆弱性の把握のため、有効化を検討することを勧める | E-SUP-12 |
| A-03 | R5-02 | 製品ページとアプリは Font Awesome（cdnjs）と Google Fonts を外部 URL から読み込む。同梱ではないため配布条件上の問題は無いが、README に利用している外部資源の一覧を置くと利用者が把握しやすい | E-SUP-09 |
| A-04 | R3-02 | リリースノート案の日付は 2026-12-13（JST）である。Release を別の日に公開する場合は日付を合わせて更新することを勧める | E-SUP-06 |

## 5. 判定不能事項一覧

| 基準ID | 理由 | 不足していた証拠種別 |
|---|---|---|
| R1-03 | 証拠取得不能（GitHub Release 未公開のため添付物が存在しない。`collection.missing` の attachments: not_published） | 添付物 |
| R2-04 | 証拠取得不能（添付物が未公開。監査・セキュリティゲートの記録と PDF は差し替え予定） | 添付物 |
| R3-03 | 証拠取得不能（添付物が未公開） | 添付物 |
| R8-02 | 規程が要求する手続の実施記録が候補時点で未完了（本監査・セキュリティゲートの記録、PDF、approvals.md の検証表の差し替えが予定段階） | リリース規程が求める記録 |
| R8-03 | 証拠取得不能（添付物の内容が未公開。差分とリリースノート案は検出 0 件） | 添付物 |

縮退モードに起因する判定不能は無い（実行モードはフル）。

## 6. 証拠一覧

収集スクリプトの証拠（`scripts/collect_evidence --from-git --mode auto`、schema_version 1）: commit 95 件、pr 76 件、ci_run 1 件。主に参照したものを示す。

| 証拠ID | 種別 | 参照 |
|---|---|---|
| E-COMMIT-EC32D00F568543BB | commit | 22b07c528c2ed51a5ed88a3f2634eb707445f6f3（リリース候補） |
| E-COMMIT-1A2353497D984C6D | commit | 4ea7925d280df3411586ce2d98681d85ff3681e0（比較基準・初期コミット） |
| E-COMMIT-22AFB827F1F5CE0F | commit | 1c2cefc39a004d52dc8bf8ce1b69282995ff95fd |
| E-COMMIT-A5E288B312F5E25B | commit | e1fc728ca8f9f102677317fc77826a7fecf809ce（旧監査の対象） |
| E-COMMIT-2373EA9361566A86 | commit | 475530b7b4d7a888e340ca58c3b0e663a98efc61（PR #130 のマージ） |
| E-PR-FA584832C80EF937 | pr | #154 |
| E-PR-3B982A68DF32E254 | pr | #155 |
| E-PR-2AEAD443566AD59D | pr | #158 |
| E-PR-CDE052C393DBEB89 | pr | #147 |
| E-PR-1FCC4445C39C729B | pr | #129 |
| E-PR-D1547069AC9024D9 | pr | #130 |
| E-CI_RUN-BD692F65564D8454 | ci_run | run 48999456650（head 22b07c5、workflow 448468967） |

補助証拠（Phase 2 で読み取り専用のコマンドにより収集。ファイルは監査作業記録 `audit-evidence/` に保存）:

| 証拠ID | 種別 | 参照 |
|---|---|---|
| E-SUP-01 | git 履歴の確認 | `git-checks.txt`（候補の実在、コミット数 95、初期コミット以降 94、マージ 2、Revert・cherry-pick 0、タグ 0、証拠との照合で欠落 0・余剰 0） |
| E-SUP-02 | CI 実行の結論 | `ci-run-48999456650.json`（status completed、conclusion success、ジョブ test・e2e とも success） |
| E-SUP-03 | Release 一覧 | `gh-releases.json`（空、公開済み Release 0 件） |
| E-SUP-04 | マージ済み PR 一覧 | `merged-prs.json`（76 件、番号・ベースブランチ・マージコミット） |
| E-SUP-05 | PR とリリースノート案の対応表 | `pr-to-notes-map.txt`（76 件中 74 件対応、未対応 #154・#158） |
| E-SUP-06 | リリースノート案の主張の照合 | `notes-claims.txt`（LICENSE、package.json、migrations、OpenAPI のパス、SITE_APP_ORIGIN、wrangler.site.toml、Cron、migration 0012） |
| E-SUP-07 | Issue の状態 | `known-issues.txt`（#136〜#156 の 9 件すべて OPEN）、`open-issues.txt`（未解決 Issue は同じ 9 件） |
| E-SUP-08 | 依存関係一覧とライセンス | `package-lock.22b07c5.json`、`licenses.txt`（243 件、license 欠落 0、実行時依存は hono MIT のみ） |
| E-SUP-09 | 第三者資源 | `third-party.txt`、`third-party-notice.txt`（同梱ファイル 0、外部 URL 読み込みのみ） |
| E-SUP-10 | 秘密情報の走査 | `gitleaks-version.txt`（8.30.1）、`gitleaks-history.log`、`gitleaks-history.json`（90 commits scanned、no leaks found、終了コード 0） |
| E-SUP-11 | 脆弱性情報 | `npm-version.txt`（11.19.1）、`npm-audit.json`（`--package-lock-only --json`、total 0、終了コード 0） |
| E-SUP-12 | Dependabot alerts | `dependabot-open.txt`（HTTP 403、Dependabot alerts are disabled） |
| E-SUP-13 | リリース規程と記録 | `release-records.txt`、`record-hashes.txt`（docs/RELEASING.md、CLAUDE.md、docs/releases/01.01.00/ 配下 7 ファイルの候補時点の sha256） |
| E-SUP-14 | 候補直前との差分 | `candidate-delta.txt`（1c2cefc..22b07c5 は 1 コミット、docs/releases/01.01.00/ の 3 ファイルのみ） |
| E-SUP-15 | セキュリティ応答ヘッダーの記載 | `hsts-disclosure.txt`（site/_headers、src/admin/index.ts、src/app/index.tsx の該当行と、README・リリースノート案での記載の有無） |
| E-SUP-16 | 添付物の検証 | `verify_artifacts.json`（スキーマ valid）、`verify_artifacts_dir.json`（`--artifacts-dir docs/releases/01.01.00`、matched 0・unmatched 0） |

## 7. 定型記載

本報告書は、ソフトウェアリリースを対象とするシステム監査の方法論に基づく検証であり、公認会計士法上の監査証明業務（財務書類の監査又は証明）には該当しない。

本報告書の検証結論はリリース可否の判断材料であり、公開の実行判断は利用者が行う。本スキルは読み取り専用で動作し、公開操作を行わない。

## 8. 反証確認

本節は、本報告書の公開用写しを作る際に、別の確認者が各指摘・判定と証拠を git・gh・コードで照合した結果である。本文の判定と検証結論（条件付合格）は変更していない。証拠ファイルは監査作業記録（リポジトリ外）にあり、公開物には含まれない。

照合して一致したもの:

- 候補 22b07c5 は、照合時点でもローカル main・origin/main・GitHub 上の main（`git ls-remote`）と一致した。セキュリティゲートも同じ候補を対象としている。1c2cefc からの差分は docs/releases/01.01.00/ の 3 ファイルだけである。
- コミット 95 件（マージ 2 件、初期コミット以降 94 件）、マージ済み PR 76 件、CI 実行 48999456650（head 22b07c5、conclusion success、ジョブ test・e2e とも success）、未解決 Issue 9 件（#136〜#156。リリースノート案の既知の不具合と同じ 9 件）、Release 0 件、タグ 0 件、変更ファイル 325 件、ライセンス情報（243 件、欠落 0）、npm audit 0 件は、証拠と gh・git の再取得で一致した。
- 添付予定 7 ファイルの SHA-256（record-hashes.txt）は、候補コミットの blob から再計算した値と一致した。
- PR #130 のマージコミット 475530b は main から到達可能である。
- A-02（Dependabot alerts 無効）は、`vulnerability-alerts` API が 404 を返すことでも確認した。なお GitHub の secret scanning と push protection は有効で、secret scanning のアラートは 0 件だった（判定には用いていない）。

誤りまたは証拠の不足:

- F-01 の「是正の方向性」にある「HSTS は max-age 1 年、includeSubDomains なし」は、3 つの Worker すべてには当てはまらない。管理画面 Worker と静的サイトは `max-age=31536000`（includeSubDomains なし）だが、App Worker は hono 5.0.1 の secureHeaders の既定値 `max-age=15552000; includeSubDomains` を送る（`src/app/index.tsx` は strictTransportSecurity を指定していない。セキュリティゲートの工程 E の実測でも同じ値）。リリースノート案に追記する場合は、Worker ごとの値を区別して書く必要がある。F-01 の事実認定（記載がないこと）と重大度は変わらない。
- R8-03 と E-SUP-10 は gitleaks の「90 commits scanned」を引用しているが、`git rev-list` の 95 件（マージを除くと 93 件）と一致しない理由に触れていない。走査対象から漏れたコミットがないことは、この数字だけでは示されない（全 ref・ツリーの走査でも検出 0 件であることはセキュリティゲート側の証拠にある）。
- R1-02・R2-02 の PR とリリースノート案の対応（E-SUP-05）は、監査者が PR の題名から行った判断であり、機械的な照合ではない。静的サイトのセキュリティヘッダーは PR #141 でも変更されているが、対応表では「公開前の不具合修正（吸収）」に分類されている。

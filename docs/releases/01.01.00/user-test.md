# ユーザーテスト手順書：shop-prospect-diagnosis 01.01.00

> 注（2026-12-16 追記）：この手順の実施は main の 1c2cefc を対象としています。その後に入った PR #164（運用設定の移行）と PR #167（モデル名・招待トークン・CI の固定）は、新たな実施の対象外です。詳細は approvals.md と release-notes.md を参照してください。

- 対象：リリース候補（main）。開発モードのローカル環境で、ブラウザだけを使って確認します。
- 実施：Claude Desktop の sandbox から Chrome を開いて行います。
- 所要時間：約 60 分（AI キーを使う確認は任意で、さらに 15 分）。
- 画面の文言は英語のみです。この手順書では、画面に出る英語をそのまま「 」で示します。
- 開発モードでは自動でログイン済みになります（本番の Google ログインは、この手順の対象外です）。

---

## 0. 準備（開発者が行います。ブラウザだけの人は読み飛ばしてください）

PowerShell を、サーバーごとに別のウィンドウで開きます。前のサーバーが「ready」と出てから次を起動します。

1. 依存関係とデータベースを用意する（初回のみ）。

```powershell
npm ci
Copy-Item .env.example .dev.vars
npx wrangler d1 migrations apply shop-prospect-diagnosis --local
npm run dev:seed
```

2. `.dev.vars` に、Turnstile のテスト用キー（Cloudflare が公開している、常に合格するキー）を 2 行追加する。値はチャットや Git に書かない。

```text
TURNSTILE_SITE_KEY=<Turnstile testing site key>
TURNSTILE_SECRET_KEY=<Turnstile testing secret key>
```

3. サーバーを起動する。

| サーバー | コマンド | ブラウザで開く URL |
|---|---|---|
| アプリ | `npx wrangler dev` | `http://localhost:8787/workspaces` |
| 管理画面 | `npx wrangler dev -c wrangler.admin.toml --port 8788 --var APP_ENV:development` | `http://localhost:8788/stops` |
| 静的サイト | `npm run dev:site` | `http://localhost:8790/shop-prospect-diagnosis/` |

4. 営業担当（Rep）として試す部分（C 章）の前に、`.dev.vars` へ `DEV_AUTH_AS=rep` を追加して、アプリのサーバーを再起動する。Owner に戻すときは、この行を消して再起動する。

---

## A. 製品ページ（静的サイト）

ブラウザで `http://localhost:8790/shop-prospect-diagnosis/` を開きます。

| # | 操作 | 期待する結果 | 合否 |
|---|---|---|---|
| A1 | ページを開く | 見出しが表示され、エラーにならない。「Sign in」「ログイン」などのボタンやリンクがない | |
| A2 | 上から下までスクロールする | 特長、仕様、画面（スクリーンショット 4 枚）、入手方法、動作環境、使い方、末尾の `#legal` の順に並んでいる | |
| A3 | スクリーンショット 4 枚を見る | 4 枚とも表示される（欠けた画像のマークがない）。説明文（キャプション）がある | |
| A4 | 末尾の法的情報（`#legal`）を読む | MIT ライセンスへのリンク、免責、連絡先（Ricta Works、info@rictaworks.jp、https://rictaworks.jp）がある。個人名・住所・電話番号がない | |
| A5 | 上部の「Manual」「AI Use」「GitHub」を順に押す | Manual と AI Use のページが開く。GitHub は GitHub のリポジトリのページへ移る | |
| A6 | 手動で `http://localhost:8790/shop-prospect-diagnosis/nope` を開く | 「見つかりません」のページ（404）が出る | |
| A7 | ブラウザの幅を狭くする（スマホ幅 390px 程度） | 横にスクロールが出ない。文字や画像が切れない | |

## B. アプリ：Owner として

開発モードでは、`http://localhost:8787/workspaces` を開くと、そのまま「Workspaces」画面になります（Owner の「Development user」）。

| # | 操作 | 期待する結果 | 合否 |
|---|---|---|---|
| B1 | `/login` を開く | 自動的に「Workspaces」へ移る（開発モードのため） | |
| B2 | 一覧のワークスペースを開く | ワークスペースのホームが開く。左のメニューに Dashboard / Leads / Weekly report / Settings / Sign out がある | |
| B3 | 画面の下のリンクを見る（「Site pages」） | 「Home」と「Manual」の 2 つだけ。押すと、それぞれ製品ページとマニュアルが開く | |
| B4 | 「Dashboard」を開く | 「Follow-ups due today」などの数字が表示される。日付（JST）が表示される | |
| B5 | 「Settings」を開く | 「Service definition」「Sender profile」「Banned phrases」「Personal: AI keys」が表示される | |
| B6 | 「Banned phrases」の「Add phrase」に 1 語を入れて「Add」を押す | 「Banned phrase added.」と出て、一覧に増える | |
| B7 | 「Sender profile」の 3 項目を入力して「Save sender profile」を押す | 「Sender profile saved.」と出る | |
| B8 | 「Manage members and invitations」を開き「Create invitation link」を押す | 招待リンクが作られる | |
| B9 | 作られた招待リンクを、同じブラウザの新しいタブで開く | 「You are already a member of this workspace.」と「Open workspace」が表示され、「Accept invitation」ボタンは出ない（開発モードの固定ユーザーは、すでにメンバーのため） | |
| B10 | 「Leads」を開く | 一覧が表示される。「Showing all leads in this workspace.」と出る。「Register store」ボタンは Owner には出ない（Rep 専用） | |
| B11 | 「Weekly report」を開く | Owner 用の一覧が表示される。下書きは見えない | |
| B12 | 「Sign out」を押す | サインアウトの操作が行われる。開発モードでは、再度開くと自動でログイン済みになる | |

## C. アプリ：営業担当（Rep）として

準備 4 の手順で `DEV_AUTH_AS=rep` にして、アプリを再起動します。以降の操作は「Development sales rep」で行います。

| # | 操作 | 期待する結果 | 合否 |
|---|---|---|---|
| C1 | 「Leads」を開く | 「Showing leads assigned to you.」と出る。「Register store」ボタンがある | |
| C2 | 「Register store」を押し、次を入力する（4 項目とも必須）。Store website URL：`https://example.com/shop`、Store name：`Test Store`、Industry：Hair salon、City or ward：`Setagaya`。「Register store」を押す | 「Store registered. The lead is now a candidate.」と出る。一覧に `Test Store` が増える（State：Candidate） | |
| C3 | 登録した店名を押す | 店の詳細が開く。「Observations」「Eligibility」「Diagnosis」「Available channels」がある | |
| C4 | 「Observations」をすべて「Unconfirmed」のまま「Save and diagnose」を押す | 「Observations saved and judged.」と出る。「Unconfirmed」は「No」として扱われない（「Confirm these items to continue」と出ることがある） | |
| C5 | 確認済みの項目を入れる：E1・E2・E3 を「No」にして、Evidence URL（例：`https://example.com/shop/about`）と Observed の日付（今日以前）を入れ、再度「Save and diagnose」を押す | 保存できる。Evidence URL か日付がないと、エラー（「An evidence URL is required for a confirmed item.」など）が出る | |
| C6 | 「Eligibility」を見る | 「Eligible」と表示される。「Eligibility checks」が「Pass」になる | |
| C6a | 「Observations」に下の「C6a で入力する値」を追加し（E1〜E3 は C5 のまま）、「Save and diagnose」を押す | 「Observations saved and judged.」と出る。「Available channels」の「Email」「Contact form」「Phone or visit」が「Available」になる | |
| C7 | 「Diagnosis」を見る | 「Primary issue」が「Discovery」と表示され、「Valid until」の日付が出る | |
| C8 | 「Message draft」の「Channel」で「Contact form」を選び「Write by hand」を押す | 「Starting text created. Write the message and save it.」と出て、文面が表示される。最初の行は固定 | |
| C9 | 文面を少し書き換えて「Save and check」を押す | 「Message saved and checked.」と出る。チェック項目ごとに合否が表示される（「No banned phrases」など） | |
| C10 | 禁止語（B6 で追加した語）を文面に入れて「Save and check」を押す | 「No banned phrases」が不合格になり、「Not ready to send」と出る | |
| C11 | 下の「C11 の文面と claim」のとおりに直して「Save and check」を押し、「Copy message」を押す | すべてのチェックが合格して「Ready to send」と出る。「Copied to clipboard.」と出る。アプリは自分でメッセージを送らない（「The app never sends messages.」の説明がある） | |
| C12 | 「Mark as sent」を押す | 「Marked as sent. The message is locked.」と出る。それ以降、文面を編集できない。チェックが不合格のときは押せない | |
| C13 | 返信の分類：「Classify by hand」で結果を選ぶ（AI キーなしの方法） | 結果が履歴（History）に記録される。返信の本文は保存されない | |
| C14 | 「Weekly report」を開き、先週の日（「Any day in the week」）を入れて「Show week」を押す | 先週のレポートが表示される。今週のレポートは「Sunday 24:00 JST」を過ぎるまで確定できない | |
| C15 | 先週のレポートで「Confirm report」を押す | 「Report confirmed.」と出る。「Confirmed: visible to the owner」に変わる | |

### C6a で入力する値

入力する項目には、すべて Evidence URL（`https://example.com/shop/about`）と Observed（今日の日付）を入れます。表にない項目（D4）は空欄のままにします。この値では、開発用の初期データのサービス定義に対して「Discovery」が主な課題になります。

| 区分 | 値 |
|---|---|
| Contact Channels | M1：Own site、M2：Yes、M3：No |
| Discovery | D1：No、D2：`6`、D3：Yes |
| Choice | C1：`90`、C2：`5`、C3：`80, 100, 120` |
| Action | A1：Yes、A2：Yes、A3：Yes |
| Return | R1：Yes |

### C11 の文面と claim

1 行目の宛名と、停止用リンクの行は残し、その間を次のようにします。C10 で入れた禁止語は消します。`<事業者名>` は B7 で保存した「Business name」です（B7 を行っていない場合は `Sample Sender Co.`）。事業者名の行は、宛名のすぐ次に置きます。

```text
Test Store ご担当者様
<事業者名> です。
Google ビジネスプロフィールのオーナー確認が済んでいないようです。
15分ほどご説明の時間をいただけますと幸いです。返信は任意です。
（停止用リンクの行）
```

「Observation claims」の 1 行目は次のとおりにし、ほかの行は空欄にします。

- Claim：`Google ビジネスプロフィールのオーナー確認が済んでいないようです。`（文面と同じ文）
- Item：D1
- Value：空欄

## D. 店舗側の停止ページ（認証なしの公開ページ）

C8 で作った文面の中に、`.../opt-out?token=...` という形の停止用リンクがあります。

| # | 操作 | 期待する結果 | 合否 |
|---|---|---|---|
| D1 | 停止用リンクを、新しいタブ（またはシークレットウィンドウ）で開く | 「Stop contact」の画面が出る。サインインを求められない。「Security check」の枠が表示される | |
| D2 | 「Stop contact」ボタンを押す | 「Stop request received」と出る | |
| D3 | Rep のまま、Dashboard と、その店の詳細を開く | Dashboard の通知に「Stop request received」が出る。店の State が「Stopped」になっている。店の詳細に「The Store asked to stop contact. It is on this Workspace Stop list.」と出る | |
| D4 | 同じ店（同じ Store website URL）を、もう一度登録しようとする | 「This store is on the stop list of this workspace, so it cannot be registered.」と出て、登録できない | |
| D5 | （任意）Owner に戻して（準備 4）、Dashboard を開く | 通知に「Stop request received」が出る | |
| D6 | 管理画面 `http://localhost:8788/stops` を開く | 停止の件数が表示される。店の URL・連絡先・返信本文・キーは表示されない | |

## E. 個人の AI キー（BYOK）

ここでは、本物のキーは使わずに、ダミーの文字列（例：`dummy-key-123`）で確認します。

| # | 操作 | 期待する結果 | 合否 |
|---|---|---|---|
| E1 | 「Settings」の「Personal: AI keys」に、Gemini API key にダミー値を入れて「Save in this browser」を押す | 「Saved in this browser.」と出る | |
| E2 | ページを再読み込みする | 「Saved in this browser」の表示が残る。キーの全文は画面に表示されない | |
| E3 | 「Clear keys」を押し「Remove from this browser」を押す | 「Keys removed from this browser.」と出る | |
| E4 | 「How Gemini uses your data」を押す | データの扱いの説明ページが開く。「Back to Settings」で戻れる | |

### E 章（任意）本物のキーで AI 機能を確認する

自分の Gemini と Jev のキー（自分のアカウントのもの）を使います。キーはブラウザの中にだけ保存され、サーバー・ログには残りません。Claude やチャットにキーを貼らないでください。

| # | 操作 | 期待する結果 | 合否 |
|---|---|---|---|
| E5 | リード詳細で「Draft with Gemini」を押す | 「Draft created and checked. Read it before you send it.」と出る。または、キーが無効なら「Gemini rejected the key.」と出る | |
| E6 | 週次レポートで「Generate summary」を押す | 要約が表示される。「Summary ready. It is saved when you confirm the weekly report.」と出る | |
| E7 | 返信の貼り付け欄に架空の返信を入れ「Jev」で分類する | 分類結果（Interested / Question / Decline など）が表示される。返信の本文は保存されない | |

## F. 全体の確認

| # | 確認 | 期待する結果 | 合否 |
|---|---|---|---|
| F1 | 画面の文言を見る | すべて英語。絵文字がない。ブラウザの標準ポップアップ（alert・confirm）が出ない | |
| F2 | 戻る・進むを使う | 画面が壊れない | |
| F3 | Chrome のスマホ表示（390px 幅）でアプリの主要画面を見る | 横にスクロールが出ない。ボタンが押せる大きさ | |

---

## 結果の記入と報告

- 上の表の「合否」に、○（期待どおり）、×（違う）、△（判断に迷う）を記入します。
- × と △ は、次の内容をまとめて報告してください。
  1. どの項目か（例：C9）
  2. 操作した内容
  3. 画面に出た文言（スクリーンショットがあると確実です）
  4. 開いていた URL
- 連絡先は info@rictaworks.jp です（個人名は使いません）。

## この手順書で確認できないこと

- 本番の Google ログイン（開発モードでは自動ログインのため）
- 本番の Cloudflare Access（管理画面の保護）と本番ドメインでの動作
- AI キーを使った動作の品質（E5〜E7 は任意で、動作の有無のみ）

---

## 結果（2026-12-12 JST、実施は AI）

### 実施条件

- 1 回目：main の 4793641（実行コードは監査済みの e1fc728 と同じ）。開発モードのローカル環境を、実際の Chrome で操作した。
- 再テスト：不具合の修正後の main 6cdd163。新しいローカルのデータベースで、ヘッドレスの Chrome（幅 390px と 1280px）を使った。
- 幅 390px の確認は、1 回目は画面の複製を 390px の枠に表示して行った（Chrome の窓が縮まらなかったため）。

### 1 回目の結果

| 項目 | 結果 | 補足 |
|---|---|---|
| A1〜A7 | 合格 | A7 は確認し直して合格 |
| B1〜B12 | 合格 | B9 は手順書の誤り（既存メンバーには「Accept invitation」が出ない） |
| C1〜C15 | 合格 | C8〜C13 は D・C・A・R の観察を入力して実施した（手順書に記載がなかった） |
| D1〜D6 | 合格 | |
| E1〜E4 | 合格 | |
| E5〜E7 | 未実施 | 実物の Gemini・Jev の鍵が必要な任意の項目 |
| F1、F2 | 合格 | |
| F3 | **不合格** | リード一覧・リード詳細・設定・メンバーの画面が、幅 390px で横にはみ出した |

手順書にない不具合も 3 件見つかった。リードの履歴で、送信と返信が「登録」より古い位置に並んだ（#133）。「Copied to clipboard.」が画面の外に出て見えなかった（#139）。Primary issue が None のとき、下書き欄が存在しないボタンを案内した（#139）。

手順書の誤り（B9、C2、C8、C11）は PR #141 で直した。

### 見つかった不具合の扱い

| 不具合 | Issue | 扱い |
|---|---|---|
| 幅 390px の横はみ出し | #132 | PR #142 で修正 |
| 履歴の並び順 | #133 | PR #143 で修正 |
| 「Copied to clipboard.」が画面外に出る、ボタンがないのに下書きを案内する | #139 | 01.01.00 では直さない |

事業者が追加した禁止語が、すべて同じ分類名で表示される。これは実装の意図どおりの動作。

### 再テストの結果（6cdd163）

| 項目 | 結果 | 測定した内容 |
|---|---|---|
| T1 リード一覧（390px） | 合格 | 長い屋号と URL を含む 3 件で、ページの幅 390 = 表示幅 390 |
| T2 リード詳細（390px） | 合格 | ページの幅 390 = 表示幅 390 |
| T3 設定（390px） | 合格 | 同上 |
| T4 メンバー（390px） | 合格 | 同上 |
| T5 履歴の並び順 | 合格 | 新しい順に、分類、返信、送信、診断、登録 |
| T6 マニュアルと FAQ の文、HSTS | 合格 | `max-age=31536000`（includeSubDomains なし） |
| T7 管理画面 | 合格 | /stops は 200、/incidents は README のとおり |

6cdd163 より後の変更は、文書、テスト、製品ページの 1 段落（PR #151）で、アプリの実行コードは変えていない。PR #151 の段落は、ブラウザでは確認していない。

### 本番環境

本番環境は構築していないため、本番のユーザーテストは実施していない。

### 再テスト後の変更

再テストの後、次の 2 件を直した（Issue #153 と #135。#135 は security-gate の指摘 Low 1）。

| 変更 | 確認方法 |
|---|---|
| 管理画面の応答に Strict-Transport-Security を付けた（PR #154） | 自動テストと、ローカルの管理画面サーバーの応答ヘッダー |
| ログアウトでセッションを失効させた（PR #155、migration 0012） | 自動テスト、本番モードのローカルサーバーでの Cookie の再送、ヘッドレスの Chromium でのサイドバーの「Sign out」 |

この 2 件について、手順書によるブラウザのユーザーテストは実施していない。実物の Google サインインでの確認もしていない。

> 追記（2026-12-13）：この 2 件は、後で main の 1c2cefc でブラウザのユーザーテストを実施した（下の「追加の結果」）。実物の Google サインインでの確認は、引き続きしていない。

---

## 追加の結果（2026-12-13 JST、実施は AI）：PR #154・#155・#158

### 実施条件

- 対象は main の 1c2cefc（PR #158 のマージ後）。
- 手順は、上の A〜F ではなく、各 PR の説明に書いたユーザーテスト手順を使った。
- ローカル環境で `wrangler dev` を起動し、インストール済みの Chrome を Playwright（headless）で操作した。
- データベースは、このテストのために新しく作ったローカルの D1 で、migration 0001〜0012 と開発用の初期データ（`scripts/dev-seed.sql`）を適用した。
- 開発者ツールの画面は操作していない。同じ内容を、ブラウザが受け取った応答と Cookie の保存内容で確認した。Cookie の書き戻しは、ページ内の `document.cookie` で行った。

| PR | 内容 | 結果 |
|---|---|---|
| #154 | 管理画面の Strict-Transport-Security | 合格 |
| #155 | サインアウトでサーバー側のセッションを失効 | 合格（Google サインインは代替の方法） |
| #158 | 末尾スラッシュなしの URL のセキュリティヘッダー | 合格 |

### PR #154：管理画面（開発モード）

| 開いた URL | 確認した結果 |
|---|---|
| `/stops` | 200。「Developer console」の見出し、「Totals by source」の表、「No Stop list entries yet.」が表示された |
| `/nope` | 404、`not_found` |
| `/incidents` | 503、`log_source_not_configured` |
| `/incidents?requestId=abc` | 400、`request_id_invalid` |

4 つの応答は、どれも `Strict-Transport-Security: max-age=31536000` が 1 行だけで、`includeSubDomains` と `preload` はなかった。

### PR #158：静的サイト

| 操作 | 確認した結果 |
|---|---|
| `/shop-prospect-diagnosis`（末尾スラッシュなし）を開く | 307、`location: /shop-prospect-diagnosis/`。続いて製品ページが表示され、アドレスは `/` で終わった |
| `/shop-prospect-diagnosis/` | 200、`location` はない |
| `/shop-prospect-diagnosis?x=1` を開く | 307、`location: /shop-prospect-diagnosis/?x=1` |
| `/shop-prospect-diagnosis/no-such-page` を開く | 404、「Page not found」のページ |
| 見た目とメニュー | 配色とレイアウトは正常。メニューの内部リンク（Prospect Diagnosis、Manual、AI Use、Legal and contact）が動いた。GitHub への外部リンクは押していない |

上の 4 つの URL の応答は、どれも次の 7 つのヘッダーが、期待する値で 1 回ずつ付いていた：Content-Security-Policy、Strict-Transport-Security、X-Content-Type-Options、Referrer-Policy、X-Frame-Options、Permissions-Policy、Cross-Origin-Opener-Policy。

リンクを順に押している間に、Google Fonts のファイル 1 件の取得失敗が記録された（理由は記録していない。CSP はこの取得元を許可している）。

### PR #155：サインアウト（本番モード）

- `APP_ENV=production` で、ローカルの HTTPS を使った。秘密鍵などの値は、テスト用の使い捨ての値。
- 本物の Google サインインはこの環境では実行できないので、アプリの `createSessionToken`（ソースを変えずに esbuild でまとめたもの）で作った `__Host-sp_session` Cookie をブラウザに設定した。
- ユーザーは、初期データの営業担当（Rep）。店舗を登録できるのは Rep だけのため。

| 操作 | 確認した結果 |
|---|---|
| サインインした状態で、順に開いて操作する：ワークスペース、Leads、Dashboard の「Register store」、テスト用 URL の店舗登録、店の詳細、「Save and diagnose」、「Back to leads」、Weekly report、Settings、Dashboard | 「Store registered.」と「Observations saved and judged.」が表示された。5xx の応答と、`/login` への移動はなかった |
| 同じユーザーの 2 つ目のセッションを、別のブラウザコンテキストで開く | 「Workspaces」が表示された |
| 1 つ目のセッションで、サイドバーの「Sign out」を押す | サインインのページに移り、Cookie は消えた |
| サインアウト前の Cookie を書き戻し、11 のページを開く（ワークスペースの一覧とホーム、Dashboard（2 つの URL）、Leads、店舗登録、登録した店の詳細、Weekly report、Settings（2 つの URL）、Members） | すべて `/login` に移った |
| 書き戻した Cookie のまま、`POST /workspaces` を送る | ワークスペースは作られなかった |
| 2 つ目のセッションを再読み込みする | サインインしたままで、1 つ目で登録した店も表示された |
| 2 つ目のセッションでもサインアウトし、古い Cookie を書き戻す | `/login` に移った |
| 1 つ目のブラウザに、新しく作ったセッションの Cookie を設定する（Google で再びサインインする代わり） | ワークスペースと Leads が通常どおり使えた |

上の操作は 2 回実行し、どちらの回もサーバーの記録に 5xx はなかった。データベースの `revoked_sessions` には、サインアウトしたセッションが計 4 件（1 回につき 2 件）記録された。

### 確認していないこと

- 本物の Google サインイン（PR #155 の手順 1・2・9）。OAuth のコールバックの処理は通っていない。
- 本物の Gemini・Jev のキーを使う機能（下書きの生成、返信の分類など）。E5〜E7 は未実施のまま。
- 本番（デプロイした）環境、リモートの D1、migration 0012 を適用せずに新しい Worker を動かした場合の 500（PR #155 の Impact）。
- 下書きの作成と送信の記録、停止ページ、返信の分類、週次レポートの確定。`APP_BASE_URL` を設定しなかったため、店の詳細の下書き欄は「The app address is not configured」の表示だった。
- Owner での主要な操作（Owner は `/workspaces` の表示だけを確認した）。
- 開発者ツールの画面（Network、Application、Console）そのものの操作。
- PR #154 の 401 と 403（開発モードでは Cloudflare Access の確認を行わないため）。
- PR #158 の `/shop%2Dprospect%2Ddiagnosis` と、本番のルートでのクエリ付き URL。
- 製品ページのスクリーンショット 4 枚の表示。遅延読み込みのため、今回の操作では画像を読み込んでいない（4 枚の読み込みは、CI の E2E テストが確認している）。

# CLAUDE.md

shop-prospect-diagnosis（MVP・ウェブ・OSS/MIT）。仕様の正本は `requirements.md`。開発ルールの正本は `rictaworks/context` の `setup/` 配下であり、本書はこのリポジトリに適用する部分をまとめたもの。

## 1. 絶対ルール

- ファイル・ディレクトリを削除するコマンドを生成・実行しない（rm, rmdir, unlink, git clean, find -delete, rsync --delete 等）。削除が必要なら人に依頼する。不要物は `DELETE/` に移動する。
- シークレットをコミットしない。値は環境変数・各プラットフォームのシークレットで渡す。手順は `ENV/PRODUCTION.md`。初回コミット前に `git status` でステージングを確認する。
- Gemini・Jev のキーは BYOK。ブラウザ内にのみ保存し、D1・ログ・応答・エラー・リポジトリに出さない。
- `main` で作業しない。`src/**` の変更は必ず PR を作成する（直接 push 禁止）。`src/**` 以外は `main` への push を許可する。
- commit 前に security review を行う（フックで強制）。merge 前に reviewer と pr-checker を実行する（フックで強制）。
- フォールバック禁止。失敗は例外として明示的に扱い、別モデル・別経路に黙って切り替えない。
- ネイティブの `alert()` / `confirm()` / `prompt()` を使わない。絵文字を使わない（アイコンは Font Awesome）。
- 連絡先に個人名を使わない。メールは `info@rictaworks.jp`。

## 2. AI 役割分担（AI_POLICY）

| 用途 | 担当 |
|---|---|
| 推論全般・設計・構成・コーディング・レビュー | Claude |
| ファクトチェック | GPT |
| コンテンツライティング（画面文言・エラー文言を含む公開用の文章）、画像 | Gemini |
| 分類器 | Jev |

| フェーズ | 担当モデル |
|---|---|
| 設計・Security Review | Opus |
| 初回 Issue 発行・修正・reviewer・pr-checker | Sonnet |
| 1次実装・テスト作成/実行 | Haiku |

Claude は公開用の文章を書かず、事実の整理までとする。

## 3. 技術構成

- Cloudflare：Workers（Hono、JSX サーバー描画、TypeScript strict）、D1、Cron Triggers、Turnstile、Cloudflare Access（管理画面 Worker）、Web Analytics。Railway・Containers・Queues・R2 は使わない。
- 実装は `src/` 以下。`src/core/` は純粋な Domain Core（Workers・D1・外部AIに依存しない）。`src/app/` 利用者向け Worker、`src/admin/` 管理画面 Worker。開発用スクリプトは `src/` の外に置く。
- 人間向け・機械向け（JSON API / OpenAPI）・開発者向け・エージェント向けは同じ Domain Core の薄いアダプタとする。出力面を混ぜない。
- 画面の既定の言語は英語。現在の対応言語は英語と日本語（日本語の訳語は `docs/i18n-glossary.md`）。言語は `lang` Cookie で切り替え、対応言語は `src/app/i18n/locale.ts` の `SUPPORTED_LOCALES`、文言はパック（英語の基準は `src/app/i18n/en.json`、登録は `src/app/i18n/packs.ts`）に分ける。閾値等は `config/` に分離する。文字列リテラルのハードコードは `test/conventions/` のテストで検出する。
- 制御構文・条件構文以外はクラスまたは関数に書く。モジュールレベルの可変状態（グローバル変数）を禁止する。
- 環境判定（`APP_ENV`）を実装し分岐できるようにする。開発環境はテスト可能にするため認証済みに分岐する。本番 UI に開発者向けの近道を出さない。
- デバッグトレースできるようにする（リクエスト ID 付きの構造化ログ。キー・返信本文・個人情報はログに出さない）。
- 時刻は JST（Asia/Tokyo）、文字コードは UTF-8。
- 原則ドメインは `rictaworks.jp` のサブドメイン。バックエンドのドメインは隠蔽する。デプロイはヘッドレスで実行する。

## 4. 開発フロー

```
issue > setting & coding > security review > add, commit, push > reviewer & pr-checker > merge > ... > code-review > audit & security-gate > release > report > user test
```

- TDD を厳守する：plan > red test > coding > green test。テストは Vitest。フロントの確認は curl / wget --mirror / Playwright。
- 参照チェックリスト：QC10、TM、OWASP10、CC、CRAP、DP（`rictaworks/context/setup/`）。
- ブランチ：`claude/issue-<number>`。PR 本文は英語、テンプレートは `.github/pull_request_template.md`。非エンジニア（ブラウザしか使わない人）向けのユーザーテスト手順を丁寧に書く。
- PR のユーザーテストは Claude Desktop の sandbox > Chrome で行い、ログインを要求する。
- issue は「環境構築」「実装」「デバッグ」を分離する。MVP は 20 件程度を目安とする（`Manager.md`）。
- 全 issue 完了後にユーザーテストと code-review スキルを実施する。
- CI は GitHub Actions（`.github/workflows/ci.yml`）。CD は設けない。GitHub Release を公開しても何もデプロイしない（OSS のため、各運用者が README に従って自分の環境へデプロイする）。audit と security-gate は、Release を公開する前にデスクトップで実行する（本人指示 2026-12-12）。

## 5. テストコマンド

- Install: `npm ci`
- Typecheck: `npm run typecheck`
- Test: `npm test`
- Build: `npm run build`（`wrangler deploy --dry-run` を App Worker と管理画面 Worker の両方に実行）
- Format: `npm run format`（Biome。`src` と `test` のみ対象）
- Lint: `npm run lint`（Biome。typescript-eslint が TypeScript 7 に未対応のため採用）

## 6. リリース

- バージョンは `メジャー2桁.マイナー2桁.デバッグ2桁`、初期値 `01.01.00`。規則は `docs/RELEASING.md`。
- タグは最初から注釈付き（`git tag -a`）。

## 7. ドキュメント管理

| ディレクトリ | 内容 | Git |
|---|---|---|
| `SPEC/` | 仕様書・リバースエンジニアリング図（ER、DFD、シーケンス、クラス、状態遷移、ユースケース。Mermaid） | 管理 |
| `TASKS/` | タスク | 除外 |
| `DEBUG/` | バグ報告 | 除外 |
| `CLIENT/` | クライアント要望 | 除外 |
| `WORK/` | 作業報告 | 除外 |
| `ENV/` | `DEVELOPMENT.md` 開発環境、`PRODUCTION.md` 本番環境 | 除外 |
| `DELETE/` | ゴミ箱 | 除外 |

- README.md と SPEC/ に未実装のものを書かない。README.md には自動ログイン、ページ一覧（ページ名・URL）、API 一覧（タイトル・エンドポイント URL、SPEC/api へのリンク）を実装に合わせてもれなく記載する。
- `.claude/` は公開リポジトリのため Git 管理から除外する（社内ノウハウの公開防止）。

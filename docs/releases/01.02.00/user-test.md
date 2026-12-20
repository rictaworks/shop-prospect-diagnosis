# ユーザーテスト記録：shop-prospect-diagnosis 01.02.00

## 結論

01.02.00 では、手動のユーザーテスト（01.01.00 の手順書に相当するブラウザでの確認）を実施していません。この欠落は、リリースノートの「検証」の節に既知の検証の欠落として記載します。

## 自動テストで確認したこと

- 候補 88a4d52 の CI（run 50615276732）は success。単体・結合のテストと、e2e（ランディングページ）を含む。
- 今回の変更に対応するテスト:
  - 配信停止ページの言語切替（PR #186、853ba64）: `test/app/opt-out.test.ts`、`test/app/i18n-language-route.test.ts`
  - 招待ページの言語切替後の戻り先、サインインの戻り先（`test/app/return-path.test.ts`、`test/app/auth/safe-next.test.ts`、`test/app/auth/routes-invite.test.ts`）
  - 言語切替の見出しと文言（`test/app/language-switcher.test.ts`）、検索条件の保持（`test/app/i18n-language-route.test.ts`、issue #177）、日本語パック（`test/app/i18n-ja-pack.test.ts`）
  - e2e の読み取り方の修正（PR #189、#187）

## 手動では確認していないこと（既知の検証の欠落）

- 実際の画面での、日本語表示への切替の見た目（配信停止ページ、招待ページ、ホーム）
- Google サインインを伴う招待の受諾
- 実キーを使う Gemini・Jev の呼び出し
- 配信停止ページの実機確認（Turnstile を含む）

## 承認の扱い

利用者は、本記録の欠落を含めてリリースする指示を出しました（approvals.md、2026-12-21）。ただし、欠落そのものを例外として明示的に承認する発言は記録されていません。リリースノートには、この欠落を明記しています。

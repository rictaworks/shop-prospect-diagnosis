# shop-prospect-diagnosis 設計書（MVP）

- リポジトリ名：`shop-prospect-diagnosis`
- 対象エディション：MVP（需要調査）
- プラットフォーム：ウェブ
- 公開形態：OSS（MITライセンス）
- 選定理由（プラットフォーム）：成果物を直接操作するのは、店舗ビジネス向け集客支援サービスを販売する人間（事業者と営業担当）である。店舗ごとに観察値を入力し、診断・文面・進捗が入力に応じて変わり、複数人でデータを共有して保存する必要があるため、電子書籍・動画ではなくウェブを選ぶ。
- 選定理由（公開形態）：本サービスの提供価値は「根拠のある診断にもとづく、しつこくない新規開拓」であり、セキュリティそのものを提供価値としない。よってOSSとする。
- Jev参照日：2026-12-10（https://docs.typesafe.ai/models 、https://docs.typesafe.ai/primitives 、https://docs.typesafe.ai/confidence 、https://docs.typesafe.ai/model-jaggedness/jev-1.13）。使用モデルは `jev-1.13.0` に固定する。

---

## 1. 解決する課題

### 1.1 背景

美容・飲食などの地域の店舗の経営者は、集客支援（MEO・SNS運用・予約導線など）の営業電話や売り込みを日常的に受けており、根拠のない売り込み・脅し文句・しつこい追客に強い警戒心を持っている。このため、集客支援サービスの事業者が営業担当に新規開拓を任せても、汎用的な売り込みでは門前払いになりやすく、事業者の評判も損なわれる。

### 1.2 本システムが解く課題

| 立場 | 課題 |
|---|---|
| 事業者（集客支援サービス事業者） | 営業担当がどの店舗に・何を根拠に・どう接触しているかが見えない。進捗の把握が口頭や手作業に依存する。自社サービスで解決できない店舗にまで売り込まれ、評判リスクを負う |
| 営業担当 | どの店舗に集客課題があるかを判断する基準がなく、毎回ゼロから調べる。店舗ごとに具体的な文面を書く手間が大きい。追客の時期と回数、停止依頼の管理を手で行っている。週次報告の集計に時間がかかる |
| 店舗経営者（接触される側） | 根拠のない売り込み、誤った指摘、断った後の再接触に悩まされる。接触を止める手段が分かりにくい |

### 1.3 提供する価値

1. 店舗の公開情報の観察値から、集客課題を4つの軸で診断し、根拠（どの公開ページで何を見たか）を付ける。
2. 事業者のサービスで解決できる課題を持つ店舗だけを接触対象にする。
3. 根拠に結び付いた主張だけで構成された接触文面を作る。誇大表現・保証表現・脅し表現は送付可能な文面に含めない。
4. 接触の可否（営業お断りの表示・閉業・停止依頼・重複）と追客の上限をシステムが管理する。
5. 週次の進捗報告を自動で集計し、事業者に共有する。

### 1.4 対象外

- 店舗への送信（メール送信・DM送信・電話発信）をシステムが自動で行うことはしない。送信は必ず営業担当本人が行い、システムには送信したという事実だけを記録する。
- 店舗の公開情報の自動収集（スクレイピング・地図サービスのAPIからの取得）は行わない。観察値は営業担当が公開ページを見て入力する。
- 課金機能は組み込まない（OSS）。

---

## 2. 利用者と権限

| ロール | 人数 | できること |
|---|---|---|
| Owner（事業者） | ワークスペースに1名以上 | サービス定義・送信者情報の登録、営業担当の招待と除名、全リードの閲覧、週次報告の閲覧 |
| Rep（営業担当） | 0名以上 | 自分が担当するリードの登録・診断・文面作成・接触記録・返信分類・アポ記録、自分の週次報告の確定 |
| 店舗（未ログイン） | — | 接触文面に記載された停止受付ページから、接触の停止を依頼する |
| 開発者 | — | 管理画面（別Worker、Cloudflare Access保護）で障害調査と停止依頼の監査を行う |

- 認証はGoogleログインとする。保持するのはGoogleのsub値と表示名のみで、メールアドレスは保存しない。
- 1人の利用者は複数のワークスペースに所属できる（複数の事業者の営業を兼ねる担当者を想定）。ワークスペース間でリード・観察値・停止依頼は共有しない。

---

## 3. 機能一覧（Domain Core の関数）

Domain Core はTypeScriptの純粋なモジュールとして実装し、画面（Hono）・D1・外部AIの呼び出しには依存させない。外部AIは呼び出し口の型だけをCoreに定義し、実体はアダプタで注入する。

| ID | 関数 | 入力 | 出力 | AI |
|---|---|---|---|---|
| F1 | `checkEligibility` | 店舗、観察値（適格性項目）、ワークスペースの停止台帳、重複ロック | 適格性判定（対象／保留／除外＋理由／本部ルート） | なし（コード） |
| F2 | `diagnose` | 観察値、業種、サービス定義、基準日 | 軸別の深刻度、主課題、サービス適合、診断の充足度 | なし（コード） |
| F3 | `allowedChannels` | 適格性判定、観察値（連絡手段項目）、接触履歴 | 使用可能な接触手段の一覧と理由 | なし（コード） |
| F4 | `draftApproach` | 診断、接触手段、送信者情報、BYOKキー | 文面と主張リスト | Gemini（BYOK） |
| F5 | `validateMessage` | 文面、主張リスト、診断、接触手段、送信者情報 | 合否と違反一覧 | なし（コード） |
| F6 | `transitionLead` | リード、イベント、基準時刻 | 新しい状態と次の期限 | なし（コード） |
| F7 | `classifyReply` | 返信本文（保存しない）、BYOKキー | 意図、確信度、停止依頼確率、判定モデル | Jev（BYOK） |
| F8 | `buildMeetingBrief` | 診断、サービス定義 | 初回商談の確認事項リスト | なし（コード） |
| F9 | `buildWeeklyReport` | ワークスペースのイベント、対象週 | 集計値と要約文 | 要約文のみGemini（BYOK） |
| F10 | `processOptOut` | 停止トークン | 停止台帳への登録、全追客の停止 | なし（コード） |

---

## 4. 診断ロジック（F1・F2・F3）

### 4.1 観察値

観察値は「値」「根拠URL」「観察日」の3つ組で保存する。値は三値（はい／いいえ／未確認）または数値・日付とし、**未確認を「いいえ」とみなしてはならない**。未確認の項目は判定にも文面にも使わない。

| 区分 | 項目ID | 内容 | 型 |
|---|---|---|---|
| 適格性 | E1 | 店舗の公開ページに営業お断り・勧誘お断りの表示がある | 三値 |
| 適格性 | E2 | 閉業・長期休業の表示がある | 三値 |
| 適格性 | E3 | チェーン・フランチャイズの店舗である | 三値 |
| 連絡手段 | M1 | メールアドレスの掲載元（店舗自身のサイト／第三者サイトのみ／掲載なし） | 選択 |
| 連絡手段 | M2 | 店舗自身のサイトに問い合わせフォームがある | 三値 |
| 連絡手段 | M3 | Instagramの公式アカウントがあり、DMを受け付けている | 三値 |
| 発見 | D1 | Googleビジネスプロフィールのオーナー確認が済んでいる（「このビジネスのオーナーですか」の表示がない） | 三値 |
| 発見 | D2 | Googleビジネスプロフィールの写真枚数 | 整数 |
| 発見 | D3 | 営業時間が掲載されている | 三値 |
| 発見 | D4 | Instagramの最終投稿日 | 日付 |
| 選択 | C1 | 口コミ件数 | 整数 |
| 選択 | C2 | 直近10件の口コミのうち、オーナー返信がある件数 | 0〜10 |
| 選択 | C3 | 同じ市区町村・同じ業種の比較店舗の口コミ件数（2件以上） | 整数の配列 |
| 行動 | A1 | ネット予約の導線がある | 三値 |
| 行動 | A2 | 店舗自身のサイトがある | 三値 |
| 行動 | A3 | 店舗自身のサイトがスマホで崩れずに表示される | 三値 |
| 再来 | R1 | LINE公式アカウントまたは会員・ポイントの仕組みがある | 三値 |

- 口コミの評価点（星の数）は観察項目に含めない。評価点を接触文面で指摘することは経営者の反感を買い、改善手段も本人の努力に依存するため、診断の根拠にしない。
- 観察値の根拠URLは、店舗自身・Googleマップ・予約サイト・SNSの公開ページに限る。

### 4.2 適格性判定（F1）

上から順に評価し、最初に当たった結果を返す。

1. ワークスペースの停止台帳に、同じ店舗（正規化URLで同定）が登録されている → **除外（停止依頼済み）**。
2. 同じ店舗の断り（返信分類で「不要」と確定したもの）が記録されている → **除外（断り済み）**。
3. E2 が「はい」 → **除外（閉業・休業）**。
4. E1 が「はい」 → **除外（営業お断り）**。
5. 同じワークスペースで別の営業担当が同じ店舗を担当しており、ロック期限内である → **除外（重複）**。
6. E3 が「はい」 → **本部ルート**（店舗単位の接触は行わず、事業者に本部への接触を委ねる）。
7. E1・E2・E3 のいずれかが未確認 → **保留**（確認を促す）。
8. 上記のいずれにも当たらない → **対象**。

店舗の同定は、店舗自身のサイトのURL、なければGoogleマップの店舗URLを正規化した値で行う。正規化は、スキーム・`www.`・末尾スラッシュ・クエリ文字列・フラグメントを取り除き、ホスト名を小文字化する。

### 4.3 軸別の深刻度（F2）

深刻度は「なし／低／中／高」の4段階とする。判定はすべてコードで行う（日付・計数・比較を含むため）。

| 軸 | 判定規則 | 必要な観察項目 |
|---|---|---|
| 発見 | D1が「いいえ」→高。D3が「いいえ」→中。D2が10枚未満→中。D4が観察日の90日以上前→中。いずれも当たらなければ「なし」 | D1・D2・D3のうち2項目以上が確定 |
| 選択 | C1が比較店舗の口コミ件数の中央値の50%未満→高、80%未満→中。C2が2件以下（直近10件中）→中。いずれも当たらなければ「なし」 | C1と、2件以上のC3。C3が2件未満のときはC1による比較を行わず、C2だけで判定する。C2も未確認なら判定不能 |
| 行動 | A1が「いいえ」→業種が美容室・エステサロンなら高、飲食店なら中。A2が「はい」かつA3が「いいえ」→中。いずれも当たらなければ「なし」 | A1が確定 |
| 再来 | R1が「いいえ」→中。「はい」→なし | R1が確定 |

- 1つの軸で複数の規則に当たる場合は、最も高い深刻度を採る。その軸の根拠には、当たった規則すべての観察値を付ける。
- 必要な観察項目がそろわない軸は「判定不能」とし、「なし」と区別する。
- 比較店舗の中央値は、件数が偶数のとき中央2値の平均とする。比較店舗の口コミ件数がすべて0の場合は、C1による比較を行わない。

### 4.4 主課題とサービス適合（F2）

1. 事業者のサービス定義（どの軸を解決できるか、軸の優先順位）を読み込む。
2. サービスが解決できる軸のうち、判定不能でない軸を候補とする。
3. 候補の中で深刻度が最も高い軸を主課題とする。同じ深刻度の軸が複数あるときは、サービス定義の優先順位で決める。
4. 主課題の深刻度が「中」以上 → **適合**。主課題の深刻度が「低」以下 → **不適合（課題が小さい）**。候補が1つもない → **不適合（サービスで解決できる軸が判定不能、または非対応）**。
5. サービスが解決できない軸の深刻度が「高」であっても、その軸を主課題にしない（売れないものを売らない）。

### 4.5 診断の有効期限

- 診断は、最も古い観察日から30日間有効とする。期限切れの診断からは文面を作れない。再観察を求める。
- サービス定義が変更されたときは、そのワークスペースの全リードのサービス適合を再計算し、未送付の文面を無効にする。

### 4.6 使用可能な接触手段（F3）

| 手段 | 使用できる条件 |
|---|---|
| メール | M1が「店舗自身のサイト」、かつE1が「いいえ」、かつ送信者情報（名称・住所またはその掲載URL・配信停止の連絡先）が登録済み |
| 問い合わせフォーム | M2が「はい」、かつE1が「いいえ」 |
| Instagram DM | M3が「はい」、かつE1が「いいえ」。初回の1通に限り、追客には使わない |
| 電話・訪問 | E1が「いいえ」。文面ではなく商談ブリーフ（F8）とトークの要点を用いる |

- メールアドレスが第三者サイトにのみ掲載されている場合、メールは使用できない。
- システムはメールアドレス・電話番号そのものを保存しない。保存するのは「どの公開ページに掲載されていたか」の根拠URLだけである。

---

## 5. 接触文面（F4・F5）

### 5.1 文面の構造

文面は、次の要素で構成する。

1. 宛名：`{屋号} ご担当者様` の固定形式。経営者・従業員の個人名は入れない。宛名行は編集できない。
2. 名乗り：送信者情報の名称。
3. 観察の要約：主課題の軸について、根拠のある観察を1〜2点。各文は主張リストの1要素に対応する。
4. 提案：サービス定義のうち、主課題の軸に対応するサービスの説明（サービス定義の文言を用いる）。
5. 依頼：オンラインでの15〜30分の説明の打診。返信は任意であることを明記する。
6. 停止の案内：停止受付ページのURL。メールの場合は送信者の住所（または掲載URL）と苦情・問い合わせの連絡先を加える。

### 5.2 文面生成（F4）

- Gemini（BYOK）に、診断の主課題・根拠・サービス定義・送信者情報・手段ごとの字数上限を渡し、文面と主張リストを構造化された出力として生成させる。主張リストの各要素は「文面中の文」「参照する観察項目ID」「文中の数値」を持つ。
- 生成後、必ずF5で検証する。不合格のときは、違反一覧を添えて1回だけ再生成する。再生成も不合格のときは、違反箇所を示した状態で営業担当の手動編集に渡す。
- BYOKのキーが未設定・認証エラー・上限到達のときは、エラーを表示して停止する。別のモデルへの切り替えはしない。営業担当は文面を手で書くことができ、その文面にもF5を適用する。

### 5.3 文面検証（F5）

すべて満たした場合のみ「送付可能」とする。

| 検証 | 内容 |
|---|---|
| 根拠の対応 | 主張リストの全要素が、診断に存在し、確定値（未確認でない）を持つ観察項目を参照している |
| 数値の一致 | 文面中の全数値が、観察値または観察値からコードで算出した値と一致する。主張リストにない数値が文面にない |
| 主課題の一致 | 観察の要約が主課題の軸の観察項目だけを参照している |
| 禁止表現 | 順位・効果の保証（「必ず」「確実に」「上位表示を保証」等）、口コミの代行・購入、不安をあおる表現（「このままでは」「いたずらされます」「今だけ」「本日中」等）、評価点の指摘を含まない。禁止語は設定ファイルで管理し、事業者が追加できる |
| 個人情報 | 電話番号・メールアドレスの書式に一致する文字列を含まない（送信者情報の欄を除く）。宛名行が固定形式から変更されていない |
| 停止の案内 | 停止受付ページのURLを含む。メールの場合は送信者の名称・住所（または掲載URL）・苦情問い合わせ先を含む |
| 字数 | 手段ごとの上限以内（設定ファイルで管理） |

### 5.4 送付の記録

- 営業担当が自分の手段で送信した後、「送付済み」を記録する。システムは送信しない。
- 送付済みにした文面は編集できない。
- 送付時点の文面と、AI生成文面からの編集量（文字単位の差分比率）を保存する。

---

## 6. リードの状態遷移と追客（F6）

### 6.1 状態

| 状態 | 意味 |
|---|---|
| Candidate | 登録済み・未診断 |
| OnHold | 適格性が保留（確認待ち） |
| Excluded | 除外（理由付き）。終端 |
| HQRoute | 本部ルート。事業者に引き継ぎ。終端 |
| NotFit | サービス不適合。観察の更新で再診断できる |
| Ready | 適合・送付可能な文面あり |
| Contacted | 初回送付済み |
| FollowedUp1 | 追客1回目送付済み |
| FollowedUp2 | 追客2回目送付済み |
| Dormant | 休眠（反応なし） |
| Replied | 返信あり（分類待ちまたは人の確認待ち） |
| Engaged | 前向きな返信・質問あり |
| MeetingSet | 初回商談の日時確定 |
| MeetingDone | 初回商談実施済み |
| Won | 受注。終端 |
| Lost | 失注（理由付き）。終端 |
| Declined | 断り。終端 |
| Stopped | 停止依頼。終端 |

### 6.2 期限と回数の規則

- 追客1回目は初回送付から7日以上、追客2回目は追客1回目から14日以上空ける。追客は最大2回とする。
- 追客2回目から14日間返信がなければ Dormant にする（Cron Triggerで日次判定）。
- Dormant から再接触できるのは、Dormant になってから90日経過後に1回だけとし、再観察・再診断を必須とする。2度目の Dormant は終端扱いとする。
- 返信が1件でも記録されたら、追客の予定を取り消す。
- 日付の計算はすべて日本時間（Asia/Tokyo）の暦日で行う。
- 重複ロックは、営業担当がリードを登録した時点から30日間、または Contacted 以降の状態にある間有効とする。終端状態に入るか、30日間 Candidate／OnHold／NotFit のままならロックを解除する。

### 6.3 停止依頼の優先

- 停止依頼（停止受付ページ、または返信分類での停止）は、どの状態からでも Stopped に遷移させる。MeetingSet であっても、予定の取り消しを営業担当に通知したうえで Stopped にする。
- Stopped・Declined の店舗は、ワークスペースの停止台帳に登録し、以後どの営業担当も同じ店舗のリードを作れない。

---

## 7. 返信分類（F7）

- 営業担当が店舗からの返信本文を貼り付けると、Jev（BYOK、`jev-1.13.0`）に1回の呼び出しで次の2問を並列に渡す。
  - Choice：返信の意図（interested／question／considering／decline／stop／auto_reply／other）
  - Noul：返信に「今後の連絡をやめてほしい」という依頼が含まれるか
- 返信本文はJevへの送信にだけ使い、D1・R2・ログに保存しない。保存するのは、意図・確信度・停止依頼確率・応答の `model` 値・判定時刻・人による確認の有無だけである。
- 分岐（閾値は行動の重さで保守的に置き、設定ファイルで管理する）：

| 条件 | 処理 |
|---|---|
| 停止依頼確率が0.3以上、または意図が stop | 追客を即時停止し、営業担当に確認を求める。確認で停止と確定したら Stopped。停止でないと確認されても、その返信への対応は人が行う |
| 意図の確信度が0.7未満 | Replied のまま、営業担当に分類を求める |
| decline（確信度0.7以上） | 営業担当の確認後に Declined |
| interested／question／considering（確信度0.7以上） | Engaged |
| auto_reply（確信度0.7以上） | 状態を変えず、追客の予定を維持する |
| other | 営業担当に分類を求める |

- Jevのキーが未設定・認証エラー・上限到達のときは、エラーを表示して停止し、営業担当が手動で分類する。
- Jevの料金・単価は表示しない。

---

## 8. 初回商談ブリーフ（F8）

コードで生成し、AIは使わない。

- 店舗の業種・市区町村・主課題の軸と深刻度
- 主課題の根拠（観察値と根拠URL、観察日）
- 商談で確認する事項：観察値が現状と合っているか、経営者自身が課題と感じているか、現在の集客手段と予算感、決裁者
- 主課題以外で深刻度が中以上の軸（サービスで解決できるもの／できないものを分けて表示）
- 商談後の記録項目：結果（受注／失注／継続）、失注理由（予算／時期／効果への疑問／既存業者あり／課題と感じていない／その他）、次回日程

商談の記録は選択式とし、自由記述欄を設けない（個人情報の混入を防ぐため）。

---

## 9. 週次報告（F9）

- 対象週は日本時間の月曜0時から日曜24時とする。
- 集計（コード）：新規登録数、除外数（理由別）、本部ルート数、不適合数（理由別）、送付数（手段別）、追客数、返信数（意図別）、商談設定数、商談実施数、受注数、失注数（理由別）、停止依頼数、断り数、週末時点の状態別リード数、主課題の軸別の件数。
- 要約文：Gemini（BYOK）に集計値だけを渡して3〜5文の要約を作る。要約文中の全数値が集計値に存在することをコードで検証し、不合格なら1回だけ再生成する。再生成も不合格、またはキーが使えない場合は、要約文なしで集計表だけの報告とし、その旨を表示する。
- 活動がない週は、集計値がすべて0の報告を作る。要約文は作らない。
- 営業担当が報告を確定すると、Owner が閲覧できる。確定後の集計値は変更しない（後から記録された過去日付のイベントは翌週の報告に「遡及記録」として計上する）。

---

## 10. 停止受付ページ（F10）

- 接触文面に記載するURLは、リードごとに発行するランダムなトークン（128ビット以上）を含む。D1にはトークンのハッシュだけを保存する。
- ページは未ログインで開ける公開の入力画面であり、Turnstileを必須とする。入力項目は「連絡を停止する」ボタンだけで、氏名・連絡先・理由を求めない。
- 同じトークンでの再送信は冪等に処理し、常に「停止を受け付けました」と表示する。存在しないトークンでも同じ表示を返し、トークンの有効性を推測させない。
- 受付と同時に、そのリードを Stopped にし、店舗を停止台帳に登録し、担当営業担当と Owner に通知する（アプリ内通知）。

---

## 11. 非機能要件

### 11.1 技術構成（Cloudflare）

| 層 | 構成 |
|---|---|
| 画面とAPI | Workers、Hono（JSXによるサーバー描画）、TypeScript strict |
| Domain Core | `src/core/` の純粋なTypeScriptモジュール。Workers・D1・外部AIに依存しない |
| データ | D1 |
| 定期実行 | Cron Triggers（日次：追客期限の通知、Dormant判定、重複ロックの解除、診断の期限切れ判定） |
| 開発者用管理画面 | 別のWorker。Cloudflare Accessで保護する |
| 静的サイト | 別のWorker（Workers Static Assetsのみ、スクリプトなし）。LP・マニュアルを配信する。Cookie・外部スクリプトを置かない（Cloudflare Web Analyticsを除く）。セキュリティヘッダーは `site/_headers` で付与する |
| Bot対策 | 停止受付ページ・招待受諾ページにTurnstile |
| 測定 | Cloudflare Web Analytics（ページ閲覧）と、D1のイベント記録 |

Containers・Queues・R2は使用しない。

### 11.2 リポジトリ構成

```text
shop-prospect-diagnosis/
├── LICENSE                 # MIT
├── src/
│   ├── core/               # Domain Core（F1〜F10）
│   ├── app/                # 利用者向けWorker（Hono）
│   │   ├── routes/
│   │   ├── views/
│   │   ├── adapters/       # D1・Gemini・Jevのアダプタ
│   │   └── i18n/en.json    # 画面の文言
│   └── admin/              # 開発者用管理画面Worker
├── site/                   # 静的サイト（Workers Static Assets）
├── wrangler.site.toml      # 静的サイトWorkerの設定
├── config/
│   ├── rules.json          # 深刻度の閾値・追客間隔・確信度の閾値・字数上限
│   ├── banned-phrases.json # 禁止表現（既定値）
│   └── site.json           # 静的サイトの開発用URL
├── migrations/             # D1
└── test/
```

### 11.3 AI（BYOK）

| 用途 | モデル | 呼び出し |
|---|---|---|
| 接触文面・週次要約の作成 | Gemini（利用者が入力したモデル名） | ブラウザからWorkersへキーを渡し、その呼び出しにのみ使う |
| 返信の分類 | Jev `jev-1.13.0` | 同上 |

- キーは利用者のブラウザ内にのみ保存する。D1・ログ・応答・エラーにキーを出さない。
- 通信先は利用者が選んだプロバイダーのみとする。アプリは料金・単価・推定額・推奨モデルを表示しない。料金は各プロバイダーの公式ページへのリンクで案内する。
- 利用上限はプロバイダー側で設定する旨を設定画面で案内する。
- 未対応のモデル名・認証エラー・上限到達はエラーとして表示し、停止する。
- 各プロバイダーの利用規約（データ利用の扱い）をアプリ内の説明ページに記載する。
- 診断（F1〜F3）・検証（F5）・状態遷移（F6）・商談ブリーフ（F8）・集計（F9）はAIなしで動作する。

### 11.4 個人情報

| データ | 扱い |
|---|---|
| 利用者 | Googleのsub値と表示名のみ。メールアドレスは保存しない |
| 店舗 | 屋号、業種、市区町村、公開ページのURLのみ。経営者・従業員の氏名、電話番号、住所（番地）、メールアドレスは保存しない |
| 返信本文 | 保存しない（分類結果のみ） |
| 自由記述 | 設けない。文面は電話番号・メールアドレスの書式を検証で拒否し、宛名は固定形式とする |
| 送信者情報 | 事業者の事業者としての名称・住所（またはその掲載URL）・連絡先URL。事業者情報として保存する |

### 11.5 画面

画面の既定の言語は英語とし、言語は利用者のブラウザごとに `lang` Cookie で選ぶ（画面下部の言語切り替え。対応言語が 2 つ以上のときに表示）。Cookie がない・対応していない値のときは英語で表示する。対応言語は `src/app/i18n/locale.ts` の `SUPPORTED_LOCALES` に列挙し、各言語の文言は `src/app/i18n/packs.ts` に登録するパックに分ける（英語の基準は `src/app/i18n/en.json`）。パックにないキーは例外にし、別の言語で黙って代用しない。現在の対応言語は英語（既定）と日本語。日本語の訳語は `docs/i18n-glossary.md` の用語集に従う。管理画面 Worker（Cloudflare Access で保護する開発者向け）は英語のみ。

| 画面 | 主な内容 |
|---|---|
| Dashboard | 状態別のリード数、今日の追客期限、確認待ちの返信 |
| Leads | リード一覧（状態・主課題・期限で絞り込み） |
| Lead detail | 観察値の入力（チェックリスト）、適格性・診断の結果と根拠、使用可能な接触手段、文面、接触履歴、返信分類、商談ブリーフ |
| Weekly report | 集計表・要約文・確定 |
| Settings（Owner） | サービス定義（解決できる軸・優先順位・説明文）、送信者情報、禁止表現の追加、メンバー管理 |
| Settings（個人） | BYOKキーの入力（ブラウザ内保存）、モデル名の入力、プロバイダーの料金ページへのリンク |
| Opt-out（公開） | 停止ボタンのみ |
| Static site（公開） | 製品ページ（トップ）、Manual（静的ページ、英語） |

アプリのログイン画面・サイドバーのある各画面・停止受付ページのフッターから、製品ページ（基点 + `/`）とマニュアル（基点 + `/manual/`）の2つへリンクする。リンクの基点は `SITE_BASE_URL`（製品ページの URL。パスを含んでよく、オリジンのみも可。末尾スラッシュは任意。本番は https 必須。クエリ・フラグメント・認証情報は不正。未設定・不正は明示エラーとし、既定値へ切り替えない。開発の既定は `http://localhost:8790/shop-prospect-diagnosis`）。

### 11.6 測定（運用要件）

測定軸を以下とする。目標値は設けない。

- 漏斗：登録 → 適格 → 適合 → 送付 → 返信 → 商談設定 → 商談実施 → 受注 の各段階の件数と段階間の通過率
- 除外・不適合の理由別件数
- 主課題の軸別の、送付数・返信数・商談設定数
- 接触手段別の、送付数・返信数・停止依頼数
- AI生成文面からの編集量（差分比率）の分布
- 文面検証の違反種別の件数
- 返信分類で人の確認に回った割合
- 1リードあたりの観察入力に要した時間
- 停止受付ページの閲覧数と停止件数

---

## 12. ER図

```mermaid
erDiagram
    USER ||--o{ MEMBERSHIP : has
    WORKSPACE ||--o{ MEMBERSHIP : has
    WORKSPACE ||--o{ SERVICE_OFFERING : defines
    WORKSPACE ||--|| SENDER_PROFILE : has
    WORKSPACE ||--o{ LEAD : owns
    WORKSPACE ||--o{ OPT_OUT : keeps
    WORKSPACE ||--o{ WEEKLY_REPORT : produces
    STORE ||--o{ LEAD : targeted_by
    STORE ||--o{ OPT_OUT : listed_in
    USER ||--o{ LEAD : assigned
    LEAD ||--o{ OBSERVATION : has
    LEAD ||--o{ DIAGNOSIS : has
    LEAD ||--o{ DRAFT : has
    LEAD ||--o{ CONTACT_EVENT : has
    LEAD ||--o{ REPLY_CLASSIFICATION : has
    LEAD ||--o{ MEETING : has
    LEAD ||--o{ METRIC_EVENT : emits

    USER {
        text sub PK
        text display_name
    }
    WORKSPACE {
        text id PK
        text name
        text created_at
    }
    MEMBERSHIP {
        text workspace_id FK
        text user_sub FK
        text role
        text joined_at
        text left_at
    }
    SERVICE_OFFERING {
        text id PK
        text workspace_id FK
        text axis
        int priority
        text description
    }
    SENDER_PROFILE {
        text workspace_id PK
        text business_name
        text address_or_url
        text contact_url
    }
    STORE {
        text normalized_url PK
        text trade_name
        text industry
        text municipality
    }
    LEAD {
        text id PK
        text workspace_id FK
        text store_url FK
        text rep_sub FK
        text state
        text eligibility
        text lock_until
        text next_due_on
        int dormant_count
        text optout_token_hash
    }
    OBSERVATION {
        text id PK
        text lead_id FK
        text item_id
        text value
        text evidence_url
        text observed_on
    }
    DIAGNOSIS {
        text id PK
        text lead_id FK
        text axis_severities
        text primary_axis
        text fit
        text valid_until
        text created_at
    }
    DRAFT {
        text id PK
        text lead_id FK
        text channel
        text body
        text claims
        text validation
        real edit_ratio
        text sent_at
    }
    CONTACT_EVENT {
        text id PK
        text lead_id FK
        text kind
        text channel
        text occurred_on
    }
    REPLY_CLASSIFICATION {
        text id PK
        text lead_id FK
        text intent
        real confidence
        real stop_probability
        text model
        int human_confirmed
        text classified_at
    }
    MEETING {
        text id PK
        text lead_id FK
        text scheduled_on
        text outcome
        text lost_reason
    }
    OPT_OUT {
        text workspace_id FK
        text store_url FK
        text source
        text created_at
    }
    WEEKLY_REPORT {
        text id PK
        text workspace_id FK
        text rep_sub
        text week_start
        text aggregates
        text narrative
        text status
    }
    METRIC_EVENT {
        text id PK
        text lead_id FK
        text name
        text payload
        text occurred_at
    }
```

---

## 13. DFD

```mermaid
flowchart LR
    P[Rep]
    O[Owner]
    S[Store]
    G[Gemini BYOK]
    J[Jev BYOK]

    P1((1 Register and observe))
    P2((2 Eligibility and diagnosis))
    P3((3 Draft and validate))
    P4((4 Record contact and follow-up))
    P5((5 Classify reply))
    P6((6 Opt-out intake))
    P7((7 Weekly report))

    DS1[(Leads and observations)]
    DS2[(Diagnoses)]
    DS3[(Drafts and contact events)]
    DS4[(Opt-out ledger)]
    DS5[(Service catalog and sender profile)]
    DS6[(Weekly reports and metric events)]

    P -->|store URL and observations| P1
    P1 --> DS1
    DS1 --> P2
    DS4 --> P2
    DS5 --> P2
    P2 --> DS2
    DS2 --> P3
    DS5 --> P3
    P3 -->|diagnosis summary| G
    G -->|message and claims| P3
    P3 --> DS3
    P3 -->|validated message| P
    P -->|message sent by rep| S
    P -->|sent record| P4
    P4 --> DS3
    P4 --> DS1
    S -->|reply| P
    P -->|reply text not stored| P5
    P5 -->|questions| J
    J -->|intent and probability| P5
    P5 --> DS1
    S -->|stop request| P6
    P6 --> DS4
    P6 --> DS1
    DS1 --> P7
    DS3 --> P7
    P7 -->|aggregates only| G
    G -->|summary| P7
    P7 --> DS6
    DS6 -->|confirmed report| O
    O -->|service catalog and sender profile| DS5
```

---

## 14. シーケンス図

### 14.1 観察から送付まで

```mermaid
sequenceDiagram
    actor P as Rep
    participant UI as App Worker
    participant C as Domain Core
    participant DB as D1
    participant G as Gemini BYOK

    P->>UI: Register store URL
    UI->>C: normalize URL and check lock
    C->>DB: read opt-out ledger and locks
    DB-->>C: result
    C-->>UI: lead created with lock
    P->>UI: Enter observations with evidence URLs
    UI->>C: checkEligibility
    C-->>UI: eligible
    UI->>C: diagnose with service catalog
    C-->>UI: primary axis and fit
    UI->>C: allowedChannels
    C-->>UI: channel list
    P->>UI: Choose channel and request draft with key
    UI->>G: diagnosis summary and constraints
    G-->>UI: message and claims
    UI->>C: validateMessage
    alt passed
        C-->>UI: ready
    else failed
        UI->>G: regenerate once with violations
        G-->>UI: message and claims
        UI->>C: validateMessage
        C-->>UI: result or manual edit required
    end
    P->>P: Send via own channel
    P->>UI: Mark as sent
    UI->>C: transitionLead sent
    C->>DB: state Contacted and next due date
```

### 14.2 返信の分類

```mermaid
sequenceDiagram
    actor P as Rep
    participant UI as App Worker
    participant C as Domain Core
    participant J as Jev BYOK
    participant DB as D1

    P->>UI: Paste reply text with key
    UI->>J: Choice intent and Noul stop request
    J-->>UI: answers confidences model
    UI->>C: classifyReply branch
    alt stop probability high or intent stop
        C->>DB: pause follow-ups
        C-->>UI: ask rep to confirm stop
        P->>UI: Confirm
        UI->>C: transitionLead stop
        C->>DB: Stopped and opt-out ledger
    else low confidence or other
        C-->>UI: ask rep to classify
    else interested question considering
        C->>DB: Engaged and cancel follow-ups
    else decline
        C-->>UI: ask rep to confirm decline
    end
    Note over UI,DB: Reply text is discarded after the call
```

### 14.3 店舗からの停止依頼

```mermaid
sequenceDiagram
    actor S as Store
    participant OP as Opt-out page
    participant T as Turnstile
    participant C as Domain Core
    participant DB as D1

    S->>OP: Open URL with token
    S->>OP: Press stop button
    OP->>T: verify
    T-->>OP: ok
    OP->>C: processOptOut token
    C->>DB: find lead by token hash
    alt found
        C->>DB: Stopped and ledger and notifications
    end
    OP-->>S: Stop request received
```

---

## 15. クラス図

```mermaid
classDiagram
    class Store {
        +normalizedUrl
        +tradeName
        +industry
        +municipality
    }
    class Observation {
        +itemId
        +value
        +evidenceUrl
        +observedOn
        +isKnown()
    }
    class EligibilityChecker {
        +check(store, observations, ledger, locks) EligibilityResult
    }
    class EligibilityResult {
        +status
        +reason
    }
    class Diagnoser {
        +diagnose(observations, industry, catalog, today) Diagnosis
    }
    class Diagnosis {
        +axisSeverities
        +primaryAxis
        +fit
        +validUntil
        +evidenceFor(axis)
    }
    class ServiceCatalog {
        +offerings
        +covers(axis)
        +priorityOf(axis)
    }
    class ChannelPolicy {
        +allowed(eligibility, observations, history, sender) Channel[]
    }
    class MessageDrafter {
        <<interface>>
        +draft(diagnosis, channel, sender) DraftResult
    }
    class MessageValidator {
        +validate(draft, diagnosis, channel, sender, bannedPhrases) ValidationResult
    }
    class LeadStateMachine {
        +transition(lead, event, now) Lead
        +nextDue(lead) date
    }
    class ReplyClassifier {
        <<interface>>
        +classify(text) ReplyResult
    }
    class ReplyPolicy {
        +decide(result, thresholds) Action
    }
    class MeetingBriefBuilder {
        +build(diagnosis, catalog) Brief
    }
    class WeeklyReportBuilder {
        +aggregate(events, week) Aggregates
        +validateNarrative(text, aggregates) bool
    }
    class OptOutService {
        +process(token) void
    }
    class Lead {
        +id
        +state
        +lockUntil
        +nextDueOn
        +dormantCount
    }

    Lead --> Store
    Lead "1" --> "*" Observation
    Diagnoser --> ServiceCatalog
    Diagnoser --> Diagnosis
    EligibilityChecker --> EligibilityResult
    ChannelPolicy --> EligibilityResult
    MessageDrafter ..> Diagnosis
    MessageValidator ..> Diagnosis
    LeadStateMachine --> Lead
    ReplyPolicy ..> ReplyClassifier
    MeetingBriefBuilder ..> Diagnosis
    OptOutService --> LeadStateMachine
```

---

## 16. 状態遷移図

```mermaid
stateDiagram-v2
    [*] --> Candidate
    Candidate --> OnHold: eligibility unknown
    Candidate --> Excluded: opt-out declined closed refusal duplicate
    Candidate --> HQRoute: chain store
    Candidate --> NotFit: not fit
    Candidate --> Ready: fit and validated draft
    OnHold --> Candidate: observations updated
    NotFit --> Candidate: observations or catalog updated
    Ready --> Contacted: marked sent
    Ready --> Candidate: draft failed F5
    Contacted --> FollowedUp1: sent after 7 days
    FollowedUp1 --> FollowedUp2: sent after 14 days
    FollowedUp2 --> Dormant: no reply for 14 days
    Contacted --> Dormant: no follow-up possible and no reply for 14 days
    Dormant --> Candidate: after 90 days first time only
    Contacted --> Replied: reply recorded
    FollowedUp1 --> Replied: reply recorded
    FollowedUp2 --> Replied: reply recorded
    Replied --> Engaged: positive
    Replied --> Declined: decline confirmed
    Engaged --> MeetingSet: meeting scheduled
    MeetingSet --> MeetingDone: meeting held
    MeetingDone --> Won
    MeetingDone --> Lost
    MeetingDone --> MeetingSet: next meeting
    Engaged --> Lost: no progress
    Candidate --> Stopped: stop request
    Ready --> Stopped: stop request
    Contacted --> Stopped: stop request
    FollowedUp1 --> Stopped: stop request
    FollowedUp2 --> Stopped: stop request
    Dormant --> Stopped: stop request
    Replied --> Stopped: stop confirmed
    Engaged --> Stopped: stop request
    MeetingSet --> Stopped: stop request
    Excluded --> [*]
    HQRoute --> [*]
    Won --> [*]
    Lost --> [*]
    Declined --> [*]
    Stopped --> [*]
```

補足：
- Contacted から Dormant への直接遷移は、初回の手段がInstagram DMで追客に使える手段が他にない場合に用いる。
- Dormant からの再接触は1リードにつき1回とし、2度目の Dormant には再接触の遷移を許さない。

---

## 17. ユースケース図

```mermaid
flowchart LR
    Rep([Rep])
    Owner([Owner])
    Store([Store])
    Developer([Developer])

    subgraph System[shop-prospect-diagnosis]
        UC1[Register store and enter observations]
        UC2[Check eligibility and diagnose]
        UC3[Generate and validate approach message]
        UC4[Record sending and follow-ups]
        UC5[Classify reply]
        UC6[Prepare first meeting brief]
        UC7[Record meeting outcome]
        UC8[Confirm weekly report]
        UC9[View weekly reports]
        UC10[Define services and sender profile]
        UC11[Manage members]
        UC12[Request stop of contact]
        UC13[Audit opt-out and incidents]
        UC14[Set BYOK keys]
    end

    Rep --- UC1
    Rep --- UC2
    Rep --- UC3
    Rep --- UC4
    Rep --- UC5
    Rep --- UC6
    Rep --- UC7
    Rep --- UC8
    Rep --- UC14
    Owner --- UC9
    Owner --- UC10
    Owner --- UC11
    Owner --- UC14
    Store --- UC12
    Developer --- UC13
```

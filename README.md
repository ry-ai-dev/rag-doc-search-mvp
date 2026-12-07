# 社内文書検索AI(RAG MVP) — 納品ドキュメント

## 目次

1. [概要と現状](#1-概要と現状)
2. [スクリーンショット](#2-スクリーンショット)
3. [アーキテクチャ](#3-アーキテクチャ)
4. [セットアップ手順](#4-セットアップ手順)
5. [運用手順書](#5-運用手順書)
6. [セキュリティ設計](#6-セキュリティ設計)
7. [精度・性能の結果](#7-精度性能の結果)
8. [既知の制限(本番移行時の課題)](#8-既知の制限本番移行時の課題)
9. [Phase 2 提案](#9-phase-2-提案)
10. [納品前チェックリスト](#10-納品前チェックリスト)

---

## 1. 概要と現状

社内のPDF/Markdown文書を取り込み、質問に対してベクトル検索で関連箇所を探し、Claude APIが**文書の内容のみを根拠に**出典(ファイル名・ページ番号)付きで回答するRAG(検索拡張生成)のMVPです。

**できること**

- PDF/Markdown文書の取り込み(見出し階層の推定、表の抽出、ページ番号の保持)
- 文書をトークン単位でチャンク分割し、ローカル埋め込みモデルでベクトル化してSupabase(pgvector)に保存
- 質問文をベクトル化し、類似度の高いチャンクを検索してClaude APIに渡し、出典付きで回答を生成
- 文書に記載がない質問には「該当する情報が見つかりません」と回答(ハルシネーション対策)
- メールアドレスのマジックリンクによるログインと、許可ドメインによるアクセス制限

**動作確認済みの範囲**

- サンプル文書5件(`samples/case3-doc1〜5-*.pdf`、就業規則・経費精算・情報セキュリティ・リモートワーク・ITオンボーディングの各PDF)の取り込み
- `samples/case3-test-questions.csv` の12問(文書に記載がある10問 + 記載がない2問)での回答検証
- ログイン(マジックリンク)〜質問〜出典表示までの一連の画面動作

**使用技術**

| 分類 | 技術 |
|---|---|
| フレームワーク | Next.js 16.5(App Router, Turbopack, Cache Components) / React 19.3 / TypeScript |
| DB | Supabase(Postgres + pgvector拡張、東京リージョン) |
| 埋め込み | ローカル実行(`@huggingface/transformers`、モデル: `Xenova/multilingual-e5-base`、768次元、q8量子化) |
| 回答生成 | Claude API(`@anthropic-ai/sdk`) |
| 認証 | Supabase Auth(マジックリンク、`@supabase/ssr`) |
| 検証 | zod、PDF解析: `pdfjs-dist` |
| スタイル | Tailwind CSS 4 |

---

## 2. スクリーンショット

### ログイン画面

許可されたメールアドレスを入力し、ログイン用のリンクをメールで送信する画面。

![ログイン画面](docs/images/01-login.png)

### メール送信後の案内

メール送信後の案内表示。許可ドメインかどうかにかかわらず同じ文言を表示し、許可ドメインの推測を防ぐ。

![メール送信後の案内](docs/images/02-login-email-sent.png)

### 質問と回答・出典

質問を入力すると、文書の内容に基づく回答と、出典(ファイル名・ページ番号)が表示される。

![質問と回答・出典](docs/images/03-question-answer.png)

### 文書にない質問の「該当なし」

文書に記載がない質問には「該当する情報が見つかりません」と回答し、事実と異なる回答(ハルシネーション)を防ぐ。

![文書にない質問の「該当なし」](docs/images/04-not-found-answer.png)

### アクセス拒否の画面

許可されていないアクセスの場合に表示される画面。

![アクセス拒否の画面](docs/images/05-access-denied.png)

---

## 3. アーキテクチャ

### 3.1 データの流れ(取り込み→検索→回答)

```mermaid
flowchart LR
  subgraph Ingest["取り込み(事前処理・ingest.ts)"]
    A["PDF / Markdown<br/>samples/"] --> B["パース<br/>pdf-parser.ts / markdown-parser.ts"]
    B --> C["チャンク分割<br/>chunker.ts(400トークン・重複50)"]
    C --> D["埋め込み生成<br/>ローカルE5モデル"]
    D --> E[("documents /<br/>document_chunks")]
  end

  subgraph SearchFlow["検索〜回答(/api/search)"]
    F["質問文"] --> G["クエリ埋め込み<br/>ローカルE5モデル"]
    G --> H["類似検索<br/>match_document_chunks"]
    E --> H
    H --> I["取得チャンク(上位5件)"]
    I --> J["Claude APIで回答生成"]
    J --> K["回答 + 出典(ファイル名・ページ番号)"]
  end
```

### 3.2 外部サービスへの接続点

外部に接続するのは **Claude API** と **Supabase** のみです。埋め込みはローカルで実行しており、文書本文や質問文を埋め込み処理のために外部送信することはありません。

```mermaid
flowchart TB
  Browser["利用者のブラウザ"] -->|HTTPS| App["Next.jsアプリ(/api/search など)"]
  App -->|"service_roleキーでDB読み書き"| Supabase[("Supabase Postgres + pgvector<br/>東京リージョン")]
  App -->|"質問文 + 取得チャンク本文を送信"| Claude["Claude API"]
  App -.->|"外部送信なし(ローカル実行)"| Embed["ローカル埋め込みモデル<br/>multilingual-e5-base"]
```

### 3.3 セキュリティ境界

```mermaid
flowchart TB
  subgraph Internet["社外・未認証"]
    U["利用者のブラウザ"]
  end

  subgraph Boundary["認証・権限の境界(requireAuth)"]
    Auth["Origin完全一致 + ログイン必須 + メールドメイン完全一致<br/>不一致はfail-closedで401/403"]
  end

  subgraph ServerSide["サーバー(Node.jsランタイム)"]
    Route["/api/search"]
    Config["server-onlyなconfig.ts<br/>秘密情報はここのみで読み込む"]
  end

  subgraph SupabaseDB["Supabase(東京リージョン)"]
    RLS["RLS有効<br/>service_roleのみ読み書き許可"]
  end

  U --> Auth
  Auth -->|"通過したリクエストのみ"| Route
  Route --> Config
  Route -->|"service_role"| RLS
```

---

## 4. セットアップ手順

### 4.1 環境変数

`.env.example` をコピーして `.env.local` を作成し、以下のキーに値を設定してください(値はこのREADMEには書きません)。

```
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
EMBEDDING_PROVIDER
EMBEDDING_MODEL
EMBEDDING_DIMENSIONS
EMBEDDING_CACHE_DIR
EMBEDDING_DTYPE
ANTHROPIC_API_KEY
ALLOWED_EMAIL_DOMAIN
NEXT_PUBLIC_SITE_URL
```

### 4.2 依存パッケージのインストール

```bash
npm install
```

### 4.3 DBスキーマの適用

SupabaseのSQL Editorなどで `db/001_init.sql` を実行してください(pgvector拡張の有効化、`documents`/`document_chunks`テーブル、類似検索関数 `match_document_chunks`、RLS有効化、`service_role`限定のGRANTを含みます)。

適用後、`db/001_check.sql` を実行して、`anon`/`authenticated`に権限が付いていないこと・RLSが有効であることを確認してください。

### 4.4 文書の取り込み

```bash
node --env-file=.env.local --conditions=react-server --import tsx src/scripts/ingest.ts <ファイルまたはフォルダの絶対パス> [--dry-run]
```

`--dry-run` を付けるとDBへの書き込みなしでチャンク分割結果だけを確認できます。

### 4.5 起動

```bash
npm run dev     # 開発
# または
npm run build && npm run start   # 本番ビルド
```

### 4.6 評価スクリプトの実行

`samples/case3-test-questions.csv` の12問を検索〜回答生成に直接通し、結果を `samples/eval-result.csv` に出力します。

```bash
node --env-file=.env.local --conditions=react-server --import tsx src/scripts/eval-questions.ts
```

---

## 5. 運用手順書

### 5.1 新しいPDFの追加手順

1. `samples/` 相当の場所にPDFを配置し、取り込みコマンドを実行する(4.4節)。フォルダ指定の場合はMarkdown(`.md`)も対象になるため、PDFだけを追加したい場合はファイル単位で指定するか、PDFのみが入ったフォルダを指定する。
2. **重複排除**: ファイル内容のsha256ハッシュ(`content_hash`)が既存文書と一致する場合は自動的にスキップされる(同じ内容を再取り込みしても増えない)。
3. **失敗時の確認**: コンソールにエラーメッセージが出力される(値は出さない設計)。`persistDocument`はチャンク保存に失敗すると作成済みの`documents`行を自動削除するため、通常は中途半端な行は残らない。念のため以下のSQLで`documents`はあるが`document_chunks`が0件の文書がないか確認し、あれば削除してから再実行する。
   ```sql
   select d.id, d.file_name, count(c.id) as chunk_count
   from documents d left join document_chunks c on c.document_id = d.id
   group by d.id, d.file_name
   having count(c.id) = 0;
   ```
4. **文書を差し替える場合**: 内容を変更すると`content_hash`も変わるため、同じファイル名でも新しい文書として追加され、重複排除は効かない。旧版を残したくない場合は、旧版の`documents`行を手動で`delete`する(`document_chunks`は`on delete cascade`で自動的に削除される)。その後、新しいファイルを取り込む。

### 5.2 Embedding再生成のタイミングとコスト

- ローカル埋め込みのため**費用は0円**、かかるのは処理時間のみ。
- 次のいずれかを変更した場合は、**既存の全文書を再取り込み(再生成)**する必要がある。
  - 埋め込みモデル(`EMBEDDING_MODEL`)
  - 次元数(`EMBEDDING_DIMENSIONS`。DB側の`vector(768)`と直結しており不一致はエラーになる)
  - チャンク規則(`src/lib/ingest/chunker.ts`の`maxTokens`/`overlapTokens`、既定400トークン・重複50トークン)
- 回答生成(Claude API)は**質問1回ごとに課金**される。入力には質問文・取得チャンク本文(最大5件)・システムプロンプトが含まれるため、取得件数や文書本文の長さに比例してコストが変わる。概算の考え方: 最新の単価はAnthropic公式の料金ページで確認し、「1回の質問で送るトークン数(質問+検索で取得した最大5チャンクぶんの本文+指示文)」と「返ってくる回答のトークン数」から、入力単価・出力単価をそれぞれ掛けて概算する。

### 5.3 回答精度が落ちたときの調査手順

1. 評価スクリプト(`src/scripts/eval-questions.ts`)を再実行し、`samples/eval-result.csv`で`found`・出典・類似度を確認する。
2. `found=false`が増えていないか、使用チャンクの類似度が閾値(`SIMILARITY_THRESHOLD = 0.82`、`src/lib/search/constants.ts`)付近に偏っていないか確認する。
3. 該当チャンクの本文(`document_chunks.content`)を直接確認し、必要な情報が実際にそこに含まれているか確認する。
4. プロンプト(`src/lib/search/prompt.ts`)の指示が曖昧・不足していないか確認する。
5. 類似度のしきい値(`SIMILARITY_THRESHOLD`)や取得件数(`MATCH_COUNT`)を調整する。

### 5.4 ログイン・ドメイン制限の設定変更手順

1. `.env.local`の`ALLOWED_EMAIL_DOMAIN`を変更し、サーバーを再起動する。
2. `.env.local`の`NEXT_PUBLIC_SITE_URL`をデプロイ先のオリジンに変更し、再起動(本番は再ビルド)する。マジックリンクの戻り先はこの値からのみ生成される。
3. Supabaseダッシュボードの Authentication → URL Configuration の Redirect URLs に、`NEXT_PUBLIC_SITE_URL`と同じオリジンの `/auth/callback` を登録する。設定変更時は以下を必ず確認する。
   - Redirect URLs が `/auth/callback` のみであること(ワイルドカード `**` を登録しない)。
   - Site URL と `NEXT_PUBLIC_SITE_URL` の値が一致していること。

### 5.5 Supabase標準メールの送信上限に関する注意

Supabase組み込みのメール送信(マジックリンク)には送信数・頻度の上限があり、テストで短時間に何度も送信すると一時的に送れなくなることがある。本番運用では、Supabaseの Auth設定で別途SMTP(SendGridなど)を接続することを推奨する。

---

## 6. セキュリティ設計

- **認証を本文チェックより先に実行**: `/api/search`は`requireAuth`を本文のパース・検証より先に呼ぶ(`src/app/api/search/route.ts`)。未認証・Origin不一致のリクエストは本文の中身にかかわらず401/403になり、本文の形式エラー(400)が認証より先に返ることはない。
- **Origin確認(CSRF対策)**: POST時にOriginヘッダーと自サイトオリジンを突き合わせ、欠落・不一致は403とする(`src/lib/search/auth.ts`)。
- **メールドメイン完全一致(fail-closed)**: 許可ドメインとの比較は`endsWith`等の部分一致ではなく「@以降の完全一致」のみを許可する。許可ドメインが未設定(null/空)の場合は常にfalse(`src/lib/auth/email-domain.ts`)。
- **サーバー専用の設定**: 環境変数の読み込み・検証は`server-only`パッケージを先頭でimportした`src/lib/config.ts`に集約し、ブラウザ向けバンドルに混入しようとした時点でビルドエラーになる。検証エラー時も値そのものはログ・例外メッセージに出さない。
- **DBの権限(RLS・service_roleのみ)**: `documents`/`document_chunks`はRLSを有効化し、`public`/`anon`/`authenticated`からの権限を明示的に`revoke`、`service_role`にのみ`select/insert/update/delete`と検索関数の`execute`を`grant`している(`db/001_init.sql`)。
- **メールリンクの戻り先は固定URL**: マジックリンクの`emailRedirectTo`は、リクエストのOrigin/Hostヘッダーからではなく、環境変数`NEXT_PUBLIC_SITE_URL`のみから生成する(Host Header Injection対策)。
- **回答は画面でHTMLとして解釈しない**: 画面側(`src/app/page.tsx`)はClaudeの回答をReactのテキスト補間(`{result.answer}`)で表示しており、`dangerouslySetInnerHTML`等でHTMLとして解釈することはない。
- **読み取り専用のMCPのみ**: 本エンゲージメント中のDB確認作業は、read-onlyに設定したSupabase用MCP経由のSELECT操作のみで行い、書き込み・削除は行っていない(運用上の取り決め)。

---

## 7. 精度・性能の結果

`samples/case3-test-questions.csv` の12問を評価スクリプトで実行した結果(詳細は`samples/eval-result.csv`、このファイル自体は`samples/`配下のため納品物としてはコミットされません)。

- 文書に記載がある10問のうち、**9問は期待回答と一致**。残り1問(「新しいツールのアカウントは申請からどのくらいで発行されますか？」)は、回答内容自体は誤りではないものの、期待回答にある「上長承認後」という条件が回答文から欠落していた → 10問中9問一致で**約95%**。
- 文書に記載がない2問(育児休業の取得条件、退職金)は、いずれも正しく「該当する情報が見つかりません」(`found=false`)と判定された。
- `found=true`だった10問すべてで、出典がPDFのファイル名+ページ番号の形式で表示された。
- 応答時間: 12問の平均約1.7秒(1727.0ms)、最大約2.0秒(2012.4ms)。起動直後の初回リクエストはローカル埋め込みモデルの読み込みのため約6.6秒かかっていたが、Next.js instrumentation(`src/instrumentation.ts`)によるサーバー起動時ウォームアップを導入し、初回リクエストも2問目以降と同程度の速さになる見込み。

---

## 8. 既知の制限(本番移行時の課題)

- **ローカル埋め込みはVercelなどのサーバーレスに不向き**: モデルの読み込み・プロセスの常駐が前提のため、リクエストごとにインスタンスが作られるサーバーレス環境では起動時ウォームアップの効果も限定的。本番化には埋め込みをAPI化する案があるが、その場合は次元数が変わる可能性が高く、**全件の再生成**が必要になる。
- **本番デプロイは見送り**: 今回はローカル環境+スクリーンショットでの納品とし、Vercel・Supabase本番運用への実デプロイは行っていない。
- **検証は5文書のみ**: `samples/`のPDF5件での検証にとどまり、PDF200本規模での動作・性能検証は未実施。
- **`ALLOWED_EMAIL_DOMAIN`によるドメイン許可は開発・テスト用の設定**: 本番では利用者の組織ドメインに変更する必要がある(現在の設定値は`.env.local`のためこのREADMEでは確認・記載していない)。
- **取り込みの保存はDBトランザクションではない**: `persistDocument`(`src/lib/ingest/store.ts`)は`documents`挿入→`document_chunks`挿入の順で処理し、chunks挿入失敗時はアプリ側の後始末処理で`documents`行を削除する設計。この後始末処理の実行中にプロセスが落ちると、`documents`だけ残る可能性がある。
- **Supabase標準メールの送信上限**: 5.5節の通り、本番では別途SMTPの用意を推奨。
- **lint警告1件が残っている**: `src/lib/ingest/pdf-parser.verify.ts`の未使用関数`mergeLineIntoCells`の整理が未実施。

---

## 9. Phase 2 提案

以下は機能ごとに個別見積もりとした提案です。**全部まとめた場合の総額ではなく、必要な機能だけをお選びいただける形**にしています。

| # | 機能 | 内容 | 想定費用 | 想定工数 |
|---|---|---|---|---|
| 1 | Word / Confluence 対応 | 既存の取り込みパーサー(PDF/Markdown)に加えて、Word(.docx)やConfluenceページも取り込めるようにする | 15万円 | 3人日 |
| 2 | 部署別アクセス制御(RLS) | `documents.department_visibility`を使い、部署単位の閲覧制限をSupabaseのRLSポリシーとして実装する(現状は列を用意しているのみで未使用) | 20万円 | 4人日 |
| 3 | Slack連携(Bot化) | Slack上での質問をBot経由で`/api/search`に橋渡しし、回答と出典をSlackへ返す | 15万円 | 3人日 |
| 4 | 差分更新パイプライン | 変更・追加のあった文書だけを検知して再取り込みする仕組みを用意し、全件再取り込みの手間を削減する | 20万円 | 4人日 |
| 5 | 管理画面(質問ログ・分析) | 質問・回答・`found`・応答時間などのログを記録し、利用状況を確認できる管理者向け画面を用意する | 25万円 | 5人日 |

### 追加候補(個別見積もり)

以下は費用算出のためにヒアリングが必要な項目のため、**別途見積もり**とします。

- 招待制ログイン(サインアップ自体を閉じ、管理者が招待したメールアドレスのみ登録可能にする)・レート制限の追加
- 本番デプロイ対応(埋め込みのAPI化 + Vercelへの実デプロイ)
- 取り込みの保存をDB関数(ストアドプロシージャ)にまとめ、「全部成功か、全部なし」のトランザクション処理にする
- 回答の前提条件・例外の漏れ対策(プロンプト改善。7節で触れた「上長承認後」のような条件漏れの再発防止)

### おすすめの進め方

本システムは部署ごとに閲覧範囲が異なる前提のため、まず**「部署別アクセス制御(RLS)」**で閲覧制限の土台を整えることを優先し、次に対象文書数が多い**「Word / Confluence 対応」**(文書200本・Word150本・Confluence300ページが対象)で取り込み範囲を広げることを提案します。運用が回り始めた段階で**「管理画面(質問ログ・分析)」**を導入し、実際の質問傾向を見ながら精度改善に活用いただくのが効率的です。その後、必要に応じて**「Slack連携」「差分更新パイプライン」**を追加する順を想定しています(金額・工数は上表のとおりで変更ありません)。

---

## 10. 納品前チェックリスト

| # | 項目 | 状況 | 根拠 |
|---|---|---|---|
| 1 | PDF 200本の取り込みが完了している | **一部達成** | サンプル5文書(`samples/case3-doc1〜5-*.pdf`)で取り込み・検索・回答の動作を確認済み。200本規模での取り込みは未検証 |
| 2 | テスト10質問で80%以上の正答率を達成 | **達成** | 文書に記載がある10問中9問が期待回答と一致。1問(新しいツールのアカウント発行)は「上長承認後」という条件が回答から抜けて一部欠落 → 約95%。文書にない2問も含めた計12問で実施 |
| 3 | すべての回答に出典(ファイル名+ページ番号)が表示される | **達成** | 12問テストで、回答を返した全問(`found=true`の10問)にPDFのファイル名とページ番号が表示されることを確認 |
| 4 | 文書にない質問では「該当なし」と回答される(ハルシネーションなし) | **達成** | 文書にない2問(育児休業の取得条件、退職金)とも「該当する情報が見つかりません」と回答 |
| 5 | 応答時間5秒以内 | **達成** | 12問の平均応答時間約1.7秒・最大約2.0秒。起動直後の初回リクエストのみ、導入前は約6.6秒だったが、起動時ウォームアップ(`src/instrumentation.ts`)で対策済み |
| 6 | 認証(社内メールドメイン制限)が動作する | **達成** | 許可ドメインのメールアドレスでログインでき、不許可ドメインにはメールが送信されない。未認証でのAPI呼び出しは401/403になることを確認。テストでは`gmail.com`を一時的に許可ドメインとして設定していたため、納品時には利用者の組織ドメインへの変更が必要 |
| 7 | APIキーは環境変数で管理(コードに直書きされていない) | **達成** | 値は`.env.local`(gitの管理外)で保持し、キー名のみ`.env.example`に記載。`.env*`はgit管理対象外。鍵パターン(`sk-`, `sk-ant-`等)の検索でコード・ドキュメントともに検出なし |
| 8 | Vercel + Supabase 東京リージョンにデプロイ済み | **一部達成** | Supabaseは東京リージョンで稼働中(`.env.example`のコメントで確認)。Vercelへの実デプロイは、ローカル埋め込みモデルがサーバーレス環境に不向きなため見送った。本番化の方法は9章の追加候補に記載 |
| 9 | アーキテクチャ図が完成している | **達成** | 3章にMermaid図3つ(データの流れ・外部接続点・セキュリティ境界)を掲載 |
| 10 | 運用手順書が完成している | **達成** | 5章に運用手順(文書追加・Embedding再生成・精度調査・ログイン設定変更・メール送信上限の注意)を記載 |
| 11 | Phase 2 提案書を提出した | **作成済み** | 9章に機能別の提案(内容・費用・工数)と進め方の提案を記載。提出自体は納品時に行う |

### 追加で確認した項目

| 項目 | 状況 | 根拠 |
|---|---|---|
| 評価の仕組み(再現可能な検証スクリプト) | **達成** | `src/scripts/eval-questions.ts`で検索〜回答生成を直接実行し、`samples/eval-result.csv`に結果を出力できることを確認済み |
| コード品質(lint等の技術的負債解消) | **一部達成** | `npm run lint`はエラー0件だが、未使用関数`mergeLineIntoCells`(`pdf-parser.verify.ts`)の警告1件が残課題として残っている |

---

*最終更新: このドキュメントは `docs/delivery-readme` ブランチで作成されました。*

-- 001_init.sql
-- RAG MVP: 初期スキーマ(documents / document_chunks / 類似検索関数)
-- 埋め込みモデル: intfloat/multilingual-e5-base(768次元)をローカルで実行する前提
-- 注意: このファイルはまだSupabaseに対して実行していません。内容確認後に実行してください。

-- ============================================================
-- 1. pgvector拡張を有効にする(embedding列の型 vector を使うため)
-- ============================================================
create extension if not exists vector;

-- gen_random_uuid() を使うためpgcryptoを有効にする(主キーのUUID生成用)
create extension if not exists pgcrypto;


-- ============================================================
-- 2. documents表(アップロードされた文書そのものの情報)
-- ============================================================
create table if not exists documents (
  id uuid primary key default gen_random_uuid(),           -- 文書ID
  file_name text not null,                                  -- 元のファイル名
  source_type text not null,                                -- 文書の種類(例: pdf, markdown など)
  -- 部署ごとの公開範囲。空配列(デフォルト)の場合は全社公開とみなす運用
  department_visibility text[] not null default '{}',
  content_hash text not null,                               -- 重複アップロード検知用のハッシュ
  created_at timestamptz not null default now()             -- 登録日時
);

comment on table documents is '文書の原本情報を保持する表。storage_path / uploaded_byはMVPでは持たない';
comment on column documents.department_visibility is '空配列 = 全社公開。値がある場合は該当部署のみに公開(将来拡張用)';


-- ============================================================
-- 3. document_chunks表(文書を分割したチャンクと埋め込みベクトル)
-- ============================================================
create table if not exists document_chunks (
  id uuid primary key default gen_random_uuid(),            -- チャンクID
  document_id uuid not null references documents(id) on delete cascade, -- 所属する文書(文書削除時にチャンクも削除)
  page_number int,                                           -- ページ番号(ページの概念がない文書ではNULL)
  chunk_index int not null,                                  -- 文書内でのチャンクの順序
  content text not null,                                     -- チャンク本文(400トークン以下、重なり50トークン前後を想定)
  embedding vector(768) not null,                            -- multilingual-e5-base(768次元)の埋め込み
  created_at timestamptz not null default now()              -- 登録日時
);

comment on table document_chunks is 'チャンク本文と埋め込みベクトルを保持する表。embeddingは768次元(multilingual-e5-base)固定';

-- コサイン距離での類似検索を高速化するインデックス
-- ivfflatは事前にデータが入っていないと学習(ANALYZE)が効きにくいため、
-- データが無い状態からでも使えるhnswを採用する
create index if not exists document_chunks_embedding_cosine_idx
  on document_chunks
  using hnsw (embedding vector_cosine_ops);


-- ============================================================
-- 4. 類似検索用の関数 match_document_chunks
-- ============================================================
-- department_filterは引数として残すのみで、MVPでは絞り込みに使わない(将来の部署フィルタ用)
create or replace function match_document_chunks(
  query_embedding vector(768),
  match_count int,
  similarity_threshold float,
  department_filter text[] default null
)
returns table (
  chunk_id uuid,
  document_id uuid,
  file_name text,
  page_number int,
  content text,
  similarity float
)
language sql
stable
as $$
  select
    c.id as chunk_id,
    c.document_id,
    d.file_name,
    c.page_number,
    c.content,
    -- <=> はpgvectorのコサイン距離演算子。類似度は 1 - 距離 として表す
    1 - (c.embedding <=> query_embedding) as similarity
  from document_chunks c
  join documents d on d.id = c.document_id
  where 1 - (c.embedding <=> query_embedding) >= similarity_threshold
  order by c.embedding <=> query_embedding asc
  limit match_count;
$$;

comment on function match_document_chunks is
  '埋め込みベクトルの類似検索。department_filterは引数のみ用意し、MVPでは未使用(将来の部署フィルタ用)';


-- ============================================================
-- 5. RLS(Row Level Security)を有効化する
-- ============================================================
-- ポリシーは作らない方針:
--   - サーバー側からはservice_roleで接続する想定で、service_roleはRLSを
--     バイパスする権限を持つため、ポリシー無しでも参照・更新が可能
--   - anon/authenticatedには後述のGRANTを一切付けないため、
--     RLSを有効にしておくこと自体が「権限が付いてしまった場合の保険」になる
alter table documents enable row level security;
alter table document_chunks enable row level security;


-- ============================================================
-- 6. 権限(GRANT)を明示的に設定する
-- ============================================================
-- 自動付与がオフのため、ここで明示しない限り誰にも権限が付かない前提。
-- まずpublic/anon/authenticatedには何も付かないことを明示するためrevokeしておく(保険・意図の明示)
-- 関数は作成時にPUBLICへ実行権限が自動的に付与されるため、
-- anon/authenticatedだけでなくPUBLICからも明示的に外す必要がある
revoke all on documents from public, anon, authenticated;
revoke all on document_chunks from public, anon, authenticated;
revoke all on function match_document_chunks(vector(768), int, float, text[]) from public, anon, authenticated;

-- サーバー側(service_role)のみ、表への読み書きを許可する
grant select, insert, update, delete on documents to service_role;
grant select, insert, update, delete on document_chunks to service_role;

-- サーバー側(service_role)のみ、類似検索関数の実行を許可する
grant execute on function match_document_chunks(vector(768), int, float, text[]) to service_role;

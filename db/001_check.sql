-- 001_check.sql
-- 001_init.sql を実行した後に、権限とRLSが意図どおりになっているかを確認するための読み取り専用SQL
-- 注意: このファイルはまだSupabaseに対して実行していません。001_init.sqlの実行後に手動で実行してください。
-- このSQL自体はテーブル・関数を変更しません(SELECTのみ)。

-- ============================================================
-- 期待される結果
-- ------------------------------------------------------------
-- has_table_privilege  : anon = false, authenticated = false, service_role = true
-- has_function_privilege: anon = false, authenticated = false, service_role = true
-- relrowsecurity(RLS)  : documents = true, document_chunks = true
-- ============================================================


-- ------------------------------------------------------------
-- 1. documents表のSELECT権限(ロールごと)
-- ------------------------------------------------------------
select
  'documents' as target,
  'anon' as role_name,
  has_table_privilege('anon', 'documents', 'select') as can_select
union all
select
  'documents', 'authenticated',
  has_table_privilege('authenticated', 'documents', 'select')
union all
select
  'documents', 'service_role',
  has_table_privilege('service_role', 'documents', 'select');


-- ------------------------------------------------------------
-- 2. document_chunks表のSELECT権限(ロールごと)
-- ------------------------------------------------------------
select
  'document_chunks' as target,
  'anon' as role_name,
  has_table_privilege('anon', 'document_chunks', 'select') as can_select
union all
select
  'document_chunks', 'authenticated',
  has_table_privilege('authenticated', 'document_chunks', 'select')
union all
select
  'document_chunks', 'service_role',
  has_table_privilege('service_role', 'document_chunks', 'select');


-- ------------------------------------------------------------
-- 3. match_document_chunks関数のEXECUTE権限(ロールごと)
-- ------------------------------------------------------------
select
  'match_document_chunks' as target,
  'anon' as role_name,
  has_function_privilege('anon', 'match_document_chunks(vector(768), int, float, text[])', 'execute') as can_execute
union all
select
  'match_document_chunks', 'authenticated',
  has_function_privilege('authenticated', 'match_document_chunks(vector(768), int, float, text[])', 'execute')
union all
select
  'match_document_chunks', 'service_role',
  has_function_privilege('service_role', 'match_document_chunks(vector(768), int, float, text[])', 'execute');


-- ------------------------------------------------------------
-- 4. RLSが有効になっているか(documents / document_chunks)
-- ------------------------------------------------------------
select
  relname as table_name,
  relrowsecurity as rls_enabled
from pg_class
where relname in ('documents', 'document_chunks');

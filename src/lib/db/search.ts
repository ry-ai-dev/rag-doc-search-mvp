import 'server-only';
import { getSupabaseAdminClient } from '@/lib/db/client';
import type { SearchResultItem } from '@/lib/types';

export interface MatchDocumentChunksParams {
  queryEmbedding: number[]; // 長さ768必須(db/001_init.sqlのvector(768)と一致)
  matchCount: number;
  similarityThreshold: number;
  departmentFilter?: string[] | null; // MVPでは常にnull想定。型のみ用意(未活用)
}

// db/001_init.sql の match_document_chunks の戻り値の生の行形式(snake_case)
interface MatchDocumentChunksRow {
  chunk_id: string;
  document_id: string;
  file_name: string;
  page_number: number | null;
  content: string;
  similarity: number;
}

/**
 * match_document_chunks RPCの型付きラッパー。
 * embedding生成はしない(呼び出し側がembedQuery()した結果を渡す)。
 * 閾値のデフォルト決定・レスポンス整形・department_filterの活用ロジックはsearch実装者の担当。
 */
export async function matchDocumentChunks(
  params: MatchDocumentChunksParams
): Promise<SearchResultItem[]> {
  if (params.queryEmbedding.length !== 768) {
    throw new Error(
      `queryEmbeddingは長さ768である必要があります(受け取った長さ: ${params.queryEmbedding.length})`
    );
  }

  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase.rpc('match_document_chunks', {
    query_embedding: params.queryEmbedding,
    match_count: params.matchCount,
    similarity_threshold: params.similarityThreshold,
    department_filter: params.departmentFilter ?? null,
  });

  if (error) {
    throw new Error(`match_document_chunks RPCの呼び出しに失敗しました: ${error.message}`);
  }

  return ((data ?? []) as MatchDocumentChunksRow[]).map((row) => ({
    chunkId: row.chunk_id,
    documentId: row.document_id,
    fileName: row.file_name,
    pageNumber: row.page_number,
    content: row.content,
    similarity: row.similarity,
  }));
}

import 'server-only';
import { getSupabaseAdminClient } from '@/lib/db/client';

export interface NewDocumentInput {
  fileName: string;
  sourceType: string;
  contentHash: string;
}

export interface ChunkToPersist {
  chunkIndex: number;
  pageNumber: number | null;
  content: string;
  embedding: number[];
}

/** content_hashが一致する既存文書があればそのidを返す(なければnull)。 */
export async function findExistingDocumentIdByHash(contentHash: string): Promise<string | null> {
  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase
    .from('documents')
    .select('id')
    .eq('content_hash', contentHash)
    .maybeSingle();

  if (error) {
    throw new Error(`content_hashの重複確認に失敗しました: ${error.message}`);
  }

  return data?.id ?? null;
}

async function insertDocument(input: NewDocumentInput): Promise<string> {
  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase
    .from('documents')
    .insert({
      file_name: input.fileName,
      source_type: input.sourceType,
      content_hash: input.contentHash,
      department_visibility: [], // 空配列 = 全社公開
    })
    .select('id')
    .single();

  if (error || !data) {
    throw new Error(`documentsへの保存に失敗しました: ${error?.message ?? '不明なエラー'}`);
  }

  return data.id;
}

async function insertChunks(documentId: string, chunks: ChunkToPersist[]): Promise<void> {
  if (chunks.length === 0) return;

  const supabase = getSupabaseAdminClient();
  const rows = chunks.map((chunk) => ({
    document_id: documentId,
    page_number: chunk.pageNumber,
    chunk_index: chunk.chunkIndex,
    content: chunk.content,
    embedding: chunk.embedding,
  }));

  const { error } = await supabase.from('document_chunks').insert(rows);
  if (error) {
    throw new Error(`document_chunksへの保存に失敗しました: ${error.message}`);
  }
}

async function deleteDocument(documentId: string): Promise<void> {
  const supabase = getSupabaseAdminClient();
  // document_chunksは on delete cascade のため、documentsの削除だけで両方消える
  const { error } = await supabase.from('documents').delete().eq('id', documentId);
  if (error) {
    throw new Error(
      `不整合解消のためのdocument削除に失敗しました(document_id: ${documentId}): ${error.message}`
    );
  }
}

/**
 * documents → document_chunks の順で保存する。
 * document_chunksの保存に失敗した場合は、作成済みのdocumentを削除して不整合を残さない。
 */
export async function persistDocument(input: NewDocumentInput, chunks: ChunkToPersist[]): Promise<string> {
  const documentId = await insertDocument(input);

  try {
    await insertChunks(documentId, chunks);
  } catch (err) {
    await deleteDocument(documentId);
    throw err;
  }

  return documentId;
}

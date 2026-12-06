import 'server-only';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { getEmbeddingProvider } from '@/lib/embedding';
import { chunkBlocks, DEFAULT_CHUNKER_OPTIONS, type ChunkerOptions } from '@/lib/ingest/chunker';
import { computeContentHash } from '@/lib/ingest/hash';
import { getParserForFile } from '@/lib/ingest/parser';
import { findExistingDocumentIdByHash, persistDocument } from '@/lib/ingest/store';

export interface ChunkPreview {
  pageNumber: number | null;
  chunkIndex: number;
  tokenCount: number;
  /** 表を含むチャンクは全文、それ以外は先頭60文字。 */
  preview: string;
}

export interface IngestResult {
  fileName: string;
  skipped: boolean;
  chunkCount: number;
  maxTokenCount: number;
  /** --dry-run時のみ設定する(本文プレビュー)。 */
  chunkPreviews?: ChunkPreview[];
}

const SOURCE_TYPE_BY_EXTENSION: Record<string, string> = {
  '.md': 'markdown',
  '.pdf': 'pdf',
};

/** チャンク本文にMarkdown表の行("| a | b |")が含まれるかどうかの簡易判定(dry-run表示専用)。 */
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/m;

function buildChunkPreview(draft: { pageNumber: number | null; content: string; tokenCount: number }, chunkIndex: number): ChunkPreview {
  const isTable = TABLE_ROW_RE.test(draft.content);
  return {
    pageNumber: draft.pageNumber,
    chunkIndex,
    tokenCount: draft.tokenCount,
    preview: isTable ? draft.content : draft.content.slice(0, 60),
  };
}

/**
 * 1ファイルを取り込む(重複チェック→解析→チャンク化→埋め込み→保存)。
 * 値や本文を直接console出力しない(呼び出し側がIngestResultのみを表示する前提。
 * ただしdryRun時のchunkPreviewsは呼び出し側が意図的に表示するためのものなので対象外)。
 *
 * dryRun=trueの場合: DBへの書き込み(重複チェックの読み取りも含む)と埋め込みモデルの
 * 呼び出し(モデル読み込み)を行わない。トークン数の計算(チャンク化)は行う。
 */
export async function ingestFile(
  filePath: string,
  options: ChunkerOptions = DEFAULT_CHUNKER_OPTIONS,
  dryRun = false
): Promise<IngestResult> {
  const fileName = path.basename(filePath);
  const fileBuffer = await readFile(filePath);
  const contentHash = computeContentHash(fileBuffer);

  if (!dryRun) {
    const existingDocumentId = await findExistingDocumentIdByHash(contentHash);
    if (existingDocumentId) {
      return { fileName, skipped: true, chunkCount: 0, maxTokenCount: 0 };
    }
  }

  const parser = await getParserForFile(filePath);
  const parsed = await parser.parse(filePath);

  const drafts = await chunkBlocks(parsed.blocks, options);
  if (drafts.length === 0) {
    throw new Error(`チャンクが0件になりました(本文が空の可能性があります): ${fileName}`);
  }

  const maxTokenCount = Math.max(...drafts.map((d) => d.tokenCount));

  if (dryRun) {
    const chunkPreviews = drafts.map((draft, index) => buildChunkPreview(draft, index));
    return { fileName, skipped: false, chunkCount: drafts.length, maxTokenCount, chunkPreviews };
  }

  const embeddings = await getEmbeddingProvider().embedPassages(drafts.map((d) => d.content));
  if (embeddings.length !== drafts.length) {
    throw new Error(
      `埋め込みの件数(${embeddings.length})がチャンク数(${drafts.length})と一致しません: ${fileName}`
    );
  }

  const ext = path.extname(filePath).toLowerCase();
  const sourceType = SOURCE_TYPE_BY_EXTENSION[ext] ?? ext.replace(/^\./, '');

  await persistDocument(
    { fileName, sourceType, contentHash },
    drafts.map((draft, index) => ({
      chunkIndex: index,
      pageNumber: draft.pageNumber,
      content: draft.content,
      embedding: embeddings[index],
    }))
  );

  return { fileName, skipped: false, chunkCount: drafts.length, maxTokenCount };
}

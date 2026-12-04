import 'server-only';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { getEmbeddingProvider } from '@/lib/embedding';
import { chunkBlocks, DEFAULT_CHUNKER_OPTIONS, type ChunkerOptions } from '@/lib/ingest/chunker';
import { computeContentHash } from '@/lib/ingest/hash';
import { getParserForFile } from '@/lib/ingest/parser';
import { findExistingDocumentIdByHash, persistDocument } from '@/lib/ingest/store';

export interface IngestResult {
  fileName: string;
  skipped: boolean;
  chunkCount: number;
  maxTokenCount: number;
}

const SOURCE_TYPE_BY_EXTENSION: Record<string, string> = {
  '.md': 'markdown',
};

/**
 * 1ファイルを取り込む(重複チェック→解析→チャンク化→埋め込み→保存)。
 * 値や本文を直接console出力しない(呼び出し側がIngestResultのみを表示する前提)。
 */
export async function ingestFile(
  filePath: string,
  options: ChunkerOptions = DEFAULT_CHUNKER_OPTIONS
): Promise<IngestResult> {
  const fileName = path.basename(filePath);
  const fileBuffer = await readFile(filePath);
  const contentHash = computeContentHash(fileBuffer);

  const existingDocumentId = await findExistingDocumentIdByHash(contentHash);
  if (existingDocumentId) {
    return { fileName, skipped: true, chunkCount: 0, maxTokenCount: 0 };
  }

  const parser = await getParserForFile(filePath);
  const parsed = await parser.parse(filePath);

  const drafts = await chunkBlocks(parsed.blocks, options);
  if (drafts.length === 0) {
    throw new Error(`チャンクが0件になりました(本文が空の可能性があります): ${fileName}`);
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
      pageNumber: null, // Markdownはページの概念がないため常にnull(PDF対応時に値が入る)
      content: draft.content,
      embedding: embeddings[index],
    }))
  );

  const maxTokenCount = Math.max(...drafts.map((d) => d.tokenCount));
  return { fileName, skipped: false, chunkCount: drafts.length, maxTokenCount };
}

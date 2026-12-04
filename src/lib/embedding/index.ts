import 'server-only';
import { serverConfig } from '@/lib/config';
import { LocalE5EmbeddingProvider } from '@/lib/embedding/e5-provider';
import type { EmbeddingProvider } from '@/lib/embedding/provider';

let cachedProvider: EmbeddingProvider | null = null;

/**
 * EMBEDDING_PROVIDERの値に応じて実装を切り替えるファクトリ。
 * ingest/searchはこの関数経由で取得し、具象クラス名を直接importしない。
 */
export function getEmbeddingProvider(): EmbeddingProvider {
  if (cachedProvider) {
    return cachedProvider;
  }

  switch (serverConfig.embeddingProvider) {
    case 'local':
      cachedProvider = new LocalE5EmbeddingProvider();
      return cachedProvider;
    default:
      throw new Error(`未対応のEMBEDDING_PROVIDERです: ${serverConfig.embeddingProvider}`);
  }
}

import 'server-only';
import { pipeline } from '@huggingface/transformers';
import type { FeatureExtractionPipeline } from '@huggingface/transformers';
import { serverConfig } from '@/lib/config';
import type { EmbeddingProvider } from '@/lib/embedding/provider';

/**
 * ローカル実行のintfloat/multilingual-e5-base用のEmbeddingProvider実装。
 * e5系モデルの作法("passage: "/"query: "接頭辞、mean pooling + L2正規化)をここに隠蔽する。
 *
 * 注意: 内部でonnxruntime-nodeのネイティブバインディングを使うため、Node.jsランタイム専用
 * (Edge Runtimeでは動かない)。このファイルを使うAPI route/サーバーアクションは
 * `export const runtime = 'nodejs'`(デフォルト)を維持すること。
 */
export class LocalE5EmbeddingProvider implements EmbeddingProvider {
  private extractorPromise: Promise<FeatureExtractionPipeline> | null = null;

  private getExtractor(): Promise<FeatureExtractionPipeline> {
    if (!this.extractorPromise) {
      this.extractorPromise = pipeline('feature-extraction', serverConfig.embeddingModel, {
        cache_dir: serverConfig.embeddingCacheDir,
        dtype: serverConfig.embeddingDtype,
      });
    }
    return this.extractorPromise;
  }

  private async embedWithPrefix(texts: string[], prefix: 'passage' | 'query'): Promise<number[][]> {
    const extractor = await this.getExtractor();
    const prefixed = texts.map((text) => `${prefix}: ${text}`);
    const output = await extractor(prefixed, { pooling: 'mean', normalize: true });
    const vectors = output.tolist() as number[][];

    for (const vector of vectors) {
      if (vector.length !== serverConfig.embeddingDimensions) {
        throw new Error(
          `embeddingの次元数が想定(${serverConfig.embeddingDimensions})と異なります(実際: ${vector.length})`
        );
      }
    }

    return vectors;
  }

  async embedPassages(texts: string[]): Promise<number[][]> {
    return this.embedWithPrefix(texts, 'passage');
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.embedWithPrefix([text], 'query');
    return vector;
  }
}

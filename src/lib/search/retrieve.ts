import "server-only";
import { getEmbeddingProvider } from "@/lib/embedding";
import { matchDocumentChunks } from "@/lib/db/search";
import { MATCH_COUNT, SIMILARITY_THRESHOLD } from "@/lib/search/constants";
import type { SearchResultItem } from "@/lib/types";

export interface RetrieveResult {
  chunks: SearchResultItem[];
  embeddingMs: number;
  searchMs: number;
  // ローカルE5モデルはプロセス内で遅延読み込みされるため、初回呼び出しはモデル読み込み分だけ遅くなる。
  isFirstEmbeddingCallInProcess: boolean;
}

// プロセス内で embedQuery を呼んだかどうかのフラグ(応答時間の「初回/2回目以降」計測用)。
let hasEmbeddedOnce = false;

/**
 * 質問文をベクトル化し、類似チャンクを取得する。
 * embedding/** や db/search.ts(土台ファイル)は変更せず、ここから呼び出すだけにする。
 */
export async function retrieveRelevantChunks(question: string): Promise<RetrieveResult> {
  const isFirstEmbeddingCallInProcess = !hasEmbeddedOnce;
  hasEmbeddedOnce = true;

  const embeddingStart = performance.now();
  const queryEmbedding = await getEmbeddingProvider().embedQuery(question);
  const embeddingMs = performance.now() - embeddingStart;

  const searchStart = performance.now();
  const chunks = await matchDocumentChunks({
    queryEmbedding,
    matchCount: MATCH_COUNT,
    similarityThreshold: SIMILARITY_THRESHOLD,
    departmentFilter: null,
  });
  const searchMs = performance.now() - searchStart;

  // しきい値調整用: 実データ投入後、必要に応じて一時的にコメントを外して類似度を確認する。
  // console.debug('[search] raw similarities', chunks.map((c) => c.similarity));

  return { chunks, embeddingMs, searchMs, isFirstEmbeddingCallInProcess };
}

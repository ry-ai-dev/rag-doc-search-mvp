import 'server-only';
import { AutoTokenizer, type PreTrainedTokenizer } from '@huggingface/transformers';
import { serverConfig } from '@/lib/config';

let tokenizerPromise: Promise<PreTrainedTokenizer> | null = null;

/**
 * 埋め込みモデル(serverConfig.embeddingModel)と同じトークナイザーをロードする(シングルトン)。
 * embedding/e5-provider.tsが使うpipeline()とは別経路だが、同じモデル名・同じcache_dirを使うため
 * 実際にモデルへ入るトークン数と一致する。
 */
function getTokenizer(): Promise<PreTrainedTokenizer> {
  if (!tokenizerPromise) {
    tokenizerPromise = AutoTokenizer.from_pretrained(serverConfig.embeddingModel, {
      cache_dir: serverConfig.embeddingCacheDir,
    });
  }
  return tokenizerPromise;
}

/**
 * チャンク本文のトークン数を数える(特殊トークン込み)。
 * "passage: "接頭辞はembedding側の実装詳細なので、ここでは含めない
 * (チャンク本文そのものが400トークン以下であることを保証する対象)。
 */
export async function countTokens(text: string): Promise<number> {
  const tokenizer = await getTokenizer();
  return tokenizer.encode(text, { add_special_tokens: true }).length;
}

/** 重なり抽出やハード分割で使う、特殊トークンを含まないID列への変換。 */
export async function encodeTokens(text: string): Promise<number[]> {
  const tokenizer = await getTokenizer();
  return tokenizer.encode(text, { add_special_tokens: false });
}

/** encodeTokensで得たID列をテキストに戻す(特殊トークンは含まれない前提)。 */
export async function decodeTokens(ids: number[]): Promise<string> {
  const tokenizer = await getTokenizer();
  return tokenizer.decode(ids, { skip_special_tokens: true });
}

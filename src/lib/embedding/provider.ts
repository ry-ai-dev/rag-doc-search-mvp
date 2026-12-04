export interface EmbeddingProvider {
  /**
   * 文書チャンク本文(複数)をベクトル化する(ingest用)。
   * 実装内部で"passage: "接頭辞付与とL2正規化を行う。呼び出し側は生のチャンク本文を渡すだけでよい。
   */
  embedPassages(texts: string[]): Promise<number[][]>;

  /**
   * 検索クエリ文字列をベクトル化する(search用)。
   * 実装内部で"query: "接頭辞付与とL2正規化を行う。呼び出し側は生のクエリ文字列を渡すだけでよい。
   */
  embedQuery(text: string): Promise<number[]>;
}

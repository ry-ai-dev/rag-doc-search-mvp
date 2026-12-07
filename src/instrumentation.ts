/**
 * サーバー起動時フック(Next.js instrumentation)。
 *
 * 目的: ローカルE5埋め込みモデルの初回読み込み(数秒かかる)を、最初のリクエストを
 * 待たずにサーバー起動時に済ませておく(ウォームアップ)。これにより起動後最初の
 * /api/search リクエストも2問目以降と同程度の速さになる。
 *
 * 注意: これは`next dev`/`next start`のような単一の長命プロセスを前提にした最適化。
 * Vercelなどのサーバーレス環境ではインスタンスがリクエストごと/コールドスタートごとに
 * 作り直されるため、ここでのウォームアップの効果は限定的(次のコールドスタートでは
 * また読み込みが発生する)。
 */
export async function register(): Promise<void> {
  // Edge Runtimeではローカル埋め込みモデル(onnxruntime-nodeのネイティブバインディング)が
  // 動かないため、Node.jsランタイムの時だけ実行する。
  if (process.env.NEXT_RUNTIME !== 'nodejs') {
    return;
  }

  try {
    const { getEmbeddingProvider } = await import('@/lib/embedding');
    await getEmbeddingProvider().embedQuery('warmup');
  } catch {
    // 起動は止めない。詳細(環境変数・スタックトレース等)はログに出さない。
    console.error('[instrumentation] ウォームアップに失敗');
  }
}

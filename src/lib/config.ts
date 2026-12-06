/**
 * サーバー専用の環境変数の読み込み・検証の唯一の入口。
 *
 * `server-only` を先頭でimportしているため、ブラウザ向けバンドルに含まれようとした
 * 瞬間にビルドエラーになる(Next.jsのApp Router/Route Handler/Server Actionから使う前提)。
 *
 * tsxで動かす取り込み(ingest)スクリプトなど、Next.jsのビルドを経由しない場面でこの
 * ファイルをimportする場合は、Node.jsの`--conditions=react-server`フラグを付けて実行する。
 * これは`server-only`パッケージがexports条件として公式に用意している「サーバー実行環境で
 * あることの宣言」であり、hackではなくNext.js自身がRSCビルド時に使っているのと同じ仕組み。
 * (`--conditions`を付けずに実行するとこのファイルは意図的にthrowする — 防御は弱めない)
 *
 *   node --env-file=.env.local --conditions=react-server --import tsx <script.ts>
 *
 * `--env-file=.env.local` はNode.js組み込みの環境変数読み込み機能(Node 20.6+で安定)。
 * Next.js自体は`next dev`/`next build`が.env.localを自動読み込みするため、アプリ側では
 * このフラグは不要(スクリプト実行時のみ必要)。
 */
import 'server-only';
import { z } from 'zod';

const envSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  ANTHROPIC_API_KEY: z.string().min(1),
  EMBEDDING_PROVIDER: z.literal('local'),
  EMBEDDING_MODEL: z.string().min(1),
  EMBEDDING_DIMENSIONS: z.coerce.number().int(),
  EMBEDDING_CACHE_DIR: z.string().min(1),
  EMBEDDING_DTYPE: z.enum(['q8', 'fp32', 'fp16']),
  ALLOWED_EMAIL_DOMAIN: z.string().optional(),
  NEXT_PUBLIC_SITE_URL: z.string().url(),
});

export interface ServerConfig {
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  anthropicApiKey: string;
  embeddingProvider: 'local';
  embeddingModel: string;
  embeddingDimensions: number;
  embeddingCacheDir: string;
  embeddingDtype: 'q8' | 'fp32' | 'fp16';
  allowedEmailDomain: string | null;
  // マジックリンク等のemailRedirectToに使う固定オリジン(スキーム+ホスト+ポート、末尾スラッシュなし)。
  // リクエストのOrigin/HostヘッダーからではなくここからのみURLを組み立てる(Host Header Injection対策)。
  siteUrl: string;
}

function parseServerConfig(): ServerConfig {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    // 値は絶対にエラーメッセージへ含めない。変数名(path)のみを列挙する。
    const missingOrInvalidKeys = [...new Set(result.error.issues.map((issue) => String(issue.path[0])))];
    throw new Error(
      `必須の環境変数が未設定または不正です(値は表示しません): ${missingOrInvalidKeys.join(', ')}`
    );
  }

  const env = result.data;

  // db/001_init.sqlのembedding vector(768)と不一致を即検知する(値は出さない)。
  if (env.EMBEDDING_DIMENSIONS !== 768) {
    throw new Error('EMBEDDING_DIMENSIONSは768固定である必要があります(db/001_init.sqlのvector(768)と一致させるため)');
  }

  // new URL()でパース不能な値はzodのurl()チェックをすでに通過しているため通常発生しないが、
  // 念のためoriginの再計算(末尾スラッシュ除去・正規化)でも失敗したらfail-closedで止める。
  let siteUrlParsed: URL;
  try {
    siteUrlParsed = new URL(env.NEXT_PUBLIC_SITE_URL);
  } catch {
    throw new Error('NEXT_PUBLIC_SITE_URLが不正なURLです(値は表示しません)');
  }

  // next buildは実際のデプロイ先に関わらず常にNODE_ENV=productionになるため、
  // 「本番かどうか」の判定にはNODE_ENVではなくホスト名(localhost/127.0.0.1か否か)を使う。
  const isLocalHost = siteUrlParsed.hostname === 'localhost' || siteUrlParsed.hostname === '127.0.0.1';
  if (!isLocalHost && siteUrlParsed.protocol !== 'https:') {
    throw new Error('NEXT_PUBLIC_SITE_URLはlocalhost以外ではhttps://で始まる必要があります');
  }

  const siteUrl = siteUrlParsed.origin;

  return {
    supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
    supabaseServiceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
    anthropicApiKey: env.ANTHROPIC_API_KEY,
    embeddingProvider: env.EMBEDDING_PROVIDER,
    embeddingModel: env.EMBEDDING_MODEL,
    embeddingDimensions: env.EMBEDDING_DIMENSIONS,
    embeddingCacheDir: env.EMBEDDING_CACHE_DIR,
    embeddingDtype: env.EMBEDDING_DTYPE,
    allowedEmailDomain: env.ALLOWED_EMAIL_DOMAIN ?? null,
    siteUrl,
  };
}

// モジュール読み込み時に一度だけ検証する(fail fast)。
export const serverConfig: ServerConfig = parseServerConfig();

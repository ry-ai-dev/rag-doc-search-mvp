/**
 * クライアント(ブラウザ)で読んでよい値のみを公開する入口。
 * `server-only` はimportしない。`NEXT_PUBLIC_`接頭辞の変数はNext.jsのビルド時に
 * 静的解析でインライン化されるため、`process.env.NEXT_PUBLIC_...`は分割代入せず
 * リテラルのまま参照する。
 *
 * 現時点のingest/search実装では未使用(将来のSupabase Authログイン機能用の土台)。
 */
import { z } from 'zod';

const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().min(1),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
});

export interface PublicConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
}

function parsePublicConfig(): PublicConfig {
  const result = publicEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });

  if (!result.success) {
    const missingOrInvalidKeys = [...new Set(result.error.issues.map((issue) => String(issue.path[0])))];
    throw new Error(
      `必須の環境変数が未設定または不正です(値は表示しません): ${missingOrInvalidKeys.join(', ')}`
    );
  }

  return {
    supabaseUrl: result.data.NEXT_PUBLIC_SUPABASE_URL,
    supabaseAnonKey: result.data.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  };
}

export const publicConfig: PublicConfig = parsePublicConfig();

import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { publicConfig } from '@/lib/config.public';

/**
 * Server Component・Route Handler・Server Action用のSupabaseクライアント。
 * NEXT_PUBLIC_の公開キー(anon)のみを使う(service_role等は使わない)。
 *
 * Server Componentからの呼び出しではCookieの書き込み(setAll)が仕様上失敗するため、
 * 例外を握りつぶす(@supabase/ssr公式パターン)。実際のセッション更新は
 * src/lib/supabase/session.ts(src/proxy.tsから呼ぶ)が担う。
 */
export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(publicConfig.supabaseUrl, publicConfig.supabaseAnonKey, {
    cookieOptions: {
      secure: process.env.NODE_ENV === 'production',
    },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Component(読み取り専用コンテキスト)からの呼び出し時は書き込みできない。
          // セッションの更新はsrc/proxy.tsが担うため、ここでは無視してよい。
        }
      },
    },
  });
}

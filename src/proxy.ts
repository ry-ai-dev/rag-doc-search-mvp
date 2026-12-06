import { type NextRequest } from 'next/server';
import { updateSession } from '@/lib/supabase/session';

/**
 * Next.js 16でmiddleware.tsから名称変更されたファイル(app/と同階層=src/proxy.tsに配置)。
 * 全ページでSupabaseセッションを検証・更新し、未ログイン時は/loginへリダイレクトする。
 */
export function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    // /api/**・静的アセットは対象外にする。
    // 理由: /api/searchの401/403はJSON応答である必要があり(仕様)、
    // proxyのリダイレクトに横取りされると壊れるため、認証はrequireAuth側のみに委ねる。
    '/((?!api/|_next/static|_next/image|favicon\\.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};

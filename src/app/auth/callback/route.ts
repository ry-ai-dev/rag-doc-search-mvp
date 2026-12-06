import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';

/**
 * マジックリンクのコード交換。next パラメータは自サイト内の相対パスのみ許可する
 * (オープンリダイレクト対策)。
 */
function resolveSafeNextPath(rawNext: string | null): string {
  if (!rawNext) {
    return '/';
  }
  // "/"始まり・"//"(プロトコル相対URL)でない・"://"を含まない場合のみ相対パスとして許可する。
  if (rawNext.startsWith('/') && !rawNext.startsWith('//') && !rawNext.includes('://')) {
    return rawNext;
  }
  return '/';
}

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get('code');
  const next = resolveSafeNextPath(searchParams.get('next'));

  if (!code) {
    return NextResponse.redirect(`${origin}/login`);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    // 内部詳細(Supabaseのエラーメッセージ等)はログにのみ残し、リダイレクト先には出さない。
    console.error('[auth/callback] exchangeCodeForSession failed:', error.message);
    return NextResponse.redirect(`${origin}/login`);
  }

  return NextResponse.redirect(`${origin}${next}`);
}

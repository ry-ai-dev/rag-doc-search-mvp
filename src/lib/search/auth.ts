import { NextResponse } from "next/server";

/**
 * 認証チェックの差し込み口。ログイン機能(Supabase Auth, ALLOWED_EMAIL_DOMAIN)は
 * 別フェーズで実装する。実装したら、この関数の中身を実際の認証チェックに置き換えること。
 *
 * 【重要】未実装のまま本番で無認証公開される事故を防ぐため、
 * 本番環境(NODE_ENV === 'production')のときだけ401を返して処理を止める。
 * 開発環境(NODE_ENV !== 'production')のときは素通りさせる。
 * → 本番公開前に、必ずこの関数へ実際の認証チェックを実装すること。
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 将来の認証実装で使う引数(現時点では未使用)
export async function requireAuth(request: Request): Promise<Response | null> {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "認証が必要です" }, { status: 401 });
  }

  // 開発環境: 認証未実装のため素通りさせる。
  return null;
}

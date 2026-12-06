import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { serverConfig } from "@/lib/config";
import { isAllowedEmail } from "@/lib/auth/email-domain";

const UNAUTHENTICATED_RESPONSE = () =>
  NextResponse.json({ error: "認証が必要です" }, { status: 401 });

const FORBIDDEN_RESPONSE = () =>
  NextResponse.json({ error: "アクセスが許可されていません" }, { status: 403 });

/**
 * 認証チェックの差し込み口。authorizeの判断はsupabase.auth.getUser()のみを使う
 * (getSession()はCookieの値を検証せずに返すため使わない)。
 *
 * 401: 未ログイン / 403: Origin不一致・許可ドメイン外。応答は汎用メッセージのみ
 * (内部情報・スタック・Supabaseのエラー詳細は一切返さない)。
 */
export async function requireAuth(request: Request): Promise<Response | null> {
  // CSRF対策: SupabaseのセッションcookieはSameSite=laxで大半のクロスサイトPOSTは
  // ブラウザ側で既に防がれるが、Lax特例(Cookie設定直後の短時間はクロスサイトPOSTでも
  // 送られるブラウザ実装がある)への防御として、POST時はOriginヘッダーを自サイトと
  // 突き合わせる。欠落・不一致は403(汎用メッセージ)。
  if (request.method === "POST") {
    const origin = request.headers.get("origin");
    const selfOrigin = new URL(request.url).origin;
    if (!origin || origin !== selfOrigin) {
      return FORBIDDEN_RESPONSE();
    }
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    return UNAUTHENTICATED_RESPONSE();
  }

  if (!isAllowedEmail(data.user.email ?? "", serverConfig.allowedEmailDomain)) {
    return FORBIDDEN_RESPONSE();
  }

  return null;
}

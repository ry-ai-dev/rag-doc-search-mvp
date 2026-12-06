'use server';

import { headers } from 'next/headers';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { serverConfig } from '@/lib/config';
import { isAllowedEmail } from '@/lib/auth/email-domain';

// 許可されている場合も許可されていない場合も、同じ文言を返す
// (メール存在・ドメイン許可の有無を外部から推測されないようにするため)。
const GENERIC_RESULT_MESSAGE =
  '許可されたメールアドレスの場合、ログイン用のメールを送信しました。';

// RFC 5321のメールアドレス最大長(ローカル+ドメイン+区切り)。
const MAX_EMAIL_LENGTH = 254;

const emailInputSchema = z.object({
  // 形式はごく基本的な形(空白を含まず「@」を1個持つ)のみを見る。
  // ドメインの完全一致判定自体はisAllowedEmailに委ねる。
  email: z.string().trim().min(1).max(MAX_EMAIL_LENGTH).regex(/^[^\s@]+@[^\s@]+$/),
});

export interface SendMagicLinkResult {
  message: string;
}

async function resolveOrigin(): Promise<string> {
  const headerList = await headers();
  const origin = headerList.get('origin');
  if (origin) {
    return origin;
  }
  // Server Actionの呼び出しは通常Originヘッダーを持つため、ここに来るのは想定外の経路。
  // その場合でも失敗させず、hostヘッダーから構築する(ローカル開発はhttp、それ以外はhttps)。
  const host = headerList.get('host') ?? 'localhost:3000';
  const protocol = host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https';
  return `${protocol}://${host}`;
}

/**
 * ログインフォームから呼ばれるServer Action。
 *
 * ブラウザから直接signInWithOtpを呼ばず、必ずここ(サーバー側)でisAllowedEmailに
 * よるドメイン確認を行ったうえでメールを送信する。許可外の場合はメールを送らず、
 * 許可されている場合と全く同じ汎用メッセージを返す(ドメイン名は画面にも応答にも出さない)。
 */
export async function sendMagicLink(
  _prevState: SendMagicLinkResult,
  formData: FormData
): Promise<SendMagicLinkResult> {
  const parsed = emailInputSchema.safeParse({ email: formData.get('email') });
  if (!parsed.success) {
    return { message: GENERIC_RESULT_MESSAGE };
  }

  const email = parsed.data.email.toLowerCase();

  if (!isAllowedEmail(email, serverConfig.allowedEmailDomain)) {
    return { message: GENERIC_RESULT_MESSAGE };
  }

  const origin = await resolveOrigin();
  const supabase = await createClient();

  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo: `${origin}/auth/callback`,
    },
  });

  if (error) {
    // 内部詳細(Supabaseのエラーメッセージ等)はログにのみ残し、応答には出さない。
    console.error('[login] signInWithOtp failed:', error.message);
  }

  return { message: GENERIC_RESULT_MESSAGE };
}

import { createBrowserClient } from '@supabase/ssr';
import { publicConfig } from '@/lib/config.public';

/**
 * ブラウザ用Supabaseクライアント。NEXT_PUBLIC_の公開キー(anon)のみを使う。
 * service_role・ANTHROPIC_API_KEY等のサーバー専用値はこのファイルから到達できない
 * (publicConfigはserver-onlyをimportしておらず、公開キー以外を持たない)。
 *
 * Cookie属性(SameSite=lax, httpOnly=false, Secure未設定)は@supabase/ssrの既定値を
 * ベースに、secureのみ明示する(本番相当のHTTPS配信ではSecureを必須にする)。
 */
export function createClient() {
  return createBrowserClient(publicConfig.supabaseUrl, publicConfig.supabaseAnonKey, {
    cookieOptions: {
      secure: process.env.NODE_ENV === 'production',
    },
  });
}

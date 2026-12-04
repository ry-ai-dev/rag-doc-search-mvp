import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { serverConfig } from '@/lib/config';

let cachedClient: SupabaseClient | null = null;

/**
 * service_role接続のSupabaseクライアント(シングルトン)。
 * anonキー用クライアントはここでは作らない(将来のログイン機能側の責務)。
 */
export function getSupabaseAdminClient(): SupabaseClient {
  if (cachedClient) {
    return cachedClient;
  }

  cachedClient = createClient(serverConfig.supabaseUrl, serverConfig.supabaseServiceRoleKey, {
    auth: { persistSession: false },
  });

  return cachedClient;
}

import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { serverConfig } from "@/lib/config";

let cachedClient: Anthropic | null = null;

/**
 * Anthropicクライアントのシングルトン(db/client.ts の getSupabaseAdminClient と同じパターン)。
 */
export function getClaudeClient(): Anthropic {
  if (cachedClient) {
    return cachedClient;
  }

  cachedClient = new Anthropic({ apiKey: serverConfig.anthropicApiKey });
  return cachedClient;
}

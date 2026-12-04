import "server-only";
import { z } from "zod/v4";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { getClaudeClient } from "@/lib/search/claude-client";
import { buildSystemPrompt, buildUserMessage } from "@/lib/search/prompt";
import { CLAUDE_MAX_TOKENS, CLAUDE_MODEL_ID, CLAUDE_TIMEOUT_MS, NOT_FOUND_MESSAGE } from "@/lib/search/constants";
import type { SearchResultItem } from "@/lib/types";

const AnswerSchema = z.object({
  found: z.boolean(),
  answer: z.string(),
  used: z.array(z.number().int()),
});

export interface GenerateAnswerResult {
  found: boolean;
  answer: string;
  sources: { fileName: string; pageNumber: number | null }[];
  claudeMs: number;
}

/**
 * 回答生成で想定外の事態(JSON検証失敗・範囲外のused・矛盾した出力など)を表すエラー。
 * route.ts はこれを捕捉して汎用エラー(内部情報を含まない)としてクライアントへ返す。
 */
export class AnswerGenerationError extends Error {}

/**
 * チャンクを根拠にClaudeへ回答させる。
 * チャンク本文は信頼できないデータとして扱う指示を prompt.ts 側のシステムプロンプトに含めている。
 */
export async function generateAnswer(
  question: string,
  chunks: SearchResultItem[]
): Promise<GenerateAnswerResult> {
  const client = getClaudeClient();

  const claudeStart = performance.now();
  const message = await client.messages.parse(
    {
      model: CLAUDE_MODEL_ID,
      max_tokens: CLAUDE_MAX_TOKENS,
      system: buildSystemPrompt(),
      messages: [{ role: "user", content: buildUserMessage(question, chunks) }],
      output_config: { format: zodOutputFormat(AnswerSchema) },
    },
    { timeout: CLAUDE_TIMEOUT_MS }
  );
  const claudeMs = performance.now() - claudeStart;

  const parsed = message.parsed_output;
  if (!parsed) {
    throw new AnswerGenerationError("Claudeの出力をJSONとして検証できませんでした");
  }

  // used の番号が1〜n(渡したチャンク数)の範囲外、または found=true なのに used が空の場合は
  // 不正な出力として扱う(クライアントには詳細を返さない)。
  const validIndices = parsed.used.every((n) => n >= 1 && n <= chunks.length);
  if (!validIndices) {
    throw new AnswerGenerationError("Claudeの出力(used)にチャンク範囲外の番号が含まれていました");
  }
  if (parsed.found && parsed.used.length === 0) {
    throw new AnswerGenerationError("foundがtrueなのにusedが空でした");
  }

  if (!parsed.found) {
    return { found: false, answer: NOT_FOUND_MESSAGE, sources: [], claudeMs };
  }

  const sources: { fileName: string; pageNumber: number | null }[] = [];
  const seen = new Set<string>();
  for (const index of parsed.used) {
    const chunk = chunks[index - 1];
    const key = `${chunk.fileName}::${chunk.pageNumber}`;
    if (!seen.has(key)) {
      seen.add(key);
      sources.push({ fileName: chunk.fileName, pageNumber: chunk.pageNumber });
    }
  }

  return { found: true, answer: parsed.answer, sources, claudeMs };
}

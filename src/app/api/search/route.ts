import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/search/auth";
import { retrieveRelevantChunks } from "@/lib/search/retrieve";
import { generateAnswer, AnswerGenerationError } from "@/lib/search/answer";
import { MAX_QUESTION_LENGTH, NOT_FOUND_MESSAGE } from "@/lib/search/constants";

// E5埋め込みプロバイダはonnxruntime-nodeのネイティブバインディングを使うため、Node.jsランタイム専用。
// 注: このプロジェクトは next.config.ts で cacheComponents を有効化しており、
// Route Handlerで明示的に `export const runtime` を指定するとビルドエラーになる
// (cacheComponents有効時はNode.jsランタイムが既定のため、明示指定自体が不要)。
// そのため runtime は明示しない。

const requestSchema = z.object({
  question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH),
});

export async function POST(request: NextRequest) {
  // 認証・Origin確認(src/lib/search/auth.ts)を本文のパース・検証より先に行う。
  // 未認証/Origin不一致のリクエストは、本文の中身にかかわらず401/403で止める
  // (本文の形式エラーが先に返ると、未認証のまま内部のリクエスト形式が分かってしまうため)。
  const authResponse = await requireAuth(request);
  if (authResponse) {
    return authResponse;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "リクエストの形式が不正です" }, { status: 400 });
  }

  const parsedRequest = requestSchema.safeParse(body);
  if (!parsedRequest.success) {
    return NextResponse.json(
      { error: `質問は1文字以上${MAX_QUESTION_LENGTH}文字以内で入力してください` },
      { status: 400 }
    );
  }

  const { question } = parsedRequest.data;

  try {
    const { chunks, embeddingMs, searchMs, isFirstEmbeddingCallInProcess } =
      await retrieveRelevantChunks(question);

    if (chunks.length === 0) {
      console.info("[search] timings", {
        embeddingMs: Math.round(embeddingMs),
        searchMs: Math.round(searchMs),
        claudeMs: 0,
        isFirstEmbeddingCallInProcess,
      });
      return NextResponse.json({ found: false, answer: NOT_FOUND_MESSAGE, sources: [] });
    }

    const { found, answer, sources, claudeMs } = await generateAnswer(question, chunks);

    console.info("[search] timings", {
      embeddingMs: Math.round(embeddingMs),
      searchMs: Math.round(searchMs),
      claudeMs: Math.round(claudeMs),
      isFirstEmbeddingCallInProcess,
    });

    // 申し送り: この answer は画面側(未実装、src/app/search/**)でHTMLとして解釈させず、
    // プレーンテキストとして表示すること(innerHTML等にそのまま差し込まない)。
    return NextResponse.json({ found, answer, sources });
  } catch (error) {
    if (error instanceof AnswerGenerationError) {
      console.error("[search] answer generation failed:", error.message);
    } else {
      console.error("[search] unexpected error:", error);
    }
    // キー・スタックトレース・SQL詳細・チャンク本文は一切クライアントへ返さない。
    return NextResponse.json({ error: "サーバーエラーが発生しました" }, { status: 500 });
  }
}

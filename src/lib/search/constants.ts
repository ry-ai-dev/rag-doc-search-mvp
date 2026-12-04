/**
 * search機能の定数を1か所に集約する。値を変える場合はこのファイルのみを編集すればよい。
 */

// multilingual-e5-base は無関係な文でも類似度が高めに出やすいため、高めの値から始める。
// 実データ投入後、retrieve.ts でログ出力する生の similarity を見ながら調整すること。
export const SIMILARITY_THRESHOLD = 0.82;

// 類似チャンクの取得件数上限
export const MATCH_COUNT = 5;

// 質問文の文字数上限
export const MAX_QUESTION_LENGTH = 500;

// 2026-12-04 に client.models.list() で実在確認済みのモデルID
// (cf. models.listで一覧取得したID: claude-haiku-5-5, claude-sonnet-5-5 等)
export const CLAUDE_MODEL_SPEED = "claude-haiku-5-5"; // 速さ重視の既定値
export const CLAUDE_MODEL_QUALITY = "claude-sonnet-5-5"; // 高品質の代替

// 既定で使うモデル(速さ重視)
export const CLAUDE_MODEL_ID: string = CLAUDE_MODEL_SPEED;

export const CLAUDE_MAX_TOKENS = 1024;

// Claude呼び出しのタイムアウト(ミリ秒)
export const CLAUDE_TIMEOUT_MS = 20_000;

// 根拠チャンクが0件、またはChatが「見つからない」と判定した場合に返す固定文言
export const NOT_FOUND_MESSAGE = "該当する情報が見つかりません";

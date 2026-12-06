import type { HeadingPath, ParsedBlock, TableBlock } from '@/lib/ingest/parser';
import { countTokens, decodeTokens, encodeTokens } from '@/lib/ingest/tokenizer';

export interface ChunkerOptions {
  maxTokens: number;
  overlapTokens: number;
}

export const DEFAULT_CHUNKER_OPTIONS: ChunkerOptions = { maxTokens: 400, overlapTokens: 50 };

export interface ChunkDraft {
  headingPath: HeadingPath;
  /** 1始まりのページ番号(PDF)。Markdownはページの概念がないため常にnull(後方互換)。 */
  pageNumber: number | null;
  /** 見出し階層("文書名 > 見出し")を先頭に含む最終的なチャンク本文。 */
  content: string;
  /** contentを埋め込みモデルと同じトークナイザーで数えた値(400以下を保証する対象)。 */
  tokenCount: number;
}

function buildHeadingPrefix(headingPath: HeadingPath): string {
  return headingPath.join(' > ');
}

function assembleContent(headingPrefix: string, body: string): string {
  return body.length > 0 ? `${headingPrefix}\n\n${body}` : headingPrefix;
}

function headingPathEquals(a: HeadingPath, b: HeadingPath): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** bodyの末尾から約overlapTokens分のテキストを切り出す(重なり用のシード)。 */
async function tailByTokens(body: string, overlapTokens: number): Promise<string> {
  if (body.length === 0 || overlapTokens <= 0) return '';
  const ids = await encodeTokens(body);
  const tailIds = ids.slice(-overlapTokens);
  if (tailIds.length === 0) return '';
  return decodeTokens(tailIds);
}

/**
 * 1ブロック(段落)がheadingPrefix込みでmaxTokensを超える場合に、トークンID列を
 * スライディングウィンドウ(maxTokens幅・overlapTokens重なり)で機械的に分割する。
 * 「400トークン以下」を最終的に保証するためのフォールバック。
 */
async function hardSplitOversizedText(
  text: string,
  headingPath: HeadingPath,
  pageNumber: number | null,
  headingPrefix: string,
  options: ChunkerOptions
): Promise<ChunkDraft[]> {
  const headerOnlyTokens = await countTokens(assembleContent(headingPrefix, ''));
  if (headerOnlyTokens >= options.maxTokens) {
    throw new Error(
      `見出し階層("${headingPrefix}")だけでトークン予算(${options.maxTokens})を超えています。見出しが長すぎます。`
    );
  }

  const ids = await encodeTokens(text);
  const pieces: ChunkDraft[] = [];
  let start = 0;

  while (start < ids.length) {
    let size = Math.max(1, Math.min(options.maxTokens - headerOnlyTokens - 5, ids.length - start));
    let content = '';
    let tokenCount = 0;

    // 実測しながら縮める(decode/encodeの揺れを吸収する)
    for (;;) {
      const sliceIds = ids.slice(start, start + size);
      const bodyText = await decodeTokens(sliceIds);
      content = assembleContent(headingPrefix, bodyText);
      tokenCount = await countTokens(content);
      if (tokenCount <= options.maxTokens || size <= 1) break;
      size = Math.max(1, size - (tokenCount - options.maxTokens) - 2);
    }

    pieces.push({ headingPath, pageNumber, content, tokenCount });

    if (start + size >= ids.length) break;
    start += Math.max(1, size - options.overlapTokens);
  }

  return pieces;
}

/**
 * 表ブロックを「分割しない1本のテキスト」か、分割が必要な場合は
 * ヘッダー行を繰り返した行単位のテキスト配列として返す(表の途中では切らない)。
 */
async function splitTableIfNeeded(
  block: TableBlock,
  headingPrefix: string,
  options: ChunkerOptions
): Promise<string[]> {
  const headerLinesText = block.headerLines.join('\n');
  const fullBody = [headerLinesText, ...block.dataRows].join('\n');
  const fullTokens = await countTokens(assembleContent(headingPrefix, fullBody));
  if (fullTokens <= options.maxTokens) {
    return [fullBody];
  }

  const pieces: string[] = [];
  let rows: string[] = [];
  for (const row of block.dataRows) {
    const candidate = [headerLinesText, ...rows, row].join('\n');
    const tokens = await countTokens(assembleContent(headingPrefix, candidate));
    if (tokens <= options.maxTokens || rows.length === 0) {
      rows.push(row);
    } else {
      pieces.push([headerLinesText, ...rows].join('\n'));
      rows = [row];
    }
  }
  if (rows.length > 0) {
    pieces.push([headerLinesText, ...rows].join('\n'));
  }
  return pieces;
}

/**
 * ParsedBlock列を400トークン以下・重なり50前後のチャンクに変換する。
 * 見出し・段落・表の境界を優先し、見出し階層は各チャンク本文の先頭に付与する
 * (トークン数にも含めて数える)。
 */
export async function chunkBlocks(
  blocks: ParsedBlock[],
  options: ChunkerOptions = DEFAULT_CHUNKER_OPTIONS
): Promise<ChunkDraft[]> {
  const drafts: ChunkDraft[] = [];

  let currentHeadingPath: HeadingPath = [];
  let currentHeadingPrefix = '';
  let currentPageNumber: number | null = null;
  let currentBodyParts: string[] = [];

  const flush = async () => {
    if (currentBodyParts.length === 0) return;
    const content = assembleContent(currentHeadingPrefix, currentBodyParts.join('\n\n'));
    const tokenCount = await countTokens(content);
    drafts.push({ headingPath: currentHeadingPath, pageNumber: currentPageNumber, content, tokenCount });
    currentBodyParts = [];
  };

  for (const block of blocks) {
    const blockPageNumber = block.pageNumber ?? null;

    // 見出しが変わった時と同様に、ページが変わった時もチャンク境界にする(1チャンク=1ページ内を保証する)。
    // MDはpageNumberが常にnullのため、この条件は常にfalseで既存動作に影響しない。
    if (!headingPathEquals(block.headingPath, currentHeadingPath) || blockPageNumber !== currentPageNumber) {
      await flush();
      currentHeadingPath = block.headingPath;
      currentHeadingPrefix = buildHeadingPrefix(block.headingPath);
      currentPageNumber = blockPageNumber;
      currentBodyParts = [];
    }

    let blockText: string;
    if (block.type === 'table') {
      const bodyPieces = await splitTableIfNeeded(block, currentHeadingPrefix, options);
      if (bodyPieces.length > 1) {
        // 表を分割した場合は、他のテキストと混ぜず各ピースを単独のチャンクにする
        // (行単位の重なりは仕様上定義されていないため、ここでは重なりを持たせない)
        await flush();
        for (const piece of bodyPieces) {
          const content = assembleContent(currentHeadingPrefix, piece);
          const tokenCount = await countTokens(content);
          if (tokenCount > options.maxTokens) {
            // 1行だけでヘッダー込みの予算を超える場合(表の途中では切らない制約が優先される)
            console.warn(
              `[ingest] 表の1行がトークン予算を超えています(見出し: "${currentHeadingPrefix}", トークン数: ${tokenCount})。` +
                '行の途中では分割しない方針のため、そのまま保存します。'
            );
          }
          drafts.push({ headingPath: block.headingPath, pageNumber: blockPageNumber, content, tokenCount });
        }
        continue;
      }
      blockText = bodyPieces[0];
    } else {
      blockText = block.text;
    }

    const aloneTokens = await countTokens(assembleContent(currentHeadingPrefix, blockText));

    if (aloneTokens > options.maxTokens) {
      await flush();
      const pieces = await hardSplitOversizedText(
        blockText,
        block.headingPath,
        blockPageNumber,
        currentHeadingPrefix,
        options
      );
      drafts.push(...pieces);
      const lastPiece = pieces[pieces.length - 1];
      const lastBody = lastPiece.content.startsWith(currentHeadingPrefix)
        ? lastPiece.content.slice(currentHeadingPrefix.length).replace(/^\n\n/, '')
        : lastPiece.content;
      const overlapSeed = await tailByTokens(lastBody, options.overlapTokens);
      currentBodyParts = overlapSeed ? [overlapSeed] : [];
      continue;
    }

    const candidateBody = [...currentBodyParts, blockText].join('\n\n');
    const candidateTokens = await countTokens(assembleContent(currentHeadingPrefix, candidateBody));

    if (candidateTokens <= options.maxTokens || currentBodyParts.length === 0) {
      currentBodyParts.push(blockText);
      continue;
    }

    const overlapText = await tailByTokens(currentBodyParts.join('\n\n'), options.overlapTokens);
    await flush();
    currentBodyParts = overlapText ? [overlapText] : [];

    const recheckBody = [...currentBodyParts, blockText].join('\n\n');
    const recheckTokens = await countTokens(assembleContent(currentHeadingPrefix, recheckBody));
    if (recheckTokens <= options.maxTokens) {
      currentBodyParts.push(blockText);
    } else {
      // 重なり込みだと予算を超える場合は重なりを諦める(blockText単体は収まることを確認済み)
      currentBodyParts = [blockText];
    }
  }

  await flush();
  return drafts;
}

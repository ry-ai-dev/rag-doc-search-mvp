import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { DocumentParser, HeadingPath, ParsedBlock, ParsedDocument } from '@/lib/ingest/parser';

const HEADING_RE = /^(#{1,6})\s+(.*?)\s*$/;
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/;
const TABLE_SEPARATOR_RE = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)+\|?\s*$/;

/**
 * Markdownを「見出し階層付きの段落/表」ブロック列に変換するパーサー。
 * 見出し・空行・表の区切りを優先してブロックを切るため、チャンカー側は
 * トークン数の都合だけに専念できる。
 */
export class MarkdownParser implements DocumentParser {
  async parse(filePath: string): Promise<ParsedDocument> {
    const raw = await readFile(filePath, 'utf-8');
    const lines = raw.replace(/\r\n/g, '\n').split('\n');

    const fallbackTitle = path.basename(filePath, path.extname(filePath));
    const headingStack: (string | undefined)[] = []; // index = 見出しレベル(1-6)
    let docTitle: string | null = null;

    const blocks: ParsedBlock[] = [];
    let paragraphBuffer: string[] = [];

    const currentHeadingPath = (): HeadingPath => {
      const root = docTitle ?? fallbackTitle;
      const rest = headingStack.slice(1).filter((h): h is string => Boolean(h));
      return [root, ...rest];
    };

    const flushParagraph = () => {
      if (paragraphBuffer.length === 0) return;
      const text = paragraphBuffer.join('\n').trim();
      paragraphBuffer = [];
      if (text.length === 0) return;
      blocks.push({ type: 'paragraph', headingPath: currentHeadingPath(), text });
    };

    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

      const headingMatch = HEADING_RE.exec(line);
      if (headingMatch) {
        flushParagraph();
        const level = headingMatch[1].length;
        const text = headingMatch[2];
        if (level === 1 && docTitle === null) {
          docTitle = text;
        } else {
          headingStack[level] = text;
          headingStack.length = level + 1; // より深い階層をリセット
        }
        i += 1;
        continue;
      }

      if (line.trim().length === 0) {
        flushParagraph();
        i += 1;
        continue;
      }

      // 表の開始判定(ヘッダー行 + 区切り行の2行セット)
      if (TABLE_ROW_RE.test(line) && i + 1 < lines.length && TABLE_SEPARATOR_RE.test(lines[i + 1])) {
        flushParagraph();
        const headerLines = [line, lines[i + 1]];
        i += 2;
        const dataRows: string[] = [];
        while (i < lines.length && TABLE_ROW_RE.test(lines[i])) {
          dataRows.push(lines[i]);
          i += 1;
        }
        blocks.push({ type: 'table', headingPath: currentHeadingPath(), headerLines, dataRows });
        continue;
      }

      paragraphBuffer.push(line);
      i += 1;
    }

    flushParagraph();

    return { blocks };
  }
}

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  getDocument,
  InvalidPDFException,
  PasswordException,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { DocumentParser, HeadingPath, ParsedBlock } from '@/lib/ingest/parser';

/**
 * NFKCで解決されない既知のフォント・サブセット起因の文字化け(CJK Radicals Supplement)。
 * サンプルPDF(案件3の5文書)の実データから発見した2件のみを対象とする
 * (将来別のPDFで同種の文字化けが見つかった場合はここに追記する)。
 */
const COMPAT_IDEOGRAPH_FIXUPS: ReadonlyArray<readonly [string, string]> = [
  ['⺠', '民'], // ⺠ → 民(例: 「国⺠の祝⽇」)
  ['⻑', '長'], // ⻑ → 長(例: 「上⻑」)
];

function normalizeExtractedText(raw: string): string {
  let text = raw.normalize('NFKC');
  for (const [from, to] of COMPAT_IDEOGRAPH_FIXUPS) {
    if (text.includes(from)) text = text.split(from).join(to);
  }
  return text;
}

interface PdfTextItemInfo {
  text: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
  hasEOL: boolean;
}

interface PdfLine {
  y: number;
  items: PdfTextItemInfo[];
  text: string;
  fontSize: number;
  /** この行の末尾が折り返し(次の行が同じ文の続き)であることを示す(pdfjsのhasEOL)。 */
  endsWithContinuation: boolean;
  excluded: boolean;
}

function roundFontSize(fontSize: number): number {
  return Math.round(fontSize * 10) / 10;
}

/** 同じy座標(=同じ行)の文字項目をまとめ、x座標順に連結して行テキストを作る。 */
function groupItemsIntoLines(items: PdfTextItemInfo[]): PdfLine[] {
  const byY = new Map<number, PdfTextItemInfo[]>();
  for (const item of items) {
    const key = Math.round(item.y);
    const bucket = byY.get(key);
    if (bucket) bucket.push(item);
    else byY.set(key, [item]);
  }

  // PDFのy座標は上に向かって増えるため、降順(上から下)に並べる。
  const ys = [...byY.keys()].sort((a, b) => b - a);

  return ys
    .map((y): PdfLine => {
      const lineItems = byY.get(y)!.slice().sort((a, b) => a.x - b.x);
      const text = lineItems
        .map((it) => it.text)
        .join('')
        .trim();
      const realItems = lineItems.filter((it) => it.text.trim() !== '');
      const fontSize =
        realItems.length > 0
          ? Math.max(...realItems.map((it) => it.fontSize))
          : (lineItems[0]?.fontSize ?? 0);
      const lastReal = realItems[realItems.length - 1];
      return {
        y,
        items: lineItems,
        text,
        fontSize,
        endsWithContinuation: Boolean(lastReal?.hasEOL),
        excluded: false,
      };
    })
    .filter((line) => line.text.length > 0);
}

/**
 * 複数ページの同じ位置(y座標)に同じ文字列が繰り返し出る行を、ヘッダー・フッター・
 * ページ番号スタンプとみなして本文から除外する(除外対象はpagesLinesを直接書き換える)。
 * 1ページしかない文書は比較対象がないため何もしない。
 */
function removeRepeatedHeaderFooterLines(pagesLines: PdfLine[][]): void {
  if (pagesLines.length < 2) return;

  const pagesByKey = new Map<string, Set<number>>();
  const keyFor = (line: PdfLine) => `${line.y}::${line.text}`;

  pagesLines.forEach((lines, pageIndex) => {
    for (const line of lines) {
      const key = keyFor(line);
      const pages = pagesByKey.get(key);
      if (pages) pages.add(pageIndex);
      else pagesByKey.set(key, new Set([pageIndex]));
    }
  });

  for (const lines of pagesLines) {
    for (const line of lines) {
      const pages = pagesByKey.get(keyFor(line));
      if (pages && pages.size >= 2) {
        line.excluded = true;
      }
    }
  }
}

/** 本文の基準フォントサイズ(最頻値)。見出し判定(「基準より大きい」)の基準にする。 */
function computeBaseFontSize(pagesLines: PdfLine[][]): number {
  const counts = new Map<number, number>();
  for (const lines of pagesLines) {
    for (const line of lines) {
      const size = roundFontSize(line.fontSize);
      counts.set(size, (counts.get(size) ?? 0) + 1);
    }
  }
  let best = 11.5;
  let bestCount = -1;
  for (const [size, count] of counts) {
    if (count > bestCount) {
      best = size;
      bestCount = count;
    }
  }
  return best;
}

function isHeadingCandidate(line: PdfLine, baseFontSize: number): boolean {
  return roundFontSize(line.fontSize) > baseFontSize;
}

/** 見出し候補のフォントサイズを大きい順に並べ、レベル(0=文書タイトル, 1=次の階層, ...)を割り当てる。 */
function computeHeadingLevels(pagesLines: PdfLine[][], baseFontSize: number): Map<number, number> {
  const sizes = new Set<number>();
  for (const lines of pagesLines) {
    for (const line of lines) {
      if (isHeadingCandidate(line, baseFontSize)) {
        sizes.add(roundFontSize(line.fontSize));
      }
    }
  }
  const sorted = [...sizes].sort((a, b) => b - a);
  return new Map(sorted.map((size, level) => [size, level]));
}

/**
 * 見出し階層("文書名 > 見出し")の状態。MarkdownParserのheadingStackと同じ考え方を
 * レベル(フォントサイズの大きい順)で一般化したもの。ページをまたいで共有する。
 */
class HeadingState {
  private headingStack: (string | undefined)[] = [];
  private docTitle: string | null = null;

  constructor(
    private readonly fallbackTitle: string,
    private readonly levelBySize: Map<number, number>
  ) {}

  currentHeadingPath(): HeadingPath {
    const root = this.docTitle ?? this.fallbackTitle;
    const rest = this.headingStack.slice(1).filter((h): h is string => Boolean(h));
    return [root, ...rest];
  }

  applyHeadingLine(line: PdfLine): void {
    const level = this.levelBySize.get(roundFontSize(line.fontSize)) ?? 0;
    if (level === 0 && this.docTitle === null) {
      this.docTitle = line.text;
      return;
    }
    this.headingStack[level] = line.text;
    this.headingStack.length = level + 1;
  }
}

interface TableCell {
  text: string;
  x: number;
  endX: number;
}

/**
 * 1行分の実文字項目(空白のみの項目は除く)を、x座標が近い項目同士でまとめて「セル」の
 * 配列にする。フォントのサブセット化により1つの単語が複数項目に分かれることがあるため
 * (例: "⽤"+"途" → "用途")、隙間が小さい項目は同じセルとして連結する。
 */
function mergeLineIntoCells(items: PdfTextItemInfo[], gapTolerance = 15): TableCell[] {
  const sorted = items.filter((it) => it.text.trim() !== '').sort((a, b) => a.x - b.x);
  const cells: TableCell[] = [];
  for (const item of sorted) {
    const last = cells[cells.length - 1];
    if (last && item.x - last.endX <= gapTolerance) {
      last.text += item.text;
      last.endX = Math.max(last.endX, item.x + item.width);
    } else {
      cells.push({ text: item.text, x: item.x, endX: item.x + item.width });
    }
  }
  return cells;
}

interface TableExtractionResult {
  endIndexExclusive: number;
  headerCells: string[];
  dataRows: string[][];
}

/**
 * lines[startIndex]を表のヘッダー行とみなし、以降に続く行のセル数・x座標が
 * ヘッダーと一致する間だけデータ行として取り込む(列の並びが崩れたらそこで打ち切る)。
 * ヘッダー+データ2行以上(計3行以上)揃わない場合は表と判定しない(通常の段落として扱われる)。
 */
function tryExtractTable(lines: PdfLine[], startIndex: number): TableExtractionResult | null {
  const headerCells = mergeLineIntoCells(lines[startIndex].items);
  if (headerCells.length < 2) return null;

  const dataRows: string[][] = [];
  let i = startIndex + 1;
  const columnTolerance = 25;

  while (i < lines.length) {
    const cells = mergeLineIntoCells(lines[i].items);
    if (cells.length !== headerCells.length) break;
    const aligned = cells.every((cell, idx) => Math.abs(cell.x - headerCells[idx].x) <= columnTolerance);
    if (!aligned) break;
    dataRows.push(cells.map((c) => c.text));
    i += 1;
  }

  if (dataRows.length < 2) return null;

  return { endIndexExclusive: i, headerCells: headerCells.map((c) => c.text), dataRows };
}

function buildTableBlock(
  table: TableExtractionResult,
  headingPath: HeadingPath,
  pageNumber: number
): ParsedBlock {
  const headerRow = `| ${table.headerCells.join(' | ')} |`;
  const separatorRow = `| ${table.headerCells.map(() => '---').join(' | ')} |`;
  const dataRows = table.dataRows.map((cells) => `| ${cells.join(' | ')} |`);
  return {
    type: 'table',
    headingPath,
    headerLines: [headerRow, separatorRow],
    dataRows,
    pageNumber,
  };
}

/**
 * 1ページ分の行を見出し・段落・表のParsedBlock列に変換する。
 * - 見出し候補の行は見出し階層を更新するだけで、ブロックそのものにはしない(MarkdownParserと同じ)。
 * - 折り返し(hasEOL)が続く行は、日本語の慣例としてスペースを入れずに直前の行へ連結する。
 *   箇条書きは元のPDFにはビュレット文字が描画されず(ベクター描画のため文字情報に残らない)、
 *   区切りの再現は「1行=1項目」を保つ(\nで連結する)ことで行う。
 * - 表として検出できた行の並びはTableBlockにし、崩れた場合は通常の段落として取り込む。
 */
function buildBlocksForPage(lines: PdfLine[], pageNumber: number, state: HeadingState, baseFontSize: number): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  let paragraphLines: string[] = [];
  let pendingContinuation = false;

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const text = paragraphLines.join('\n').trim();
    paragraphLines = [];
    pendingContinuation = false;
    if (text.length === 0) return;
    blocks.push({ type: 'paragraph', headingPath: state.currentHeadingPath(), text, pageNumber });
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (isHeadingCandidate(line, baseFontSize)) {
      flushParagraph();
      state.applyHeadingLine(line);
      i += 1;
      continue;
    }

    const table = tryExtractTable(lines, i);
    if (table) {
      flushParagraph();
      blocks.push(buildTableBlock(table, state.currentHeadingPath(), pageNumber));
      i = table.endIndexExclusive;
      continue;
    }

    if (pendingContinuation && paragraphLines.length > 0) {
      paragraphLines[paragraphLines.length - 1] += line.text;
    } else {
      paragraphLines.push(line.text);
    }
    pendingContinuation = line.endsWithContinuation;
    i += 1;
  }

  flushParagraph();
  return blocks;
}

/**
 * 信頼できない入力として扱うための設定でPDFを読み込む。
 * - dataはバッファで渡す(pdfjsにパスやURLを渡してpdfjs自身がファイル取得を行う経路は使わない)。
 * - このpdfjs-dist(v6系)はPDF内容からのeval相当の実行経路自体が既に廃止されているため
 *   isEvalSupportedオプションは存在しない(=無効化すべき対象が既にない)。
 * - disableAutoFetch/disableStream で追加データの自動取得を無効化する。
 * - useSystemFonts/disableFontFace でOSフォントへのアクセスや外部フォント読み込みを避ける。
 * - cMap/標準フォントのURLは設定しない(=読み込めなければ読み込まないだけで、CDN等への
 *   外部通信は発生しない。本番の5サンプルはテキスト抽出のみなら設定なしで正しく動作することを確認済み)。
 * - workerSrcは設定しない(Node.js実行時はpdfjsが自動的にメインスレッド内で同期実行する
 *   フォールバックに入るため、別ファイル/別プロセスの読み込みが発生しない)。
 */
function createLoadingTask(buffer: Buffer) {
  return getDocument({
    data: new Uint8Array(buffer),
    disableAutoFetch: true,
    disableStream: true,
    disableFontFace: true,
    useSystemFonts: false,
    isOffscreenCanvasSupported: false,
  });
}

function toSafePdfLoadError(err: unknown, fileName: string): Error {
  if (err instanceof PasswordException) {
    return new Error(`暗号化されたPDFのため取り込みをスキップします: ${fileName}`);
  }
  if (err instanceof InvalidPDFException) {
    return new Error(`破損している可能性のあるPDFのため取り込みをスキップします: ${fileName}`);
  }
  const kind = err instanceof Error ? err.name : 'UnknownError';
  return new Error(`PDFの解析に失敗したため取り込みをスキップします(${kind}): ${fileName}`);
}

export class PdfParser implements DocumentParser {
  async parse(filePath: string) {
    const fileName = path.basename(filePath);
    const buffer = await readFile(filePath);

    const loadingTask = createLoadingTask(buffer);
    let pdfDocument;
    try {
      pdfDocument = await loadingTask.promise;
    } catch (err) {
      throw toSafePdfLoadError(err, fileName);
    }

    try {
      const rawPagesLines: PdfLine[][] = [];

      for (let pageNum = 1; pageNum <= pdfDocument.numPages; pageNum += 1) {
        const page = await pdfDocument.getPage(pageNum);
        const content = await page.getTextContent();

        const items: PdfTextItemInfo[] = [];
        for (const raw of content.items) {
          if (!('str' in raw) || raw.str.length === 0) continue;
          const text = normalizeExtractedText(raw.str);
          if (text.length === 0) continue;
          items.push({
            text,
            x: raw.transform[4],
            y: raw.transform[5],
            width: raw.width,
            fontSize: Math.hypot(raw.transform[2], raw.transform[3]),
            hasEOL: Boolean(raw.hasEOL),
          });
        }

        rawPagesLines.push(groupItemsIntoLines(items));
      }

      removeRepeatedHeaderFooterLines(rawPagesLines);
      const pagesLines = rawPagesLines.map((lines) => lines.filter((line) => !line.excluded));

      const baseFontSize = computeBaseFontSize(pagesLines);
      const levelBySize = computeHeadingLevels(pagesLines, baseFontSize);
      const fallbackTitle = path.basename(filePath, path.extname(filePath));
      const state = new HeadingState(fallbackTitle, levelBySize);

      const blocks: ParsedBlock[] = [];
      pagesLines.forEach((lines, pageIndex) => {
        blocks.push(...buildBlocksForPage(lines, pageIndex + 1, state, baseFontSize));
      });

      return { blocks };
    } finally {
      await loadingTask.destroy();
    }
  }
}

// 検証スクリプト(pdf-parser.verify.ts)がPDFファイルなしで内部ロジックを検証するためのexport。
export const __internal = {
  normalizeExtractedText,
  groupItemsIntoLines,
  removeRepeatedHeaderFooterLines,
  computeBaseFontSize,
  computeHeadingLevels,
  isHeadingCandidate,
  mergeLineIntoCells,
  tryExtractTable,
  buildBlocksForPage,
  HeadingState,
};

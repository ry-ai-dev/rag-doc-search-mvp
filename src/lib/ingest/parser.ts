import path from 'node:path';

/**
 * 見出しの階層("文書名 > 見出し1 > 見出し2"の元になる配列)。
 * 配列の先頭は常に文書タイトル(H1、無ければファイル名)。
 */
export type HeadingPath = string[];

export interface ParagraphBlock {
  type: 'paragraph';
  headingPath: HeadingPath;
  text: string;
  /**
   * 1始まりのページ番号(PDF)。Markdownにはページの概念がないため省略される
   * (消費側は `?? null` で正規化し、MDは常にnull扱いにする/後方互換)。
   */
  pageNumber?: number;
}

export interface TableBlock {
  type: 'table';
  headingPath: HeadingPath;
  /** ヘッダー行と区切り行(例: "| a | b |" と "| --- | --- |")。表を分割する際に繰り返す。 */
  headerLines: string[];
  /** データ行(1行1レコード)。この配列の要素単位でしか分割しない(行の途中では切らない)。 */
  dataRows: string[];
  /** 1始まりのページ番号(PDF)。Markdownにはページの概念がないため省略される(前述の通り)。 */
  pageNumber?: number;
}

export type ParsedBlock = ParagraphBlock | TableBlock;

export interface ParsedDocument {
  /** 見出し・段落・表に分解したブロック列(出現順)。 */
  blocks: ParsedBlock[];
}

export interface DocumentParser {
  parse(filePath: string): Promise<ParsedDocument>;
}

/**
 * 拡張子ごとのパーサー登録(チャンカー/パイプライン側はParsedDocument/ParsedBlockの形にのみ依存する)。
 */
const parserFactoriesByExtension: Record<string, () => Promise<DocumentParser>> = {
  '.md': async () => {
    const { MarkdownParser } = await import('@/lib/ingest/markdown-parser');
    return new MarkdownParser();
  },
  '.pdf': async () => {
    const { PdfParser } = await import('@/lib/ingest/pdf-parser');
    return new PdfParser();
  },
};

export function getSupportedExtensions(): string[] {
  return Object.keys(parserFactoriesByExtension);
}

export async function getParserForFile(filePath: string): Promise<DocumentParser> {
  const ext = path.extname(filePath).toLowerCase();
  const factory = parserFactoriesByExtension[ext];
  if (!factory) {
    throw new Error(
      `未対応の拡張子です: "${ext}"(対応拡張子: ${getSupportedExtensions().join(', ')})`
    );
  }
  return factory();
}

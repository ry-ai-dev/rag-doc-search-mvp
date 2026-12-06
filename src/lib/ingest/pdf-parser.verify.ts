/**
 * pdf-parser.tsの動作確認スクリプト(テストランナー未導入のため、node:assertで自己検証する。
 * chunker.verify.tsと同じ流儀)。実PDFファイルを使わず、pdfjsのTextItem相当の構造体を
 * 手作りして内部ロジックのみを検証する。
 *
 * 実行方法:
 *   node --env-file=.env.local --conditions=react-server --import tsx src/lib/ingest/pdf-parser.verify.ts
 *
 * 確認する内容:
 *   1. NFKC正規化と、既知のフォント・サブセット起因の文字化け(⺠→民, ⻑→長)の補正
 *   2. 同じy座標の文字項目が1行にまとめられ、x座標順に連結されること
 *   3. 折り返し(hasEOL)が続く行はスペースなしで連結され、折り返されていない行は
 *      別の行("・箇条書き"の区切りに相当)として保たれること
 *   4. 複数ページの同じ位置に繰り返し出る行(ヘッダー・フッター・ページ番号)が除去されること
 *      (1ページだけの文書では何もしないこと)
 *   5. フォントサイズから見出しレベルを推定できること
 *   6. 列がずれずに表(ヘッダー+データ行)を抽出できること、列が崩れたら表と判定しないこと
 *   7. chunkBlocksと組み合わせたとき、チャンクがページをまたがないこと
 */
import assert from 'node:assert/strict';
import { chunkBlocks, DEFAULT_CHUNKER_OPTIONS } from '@/lib/ingest/chunker';
import type { ParsedBlock } from '@/lib/ingest/parser';
import { __internal } from '@/lib/ingest/pdf-parser';

const {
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
} = __internal;

interface RawItem {
  text: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
  hasEOL: boolean;
}

function item(text: string, x: number, y: number, width: number, fontSize = 11.5, hasEOL = false): RawItem {
  return { text, x, y, width, fontSize, hasEOL };
}

function test1_normalizeExtractedTextFixesKnownCompatIdeographs() {
  assert.equal(normalizeExtractedText('国⺠の祝⽇'), '国民の祝日', '⺠→民、⽇→日(NFKC)が適用されること');
  assert.equal(normalizeExtractedText('上⻑'), '上長', '⻑→長(NFKC未対応分の補正)が適用されること');
  assert.equal(normalizeExtractedText('通常の日本語'), '通常の日本語', '通常の文字は変化しないこと');
  console.log('[OK] test1: NFKC正規化と既知の文字化け補正');
}

function test2_groupItemsIntoLinesJoinsSameYAndSortsByX() {
  // normalizeExtractedTextはparse()内でpdfjsの生テキストに対して適用される前処理であり、
  // groupItemsIntoLines自身の責務ではないため、ここでは正規化済みの文字を渡す。
  const items = [
    item(normalizeExtractedText('途'), 222, 296, 11),
    item('ツール', 58, 296, 32),
    item(normalizeExtractedText('⽤'), 211, 296, 11),
  ];
  const lines = groupItemsIntoLines(items);
  assert.equal(lines.length, 1, '同じy座標は1行にまとまること');
  assert.equal(lines[0].text, 'ツール用途', 'x座標の昇順で連結されること');
  console.log('[OK] test2: 同一行のグルーピングとx順の連結');
}

function test3_wrappedLinesJoinWithoutSpaceAndBulletLinesStaySeparate() {
  // 折り返し(hasEOL)のある行は直後の行へスペースなしで連結される。
  const wrapItems = [
    [item('USBメモリなどの外部記憶媒体の利用は原則禁止とし、必要な場合は情報システム部の許可を', 67, 404, 300, 11.5, true)],
    [item('得る。', 67, 383, 30, 11.5, false)],
  ];
  const wrapLines = wrapItems.map((lineItems) => groupItemsIntoLines(lineItems)[0]);
  const state1 = new HeadingState('テスト文書', new Map());
  const blocks1 = buildBlocksForPage(wrapLines, 1, state1, 11.5);
  assert.equal(blocks1.length, 1, '折り返しの2行は1つの段落ブロックになること');
  assert.equal(
    (blocks1[0] as { text: string }).text,
    'USBメモリなどの外部記憶媒体の利用は原則禁止とし、必要な場合は情報システム部の許可を得る。',
    'スペースを入れずに連結されること'
  );

  // 箇条書き相当(折り返しのない複数の短い行)は別の行として保たれる(\nで連結)。
  const bulletItems = [
    [item('Google Workspace（メール・カレンダー・ドライブ）', 67, 533, 292, 11.5, false)],
    [item('Slack（社内コミュニケーション）', 67, 510, 181, 11.5, false)],
    [item('1Password（パスワード管理）', 67, 488, 168, 11.5, false)],
  ];
  const bulletLines = bulletItems.map((lineItems) => groupItemsIntoLines(lineItems)[0]);
  const state2 = new HeadingState('テスト文書', new Map());
  const blocks2 = buildBlocksForPage(bulletLines, 1, state2, 11.5);
  assert.equal(blocks2.length, 1, '箇条書きはheadingPathが同じ1ブロックにまとまること');
  const bulletText = (blocks2[0] as { text: string }).text;
  assert.equal(bulletText.split('\n').length, 3, '折り返されていない行は区切り(\\n)を保ったまま3行であること');
  console.log('[OK] test3: 折り返しの連結(スペースなし)と箇条書きの区切り保持');
}

function test4_removeRepeatedHeaderFooterLines() {
  const makeLine = (text: string, y: number) => groupItemsIntoLines([item(text, 51, y, 100)])[0];

  const page1 = [makeLine('社内規程集', 750), makeLine('本文その1', 500), makeLine('- 1 -', 30)];
  const page2 = [makeLine('社内規程集', 750), makeLine('本文その2', 500), makeLine('- 2 -', 30)];
  // ページ番号スタンプ自体は「同じ位置・同じ文字列」ではないため繰り返し除去の対象にはならない
  // (別の仕組みが必要になるが、今回のサンプル5文書にはページ番号スタンプ自体が存在しない)。
  const pagesLines = [page1, page2];

  removeRepeatedHeaderFooterLines(pagesLines);

  assert.equal(pagesLines[0][0].excluded, true, '両ページの同じ位置・同じ文字列の行(ヘッダー)は除外されること');
  assert.equal(pagesLines[1][0].excluded, true, '同上(2ページ目側)');
  assert.equal(pagesLines[0][1].excluded, false, '本文(ページごとに異なる行)は除外されないこと');
  assert.equal(pagesLines[1][1].excluded, false, '同上(2ページ目側)');

  // 1ページだけの文書では比較対象がないため何もしない。
  const singlePage = [[makeLine('タイトル', 750)]];
  removeRepeatedHeaderFooterLines(singlePage);
  assert.equal(singlePage[0][0].excluded, false, '1ページのみの場合は除外されないこと');

  console.log('[OK] test4: ヘッダー・フッター相当の繰り返し行の除去(1ページのみは対象外)');
}

function test5_headingLevelsAreAssignedByFontSizeDescending() {
  // 本文(11.5pt)が見出し(18.0pt/13.0pt)より多く出現する、実際の文書に近い頻度にする
  // (本文の方が行数は多いはずなので、最頻値判定が正しく機能することを確認する)。
  const lines = [
    groupItemsIntoLines([item('文書タイトル', 51, 707, 300, 18.0)])[0],
    groupItemsIntoLines([item('第1章 見出し', 51, 600, 200, 13.0)])[0],
    groupItemsIntoLines([item('本文1行目', 67, 560, 60, 11.5)])[0],
    groupItemsIntoLines([item('本文2行目', 67, 540, 60, 11.5)])[0],
    groupItemsIntoLines([item('本文3行目', 67, 520, 60, 11.5)])[0],
  ];
  const baseFontSize = computeBaseFontSize([lines]);
  assert.equal(baseFontSize, 11.5, '最頻出のフォントサイズ(本文)が基準になること');

  assert.equal(isHeadingCandidate(lines[0], baseFontSize), true, '本文より大きいサイズは見出し候補であること');
  assert.equal(isHeadingCandidate(lines[2], baseFontSize), false, '本文サイズは見出し候補ではないこと');

  const levelBySize = computeHeadingLevels([lines], baseFontSize);
  assert.equal(levelBySize.get(18.0), 0, '最大サイズがレベル0(文書タイトル)であること');
  assert.equal(levelBySize.get(13.0), 1, '次に大きいサイズがレベル1であること');

  const state = new HeadingState('フォールバック', levelBySize);
  state.applyHeadingLine(lines[0]);
  state.applyHeadingLine(lines[1]);
  assert.deepEqual(state.currentHeadingPath(), ['文書タイトル', '第1章 見出し'], '見出し階層が正しく積まれること');

  console.log('[OK] test5: フォントサイズによる見出しレベル推定');
}

function test6_tableExtractionWithSplitGlyphHeaderAndMisalignedFallback() {
  // ヘッダーは「用途」「利用範囲」がフォント・サブセット分割で複数項目になっている実データを再現。
  const headerLine = groupItemsIntoLines([
    item('ツール', 58, 296, 32, 10.5),
    item(normalizeExtractedText('⽤'), 211, 296, 11, 10.5),
    item('途', 222, 296, 11, 10.5),
    item('利', 398, 296, 11, 10.5),
    item(normalizeExtractedText('⽤'), 409, 296, 11, 10.5),
    item('範囲', 419, 296, 21, 10.5),
  ])[0];
  const row1 = groupItemsIntoLines([
    item('Slack', 58, 269, 28, 10.5),
    item('社内連絡', 211, 269, 42, 10.5),
    item('全社員', 398, 269, 32, 10.5),
  ])[0];
  const row2 = groupItemsIntoLines([
    item('Notion', 58, 242, 35, 10.5),
    item('ドキュメント・議事録', 211, 242, 105, 10.5),
    item('全社員', 398, 242, 32, 10.5),
  ])[0];
  // 列がずれている行(表の続きではない)
  const misaligned = groupItemsIntoLines([item('表の外の文章です。', 58, 200, 150, 11.5)])[0];

  const lines = [headerLine, row1, row2, misaligned];
  const table = tryExtractTable(lines, 0);

  assert.ok(table, '表として検出されること');
  assert.deepEqual(table!.headerCells, ['ツール', '用途', '利用範囲'], 'フォント分割された見出しが結合され、NFKCで正しい字になること');
  assert.deepEqual(table!.dataRows, [
    ['Slack', '社内連絡', '全社員'],
    ['Notion', 'ドキュメント・議事録', '全社員'],
  ]);
  assert.equal(table!.endIndexExclusive, 3, '列がずれた行の手前で表の取り込みを打ち切ること');

  // ヘッダー+データ1行だけ(計2行)では表と判定しない。
  const tooShort = tryExtractTable([headerLine, row1], 0);
  assert.equal(tooShort, null, 'ヘッダー+データ1行だけでは表と判定しないこと');

  console.log('[OK] test6: 列ずれに強い表抽出(フォント分割セルの結合・崩れた行での打ち切り)');
}

async function test7_chunksNeverCrossPageBoundary() {
  const blocks: ParsedBlock[] = [
    { type: 'paragraph', headingPath: ['案件3文書', '1. 見出し'], text: 'ページ1の本文です。', pageNumber: 1 },
    { type: 'paragraph', headingPath: ['案件3文書', '1. 見出し'], text: 'ページ2の本文です(見出しは同じ)。', pageNumber: 2 },
  ];

  const drafts = await chunkBlocks(blocks, DEFAULT_CHUNKER_OPTIONS);

  assert.equal(drafts.length, 2, '見出しが同じでもページが違えば別チャンクになること');
  assert.equal(drafts[0].pageNumber, 1);
  assert.equal(drafts[1].pageNumber, 2);
  assert.ok(!drafts[0].content.includes('ページ2'), 'ページ1のチャンクにページ2の内容が混在しないこと');
  assert.ok(!drafts[1].content.includes('ページ1'), 'ページ2のチャンクにページ1の内容が混在しないこと');

  // MDと同じブロック(pageNumber省略=undefined)は、後方互換でnullのまま1チャンクに収まる。
  const mdBlocks: ParsedBlock[] = [
    { type: 'paragraph', headingPath: ['MD文書'], text: '段落1' },
    { type: 'paragraph', headingPath: ['MD文書'], text: '段落2' },
  ];
  const mdDrafts = await chunkBlocks(mdBlocks, DEFAULT_CHUNKER_OPTIONS);
  assert.equal(mdDrafts.length, 1, 'MD相当のブロックはpageNumberが常にnullのため1チャンクにまとまること');
  assert.equal(mdDrafts[0].pageNumber, null, 'MDはpageNumber=nullのままであること(後方互換)');

  console.log('[OK] test7: チャンクがページをまたがないこと(MDの後方互換を含む)');
}

async function main() {
  test1_normalizeExtractedTextFixesKnownCompatIdeographs();
  test2_groupItemsIntoLinesJoinsSameYAndSortsByX();
  test3_wrappedLinesJoinWithoutSpaceAndBulletLinesStaySeparate();
  test4_removeRepeatedHeaderFooterLines();
  test5_headingLevelsAreAssignedByFontSizeDescending();
  test6_tableExtractionWithSplitGlyphHeaderAndMisalignedFallback();
  await test7_chunksNeverCrossPageBoundary();
  console.log('\nすべての検証に成功しました。');
}

main().catch((err) => {
  console.error('検証に失敗しました:', err);
  process.exitCode = 1;
});

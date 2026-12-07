/**
 * 評価スクリプト: samples/case3-test-questions.csv の12問を、検索〜回答生成
 * (retrieveRelevantChunks → generateAnswer)に直接通して結果を一覧化する。
 *
 * 実行方法:
 *   node --env-file=.env.local --conditions=react-server --import tsx src/scripts/eval-questions.ts
 *
 * 先頭の1問をウォームアップとして実行(初回の埋め込みモデル読み込み時間を分離して記録)し、
 * 集計・出力ファイルには含めない。そのあとCSVの12問を順に実行する。
 * Claude API呼び出しはウォームアップ1回+12問の合計13回のみ(リトライはしない)。
 *
 * 出力: samples/eval-result.csv(未コミット対象のsamples/配下)
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { retrieveRelevantChunks } from '@/lib/search/retrieve';
import { generateAnswer } from '@/lib/search/answer';
import type { SearchResultItem } from '@/lib/types';

interface CsvQuestion {
  no: string;
  question: string;
  expectedAnswer: string;
  expectedSourceDoc: string;
  expectedSourceSection: string;
  kind: string;
}

interface EvalRow {
  no: string;
  question: string;
  expectedAnswer: string;
  answer: string;
  found: boolean;
  sources: string;
  usedSimilarityMin: string;
  usedSimilarityMax: string;
  embeddingMs: number;
  searchMs: number;
  claudeMs: number;
  totalMs: number;
}

const CSV_PATH = path.resolve(process.cwd(), 'samples/case3-test-questions.csv');
const RESULT_PATH = path.resolve(process.cwd(), 'samples/eval-result.csv');
const SLOW_THRESHOLD_MS = 5000;

/**
 * 入力CSVは「期待される回答」列にエスケープなしのカンマ(例: "5,000円")を含むため、
 * 先頭(番号・質問)と末尾(出典文書・出典セクション・種別)を固定個数として切り出し、
 * 残りを「期待される回答」として結合する。
 */
function parseCsvLine(line: string): CsvQuestion {
  const fields = line.split(',');
  const no = fields[0];
  const question = fields[1];
  const kind = fields[fields.length - 1];
  const expectedSourceSection = fields[fields.length - 2];
  const expectedSourceDoc = fields[fields.length - 3];
  const expectedAnswer = fields.slice(2, fields.length - 3).join(',');
  return { no, question, expectedAnswer, expectedSourceDoc, expectedSourceSection, kind };
}

async function loadQuestions(): Promise<CsvQuestion[]> {
  const raw = await readFile(CSV_PATH, 'utf-8');
  const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const [, ...dataLines] = lines; // 先頭行はヘッダー
  return dataLines.map(parseCsvLine);
}

function escapeCsvField(value: string): string {
  if (/[",\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function toCsvLine(values: string[]): string {
  return values.map(escapeCsvField).join(',');
}

function formatSources(sources: { fileName: string; pageNumber: number | null }[]): string {
  if (sources.length === 0) return '-';
  return sources.map((s) => `${s.fileName} p.${s.pageNumber ?? '-'}`).join('; ');
}

/**
 * 「使われたチャンク」(sources の fileName+pageNumber と一致する取得チャンク)の
 * 類似度の最小・最大を求める。found=false または一致が無い場合は '-'。
 */
function computeUsedSimilarityRange(
  chunks: SearchResultItem[],
  sources: { fileName: string; pageNumber: number | null }[]
): { min: string; max: string } {
  if (sources.length === 0) return { min: '-', max: '-' };
  const sourceKeys = new Set(sources.map((s) => `${s.fileName}::${s.pageNumber}`));
  const matched = chunks.filter((c) => sourceKeys.has(`${c.fileName}::${c.pageNumber}`));
  if (matched.length === 0) return { min: '-', max: '-' };
  const similarities = matched.map((c) => c.similarity);
  return {
    min: Math.min(...similarities).toFixed(4),
    max: Math.max(...similarities).toFixed(4),
  };
}

async function runOne(question: string): Promise<{
  answer: string;
  found: boolean;
  sources: { fileName: string; pageNumber: number | null }[];
  usedSimilarityMin: string;
  usedSimilarityMax: string;
  embeddingMs: number;
  searchMs: number;
  claudeMs: number;
}> {
  const { chunks, embeddingMs, searchMs } = await retrieveRelevantChunks(question);

  if (chunks.length === 0) {
    return {
      answer: '該当する情報が見つかりません',
      found: false,
      sources: [],
      usedSimilarityMin: '-',
      usedSimilarityMax: '-',
      embeddingMs,
      searchMs,
      claudeMs: 0,
    };
  }

  const { found, answer, sources, claudeMs } = await generateAnswer(question, chunks);
  const { min, max } = computeUsedSimilarityRange(chunks, sources);

  return {
    answer,
    found,
    sources,
    usedSimilarityMin: min,
    usedSimilarityMax: max,
    embeddingMs,
    searchMs,
    claudeMs,
  };
}

async function main(): Promise<void> {
  const questions = await loadQuestions();

  if (questions.length === 0) {
    console.error('CSVから質問を読み込めませんでした。');
    process.exitCode = 1;
    return;
  }

  // --- ウォームアップ(1問目を使い、初回の埋め込みモデル読み込み時間を分離して記録) ---
  console.log('=== ウォームアップ ===');
  const warmupStart = performance.now();
  const warmup = await runOne(questions[0].question);
  const warmupTotalMs = performance.now() - warmupStart;
  console.log(
    `ウォームアップ完了: embeddingMs=${warmup.embeddingMs.toFixed(1)} searchMs=${warmup.searchMs.toFixed(1)} ` +
      `claudeMs=${warmup.claudeMs.toFixed(1)} totalMs=${warmupTotalMs.toFixed(1)} (初回モデル読み込み込み)`
  );
  console.log('');

  // --- 本実行: CSVの12問を順に実行 ---
  console.log('=== 12問の本実行 ===');
  const rows: EvalRow[] = [];

  for (const q of questions) {
    const runStart = performance.now();
    const result = await runOne(q.question);
    const totalMs = performance.now() - runStart;

    rows.push({
      no: q.no,
      question: q.question,
      expectedAnswer: q.expectedAnswer,
      answer: result.answer,
      found: result.found,
      sources: formatSources(result.sources),
      usedSimilarityMin: result.usedSimilarityMin,
      usedSimilarityMax: result.usedSimilarityMax,
      embeddingMs: result.embeddingMs,
      searchMs: result.searchMs,
      claudeMs: result.claudeMs,
      totalMs,
    });

    console.log(
      `Q${q.no} found=${result.found} totalMs=${totalMs.toFixed(1)} ` +
        `(embedding=${result.embeddingMs.toFixed(1)} search=${result.searchMs.toFixed(1)} claude=${result.claudeMs.toFixed(1)})`
    );
  }

  // --- CSV出力 ---
  const header = [
    '番号',
    '質問',
    '期待される回答',
    '実際の回答',
    'found',
    '出典',
    '類似度最小(使用チャンク)',
    '類似度最大(使用チャンク)',
    'embeddingMs',
    'searchMs',
    'claudeMs',
    'totalMs',
  ];
  const lines = [toCsvLine(header)];
  for (const r of rows) {
    lines.push(
      toCsvLine([
        r.no,
        r.question,
        r.expectedAnswer,
        r.answer,
        String(r.found),
        r.sources,
        r.usedSimilarityMin,
        r.usedSimilarityMax,
        r.embeddingMs.toFixed(1),
        r.searchMs.toFixed(1),
        r.claudeMs.toFixed(1),
        r.totalMs.toFixed(1),
      ])
    );
  }
  await writeFile(RESULT_PATH, lines.join('\n') + '\n', 'utf-8');

  // --- 集計 ---
  const totalMsList = rows.map((r) => r.totalMs);
  const avgMs = totalMsList.reduce((sum, v) => sum + v, 0) / totalMsList.length;
  const maxMs = Math.max(...totalMsList);
  const slowRows = rows.filter((r) => r.totalMs > SLOW_THRESHOLD_MS);

  console.log('');
  console.log('=== 集計 ===');
  console.log(`平均totalMs: ${avgMs.toFixed(1)}`);
  console.log(`最大totalMs: ${maxMs.toFixed(1)}`);
  if (slowRows.length === 0) {
    console.log(`5秒超の問題: なし`);
  } else {
    console.log(`5秒超の問題: ${slowRows.map((r) => `Q${r.no}(${r.totalMs.toFixed(0)}ms)`).join(', ')}`);
  }

  // --- 「文書にない質問」のfound=false自動チェック ---
  const noAnswerExpectedNos = questions
    .filter((q) => q.kind.includes('該当なし'))
    .map((q) => q.no);
  console.log('');
  console.log('=== ハルシネーション検証(文書に記載がない質問) ===');
  for (const no of noAnswerExpectedNos) {
    const row = rows.find((r) => r.no === no);
    if (!row) continue;
    const ok = row.found === false;
    console.log(`Q${no}: found=${row.found} -> ${ok ? 'OK(found=false)' : 'NG(found=trueになっている)'}`);
  }

  console.log('');
  console.log(`結果CSVを書き出しました: ${RESULT_PATH}`);
}

main().catch((err) => {
  console.error('評価スクリプトが異常終了しました:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});

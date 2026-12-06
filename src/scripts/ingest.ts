/**
 * 取り込みスクリプト。
 *
 * 実行方法:
 *   node --env-file=.env.local --conditions=react-server --import tsx src/scripts/ingest.ts <ファイルまたはフォルダ> [--dry-run]
 *
 * 通常実行時に表示するのは「ファイル名・チャンク数・最大トークン数・スキップ有無」の要約のみ。
 * 環境変数の値・チャンク本文・埋め込みベクトルは出力しない。
 *
 * --dry-run: DBへの書き込み・埋め込みモデルの読み込みを行わず、ファイル名・ページ番号・
 * chunk_index・トークン数・先頭60文字(表を含むチャンクは全文)を一覧表示する確認専用モード。
 */
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { getSupportedExtensions } from '@/lib/ingest/parser';
import { ingestFile, type IngestResult } from '@/lib/ingest/pipeline';

async function collectTargetFiles(inputPath: string): Promise<string[]> {
  const supportedExtensions = new Set(getSupportedExtensions());
  const stats = await stat(inputPath);

  if (stats.isFile()) {
    return [inputPath];
  }

  if (stats.isDirectory()) {
    const entries = await readdir(inputPath, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && supportedExtensions.has(path.extname(entry.name).toLowerCase()))
      .map((entry) => path.join(inputPath, entry.name))
      .sort();
  }

  throw new Error(`ファイルでもフォルダでもありません: ${inputPath}`);
}

function printSummary(results: Array<{ result?: IngestResult; error?: string; fileName: string }>, dryRun: boolean): void {
  console.log('');
  console.log('ファイル名\tチャンク数\t最大トークン数\tスキップ');
  for (const item of results) {
    if (item.error) {
      console.log(`${item.fileName}\t-\t-\tエラー: ${item.error}`);
      continue;
    }
    const r = item.result!;
    console.log(`${r.fileName}\t${r.chunkCount}\t${r.maxTokenCount}\t${r.skipped ? 'スキップ' : '-'}`);
  }
  console.log('');

  if (!dryRun) return;

  console.log('--dry-run: チャンク一覧(DBへの書き込み・埋め込みは行っていません)');
  console.log('');
  for (const item of results) {
    if (item.error || !item.result?.chunkPreviews) continue;
    console.log(`# ${item.fileName}`);
    for (const chunk of item.result.chunkPreviews) {
      const page = chunk.pageNumber === null ? '-' : String(chunk.pageNumber);
      console.log(`[page=${page} chunk_index=${chunk.chunkIndex} tokens=${chunk.tokenCount}]`);
      console.log(chunk.preview);
      console.log('');
    }
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const inputArg = args.find((arg) => arg !== '--dry-run');

  if (!inputArg) {
    console.error('使い方: ingest.ts <ファイルまたはフォルダの絶対パス> [--dry-run]');
    process.exitCode = 1;
    return;
  }

  const inputPath = path.resolve(inputArg);
  const targetFiles = await collectTargetFiles(inputPath);

  if (targetFiles.length === 0) {
    console.log(`対象ファイルが見つかりませんでした(対応拡張子: ${getSupportedExtensions().join(', ')})。`);
    return;
  }

  const results: Array<{ result?: IngestResult; error?: string; fileName: string }> = [];
  let hasError = false;

  for (const filePath of targetFiles) {
    const fileName = path.basename(filePath);
    try {
      const result = await ingestFile(filePath, undefined, dryRun);
      results.push({ result, fileName });
    } catch (err) {
      hasError = true;
      results.push({ fileName, error: err instanceof Error ? err.message : String(err) });
    }
  }

  printSummary(results, dryRun);

  if (hasError) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('取り込み処理が異常終了しました:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});

/**
 * 取り込みスクリプト。
 *
 * 実行方法:
 *   node --env-file=.env.local --conditions=react-server --import tsx src/scripts/ingest.ts <ファイルまたはフォルダ>
 *
 * 表示するのは「ファイル名・チャンク数・最大トークン数・スキップ有無」の要約のみ。
 * 環境変数の値・チャンク本文・埋め込みベクトルは出力しない。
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

function printSummary(results: Array<{ result?: IngestResult; error?: string; fileName: string }>): void {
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
}

async function main(): Promise<void> {
  const inputArg = process.argv[2];
  if (!inputArg) {
    console.error('使い方: ingest.ts <ファイルまたはフォルダの絶対パス>');
    process.exitCode = 1;
    return;
  }

  const inputPath = path.resolve(inputArg);
  const targetFiles = await collectTargetFiles(inputPath);

  if (targetFiles.length === 0) {
    console.log('対象ファイルが見つかりませんでした(Markdown(.md)のみ対応)。');
    return;
  }

  const results: Array<{ result?: IngestResult; error?: string; fileName: string }> = [];
  let hasError = false;

  for (const filePath of targetFiles) {
    const fileName = path.basename(filePath);
    try {
      const result = await ingestFile(filePath);
      results.push({ result, fileName });
    } catch (err) {
      hasError = true;
      results.push({ fileName, error: err instanceof Error ? err.message : String(err) });
    }
  }

  printSummary(results);

  if (hasError) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('取り込み処理が異常終了しました:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});

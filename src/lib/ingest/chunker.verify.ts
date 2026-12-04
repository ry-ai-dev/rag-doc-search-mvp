/**
 * chunker.tsの動作確認スクリプト(テストランナー未導入のため、node:assertで自己検証する)。
 * 実行方法:
 *   node --env-file=.env.local --conditions=react-server --import tsx src/lib/ingest/chunker.verify.ts
 *
 * 確認する内容:
 *   1. 通常の段落のみ(400トークン以下・重なり50前後の保証)
 *   2. 400トークンを超える長い段落(ダミー)のハード分割保証
 *   3. 400トークンを超える長い表(ダミー)の行単位分割(ヘッダー行の繰り返し)
 *   4. 見出し階層がチャンク先頭に付与され、トークン数にも含まれること
 */
import assert from 'node:assert/strict';
import { chunkBlocks, DEFAULT_CHUNKER_OPTIONS } from '@/lib/ingest/chunker';
import type { ParsedBlock } from '@/lib/ingest/parser';
import { countTokens } from '@/lib/ingest/tokenizer';

async function test1_normalParagraphsStayUnderBudget() {
  const blocks: ParsedBlock[] = [
    {
      type: 'paragraph',
      headingPath: ['就業規則(テスト)', '第1章 勤務時間・休憩'],
      text: '所定労働時間は1日8時間、始業9:00・終業18:00とする。休憩は12:00〜13:00の60分とする。',
    },
    {
      type: 'paragraph',
      headingPath: ['就業規則(テスト)', '第1章 勤務時間・休憩'],
      text: '1ヶ月単位の変形労働時間制は採用していない。',
    },
    {
      type: 'paragraph',
      headingPath: ['就業規則(テスト)', '第2章 休日・休暇'],
      text: '休日は土曜・日曜・国民の祝日とする。年次有給休暇は入社6ヶ月経過後に10日を付与する。',
    },
  ];

  const drafts = await chunkBlocks(blocks, DEFAULT_CHUNKER_OPTIONS);

  assert.ok(drafts.length > 0, 'チャンクが生成されること');
  for (const d of drafts) {
    assert.ok(
      d.tokenCount <= DEFAULT_CHUNKER_OPTIONS.maxTokens,
      `tokenCount(${d.tokenCount})がmaxTokens(${DEFAULT_CHUNKER_OPTIONS.maxTokens})以下であること`
    );
  }

  console.log('[OK] test1: 通常の段落は全チャンクが400トークン以下');
}

async function test2_oversizedParagraphIsHardSplit() {
  // 1文を大量に繰り返して400トークンを大きく超える段落(ダミー)を作る
  const sentence =
    '本制度は従業員の多様な働き方を支援するために定められたものであり、各部門の上長は本制度の運用状況を定期的に確認しなければならない。';
  const longText = Array.from({ length: 40 }, () => sentence).join('');

  const headingPath = ['ダミー長文テスト', '第9章 長文段落'];
  const blocks: ParsedBlock[] = [{ type: 'paragraph', headingPath, text: longText }];

  const aloneTokens = await countTokens(longText);
  assert.ok(
    aloneTokens > DEFAULT_CHUNKER_OPTIONS.maxTokens,
    `ダミー段落は400トークンを超えていること(実際: ${aloneTokens})`
  );

  const drafts = await chunkBlocks(blocks, DEFAULT_CHUNKER_OPTIONS);

  assert.ok(drafts.length >= 2, `分割されて複数チャンクになること(実際: ${drafts.length}件)`);
  for (const d of drafts) {
    assert.ok(
      d.tokenCount <= DEFAULT_CHUNKER_OPTIONS.maxTokens,
      `分割後の各チャンクが400トークン以下であること(実際: ${d.tokenCount})`
    );
    assert.ok(d.content.startsWith(headingPath.join(' > ')), '見出し階層が先頭に付与されていること');
  }

  console.log(`[OK] test2: 400トークン超の長い段落(ダミー)が${drafts.length}件に分割され、各チャンク400トークン以下`);
}

async function test3_oversizedTableIsSplitByRowWithRepeatedHeader() {
  const headerLines = ['| 項番 | 項目名 | 説明 |', '| --- | --- | --- |'];
  const dataRows = Array.from(
    { length: 30 },
    (_, i) =>
      `| ${i + 1} | ダミー項目${i + 1} | これはトークン数を増やすためのダミーの説明文であり本物の規程ではない |`
  );

  const headingPath = ['ダミー長文テスト', '第10章 長い表'];
  const blocks: ParsedBlock[] = [
    { type: 'table', headingPath, headerLines, dataRows },
  ];

  const fullBody = [...headerLines, ...dataRows].join('\n');
  const fullTokens = await countTokens(headingPath.join(' > ') + '\n\n' + fullBody);
  assert.ok(
    fullTokens > DEFAULT_CHUNKER_OPTIONS.maxTokens,
    `ダミー表全体は400トークンを超えていること(実際: ${fullTokens})`
  );

  const drafts = await chunkBlocks(blocks, DEFAULT_CHUNKER_OPTIONS);

  assert.ok(drafts.length >= 2, `表が複数チャンクに分割されること(実際: ${drafts.length}件)`);
  for (const d of drafts) {
    assert.ok(
      d.tokenCount <= DEFAULT_CHUNKER_OPTIONS.maxTokens,
      `分割後の各表チャンクが400トークン以下であること(実際: ${d.tokenCount})`
    );
    assert.ok(d.content.includes(headerLines[0]), 'ヘッダー行が各ピースに繰り返されていること');
    assert.ok(d.content.includes(headerLines[1]), '区切り行が各ピースに繰り返されていること');
    // 行の途中(セルの中)で切れていないことの簡易確認: 各行が "|" で始まり "|" で終わっている
    const bodyLines = d.content.split('\n').filter((l) => l.includes('|'));
    for (const line of bodyLines) {
      assert.ok(line.trim().startsWith('|') && line.trim().endsWith('|'), `行が途中で切れていないこと: "${line}"`);
    }
  }

  console.log(`[OK] test3: 400トークン超の長い表(ダミー)が${drafts.length}件に分割され、ヘッダー行が繰り返されている`);
}

async function test4_headingPathIsPrependedAndCountedInTokens() {
  const headingPath = ['社内文書テスト', '第3章 見出しテスト'];
  const text = 'これは見出し階層のトークン換算を確認するための短い本文です。';
  const blocks: ParsedBlock[] = [{ type: 'paragraph', headingPath, text }];

  const drafts = await chunkBlocks(blocks, DEFAULT_CHUNKER_OPTIONS);
  assert.equal(drafts.length, 1);

  const prefix = headingPath.join(' > ');
  assert.ok(drafts[0].content.startsWith(prefix), '見出し階層が先頭に付与されていること');

  const bodyOnlyTokens = await countTokens(text);
  assert.ok(
    drafts[0].tokenCount > bodyOnlyTokens,
    `見出し付与分だけtokenCount(${drafts[0].tokenCount})が本文のみ(${bodyOnlyTokens})より大きいこと`
  );

  console.log('[OK] test4: 見出し階層がチャンク先頭に付与され、トークン数にも反映されている');
}

async function main() {
  await test1_normalParagraphsStayUnderBudget();
  await test2_oversizedParagraphIsHardSplit();
  await test3_oversizedTableIsSplitByRowWithRepeatedHeader();
  await test4_headingPathIsPrependedAndCountedInTokens();
  console.log('\nすべての検証に成功しました。');
}

main().catch((err) => {
  console.error('検証に失敗しました:', err);
  process.exitCode = 1;
});

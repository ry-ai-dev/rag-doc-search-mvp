/**
 * email-domain.tsの動作確認スクリプト(テストランナー未導入のため、node:assertで自己検証する)。
 * 実行方法:
 *   npx tsx src/lib/auth/email-domain.verify.ts
 */
import assert from 'node:assert/strict';
import { isAllowedEmail } from '@/lib/auth/email-domain';

function test1_normalMatch() {
  assert.equal(isAllowedEmail('user@example.com', 'example.com'), true);
}

function test2_domainMismatch() {
  assert.equal(isAllowedEmail('user@other.com', 'example.com'), false);
}

function test3_endsWithTrap_prefixDomain() {
  // "evilexample.com" は "example.com" でendsWithすると誤って一致してしまう典型例
  assert.equal(isAllowedEmail('user@evilexample.com', 'example.com'), false);
}

function test4_endsWithTrap_suffixSubdomain() {
  // "example.com.evil.com" はallowedDomainを含むが完全一致ではない
  assert.equal(isAllowedEmail('user@example.com.evil.com', 'example.com'), false);
}

function test5_caseInsensitive() {
  assert.equal(isAllowedEmail('USER@EXAMPLE.COM', 'example.com'), true);
  assert.equal(isAllowedEmail('user@Example.Com', 'EXAMPLE.COM'), true);
}

function test6_multipleAtSigns() {
  assert.equal(isAllowedEmail('a@b@example.com', 'example.com'), false);
  assert.equal(isAllowedEmail('user@@example.com', 'example.com'), false);
}

function test7_emptyString() {
  assert.equal(isAllowedEmail('', 'example.com'), false);
}

function test8_emptyLocalOrDomainPart() {
  assert.equal(isAllowedEmail('@example.com', 'example.com'), false);
  assert.equal(isAllowedEmail('user@', 'example.com'), false);
}

function test9_allowedDomainUnset_failClosed() {
  assert.equal(isAllowedEmail('user@example.com', null), false);
  assert.equal(isAllowedEmail('user@example.com', ''), false);
}

function main() {
  test1_normalMatch();
  test2_domainMismatch();
  test3_endsWithTrap_prefixDomain();
  test4_endsWithTrap_suffixSubdomain();
  test5_caseInsensitive();
  test6_multipleAtSigns();
  test7_emptyString();
  test8_emptyLocalOrDomainPart();
  test9_allowedDomainUnset_failClosed();
  console.log('email-domain.verify.ts: all tests passed');
}

main();

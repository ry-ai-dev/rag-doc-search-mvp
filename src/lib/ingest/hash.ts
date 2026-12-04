import { createHash } from 'node:crypto';

/** ファイル内容(バイト列)からcontent_hash(sha256の16進文字列)を計算する。 */
export function computeContentHash(fileContent: Buffer): string {
  return createHash('sha256').update(fileContent).digest('hex');
}

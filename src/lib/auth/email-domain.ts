/**
 * メールアドレスの「@より後ろ」が許可ドメインと完全一致するかを判定する。
 * endsWith等の部分一致は使わない(例: "evilexample.com" や "user@example.com.evil.com" を
 * 誤って許可してしまう事故を避けるため)。
 *
 * - allowedDomain が null/空文字の場合は fail-closed(常にfalse)。
 * - email は「@」を1個だけ含むことを要求する(0個・2個以上は不正とみなしfalse)。
 * - 比較は小文字に正規化して行う。
 */
export function isAllowedEmail(email: string, allowedDomain: string | null): boolean {
  if (!allowedDomain) {
    return false;
  }

  const parts = email.split('@');
  if (parts.length !== 2) {
    return false;
  }

  const [localPart, domainPart] = parts;
  if (localPart.length === 0 || domainPart.length === 0) {
    return false;
  }

  return domainPart.toLowerCase() === allowedDomain.toLowerCase();
}

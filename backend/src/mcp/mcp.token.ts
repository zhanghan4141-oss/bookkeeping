import { createHash, randomBytes } from 'node:crypto';

/** Agent Token 前缀（凭此前缀识别类型；不含用户信息） */
export const TOKEN_PREFIX = 'bk_';

/** 生成新 token：`bk_` + 32 字节随机（base64url ≈ 43 字符） */
export function generateAgentToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

/** 存储用 hash（sha256 hex），明文不落库 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
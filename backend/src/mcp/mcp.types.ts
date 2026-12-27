import { Prisma } from '@prisma/client';

/** 鉴权 scope 常量（渐进授权模型，见 docs/mcp-plan.md §4.2） */
export const SCOPE_READ = 'bookkeeping:read';
export const SCOPE_WRITE = 'bookkeeping:write';
export const SCOPE_ADMIN = 'bookkeeping:admin';

export const SCOPES_READ = [SCOPE_READ];
export const SCOPES_WRITE = [SCOPE_READ, SCOPE_WRITE];
export const SCOPES_ADMIN = [SCOPE_READ, SCOPE_WRITE, SCOPE_ADMIN];

/** 会话内解析出的 MCP 调用者身份（注入到 SDK AuthInfo.extra） */
export interface McpCaller {
  userId: string;
  scopes: string[];
}

/**
 * 结构化输出前的递归清洗：
 * - Prisma Decimal → number
 * - Date → YYYY-MM-DD（日期型字段统一 `YYYY-MM-DD` 口径，与前端一致）
 * - 数组浅递归；普通对象逐键递归（排除 `__proto__` 等内部键）
 * 保证 structuredContent 是纯 JSON-safe 值。
 */
export function toJsonValue(value: unknown, depth = 0): any {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  // Prisma Decimal（decimal.js 实例）：转 number
  if (value instanceof Prisma.Decimal || typeof (value as any)?.toNumber === 'function' && !Array.isArray(value) && (value as any)?.constructor?.name === 'Decimal') {
    return Number((value as any).toNumber());
  }
  if (Array.isArray(value)) {
    return value.slice(0, 500).map((v) => toJsonValue(v, depth + 1));
  }
  if (typeof value === 'object') {
    if (depth > 10) return String(value);
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === '__proto__' || k === 'constructor') continue;
      out[k] = toJsonValue(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

/** 工具返回：文本摘要 + 结构化数据 */
export function toolResult(summary: string, data: unknown) {
  return {
    content: [{ type: 'text' as const, text: summary }],
    structuredContent: toJsonValue(data),
  };
}
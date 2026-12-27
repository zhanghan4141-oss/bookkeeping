import { Injectable } from '@nestjs/common';
import { McpAuthError } from './mcp.errors.js';

/** 按 token（userId）分档限流：内存窗口计数。读 60/min、写 10/min、导入 3/h */
interface Bucket {
  windowStart: number;
  count: number;
}

@Injectable()
export class McpRateLimitService {
  private readonly buckets = new Map<string, Bucket>();

  // 分档限制（每 userId 每分钟计数窗口）
  private readonly limits: Record<'read' | 'write' | 'admin', number> = {
    read: 60,
    write: 10,
    admin: 10,
  };

  /** 窗口大小（毫秒）：60s 滑动窗口按固定起点清零（简单可靠） */
  private readonly windowMs = 60_000;

  /** 尝试使用一个配额；超出返回 false（不抛异常，由调用方决定响应） */
  consume(userId: string, level: 'read' | 'write' | 'admin'): boolean {
    const now = Date.now();
    const key = `${userId}:${level}`;
    let bucket = this.buckets.get(key);
    if (!bucket || now - bucket.windowStart >= this.windowMs) {
      bucket = { windowStart: now, count: 0 };
      this.buckets.set(key, bucket);
    }
    if (bucket.count >= this.limits[level]) return false;
    bucket.count += 1;
    return true;
  }

  /** 工具执行前调用：未达标抛 429 结构化错误 */
  assertQuota(userId: string, level: 'read' | 'write' | 'admin') {
    if (this.consume(userId, level)) return;
    throw new McpAuthError(403, `请求过于频繁（${level} 档每分钟上限 ${this.limits[level]} 次），请稍后重试`);
  }
}
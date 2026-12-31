import { Injectable } from '@nestjs/common';

interface Bucket {
  windowStart: number;
  count: number;
}

/**
 * 进程内固定窗口限流：用于登录/注册防爆破、防批量注册。
 * 单实例部署够用；多实例横向扩容需换 Redis 等共享存储（否则各实例独立计数）。
 */
@Injectable()
export class RateLimitService {
  private readonly buckets = new Map<string, Bucket>();

  /** 命中一次配额；超限返回 true（应拒绝），未超限计数并返回 false */
  hit(key: string, max: number, windowMs: number): boolean {
    const now = Date.now();
    let bucket = this.buckets.get(key);
    if (!bucket || now - bucket.windowStart >= windowMs) {
      bucket = { windowStart: now, count: 0 };
      this.buckets.set(key, bucket);
    }
    if (bucket.count >= max) return true;
    bucket.count += 1;
    return false;
  }
}

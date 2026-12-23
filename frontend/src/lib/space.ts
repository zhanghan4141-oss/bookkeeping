import type { Ledger } from '../types';

/** 内置「共享空间」的选择哨兵值：非本人创建的账本默认归属这里 */
export const SHARED_SPACE_ID = '__shared__';

/**
 * 账本是否属于指定空间桶：
 * - SHARED_SPACE_ID（共享空间）：非本人所有且未归类
 * - null（默认空间）：本人所有且未归类
 * - 命名空间 id：已归类到该空间（无论本人所有还是共享）
 */
export function spaceMatches(l: Ledger, spaceId: string | null): boolean {
  if (spaceId === SHARED_SPACE_ID) return l.role !== 'owner' && !l.spaceId;
  if (spaceId === null) return l.role === 'owner' && !l.spaceId;
  return l.spaceId === spaceId;
}

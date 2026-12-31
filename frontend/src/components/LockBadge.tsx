import type { Transaction } from '../types';

export function lockBadge(
  t: Transaction,
  isViewer: boolean,
): { label: string; color: string } | null {
  if (t.loanId) return { label: '自动·贷款', color: '#ff8f1f' };
  if (t.expensePlanId) return { label: '自动·计划', color: '#722ed1' };
  if (isViewer) return { label: '只读', color: '#8a8f99' };
  return null;
}

/** 流水锁定来源胶囊：自动·贷款 / 自动·计划 / 只读 */
export default function LockBadge({
  t,
  isViewer,
}: {
  t: Transaction;
  isViewer: boolean;
}) {
  const b = lockBadge(t, isViewer);
  if (!b) return null;
  return (
    <span
      style={{
        marginLeft: 6,
        fontSize: 10,
        padding: '1px 5px',
        borderRadius: 6,
        background: b.color,
        color: '#fff',
        whiteSpace: 'nowrap',
        lineHeight: '14px',
      }}
    >
      {b.label}
    </span>
  );
}
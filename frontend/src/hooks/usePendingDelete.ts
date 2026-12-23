import { useCallback, useEffect, useRef, useState } from 'react';

/** 撤销窗口时长（ms） */
const UNDO_WINDOW_MS = 4000;

/**
 * 「删除 + 可撤销」：调用 request() 后立即进入待删状态（由调用方把 pendingId 从列表中过滤掉），
 * UNDO_WINDOW_MS 内可 undo() 恢复；超时自动执行 commit（真正删除 + 刷新）。
 * 期间再次 request() 会先把上一条立即提交，避免漏删。
 */
export function usePendingDelete() {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [label, setLabel] = useState('已删除');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitRef = useRef<(() => void) | null>(null);

  const commitNow = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setPendingId(null);
    const commit = commitRef.current;
    commitRef.current = null;
    commit?.();
  }, []);

  const request = useCallback(
    (id: string, commit: () => void, text = '已删除') => {
      // 上一条还没提交（用户连续删）→ 先立即提交上一条
      if (timerRef.current) commitNow();
      commitRef.current = commit;
      setLabel(text);
      setPendingId(id);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setPendingId(null);
        const c = commitRef.current;
        commitRef.current = null;
        c?.();
      }, UNDO_WINDOW_MS);
    },
    [commitNow],
  );

  const undo = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    commitRef.current = null;
    setPendingId(null);
  }, []);

  // 页面卸载时仍有待提交的删除 → 立即提交，避免「看起来删了但没真删」
  useEffect(() => commitNow, [commitNow]);

  return { pendingId, label, request, undo };
}

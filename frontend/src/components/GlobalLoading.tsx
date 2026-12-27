import { useEffect, useState } from 'react';
import { SpinLoading } from 'antd-mobile';
import { useIsFetching } from '@tanstack/react-query';
import { getPending, getPendingLabel, onPendingChange } from '../lib/requestPending';

/**
 * 全局加载覆盖层：读请求「首次加载」（尚无缓存数据）或写/导出请求在途时显示遮罩 + 文字提示。
 * - 读数据：仅 status=pending（无数据）且正在 fetch 时显示，后台刷新（有旧数据）不闪遮罩
 * - 写数据/导出：axios 拦截器计数（含 GET+blob 导出），文字按请求类型展示（导入/导出/处理）
 * z-index 高于 antd-mobile 弹窗（1000）保证弹窗内提交也能看到反馈，
 * 低于 AppUpdateOverlay（2000）与应用锁（3000）避免盖住更高优先级的系统层。
 */
export default function GlobalLoading() {
  // 首次加载中的读请求数（useIsFetching 只统计 fetchStatus=fetching 的 query，再用 predicate 过滤无数据态）
  const pendingReads = useIsFetching({
    predicate: (q) => q.state.status === 'pending',
  });
  const [writePending, setWritePending] = useState(getPending());
  const [label, setLabel] = useState<string | undefined>(getPendingLabel());
  useEffect(() => {
    setWritePending(getPending());
    setLabel(getPendingLabel());
    return onPendingChange(() => {
      setWritePending(getPending());
      setLabel(getPendingLabel());
    });
  }, []);

  const show = pendingReads > 0 || writePending > 0;

  // 显示节流：请求持续超过 ~350ms 才渲染遮罩（快速请求一闪而过反而干扰），一旦显示则保持到结束
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (show) {
      const t = setTimeout(() => setVisible(true), 350);
      return () => clearTimeout(t);
    }
    setVisible(false);
    return undefined;
  }, [show]);

  if (!visible) return null;

  // 文字：写请求用拦截器语义标签；读请求首次加载用「正在加载...」
  const text = writePending > 0 ? (label ?? '正在处理...') : '正在加载...';

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(0,0,0,0.3)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        zIndex: 1500,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          background: 'rgba(255,255,255,0.92)',
          padding: '14px 18px',
          borderRadius: 10,
          boxShadow: '0 2px 10px rgba(0,0,0,0.15)',
        }}
      >
        <SpinLoading style={{ fontSize: 24, color: 'var(--primary)' }} />
        <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--text)', marginLeft: 10 }}>{text}</div>
      </div>
    </div>
  );
}
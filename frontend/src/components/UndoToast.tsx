import { hapticTap } from '../lib/haptic';

/**
 * 底部撤销提示条：配合 usePendingDelete 使用。
 * 显示「{label} · 撤销」，点击撤销恢复；随 pendingId 出现/消失。
 */
export default function UndoToast({
  pendingId,
  label,
  onUndo,
  bottom = 'calc(66px + env(safe-area-inset-bottom))',
}: {
  pendingId: string | null;
  label: string;
  onUndo: () => void;
  bottom?: string;
}) {
  if (!pendingId) return null;
  return (
    <div
      style={{
        position: 'fixed',
        left: '50%',
        transform: 'translateX(-50%)',
        bottom,
        zIndex: 1200,
        display: 'flex',
        alignItems: 'center',
        gap: 16,
        padding: '10px 18px',
        borderRadius: 22,
        background: 'rgba(20, 22, 26, 0.92)',
        color: '#fff',
        fontSize: 14,
        boxShadow: '0 4px 16px rgba(0,0,0,.25)',
        maxWidth: 'calc(100vw - 32px)',
      }}
    >
      <span>{label}</span>
      <span
        role="button"
        onClick={() => {
          hapticTap();
          onUndo();
        }}
        style={{ color: '#7cc4ff', fontWeight: 600, cursor: 'pointer', flexShrink: 0 }}
      >
        撤销
      </span>
    </div>
  );
}

import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SpinLoading, Toast } from 'antd-mobile';
import { MoreOutline } from 'antd-mobile-icons';

export interface MoreActionItem {
  key: string;
  label: string;
  danger?: boolean;
  loading?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

/** 标题栏右上角「⋯」缩略按钮：收纳 2 个及以上的操作，点开为右下角下拉菜单 */
export default function MoreActions({ items }: { items: MoreActionItem[] }) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);

  const open = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      setPos({ top: rect.bottom + 4, right: window.innerWidth - rect.right });
    } else {
      setPos({ top: 0, right: 8 });
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={open}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          padding: '4px 8px',
          background: 'none',
          border: 'none',
          color: 'var(--text-muted)',
          fontSize: 20,
          cursor: 'pointer',
        }}
      >
        <MoreOutline />
      </button>
      {pos &&
        createPortal(
          <>
            <div onClick={() => setPos(null)} style={{ position: 'fixed', inset: 0, zIndex: 1200 }} />
            <div
              style={{
                position: 'fixed',
                top: pos.top,
                right: pos.right,
                zIndex: 1201,
                background: 'var(--card)',
                borderRadius: 8,
                boxShadow: '0 6px 16px rgba(0,0,0,.14)',
                padding: 4,
                minWidth: 120,
                maxHeight: '50vh',
                overflowY: 'auto',
              }}
            >
              {items.map((item) => (
                <div
                  key={item.key}
                  role="button"
                  onClick={() => {
                    setPos(null);
                    if (item.disabled) {
                      Toast.show({ content: '当前账本为只读' });
                      return;
                    }
                    item.onClick();
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '11px 14px',
                    fontSize: 15,
                    color: item.disabled ? 'var(--text-muted)' : item.danger ? 'var(--expense)' : 'var(--text)',
                    borderRadius: 6,
                    cursor: item.disabled ? 'not-allowed' : 'pointer',
                    whiteSpace: 'nowrap',
                    opacity: item.disabled ? 0.5 : 1,
                  }}
                >
                  {item.loading && <SpinLoading style={{ fontSize: 14, color: 'var(--primary)' }} />}
                  {item.label}
                </div>
              ))}
            </div>
          </>,
          document.body,
        )}
    </>
  );
}

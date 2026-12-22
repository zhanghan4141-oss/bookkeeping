import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Toast } from 'antd-mobile';

export type SelectOption = { label: string; value: string };

type Props = {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  /** 下拉菜单底部自定义条目（如「更多」「管理」）；点击后关闭下拉并触发 */
  footer?: { label: string; onClick: () => void };
  /** 选项末尾追加「+ 新增」条目（用于快速新增，如新增类别） */
  onAdd?: () => void;
  /** 打开前校验：返回提示文案则 Toast 提示且不打开（如「请先选择账本」） */
  onOpenCheck?: () => string | undefined;
};

/**
 * 通用「选择框下拉」：点击触发框，菜单在框正下方展开（锚定、等宽），非顶部/底部弹窗。
 * 用透明遮罩点击外部关闭；底部可放一个自定义条目。
 * 触发框靠近屏幕底部时自动翻转到上方展开，避免菜单被视口下沿裁掉。
 */
export default function SelectDropdown({ value, options, onChange, placeholder = '请选择', footer, onAdd, onOpenCheck }: Props) {
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.value === value);

  const openDropdown = () => {
    // 前置校验（如类别依赖账本）：未满足则提示且不打开
    const hint = onOpenCheck?.();
    if (hint) {
      Toast.show({ content: hint });
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setMenuPos({ top: rect.bottom + 4, left: rect.left, width: rect.width });
    setOpen(true);
  };

  // 打开后测量菜单实际高度（useLayoutEffect 在绘制前执行，翻转无闪烁）：
  // 触发框下方空间不足时，把菜单改到上方展开。
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const tRect = trigger.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const spaceBelow = viewportH - tRect.bottom - 4;
    if (menu.offsetHeight > spaceBelow) {
      setMenuPos({
        top: Math.max(4, tRect.top - menu.offsetHeight - 4),
        left: tRect.left,
        width: tRect.width,
      });
    }
  }, [open]);

  const rowStyle: CSSProperties = {
    padding: '11px 14px',
    fontSize: 15,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 6,
    cursor: 'pointer',
  };

  return (
    <>
      <div
        ref={triggerRef}
        role="button"
        onClick={openDropdown}
        style={{
          background: 'var(--fill)',
          borderRadius: 8,
          padding: '10px 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          cursor: 'pointer',
        }}
      >
        <span style={{ color: current ? 'var(--text)' : 'var(--text-muted)', fontSize: 15 }}>
          {current?.label ?? placeholder}
        </span>
        <span style={{ color: 'var(--text-muted)', fontSize: 13, marginLeft: 8 }}>▾</span>
      </div>

      {open &&
        createPortal(
          <>
            {/* 透明遮罩：点击外部关闭下拉（z-index 高于弹窗主体 1010 与底部 TabBar 1100） */}
            <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 1200 }} />
            {/* 下拉菜单：锚定在触发框正下方；portal 到 body，避免被弹窗的 transform 变成相对定位而错位 */}
            <div
              ref={menuRef}
              style={{
                position: 'fixed',
                top: menuPos?.top ?? 0,
                left: menuPos?.left ?? 0,
                width: menuPos?.width,
                zIndex: 1201,
                background: 'var(--card)',
                borderRadius: 8,
                boxShadow: '0 6px 16px rgba(0,0,0,.14)',
                padding: 4,
                maxHeight: '50vh',
                overflowY: 'auto',
              }}
            >
              {options.map((o) => (
                <div
                  key={o.value}
                  role="button"
                  onClick={() => {
                    onChange(o.value);
                    setOpen(false);
                  }}
                  style={{
                    ...rowStyle,
                    background: o.value === value ? 'var(--primary-weak)' : undefined,
                    color: o.value === value ? 'var(--primary)' : 'var(--text)',
                    fontWeight: o.value === value ? 600 : 400,
                  }}
                >
                  <span>{o.label}</span>
                  {o.value === value && <span style={{ fontSize: 13 }}>✓</span>}
                </div>
              ))}
              {options.length === 0 && (
                <div style={{ ...rowStyle, color: 'var(--text-muted)', justifyContent: 'center' }}>暂无选项</div>
              )}
              {onAdd && (
                <div
                  role="button"
                  onClick={() => {
                    setOpen(false);
                    onAdd();
                  }}
                  style={{ ...rowStyle, color: 'var(--primary)', borderTop: '1px solid var(--border)', marginTop: 4, paddingTop: 12 }}
                >
                  <span>+ 新增类别</span>
                </div>
              )}
              {footer && (
                <div
                  role="button"
                  onClick={() => {
                    setOpen(false);
                    footer.onClick();
                  }}
                  style={{
                    ...rowStyle,
                    color: 'var(--primary)',
                    borderTop: '1px solid var(--border)',
                    marginTop: 4,
                    paddingTop: 12,
                  }}
                >
                  <span>{footer.label}</span>
                  <span style={{ fontSize: 13 }}>▾</span>
                </div>
              )}
            </div>
          </>,
          document.body,
        )}
    </>
  );
}

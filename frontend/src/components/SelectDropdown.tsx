import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Toast } from 'antd-mobile';

export type SelectOption = { label: string; value: string; extra?: ReactNode; disabled?: boolean };

type Props = {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  /** 下拉菜单底部自定义条目（如「更多」「管理」）；点击后关闭下拉并触发 */
  footer?: { label: string; onClick: () => void; disabled?: boolean };
  /** 选项末尾追加「+ 新增」条目（用于快速新增，如新增类别） */
  onAdd?: () => void;
  /** onAdd 条目置灰不可点（如只读账本不可新增类别） */
  addDisabled?: boolean;
  /** 打开前校验：返回提示文案则 Toast 提示且不打开（如「请先选择账本」） */
  onOpenCheck?: () => string | undefined;
  /** 整项禁用（如编辑锁定字段） */
  disabled?: boolean;
  /** 触发框样式覆盖（如列表内压缩内边距） */
  triggerStyle?: CSSProperties;
};

/**
 * 通用「选择框下拉」：点击触发框，菜单在框正下方展开（锚定、等宽），非顶部/底部弹窗。
 * 用透明遮罩点击外部关闭；底部可放一个自定义条目。
 * 触发框靠近屏幕底部时自动翻转到上方展开，避免菜单被视口下沿裁掉。
 */
export default function SelectDropdown({ value, options, onChange, placeholder = '请选择', footer, onAdd, addDisabled, onOpenCheck, disabled = false, triggerStyle }: Props) {
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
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
    if (rect) setMenuPos({ top: rect.bottom + 4, left: rect.left, width: rect.width, maxHeight: window.innerHeight * 0.5 });
    setOpen(true);
  };

  // 打开后测量菜单内容高度与上下可用空间（useLayoutEffect 在绘制前执行，翻转无闪烁）：
  // 下方放得下则下方展开；否则翻到上方；两侧都不够时取空间更大的一侧并把高度裁剪到该侧，
  // 保证菜单永不超过视口可视范围。
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const tRect = trigger.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const GAP = 4;
    const spaceBelow = viewportH - tRect.bottom - GAP;
    const spaceAbove = tRect.top - GAP;
    const naturalH = menu.scrollHeight;
    let top: number;
    let maxHeight: number;
    if (naturalH <= spaceBelow) {
      top = tRect.bottom + GAP;
      maxHeight = spaceBelow;
    } else if (naturalH <= spaceAbove) {
      top = tRect.top - naturalH - GAP;
      maxHeight = naturalH;
    } else if (spaceBelow >= spaceAbove) {
      top = tRect.bottom + GAP;
      maxHeight = spaceBelow;
    } else {
      top = GAP;
      maxHeight = spaceAbove;
    }
    setMenuPos({ top, left: tRect.left, width: tRect.width, maxHeight });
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
        aria-disabled={disabled}
        onClick={() => !disabled && openDropdown()}
        style={{
          background: 'var(--fill)',
          borderRadius: 8,
          padding: '10px 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          cursor: disabled ? 'not-allowed' : 'pointer',
          opacity: disabled ? 0.55 : 1,
          ...triggerStyle,
        }}
      >
        <span style={{ color: current ? 'var(--text)' : 'var(--text-muted)', fontSize: 15, display: 'inline-flex', alignItems: 'baseline', gap: 4 }}>
          <span>{current?.label ?? placeholder}</span>
          {current?.extra}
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
                maxHeight: menuPos?.maxHeight,
                overflowY: 'auto',
              }}
            >
              {options.map((o) => {
                const isSelected = o.value === value;
                const isDisabled = !!o.disabled && !isSelected;
                return (
                  <div
                    key={o.value}
                    role="button"
                    aria-disabled={isDisabled}
                    onClick={() => {
                      if (o.disabled && !isSelected) {
                        setOpen(false);
                        Toast.show({ content: '当前账本为只读' });
                        return;
                      }
                      onChange(o.value);
                      setOpen(false);
                    }}
                    style={{
                      ...rowStyle,
                      background: isSelected ? 'var(--primary-weak)' : undefined,
                      color: isDisabled ? 'var(--text-muted)' : isSelected ? 'var(--primary)' : 'var(--text)',
                      fontWeight: isSelected ? 600 : 400,
                      opacity: isDisabled ? 0.5 : 1,
                      cursor: isDisabled ? 'not-allowed' : 'pointer',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 4 }}>
                      <span>{o.label}</span>
                      {o.extra}
                    </span>
                    {isSelected && <span style={{ fontSize: 13 }}>✓</span>}
                  </div>
                );
              })}
              {options.length === 0 && (
                <div style={{ ...rowStyle, color: 'var(--text-muted)', justifyContent: 'center' }}>暂无选项</div>
              )}
              {onAdd && (
                <div
                  role="button"
                  aria-disabled={addDisabled}
                  onClick={() => {
                    if (addDisabled) {
                      setOpen(false);
                      Toast.show({ content: '当前账本为只读' });
                      return;
                    }
                    setOpen(false);
                    onAdd();
                  }}
                  style={{
                    ...rowStyle,
                    color: addDisabled ? 'var(--text-muted)' : 'var(--primary)',
                    borderTop: '1px solid var(--border)',
                    marginTop: 4,
                    paddingTop: 12,
                    opacity: addDisabled ? 0.5 : 1,
                    cursor: addDisabled ? 'not-allowed' : 'pointer',
                  }}
                >
                  <span>+ 新增类别</span>
                </div>
              )}
              {footer && (
                <div
                  role="button"
                  aria-disabled={footer.disabled}
                  onClick={() => {
                    if (footer.disabled) {
                      setOpen(false);
                      Toast.show({ content: '当前账本为只读' });
                      return;
                    }
                    setOpen(false);
                    footer.onClick();
                  }}
                  style={{
                    ...rowStyle,
                    color: footer.disabled ? 'var(--text-muted)' : 'var(--primary)',
                    borderTop: '1px solid var(--border)',
                    marginTop: 4,
                    paddingTop: 12,
                    opacity: footer.disabled ? 0.5 : 1,
                    cursor: footer.disabled ? 'not-allowed' : 'pointer',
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

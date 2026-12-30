import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Toast } from 'antd-mobile';
import { DownOutline, UpOutline } from 'antd-mobile-icons';

export type Choice = { label: string; value: string; extra?: ReactNode; disabled?: boolean };
export type ChoiceGroup = { label: string; options: Choice[] };

type Props = {
  options?: Choice[];
  /** 分组选项：按组标题分段渲染（与 options 二选一） */
  groups?: ChoiceGroup[];
  value?: string | string[];
  onChange?: (value: string | string[]) => void;
  multiple?: boolean;
  disabled?: boolean;
  /** 末尾追加一个「+」按钮（用于快速新增，如新增类别） */
  onAdd?: () => void;
  /** 单选模式下点击已选中项可取消选择（回传空字符串 ''） */
  allowDeselect?: boolean;
  /** 紧凑布局：小号内容宽度胶囊、左对齐换行（适合空间选择等条目少的场景） */
  compact?: boolean;
  /** 折叠显示：默认只露出两行，「更多」展开全部、「收起」折叠回两行 */
  collapsible?: boolean;
};

/** 小选项集使用按钮，避免打开滚轮选择器。等宽网格排布（最后一行不再被拉宽），支持按组标题分组。 */
export default function ChoiceButtons({ options = [], groups, value, onChange = () => undefined, multiple = false, disabled = false, onAdd, allowDeselect = false, compact = false, collapsible = false }: Props) {
  const [expanded, setExpanded] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [collapseCount, setCollapseCount] = useState<number | null>(null);

  // 折叠到「两行」且包含末尾的「更多」「+」：按实际宽度流式模拟换行，求出两行内最多能放几个类别（按钮宽度随内容/屏幕自适应）
  useLayoutEffect(() => {
    if (!collapsible) return;
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const containerW = el.getBoundingClientRect().width;
      const catEls = Array.from(el.querySelectorAll<HTMLElement>('[data-measure]'));
      const moreEl = el.querySelector<HTMLElement>('[data-measure-more]');
      const addEl = el.querySelector<HTMLElement>('[data-measure-add]');
      if (!containerW || !catEls.length) return;
      const GAP = 8;
      const moreW = moreEl?.getBoundingClientRect().width ?? 0;
      const addW = addEl?.getBoundingClientRect().width ?? 0;
      const catWs = catEls.map((e) => e.getBoundingClientRect().width);
      // 依次放 n 个类别，再接「更多」「+」，返回最后一行行号（0 起）；<=1 即仍在两行内
      const lastRow = (n: number) => {
        let row = 0;
        let cur = 0;
        const place = (w: number) => {
          if (w <= 0) return;
          if (cur > 0 && cur + GAP + w > containerW) {
            row += 1;
            cur = 0;
          }
          cur = cur === 0 ? w : cur + GAP + w;
        };
        for (let i = 0; i < n; i++) place(catWs[i]);
        place(moreW);
        place(addW);
        return row;
      };
      let lo = 0;
      let hi = catWs.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (lastRow(mid) <= 1) lo = mid;
        else hi = mid - 1;
      }
      setCollapseCount(Math.max(1, lo));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [collapsible, options]);

  // '' 是合法的「未分类/默认空间」选项值，须与 undefined/null（未选择）区分开
  const selected = new Set(Array.isArray(value) ? value : value == null ? [] : [value]);
  const buttonStyle = (active: boolean): CSSProperties => ({
    padding: compact ? '5px 12px' : '9px 12px',
    borderRadius: 8,
    border: `1px solid ${active ? 'var(--primary)' : 'var(--border)'}`,
    background: active ? 'var(--primary-weak)' : 'var(--fill)',
    color: active ? 'var(--primary)' : 'var(--text-secondary)',
    fontSize: compact ? 12 : 13,
    lineHeight: 1.2,
    textAlign: 'center',
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.55 : 1,
  });
  const gridStyle: CSSProperties = compact
    ? { display: 'flex', flexWrap: 'wrap', gap: 6 }
    : {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(72px, 1fr))',
        gap: 8,
      };

  const renderButton = (option: Choice) => {
    const active = selected.has(option.value);
    // 已选中的禁用项仍显示为「选中」，而非置灰（避免用户以为未选中当前只读账本）
    const optDisabled = (disabled || option.disabled) && !active;
    return (
      <div
        key={option.value}
        role="button"
        aria-pressed={active}
        aria-disabled={optDisabled}
        onClick={() => {
          if (disabled) return;
          if (option.disabled && !active) {
            Toast.show({ content: '当前账本为只读' });
            return;
          }
          if (multiple) {
            const next = new Set(selected);
            if (active) next.delete(option.value);
            else next.add(option.value);
            onChange([...next]);
          } else {
            onChange(allowDeselect && active ? '' : option.value);
          }
        }}
        style={{
          ...buttonStyle(active),
          cursor: optDisabled ? 'not-allowed' : 'pointer',
          opacity: optDisabled ? 0.5 : 1,
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 4 }}>
          {option.label}
          {option.extra}
        </span>
      </div>
    );
  };

  if (groups && groups.length) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {groups.map((g) => (
          <div key={g.label}>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 8 }}>{g.label}</div>
            <div style={gridStyle}>{g.options.map(renderButton)}</div>
          </div>
        ))}
      </div>
    );
  }

  // 折叠布局：类别按钮自适应宽度铺开，默认折叠到「两行」（按实际宽度动态测量），「更多/收起」「+」跟在末尾
  if (collapsible) {
    const needsMore = options.length > (collapseCount ?? options.length);
    const visible = expanded || !needsMore ? options : options.slice(0, collapseCount ?? options.length);
    return (
      <div style={{ position: 'relative' }}>
        {/* 隐藏测量层：与可见层同宽，始终渲染全部按钮以测量两行容纳数（随宽度变化由 ResizeObserver 重算） */}
        <div
          ref={wrapRef}
          aria-hidden
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            visibility: 'hidden',
            pointerEvents: 'none',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          {options.map((o) => (
            <div key={o.value} data-measure style={buttonStyle(false)}>
              <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 4 }}>
                {o.label}
                {o.extra}
              </span>
            </div>
          ))}
          <div data-measure-more style={{ ...buttonStyle(false), borderStyle: 'dashed', fontSize: compact ? 12 : 13, whiteSpace: 'nowrap', display: 'flex', alignItems: 'center' }}>
            <DownOutline fontSize={compact ? 12 : 13} />
          </div>
          {onAdd && (
            <div data-measure-add style={{ ...buttonStyle(false), borderStyle: 'dashed', fontSize: compact ? 12 : 13 }}>
              +
            </div>
          )}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {visible.map(renderButton)}
          {needsMore && (
            <div
              role="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
              style={{
                ...buttonStyle(false),
                borderStyle: 'dashed',
                color: 'var(--primary)',
                fontSize: compact ? 12 : 13,
                whiteSpace: 'nowrap',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {expanded ? <UpOutline fontSize={compact ? 12 : 13} /> : <DownOutline fontSize={compact ? 12 : 13} />}
            </div>
          )}
          {onAdd && (
            <div
              role="button"
              onClick={() => {
                if (disabled) return;
                onAdd();
              }}
              style={{
                ...buttonStyle(false),
                borderStyle: 'dashed',
                color: 'var(--primary)',
                fontSize: compact ? 12 : 13,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              +
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div style={gridStyle}>
      {options.map(renderButton)}
      {onAdd && (
        <div
          role="button"
          onClick={() => {
            if (disabled) return;
            onAdd();
          }}
          style={{
            ...buttonStyle(false),
            borderStyle: 'dashed',
            color: 'var(--primary)',
            fontSize: 13,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          +
        </div>
      )}
    </div>
  );
}

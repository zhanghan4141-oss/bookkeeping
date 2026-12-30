import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { DownOutline, UpOutline } from 'antd-mobile-icons';
import { hapticTap } from '../lib/haptic';

export type QuickFillItem = {
  key: string;
  /** 已格式化好的显示文本（如 "¥12.5" / "早餐"） */
  label: string;
  active: boolean;
  onClick: () => void;
};

type Props = {
  items: QuickFillItem[];
};

const GAP = 8;

const chipStyle = (active: boolean): CSSProperties => ({
  padding: '5px 12px',
  borderRadius: 14,
  border: `1px solid ${active ? 'var(--primary)' : 'var(--border)'}`,
  background: active ? 'var(--primary-weak)' : 'var(--fill)',
  color: active ? 'var(--primary)' : 'var(--text-secondary)',
  fontSize: 13,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
});

const arrowStyle: CSSProperties = {
  ...chipStyle(false),
  borderStyle: 'dashed',
  color: 'var(--primary)',
  display: 'inline-flex',
  alignItems: 'center',
  padding: '5px 8px',
};

/**
 * 快速输入备选胶囊（金额常用值 / 备注快捷词）：
 * 一行放得下就全部平铺；放不下只显示一行，末尾跟一个下箭头，点击展开全部（箭头变上箭头，再点收起）。
 */
export default function QuickFillChips({ items }: Props) {
  const [expanded, setExpanded] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [visibleCount, setVisibleCount] = useState(0);

  // 以内容签名作为依赖：调用方每次渲染都会传入新数组，直接依赖数组会导致无限重测
  const signature = items.map((i) => `${i.key}:${i.label}`).join('\u0000');

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const containerW = el.getBoundingClientRect().width;
      const widths = Array.from(el.querySelectorAll<HTMLElement>('[data-chip]')).map(
        (e) => e.getBoundingClientRect().width,
      );
      const arrowW = el.querySelector<HTMLElement>('[data-arrow]')?.getBoundingClientRect().width ?? 0;
      if (!containerW || !widths.length) return;
      const fits = (ws: number[]) => {
        let cur = 0;
        for (const w of ws) {
          if (w <= 0) continue;
          if (cur > 0 && cur + GAP + w > containerW) return false;
          cur = cur === 0 ? w : cur + GAP + w;
        }
        return true;
      };
      if (fits(widths)) {
        setOverflow(false);
        setVisibleCount(widths.length);
        return;
      }
      // 放不下：二分求「N 个胶囊 + 下箭头」能放进一行的最大 N
      let lo = 0;
      let hi = widths.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (fits([...widths.slice(0, mid), arrowW])) lo = mid;
        else hi = mid - 1;
      }
      setOverflow(true);
      setVisibleCount(Math.max(1, lo));
    };
    measure();
    setExpanded(false);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [signature]);

  const renderChip = (item: QuickFillItem) => (
    <div key={item.key} role="button" onClick={item.onClick} style={chipStyle(item.active)}>
      {item.label}
    </div>
  );

  const visibleItems = overflow && !expanded ? items.slice(0, visibleCount) : items;

  return (
    <div style={{ position: 'relative' }}>
      {/* 隐藏测量层：始终渲染全部胶囊 + 下箭头，量出单行可容纳数（宽度变化由 ResizeObserver 重算） */}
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
          gap: GAP,
        }}
      >
        {items.map((item) => (
          <div key={item.key} data-chip style={chipStyle(false)}>
            {item.label}
          </div>
        ))}
        <div data-arrow style={arrowStyle}>
          <DownOutline fontSize={13} />
        </div>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP }}>
        {visibleItems.map(renderChip)}
        {overflow && (
          <div
            role="button"
            aria-expanded={expanded}
            onClick={() => {
              hapticTap();
              setExpanded((v) => !v);
            }}
            style={arrowStyle}
          >
            {expanded ? <UpOutline fontSize={13} /> : <DownOutline fontSize={13} />}
          </div>
        )}
      </div>
    </div>
  );
}

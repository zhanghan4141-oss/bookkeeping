import type { CSSProperties, ReactNode } from 'react';
import { Toast } from 'antd-mobile';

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
};

/** 小选项集使用按钮，避免打开滚轮选择器。等宽网格排布（最后一行不再被拉宽），支持按组标题分组。 */
export default function ChoiceButtons({ options = [], groups, value, onChange = () => undefined, multiple = false, disabled = false, onAdd, allowDeselect = false, compact = false }: Props) {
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
            fontSize: 18,
            lineHeight: 1,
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

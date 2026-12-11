import type { CSSProperties } from 'react';

export type Choice = { label: string; value: string };
export type ChoiceGroup = { label: string; options: Choice[] };

type Props = {
  options?: Choice[];
  /** 分组选项：按组标题分段渲染（与 options 二选一） */
  groups?: ChoiceGroup[];
  value?: string | string[];
  onChange?: (value: string | string[]) => void;
  multiple?: boolean;
  disabled?: boolean;
};

/** 小选项集使用按钮，避免打开滚轮选择器。等宽网格排布（最后一行不再被拉宽），支持按组标题分组。 */
export default function ChoiceButtons({ options = [], groups, value, onChange = () => undefined, multiple = false, disabled = false }: Props) {
  const selected = new Set(Array.isArray(value) ? value : value ? [value] : []);
  const buttonStyle = (active: boolean): CSSProperties => ({
    padding: '9px 12px',
    borderRadius: 8,
    border: `1px solid ${active ? 'var(--primary)' : 'var(--border)'}`,
    background: active ? 'var(--primary-weak)' : 'var(--fill)',
    color: active ? 'var(--primary)' : 'var(--text-secondary)',
    fontSize: 13,
    lineHeight: 1.2,
    textAlign: 'center',
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.55 : 1,
  });
  const gridStyle: CSSProperties = {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(72px, 1fr))',
    gap: 8,
  };

  const renderButton = (option: Choice) => {
    const active = selected.has(option.value);
    return (
      <div
        key={option.value}
        role="button"
        aria-pressed={active}
        aria-disabled={disabled}
        onClick={() => {
          if (disabled) return;
          if (multiple) {
            const next = new Set(selected);
            if (active) next.delete(option.value);
            else next.add(option.value);
            onChange([...next]);
          } else {
            onChange(option.value);
          }
        }}
        style={buttonStyle(active)}
      >
        {option.label}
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

  return <div style={gridStyle}>{options.map(renderButton)}</div>;
}

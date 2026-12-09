import type { CSSProperties } from 'react';

type Choice = { label: string; value: string };

type Props = {
  options: Choice[];
  value?: string | string[];
  onChange?: (value: string | string[]) => void;
  multiple?: boolean;
  disabled?: boolean;
};

/** 小选项集使用按钮，避免打开滚轮选择器。 */
export default function ChoiceButtons({ options, value, onChange = () => undefined, multiple = false, disabled = false }: Props) {
  const selected = new Set(Array.isArray(value) ? value : value ? [value] : []);
  const buttonStyle = (active: boolean): CSSProperties => ({
    flex: '1 1 auto',
    minWidth: 72,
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

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      {options.map((option) => {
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
      })}
    </div>
  );
}

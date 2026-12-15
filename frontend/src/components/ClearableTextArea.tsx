import type { CSSProperties } from 'react';
import { TextArea } from 'antd-mobile';
import { CloseCircleFill } from 'antd-mobile-icons';

type Props = {
  value?: string;
  onChange?: (v: string) => void;
  placeholder?: string;
  rows?: number;
  maxLength?: number;
  autoSize?: boolean | { minRows?: number; maxRows?: number };
  style?: CSSProperties;
};

/** 带「清空」按钮的多行备注框：antd-mobile TextArea 无原生 clearable，补一个与 Input 一致的清空按钮 */
export default function ClearableTextArea({ value, onChange, style, ...rest }: Props) {
  return (
    <div style={{ position: 'relative' }}>
      <TextArea
        value={value}
        onChange={onChange}
        {...rest}
        style={{ ...style, boxSizing: 'border-box', paddingRight: value ? 28 : undefined }}
      />
      {!!value && (
        <span
          role="button"
          aria-label="清空"
          onClick={() => onChange?.('')}
          style={{
            position: 'absolute',
            top: 9,
            right: 2,
            color: 'var(--text-muted)',
            fontSize: 18,
            lineHeight: 1,
            cursor: 'pointer',
            padding: 2,
          }}
        >
          <CloseCircleFill />
        </span>
      )}
    </div>
  );
}

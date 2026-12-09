import { useContext, useState, type CSSProperties } from 'react';
import { Popup } from 'antd-mobile';
import ChoiceButtons from './ChoiceButtons';
import { TabActiveContext } from './KeepAlive';
import { usePopupBack } from '../hooks/usePopupBack';

type Option = { label: string; value: string };

interface Props {
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  placeholder?: string;
  /** 弹窗标题 */
  title?: string;
  disabled?: boolean;
  /** keep-alive 页面把弹窗渲染回页面内，避免 display:none 藏不住 body 层 portal */
  getContainer?: () => HTMLElement;
  /** 触发框样式覆盖（如 settings 列表内压缩内边距） */
  triggerStyle?: CSSProperties;
}

/**
 * 单选字段：点开底部弹窗，弹窗内用按钮选择（替代滚轮选择器 / 页面上平铺的一堆按钮）。
 * 当前选中的值以触发框形式显示，点选后立即关闭弹窗。
 */
export default function PopupChoice({
  value,
  options,
  onChange,
  placeholder = '请选择',
  title,
  disabled = false,
  getContainer,
  triggerStyle,
}: Props) {
  const [open, setOpen] = useState(false);
  const isActive = useContext(TabActiveContext);
  usePopupBack(open, () => setOpen(false));

  const current = options.find((o) => o.value === value);

  return (
    <>
      <div
        role="button"
        aria-disabled={disabled}
        onClick={() => {
          if (!disabled) setOpen(true);
        }}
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
        <span style={{ color: current ? 'var(--text)' : 'var(--text-muted)', fontSize: 15 }}>
          {current?.label ?? placeholder}
        </span>
        <span style={{ color: 'var(--text-muted)', fontSize: 13, marginLeft: 8 }}>▾</span>
      </div>

      <Popup
        visible={open}
        onMaskClick={() => setOpen(false)}
        getContainer={getContainer}
        disableBodyScroll={isActive}
        bodyStyle={{ borderTopLeftRadius: 12, borderTopRightRadius: 12 }}
      >
        <div style={{ padding: 20 }}>
          {title && <div style={{ fontWeight: 600, fontSize: 16, marginBottom: 12 }}>{title}</div>}
          <div style={{ maxHeight: '50vh', overflowY: 'auto' }}>
            <ChoiceButtons
              options={options}
              value={value}
              onChange={(v) => {
                onChange(String(v));
                setOpen(false);
              }}
            />
          </div>
        </div>
      </Popup>
    </>
  );
}

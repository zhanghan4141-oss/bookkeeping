import { useState } from 'react';
import { Popup } from 'antd-mobile';
import SelectDropdown from './SelectDropdown';
import ChoiceButtons from './ChoiceButtons';
import type { Ledger } from '../types';
import { ROLE_BADGE, roleBadgeStyle } from '../lib/role';

type Props = {
  value: string;
  ledgers: Ledger[];
  onChange: (id: string) => void;
  placeholder?: string;
  /** 打开前校验：返回提示文案则 Toast 提示且不打开（如「该空间暂无账本」） */
  onOpenCheck?: () => string | undefined;
};

/**
 * 所属账本选择：选择框下拉，底部「更多」打开完整弹窗选择。
 */
export default function LedgerPicker({ value, ledgers, onChange, placeholder = '请选择账本', onOpenCheck }: Props) {
  const [sheetOpen, setSheetOpen] = useState(false);

  const roleExtra = (l: Ledger) =>
    l.role !== 'owner' ? (
      <>
        <span style={roleBadgeStyle('var(--primary)')}>共享</span>
        <span style={roleBadgeStyle(ROLE_BADGE[l.role ?? 'viewer']?.color ?? '#999')}>
          {ROLE_BADGE[l.role ?? 'viewer']?.label ?? '只读'}
        </span>
      </>
    ) : undefined;

  // 只读成员不可记一笔：该账本选项置灰且点击提示当前账本为只读
  const toOption = (l: Ledger) => ({
    label: l.name,
    value: l.id,
    extra: roleExtra(l),
    disabled: l.role === 'viewer',
  });

  return (
    <>
      <SelectDropdown
        value={value}
        options={ledgers.map(toOption)}
        onChange={onChange}
        placeholder={placeholder}
        footer={{ label: '更多', onClick: () => setSheetOpen(true) }}
        onOpenCheck={onOpenCheck}
      />

      {/* 「更多」完整选择弹窗 */}
      <Popup
        visible={sheetOpen}
        onMaskClick={() => setSheetOpen(false)}
        bodyStyle={{
          borderTopLeftRadius: 12,
          borderTopRightRadius: 12,
          // 记账弹窗打开时底部菜单栏抬高，此处贴合菜单栏上端，避免内容被菜单栏盖住
          bottom: 'calc(50px + env(safe-area-inset-bottom))',
        }}
      >
        <div style={{ padding: 20 }}>
          <div style={{ fontWeight: 600, fontSize: 16, marginBottom: 12 }}>所属账本</div>
          <div style={{ maxHeight: '50vh', overflowY: 'auto' }}>
            {ledgers.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-muted)', fontSize: 14 }}>
                该空间暂无账本
              </div>
            ) : (
              <ChoiceButtons
                collapsible
                compact
                options={ledgers.map(toOption)}
                value={value}
                onChange={(v) => {
                  onChange(String(v));
                  setSheetOpen(false);
                }}
              />
            )}
          </div>
        </div>
      </Popup>
    </>
  );
}

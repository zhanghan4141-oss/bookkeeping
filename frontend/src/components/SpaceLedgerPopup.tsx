import { useQueryClient } from '@tanstack/react-query';
import { CenterPopup, List, Toast } from 'antd-mobile';
import ChoiceButtons from './ChoiceButtons';
import { ledgerApi } from '../api/ledger';
import type { Ledger, UserSpace } from '../types';
import { usePopupBack } from '../hooks/usePopupBack';
import { SHARED_SPACE_ID } from '../lib/space';

interface SpaceLedgerPopupProps {
  open: boolean;
  onClose: () => void;
  ledgers: Ledger[];
  spaces: UserSpace[];
  getContainer: () => HTMLElement;
  disableBodyScroll?: boolean;
}

const LEDGER_ICON: Record<string, string> = { daily: '📒', loan: '💰', custom: '📁', business: '🏪' };

/**
 * 「账本分组」管理：列出账本，每行选择归属空间。
 * - 我拥有的账本：可选 默认空间 / 我的空间（即选即移动）；
 * - 共享账本：可选 共享空间 / 我的空间（即选即移动，做个人归类）。
 */
export default function SpaceLedgerPopup({
  open,
  onClose,
  ledgers,
  spaces,
  getContainer,
  disableBodyScroll,
}: SpaceLedgerPopupProps) {
  const queryClient = useQueryClient();

  usePopupBack(open, onClose);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['ledgers'] });
    queryClient.invalidateQueries({ queryKey: ['spaces'] });
    queryClient.invalidateQueries({ queryKey: ['ledger-summaries'] });
    queryClient.invalidateQueries({ queryKey: ['stats', 'overview'] });
  };

  const move = async (l: Ledger, spaceId: string | null) => {
    try {
      await ledgerApi.moveSpace(l.id, spaceId);
      Toast.show({ content: '已调整分组' });
      refresh();
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '操作失败' });
    }
  };

  const safeLedgers = Array.isArray(ledgers) ? ledgers : [];
  const safeSpaces = Array.isArray(spaces) ? spaces : [];
  const namedOptions = safeSpaces.map((s) => ({ label: s.name, value: s.id }));
  const ownedOptions = [{ label: '默认空间', value: '' }, ...namedOptions];
  const sharedOptions = [{ label: '共享空间', value: SHARED_SPACE_ID }, ...namedOptions];

  return (
    <CenterPopup
      visible={open}
      onMaskClick={onClose}
      getContainer={getContainer}
      disableBodyScroll={disableBodyScroll}
      bodyStyle={{ borderRadius: 12 }}
    >
      <div style={{ padding: 24 }}>
        <h3 style={{ marginBottom: 4 }}>账本分组</h3>
        <div className="text-secondary" style={{ fontSize: 13, marginBottom: 10 }}>
          选择账本所属空间
        </div>
        <List style={{ borderRadius: 12, overflow: 'hidden' }}>
          {safeLedgers.map((l) => {
            const owned = l.role === 'owner';
            return (
              <List.Item
                key={l.id}
                prefix={
                  <span style={{ fontSize: 24, marginRight: 8 }}>
                    {l.icon || (LEDGER_ICON[l.type] ?? '📒')}
                  </span>
                }
                description={
                  <div style={{ marginTop: 8 }}>
                    <ChoiceButtons
                      collapsible
                      compact
                      options={owned ? ownedOptions : sharedOptions}
                      value={owned ? (l.spaceId ?? '') : (l.spaceId ?? SHARED_SPACE_ID)}
                      onChange={(v) => {
                        const sv = String(v);
                        move(l, sv === '' || sv === SHARED_SPACE_ID ? null : sv);
                      }}
                    />
                  </div>
                }
              >
                <span className="truncate" style={{ display: 'block' }}>{l.name}</span>
              </List.Item>
            );
          })}
        </List>
      </div>
    </CenterPopup>
  );
}
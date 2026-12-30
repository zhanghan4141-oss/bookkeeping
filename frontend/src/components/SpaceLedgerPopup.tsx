import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState, type CSSProperties } from 'react';
import { CenterPopup, List, Toast } from 'antd-mobile';
import ChoiceButtons from './ChoiceButtons';
import { ledgerApi } from '../api/ledger';
import type { Ledger, UserSpace } from '../types';
import { usePopupBack } from '../hooks/usePopupBack';
import { SHARED_SPACE_ID } from '../lib/space';
import { confirm } from '../lib/confirm';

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

  // 空间值（'' / 共享空间哨兵 / 命名空间 id）→ 展示名
  const spaceLabel = (sv: string) => {
    if (sv === SHARED_SPACE_ID) return '共享空间';
    if (sv === '') return '默认空间';
    return safeSpaces.find((s) => s.id === sv)?.name ?? '默认空间';
  };

  // 按空间分组：默认空间 / 共享空间 / 各命名空间，组内列出所属账本
  const groups = useMemo(() => {
    const spaceById = new Map(safeSpaces.map((s) => [s.id, s] as const));
    const defaultLedgers: Ledger[] = [];
    const sharedLedgers: Ledger[] = [];
    const bySpace = new Map<string, Ledger[]>();
    for (const l of safeLedgers) {
      const sid = l.spaceId && spaceById.has(l.spaceId) ? l.spaceId : null;
      if (sid === null) {
        if (l.role === 'owner') defaultLedgers.push(l);
        else sharedLedgers.push(l);
      } else {
        const arr = bySpace.get(sid) ?? [];
        arr.push(l);
        bySpace.set(sid, arr);
      }
    }
    const result: { key: string; icon: string; name: string; ledgers: Ledger[] }[] = [];
    if (defaultLedgers.length) result.push({ key: '__default__', icon: '📂', name: '默认空间', ledgers: defaultLedgers });
    if (sharedLedgers.length) result.push({ key: SHARED_SPACE_ID, icon: '👥', name: '共享空间', ledgers: sharedLedgers });
    for (const s of safeSpaces) {
      const arr = bySpace.get(s.id);
      if (arr && arr.length) result.push({ key: s.id, icon: s.icon || '🗂️', name: s.name, ledgers: arr });
    }
    return result;
  }, [safeLedgers, safeSpaces]);

  // 折叠的空间组 key；默认全部展开
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggleCollapse = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <CenterPopup
      visible={open}
      onMaskClick={onClose}
      getContainer={getContainer}
      disableBodyScroll={disableBodyScroll}
      style={{ '--min-width': '90vw', '--max-width': '90vw' } as CSSProperties}
      bodyStyle={{ borderRadius: 12 }}
    >
      <div style={{ padding: 24 }}>
        <h3 style={{ marginBottom: 4 }}>账本分组</h3>
        <div className="text-secondary" style={{ fontSize: 13, marginBottom: 10 }}>
          选择账本所属空间
        </div>
        <div style={{ maxHeight: '60vh', overflowY: 'auto' }}>
          {groups.map((g) => (
            <div key={g.key} style={{ marginBottom: 16 }}>
              <div
                onClick={() => toggleCollapse(g.key)}
                style={{
                  fontSize: 12,
                  color: 'var(--text-muted)',
                  fontWeight: 600,
                  padding: '6px 4px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  cursor: 'pointer',
                }}
              >
                <span
                  style={{
                    color: '#bbb',
                    fontSize: 12,
                    transition: 'transform 0.2s',
                    transform: collapsed.has(g.key) ? 'none' : 'rotate(90deg)',
                    display: 'inline-block',
                    width: 12,
                  }}
                >
                  ▶
                </span>
                <span>{g.icon}</span>
                <span>{g.name}</span>
                <span style={{ fontWeight: 400 }}>({g.ledgers.length})</span>
              </div>
              {!collapsed.has(g.key) && (
                <List style={{ borderRadius: 12, overflow: 'hidden' }}>
                {g.ledgers.map((l) => {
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
                              const target = sv === '' || sv === SHARED_SPACE_ID ? null : sv;
                              const from = owned ? (l.spaceId ?? '') : (l.spaceId ?? SHARED_SPACE_ID);
                              if (from === sv) return;
                              confirm({
                                title: '转移账本',
                                content: `将「${l.name}」从「${spaceLabel(from)}」转移到「${spaceLabel(sv)}」？`,
                                confirmText: '转移',
                                onConfirm: () => move(l, target),
                              });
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
              )}
            </div>
          ))}
        </div>
      </div>
    </CenterPopup>
  );
}
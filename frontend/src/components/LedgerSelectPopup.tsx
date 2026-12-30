import { useContext, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { CenterPopup, Checkbox } from 'antd-mobile';
import type { Ledger, UserSpace } from '../types';
import { TabActiveContext } from './KeepAlive';
import { usePopupBack } from '../hooks/usePopupBack';
import { SHARED_SPACE_ID } from '../lib/space';
import { ROLE_BADGE, roleBadgeStyle } from '../lib/role';

interface Props {
  visible: boolean;
  onClose: () => void;
  ledgers: Ledger[];
  spaces: UserSpace[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  /** 空间整体切换：全选/全不选该空间的账本 */
  onToggleSpace: (spaceIds: string[]) => void;
  /** 全选（所有账本参与统计） */
  onSelectAll: () => void;
  /** 全不选（0 个账本参与统计） */
  onSelectNone: () => void;
  /** 弹窗渲染容器（keep-alive 下渲染回页面内，避免 display:none 藏不住 portal） */
  getContainer?: () => HTMLElement;
  /** 当前所在空间（账本页所选空间）；打开弹窗时该空间默认展开，其余折叠。null = 默认空间，undefined = 无当前空间（不显示「当前」角标、全部展开） */
  currentSpaceId?: string | null;
  /** 弹窗标题，默认「选择账本」 */
  title?: string;
  /** 额外内容（如导出弹窗的格式选择 + 导出按钮），渲染在账本列表下方 */
  children?: ReactNode;
  /** CenterPopup 宽度样式（如导出弹窗加宽到 90vw） */
  style?: CSSProperties;
}

/** 表示「0 个账本」的哨兵 id：后端按 id 过滤时天然匹配不到任何账本 */
export const NONE_LEDGER_MARKER = '__none__';

type Group = { space: UserSpace | null; shared: boolean; ledgers: Ledger[] };

/**
 * 账本多选弹窗：用于还款/统计/导出页面选择参与统计或导出的账本。
 * 按空间分组展示（默认空间 + 各命名空间），组内选中置顶；选中状态由调用方传入。
 */
export default function LedgerSelectPopup({
  visible,
  onClose,
  ledgers,
  spaces,
  selectedIds,
  onToggle,
  onToggleSpace,
  onSelectAll,
  onSelectNone,
  getContainer,
  currentSpaceId,
  title = '选择账本',
  children,
  style,
}: Props) {
  // 打开弹窗时冻结一次分组顺序；打开期间勾选不再重排
  const [frozenGroups, setFrozenGroups] = useState<Group[]>([]);
  // 折叠的空间 key（默认空间 = __default__）；打开时重置为「仅当前空间展开」
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  usePopupBack(visible, onClose);

  const safeLedgers = useMemo(() => (Array.isArray(ledgers) ? ledgers : []), [ledgers]);
  const safeSpaces = useMemo(() => (Array.isArray(spaces) ? spaces : []), [spaces]);
  // undefined = 无当前空间（导出弹窗）：不显示「当前」角标、所有分组默认展开
  const hasCurrent = currentSpaceId !== undefined;

  useEffect(() => {
    if (!visible) return;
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
    const sortSel = (a: Ledger, b: Ledger) => {
      const aSel = selectedIds.includes(a.id) ? 1 : 0;
      const bSel = selectedIds.includes(b.id) ? 1 : 0;
      return bSel - aSel;
    };
    const groups: Group[] = [];
    if (defaultLedgers.length) groups.push({ space: null, shared: false, ledgers: defaultLedgers.slice().sort(sortSel) });
    if (sharedLedgers.length) groups.push({ space: null, shared: true, ledgers: sharedLedgers.slice().sort(sortSel) });
    for (const s of safeSpaces) {
      const arr = bySpace.get(s.id);
      if (arr && arr.length) groups.push({ space: s, shared: false, ledgers: arr.slice().sort(sortSel) });
    }
    setFrozenGroups(groups);
    // 打开时重置折叠：有当前空间 → 仅当前空间展开；无当前空间 → 全部展开
    const nextCollapsed = new Set<string>();
    if (hasCurrent) {
      for (const g of groups) {
        const key = g.shared ? SHARED_SPACE_ID : g.space?.id ?? '__default__';
        const isCurrent = g.shared
          ? currentSpaceId === SHARED_SPACE_ID
          : g.space
            ? g.space.id === currentSpaceId
            : currentSpaceId == null;
        if (!isCurrent) nextCollapsed.add(key);
      }
    }
    setCollapsed(nextCollapsed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, safeLedgers, safeSpaces, currentSpaceId, hasCurrent]);

  const isActive = useContext(TabActiveContext);
  // selectedIds 传入的是「有效选中」平铺列表：调用方已把「空=全部」解析为「空=当前空间账本」
  const allSelected = safeLedgers.length > 0 && safeLedgers.every((l) => selectedIds.includes(l.id));
  const isSpaceAllSelected = (g: Group) => g.ledgers.every((l) => selectedIds.includes(l.id));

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
      visible={visible}
      onMaskClick={onClose}
      getContainer={getContainer}
      disableBodyScroll={isActive}
      bodyStyle={{ borderRadius: 12 }}
      style={style}
    >
      <div style={{ padding: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <span style={{ fontWeight: 600, fontSize: 16 }}>{title}</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {/* 选中数/总数 */}
            <span className="text-secondary" style={{ fontSize: 13 }}>
              {selectedIds.length}/{safeLedgers.length}
            </span>
            <span
              style={{ fontSize: 13, color: 'var(--primary)', cursor: 'pointer' }}
              onClick={allSelected ? onSelectNone : onSelectAll}
            >
              {allSelected ? '全不选' : '全选'}
            </span>
          </span>
        </div>
        <div style={{ maxHeight: '50vh', overflowY: 'auto' }}>
          {frozenGroups.map((g) => {
            const gkey = g.shared ? SHARED_SPACE_ID : g.space?.id ?? '__default__';
            const isCollapsed = collapsed.has(gkey);
            const isCurrent = hasCurrent
              ? g.shared
                ? currentSpaceId === SHARED_SPACE_ID
                : g.space
                  ? g.space.id === currentSpaceId
                  : currentSpaceId == null
              : false;
            return (
              <div key={gkey}>
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--text-muted)',
                    fontWeight: 600,
                    padding: '10px 4px 4px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                    cursor: 'pointer',
                  }}
                  onClick={() => toggleCollapse(gkey)}
                >
                  <span
                    style={{
                      color: '#bbb',
                      fontSize: 12,
                      transition: 'transform 0.2s',
                      transform: isCollapsed ? 'none' : 'rotate(90deg)',
                      display: 'inline-block',
                      width: 12,
                    }}
                  >
                    ▶
                  </span>
                  <span>{g.shared ? '👥' : g.space ? (g.space.icon || '🗂️') : '📂'}</span>
                  <span className="truncate" style={{ flex: 1, minWidth: 0 }}>{g.shared ? '共享空间' : g.space ? g.space.name : '默认空间'}</span>
                  {isCurrent && (
                    <span
                      style={{
                        fontSize: 10,
                        lineHeight: 1.4,
                        color: 'var(--primary)',
                        background: 'var(--primary-weak)',
                        borderRadius: 4,
                        padding: '0 5px',
                        fontWeight: 400,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      当前
                    </span>
                  )}
                  <span style={{ fontWeight: 400 }}>({g.ledgers.filter((l) => selectedIds.includes(l.id)).length}/{g.ledgers.length})</span>
                  <span
                    style={{ marginLeft: 'auto', color: 'var(--primary)', fontWeight: 400, cursor: 'pointer', whiteSpace: 'nowrap' }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSpace(g.ledgers.map((l) => l.id));
                    }}
                  >
                    {isSpaceAllSelected(g) ? '全不选' : '全选'}
                  </span>
                </div>
                {!isCollapsed &&
                  g.ledgers.map((l) => (
                    <div
                      key={l.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '10px 4px',
                        borderBottom: '1px solid var(--border)',
                      }}
                      onClick={() => onToggle(l.id)}
                    >
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, flex: 1, minWidth: 0 }}>
                        {l.role !== 'owner' && (
                          <>
                            <span style={roleBadgeStyle('var(--primary)')}>共享</span>
                            <span style={roleBadgeStyle(ROLE_BADGE[l.role ?? 'viewer']?.color ?? '#999')}>
                              {ROLE_BADGE[l.role ?? 'viewer']?.label ?? '只读'}
                            </span>
                          </>
                        )}
                        <span className="truncate" style={{ fontSize: 14, flex: 1, minWidth: 0 }}>{l.name}</span>
                      </div>
                      <Checkbox checked={selectedIds.includes(l.id)} />
                    </div>
                  ))}
              </div>
            );
          })}
          {safeLedgers.length === 0 && (
            <div className="text-secondary" style={{ padding: 20, textAlign: 'center' }}>暂无账本</div>
          )}
        </div>
        {children}
      </div>
    </CenterPopup>
  );
}

import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Input, Popup, Toast } from 'antd-mobile';
import { TabActiveContext } from '../components/KeepAlive';
import { categoryApi } from '../api/category';
import { transactionApi } from '../api/transaction';
import { ledgerApi } from '../api/ledger';
import { spaceApi } from '../api/space';
import SelectDropdown from '../components/SelectDropdown';
import AmountInput from '../components/AmountInput';
import LedgerPicker from '../components/LedgerPicker';
import CategoryManagerPopup from '../components/CategoryManagerPopup';
import QuickAddCategoryPopup from '../components/QuickAddCategoryPopup';
import ClearableTextArea from '../components/ClearableTextArea';
import { quickFillsForCategory } from '../lib/noteQuickFills';
import { usePersistedState } from '../hooks/usePersistedState';
import { usePopupBack } from '../hooks/usePopupBack';
import { invalidateFinancialData } from '../lib/invalidate';
import { useLedgerSelectionStore } from '../stores/ledgerSelection';
import { useSpaceSelection } from '../stores/spaceSelection';
import { SHARED_SPACE_ID } from '../lib/space';
import type { Category, Ledger, UserSpace } from '../types';
import { hapticTap } from '../lib/haptic';

/** 格式化日期时间（本地时间，精确到分钟） */
function formatDateTime(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${h}:${min}`;
}

// 统一字段布局：label 在左、输入框在右，同一行；label 与右侧控件垂直居中对齐
const fieldStyle = { display: 'flex', alignItems: 'center', marginBottom: 16 } as const;
const labelStyle = { width: 72, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0, lineHeight: '25.5px' } as const;
const inputWrapStyle = { flex: 1 } as const;

/**
 * 记一笔（弹窗，非页面导航）：TabBar 中间「+」按钮打开，几乎铺满全屏的底部弹窗。
 * 再次点击「+」或遮罩/关闭按钮/返回键收起。草稿保存在本地，下次打开延续上次未提交内容。
 */
export default function TransactionForm({
  visible,
  onClose,
  onClosed,
}: {
  visible: boolean;
  onClose: () => void;
  onClosed?: () => void;
}) {
  const queryClient = useQueryClient();
  const isActive = useContext(TabActiveContext);
  const [draft, setDraft, clearDraft] = usePersistedState<{
    type: 'expense' | 'income' | 'transfer';
    categoryId: string;
    occurredAt: string;
    amount?: string;
    note?: string;
  }>('transactionForm:draft', {
    type: 'expense',
    categoryId: '',
    occurredAt: new Date().toISOString(),
  });

  usePopupBack(visible, onClose);

  const type = draft.type;
  const categoryId = draft.categoryId;
  const occurredAt = new Date(draft.occurredAt);
  const setType = (t: 'expense' | 'income' | 'transfer') =>
    setDraft((d) => ({ ...d, type: t }));
  const setCategoryId = (id: string) => setDraft((d) => ({ ...d, categoryId: id }));
  const setOccurredAt = (v: Date) => setDraft((d) => ({ ...d, occurredAt: v.toISOString() }));
  const setAmount = (v: string) => setDraft((d) => ({ ...d, amount: v }));
  const setNote = (v: string) => setDraft((d) => ({ ...d, note: v }));

  // 每次打开弹窗都重置时间为当前时间（草稿里保存的 occurredAt 是上次的旧值）
  useEffect(() => {
    if (visible) setOccurredAt(new Date());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const selectedIds = useLedgerSelectionStore((s) => s.selectedIds);

  const { data: ledgers = [] } = useQuery({
    queryKey: ['ledgers'],
    queryFn: async () => (await ledgerApi.list()).data as Ledger[],
  });

  const { data: spaces = [] } = useQuery({
    queryKey: ['spaces'],
    queryFn: async () => (await spaceApi.list()).data as UserSpace[],
  });

  // 账本页当前所选空间（null = 默认空间）：记一笔的默认空间
  const homeSpaceId = useSpaceSelection((s) => s.selectedSpaceId);
  // 兜底：持久化空间 id 已删除/跨账号残留时视为默认空间（与账本页一致）；共享空间哨兵保留
  const validHomeSpaceId =
    homeSpaceId === SHARED_SPACE_ID
      ? SHARED_SPACE_ID
      : homeSpaceId && spaces.some((s) => s.id === homeSpaceId)
        ? homeSpaceId
        : null;
  // 弹窗内所选空间：未手动选择过时跟随账本页当前空间
  const [spaceId, setSpaceId] = useState<string | null | undefined>(undefined);
  const effectiveSpaceId = spaceId === undefined ? validHomeSpaceId : spaceId;
  const currentSpaceLedgers = useMemo(() => {
    const spaceById = new Map(spaces.map((s) => [s.id, s] as const));
    return ledgers.filter((l) => {
      const sid = l.spaceId && spaceById.has(l.spaceId) ? l.spaceId : null;
      if (effectiveSpaceId === SHARED_SPACE_ID) return sid === null && l.role !== 'owner';
      if (effectiveSpaceId === null) return sid === null && l.role === 'owner';
      return sid === effectiveSpaceId;
    });
  }, [ledgers, spaces, effectiveSpaceId]);

  // 所属账本：手动选择优先，其次首页选中账本（若仍属当前空间），最后当前空间第一个账本；
  // 手动/首页选中的账本若已不在当前空间（切换空间后残留），视为未选择
  const [ledgerId, setLedgerId] = useState('');
  const inSpace = (id?: string) => !!id && currentSpaceLedgers.some((l) => l.id === id);
  const effectiveLedgerId =
    (inSpace(ledgerId) ? ledgerId : '') || (inSpace(selectedIds[0]) ? selectedIds[0] : '') || currentSpaceLedgers[0]?.id || '';
  // 只读账本：不可记一笔（新增/编辑流水、类别等）
  const isViewer = ledgers.find((l) => l.id === effectiveLedgerId)?.role === 'viewer';
  const [manageOpen, setManageOpen] = useState(false);
  const [quickAddType, setQuickAddType] = useState<'expense' | 'income' | null>(null);

  // 重新打开弹窗时重置空间/账本的临时选择，重新跟随首页当前空间与账本
  useEffect(() => {
    if (visible) {
      setSpaceId(undefined);
      setLedgerId('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const { data: categories = [], isLoading: categoriesLoading } = useQuery({
    queryKey: ['categories', effectiveLedgerId],
    queryFn: async () => (await categoryApi.list(effectiveLedgerId)).data as Category[],
    enabled: visible && !!effectiveLedgerId,
  });

  const typeCategories = useMemo(
    () => categories.filter((c) => c.type === (type === 'income' ? 'income' : 'expense')),
    [categories, type],
  );

  // 最近使用的类别：所选账本内该类型最近一笔「手动记录」流水的类别
  // （跳过贷款/支出计划自动生成的流水，它们不代表用户手动选过该类别）
  const { data: recentTx } = useQuery({
    queryKey: ['recent-tx', effectiveLedgerId, type],
    queryFn: async () =>
      (await transactionApi.list(effectiveLedgerId, { type })).data as {
        categoryId?: string;
        amount?: string | number;
        loanId?: string;
        expensePlanId?: string;
      }[],
    enabled: visible && !!effectiveLedgerId && type !== 'transfer',
  });
  const recentCategoryId = recentTx?.find((t) => t.categoryId && !t.loanId && !t.expensePlanId)?.categoryId;

  // 当前类别的常用金额：该账本该类别历史流水中出现最多的金额（前 3 个，跳过自动生成流水）
  const frequentAmounts = useMemo(() => {
    if (type === 'transfer' || !categoryId) return [];
    const counts = new Map<number, number>();
    for (const t of recentTx ?? []) {
      if (t.categoryId !== categoryId || t.loanId || t.expensePlanId) continue;
      const a = Math.round(Number(t.amount) * 100) / 100;
      if (a > 0) counts.set(a, (counts.get(a) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([a]) => a);
  }, [recentTx, categoryId, type]);

  // 当前选中类别的常用备注快捷词
  const selectedCategoryName = typeCategories.find((c) => c.id === categoryId)?.name;
  const quickFills = quickFillsForCategory(selectedCategoryName);

  // 类别加载或类型切换时，默认选中最近使用的类别（无记录则选第一个）
  const prevTypeRef = useRef(type);
  // 「+ 新增类别」刚创建的 id：列表刷新完成前不参与「失效重置」
  const justAddedCategoryId = useRef<string | null>(null);
  useEffect(() => {
    prevTypeRef.current = type;
    if (!visible || type === 'transfer' || categoriesLoading) return;
    if (typeCategories.length === 0) {
      setCategoryId('');
      return;
    }
    // 当前选中类别不在列表中 → 重置为最近使用/第一个；
    // 但「+ 新增类别」刚设置的新 id 可能尚未出现在（仍在刷新的）列表里，此时不应重置；
    // （草稿里残留的其他账本类别 id 也在此被清掉，避免显示「请选择类别」却提交了失效类别）
    const exists = typeCategories.some((c) => c.id === categoryId);
    const isJustAdded = !!categoryId && justAddedCategoryId.current === categoryId;
    if (!exists && !isJustAdded) {
      const recentValid = recentCategoryId && typeCategories.some((c) => c.id === recentCategoryId)
        ? recentCategoryId
        : typeCategories[0].id;
      justAddedCategoryId.current = null;
      setCategoryId(recentValid);
    }
  }, [visible, typeCategories, type, categoryId, categoriesLoading, recentCategoryId]);

  // thenClose=true：保存并关闭弹窗；false：保存后留在弹窗继续记下一笔（保留类型/账本/类别，清空金额/备注）
  const handleSubmit = async (thenClose: boolean) => {
    if (isViewer) {
      Toast.show({ content: '当前账本为只读' });
      return;
    }
    const amount = draft.amount ? Number(draft.amount) : 0;
    try {
      if (!effectiveLedgerId) {
        Toast.show({ content: '请选择账本' });
        return;
      }
      if (amount < 0) {
        Toast.show({ content: '金额不能为负' });
        return;
      }
      if (type !== 'transfer' && !categoryId) {
        Toast.show({ content: '请选择类别' });
        return;
      }
      await transactionApi.create({
        ledgerId: effectiveLedgerId,
        type,
        amount,
        categoryId: type === 'transfer' ? undefined : categoryId,
        note: draft.note || undefined,
        occurredAt: occurredAt.toISOString(),
      });
      // 失效流水查询 + 统计，让账本详情页立即刷新
      invalidateFinancialData(queryClient);
      if (thenClose) {
        clearDraft();
        onClose();
        Toast.show({ content: '已记账 ✓' });
      } else {
        // 连续记账：清空金额/备注、时间重置为现在，其余保持便于快速记下一笔
        setAmount('');
        setNote('');
        setOccurredAt(new Date());
        Toast.show({ content: '已记账 ✓ 可继续记下一笔' });
      }
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '记账失败' });
    }
  };

  return (
    <Popup
      visible={visible}
      onMaskClick={onClose}
      afterClose={onClosed}
      disableBodyScroll={isActive}
      bodyStyle={{
        borderTopLeftRadius: 12,
        borderTopRightRadius: 12,
        // 弹窗夹在顶部 NavBar 与底部 TabBar 之间：顶部留一小段空隙露出遮罩，底部贴合菜单栏上端，
        // 收起时下滑到菜单栏上端（藏在 TabBar 之后，TabBar 在 recordOpen 时 z-index 更高）。
        top: 'calc(45px + env(safe-area-inset-top) + 12px)',
        bottom: 'calc(50px + env(safe-area-inset-bottom))',
        maxHeight: 'none',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {/* 标题栏（固定） */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '12px 16px',
          borderBottom: '1px solid var(--border)',
          flexShrink: 0,
        }}
      >
        <span style={{ fontWeight: 600, fontSize: 16 }}>记一笔</span>
        <span
          onClick={onClose}
          style={{ fontSize: 24, color: 'var(--text-muted)', cursor: 'pointer', lineHeight: 1 }}
        >
          ×
        </span>
      </div>

      {/* 表单（可滚动） */}
      <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>
        {/* 空间选择：默认跟随账本页当前空间，可切换（账本列表随之联动） */}
        <div style={fieldStyle}>
          <div style={labelStyle}>空间</div>
          <div style={inputWrapStyle}>
            <SelectDropdown
              value={effectiveSpaceId ?? ''}
              options={[
                { label: '默认空间', value: '' },
                { label: '共享空间', value: SHARED_SPACE_ID },
                ...spaces.map((s) => ({ label: s.name, value: s.id })),
              ]}
              onChange={(v) => setSpaceId(v === '' ? null : v)}
            />
          </div>
        </div>

        <div style={fieldStyle}>
          <div style={labelStyle}>账本 <span style={{ color: 'var(--expense)' }}>*</span></div>
          <div style={inputWrapStyle}>
            <LedgerPicker
              value={effectiveLedgerId}
              ledgers={currentSpaceLedgers}
              onChange={setLedgerId}
              placeholder="请选择账本"
              onOpenCheck={() =>
                spaces.length > 0 && currentSpaceLedgers.length === 0 ? '该空间暂无账本，请先选择其他空间或新建账本' : undefined
              }
            />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, marginBottom: 24 }}>
          {[
            { key: 'expense', label: '支出', color: 'var(--expense)' },
            { key: 'income', label: '收入', color: 'var(--income)' },
            { key: 'transfer', label: '转账', color: '#1677ff' },
          ].map((t) => (
            <div
              key={t.key}
              onClick={() => setType(t.key as 'expense' | 'income' | 'transfer')}
              style={{
                flex: 1,
                textAlign: 'center',
                padding: '10px 0',
                borderRadius: 8,
                background: type === t.key ? t.color : 'var(--fill)',
                color: type === t.key ? '#fff' : 'var(--text-secondary)',
                fontWeight: type === t.key ? 600 : 400,
              }}
            >
              {t.label}
            </div>
          ))}
        </div>

        <div style={{ ...fieldStyle, alignItems: 'flex-start' }}>
          <div style={{ ...labelStyle, marginTop: 6 }}>
            金额 <span style={{ color: 'var(--expense)' }}>*</span>
          </div>
          <div style={inputWrapStyle}>
            <AmountInput value={draft.amount ?? ''} onChange={setAmount} placeholder="0.00" alignToTabBar />
            {frequentAmounts.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                {frequentAmounts.map((a) => (
                  <div
                    key={a}
                    role="button"
                    onClick={() => {
                      hapticTap();
                      setAmount(String(a));
                    }}
                    style={{
                      padding: '5px 12px',
                      borderRadius: 14,
                      border: `1px solid ${Number(draft.amount) === a ? 'var(--primary)' : 'var(--border)'}`,
                      background: Number(draft.amount) === a ? 'var(--primary-weak)' : 'var(--fill)',
                      color: Number(draft.amount) === a ? 'var(--primary)' : 'var(--text-secondary)',
                      fontSize: 13,
                      cursor: 'pointer',
                    }}
                  >
                    ¥{a}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {type !== 'transfer' && (
          <div style={fieldStyle}>
            <div style={labelStyle}>
              类别 <span style={{ color: 'var(--expense)' }}>*</span>
            </div>
            <div style={inputWrapStyle}>
              <SelectDropdown
                value={categoryId}
                options={typeCategories.map((c) => ({ label: c.name, value: c.id }))}
                onChange={setCategoryId}
                placeholder="请选择类别"
                footer={{ label: '管理', onClick: () => setManageOpen(true), disabled: isViewer }}
                onAdd={() => setQuickAddType(type)}
                addDisabled={isViewer}
                onOpenCheck={() => {
                  if (!effectiveLedgerId) return '请先选择账本';
                  if (typeCategories.length === 0) return '该账本暂无类别，请先新增类别';
                  return undefined;
                }}
              />
            </div>
          </div>
        )}

        <div style={fieldStyle}>
          <div style={labelStyle}>时间 <span style={{ color: 'var(--expense)' }}>*</span></div>
          <div style={{ ...inputWrapStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <DatePicker
                precision="minute"
                value={occurredAt}
                tillNow
                renderLabel={(type, data) => {
                  if (type === 'now') return '当前时间';
                  if (type === 'hour' || type === 'minute' || type === 'second') {
                    return String(data).padStart(2, '0');
                  }
                  return String(data);
                }}
                onConfirm={(v) => v && setOccurredAt(v)}
              >
                {(value, actions) => (
                  <div onClick={() => actions.open()}>
                    <Input value={value ? formatDateTime(value) : ''} readOnly placeholder="现在" />
                  </div>
                )}
              </DatePicker>
            </div>
            <Button
              size="small"
              fill="outline"
              color="primary"
              onClick={() => {
                hapticTap();
                setOccurredAt(new Date());
              }}
            >
              当前时间
            </Button>
          </div>
        </div>

        <div style={{ ...fieldStyle, alignItems: 'flex-start' }}>
          <div style={labelStyle}>备注</div>
          <div style={inputWrapStyle}>
            <ClearableTextArea
              placeholder="备注（可选）"
              rows={1}
              autoSize={{ minRows: 1, maxRows: 8 }}
              maxLength={191}
              value={draft.note ?? ''}
              onChange={setNote}
            />
            {quickFills.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                {quickFills.map((word) => (
                  <div
                    key={word}
                    role="button"
                    onClick={() => setNote(word)}
                    style={{
                      padding: '5px 12px',
                      borderRadius: 14,
                      border: `1px solid ${draft.note === word ? 'var(--primary)' : 'var(--border)'}`,
                      background: draft.note === word ? 'var(--primary-weak)' : 'var(--fill)',
                      color: draft.note === word ? 'var(--primary)' : 'var(--text-secondary)',
                      fontSize: 13,
                      cursor: 'pointer',
                    }}
                  >
                    {word}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 底部保存（固定） */}
      <div
        style={{
          padding: '12px 16px',
          paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
          borderTop: '1px solid var(--border)',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', gap: 8 }}>
          <Button block color="primary" style={{ flex: 1, opacity: isViewer ? 0.5 : 1 }} onClick={() => handleSubmit(false)}>
            保存并继续
          </Button>
          <Button block fill="outline" style={{ flex: 1, opacity: isViewer ? 0.5 : 1 }} onClick={() => handleSubmit(true)}>
            保存并关闭
          </Button>
        </div>
      </div>

      <CategoryManagerPopup
        visible={manageOpen}
        ledgerId={effectiveLedgerId}
        onClose={() => setManageOpen(false)}
        alignToTabBar
      />

      <QuickAddCategoryPopup
        visible={quickAddType !== null}
        ledgerId={effectiveLedgerId}
        type={quickAddType ?? 'expense'}
        onClose={() => setQuickAddType(null)}
        onCreated={(c) => {
          justAddedCategoryId.current = c.id;
          setCategoryId(c.id);
        }}
        alignToTabBar
      />
    </Popup>
  );
}

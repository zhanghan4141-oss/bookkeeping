import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Input, Popup, Toast } from 'antd-mobile';
import { TabActiveContext } from '../components/KeepAlive';
import { categoryApi } from '../api/category';
import { transactionApi } from '../api/transaction';
import { ledgerApi } from '../api/ledger';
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
import type { Category, Ledger } from '../types';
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

  // 所属账本：当前选中账本优先，其次第一个账本
  const [ledgerId, setLedgerId] = useState('');
  const effectiveLedgerId = ledgerId || selectedIds[0] || ledgers[0]?.id || '';
  const [manageOpen, setManageOpen] = useState(false);
  const [quickAddType, setQuickAddType] = useState<'expense' | 'income' | null>(null);

  const { data: categories = [], isLoading: categoriesLoading } = useQuery({
    queryKey: ['categories', effectiveLedgerId],
    queryFn: async () => (await categoryApi.list(effectiveLedgerId)).data as Category[],
    enabled: visible && !!effectiveLedgerId,
  });

  const typeCategories = useMemo(
    () => categories.filter((c) => c.type === (type === 'income' ? 'income' : 'expense')),
    [categories, type],
  );

  // 当前选中类别的常用备注快捷词
  const selectedCategoryName = typeCategories.find((c) => c.id === categoryId)?.name;
  const quickFills = quickFillsForCategory(selectedCategoryName);

  // 类别加载或类型切换时，默认选中第一个类别
  const prevTypeRef = useRef(type);
  useEffect(() => {
    const typeChanged = prevTypeRef.current !== type;
    prevTypeRef.current = type;
    if (!visible || type === 'transfer' || categoriesLoading) return;
    if (typeCategories.length === 0) {
      setCategoryId('');
      return;
    }
    // 若当前选中类别不在新类型列表中，则重置为第一个；
    // 但「+ 新增类别」刚设置的新 id 可能尚未出现在（仍在刷新的）列表里，此时不应重置
    const exists = typeCategories.some((c) => c.id === categoryId);
    if (!exists && (typeChanged || !categoryId)) {
      setCategoryId(typeCategories[0].id);
    }
  }, [visible, typeCategories, type, categoryId, categoriesLoading]);

  const handleSubmit = async () => {
    const amount = Number(draft.amount);
    try {
      if (!effectiveLedgerId) {
        Toast.show({ content: '请选择账本' });
        return;
      }
      if (!draft.amount || amount < 0) {
        Toast.show({ content: '请输入金额' });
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
      clearDraft();
      Toast.show({ content: '已记账' });
      onClose();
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
        <div style={fieldStyle}>
          <div style={labelStyle}>账本 <span style={{ color: 'var(--expense)' }}>*</span></div>
          <div style={inputWrapStyle}>
            <LedgerPicker
              value={effectiveLedgerId}
              ledgers={ledgers}
              onChange={setLedgerId}
              placeholder="请选择账本"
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

        <div style={fieldStyle}>
          <div style={labelStyle}>
            金额 <span style={{ color: 'var(--expense)' }}>*</span>
          </div>
          <div style={inputWrapStyle}>
            <AmountInput value={draft.amount ?? ''} onChange={setAmount} placeholder="0.00" alignToTabBar />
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
                footer={{ label: '管理', onClick: () => setManageOpen(true) }}
                onAdd={() => setQuickAddType(type)}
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
              value={draft.note}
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
        <Button block color="primary" size="large" onClick={handleSubmit}>
          保存
        </Button>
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
        onCreated={(c) => setCategoryId(c.id)}
        alignToTabBar
      />
    </Popup>
  );
}

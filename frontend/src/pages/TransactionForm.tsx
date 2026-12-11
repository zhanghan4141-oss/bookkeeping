import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Input, NavBar, TextArea, Toast } from 'antd-mobile';
import { categoryApi } from '../api/category';
import { transactionApi } from '../api/transaction';
import { ledgerApi } from '../api/ledger';
import PopupChoice from '../components/PopupChoice';
import { usePersistedState } from '../hooks/usePersistedState';
import { invalidateFinancialData } from '../lib/invalidate';
import { useLedgerSelectionStore } from '../stores/ledgerSelection';
import type { Category, Ledger } from '../types';

/** 格式化日期时间（本地时间，精确到分钟） */
function formatDateTime(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${h}:${min}`;
}

// 统一字段布局：label 在左、输入框在右，同一行；顶部对齐，label 行高与输入框一致，文字对齐
const fieldStyle = { display: 'flex', alignItems: 'flex-start', marginBottom: 16 } as const;
const labelStyle = { width: 72, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0, lineHeight: '25.5px' } as const;
const inputWrapStyle = { flex: 1 } as const;

export default function TransactionForm() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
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

  const type = draft.type;
  const categoryId = draft.categoryId;
  const occurredAt = new Date(draft.occurredAt);
  const setType = (t: 'expense' | 'income' | 'transfer') =>
    setDraft((d) => ({ ...d, type: t }));
  const setCategoryId = (id: string) => setDraft((d) => ({ ...d, categoryId: id }));
  const setOccurredAt = (v: Date) => setDraft((d) => ({ ...d, occurredAt: v.toISOString() }));
  const setAmount = (v: string) => setDraft((d) => ({ ...d, amount: v }));
  const setNote = (v: string) => setDraft((d) => ({ ...d, note: v }));

  // 每次进入表单都重置时间为当前时间（草稿里保存的 occurredAt 是上次的旧值）
  useEffect(() => {
    setOccurredAt(new Date());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedIds = useLedgerSelectionStore((s) => s.selectedIds);

  const { data: ledgers = [] } = useQuery({
    queryKey: ['ledgers'],
    queryFn: async () => (await ledgerApi.list()).data as Ledger[],
  });

  // 所属账本：URL 带入的账本优先，其次当前选中账本，再其次第一个账本
  const [ledgerId, setLedgerId] = useState('');
  const effectiveLedgerId = ledgerId || id || selectedIds[0] || ledgers[0]?.id || '';

  const { data: categories = [], isLoading: categoriesLoading } = useQuery({
    queryKey: ['categories', effectiveLedgerId],
    queryFn: async () => (await categoryApi.list(effectiveLedgerId)).data as Category[],
    enabled: !!effectiveLedgerId,
  });

  const typeCategories = useMemo(
    () => categories.filter((c) => c.type === (type === 'income' ? 'income' : 'expense')),
    [categories, type],
  );

  // 类别加载或类型切换时，默认选中第一个类别
  useEffect(() => {
    if (type === 'transfer' || categoriesLoading) return;
    if (typeCategories.length === 0) {
      setCategoryId('');
      return;
    }
    // 若当前选中类别不在新类型列表中，则重置为第一个
    const exists = typeCategories.some((c) => c.id === categoryId);
    if (!exists) {
      setCategoryId(typeCategories[0].id);
    }
  }, [typeCategories, type, categoryId, categoriesLoading]);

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
      navigate(-1);
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '记账失败' });
    }
  };

  return (
    <div className="page" style={{ background: 'var(--card)' }}>
      <NavBar onBack={() => navigate(-1)}>记一笔</NavBar>

      <div style={{ padding: 16 }}>
        <div style={fieldStyle}>
          <div style={labelStyle}>所属账本</div>
          <div style={inputWrapStyle}>
            <PopupChoice
              title="所属账本"
              value={effectiveLedgerId}
              options={ledgers.map((l) => ({ label: l.name, value: l.id }))}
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
            <Input
              type="number"
              placeholder="0.00"
              value={draft.amount}
              onChange={setAmount}
              style={{ fontSize: 28, fontWeight: 700 }}
            />
          </div>
        </div>

        {type !== 'transfer' && (
          <div style={fieldStyle}>
            <div style={labelStyle}>
              类别 <span style={{ color: 'var(--expense)' }}>*</span>
            </div>
            <div style={inputWrapStyle}>
              <PopupChoice
                title="类别"
                value={categoryId}
                options={typeCategories.map((c) => ({ label: c.name, value: c.id }))}
                onChange={setCategoryId}
                placeholder="请选择类别"
              />
            </div>
          </div>
        )}

        <div style={fieldStyle}>
          <div style={labelStyle}>日期时间</div>
          <div style={inputWrapStyle}>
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
        </div>

        <div style={fieldStyle}>
          <div style={labelStyle}>备注</div>
          <div style={inputWrapStyle}>
            <TextArea
              placeholder="备注（可选）"
              autoSize={{ minRows: 1, maxRows: 8 }}
              maxLength={191}
              value={draft.note}
              onChange={setNote}
            />
          </div>
        </div>

        <Button block color="primary" size="large" onClick={handleSubmit}>
          保存
        </Button>
      </div>
    </div>
  );
}

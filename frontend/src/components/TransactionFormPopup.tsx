import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Input, Popup, TextArea, Toast } from 'antd-mobile';
import ChoiceButtons from './ChoiceButtons';
import { categoryApi } from '../api/category';
import { transactionApi } from '../api/transaction';
import { invalidateFinancialData } from '../lib/invalidate';
import type { Category } from '../types';

export type TransactionFormInitial = {
  type?: 'expense' | 'income' | 'transfer';
  categoryId?: string;
  amount?: string | number;
  note?: string;
  occurredAt?: string;
};

type Props = {
  visible: boolean;
  ledgerId: string;
  initial?: TransactionFormInitial;
  onClose: () => void;
};

function formatDateTime(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function TransactionFormPopup({ visible, ledgerId, initial, onClose }: Props) {
  const queryClient = useQueryClient();
  const [type, setType] = useState<'expense' | 'income' | 'transfer'>('expense');
  const [categoryId, setCategoryId] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [occurredAt, setOccurredAt] = useState(new Date());

  const { data: categories = [], isLoading } = useQuery({
    queryKey: ['categories', ledgerId],
    queryFn: async () => (await categoryApi.list(ledgerId)).data as Category[],
    enabled: visible && !!ledgerId,
  });
  const typeCategories = useMemo(
    () => categories.filter((c) => c.type === (type === 'income' ? 'income' : 'expense')),
    [categories, type],
  );

  useEffect(() => {
    if (!visible) return;
    const nextType = initial?.type ?? 'expense';
    setType(nextType);
    setCategoryId(initial?.categoryId ?? '');
    setAmount(initial?.amount == null ? '' : String(initial.amount));
    setNote(initial?.note ?? '');
    setOccurredAt(initial?.occurredAt ? new Date(initial.occurredAt) : new Date());
  }, [visible, initial]);

  useEffect(() => {
    if (type === 'transfer' || isLoading) return;
    if (!typeCategories.some((c) => c.id === categoryId)) {
      setCategoryId(typeCategories[0]?.id ?? '');
    }
  }, [typeCategories, type, categoryId, isLoading]);

  const handleSubmit = async () => {
    const value = Number(amount);
    if (!amount || value < 0) {
      Toast.show({ content: '请输入金额' });
      return;
    }
    if (type !== 'transfer' && !categoryId) {
      Toast.show({ content: '请选择类别' });
      return;
    }
    try {
      await transactionApi.create({
        ledgerId,
        type,
        amount: value,
        categoryId: type === 'transfer' ? undefined : categoryId,
        note: note || undefined,
        occurredAt: occurredAt.toISOString(),
      });
      invalidateFinancialData(queryClient);
      Toast.show({ content: '已记账' });
      onClose();
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '记账失败' });
    }
  };

  return (
    <Popup visible={visible} onMaskClick={onClose} bodyStyle={{ borderTopLeftRadius: 12, borderTopRightRadius: 12 }}>
      <div style={{ padding: 16 }}>
        <div style={{ textAlign: 'center', fontWeight: 600, fontSize: 16, marginBottom: 20 }}>记一笔</div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
          {[
            { key: 'expense' as const, label: '支出', color: 'var(--expense)' },
            { key: 'income' as const, label: '收入', color: 'var(--income)' },
            { key: 'transfer' as const, label: '转账', color: '#1677ff' },
          ].map((item) => (
            <div key={item.key} onClick={() => setType(item.key)} style={{ flex: 1, textAlign: 'center', padding: '10px 0', borderRadius: 8, background: type === item.key ? item.color : 'var(--fill)', color: type === item.key ? '#fff' : 'var(--text-secondary)', fontWeight: type === item.key ? 600 : 400 }}>
              {item.label}
            </div>
          ))}
        </div>
        <div style={{ marginBottom: 14 }}>
          <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>金额</div>
          <Input type="number" placeholder="0.00" value={amount} onChange={setAmount} style={{ fontSize: 28, fontWeight: 700 }} />
        </div>
        {type !== 'transfer' && (
          <div style={{ marginBottom: 14 }}>
            <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>类别</div>
            <ChoiceButtons
              options={typeCategories.map((c) => ({ label: c.name, value: c.id }))}
              value={categoryId}
              onChange={(v) => setCategoryId(String(v))}
            />
          </div>
        )}
        <div style={{ marginBottom: 14 }}>
          <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>日期时间</div>
          <DatePicker precision="minute" value={occurredAt} onConfirm={(v) => v && setOccurredAt(v)}>
            {(value, actions) => <div onClick={() => actions.open()} style={{ background: 'var(--fill)', borderRadius: 8, padding: '10px 12px' }}>{value ? formatDateTime(value) : ''}</div>}
          </DatePicker>
        </div>
        <div style={{ marginBottom: 16 }}>
          <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>备注</div>
          <TextArea placeholder="备注（可选）" value={note} onChange={setNote} maxLength={191} autoSize={{ minRows: 1, maxRows: 6 }} />
        </div>
        <Button block color="primary" size="large" onClick={handleSubmit}>保存</Button>
      </div>
    </Popup>
  );
}

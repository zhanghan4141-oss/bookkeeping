import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, CenterPopup, Input, Toast } from 'antd-mobile';
import { categoryApi } from '../api/category';
import { ledgerApi } from '../api/ledger';
import { transactionApi } from '../api/transaction';
import type { Category, Ledger } from '../types';
import ChoiceButtons from './ChoiceButtons';
import SelectDropdown from './SelectDropdown';
import QuickAddCategoryPopup from './QuickAddCategoryPopup';
import { usePopupBack } from '../hooks/usePopupBack';

interface BatchModifyPopupProps {
  visible: boolean;
  onClose: () => void;
  /** 当前账本（修改类别目标；批量转移的目标账本会排除它） */
  ledgerId: string;
  /** 选中流水 ids（已排除贷款/支出计划流水） */
  txIds: string[];
  /** 选中流水按类型分组（「修改类别」按类型分开选目标类别，转账不参与） */
  txIdsByType?: { income: string[]; expense: string[]; transfer: string[] };
  /** 选中流水按收入/支出分类的构成（如「工资 2 条 · 奖金 1 条」），用于各类型区块说明 */
  txSummary?: { income: string; expense: string };
  getContainer?: () => HTMLElement;
  /** keep-alive 页面隐藏时关闭 body 滚动锁（对齐现有弹窗惯例） */
  disableBodyScroll?: boolean;
  /** 任一操作成功后调用：清空选中 + 刷新列表/统计 */
  onChanged: () => void;
}

/**
 * 批量搜索结果的「修改」弹窗：修改类别 / 批量转移 / 修改备注。
 * - 修改备注：备注为空时不提交（不把流水备注清空）；
 * - 批量转移：逐条复用单条 transfer 接口（目标账本 + 可选目标类别，transfer 流水目标归未分类）。
 */
export default function BatchModifyPopup({
  visible,
  onClose,
  ledgerId,
  txIds,
  txIdsByType,
  txSummary,
  getContainer,
  disableBodyScroll,
  onChanged,
}: BatchModifyPopupProps) {
  const [incomeCatId, setIncomeCatId] = useState('');
  const [expenseCatId, setExpenseCatId] = useState('');
  const [targetLedger, setTargetLedger] = useState<Ledger | null>(null);
  const [transferIncomeCatId, setTransferIncomeCatId] = useState('');
  const [transferExpenseCatId, setTransferExpenseCatId] = useState('');
  const [note, setNote] = useState('');
  // 提交中（修改类别/批量转移/修改备注共用）：按钮显示 loading 并阻止重复点击
  const [busy, setBusy] = useState(false);
  // 下划线式 tab：修改类别 / 批量转移 / 修改备注，一次只显示一个区块
  const [tab, setTab] = useState<'category' | 'transfer' | 'note'>('category');
  // 快速新增类别：记录触发位置（决定新类别回填到哪个选择框）+ 目标账本（批量转移时为目标账本）
  const [quickAdd, setQuickAdd] = useState<{ type: 'income' | 'expense'; ledgerId: string; target: 'incomeCat' | 'expenseCat' | 'transferIncomeCat' | 'transferExpenseCat' } | null>(null);

  usePopupBack(visible, onClose);

  // 当前账本类别（修改类别选项）
  const { data: cats = [] } = useQuery({
    queryKey: ['categories', ledgerId],
    queryFn: async () => (await categoryApi.list(ledgerId)).data as Category[],
  });
  const catsData = Array.isArray(cats) ? cats : [];
  const incomeCategoryOptions = catsData.filter((c) => c.type === 'income');
  const expenseCategoryOptions = catsData.filter((c) => c.type === 'expense');
  // 选中流水按类型分组（转账不参与类别修改）
  const groups = txIdsByType ?? { income: [], expense: [], transfer: [] };
  const hasIncome = groups.income.length > 0;
  const hasExpense = groups.expense.length > 0;
  const hasTransfer = groups.transfer.length > 0;

  // 批量转移：目标账本（排除当前账本与 viewer）与其类别
  const { data: ledgers = [] } = useQuery({
    queryKey: ['ledgers'],
    queryFn: async () => (await ledgerApi.list()).data as Ledger[],
  });
  const ledgersData = Array.isArray(ledgers) ? ledgers : [];
  const available = ledgersData.filter((l) => l.id !== ledgerId && l.role !== 'viewer');

  const { data: targetCats = [] } = useQuery({
    queryKey: ['categories', targetLedger?.id],
    queryFn: async () => (await categoryApi.list(targetLedger!.id)).data as Category[],
    enabled: !!targetLedger,
  });
  const targetCatsData = Array.isArray(targetCats) ? targetCats : [];
  const transferIncomeCats = targetCatsData.filter((c) => c.type === 'income');
  const transferExpenseCats = targetCatsData.filter((c) => c.type === 'expense');

  const applyCategory = async () => {
    if (hasIncome && !incomeCatId) {
      Toast.show({ content: '请选择收入目标类别' });
      return;
    }
    if (hasExpense && !expenseCatId) {
      Toast.show({ content: '请选择支出目标类别' });
      return;
    }
    const jobs: Promise<unknown>[] = [];
    if (hasIncome) jobs.push(transactionApi.updateCategoryMany(ledgerId, groups.income, incomeCatId));
    if (hasExpense) jobs.push(transactionApi.updateCategoryMany(ledgerId, groups.expense, expenseCatId));
    if (!jobs.length) {
      Toast.show({ content: '没有可修改类别的流水' });
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      await Promise.all(jobs);
      Toast.show({ content: '已修改类别' });
      onChanged();
    } catch (e: any) {
      Toast.show({ content: e?.response?.data?.message ?? '修改失败' });
    } finally {
      setBusy(false);
    }
  };

  const applyTransfer = async () => {
    if (!targetLedger) {
      Toast.show({ content: '请选择目标账本' });
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const failed: string[] = [];
      const run = async (ids: string[], categoryId: string | null, autoCategorize: boolean) => {
        for (const id of ids) {
          try {
            await transactionApi.transfer(id, { ledgerId: targetLedger.id, categoryId, autoCategorize });
          } catch {
            failed.push(id);
          }
        }
      };
      // 按类型分组转移：收入/支出各自用对应类型目标类别；未选类别则按源类别自动建类；转账归未分类
      if (hasIncome) await run(groups.income, transferIncomeCatId || null, !transferIncomeCatId);
      if (hasExpense) await run(groups.expense, transferExpenseCatId || null, !transferExpenseCatId);
      if (hasTransfer) await run(groups.transfer, null, false);
      if (failed.length === 0) Toast.show({ content: `已转移 ${txIds.length} 条流水` });
      else if (failed.length === txIds.length) Toast.show({ content: '转移失败' });
      else Toast.show({ content: `部分转移失败（${failed.length}/${txIds.length}）` });
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const applyNote = async () => {
    if (!note.trim()) {
      Toast.show({ content: '备注为空，未修改（不清空原备注）' });
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const failed: string[] = [];
      for (const id of txIds) {
        try {
          await transactionApi.update(id, { note: note.trim() });
        } catch {
          failed.push(id);
        }
      }
      if (failed.length === 0) Toast.show({ content: '已更新备注' });
      else if (failed.length === txIds.length) Toast.show({ content: '备注更新失败' });
      else Toast.show({ content: `部分备注更新失败（${failed.length}/${txIds.length}）` });
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <CenterPopup
        visible={visible}
        onMaskClick={onClose}
        getContainer={getContainer}
        disableBodyScroll={disableBodyScroll}
        bodyStyle={{ borderRadius: 12 }}
      >
      <div style={{ padding: 24 }}>
        <h3 style={{ marginBottom: 8 }}>修改</h3>
        <div className="text-secondary" style={{ fontSize: 13, marginBottom: 12 }}>
          已选 {txIds.length} 条流水（贷款/支出计划流水不参与）
        </div>

        {/* 下划线式 tab：切换「修改类别 / 批量转移 / 修改备注」三个区块 */}
        <div style={{ display: 'flex', borderBottom: '1px solid var(--border)', marginBottom: 16 }}>
          {[
            { key: 'category' as const, label: '修改类别' },
            { key: 'transfer' as const, label: '批量转移' },
            { key: 'note' as const, label: '修改备注' },
          ].map((t) => (
            <div
              key={t.key}
              onClick={() => setTab(t.key)}
              style={{
                flex: 1,
                textAlign: 'center',
                padding: '10px 0',
                fontSize: 15,
                cursor: 'pointer',
                color: tab === t.key ? 'var(--primary)' : 'var(--text-secondary)',
                fontWeight: tab === t.key ? 600 : 400,
                borderBottom: tab === t.key ? '2px solid var(--primary)' : '2px solid transparent',
                marginBottom: -1,
              }}
            >
              {t.label}
            </div>
          ))}
        </div>

        {tab === 'category' && (
          <>
            {hasIncome && (
              <div style={{ marginBottom: 12 }}>
                <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>
                  收入流水{txSummary?.income ? `（${txSummary.income}）` : ''} → 目标收入类别
                </div>
                <ChoiceButtons
                  collapsible
                  options={incomeCategoryOptions.map((c) => ({ label: c.name, value: c.id }))}
                  value={incomeCatId}
                  onChange={(v) => setIncomeCatId(String(v))}
                  onAdd={() => setQuickAdd({ type: 'income', ledgerId, target: 'incomeCat' })}
                  allowDeselect
                />
              </div>
            )}
            {hasExpense && (
              <div style={{ marginBottom: 12 }}>
                <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>
                  支出流水{txSummary?.expense ? `（${txSummary.expense}）` : ''} → 目标支出类别
                </div>
                <ChoiceButtons
                  collapsible
                  options={expenseCategoryOptions.map((c) => ({ label: c.name, value: c.id }))}
                  value={expenseCatId}
                  onChange={(v) => setExpenseCatId(String(v))}
                  onAdd={() => setQuickAdd({ type: 'expense', ledgerId, target: 'expenseCat' })}
                  allowDeselect
                />
              </div>
            )}
            {hasTransfer && (
              <div className="text-secondary" style={{ fontSize: 12, marginBottom: 12 }}>
                转账流水（{groups.transfer.length} 条）不参与修改类别
              </div>
            )}
            <Button
              block
              color="primary"
              onClick={applyCategory}
              loading={busy}
              disabled={!(hasIncome || hasExpense) || (hasIncome && !incomeCatId) || (hasExpense && !expenseCatId)}
              style={{ marginTop: 12 }}
            >
              应用类别
            </Button>
          </>
        )}

        {tab === 'transfer' && (
          <>
            <SelectDropdown
              value={targetLedger?.id ?? ''}
              options={available.map((l) => ({ label: l.name, value: l.id }))}
              onChange={(v) => {
                const l = available.find((x) => x.id === v);
                setTargetLedger(l ?? null);
                setTransferIncomeCatId('');
                setTransferExpenseCatId('');
              }}
              placeholder="请选择目标账本"
            />
            {available.length === 0 && (
              <div className="text-secondary" style={{ fontSize: 12, marginTop: 6 }}>
                暂无可转入的账本
              </div>
            )}
            {targetLedger && (
              <>
                {hasIncome && (
                  <div style={{ marginTop: 12 }}>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>
                      收入流水{txSummary?.income ? `（${txSummary.income}）` : ''} → 目标收入类别（未选则按原类别自动建类）
                    </div>
                    <ChoiceButtons
                      collapsible
                      options={transferIncomeCats.map((c) => ({ label: c.name, value: c.id }))}
                      value={transferIncomeCatId}
                      onChange={(v) => setTransferIncomeCatId(String(v))}
                      onAdd={() => setQuickAdd({ type: 'income', ledgerId: targetLedger!.id, target: 'transferIncomeCat' })}
                      allowDeselect
                    />
                  </div>
                )}
                {hasExpense && (
                  <div style={{ marginTop: 12 }}>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>
                      支出流水{txSummary?.expense ? `（${txSummary.expense}）` : ''} → 目标支出类别（未选则按原类别自动建类）
                    </div>
                    <ChoiceButtons
                      collapsible
                      options={transferExpenseCats.map((c) => ({ label: c.name, value: c.id }))}
                      value={transferExpenseCatId}
                      onChange={(v) => setTransferExpenseCatId(String(v))}
                      onAdd={() => setQuickAdd({ type: 'expense', ledgerId: targetLedger!.id, target: 'transferExpenseCat' })}
                      allowDeselect
                    />
                  </div>
                )}
                {hasTransfer && (
                  <div className="text-secondary" style={{ fontSize: 12, marginTop: 12 }}>
                    转账流水（{groups.transfer.length} 条）转移后归未分类
                  </div>
                )}
              </>
            )}
            <Button block color="primary" onClick={applyTransfer} loading={busy} disabled={!targetLedger} style={{ marginTop: 12 }}>
              批量转移
            </Button>
          </>
        )}

        {tab === 'note' && (
          <>
            <Input
              placeholder="输入新备注（留空则不修改）"
              value={note}
              onChange={setNote}
              clearable
              onlyShowClearWhenFocus={false}
              style={{ marginBottom: 12 }}
            />
            <Button block color="primary" onClick={applyNote} loading={busy} disabled={!note.trim()}>
              保存备注
            </Button>
          </>
        )}
      </div>
    </CenterPopup>
      <QuickAddCategoryPopup
        visible={quickAdd !== null}
        ledgerId={quickAdd?.ledgerId ?? ''}
        type={quickAdd?.type ?? 'expense'}
        onClose={() => setQuickAdd(null)}
        onCreated={(c) => {
          if (!quickAdd) return;
          if (quickAdd.target === 'incomeCat') setIncomeCatId(c.id);
          else if (quickAdd.target === 'expenseCat') setExpenseCatId(c.id);
          else if (quickAdd.target === 'transferIncomeCat') setTransferIncomeCatId(c.id);
          else if (quickAdd.target === 'transferExpenseCat') setTransferExpenseCatId(c.id);
        }}
      />
    </>
  );
}
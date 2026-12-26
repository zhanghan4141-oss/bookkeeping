import { useContext, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Input, List, NavBar, Popup, Toast } from 'antd-mobile';
import { confirm } from '../lib/confirm';
import { MoreOutline } from 'antd-mobile-icons';
import { TabActiveContext } from '../components/KeepAlive';
import { expensePlanApi } from '../api/expense';
import { ledgerApi } from '../api/ledger';
import { spaceApi } from '../api/space';
import { invalidateFinancialData } from '../lib/invalidate';
import { formatDate, formatFileTimestamp, formatMoney, safeFilePart } from '../lib/format';
import { useBusy } from '../hooks/useBusy';
import InlineEditName from '../components/InlineEditName';
import { usePopupBack } from '../hooks/usePopupBack';
import type { ExpensePlan, ExpensePlanPeriod, Ledger, UserSpace } from '../types';

const FREQUENCY_LABEL: Record<string, string> = {
  month: '月',
  quarter: '季',
  year: '年',
};

export default function ExpensePlanDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pageRef = useRef<HTMLDivElement>(null);
  // 更多操作下拉菜单（锚定标题栏「⋯」右下方）
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const isActive = useContext(TabActiveContext);
  // 标记支出弹窗状态
  const [paying, setPaying] = useState<ExpensePlanPeriod | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(() => formatDate(new Date()));
  // 逐期编辑（已支出期：一致可同步流水；提前标记的操作过期只改计划、流水冻结）
  const [editingPlan, setEditingPlan] = useState(false);
  const [editPeriods, setEditPeriods] = useState<
    { periodNo: number; dueDate: string; amount: string; status: string; diverged?: boolean; paidDate?: string | null; paidAmount?: number }[]
  >([]);
  // 编辑初始基准（返回键判断「是否有未保存修改」）
  const initialEditRef = useRef<typeof editPeriods>([]);
  // 长按单行编辑状态（只改某一期的日期/金额）
  const [editingRow, setEditingRow] = useState<ExpensePlanPeriod | null>(null);
  const [editRowDate, setEditRowDate] = useState('');
  const [editRowAmount, setEditRowAmount] = useState('');
  // 计划列表筛选：只看未支出 + 搜索
  const [paidOnly, setPaidOnly] = useState(false);
  const [planSearch, setPlanSearch] = useState('');
  // 长按手势定时器
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 耗时操作按钮 loading
  const { busy: markBusy, run: runMark } = useBusy();
  const { busy: editRowBusy, run: runEditRow } = useBusy();

  usePopupBack(!!paying, () => setPaying(null));
  usePopupBack(!!editingRow, () => setEditingRow(null));

  const { data: plan } = useQuery({
    queryKey: ['expense-plan', id],
    queryFn: async () => (await expensePlanApi.get(id)).data as ExpensePlan,
  });

  const { data: ledger } = useQuery({
    queryKey: ['ledger', plan?.ledgerId],
    queryFn: async () => (await ledgerApi.get(plan!.ledgerId)).data as Ledger,
    enabled: !!plan?.ledgerId,
  });
  const isViewer = ledger?.role === 'viewer';
  const { data: spaces = [] } = useQuery({
    queryKey: ['spaces'],
    queryFn: async () => (await spaceApi.list()).data as UserSpace[],
  });

  // 点击姓名/卡号复制到剪贴板
  const copyText = async (text: string, tip: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      Toast.show({ content: tip });
    } catch {
      Toast.show({ content: '复制失败' });
    }
  };

  const handleMark = async () => {
    if (!paying) return;
    const amount = Number(payAmount);
    if (!payAmount || amount < 0) {
      Toast.show({ content: '请输入支出金额' });
      return;
    }
    if (!payDate) {
      Toast.show({ content: '请选择支出日期' });
      return;
    }
    try {
      // 只记实际（金额/日期），不改计划金额
      await expensePlanApi.mark(id, paying.periodNo, { amount, paidDate: payDate });
      Toast.show({ content: '已标记支出' });
      setPaying(null);
      setPayAmount('');
      invalidateFinancialData(queryClient);
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '操作失败' });
    }
  };

  const handleUndo = async (period: ExpensePlanPeriod) => {
    const ok = await new Promise<boolean>((resolve) => {
      confirm({
        content: `撤销第${period.periodNo}期支出？撤销后该期流水将恢复为待支出。`,
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
    if (!ok) return;
    try {
      await expensePlanApi.undo(id, period.periodNo);
      Toast.show({ content: '已撤销' });
      invalidateFinancialData(queryClient);
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '操作失败' });
    }
  };

  // 进入逐期编辑（已支出期回填原值、不可改，后端会校验）
  const startEditPlan = () => {
    if (!plan) return;
    const rows = plan.periods.map((p) => ({
      periodNo: p.periodNo,
      dueDate: p.dueDate.slice(0, 10),
      amount: String(p.amount),
      status: p.status,
      diverged: p.diverged,
      paidDate: p.paidDate,
      paidAmount: p.paidAmount,
    }));
    initialEditRef.current = rows;
    setEditPeriods(rows);
    setEditingPlan(true);
  };

  // 返回键在编辑计划时 = 取消：有未保存修改先提示确认
  const dirtyEdit =
    editingPlan &&
    (editPeriods.length !== initialEditRef.current.length ||
      editPeriods.some((x, i) => {
        const o = initialEditRef.current[i];
        return !!o && (x.dueDate !== o.dueDate || x.amount !== o.amount);
      }));
  const handleEditBack = () => {
    if (!dirtyEdit) {
      setEditingPlan(false);
      return;
    }
    confirm({
      content: '有未保存的修改，放弃修改并退出？',
      cancelText: '继续编辑',
      confirmText: '放弃修改',
      onConfirm: () => setEditingPlan(false),
    });
  };
  usePopupBack(editingPlan, handleEditBack);

  const saveEditPlan = async () => {
    if (editPeriods.some((p) => p.status !== 'paid' && (!p.dueDate || !p.amount))) {
      Toast.show({ content: '请完整填写每期日期和金额' });
      return;
    }
    try {
      await expensePlanApi.updatePeriods(
        id,
        editPeriods.map((p) => ({ periodNo: p.periodNo, dueDate: p.dueDate, amount: Number(p.amount) })),
      );
      Toast.show({ content: '已保存' });
      setEditingPlan(false);
      invalidateFinancialData(queryClient);
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '保存失败' });
    }
  };

  // 长按某一行 → 打开单行编辑弹窗（回填该期日期/金额）
  const openRowEdit = (period: ExpensePlanPeriod) => {
    if (isViewer) return;
    setEditingRow(period);
    setEditRowDate(period.dueDate.slice(0, 10));
    setEditRowAmount(String(period.amount));
  };

  // 保存单行编辑：复用 updatePeriods，整张计划带上改好的这一期一起提交
  const saveRowEdit = async () => {
    if (!editingRow || !plan) return;
    const amount = Number(editRowAmount);
    // 不阻止修改：仅负数拦截；空值按 0 处理
    if (amount < 0) {
      Toast.show({ content: '金额不能为负' });
      return;
    }
    if (!editRowDate) {
      Toast.show({ content: '请选择日期' });
      return;
    }
    const doSave = async () => {
      const full = plan.periods.map((p) =>
        p.id === editingRow.id
          ? { periodNo: p.periodNo, dueDate: editRowDate, amount }
          : { periodNo: p.periodNo, dueDate: p.dueDate.slice(0, 10), amount: Number(p.amount) },
      );
      try {
        await expensePlanApi.updatePeriods(id, full);
        Toast.show({ content: '已保存' });
        setEditingRow(null);
        invalidateFinancialData(queryClient);
      } catch (e: any) {
        Toast.show({ content: e.response?.data?.message ?? '保存失败' });
      }
    };
    // 编辑已支出期 → 弹窗提醒（不阻止修改，确认后仍可保存）
    if (editingRow.status === 'paid') {
      confirm({
        content: '该期已支出，修改金额/日期会同步调整对应流水，确定保存吗？',
        confirmText: '继续保存',
        cancelText: '取消',
        onConfirm: doSave,
      });
    } else {
      doSave();
    }
  };

  // 长按手势（按住 500ms 触发单行编辑；移动/松开取消）
  const clearLongPress = () => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };
  const startLongPress = (period: ExpensePlanPeriod) => {
    if (isViewer) return;
    clearLongPress();
    longPressTimer.current = setTimeout(() => {
      longPressTimer.current = null;
      openRowEdit(period);
    }, 500);
  };
  const longPressProps = (period: ExpensePlanPeriod) => ({
    onTouchStart: () => startLongPress(period),
    onTouchEnd: clearLongPress,
    onTouchMove: clearLongPress,
    onMouseDown: () => startLongPress(period),
    onMouseUp: clearLongPress,
    onMouseLeave: clearLongPress,
  });

  // 导出支出计划（Excel）：走 axios 带 token 拉 blob 再下载（同导出还款计划）
  const handleExport = async () => {
    try {
      const res = await expensePlanApi.exportPlan(id);
      const blob = new Blob([res.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      // 文件名：应用名_空间_账本_计划_支出计划_导出日期（无空间时省略空间段）
      const spaceName = (() => {
        if (ledger?.role !== 'owner' || !ledger.spaceId) return '';
        return spaces.find((s) => s.id === ledger.spaceId)?.name ?? '';
      })();
      const parts = [safeFilePart('记账本')];
      if (spaceName) parts.push(safeFilePart(spaceName));
      parts.push(safeFilePart(ledger?.name ?? '账本'));
      parts.push(safeFilePart(plan?.name ?? '支出计划'));
      a.download = `${parts.join('_')}_支出计划_${formatFileTimestamp(new Date())}.xlsx`;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      Toast.show({ content: err.response?.data?.message ?? '导出失败' });
    }
  };

  // 删除支出计划（二次确认）
  const handleDelete = async () => {
    const ok = await new Promise<boolean>((resolve) => {
      confirm({
        content: '确定删除该支出计划？删除后计划及其全部支出流水将删除，不可恢复。',
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
    if (!ok) return;
    try {
      await expensePlanApi.remove(id);
      Toast.show({ content: '已删除' });
      invalidateFinancialData(queryClient);
      navigate(-1);
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '删除失败' });
    }
  };

  // 打开「更多」下拉菜单：锚定标题栏「⋯」正下方、右对齐
  const openMenu = () => {
    const rect = menuTriggerRef.current?.getBoundingClientRect();
    if (rect) {
      setMenuPos({ top: rect.bottom + 4, right: window.innerWidth - rect.right });
    } else {
      setMenuPos({ top: 0, right: 8 });
    }
  };

  if (!plan) return null;

  const termText = plan.termCount > 0 ? `${plan.termCount} 期` : '不限';

  return (
    <div className="page" ref={pageRef}>
      <NavBar
        onBack={() => navigate(-1)}
        style={{ background: 'var(--card)' }}
        right={
          <button
            ref={menuTriggerRef}
            type="button"
            onClick={openMenu}
            style={{ display: 'inline-flex', alignItems: 'center', padding: '4px 8px', background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: 20, cursor: 'pointer' }}
          >
            <MoreOutline />
          </button>
        }
      >
        <InlineEditName
          value={plan.name}
          editable={!isViewer}
          className="truncate"
          style={{ display: 'inline-block', maxWidth: '100%', fontWeight: 600 }}
          emptyToast="计划名称不能为空"
          onSave={async (name) => {
            await expensePlanApi.update(id, { name });
            queryClient.invalidateQueries({ queryKey: ['expense-plan', id] });
            invalidateFinancialData(queryClient);
            Toast.show({ content: '已保存' });
          }}
        />
      </NavBar>

      <div style={{ padding: 16 }}>
        <div style={{ background: 'var(--card)', borderRadius: 12, padding: 16, marginBottom: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', rowGap: 12, marginBottom: 12 }}>
            <div>
              <div className="text-secondary" style={{ fontSize: 12 }}>每期金额</div>
              <div style={{ fontSize: 18, fontWeight: 700, color: '#ff8f1f' }}>
                ¥{formatMoney(Number(plan.periodAmount))}
              </div>
            </div>
            <div>
              <div className="text-secondary" style={{ fontSize: 12 }}>期数</div>
              <div style={{ fontSize: 18, fontWeight: 700 }}>{termText}</div>
            </div>
            <div>
              <div className="text-secondary" style={{ fontSize: 12 }}>周期</div>
              <div style={{ fontSize: 18, fontWeight: 700 }}>{FREQUENCY_LABEL[plan.frequency]}</div>
            </div>

            <div>
              <div className="text-secondary" style={{ fontSize: 12 }}>已支出</div>
              <div style={{ fontSize: 18, fontWeight: 700, whiteSpace: 'nowrap', color: 'var(--income)' }}>
                ¥{formatMoney(plan.totalPaid)}
              </div>
            </div>
            <div>
              <div className="text-secondary" style={{ fontSize: 12 }}>待支出</div>
              <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--expense)' }}>
                ¥{formatMoney(plan.totalRemaining)}
              </div>
            </div>
            <div>
              <div className="text-secondary" style={{ fontSize: 12 }}>扣款日</div>
              <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--primary)' }}>{plan.day} 号</div>
            </div>
          </div>
          <div className="text-secondary" style={{ fontSize: 13 }}>
            <span style={{ whiteSpace: 'nowrap' }}>开始日期 <span style={{ color: 'var(--primary)', fontWeight: 600 }}>{plan.startDate.slice(0, 10)}</span></span>
            {' · '}
            <span style={{ whiteSpace: 'nowrap' }}>类别 {plan.category?.name ?? '—'}</span>
            {' · '}
            <span style={{ whiteSpace: 'nowrap' }}>{plan.status === 'completed' ? '已完成' : plan.status === 'closed' ? '已关闭' : '进行中'}</span>
          </div>
          {(plan.payeeName || plan.repaymentCardNo) && (
            <div className="text-secondary" style={{ fontSize: 13, marginTop: 4 }}>
              {plan.payeeName && (
                <span style={{ whiteSpace: 'nowrap' }}>
                  姓名{' '}
                  <span
                    onClick={() => copyText(plan.payeeName!, '已复制姓名')}
                    style={{ color: 'var(--primary)', fontWeight: 600, cursor: 'pointer' }}
                  >
                    {plan.payeeName}
                  </span>
                </span>
              )}
              {plan.payeeName && plan.repaymentCardNo && ' · '}
              {plan.repaymentCardNo && (
                <span style={{ whiteSpace: 'nowrap' }}>
                  卡号{' '}
                  <span
                    onClick={() => copyText(plan.repaymentCardNo!, '已复制卡号')}
                    style={{ color: 'var(--primary)', fontWeight: 600, cursor: 'pointer' }}
                  >
                    {plan.repaymentCardNo}
                  </span>
                  <span style={{ color: 'var(--text-muted)', marginLeft: 6, fontSize: 11 }}>点击复制</span>
                </span>
              )}
            </div>
          )}
          {plan.note && (
            <div className="text-secondary" style={{ fontSize: 13, marginTop: 4, color: '#722ed1' }}>
              备注：{plan.note}
            </div>
          )}
          <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {!isViewer && plan.status !== 'closed' && plan.status !== 'completed' && (
              <Button size="mini" fill="outline" onClick={() => navigate(`/expense-plans/${id}/edit`)}>
                编辑计划信息
              </Button>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            <span style={{ fontWeight: 600 }}>支出计划</span>
            <span style={{ marginLeft: 6, fontSize: 13, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
              （<span style={{ color: 'var(--primary)', fontWeight: 600 }}>{plan.paidCount}</span>/{plan.totalCount}期）
            </span>
          </span>
          {!editingPlan && (
            <span style={{ display: 'inline-flex', gap: 8 }}>
              <Button
                size="mini"
                fill={paidOnly ? 'solid' : 'outline'}
                color={paidOnly ? 'primary' : 'default'}
                onClick={() => setPaidOnly((v) => !v)}
              >
                显示已支
              </Button>
              {!isViewer && plan.status !== 'closed' && plan.pendingCount > 0 && (
                <Button size="mini" color="primary" fill="outline" onClick={startEditPlan}>
                  编辑计划
                </Button>
              )}
            </span>
          )}
        </div>
        {!editingPlan && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
            <Input
              placeholder="搜索计划（期数/日期/金额）"
              value={planSearch}
              onChange={setPlanSearch}
              clearable
              onlyShowClearWhenFocus={false}
              style={{ flex: 1, minWidth: 0, background: 'var(--fill)', borderRadius: 8, '--font-size': '13px', '--text-align': 'center' }}
            />
          </div>
        )}

        {editingPlan ? (
          <div style={{ background: 'var(--card)', borderRadius: 12, padding: 12, marginBottom: 12 }}>
            {editPeriods.map((p) => {
              const isPaid = p.status === 'paid';
              const diverged = p.diverged === true;
              return (
                <div key={p.periodNo} style={{ marginBottom: 8 }}>
                  <div style={{ background: diverged ? '#f9f0ff' : undefined, borderRadius: 6, padding: '4px 6px' }}>
                    {/* 第一行：期号 + 日期 */}
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <span style={{ width: 60, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0 }}>
                        第{p.periodNo}期{isPaid ? '✓' : ''}
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <DatePicker
                          value={p.dueDate ? new Date(p.dueDate) : new Date()}
                          onConfirm={(v) => {
                            const d = formatDate(v);
                            setEditPeriods((prev) =>
                              prev.map((x) => (x.periodNo === p.periodNo ? { ...x, dueDate: d } : x)),
                            );
                          }}
                        >
                          {(_value, actions) => (
                            <div onClick={() => actions.open()} style={{ background: 'var(--fill)', borderRadius: 6, padding: '6px 8px', fontSize: 13, textAlign: 'center' }}>
                              {p.dueDate || '日期'}
                            </div>
                          )}
                        </DatePicker>
                      </div>
                    </div>
                    {/* 第二行：金额，整体右移，与日期输入框左对齐 */}
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4, paddingLeft: 66 }}>
                      <span style={{ width: 60, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0 }}>金额</span>
                      <Input
                        type="number"
                        value={p.amount}
                        onChange={(v) =>
                          setEditPeriods((prev) =>
                            prev.map((x) => (x.periodNo === p.periodNo ? { ...x, amount: v } : x)),
                          )
                        }
                        clearable
                        style={{ flex: 1, minWidth: 0, background: 'var(--fill)', borderRadius: 6, padding: '6px 8px', '--font-size': '13px' }}
                      />
                    </div>
                  </div>
                  {diverged && (
                    <div style={{ fontSize: 11, color: 'var(--purple)', paddingLeft: 8, marginTop: 2 }}>
                      实际{p.paidAmount != null && Math.abs(p.paidAmount - Number(p.amount)) > 0.005 ? ` ¥${formatMoney(p.paidAmount)}` : ''}
                      {p.paidDate && p.paidDate.slice(0, 10) !== p.dueDate ? ` @ ${p.paidDate.slice(0, 10)}` : ''}
                    </div>
                  )}
                </div>
              );
            })}
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <Button block fill="outline" onClick={() => setEditingPlan(false)}>取消</Button>
              <Button block color="primary" onClick={saveEditPlan}>保存</Button>
            </div>
          </div>
        ) : (
        <List style={{ borderRadius: 12, overflow: 'hidden' }}>
          {(() => {
            // 筛选：显示已支（paid）；搜索：期数/日期/金额
            const kw = planSearch.trim().toLowerCase();
            return plan.periods
              .filter((period) => (paidOnly ? period.status === 'paid' : true))
              .filter((period) => {
                if (!kw) return true;
                const haystack = [
                  String(period.periodNo),
                  period.dueDate.slice(0, 10),
                  formatMoney(Number(period.amount)),
                  String(Number(period.amount)),
                ].join(' ').toLowerCase();
                return haystack.includes(kw);
              })
              .map((period) => {
            const isPaid = period.status === 'paid';
            const dd = period.dueDate.slice(0, 10);
            const pd = isPaid && period.paidDate ? period.paidDate.slice(0, 10) : null;
            // 标签：未支出=待支出；已支出按 vs 计划日期：同日=已支出，早于=提前支出，晚于（补记）=已支出
            const label = pd === null ? '待支出' : pd === dd ? '已支出' : pd < dd ? '提前支出' : '已支出';
            const color = pd === null ? 'var(--primary)' : pd < dd ? 'var(--purple)' : 'var(--income)';
            return (
              <div key={period.id} {...longPressProps(period)}>
              <List.Item
                description={
                  <div>
                    <div style={{ fontSize: 12, marginTop: 2, color: 'var(--text-muted)' }}>
                      <span style={{ color: '#ff8f1f' }}>{dd}</span>
                      <span style={{ marginLeft: 8 }}>
                        金额 <span style={{ fontWeight: 600, color: 'var(--text)' }}>¥{formatMoney(Number(period.amount))}</span>
                      </span>
                    </div>
                    {(() => {
                    const amountDiff =
                      period.paidAmount != null && Math.abs(period.paidAmount - Number(period.amount)) > 0.005;
                    const dateDiff = pd !== null && pd !== dd;
                    return amountDiff || dateDiff ? (
                      <div style={{ fontSize: 11, color: 'var(--purple)', marginTop: 2 }}>
                        实际{amountDiff ? ` ¥${formatMoney(period.paidAmount ?? 0)}` : ''}{dateDiff ? ` @ ${pd}` : ''}
                      </div>
                    ) : null;
                  })()}
                  </div>
                }
                extra={
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: 600 }}>¥{formatMoney(Number(period.amount))}</div>
                    <div style={{ fontSize: 12, color }}>{label}</div>
                  </div>
                }
              >
                第 {period.periodNo} 期
                {!isViewer && !isPaid && (
                  <Button
                    size="mini"
                    color="success"
                    fill="none"
                    style={{ marginLeft: 8 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setPaying(period);
                      setPayAmount(String(period.amount));
                      setPayDate(formatDate(new Date()));
                    }}
                  >
                    标记支出
                  </Button>
                )}
                {!isViewer && isPaid && period.dueDate.slice(0, 10) >= formatDate(new Date()) && (
                  <Button size="mini" fill="none" style={{ marginLeft: 8 }} onClick={(e) => { e.stopPropagation(); handleUndo(period); }}>
                    撤销
                  </Button>
                )}
              </List.Item>
              </div>
            );
          });
          })()}
        </List>
        )}
      </div>

      {/* 标记支出弹窗 */}
      <Popup
        visible={!!paying}
        onMaskClick={() => setPaying(null)}
        getContainer={() => pageRef.current ?? document.body}
        disableBodyScroll={isActive}
        bodyStyle={{ borderTopLeftRadius: 12, borderTopRightRadius: 12 }}
      >
        <div style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 8 }}>第 {paying?.periodNo} 期支出</h3>
          <div className="text-secondary" style={{ fontSize: 13, marginBottom: 16 }}>
            计划 ¥{paying ? formatMoney(Number(paying.amount)) : '0.00'}；实际支出金额可以不同
          </div>
          <div style={{ marginBottom: 16 }}>
            <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>支出日期</div>
            <DatePicker
              precision="day"
              value={new Date(payDate)}
              max={new Date()}
              onConfirm={(v) => v && setPayDate(formatDate(v))}
            >
              {(value, actions) => (
                <div onClick={() => actions.open()} style={{ background: 'var(--fill)', borderRadius: 8, padding: '10px 12px' }}>
                  {value ? formatDate(value) : '选择日期'}
                </div>
              )}
            </DatePicker>
          </div>
          <Input
            type="number"
            placeholder="支出金额"
            value={payAmount}
            onChange={setPayAmount}
            clearable
            onlyShowClearWhenFocus={false}
            style={{ fontSize: 24, marginBottom: 16 }}
          />
          <Button block color="success" loading={markBusy} onClick={() => runMark(handleMark)}>标记支出</Button>
        </div>
      </Popup>

      {/* 长按单行编辑弹窗：只改这一期的日期/金额 */}
      <Popup
        visible={!!editingRow}
        onMaskClick={() => setEditingRow(null)}
        getContainer={() => pageRef.current ?? document.body}
        disableBodyScroll={isActive}
        bodyStyle={{ borderTopLeftRadius: 12, borderTopRightRadius: 12 }}
      >
        <div style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 8 }}>第 {editingRow?.periodNo} 期</h3>
          <div style={{ marginBottom: 16 }}>
            <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>计划日期</div>
            <DatePicker
              precision="day"
              value={editRowDate ? new Date(editRowDate) : new Date()}
              onConfirm={(v) => v && setEditRowDate(formatDate(v))}
            >
              {(value, actions) => (
                <div onClick={() => actions.open()} style={{ background: 'var(--fill)', borderRadius: 8, padding: '10px 12px' }}>
                  {value ? formatDate(value) : '选择日期'}
                </div>
              )}
            </DatePicker>
          </div>
          <div style={{ marginBottom: 16 }}>
            <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>金额</div>
            <Input type="number" placeholder="金额" value={editRowAmount} onChange={setEditRowAmount} style={{ fontSize: 20 }} clearable onlyShowClearWhenFocus={false} />
          </div>
          <Button block color="primary" loading={editRowBusy} onClick={() => runEditRow(saveRowEdit)}>保存</Button>
        </div>
      </Popup>

      {/* 更多操作下拉菜单（导出计划/删除），锚定标题栏「⋯」 */}
      {menuPos &&
        createPortal(
          <>
            <div onClick={() => setMenuPos(null)} style={{ position: 'fixed', inset: 0, zIndex: 1200 }} />
            <div
              style={{
                position: 'fixed',
                top: menuPos.top,
                right: menuPos.right,
                zIndex: 1201,
                background: 'var(--card)',
                borderRadius: 8,
                boxShadow: '0 6px 16px rgba(0,0,0,.14)',
                padding: 4,
                minWidth: 120,
              }}
            >
              <div
                role="button"
                onClick={() => {
                  setMenuPos(null);
                  handleExport();
                }}
                style={{ padding: '11px 14px', fontSize: 15, color: 'var(--text)', borderRadius: 6, cursor: 'pointer' }}
              >
                导出计划
              </div>
              {!isViewer && (
                <div
                  role="button"
                  onClick={() => {
                    setMenuPos(null);
                    handleDelete();
                  }}
                  style={{ padding: '11px 14px', fontSize: 15, color: 'var(--expense)', borderRadius: 6, cursor: 'pointer' }}
                >
                  删除
                </div>
              )}
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}
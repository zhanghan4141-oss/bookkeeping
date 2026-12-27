import { useContext, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Input, List, NavBar, Popup, Toast } from 'antd-mobile';
import { confirm } from '../lib/confirm';
import { MoreOutline } from 'antd-mobile-icons';
import { TabActiveContext } from '../components/KeepAlive';
import { loanApi } from '../api/loan';
import { ledgerApi } from '../api/ledger';
import { spaceApi } from '../api/space';
import { invalidateFinancialData } from '../lib/invalidate';
import { formatDate, formatFileTimestamp, formatMoney, safeFilePart } from '../lib/format';
import { useBusy } from '../hooks/useBusy';
import ChoiceButtons from '../components/ChoiceButtons';
import InlineEditName from '../components/InlineEditName';
import { usePopupBack } from '../hooks/usePopupBack';
import type { Ledger, Loan, LoanRepayment, UserSpace } from '../types';

const STATUS_MAP: Record<string, { label: string; color: string }> = {
  pending: { label: '待还', color: 'var(--primary)' },
  partial: { label: '部分还', color: '#faad14' },
  paid: { label: '已还', color: 'var(--income)' },
  overdue: { label: '逾期', color: 'var(--expense)' },
};

/** 编辑还款计划时的一行：普通期与提前还款都编辑本金/利息 */
type EditPlanRow = {
  /** 已有计划行 ID：提交时带回后端按行更新（缺失 = 新增行） */
  id?: string;
  kind: 'period' | 'prepay';
  periodNo?: number;
  dueDate: string;
  principal: string;
  interest: string;
  /** 操作过（提前还/提前标记）：编辑时只改计划、流水冻结 */
  diverged?: boolean;
  paidAmount?: string;
  paidDate?: string | null;
  status?: string;
};

export default function LoanDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pageRef = useRef<HTMLDivElement>(null);
  // 更多操作下拉菜单（锚定标题栏「⋯」右下方）
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const isActive = useContext(TabActiveContext);
  const [paying, setPaying] = useState<LoanRepayment | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(() => formatDate(new Date()));
  // 提前还款状态
  const [showPrepay, setShowPrepay] = useState(false);
  const [prepayAmount, setPrepayAmount] = useState('');
  const [prepayInterest, setPrepayInterest] = useState('');
  const [prepayDate, setPrepayDate] = useState(() => formatDate(new Date()));
  const [prepayMode, setPrepayMode] = useState<'reduce_payment' | 'reduce_term'>('reduce_payment');
  // 添加计划状态（自定义贷款：任意日期、本金/利息可 0）
  const [showAddPlan, setShowAddPlan] = useState(false);
  const [addPlanDate, setAddPlanDate] = useState(() => formatDate(new Date()));
  const [addPlanPrincipal, setAddPlanPrincipal] = useState('');
  const [addPlanInterest, setAddPlanInterest] = useState('');
  // 长按单行编辑状态（只改某一行计划的日期/本金/利息）
  const [editingRow, setEditingRow] = useState<LoanRepayment | null>(null);
  const [editRowDate, setEditRowDate] = useState('');
  const [editRowPrincipal, setEditRowPrincipal] = useState('');
  const [editRowInterest, setEditRowInterest] = useState('');
  // 编辑还款计划状态（返回键优先视为取消）
  const [editingPlan, setEditingPlan] = useState(false);
  const [editPeriods, setEditPeriods] = useState<EditPlanRow[]>([]);
  // 编辑初始基准（返回键判断「是否有未保存修改」）
  const initialEditRef = useRef<EditPlanRow[]>([]);
  // 计划列表筛选：只看未还 + 搜索
  const [unpaidOnly, setUnpaidOnly] = useState(false);
  const [planSearch, setPlanSearch] = useState('');
  // 长按手势定时器
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 耗时操作按钮 loading
  const { busy: editPlanBusy, run: runEditPlan } = useBusy();
  const { busy: prepayBusy, run: runPrepay } = useBusy();
  const { busy: addPlanBusy, run: runAddPlan } = useBusy();
  const { busy: editRowBusy, run: runEditRow } = useBusy();

  usePopupBack(!!paying, () => setPaying(null));
  usePopupBack(showPrepay, () => setShowPrepay(false));
  usePopupBack(showAddPlan, () => setShowAddPlan(false));
  usePopupBack(!!editingRow, () => setEditingRow(null));

  const { data: loan } = useQuery({
    queryKey: ['loan', id],
    queryFn: async () => (await loanApi.get(id)).data as Loan,
  });

  const { data: ledger } = useQuery({
    queryKey: ['ledger', loan?.ledgerId],
    queryFn: async () => (await ledgerApi.get(loan!.ledgerId)).data as Ledger,
    enabled: !!loan?.ledgerId,
  });
  const { data: spaces = [] } = useQuery({
    queryKey: ['spaces'],
    queryFn: async () => (await spaceApi.list()).data as UserSpace[],
  });
  const isViewer = ledger?.role === 'viewer';

  // 所属空间名称（仅自己拥有的账本携带 spaceId；共享账本恒 null）
  const spaceName = useMemo(() => {
    if (ledger?.role !== 'owner' || !ledger.spaceId) return '';
    return spaces.find((s) => s.id === ledger.spaceId)?.name ?? '';
  }, [ledger, spaces]);

  // 提前还款的当期利息预估（按天单利，仅供展示；以后端实际为准）
  const prepayEstimate = useMemo(() => {
    if (!loan || loan.repaymentMethod === 'custom') return null;
    const dayMs = 24 * 60 * 60 * 1000;
    const pd = new Date(prepayDate);
    const next = loan.repayments.find(
      (r) => r.kind === 'period' && r.status !== 'paid' && new Date(r.dueDate) > pd,
    );
    if (!next) return null;
    const prev = loan.repayments.find(
      (r) => r.kind === 'period' && r.periodNo === next.periodNo - 1,
    );
    const prevDue = prev ? new Date(prev.dueDate) : new Date(loan.startDate);
    const days = Math.floor((pd.getTime() - prevDue.getTime()) / dayMs);
    if (days <= 0) return { interest: 0, total: 0, isFull: false };
    const base = Number(loan.remainingPrincipal ?? 0);
    const interest =
      Math.round(base * (Number(loan.annualRate) / 100) * (days / 365) * 100) / 100;
    const amount = Number(prepayAmount) || 0;
    const isFull = amount >= base - 0.005;
    const principal = isFull ? base : amount;
    return {
      interest,
      total: Math.round((principal + interest) * 100) / 100,
      isFull,
    };
  }, [loan, prepayDate, prepayAmount]);

  // 结清金额（仅非自定义）：剩余本金 + 当期已产生利息（按天），不随输入金额变化
  const prepaySettleAmount = useMemo(() => {
    if (!loan || loan.repaymentMethod === 'custom') return 0;
    const dayMs = 24 * 60 * 60 * 1000;
    const pd = new Date(prepayDate);
    const next = loan.repayments.find(
      (r) => r.kind === 'period' && r.status !== 'paid' && new Date(r.dueDate) > pd,
    );
    if (!next) return 0;
    const prev = loan.repayments.find(
      (r) => r.kind === 'period' && r.periodNo === next.periodNo - 1,
    );
    const prevDue = prev ? new Date(prev.dueDate) : new Date(loan.startDate);
    const days = Math.floor((pd.getTime() - prevDue.getTime()) / dayMs);
    if (days <= 0) return 0;
    const base = Number(loan.remainingPrincipal ?? 0);
    const interest =
      Math.round(base * (Number(loan.annualRate) / 100) * (days / 365) * 100) / 100;
    return Math.round((base + interest) * 100) / 100;
  }, [loan, prepayDate]);

  const showPrepayMode =
    loan?.repaymentMethod === 'equal_installment' ||
    loan?.repaymentMethod === 'equal_principal';

  const handlePay = async () => {
    if (!paying) return;
    const amount = Number(payAmount);
    if (!payAmount || amount < 0) {
      Toast.show({ content: '请输入金额' });
      return;
    }
    try {
      await loanApi.pay(id, paying.periodNo, {
        amount,
        paidDate: payDate,
        syncTransactionsToPaidAt: true, // 手动标记已还：还款流水时间跟随所选还款日
      });
      Toast.show({ content: '已登记还款' });
      setPaying(null);
      setPayAmount('');
      setPayDate(formatDate(new Date()));
      invalidateFinancialData(queryClient);
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '操作失败' });
    }
  };

  // 撤销普通期上的提前还款/计划变更：该期恢复为「按计划」状态——流水改为当前计划值，
  // 未来期回到待还，已到期期按计划到期已还
  const handleUndo = async (r: LoanRepayment) => {
    const future = new Date(r.dueDate) > new Date();
    const ok = await new Promise((resolve) => {
      confirm({
        content:
          future
            ? `撤销提前还款？该期将回到待还，流水按计划值（金额按计划本金/利息，日期为计划到期日 ${r.dueDate.slice(0, 10)}）。`
            : `撤销将该期恢复为按计划到期还款：实际还款日期 ${r.dueDate.slice(0, 10)}、金额与流水均按当前计划值，已还状态不变。`,
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
    if (!ok) return;
    try {
      await loanApi.undo(id, r.periodNo);
      Toast.show({ content: '已撤销，该期已还原为计划值' });
      invalidateFinancialData(queryClient);
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '操作失败' });
    }
  };

  const handleUndoPrepay = async (r: LoanRepayment) => {
    if (!loan) return;
    const ok = await new Promise((resolve) => {
      confirm({
        content: '撤销该笔提前还款？其对应流水将被删除。',
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
    if (!ok) return;
    try {
      const full = loan.repayments
        .filter((x) => x.id !== r.id)
        .map((x) => {
          const P = Number(x.principalAmount);
          const I = Number(x.interestAmount);
          const principal = P === 0 && I === 0 ? Number(x.totalAmount) : P;
          const interest = P === 0 && I === 0 ? 0 : I;
          return x.kind === 'prepay'
            ? { id: x.id, kind: 'prepay' as const, dueDate: x.dueDate.slice(0, 10), principal, interest }
            : { id: x.id, kind: 'period' as const, dueDate: x.dueDate.slice(0, 10), principal, interest };
        });
      await loanApi.updateRepayments(id, full);
      Toast.show({ content: '已撤销' });
      invalidateFinancialData(queryClient);
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '撤销失败' });
    }
  };

  // 点击还款卡号直接复制到剪贴板
  const copyCardNo = async () => {
    const text = loan?.repaymentCardNo;
    if (!text) return;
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
      Toast.show({ content: '已复制卡号' });
    } catch {
      Toast.show({ content: '复制失败' });
    }
  };

  // 点击贷款人姓名复制到剪贴板
  const copyBorrowerName = async () => {
    const text = loan?.borrowerName;
    if (!text) return;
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
      Toast.show({ content: '已复制姓名' });
    } catch {
      Toast.show({ content: '复制失败' });
    }
  };

  // 导出还款计划（Excel）：走 axios 带 token 拉 blob 再下载。
  // 不能用 window.open —— 浏览器导航不带 Authorization，被全局 JwtAuthGuard 拦截会 401。
  const handleExportPlan = async () => {
    try {
      const res = await loanApi.exportPlan(id);
      const blob = new Blob([res.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      // 文件名：应用名_空间_账本_贷款_还款计划_导出日期（无空间时省略空间段）
      const parts = [safeFilePart('记账本')];
      if (spaceName) parts.push(safeFilePart(spaceName));
      parts.push(safeFilePart(ledger?.name ?? '账本'));
      parts.push(safeFilePart(loan?.name ?? '贷款'));
      a.download = `${parts.join('_')}_还款计划_${formatFileTimestamp(new Date())}.xlsx`;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      Toast.show({ content: err.response?.data?.message ?? '导出失败' });
    }
  };

  // 删除贷款（二次确认）
  const handleDeleteLoan = async () => {
    const ok = await new Promise((resolve) => {
      confirm({
        content: '确定删除该贷款？删除后贷款及其还款计划、相关流水将全部删除，不可恢复。',
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
    if (!ok) return;
    try {
      await loanApi.remove(id);
      Toast.show({ content: '已删除' });
      invalidateFinancialData(queryClient);
      navigate(-1);
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '删除失败' });
    }
  };

  // 提前还款
  const handlePrepay = async () => {
    const amount = Number(prepayAmount);
    if (!prepayAmount || amount <= 0) {
      Toast.show({ content: '请输入提前还款金额' });
      return;
    }
    if (!prepayDate) {
      Toast.show({ content: '请选择还款日期' });
      return;
    }
    const remainingP = Number(loan?.remainingPrincipal ?? 0);
    // ===== 自定义：纯记账，提前还款金额不能超过未还本金 =====
    if (loan?.repaymentMethod === 'custom') {
      if (remainingP > 0 && amount > remainingP + 0.005) {
        Toast.show({ content: `提前还款金额不能超过未还本金 ¥${formatMoney(remainingP)}` });
        return;
      }
      const interest = Number(prepayInterest) || 0;
      try {
        await loanApi.prepay(id, { amount, interest, prepayDate, mode: prepayMode });
        Toast.show({ content: '已提前还款' });
        setShowPrepay(false);
        setPrepayAmount('');
        setPrepayInterest('');
        invalidateFinancialData(queryClient);
      } catch (e: any) {
        Toast.show({ content: e.response?.data?.message ?? '提前还款失败' });
      }
      return;
    }
    // ===== 非自定义：结清金额 = 剩余本金 + 当期利息，判定与记账统一 =====
    const settleAmount = Number(prepaySettleAmount);
    if (remainingP > 0 && amount >= remainingP - 0.005) {
      // 灰色区间：≥ 剩余本金 但 < 结清金额（不够还息），直接拦截
      if (settleAmount > 0 && amount < settleAmount - 0.005) {
        Toast.show({
          content: `金额未达到结清金额 ¥${formatMoney(settleAmount)}（剩余本金 ¥${formatMoney(remainingP)} + 当期利息），请填结清金额或小于剩余本金的金额`,
        });
        return;
      }
      // 达到结清金额：弹窗确认直接结清
      confirm({
        content:
          `提前还款金额 ¥${formatMoney(amount)}` +
          ` 已达到结清金额（¥${formatMoney(settleAmount || remainingP)}），` +
          '确认后将直接结清贷款，剩余计划将被删除。是否继续？',
        cancelText: '取消',
        confirmText: '确认结清',
        onConfirm: async () => {
          try {
            await loanApi.prepay(id, { amount, prepayDate, mode: prepayMode });
            Toast.show({ content: '已提前结清贷款' });
            setShowPrepay(false);
            setPrepayAmount('');
            invalidateFinancialData(queryClient);
          } catch (e: any) {
            Toast.show({ content: e.response?.data?.message ?? '提前结清失败' });
          }
        },
      });
      return;
    }
    // 低于剩余本金：部分提前还款，直接提交
    try {
      await loanApi.prepay(id, { amount, prepayDate, mode: prepayMode });
      Toast.show({ content: '已提前还款' });
      setShowPrepay(false);
      setPrepayAmount('');
      invalidateFinancialData(queryClient);
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '提前还款失败' });
    }
  };

  // 添加计划：在当前计划里加一笔「额外还款/提前还款」，日期可过去可未来，本金/利息可 0
  const handleAddPlan = async () => {
    const principal = Number(addPlanPrincipal) || 0;
    const interest = Number(addPlanInterest) || 0;
    if (!addPlanDate) {
      Toast.show({ content: '请选择计划日期' });
      return;
    }
    if (principal < 0 || interest < 0) {
      Toast.show({ content: '金额不能为负' });
      return;
    }
    try {
      await loanApi.addPlanEntry(id, { dueDate: addPlanDate, principal, interest });
      Toast.show({ content: '已添加计划' });
      setShowAddPlan(false);
      setAddPlanPrincipal('');
      setAddPlanInterest('');
      invalidateFinancialData(queryClient);
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '添加失败' });
    }
  };

  // 进入编辑还款计划模式
  const startEditPlan = () => {
    if (!loan) return;
    // 若有已还期，额外确认
    const hasPaid = loan.repayments.some((r) => Number(r.paidAmount) > 0);
    const doStart = () => {
      const rows = loan.repayments.map((r): EditPlanRow => {
          const base = {
            id: r.id,
            dueDate: r.dueDate.slice(0, 10),
            diverged: r.diverged,
            paidAmount: r.paidAmount,
            paidDate: r.paidDate,
            status: r.status,
          };
          if (r.kind === 'prepay') {
            const P = Number(r.principalAmount);
            const I = Number(r.interestAmount);
            // 历史提前还款（本金/利息都为 0 仅总额）→ 全额当本金回填
            if (P === 0 && I === 0) {
              return { kind: 'prepay', ...base, principal: r.totalAmount, interest: '0' };
            }
            return { kind: 'prepay', ...base, principal: r.principalAmount, interest: r.interestAmount };
          }
          const P = Number(r.principalAmount);
          const I = Number(r.interestAmount);
          // 历史合并期（本金/利息为 0 仅总额）：全额当本金回填，与后端口径一致
          if (P === 0 && I === 0) {
            return {
              kind: 'period',
              periodNo: r.periodNo,
              ...base,
              principal: r.totalAmount,
              interest: '0',
            };
          }
          return {
            kind: 'period',
            periodNo: r.periodNo,
            ...base,
            principal: r.principalAmount,
            interest: r.interestAmount,
          };
        });
      initialEditRef.current = rows;
      setEditPeriods(rows);
      setEditingPlan(true);
    };
    if (hasPaid) {
      confirm({
        content: '已有已还的期，修改已还期的金额可能导致还款状态变化，确认继续？',
        onConfirm: doStart,
      });
    } else {
      doStart();
    }
  };

  // 返回键在编辑计划时 = 取消：有未保存修改先提示确认
  const dirtyEdit =
    editingPlan &&
    (editPeriods.length !== initialEditRef.current.length ||
      editPeriods.some((x, i) => {
        const o = initialEditRef.current[i];
        return (
          !!o &&
          (x.dueDate !== o.dueDate || x.principal !== o.principal || x.interest !== o.interest)
        );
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
    // 校验（仅统计普通各期，提前还款条目不计入期数）
    if (editPeriods.filter((p) => p.kind === 'period').length !== loan?.termMonths) {
      Toast.show({ content: '期数不匹配' });
      return;
    }
    if (editPeriods.some((p) => !p.dueDate)) {
      Toast.show({ content: '请完整填写每期日期' });
      return;
    }
    for (const p of editPeriods) {
      if (p.kind === 'period' && (p.principal === '' || p.interest === '')) {
        Toast.show({ content: '请完整填写每期本金和利息' });
        return;
      }
      if (p.kind === 'prepay' && p.principal === '') {
        Toast.show({ content: '请完整填写提前还款本金' });
        return;
      }
    }
    const payload = editPeriods.map((p) =>
      p.kind === 'prepay'
        ? { id: p.id, kind: 'prepay' as const, dueDate: p.dueDate, principal: Number(p.principal), interest: Number(p.interest || 0) }
        : { id: p.id, kind: 'period' as const, dueDate: p.dueDate, principal: Number(p.principal), interest: Number(p.interest) },
    );
    const doSave = async () => {
      try {
        await loanApi.updateRepayments(id, payload);
        Toast.show({ content: '已保存' });
        setEditingPlan(false);
        invalidateFinancialData(queryClient);
      } catch (e: any) {
        Toast.show({ content: e.response?.data?.message ?? '保存失败' });
      }
    };
    // 本金总额与贷款金额不一致 → 弹窗提醒（不阻止修改）
    const totalPrincipal = Math.round(payload.reduce((s, x) => s + x.principal, 0) * 100) / 100;
    const loanPrincipal = Math.round(Number(loan?.principal ?? 0) * 100) / 100;
    const diff = Math.round((totalPrincipal - loanPrincipal) * 100) / 100;
    if (Math.abs(diff) > 0.005) {
      confirm({
        content:
          diff > 0
            ? `本金总额超出 ¥${formatMoney(diff)}，确定保存吗？`
            : `本金总额还差 ¥${formatMoney(-diff)}，确定保存吗？`,
        confirmText: '继续保存',
        cancelText: '取消',
        onConfirm: doSave,
      });
    } else {
      doSave();
    }
  };

  // 长按某一行 → 打开单行编辑弹窗（回填该行日期/本金/利息）
  const openRowEdit = (r: LoanRepayment) => {
    if (isViewer) return;
    setEditingRow(r);
    setEditRowDate(r.dueDate.slice(0, 10));
    const P = Number(r.principalAmount);
    const I = Number(r.interestAmount);
    // 历史合并期（本金/利息为 0 仅总额）→ 全额当本金回填
    if (P === 0 && I === 0) {
      setEditRowPrincipal(r.totalAmount);
      setEditRowInterest('0');
    } else {
      setEditRowPrincipal(r.principalAmount);
      setEditRowInterest(r.interestAmount);
    }
  };

  // 保存单行编辑：复用 updateRepayments，整张计划带上改好的这一行一起提交
  const saveRowEdit = async () => {
    if (!editingRow || !loan) return;
    const newPrincipal = Number(editRowPrincipal);
    const newInterest = Number(editRowInterest);
    // 不阻止修改：仅负数拦截（后端也会拒绝）；空值按 0 处理
    if (newPrincipal < 0 || newInterest < 0) {
      Toast.show({ content: '金额不能为负' });
      return;
    }
    if (!editRowDate) {
      Toast.show({ content: '请选择日期' });
      return;
    }
    const full = loan.repayments.map((r) => {
      const isTarget = r.id === editingRow.id;
      const dueDate = isTarget ? editRowDate : r.dueDate.slice(0, 10);
      let principal: number;
      let interest: number;
      if (isTarget) {
        principal = newPrincipal;
        interest = newInterest;
      } else {
        const P = Number(r.principalAmount);
        const I = Number(r.interestAmount);
        principal = P === 0 && I === 0 ? Number(r.totalAmount) : P;
        interest = P === 0 && I === 0 ? 0 : I;
      }
      return r.kind === 'prepay'
        ? { id: r.id, kind: 'prepay' as const, dueDate, principal, interest }
        : { id: r.id, kind: 'period' as const, dueDate, principal, interest };
    });
    const doSave = async () => {
      try {
        await loanApi.updateRepayments(id, full);
        Toast.show({ content: '已保存' });
        setEditingRow(null);
        invalidateFinancialData(queryClient);
      } catch (e: any) {
        Toast.show({ content: e.response?.data?.message ?? '保存失败' });
      }
    };
    // 弹窗提醒（不阻止修改）：已还项 + 本金总额与贷款金额不一致
    const warnings: string[] = [];
    if (Number(editingRow.paidAmount) > 0) {
      warnings.push(
        editingRow.kind === 'prepay'
          ? '该笔提前还款已还，修改金额/日期会同步调整对应流水'
          : '该期已还，修改金额/日期会同步调整对应流水与还款状态',
      );
    }
    const totalPrincipal = Math.round(full.reduce((s, x) => s + x.principal, 0) * 100) / 100;
    const loanPrincipal = Math.round(Number(loan.principal) * 100) / 100;
    const diff = Math.round((totalPrincipal - loanPrincipal) * 100) / 100;
    if (Math.abs(diff) > 0.005) {
      warnings.push(
        diff > 0
          ? `本金总额超出 ¥${formatMoney(diff)}`
          : `本金总额还差 ¥${formatMoney(-diff)}`,
      );
    }
    if (warnings.length > 0) {
      confirm({
        content: `${warnings.join('；')}，确定保存吗？`,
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
  const startLongPress = (r: LoanRepayment) => {
    if (isViewer) return;
    clearLongPress();
    longPressTimer.current = setTimeout(() => {
      longPressTimer.current = null;
      openRowEdit(r);
    }, 500);
  };
  const longPressProps = (r: LoanRepayment) => ({
    onTouchStart: () => startLongPress(r),
    onTouchEnd: clearLongPress,
    onTouchMove: clearLongPress,
    onMouseDown: () => startLongPress(r),
    onMouseUp: clearLongPress,
    onMouseLeave: clearLongPress,
  });

  if (!loan) return null;

  const isCustom = loan.repaymentMethod === 'custom';
  const remainingPrincipal = Number(loan.remainingPrincipal ?? 0);
  const remainingInterest = Number(loan.remainingInterest ?? 0);
  const paidPeriodCount = loan.repayments.filter(
    (r) => r.kind !== 'prepay' && r.status === 'paid' && r.totalAmount != null && Number(r.totalAmount) > 0,
  ).length;
  // 计划汇总：持续时间（起止）、总本金、总利息
  const periodRepayments = loan.repayments.filter((r) => r.kind === 'period');
  const planEndDate = periodRepayments.reduce((max, r) => (r.dueDate > max ? r.dueDate : max), loan.startDate);
  const totalPrincipal = Number(loan.principal);
  const totalInterest = loan.repayments.reduce((s, r) => s + Number(r.interestAmount), 0);
  // 持续时间（年/月）：起止日期按月计，末月不足整天时减 1
  const planDurationTotalMonths = (() => {
    const start = new Date(loan.startDate);
    const end = new Date(planEndDate);
    let m = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
    if (end.getDate() < start.getDate()) m -= 1;
    return m;
  })();
  const planDurationYears = Math.floor(planDurationTotalMonths / 12);
  const planDurationRemainderMonths = planDurationTotalMonths % 12;
  // 九项汇总：贷款/已还/待还 × 金额/利息/本息
  const totalPrincipalAndInterest = totalPrincipal + totalInterest;
  const paidPrincipal = totalPrincipal - remainingPrincipal;
  const paidInterest = totalInterest - remainingInterest;
  const paidPrincipalAndInterest = paidPrincipal + paidInterest;
  const remainingPrincipalAndInterest = remainingPrincipal + remainingInterest;

  // 打开「更多」下拉菜单：锚定标题栏「⋯」正下方、右对齐
  const openMenu = () => {
    const rect = menuTriggerRef.current?.getBoundingClientRect();
    if (rect) {
      setMenuPos({ top: rect.bottom + 4, right: window.innerWidth - rect.right });
    } else {
      setMenuPos({ top: 0, right: 8 });
    }
  };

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
          value={loan.name}
          editable={!isViewer}
          className="truncate"
          style={{ display: 'inline-block', maxWidth: '100%', fontWeight: 600 }}
          emptyToast="贷款名称不能为空"
          onSave={async (name) => {
            await loanApi.update(id, { name });
            queryClient.invalidateQueries({ queryKey: ['loan', id] });
            invalidateFinancialData(queryClient);
            Toast.show({ content: '已保存' });
          }}
        />
      </NavBar>

      <div style={{ padding: 16 }}>
        <div style={{ background: 'var(--card)', borderRadius: 12, padding: 16, marginBottom: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', rowGap: 12, marginBottom: 12 }}>
            <div>
              <div className="text-secondary" style={{ fontSize: 12 }}>本金</div>
              <div style={{ fontSize: 18, fontWeight: 700, color: '#ff8f1f' }}>¥{formatMoney(Number(loan.principal))}</div>
            </div>
            <div>
              <div className="text-secondary" style={{ fontSize: 12 }}>期数</div>
              <div style={{ fontSize: 18, fontWeight: 700 }}>{loan.termMonths} 期</div>
            </div>
            <div>
              <div className="text-secondary" style={{ fontSize: 12 }}>年利率</div>
              <div style={{ fontSize: 18, fontWeight: 700 }}>{loan.annualRate}%</div>
            </div>

            <div>
              <div className="text-secondary" style={{ fontSize: 12 }}>剩余未还本金</div>
              <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--income)' }}>
                ¥{formatMoney(remainingPrincipal)}
              </div>
            </div>
            <div>
              <div className="text-secondary" style={{ fontSize: 12 }}>剩余未还利息</div>
              <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--expense)' }}>
                ¥{formatMoney(remainingInterest)}
              </div>
            </div>
            <div>
              <div className="text-secondary" style={{ fontSize: 12 }}>实际年利率</div>
              <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--primary)' }}>
                {loan.actualAnnualRate != null ? `${loan.actualAnnualRate}%` : '—'}
              </div>
            </div>
          </div>
          <div className="text-secondary" style={{ fontSize: 13 }}>
            <span style={{ whiteSpace: 'nowrap' }}>贷款日期 <span style={{ color: 'var(--primary)', fontWeight: 600 }}>{loan.startDate.slice(0, 10)}</span></span>
            {' · '}
            <span style={{ whiteSpace: 'nowrap' }}>每月 <span style={{ color: 'var(--primary)', fontWeight: 600 }}>{loan.repaymentDay}</span> 号还款</span>
            {' · '}
            <span style={{ whiteSpace: 'nowrap' }}>{loan.repaymentMethod === 'equal_installment' ? '等额本息' : loan.repaymentMethod === 'equal_principal' ? '等额本金' : loan.repaymentMethod === 'interest_first' ? '先息后本' : '自定义'}</span>
          </div>
          {(loan.repaymentCardNo || loan.borrowerName) && (
            <div className="text-secondary" style={{ fontSize: 13, marginTop: 4 }}>
              {loan.borrowerName && (
                <span style={{ whiteSpace: 'nowrap' }}>
                  贷款人{' '}
                  <span
                    onClick={copyBorrowerName}
                    style={{ color: 'var(--primary)', fontWeight: 600, cursor: 'pointer' }}
                  >
                    {loan.borrowerName}
                  </span>
                </span>
              )}
              {loan.borrowerName && loan.repaymentCardNo && ' · '}
              {loan.repaymentCardNo && (
                <span style={{ whiteSpace: 'nowrap' }}>
                  还款卡号{' '}
                  <span
                    onClick={copyCardNo}
                    style={{ color: 'var(--primary)', fontWeight: 600, cursor: 'pointer' }}
                  >
                    {loan.repaymentCardNo}
                  </span>
                  <span style={{ color: 'var(--text-muted)', marginLeft: 6, fontSize: 11 }}>点击复制</span>
                </span>
              )}
            </div>
          )}
          <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {/* 已提前结清后不再提供提前还款 */}
            {!isViewer && loan.status !== 'paid_off' && (
              <Button size="mini" color="primary" onClick={() => setShowPrepay(true)}>提前还款</Button>
            )}
            {!isViewer && (
              <Button size="mini" fill="outline" onClick={() => navigate(`/loans/${id}/edit`)}>编辑贷款信息</Button>
            )}
          </div>
        </div>

        {/* 还款计划标题 + 编辑计划按钮（仅自定义） + 未还筛选 + 搜索 */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            <span style={{ fontWeight: 600 }}>还款计划</span>
            <span style={{ marginLeft: 6, fontSize: 13, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
              （<span style={{ color: 'var(--primary)', fontWeight: 600 }}>{paidPeriodCount}</span>/{loan.termMonths}期）
            </span>
          </span>
          <span style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            {!isViewer && isCustom && loan.status !== 'paid_off' && !editingPlan && (
              <Button size="mini" color="primary" fill="outline" onClick={() => setShowAddPlan(true)}>添加计划</Button>
            )}
            {isCustom && !editingPlan && !isViewer && (
              <Button size="mini" color="primary" fill="outline" onClick={startEditPlan}>编辑计划</Button>
            )}
          </span>
        </div>
        {!editingPlan && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
            <Button
              size="small"
              fill={unpaidOnly ? 'solid' : 'outline'}
              color={unpaidOnly ? 'primary' : 'default'}
              onClick={() => setUnpaidOnly((v) => !v)}
              style={{ flexShrink: 0 }}
            >
              未还
            </Button>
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

        {/* 编辑模式：每期日期+金额可编辑 */}
        {editingPlan ? (
          <div style={{ background: 'var(--card)', borderRadius: 12, padding: 12, marginBottom: 12 }}>
            {editPeriods.map((p, i) => {
              const isPaid = p.status === 'paid';
              const setRow = (patch: Partial<EditPlanRow>) =>
                setEditPeriods((prev) => prev.map((x, j) => (j === i ? { ...x, ...patch } : x) as EditPlanRow));
              const removeRow = () => {
                confirm({
                  content: '撤销该笔提前还款？其对应流水将被删除。',
                  onConfirm: () => setEditPeriods((prev) => prev.filter((_, j) => j !== i)),
                });
              };
              const actualInfo = (() => {
                // 已发生还款：金额不一致 →「实际 ¥金额」；日期不一致 →「还款日 日期」；一致不显示
                if (!p.paidAmount || Number(p.paidAmount) <= 0) return null;
                const planTotal = (Number(p.principal) || 0) + (Number(p.interest) || 0);
                const amountDiff = Math.abs(Number(p.paidAmount) - planTotal) >= 0.005;
                const dateDiff =
                  p.paidDate != null && p.paidDate.slice(0, 10) !== (p.dueDate || '').slice(0, 10);
                if (!amountDiff && !dateDiff) return null;
                return (
                  <div style={{ fontSize: 11, color: 'var(--purple)', paddingLeft: 8, marginTop: 2 }}>
                    实际{amountDiff ? ` ¥${formatMoney(Number(p.paidAmount))}` : ''}
                    {dateDiff ? ` @ ${p.paidDate?.slice(0, 10) ?? '—'}` : ''}
                  </div>
                );
              })();
              if (p.kind === 'prepay') {
                return (
                  <div key={i} style={{ marginBottom: 8 }}>
                    <div style={{ background: isPaid ? '#f9f0ff' : undefined, borderRadius: 6, padding: '4px 6px' }}>
                      {/* 第一行：标签 + 日期 + 删除 */}
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <span style={{ width: 64, fontSize: 13, color: 'var(--purple)', flexShrink: 0 }}>
                          提前还款
                        </span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <DatePicker
                            value={p.dueDate ? new Date(p.dueDate) : new Date()}
                            max={new Date()}
                            onConfirm={(v) => {
                              const date = formatDate(v);
                              setRow({ dueDate: date });
                            }}
                          >
                            {(_value, actions) => (
                              <div onClick={() => actions.open()} style={{ background: 'var(--fill)', borderRadius: 6, padding: '6px 8px', fontSize: 13, textAlign: 'center' }}>
                                {p.dueDate || '日期'}
                              </div>
                            )}
                          </DatePicker>
                        </div>
                        <span onClick={removeRow} style={{ fontSize: 16, color: 'var(--expense)', flexShrink: 0, padding: '0 2px', lineHeight: 1 }}>×</span>
                      </div>
                      {/* 第二行：本金+利息同一行，左缘对齐日期输入框（与第一行错位） */}
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4, paddingLeft: 70 }}>
                        <span style={{ width: 32, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0 }}>本金</span>
                        <Input
                          type="number"
                          placeholder="本金"
                          value={p.principal}
                          onChange={(v) => setRow({ principal: v })}
                          clearable
                          style={{ flex: 1, minWidth: 0, background: 'var(--fill)', borderRadius: 6, padding: '6px 8px', '--font-size': '13px' }}
                        />
                        <span style={{ width: 32, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0 }}>利息</span>
                        <Input
                          type="number"
                          placeholder="利息"
                          value={p.interest}
                          onChange={(v) => setRow({ interest: v })}
                          clearable
                          style={{ flex: 1, minWidth: 0, background: 'var(--fill)', borderRadius: 6, padding: '6px 8px', '--font-size': '13px' }}
                        />
                      </div>
                    </div>
                    {actualInfo}
                  </div>
                );
              }
              return (
                <div key={i} style={{ marginBottom: 8 }}>
                  <div style={{ background: p.diverged ? '#f9f0ff' : undefined, borderRadius: 6, padding: '4px 6px' }}>
                    {/* 第一行：期号 + 日期 */}
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <span style={{ width: 56, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0 }}>
                        第{p.periodNo}期{isPaid ? '✓' : ''}
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <DatePicker
                          value={p.dueDate ? new Date(p.dueDate) : new Date()}
                          onConfirm={(v) => {
                            const date = formatDate(v);
                            setRow({ dueDate: date });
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
                    {/* 第二行：本金+利息同一行，左缘对齐日期输入框（与第一行错位） */}
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4, paddingLeft: 62 }}>
                      <span style={{ width: 32, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0 }}>本金</span>
                      <Input
                        type="number"
                        placeholder="本金"
                        value={p.principal}
                        onChange={(v) => setRow({ principal: v })}
                        clearable
                        style={{ flex: 1, minWidth: 0, background: 'var(--fill)', borderRadius: 6, padding: '6px 8px', '--font-size': '13px' }}
                      />
                      <span style={{ width: 32, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0 }}>利息</span>
                      <Input
                        type="number"
                        placeholder="利息"
                        value={p.interest}
                        onChange={(v) => setRow({ interest: v })}
                        clearable
                        style={{ flex: 1, minWidth: 0, background: 'var(--fill)', borderRadius: 6, padding: '6px 8px', '--font-size': '13px' }}
                      />
                    </div>
                  </div>
                  {actualInfo}
                </div>
              );
            })}
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <Button block fill="outline" onClick={() => setEditingPlan(false)}>取消</Button>
              <Button block color="primary" loading={editPlanBusy} onClick={() => runEditPlan(saveEditPlan)}>保存</Button>
            </div>
          </div>
        ) : (
          <>
            <List style={{ borderRadius: 12, overflow: 'hidden' }}>
              {/* 贷款（第一笔） */}
              <List.Item
                key="disburse"
                description={
                  <div style={{ fontSize: 12, marginTop: 2 }}>
                    贷款
                    <span style={{ marginLeft: 8, color: '#ff8f1f' }}>{loan.startDate.slice(0, 10)}</span>
                  </div>
                }
                extra={
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: 600, color: '#ff8f1f' }}>+¥{formatMoney(Number(loan.principal))}</div>
                  </div>
                }
              >
                放款
              </List.Item>
              {(() => {
                // 筛选：未还（paid 之外都算未还）；搜索：期数/日期/金额/备注
                const kw = planSearch.trim().toLowerCase();
                return loan.repayments
                  .filter((r) => (unpaidOnly ? r.status !== 'paid' : true))
                  .filter((r) => {
                    if (!kw) return true;
                    const no = r.kind === 'period' ? String(r.periodNo) : '';
                    const haystack = [
                      no,
                      r.dueDate.slice(0, 10),
                      formatMoney(Number(r.totalAmount)),
                      String(Number(r.totalAmount)),
                      String(Number(r.principalAmount)),
                      String(Number(r.interestAmount)),
                      r.note ?? '',
                    ].join(' ').toLowerCase();
                    return haystack.includes(kw);
                  })
                  .map((r) => {
                if (r.kind === 'prepay') {
                  // 时间未到（未来日期）的提前还款为 pending → 显示「待还」，与各期状态口径一致
                  const st = STATUS_MAP[r.status] ?? STATUS_MAP.pending;
                  return (
                    <div key={r.id} {...longPressProps(r)}>
                    <List.Item
                      description={
                        <>
                          <div style={{ fontSize: 12, marginTop: 2, color: 'var(--text-muted)' }}>
                            <span style={{ color: '#ff8f1f', whiteSpace: 'nowrap' }}>{r.dueDate.slice(0, 10)}</span>
                            <span style={{ marginLeft: 8, whiteSpace: 'nowrap' }}>
                              本金 <span style={{ fontWeight: 600, color: 'var(--text)' }}>¥{formatMoney(Number(r.principalAmount))}</span>
                              {Number(r.interestAmount) > 0 && <> · 利息 <span style={{ fontWeight: 600, color: 'var(--text)' }}>¥{formatMoney(Number(r.interestAmount))}</span></>}
                            </span>
                          </div>
                          {Number(r.paidAmount) > 0 &&
                          (Math.abs(Number(r.paidAmount) - Number(r.totalAmount)) > 0.005 ||
                            (r.paidDate && r.paidDate.slice(0, 10) !== r.dueDate.slice(0, 10))) && (
                            <div style={{ fontSize: 11, color: 'var(--purple)', marginTop: 2, whiteSpace: 'nowrap' }}>
                              实际{Number(r.paidAmount) > 0 && Math.abs(Number(r.paidAmount) - Number(r.totalAmount)) > 0.005 ? ` ¥${formatMoney(Number(r.paidAmount))}` : ''}
                              {r.paidDate && r.paidDate.slice(0, 10) !== r.dueDate.slice(0, 10) ? ` @ ${r.paidDate.slice(0, 10)}` : ''}
                            </div>
                          )}
                        </>
                      }
                      extra={
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontWeight: 600, color: 'var(--purple)' }}>
                            ¥{formatMoney(Number(r.totalAmount))}
                          </div>
                          <div style={{ fontSize: 12, color: st.color }}>{st.label}</div>
                        </div>
                      }
                    >
                      <span style={{ color: 'var(--purple)' }}>
                        {r.note ?? '提前还款'}
                      </span>
                      {!isViewer && isCustom && (r.status === 'paid' || r.status === 'partial') && r.note !== '提前结清' && (
                        <Button size="mini" fill="none" style={{ marginLeft: 8 }} onClick={(e) => { e.stopPropagation(); handleUndoPrepay(r); }}>
                          撤销
                        </Button>
                      )}
                    </List.Item>
                    </div>
                  );
                }
                const st = STATUS_MAP[r.status] ?? STATUS_MAP.pending;
                // 总额 0 且未实际还款的占位期（默认最后一期还本的未填期）：写入即结清，无实际借还 → 显示「无需还款」；
                // 已实际还款（paidAmount>0）的行保持真实状态（已还），计划金额为 0 也不归为占位。
                // 提前还款不再独立标注「已提前还」，统一显示「已还」绿色标签；具体日期见下方「实际」说明
                const isZeroPay =
                  r.totalAmount != null &&
                  Number(r.totalAmount) === 0 &&
                  Number(r.paidAmount) === 0;
                const stFinal = isZeroPay
                  ? { label: '无需还款', color: 'var(--text-muted)' }
                  : st;
                const remain = Number(r.totalAmount) - Number(r.paidAmount);
                const isMerged = isCustom && Number(r.principalAmount) === 0 && Number(r.interestAmount) === 0;
                return (
                  <div key={r.periodNo} {...longPressProps(r)}>
                  <List.Item
                    description={
                      <>
                        <div style={{ fontSize: 12, marginTop: 2, color: 'var(--text-muted)' }}>
                          <span style={{ color: '#ff8f1f', whiteSpace: 'nowrap' }}>{r.dueDate.slice(0, 10)}</span>
                          <span style={{ marginLeft: 8, whiteSpace: 'nowrap' }}>
                            {isMerged
                              ? <>合计 <span style={{ fontWeight: 600, color: 'var(--text)' }}>¥{formatMoney(Number(r.totalAmount))}</span></>
                              : <>本金 <span style={{ fontWeight: 600, color: 'var(--text)' }}>¥{formatMoney(Number(r.principalAmount))}</span> · 利息 <span style={{ fontWeight: 600, color: 'var(--text)' }}>¥{formatMoney(Number(r.interestAmount))}</span></>}
                          </span>
                        </div>
                        {Number(r.paidAmount) > 0 &&
                        (Math.abs(Number(r.paidAmount) - Number(r.totalAmount)) > 0.005 ||
                          (r.paidDate && r.paidDate.slice(0, 10) !== r.dueDate.slice(0, 10))) && (
                          <div style={{ fontSize: 11, color: 'var(--purple)', marginTop: 2, whiteSpace: 'nowrap' }}>
                            实际{Number(r.paidAmount) > 0 && Math.abs(Number(r.paidAmount) - Number(r.totalAmount)) > 0.005 ? ` ¥${formatMoney(Number(r.paidAmount))}` : ''}
                            {r.paidDate && r.paidDate.slice(0, 10) !== r.dueDate.slice(0, 10) ? ` @ ${r.paidDate.slice(0, 10)}` : ''}
                          </div>
                        )}
                      </>
                    }
                    extra={
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontWeight: 600 }}>¥{formatMoney(Number(r.totalAmount))}</div>
                        <div style={{ fontSize: 12, color: stFinal.color }}>{stFinal.label}</div>
                      </div>
                    }
                  >
                    第 {r.periodNo} 期
                    {!isViewer && r.status !== 'paid' && r.status !== 'overdue' && (
                      <Button
                        size="mini"
                        color="primary"
                        fill="none"
                        style={{ marginLeft: 8 }}
                        onClick={(e) => { e.stopPropagation(); setPaying(r); setPayAmount(String(Math.max(remain, 0))); setPayDate(formatDate(new Date())); }}
                      >
                        还款
                      </Button>
                    )}
                    {/* 撤销：已还的期只要流水与计划不一致（提前还/计划被编辑）都可撤销 —— 只同步流水为计划值，已还状态不变 */}
                    {!isViewer && r.status === 'paid' && r.diverged && (
                      <Button size="mini" fill="none" style={{ marginLeft: 8 }} onClick={(e) => { e.stopPropagation(); handleUndo(r); }}>
                        撤销
                      </Button>
                    )}
                  </List.Item>
                  </div>
                );
                  });
              })()}
            </List>
            {/* 计划汇总：持续时间 + 九项统计 */}
            <div style={{ background: 'var(--card)', borderRadius: 12, padding: 16, marginTop: 12 }}>
              <div style={{ marginBottom: 12 }}>
                <div className="text-secondary" style={{ fontSize: 12 }}>持续时间</div>
                <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--primary)' }}>
                  {loan.startDate.slice(0, 10)} ~ {planEndDate.slice(0, 10)}
                  {planDurationTotalMonths > 0 && (
                    <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
                      （
                      {planDurationYears > 0 && (
                        <><span style={{ color: 'var(--primary)' }}>{planDurationYears}</span>年</>
                      )}
                      {planDurationRemainderMonths > 0 && (
                        <><span style={{ color: 'var(--primary)' }}>{planDurationRemainderMonths}</span>个月</>
                      )}
                      ）
                    </span>
                  )}
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', rowGap: 10 }}>
                <div style={{ textAlign: 'center' }}>
                  <div className="text-secondary" style={{ fontSize: 12 }}>贷款金额</div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--primary)' }}>¥{formatMoney(totalPrincipal)}</div>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div className="text-secondary" style={{ fontSize: 12 }}>贷款利息</div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--expense)' }}>¥{formatMoney(totalInterest)}</div>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div className="text-secondary" style={{ fontSize: 12 }}>贷款本息</div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: '#ff8f1f' }}>¥{formatMoney(totalPrincipalAndInterest)}</div>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div className="text-secondary" style={{ fontSize: 11, opacity: 0.7 }}>已还本金</div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', opacity: 0.7 }}>¥{formatMoney(paidPrincipal)}</div>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div className="text-secondary" style={{ fontSize: 11, opacity: 0.7 }}>已还利息</div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', opacity: 0.7 }}>¥{formatMoney(paidInterest)}</div>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div className="text-secondary" style={{ fontSize: 11, opacity: 0.7 }}>已还本息</div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', opacity: 0.7 }}>¥{formatMoney(paidPrincipalAndInterest)}</div>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div className="text-secondary" style={{ fontSize: 12 }}>待还本金</div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--income)' }}>¥{formatMoney(remainingPrincipal)}</div>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div className="text-secondary" style={{ fontSize: 12 }}>待还利息</div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--expense)' }}>¥{formatMoney(remainingInterest)}</div>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div className="text-secondary" style={{ fontSize: 12 }}>待还本息</div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: '#ff8f1f' }}>¥{formatMoney(remainingPrincipalAndInterest)}</div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      <Popup
        visible={!!paying}
        onMaskClick={() => setPaying(null)}
        getContainer={() => pageRef.current ?? document.body}
        disableBodyScroll={isActive}
        bodyStyle={{ borderTopLeftRadius: 12, borderTopRightRadius: 12 }}
      >
        <div style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 8 }}>第 {paying?.periodNo} 期还款</h3>
          <div className="text-secondary" style={{ fontSize: 13, marginBottom: 16 }}>
            应还 ¥{paying ? formatMoney(Number(paying.totalAmount) - Number(paying.paidAmount)) : '0.00'}
          </div>
          <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>还款日期</div>
          <DatePicker
            precision="day"
            value={new Date(payDate)}
            max={new Date()}
            onConfirm={(v) => v && setPayDate(formatDate(v))}
          >
            {(value, actions) => (
              <div onClick={() => actions.open()} style={{ background: 'var(--fill)', borderRadius: 8, padding: '10px 12px', marginBottom: 16, color: 'var(--text)' }}>
                {value ? formatDate(value) : '选择日期'}
              </div>
            )}
          </DatePicker>
          <Input
            type="number"
            placeholder="还款金额"
            value={payAmount}
            onChange={setPayAmount}
            clearable
            onlyShowClearWhenFocus={false}
            style={{ fontSize: 24, marginBottom: 16 }}
          />
          <Button block color="primary" onClick={handlePay}>确认还款</Button>
        </div>
      </Popup>

      {/* 提前还款弹窗 */}
      <Popup
        visible={showPrepay}
        onMaskClick={() => setShowPrepay(false)}
        getContainer={() => pageRef.current ?? document.body}
        disableBodyScroll={isActive}
        bodyStyle={{ borderTopLeftRadius: 12, borderTopRightRadius: 12 }}
      >
        <div style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 16 }}>提前还款</h3>
          <div style={{ marginBottom: 16 }}>
            <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>还款日期</div>
            <DatePicker
              precision="day"
              value={new Date(prepayDate)}
              max={new Date()}
              onConfirm={(v) => v && setPrepayDate(formatDate(v))}
            >
              {(value, actions) => (
                <div onClick={() => actions.open()} style={{ background: 'var(--fill)', borderRadius: 8, padding: '10px 12px' }}>
                  {value ? formatDate(value) : '选择日期'}
                </div>
              )}
            </DatePicker>
          </div>
          <div style={{ marginBottom: 16 }}>
            <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>提前还款金额（本金）</div>
            <Input
              type="number"
              placeholder="提前还的本金金额"
              value={prepayAmount}
              onChange={setPrepayAmount}
              clearable
              onlyShowClearWhenFocus={false}
              style={{ fontSize: 20 }}
            />
          </div>
          {isCustom && (
            <div style={{ marginBottom: 16 }}>
              <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>提前还息（选填，不填为 0）</div>
              <Input
                type="number"
                placeholder="提前还的利息金额"
                value={prepayInterest}
                onChange={setPrepayInterest}
                clearable
                onlyShowClearWhenFocus={false}
                style={{ fontSize: 20 }}
              />
            </div>
          )}
          {showPrepayMode && (
            <div style={{ marginBottom: 16 }}>
              <div className="text-secondary" style={{ fontSize: 13, marginBottom: 8 }}>提前还款方式</div>
              <ChoiceButtons
                options={[{ label: '降低月供', value: 'reduce_payment' }, { label: '缩短期限', value: 'reduce_term' }]}
                value={prepayMode}
                onChange={(v) => setPrepayMode(String(v) as 'reduce_payment' | 'reduce_term')}
              />
              <div className="text-secondary" style={{ fontSize: 12, marginTop: 6 }}>
                {prepayMode === 'reduce_term'
                  ? '每月还款额不变，还款期数减少，节省利息更多'
                  : '还款期数不变，每期还款额降低'}
              </div>
            </div>
          )}
          <div className="text-secondary" style={{ fontSize: 12, marginBottom: 16 }}>
            {isCustom ? (
              <>记一笔提前还款，不改变剩余计划，也不自动结清。</>
            ) : (
              <>
                小于剩余本金时重算后续计划；等于或大于剩余本金时提前结清。
                提前还款将按天收取截至还款日的当期利息
                {prepayEstimate && prepayEstimate.interest > 0 && (
                  <>（约 ¥{formatMoney(prepayEstimate.interest)}）</>
                )}
                {prepayEstimate && prepayEstimate.interest > 0 && (
                  <span style={{ color: 'var(--primary)', fontWeight: 600 }}>
                    ，本次合计约 ¥{formatMoney(prepayEstimate.total)}
                    {prepayEstimate.isFull ? '（含结清）' : ''}
                  </span>
                )}
              </>
            )}
          </div>
          <Button block color="primary" loading={prepayBusy} onClick={() => runPrepay(handlePrepay)}>确认提前还款</Button>
        </div>
      </Popup>

      {/* 添加计划弹窗（自定义贷款：任意日期、本金/利息可 0） */}
      <Popup
        visible={showAddPlan}
        onMaskClick={() => setShowAddPlan(false)}
        getContainer={() => pageRef.current ?? document.body}
        disableBodyScroll={isActive}
        bodyStyle={{ borderTopLeftRadius: 12, borderTopRightRadius: 12 }}
      >
        <div style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 16 }}>添加计划</h3>
          <div style={{ marginBottom: 16 }}>
            <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>计划日期（可过去、可未来）</div>
            <DatePicker
              precision="day"
              value={new Date(addPlanDate)}
              onConfirm={(v) => v && setAddPlanDate(formatDate(v))}
            >
              {(value, actions) => (
                <div onClick={() => actions.open()} style={{ background: 'var(--fill)', borderRadius: 8, padding: '10px 12px' }}>
                  {value ? formatDate(value) : '选择日期'}
                </div>
              )}
            </DatePicker>
          </div>
          <div style={{ marginBottom: 16 }}>
            <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>本金（可留空为 0）</div>
            <Input type="number" placeholder="额外还的本金" value={addPlanPrincipal} onChange={setAddPlanPrincipal} style={{ fontSize: 20 }} clearable onlyShowClearWhenFocus={false} />
          </div>
          <div style={{ marginBottom: 16 }}>
            <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>利息（可留空为 0）</div>
            <Input type="number" placeholder="额外还的利息" value={addPlanInterest} onChange={setAddPlanInterest} style={{ fontSize: 20 }} clearable onlyShowClearWhenFocus={false} />
          </div>
          <Button block color="primary" loading={addPlanBusy} onClick={() => runAddPlan(handleAddPlan)}>确认添加</Button>
        </div>
      </Popup>

      {/* 长按单行编辑弹窗：只改这一行的日期/本金/利息 */}
      <Popup
        visible={!!editingRow}
        onMaskClick={() => setEditingRow(null)}
        getContainer={() => pageRef.current ?? document.body}
        disableBodyScroll={isActive}
        bodyStyle={{ borderTopLeftRadius: 12, borderTopRightRadius: 12 }}
      >
        <div style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 8 }}>
            {editingRow?.kind === 'prepay' ? (editingRow?.note ?? '提前还款') : `第 ${editingRow?.periodNo} 期`}
          </h3>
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
            <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>本金</div>
            <Input type="number" placeholder="本金" value={editRowPrincipal} onChange={setEditRowPrincipal} style={{ fontSize: 20 }} clearable onlyShowClearWhenFocus={false} />
          </div>
          <div style={{ marginBottom: 16 }}>
            <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>利息</div>
            <Input type="number" placeholder="利息" value={editRowInterest} onChange={setEditRowInterest} style={{ fontSize: 20 }} clearable onlyShowClearWhenFocus={false} />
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
                  handleExportPlan();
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
                    handleDeleteLoan();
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

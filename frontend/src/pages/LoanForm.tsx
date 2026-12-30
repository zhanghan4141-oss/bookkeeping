import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Input, Modal, NavBar, Toast } from 'antd-mobile';
import PopupChoice from '../components/PopupChoice';
import { loanApi } from '../api/loan';
import { invalidateFinancialData } from '../lib/invalidate';
import { formatCardNo, formatDate, formatMoney, unformatCardNo } from '../lib/format';
import type { Loan } from '../types';

const METHODS = [
  { label: '等额本息', value: 'equal_installment' },
  { label: '等额本金', value: 'equal_principal' },
  { label: '先息后本', value: 'interest_first' },
  { label: '自定义', value: 'custom' },
];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 与后端 repaymentDate 一致的到期日计算（UTC，避免本地时区偏移） */
function dueDateOf(startDate: string, monthOffset: number, day: number): string {
  const [y, m] = startDate.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + monthOffset, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const actualDay = Math.min(day, lastDay);
  const d = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), actualDay));
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${d.getUTCFullYear()}-${mm}-${dd}`;
}

/** 前端预览计算（等额本息/本金/先息后本），金额按后端 round2 对齐，并附带每期到期日 */
function calcPlan(params: {
  principal: number;
  annualRate: number;
  termMonths: number;
  repaymentDay: number;
  startDate: string;
  method: string;
}) {
  const { principal, annualRate, termMonths, repaymentDay, startDate, method } = params;
  const r = annualRate / 100 / 12;
  const list: { dueDate: string; principal: number; interest: number; total: number }[] = [];
  const push = (i: number, principalPart: number, interest: number): number => {
    const p = round2(principalPart);
    const it = round2(interest);
    list.push({
      dueDate: dueDateOf(startDate, i + 1, repaymentDay),
      principal: p,
      interest: it,
      total: round2(p + it),
    });
    return p;
  };
  if (method === 'equal_principal') {
    const mp = principal / termMonths;
    let remain = principal;
    let principalSum = 0;
    for (let i = 0; i < termMonths; i++) {
      const interest = remain * r;
      const principalPart = i === termMonths - 1 ? principal - principalSum : mp;
      const paid = push(i, principalPart, interest);
      principalSum += paid;
      remain -= paid;
    }
  } else if (method === 'interest_first') {
    const mi = principal * r;
    for (let i = 0; i < termMonths; i++) {
      const principalPart = i === termMonths - 1 ? principal : 0;
      push(i, principalPart, mi);
    }
  } else {
    if (r === 0) {
      const mp = principal / termMonths;
      let principalSum = 0;
      for (let i = 0; i < termMonths; i++) {
        const principalPart = i === termMonths - 1 ? principal - principalSum : mp;
        principalSum += push(i, principalPart, 0);
      }
    } else {
      const f = Math.pow(1 + r, termMonths);
      const monthly = (principal * r * f) / (f - 1);
      let remain = principal;
      let principalSum = 0;
      for (let i = 0; i < termMonths; i++) {
        const interest = remain * r;
        let p = monthly - interest;
        if (i === termMonths - 1) p = principal - principalSum;
        const paid = push(i, p, interest);
        principalSum += paid;
        remain -= paid;
      }
    }
  }
  return list;
}

interface LoanFormState {
  name: string;
  principal: string;
  annualRate: string;
  termMonths: string;
  repaymentDay: string;
  method: string;
  startDate: string;
  note: string;
  borrowerName: string;
  repaymentCardNo: string;
}

/** 自定义计划编辑行：与 LoanDetail 编辑计划的格式一致（无 id = 新建） */
type PlanRow = {
  kind: 'period' | 'prepay';
  dueDate: string;
  principal: string;
  interest: string;
  /** 是否持有「最后一期本金 = 贷款金额」的默认标记：本金字段变化时跟随更新，手动填写后清除 */
  autoPrincipal?: boolean;
};

export default function LoanForm() {
  const { id, ledgerId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const isEdit = !!id;

  const DRAFT_KEY = 'loanForm:draft';

  const defaultForm = (): LoanFormState => ({
    name: '',
    principal: '',
    annualRate: '',
    termMonths: '',
    repaymentDay: '1',
    method: 'equal_installment',
    startDate: formatDate(new Date()),
    note: '',
    borrowerName: '',
    repaymentCardNo: '',
  });

  // 新建模式：从草稿恢复上次填写的内容（刷新不丢失）；编辑模式：等 existingLoan 回填
  const [form, setForm] = useState<LoanFormState>(() => {
    if (isEdit) return defaultForm();
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        return { ...defaultForm(), ...(JSON.parse(raw) as Partial<LoanFormState>) };
      }
    } catch {
      // ignore
    }
    return defaultForm();
  });

  // 新建模式：实时保存草稿，刷新不丢失
  useEffect(() => {
    if (isEdit) return;
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(form));
    } catch {
      // ignore
    }
  }, [form, isEdit]);

  // 编辑模式：加载贷款数据回填
  const { data: existingLoan } = useQuery({
    queryKey: ['loan', 'edit', id],
    queryFn: async () => (await loanApi.get(id!)).data as Loan,
    enabled: isEdit,
  });

  const [initializedId, setInitializedId] = useState<string | null>(null);
  useEffect(() => {
    if (existingLoan && initializedId !== existingLoan.id) {
      setForm({
        name: existingLoan.name,
        principal: existingLoan.principal,
        annualRate: existingLoan.annualRate,
        termMonths: String(existingLoan.termMonths),
        repaymentDay: String(existingLoan.repaymentDay),
        method: existingLoan.repaymentMethod,
        startDate: existingLoan.startDate.slice(0, 10),
        note: existingLoan.note ?? '',
        repaymentCardNo: existingLoan.repaymentCardNo ?? '',
        borrowerName: existingLoan.borrowerName ?? '',
      });
      setInitializedId(existingLoan.id);
    }
  }, [existingLoan, initializedId]);

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const isCustom = form.method === 'custom';
  // 编辑非自定义贷款：基础信息只读，还款方式只能保持当前或切到自定义
  const isEditNonCustom = isEdit && !isCustom;

  /**
   * 重新平衡「最后一期还本」默认标记：
   * - 最新普通期（dueDate 最大）：未被手动填写时持有默认值 → 本金 = 贷款金额（跟随本金字段）
   * - 其余期：曾被自动填充的还原为空（提交时按非最后一期填 0）；手动填写过的保留
   */
  const rebalanceLastPrincipal = (rows: PlanRow[]): PlanRow[] => {
    let lastIdx = -1;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].kind !== 'period') continue;
      if (lastIdx === -1 || rows[i].dueDate >= rows[lastIdx].dueDate) lastIdx = i;
    }
    if (lastIdx === -1) return rows;
    return rows.map((r, i) => {
      if (i === lastIdx) {
        if (r.autoPrincipal === undefined && r.principal === '') {
          return { ...r, principal: form.principal, autoPrincipal: true };
        }
        return r;
      }
      if (r.autoPrincipal) return { ...r, principal: '', autoPrincipal: false };
      return r;
    });
  };

  // ===== 自定义计划行（仅新建自定义贷款）：默认最后一期还本，可编辑/增删 =====
  const [planRows, setPlanRows] = useState<PlanRow[]>([]);
  const [planExpanded, setPlanExpanded] = useState(false);
  const [planTouched, setPlanTouched] = useState(false);

  // 本金字段变化 → 默认还本的持有行跟随更新（仅自动标记行，手动填写过的不动）
  useEffect(() => {
    if (isEdit || !isCustom) return;
    setPlanRows((rows) =>
      rows.some((r) => r.autoPrincipal === true)
        ? rows.map((r) => (r.autoPrincipal ? { ...r, principal: form.principal } : r))
        : rows,
    );
  }, [form.principal, isCustom, isEdit]);
  // 计划行草稿（刷新不丢）
  const PLAN_DRAFT_KEY = 'loanForm:planDraft';
  useEffect(() => {
    if (isEdit || !isCustom || planRows.length === 0) return;
    try {
      localStorage.setItem(PLAN_DRAFT_KEY, JSON.stringify({ rows: planRows, termMonths: form.termMonths }));
    } catch {
      // ignore
    }
  }, [planRows, form.termMonths, isEdit, isCustom]);
  // 草稿恢复：期数一致才恢复（否则按新参数重算默认）
  useEffect(() => {
    if (isEdit || !isCustom) return;
    try {
      const raw = localStorage.getItem(PLAN_DRAFT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { rows: PlanRow[]; termMonths: string };
        if (parsed.rows?.length && parsed.termMonths === form.termMonths) {
          setPlanRows(parsed.rows);
          setPlanTouched(true);
          return;
        }
      }
    } catch {
      // ignore
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 期数/开始日期/还款日变化 → 未手动编辑过时重算默认行（最后一期还本）
  useEffect(() => {
    if (isEdit || !isCustom || planTouched) return;
    const n = Number(form.termMonths);
    if (!n || n < 1 || n > 360) return;
    const rows: PlanRow[] = Array.from({ length: n }, (_, i) => ({
      kind: 'period',
      dueDate: dueDateOf(form.startDate, i + 1, Number(form.repaymentDay)),
      principal: '',
      interest: '',
    }));
    setPlanRows(rebalanceLastPrincipal(rows));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.termMonths, form.startDate, form.repaymentDay, isCustom, isEdit, planTouched]);

  // 期数字段变化 → 预览普通期行数收敛到期数（保留提前还款与已填内容；
  // 添加/删除计划会同步期数，此处以当前普通期行数为基准避免重复叠加）
  const lastTermRef = useRef(form.termMonths);
  useEffect(() => {
    if (isEdit || !isCustom || !planTouched) { lastTermRef.current = form.termMonths; return; }
    const prev = lastTermRef.current;
    lastTermRef.current = form.termMonths;
    if (prev === form.termMonths) return;
    const after = Number(form.termMonths);
    if (!after || after < 1 || after > 360) return;
    setPlanRows((rows) => {
      const periodRows = rows.filter((r) => r.kind === 'period');
      const prepayRows = rows.filter((r) => r.kind === 'prepay');
      const periodCount = periodRows.length;
      let newPeriods: PlanRow[];
      if (after > periodCount) {
        // 增期：在末尾补普通期（沿用相邻两期的月度步进）
        const last = periodRows[periodRows.length - 1];
        const step = periodRows.length >= 2 ? monthShift(periodRows[periodRows.length - 2].dueDate, last?.dueDate ?? form.startDate) : 1;
        const baseDate = last?.dueDate ?? form.startDate;
        newPeriods = [...periodRows, ...Array.from({ length: after - periodCount }, (_, k) => ({
          kind: 'period' as const,
          dueDate: dueDateOf(baseDate, step * (k + 1), Number(form.repaymentDay)),
          principal: '',
          interest: '',
        }))];
      } else {
        // 减期：从末尾去掉普通期
        newPeriods = periodRows.slice(0, after);
      }
      // 按日期混排（提前还款插回正确位置）
      return rebalanceLastPrincipal([...newPeriods, ...prepayRows].sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0)));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.termMonths]);

  /** 计算两个 YYYY-MM-DD 之间相隔的月数（步进用） */
  function monthShift(fromD: string, toD: string): number {
    const [fy, fm] = fromD.split('-').map(Number);
    const [ty, tm] = toD.split('-').map(Number);
    return (ty - fy) * 12 + (tm - fm) || 1;
  }

  const setPlanRow = (idx: number, patch: Partial<PlanRow>) =>
    setPlanRows((prev) => prev.map((x, j) => (j === idx ? { ...x, ...patch } : x)));
  // 「添加计划」：弹窗输入日期/本金/利息，按日期插入到正确位置（不追加到末尾）
  const [addPlanVisible, setAddPlanVisible] = useState(false);
  const [addPlanDate, setAddPlanDate] = useState(formatDate(new Date()));
  const [addPlanPrincipal, setAddPlanPrincipal] = useState('');
  const [addPlanInterest, setAddPlanInterest] = useState('');
  const openAddPlan = () => {
    setAddPlanDate(formatDate(new Date()));
    setAddPlanPrincipal('');
    setAddPlanInterest('');
    setAddPlanVisible(true);
  };
  const confirmAddPlan = () => {
    if (!addPlanDate) {
      Toast.show({ content: '请选择日期' });
      return;
    }
    setPlanTouched(true);
    setPlanRows((prev) => {
      // 创建自定义贷款：添加的是普通期（第N期）正常计划，而非提前还款
      const row: PlanRow = { kind: 'period', dueDate: addPlanDate, principal: addPlanPrincipal, interest: addPlanInterest };
      const idx = prev.findIndex((x) => x.dueDate > addPlanDate);
      const next = idx === -1 ? [...prev, row] : [...prev.slice(0, idx), row, ...prev.slice(idx)];
      return rebalanceLastPrincipal(next);
    });
    // 期数字字段自动同步为实际普通期行数（创建自定义贷款）
    if (!isEdit && isCustom) {
      set('termMonths', String(planRows.filter((r) => r.kind === 'period').length + 1));
    }
    setAddPlanVisible(false);
  };

  // 删除预览行：普通期删除时期数字字段同步（提前还款不计入期数）
  const removePlanRow = (idx: number) => {
    setPlanTouched(true);
    const isPeriod = planRows[idx]?.kind === 'period';
    setPlanRows((prev) => rebalanceLastPrincipal(prev.filter((_, j) => j !== idx)));
    if (!isEdit && isCustom && isPeriod) {
      const n = planRows.filter((r) => r.kind === 'period').length - 1;
      if (n >= 1) set('termMonths', String(n));
    }
  };

  /** 功能2：利息失焦 → 存在其他为 0 的普通期利息 → 弹窗确认批量填入 */
  const [interestSyncModal, setInterestSyncModal] = useState<{ value: string; targets: number[] } | null>(null);
  const handleInterestBlur = (idx: number) => {
    if (isEdit || !isCustom) return;
    const value = planRows[idx]?.interest?.trim();
    const amount = Number(value);
    if (!(amount > 0)) return;
    const targets: number[] = [];
    planRows.forEach((r, j) => {
      if (j === idx || r.kind !== 'period') return;
      if (!r.interest || Number(r.interest) === 0) targets.push(j);
    });
    if (targets.length === 0) return;
    setInterestSyncModal({ value: value!, targets });
  };
  const confirmInterestSync = () => {
    const m = interestSyncModal;
    if (!m) return;
    const { value, targets } = m;
    setPlanTouched(true);
    setPlanRows((prev) => prev.map((r, j) => (targets.includes(j) ? { ...r, interest: value } : r)));
    setInterestSyncModal(null);
  };

  const methodOptions = useMemo(() => {
    if (isEdit && isCustom) return METHODS.filter((m) => m.value === 'custom');
    if (isEdit && !isCustom) {
      return METHODS.filter((m) => m.value === form.method || m.value === 'custom');
    }
    return METHODS;
  }, [isEdit, isCustom, form.method]);

  const plan = useMemo(() => {
    const principal = Number(form.principal);
    const annualRate = Number(form.annualRate);
    const termMonths = Number(form.termMonths);
    if (!principal || !termMonths) return null;
    // 自定义也按等额本息规则生成到期日（金额创建后填写，预览不显示假金额）
    const method = form.method === 'custom' ? 'equal_installment' : form.method;
    return calcPlan({
      principal,
      annualRate,
      termMonths,
      repaymentDay: Number(form.repaymentDay),
      startDate: form.startDate,
      method,
    });
  }, [form.principal, form.annualRate, form.termMonths, form.repaymentDay, form.startDate, form.method]);

  const totalRepay = plan?.reduce((s, p) => s + p.total, 0) ?? 0;
  const totalInterest = plan?.reduce((s, p) => s + p.interest, 0) ?? 0;

  const onSubmit = async () => {
    // 手动必填校验
    if (!form.name.trim()) {
      Toast.show({ content: '请输入贷款名称' });
      return;
    }
    if (!form.principal || Number(form.principal) < 0) {
      Toast.show({ content: '请输入本金' });
      return;
    }
    if (!form.annualRate || Number(form.annualRate) < 0) {
      Toast.show({ content: '请输入年利率' });
      return;
    }
    if (!form.termMonths || Number(form.termMonths) <= 0) {
      Toast.show({ content: '请输入期数' });
      return;
    }
    if (!form.startDate) {
      Toast.show({ content: '请选择开始日期' });
      return;
    }

    try {
      const payload: Record<string, unknown> = {
        name: form.name,
        repaymentMethod: form.method,
        note: form.note || undefined,
        borrowerName: form.borrowerName.trim() || undefined,
        repaymentCardNo: form.repaymentCardNo.trim() || undefined,
      };
      // 新建或编辑自定义贷款时带基础字段；编辑非自定义（未切到自定义）不带，
      // 否则后端会因「非自定义基础信息不可改」直接拒绝。
      if (!isEdit || isCustom) {
        payload.principal = Number(form.principal);
        payload.annualRate = Number(form.annualRate);
        payload.startDate = form.startDate;
        payload.termMonths = Number(form.termMonths);
        payload.repaymentDay = Number(form.repaymentDay);
      }
      // 新建自定义贷款：提交页面上编辑好的计划（默认最后一期还本）
      if (!isEdit && isCustom && planRows.length > 0) {
        // 普通期中未填金额的行按「最后一期还本」填充：最后一期本金 = 贷款本金，其余期 0
        let lastPeriod: PlanRow | null = null;
        for (const r of planRows) {
          if (r.kind === 'period' && (!lastPeriod || r.dueDate >= lastPeriod.dueDate)) lastPeriod = r;
        }
        payload.customPeriods = planRows.map((r) => ({
          kind: r.kind,
          dueDate: r.dueDate,
          principal:
            r.kind === 'prepay'
              ? Number(r.principal || 0)
              : (r.principal ?? '').trim()
                ? Number(r.principal)
                : r === lastPeriod ? Number(form.principal) : 0,
          interest: Number(r.interest || 0),
        }));
      }
      if (isEdit) {
        await loanApi.update(id!, payload);
      } else {
        await loanApi.create({ ...payload, ledgerId });
        // 创建成功后清除草稿
        try {
          localStorage.removeItem(DRAFT_KEY);
          localStorage.removeItem(PLAN_DRAFT_KEY);
        } catch {
          // ignore
        }
      }
      Toast.show({ content: isEdit ? '已保存' : '已创建' });
      invalidateFinancialData(queryClient);
      navigate(-1);
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '保存失败' });
    }
  };

  const fieldStyle = { display: 'flex', alignItems: 'center', marginBottom: 16 } as const;
  const labelStyle = { width: 72, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0, lineHeight: '25.5px' } as const;
  const inputWrapStyle = { flex: 1 } as const;
  const unitStyle = { fontSize: 13, color: 'var(--text-muted)', flexShrink: 0 } as const;

  return (
    <div className="page" style={{ background: 'var(--card)' }}>
      <NavBar onBack={() => navigate(-1)}>{isEdit ? '编辑贷款' : '添加贷款'}</NavBar>

      <div style={{ padding: 16 }}>
        <div style={fieldStyle}>
          <div style={labelStyle}>贷款名称 <span style={{ color: 'var(--expense)' }}>*</span></div>
          <div style={inputWrapStyle}>
            <Input placeholder="如：房贷" value={form.name} onChange={(v) => set('name', v)} clearable onlyShowClearWhenFocus={false} />
          </div>
        </div>

        <div style={fieldStyle}>
          <div style={labelStyle}>本金 <span style={{ color: 'var(--expense)' }}>*</span></div>
          <div style={{ ...inputWrapStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Input type="number" placeholder="如：100000" value={form.principal} onChange={(v) => set('principal', v)} disabled={isEditNonCustom} clearable={!isEditNonCustom} onlyShowClearWhenFocus={false} style={{ flex: 1 }} />
            <span style={unitStyle}>元</span>
          </div>
        </div>

        <div style={fieldStyle}>
          <div style={labelStyle}>年利率 <span style={{ color: 'var(--expense)' }}>*</span></div>
          <div style={{ ...inputWrapStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Input type="number" placeholder="如：4.9" value={form.annualRate} onChange={(v) => set('annualRate', v)} disabled={isEditNonCustom} clearable={!isEditNonCustom} onlyShowClearWhenFocus={false} style={{ flex: 1 }} />
            <span style={unitStyle}>%</span>
          </div>
        </div>

        <div style={fieldStyle}>
          <div style={labelStyle}>期数 <span style={{ color: 'var(--expense)' }}>*</span></div>
          <div style={{ ...inputWrapStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Input type="number" placeholder="如：12" value={form.termMonths} onChange={(v) => set('termMonths', v)} disabled={isEditNonCustom} clearable={!isEditNonCustom} onlyShowClearWhenFocus={false} style={{ flex: 1 }} />
            <span style={unitStyle}>月</span>
          </div>
        </div>

        <div style={fieldStyle}>
          <div style={labelStyle}>每月还款日</div>
          <div style={inputWrapStyle}>
            <PopupChoice
              title="每月还款日"
              value={form.repaymentDay}
              options={undefined}
              groups={[
                { label: '上旬', options: Array.from({ length: 10 }, (_, i) => ({ label: `${i + 1}号`, value: String(i + 1) })) },
                { label: '中旬', options: Array.from({ length: 10 }, (_, i) => ({ label: `${i + 11}号`, value: String(i + 11) })) },
                { label: '下旬', options: Array.from({ length: 8 }, (_, i) => ({ label: `${i + 21}号`, value: String(i + 21) })) },
              ]}
              onChange={(v) => set('repaymentDay', v)}
              disabled={isEditNonCustom}
              maxWidth="90vw"
            />
          </div>
        </div>

        <div style={fieldStyle}>
          <div style={labelStyle}>开始日期 <span style={{ color: 'var(--expense)' }}>*</span></div>
          <div style={inputWrapStyle}>
            <DatePicker
              value={new Date(form.startDate)}
              onConfirm={(v) => v && set('startDate', formatDate(v))}
            >
              {(value, actions) => (
                <div onClick={() => !isEditNonCustom && actions.open()} style={{ background: 'var(--fill)', borderRadius: 8, padding: '10px 12px', opacity: isEditNonCustom ? 0.6 : 1 }}>
                  {value ? formatDate(value) : '选择日期'}
                </div>
              )}
            </DatePicker>
          </div>
        </div>

        <div style={fieldStyle}>
          <div style={labelStyle}>还款方式</div>
          <div style={inputWrapStyle}>
            <div style={{ display: 'flex', gap: 8 }}>
              {methodOptions.map((m) => (
                <div
                  key={m.value}
                  onClick={() => { if (!(isEdit && isCustom)) set('method', m.value); }}
                  style={{
                    flex: 1,
                    textAlign: 'center',
                    padding: '10px 0',
                    borderRadius: 8,
                    background: form.method === m.value ? 'var(--primary)' : 'var(--fill)',
                    color: form.method === m.value ? '#fff' : 'var(--text-secondary)',
                    fontWeight: form.method === m.value ? 600 : 400,
                    cursor: isEdit && isCustom ? 'not-allowed' : 'pointer',
                    opacity: isEdit && isCustom ? 0.55 : 1,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {m.label}
                </div>
              ))}
            </div>
          </div>
        </div>

        {isEdit && isCustom && (
          <div className="text-secondary" style={{ fontSize: 12, marginBottom: 8, marginLeft: 72 }}>
            自定义贷款不支持改为其他还款方式
          </div>
        )}
        {isCustom && !isEdit && (
          <div className="text-secondary" style={{ fontSize: 12, marginBottom: 8, marginLeft: 72 }}>
            默认最后一期还本，可直接编辑每期本金/利息，或点「添加计划」增加一期计划
          </div>
        )}

        <div style={fieldStyle}>
          <div style={labelStyle}>备注</div>
          <div style={inputWrapStyle}>
            <Input placeholder="可选" maxLength={191} value={form.note} onChange={(v) => set('note', v)} clearable onlyShowClearWhenFocus={false} />
          </div>
        </div>

        <div style={fieldStyle}>
          <div style={labelStyle}>贷款人</div>
          <div style={inputWrapStyle}>
            <Input placeholder="选填" maxLength={64} value={form.borrowerName} onChange={(v) => set('borrowerName', v)} clearable onlyShowClearWhenFocus={false} />
          </div>
        </div>

        <div style={fieldStyle}>
          <div style={labelStyle}>还款卡号</div>
          <div style={inputWrapStyle}>
            <Input placeholder="选填" maxLength={39} value={formatCardNo(form.repaymentCardNo)} onChange={(v) => set('repaymentCardNo', unformatCardNo(v))} clearable onlyShowClearWhenFocus={false} />
          </div>
        </div>

        <Button block type="submit" color="primary" size="large" onClick={onSubmit} style={{ marginTop: 8 }}>
          {isEdit ? '保存' : '创建'}
        </Button>

        {/* 自定义新建：可编辑计划（默认最后一期还本），可直接添加计划行 */}
        {!isEdit && isCustom && planRows.length > 0 && (
          <div style={{ background: 'var(--fill)', borderRadius: 12, padding: 16, marginTop: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span className="text-secondary" style={{ fontSize: 12 }}>
                还款计划（{planRows.filter((r) => r.kind === 'period').length} 期
                {planRows.some((r) => r.kind === 'prepay') ? ` + ${planRows.filter((r) => r.kind === 'prepay').length} 笔额外` : ''}）
              </span>
              <Button size="mini" color="primary" fill="outline" onClick={openAddPlan}>添加计划</Button>
            </div>
            {(planExpanded ? planRows : planRows.slice(0, 8)).map((p, i) => (
              <div key={i} style={{ marginBottom: 8 }}>
                <div style={{ borderRadius: 6, padding: '4px 6px', background: p.kind === 'prepay' ? '#f9f0ff' : undefined }}>
                  {/* 第一行：期号/标签 + 日期（+删除） */}
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span style={{ width: 64, fontSize: 13, color: p.kind === 'prepay' ? 'var(--purple)' : 'var(--text-secondary)', flexShrink: 0 }}>
                      {p.kind === 'prepay' ? '提前还款' : `第${planRows.slice(0, i + 1).filter((x) => x.kind === 'period').length}期`}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <DatePicker
                        value={p.dueDate ? new Date(p.dueDate) : new Date()}
                        onConfirm={(v) => {
                          const d = formatDate(v);
                          setPlanRow(i, { dueDate: d });
                          setPlanTouched(true);
                        }}
                      >
                        {(_v, actions) => (
                          <div onClick={() => actions.open()} style={{ background: 'var(--card)', borderRadius: 6, padding: '6px 8px', fontSize: 13, textAlign: 'center' }}>
                            {p.dueDate || '日期'}
                          </div>
                        )}
                      </DatePicker>
                    </div>
                    <span
                      onClick={() => { setPlanTouched(true); removePlanRow(i); }}
                      style={{ fontSize: 16, color: 'var(--expense)', flexShrink: 0, padding: '0 2px', lineHeight: 1, cursor: 'pointer' }}
                    >
                      ×
                    </span>
                  </div>
                  {/* 第二行：本金+利息同一行，左缘对齐日期输入框（与第一行错位） */}
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4, paddingLeft: 70 }}>
                    <span style={{ width: 32, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0 }}>本金</span>
                    <Input
                      type="number"
                      placeholder="0"
                      value={p.principal}
                      onChange={(v) => { setPlanRow(i, { principal: v, autoPrincipal: false }); setPlanTouched(true); }}
                      clearable
                      style={{ flex: 1, minWidth: 0, background: 'var(--card)', borderRadius: 6, padding: '6px 8px', '--font-size': '13px' }}
                    />
                    <span style={{ width: 32, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0 }}>利息</span>
                    <Input
                      type="number"
                      placeholder="0"
                      value={p.interest}
                      onChange={(v) => { setPlanRow(i, { interest: v }); setPlanTouched(true); }}
                      onBlur={() => handleInterestBlur(i)}
                      clearable
                      style={{ flex: 1, minWidth: 0, background: 'var(--card)', borderRadius: 6, padding: '6px 8px', '--font-size': '13px' }}
                    />
                  </div>
                </div>
              </div>
            ))}
            {planRows.length > 8 && (
              <div
                onClick={() => setPlanExpanded((v) => !v)}
                style={{ textAlign: 'center', fontSize: 13, color: 'var(--primary)', padding: '8px 0', cursor: 'pointer' }}
              >
                {planExpanded ? '收起' : `显示更多（共 ${planRows.length} 条）`}
              </div>
            )}
          </div>
        )}

        {/* 普通模式：等额本息等计划预览 */}
        {plan && !isCustom && (
          <div style={{ background: 'var(--fill)', borderRadius: 12, padding: 16, marginTop: 16 }}>
            <div className="text-secondary" style={{ fontSize: 12, marginBottom: 8 }}>
              还款计划预览
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
              <div>
                <div className="text-secondary" style={{ fontSize: 12 }}>还款总额</div>
                <div style={{ fontSize: 20, fontWeight: 700 }}>¥{formatMoney(totalRepay)}</div>
              </div>
              <div>
                <div className="text-secondary" style={{ fontSize: 12 }}>总利息</div>
                <div style={{ fontSize: 20, fontWeight: 700, color: '#faad14' }}>¥{formatMoney(totalInterest)}</div>
              </div>
            </div>
            <div style={{ maxHeight: 360, overflowY: 'auto' }}>
              {plan.map((p, i) => (
                <div key={i} style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                    <span>第{i + 1}期</span>
                    <span className="text-secondary">{p.dueDate}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginTop: 2, color: 'var(--text-secondary)' }}>
                    <span style={{ whiteSpace: 'nowrap' }}>本金 ¥{formatMoney(p.principal)}</span>
                    <span style={{ whiteSpace: 'nowrap' }}>利息 ¥{formatMoney(p.interest)}</span>
                    <span style={{ fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap' }}>¥{formatMoney(p.total)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 添加计划弹窗：输入日期/本金/利息，按日期插入到正确位置 */}
        <Modal
          visible={addPlanVisible}
          onClose={() => setAddPlanVisible(false)}
          title="添加计划"
          content={
            <div style={{ paddingTop: 8 }}>
              <div className="text-secondary" style={{ fontSize: 12, marginBottom: 4 }}>日期</div>
              <DatePicker
                value={new Date(addPlanDate)}
                onConfirm={(v) => v && setAddPlanDate(formatDate(v))}
              >
                {(_value, actions) => (
                  <div onClick={() => actions.open()} style={{ background: 'var(--fill)', borderRadius: 6, padding: '8px 10px', fontSize: 14 }}>
                    {addPlanDate || '选择日期'}
                  </div>
                )}
              </DatePicker>
              <div className="text-secondary" style={{ fontSize: 12, marginBottom: 4, marginTop: 10 }}>本金（元）</div>
              <Input type="number" placeholder="如：5000" value={addPlanPrincipal} onChange={setAddPlanPrincipal} clearable onlyShowClearWhenFocus={false} />
              <div className="text-secondary" style={{ fontSize: 12, marginBottom: 4, marginTop: 10 }}>利息（元）</div>
              <Input type="number" placeholder="如：100" value={addPlanInterest} onChange={setAddPlanInterest} clearable onlyShowClearWhenFocus={false} />
            </div>
          }
          actions={[
            { key: 'cancel', text: '取消', onClick: () => setAddPlanVisible(false) },
            { key: 'ok', text: '添加', primary: true, onClick: confirmAddPlan },
          ]}
        />

        {/* 利息同步弹窗：某期输入利息失焦后，询问是否填入其他为 0 的普通期利息 */}
        <Modal
          visible={!!interestSyncModal}
          onClose={() => setInterestSyncModal(null)}
          title="同步利息"
          content={
            <div style={{ paddingTop: 8, fontSize: 14, lineHeight: 1.6 }}>
              {interestSyncModal
                ? `检测到还有 ${interestSyncModal.targets.length} 期利息为 0，是否将利息 ¥${interestSyncModal.value} 自动填入这些期？`
                : ''}
            </div>
          }
          actions={[
            { key: 'cancel2', text: '取消', onClick: () => setInterestSyncModal(null) },
            { key: 'ok2', text: '自动填入', primary: true, onClick: confirmInterestSync },
          ]}
        />
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Checkbox, DatePicker, Input, Modal, NavBar, Toast } from 'antd-mobile';
import PopupChoice from '../components/PopupChoice';
import ChoiceButtons from '../components/ChoiceButtons';
import { expensePlanApi } from '../api/expense';
import { categoryApi } from '../api/category';
import { invalidateFinancialData } from '../lib/invalidate';
import { formatCardNo, formatDate, formatMoney, unformatCardNo } from '../lib/format';
import type { Category, ExpensePlan } from '../types';

const FREQUENCIES = [
  { label: '月付', value: 'month' },
  { label: '季付', value: 'quarter' },
  { label: '年付', value: 'year' },
];
const UNIT_MONTHS: Record<string, number> = { month: 1, quarter: 3, year: 12 };

/** 与后端 periodDueDate 一致的到期日（首期 = 开始日；UTC 推进） */
function dueDateOfUnit(startDate: string, monthOffset: number, day: number): string {
  const [y, m] = startDate.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + monthOffset, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const actualDay = Math.min(day, lastDay);
  const d = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), actualDay));
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${d.getUTCFullYear()}-${mm}-${dd}`;
}

function periodDueDateOf(startDate: string, frequency: string, day: number, periodNo: number): string {
  if (periodNo <= 1) return startDate.slice(0, 10);
  return dueDateOfUnit(startDate, (periodNo - 1) * (UNIT_MONTHS[frequency] ?? 1), day);
}

interface ExpenseFormState {
  name: string;
  categoryId: string;
  periodAmount: string;
  termCount: string;
  unlimited: boolean;
  frequency: string;
  day: string;
  startDate: string;
  note: string;
  payeeName: string;
  repaymentCardNo: string;
}

export default function ExpensePlanForm() {
  const { id, ledgerId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const isEdit = !!id;
  const ledgerIdFinal = ledgerId ?? '';

  const DRAFT_KEY = 'expenseForm:draft';
  const todayNum = String(new Date().getDate());

  const defaultForm = (): ExpenseFormState => ({
    name: '',
    categoryId: '',
    periodAmount: '',
    termCount: '',
    unlimited: false,
    frequency: 'month',
    day: todayNum,
    startDate: formatDate(new Date()),
    note: '',
    payeeName: '',
    repaymentCardNo: '',
  });

  const [form, setForm] = useState<ExpenseFormState>(() => {
    if (isEdit) return defaultForm();
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        return { ...defaultForm(), ...(JSON.parse(raw) as Partial<ExpenseFormState>) };
      }
    } catch {
      // ignore
    }
    return defaultForm();
  });

  // 新建模式：实时保存草稿
  useEffect(() => {
    if (isEdit) return;
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(form));
    } catch {
      // ignore
    }
  }, [form, isEdit]);

  // 编辑模式：回填时记录计划所属账本（先声明，供下方取类别使用）
  const [editLedgerId, setEditLedgerId] = useState<string | null>(null);

  // 账本支出类别（必选；编辑模式先拿到计划的 ledgerId 再取类别）
  const categoriesLedgerId =
    (isEdit ? editLedgerId : ledgerIdFinal) ?? ledgerIdFinal;
  const { data: categories = [] } = useQuery({
    queryKey: ['categories', categoriesLedgerId],
    queryFn: async () => (await categoryApi.list(categoriesLedgerId)).data as Category[],
    enabled: !!categoriesLedgerId,
  });
  const expenseCategories = categories.filter((c) => c.type === 'expense');

  // 编辑模式：回填
  const planIdForQuery = id ?? '';
  const { data: existingPlan } = useQuery({
    queryKey: ['expense-plan', 'edit', id],
    queryFn: async () => (await expensePlanApi.get(planIdForQuery)).data as ExpensePlan,
    enabled: isEdit,
  });
  useEffect(() => {
    if (existingPlan && editLedgerId !== existingPlan.ledgerId) {
      setForm({
        name: existingPlan.name,
        categoryId: existingPlan.categoryId,
        periodAmount: String(existingPlan.periodAmount),
        termCount: String(existingPlan.termCount),
        unlimited: existingPlan.termCount === 0,
        frequency: existingPlan.frequency,
        day: String(existingPlan.day),
        startDate: existingPlan.startDate.slice(0, 10),
        note: existingPlan.note ?? '',
        payeeName: existingPlan.payeeName ?? '',
        repaymentCardNo: existingPlan.repaymentCardNo ?? '',
      });
      setEditLedgerId(existingPlan.ledgerId);
    }
  }, [existingPlan, editLedgerId]);

  // 逐期编辑行（预览区可编辑）：日期 + 金额
  const [planRows, setPlanRows] = useState<{ dueDate: string; amount: string }[]>([]);
  const [planExpanded, setPlanExpanded] = useState(false);
  const [planTouched, setPlanTouched] = useState(false);
  const PLAN_DRAFT_KEY = 'expenseForm:planDraft';

  // 默认行跟随 周期/期数/扣款日/开始日期/金额 重算（未手动编辑过时）
  useEffect(() => {
    if (isEdit || planTouched) return;
    const amount = Number(form.periodAmount);
    const total = form.unlimited ? 120 : Number(form.termCount);
    if (!form.startDate || !amount || (form.unlimited ? false : !total)) {
      setPlanRows([]);
      return;
    }
    const rows = Array.from({ length: total }, (_, i) => ({
      dueDate: periodDueDateOf(form.startDate, form.frequency, Number(form.day) || 1, i + 1),
      amount: '',
    }));
    setPlanRows(rows);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.startDate, form.periodAmount, form.termCount, form.unlimited, form.frequency, form.day, planTouched, isEdit]);

  // 期数字段变化 → 预览行数收敛到期数（保留已填内容；添加/删除计划会同步期数，此处不重复增删）
  const lastTermRef = useRef(form.termCount);
  useEffect(() => {
    if (isEdit || form.unlimited) { lastTermRef.current = form.termCount; return; }
    const prev = lastTermRef.current;
    lastTermRef.current = form.termCount;
    if (prev === form.termCount || !planTouched) return;
    const after = Number(form.termCount);
    if (!after || after < 1) return;
    // 以当前实际行数为基准增删，避免与「添加计划」插入的行重复叠加
    setPlanRows((rows) => {
      const count = rows.length;
      if (after > count) {
        // 增期：沿用最后一期的日期步进
        const step = UNIT_MONTHS[form.frequency] ?? 1;
        return [...rows, ...Array.from({ length: after - count }, (_, k) => ({
          dueDate: dueDateOfUnit(rows[rows.length - 1]?.dueDate ?? form.startDate, step * (k + 1), Number(form.day) || 1),
          amount: '',
        }))];
      }
      return rows.slice(0, after);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.termCount]);

  // 逐期草稿（刷新不丢）：期数一致才恢复
  useEffect(() => {
    if (isEdit) return;
    try {
      const raw = localStorage.getItem(PLAN_DRAFT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { rows: { dueDate: string; amount: string }[]; termCount: string };
        if (parsed.rows?.length && parsed.termCount === form.termCount) {
          setPlanRows(parsed.rows);
          setPlanTouched(true);
          // 自愈旧草稿：期数与实际预览行数不一致时，纠正期数
          if (!form.unlimited && parsed.rows.length !== Number(form.termCount)) {
            setForm((f) => ({ ...f, termCount: String(parsed.rows.length) }));
          }
        }
      }
    } catch {
      // ignore
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (isEdit || planRows.length === 0) return;
    try {
      localStorage.setItem(PLAN_DRAFT_KEY, JSON.stringify({ rows: planRows, termCount: form.termCount }));
    } catch {
      // ignore
    }
  }, [planRows, form.termCount, isEdit]);

  const set = (k: keyof ExpenseFormState, v: string | boolean) =>
    setForm((f) => ({ ...f, [k]: v }));

  const setPlanRow = (idx: number, patch: Partial<{ dueDate: string; amount: string }>) => {
    setPlanTouched(true);
    setPlanRows((prev) => prev.map((x, j) => (j === idx ? { ...x, ...patch } : x)));
  };
  // 「添加计划」：弹窗输入日期/金额，按日期插入到正确位置（不追加到末尾）
  const [addPlanVisible, setAddPlanVisible] = useState(false);
  const [addPlanDate, setAddPlanDate] = useState(formatDate(new Date()));
  const [addPlanAmount, setAddPlanAmount] = useState('');
  const openAddPlan = () => {
    setAddPlanDate(formatDate(new Date()));
    setAddPlanAmount('');
    setAddPlanVisible(true);
  };
  const confirmAddPlan = () => {
    if (!addPlanDate) {
      Toast.show({ content: '请选择日期' });
      return;
    }
    setPlanTouched(true);
    setPlanRows((prev) => {
      const row = { dueDate: addPlanDate, amount: addPlanAmount };
      const idx = prev.findIndex((x) => x.dueDate > addPlanDate);
      if (idx === -1) return [...prev, row];
      return [...prev.slice(0, idx), row, ...prev.slice(idx)];
    });
    // 期数字段自动同步为实际预览行数（不限模式除外）；以当前行数为基准避免叠加
    if (!form.unlimited) set('termCount', String(planRows.length + 1));
    setAddPlanVisible(false);
  };
  // 删除预览行：期数字字段同步为剩余行数
  const removePlanRow = (idx: number) => {
    setPlanTouched(true);
    setPlanRows((prev) => prev.filter((_, j) => j !== idx));
    if (!form.unlimited) {
      const n = planRows.length - 1;
      if (n > 0) set('termCount', String(n));
    }
  };

  const onSubmit = async () => {
    if (!form.name.trim()) {
      Toast.show({ content: '请输入计划名称' });
      return;
    }
    if (!form.categoryId) {
      Toast.show({ content: '请选择支出类别' });
      return;
    }
    const amount = Number(form.periodAmount);
    if (!form.periodAmount || amount < 0) {
      Toast.show({ content: '请输入每期金额' });
      return;
    }
    if (!form.unlimited && (!form.termCount || Number(form.termCount) <= 0)) {
      Toast.show({ content: '请输入期数或勾选不限' });
      return;
    }
    if (!form.startDate) {
      Toast.show({ content: '请选择开始日期' });
      return;
    }
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        categoryId: form.categoryId,
        periodAmount: Number(form.periodAmount),
        termCount: form.unlimited ? 0 : Number(form.termCount),
        frequency: form.frequency,
        day: Number(form.day),
        startDate: form.startDate,
        note: form.note || undefined,
        payeeName: form.payeeName.trim() || undefined,
        repaymentCardNo: form.repaymentCardNo.trim() || undefined,
      };
      // 逐期编辑过：提交每期日期+金额（空金额按每期金额）
      if (!isEdit && planTouched && planRows.length > 0) {
        payload.customPeriods = planRows.map((r) => ({
          dueDate: r.dueDate,
          amount: r.amount === '' ? Number(form.periodAmount) : Number(r.amount),
        }));
      }
      if (isEdit) {
        await expensePlanApi.update(id!, payload);
      } else {
        await expensePlanApi.create({ ...payload, ledgerId: ledgerIdFinal });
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
      <NavBar onBack={() => navigate(-1)}>{isEdit ? '编辑计划' : '添加计划'}</NavBar>

      <div style={{ padding: 16 }}>
        <div style={fieldStyle}>
          <div style={labelStyle}>计划名称 <span style={{ color: 'var(--expense)' }}>*</span></div>
          <div style={inputWrapStyle}>
            <Input placeholder="如：女儿生活费" value={form.name} onChange={(v) => set('name', v)} clearable onlyShowClearWhenFocus={false} />
          </div>
        </div>

        <div style={{ ...fieldStyle, alignItems: 'flex-start' }}>
          <div style={{ ...labelStyle, marginTop: 6 }}>支出类别 <span style={{ color: 'var(--expense)' }}>*</span></div>
          <div style={inputWrapStyle}>
            <ChoiceButtons
              collapsible
              options={expenseCategories.map((c) => ({ label: c.icon ? `${c.icon} ${c.name}` : c.name, value: c.id }))}
              value={form.categoryId}
              onChange={(v) => set('categoryId', String(v))}
            />
          </div>
        </div>

        <div style={fieldStyle}>
          <div style={labelStyle}>每期金额 <span style={{ color: 'var(--expense)' }}>*</span></div>
          <div style={{ ...inputWrapStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Input type="number" placeholder="如：1200" value={form.periodAmount} onChange={(v) => set('periodAmount', v)} clearable onlyShowClearWhenFocus={false} style={{ flex: 1 }} />
            <span style={unitStyle}>元</span>
          </div>
        </div>

        <div style={{ ...fieldStyle, alignItems: 'flex-start' }}>
          <div style={{ ...labelStyle, marginTop: 6 }}>期数 <span style={{ color: 'var(--expense)' }}>*</span></div>
          <div style={inputWrapStyle}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Input
                type="number"
                placeholder="如：12"
                value={form.unlimited ? '' : form.termCount}
                onChange={(v) => set('termCount', v)}
                disabled={form.unlimited}
                clearable
                onlyShowClearWhenFocus={false}
                style={{ flex: 1 }}
              />
              <Checkbox checked={form.unlimited} onChange={(v) => set('unlimited', v)}>
                不限
              </Checkbox>
            </div>
            <div className="text-secondary" style={{ fontSize: 12, marginTop: 4 }}>
              勾选不限后按长期计划生成（120 期），后续可编辑期数
            </div>
          </div>
        </div>

        <div style={fieldStyle}>
          <div style={labelStyle}>周期</div>
          <div style={inputWrapStyle}>
            <div style={{ display: 'flex', gap: 8 }}>
              {FREQUENCIES.map((f) => (
                <div
                  key={f.value}
                  onClick={() => set('frequency', f.value)}
                  style={{
                    flex: 1,
                    textAlign: 'center',
                    padding: '10px 0',
                    borderRadius: 8,
                    background: form.frequency === f.value ? 'var(--primary)' : 'var(--fill)',
                    color: form.frequency === f.value ? '#fff' : 'var(--text-secondary)',
                    fontWeight: form.frequency === f.value ? 600 : 400,
                    cursor: 'pointer',
                  }}
                >
                  {f.label}
                </div>
              ))}
            </div>
            {form.frequency !== 'month' && (
              <div className="text-secondary" style={{ fontSize: 12, marginTop: 4 }}>
                季/年付扣款日默认与开始日同日，可调整
              </div>
            )}
          </div>
        </div>

        <div style={fieldStyle}>
          <div style={labelStyle}>每期扣款日</div>
          <div style={inputWrapStyle}>
            <PopupChoice
              title="每期扣款日"
              value={form.day}
              options={undefined}
              groups={[
                { label: '上旬', options: Array.from({ length: 10 }, (_, i) => ({ label: `${i + 1}号`, value: String(i + 1) })) },
                { label: '中旬', options: Array.from({ length: 10 }, (_, i) => ({ label: `${i + 11}号`, value: String(i + 11) })) },
                { label: '下旬', options: Array.from({ length: 11 }, (_, i) => ({ label: `${i + 21}号`, value: String(i + 21) })) },
              ]}
              onChange={(v) => set('day', v)}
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
                <div onClick={() => actions.open()} style={{ background: 'var(--fill)', borderRadius: 8, padding: '10px 12px' }}>
                  {value ? formatDate(value) : '选择日期'}
                </div>
              )}
            </DatePicker>
          </div>
        </div>

        <div style={fieldStyle}>
          <div style={labelStyle}>备注</div>
          <div style={inputWrapStyle}>
            <Input placeholder="可选" maxLength={191} value={form.note} onChange={(v) => set('note', v)} clearable onlyShowClearWhenFocus={false} />
          </div>
        </div>

        <div style={fieldStyle}>
          <div style={labelStyle}>姓名</div>
          <div style={inputWrapStyle}>
            <Input placeholder="选填" maxLength={64} value={form.payeeName} onChange={(v) => set('payeeName', v)} clearable onlyShowClearWhenFocus={false} />
          </div>
        </div>

        <div style={fieldStyle}>
          <div style={labelStyle}>卡号</div>
          <div style={inputWrapStyle}>
            <Input placeholder="选填" maxLength={39} value={formatCardNo(form.repaymentCardNo)} onChange={(v) => set('repaymentCardNo', unformatCardNo(v))} clearable onlyShowClearWhenFocus={false} />
          </div>
        </div>

        <Button block type="submit" color="success" size="large" onClick={onSubmit} style={{ marginTop: 8 }}>
          {isEdit ? '保存' : '创建'}
        </Button>

        {planRows.length > 0 && (
          <div style={{ background: 'var(--fill)', borderRadius: 12, padding: 16, marginTop: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <div className="text-secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
              计划（共 {form.unlimited ? '不限' : `${form.termCount} 期`}，默认每期 ¥{formatMoney(Number(form.periodAmount))}，可逐期修改）
            </div>
            <Button size="mini" color="primary" fill="outline" onClick={openAddPlan} style={{ flexShrink: 0, marginLeft: 8 }}>添加计划</Button>
          </div>
            {(planExpanded ? planRows : planRows.slice(0, 8)).map((p, i) => (
              <div key={i} style={{ marginBottom: 8 }}>
                <div style={{ borderRadius: 6, padding: '4px 6px' }}>
                  {/* 第一行：期号 + 日期 + 删除 */}
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span style={{ width: 56, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0 }}>第{i + 1}期</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <DatePicker
                        value={p.dueDate ? new Date(p.dueDate) : new Date()}
                        onConfirm={(v) => {
                          const d = formatDate(v);
                          setPlanRow(i, { dueDate: d });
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
                      onClick={() => removePlanRow(i)}
                      style={{ fontSize: 16, color: 'var(--expense)', flexShrink: 0, padding: '0 2px', lineHeight: 1, cursor: 'pointer' }}
                    >
                      ×
                    </span>
                  </div>
                  {/* 第二行：金额，整体右移，与日期输入框左对齐 */}
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4, paddingLeft: 62 }}>
                    <span style={{ width: 56, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0 }}>金额</span>
                    <Input
                      type="number"
                      placeholder={form.periodAmount || '0'}
                      value={p.amount}
                      onChange={(v) => setPlanRow(i, { amount: v })}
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
                {planExpanded ? '收起' : `显示更多（共 ${planRows.length} 期）`}
              </div>
            )}
          </div>
        )}

        {/* 添加计划弹窗：输入日期/金额，按日期插入到正确位置 */}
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
              <div className="text-secondary" style={{ fontSize: 12, marginBottom: 4, marginTop: 10 }}>金额（元）</div>
              <Input type="number" placeholder={form.periodAmount || '如：1200'} value={addPlanAmount} onChange={setAddPlanAmount} clearable onlyShowClearWhenFocus={false} />
            </div>
          }
          actions={[
            { key: 'cancel', text: '取消', onClick: () => setAddPlanVisible(false) },
            { key: 'ok', text: '添加', primary: true, onClick: confirmAddPlan },
          ]}
        />
      </div>
    </div>
  );
}
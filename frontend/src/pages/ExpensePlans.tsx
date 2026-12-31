import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button, Input, NavBar, ProgressBar, Toast } from 'antd-mobile';
import { AddOutline } from 'antd-mobile-icons';
import { expensePlanApi } from '../api/expense';
import { ledgerApi } from '../api/ledger';
import type { ExpensePlan, Ledger } from '../types';
import { formatMoney } from '../lib/format';

const FREQUENCY_LABEL: Record<string, string> = {
  month: '月付',
  quarter: '季付',
  year: '年付',
};

function progress(plan: ExpensePlan) {
  return plan.totalCount > 0
    ? Math.round((plan.paidCount / plan.totalCount) * 100)
    : 0;
}

/** 勾选支出计划的汇总（默认全选统计所有计划） */
function computeTotals(plans: ExpensePlan[]) {
  let totalPlan = 0;
  let totalPaid = 0;
  let totalRemaining = 0;
  for (const p of plans) {
    totalPlan += Number(p.periodAmount) * p.totalCount;
    totalPaid += Number(p.totalPaid ?? 0);
    totalRemaining += Number(p.totalRemaining ?? 0);
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    totalPlan: round(totalPlan),
    totalPaid: round(totalPaid),
    totalRemaining: round(totalRemaining),
  };
}

export default function ExpensePlans() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const pageRef = useRef<HTMLDivElement>(null);

  const { data: plans = [] } = useQuery({
    queryKey: ['expense-plans', id],
    queryFn: async () => (await expensePlanApi.list(id)).data as ExpensePlan[],
  });

  const { data: ledger } = useQuery({
    queryKey: ['ledger', id],
    queryFn: async () => (await ledgerApi.get(id)).data as Ledger,
    enabled: !!id,
  });
  const isViewer = ledger?.role === 'viewer';

  // 勾选统计的计划：默认全选
  const [selected, setSelected] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (selected === null && plans.length > 0) {
      setSelected(new Set(plans.map((p) => p.id)));
    }
  }, [selected, plans]);

  const toggle = (planId: string) => {
    setSelected((prev) => {
      const next = new Set(prev ?? plans.map((p) => p.id));
      if (next.has(planId)) next.delete(planId);
      else next.add(planId);
      return next;
    });
  };
  const selectedSet = selected ?? new Set<string>();

  const sortedPlans = [...plans].sort((a, b) =>
    (b.startDate ?? '').localeCompare(a.startDate ?? ''),
  );

  // 是否显示已结清（已完成/已关闭）的计划：默认隐藏，仅显示进行中
  const [showSettled, setShowSettled] = useState(false);
  // 搜索：统一匹配计划名称 / 卡号 / 每期金额
  const [search, setSearch] = useState('');
  const kw = search.trim().toLowerCase();
  const searchedPlans = useMemo(() => {
    if (!kw) return sortedPlans;
    return sortedPlans.filter((p) => {
      const cardNo = (p.repaymentCardNo ?? '').replace(/\s|-/g, '');
      const haystack = [
        p.name,
        cardNo,
        p.repaymentCardNo ?? '',
        p.payeeName ?? '',
        String(Number(p.periodAmount ?? 0)),
        formatMoney(Number(p.periodAmount ?? 0)),
      ].join(' ').toLowerCase();
      return haystack.includes(kw);
    });
  }, [sortedPlans, kw]);
  const visiblePlans = showSettled ? searchedPlans : searchedPlans.filter((p) => p.status === 'active');

  // 统计基数：搜索时只统计搜索命中的计划（勾选仍可在结果内微调）
  const totals = useMemo(
    () => computeTotals(plans.filter((p) => selectedSet.has(p.id) && (!kw || searchedPlans.some((s) => s.id === p.id)))),
    [plans, selectedSet, kw, searchedPlans],
  );

  return (
    <div className="page" ref={pageRef}>
      <NavBar onBack={() => navigate(-1)} style={{ background: 'var(--card)' }}>
        支出管理
      </NavBar>

      <div style={{ padding: 16 }}>
        {/* 统计栏：计划总额 / 已支出 / 待支出 */}
        <div
          style={{
            background: 'var(--card)',
            borderRadius: 12,
            padding: '12px 0',
            marginBottom: 8,
          }}
        >
          <div style={{ display: 'flex' }}>
            <div style={{ width: '50%', textAlign: 'center' }}>
              <div className="text-secondary" style={{ fontSize: 12 }}>计划总额</div>
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--primary)' }}>
                ¥{formatMoney(totals.totalPlan)}
              </div>
            </div>
            <div style={{ width: '50%', textAlign: 'center' }}>
              <div className="text-secondary" style={{ fontSize: 12 }}>已支出</div>
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--income)' }}>
                ¥{formatMoney(totals.totalPaid)}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', marginTop: 8 }}>
            <div style={{ width: '50%', textAlign: 'center' }}>
              <div className="text-secondary" style={{ fontSize: 12 }}>待支出</div>
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--expense)' }}>
                ¥{formatMoney(totals.totalRemaining)}
              </div>
            </div>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 8,
          }}
        >
          <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            统计 <span style={{ color: 'var(--primary)', fontWeight: 600 }}>{selectedSet.size}</span>/{plans.length} 个计划
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Button size="mini" fill="outline" color={showSettled ? 'primary' : 'default'} onClick={() => setShowSettled((v) => !v)}>
              {showSettled ? '隐藏结清' : '显示结清'}
            </Button>
            <Button size="mini" color="success" style={{ opacity: isViewer ? 0.5 : 1 }} onClick={() => { if (isViewer) { Toast.show({ content: '当前账本为只读' }); return; } navigate(`/ledgers/${id}/expense-plans/new`); }}>
              <AddOutline /> 添加计划
            </Button>
          </div>
        </div>

        {/* 搜索框：统一匹配名称 / 卡号 / 金额 / 姓名（文字居中） */}
        <div style={{ marginBottom: 8 }}>
          <Input
            placeholder="搜索计划（名称 / 卡号 / 金额 / 姓名）"
            value={search}
            onChange={setSearch}
            clearable
            onlyShowClearWhenFocus={false}
            style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, '--text-align': 'center' }}
          />
        </div>

        {visiblePlans.map((plan) => {
          const p = progress(plan);
          const termText = plan.termCount > 0 ? `${plan.termCount} 期` : '不限';
          return (
            <div
              key={plan.id}
              onClick={() => navigate(`/expense-plans/${plan.id}`)}
              style={{
                display: 'flex',
                alignItems: 'center',
                padding: '10px 12px',
                borderRadius: 12,
                background: 'var(--card)',
                cursor: 'pointer',
                marginBottom: 8,
              }}
            >
              <input
                type="checkbox"
                checked={selectedSet.has(plan.id)}
                onChange={() => toggle(plan.id)}
                onClick={(e) => e.stopPropagation()}
                style={{ marginRight: 10, width: 18, height: 18, flexShrink: 0 }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 15, display: 'flex', alignItems: 'center' }}>
                  <span className="truncate" style={{ color: 'var(--text)', whiteSpace: 'nowrap', flex: 1, minWidth: 0 }}>{plan.name}</span>
                  <span style={{ fontSize: 12, color: '#ff8f1f', marginLeft: 8, whiteSpace: 'nowrap', flexShrink: 0 }}>
                    （{plan.startDate?.slice(0, 10)}）
                  </span>
                </div>
                <div className="text-secondary" style={{ fontSize: 12 }}>
                  <span style={{ whiteSpace: 'nowrap' }}>每期 <span style={{ fontWeight: 600, color: 'var(--primary)' }}>¥{formatMoney(Number(plan.periodAmount))}</span></span>
                  {' · '}
                  <span style={{ whiteSpace: 'nowrap' }}>{FREQUENCY_LABEL[plan.frequency]}</span>
                  {' · '}
                  <span style={{ whiteSpace: 'nowrap' }}><span style={{ fontWeight: 600, color: 'var(--primary)' }}>{termText}</span></span>
                </div>
                <div className="text-secondary" style={{ fontSize: 12, marginTop: 2 }}>
                  <span style={{ whiteSpace: 'nowrap' }}>已支出 <span style={{ fontWeight: 600, color: 'var(--income)' }}>¥{formatMoney(plan.totalPaid)}</span></span>
                  {' · '}
                  <span style={{ whiteSpace: 'nowrap' }}>待支出 <span style={{ fontWeight: 600, color: 'var(--expense)' }}>¥{formatMoney(plan.totalRemaining)}</span></span>
                </div>
                <ProgressBar percent={p} style={{ '--track-width': '4px', marginTop: 6 }} />
              </div>
              <span style={{ color: plan.status === 'completed' ? 'var(--income)' : plan.status === 'closed' ? 'var(--text-muted)' : 'var(--primary)' }}>
                {plan.status === 'completed' ? '已完成' : plan.status === 'closed' ? '已关闭' : '进行中'}
              </span>
            </div>
          );
        })}
        {visiblePlans.length === 0 && (
          <div
            style={{
              textAlign: 'center',
              padding: 24,
              color: 'var(--text-muted)',
              borderRadius: 12,
              background: 'var(--card)',
            }}
          >
            {plans.length === 0 ? '点击右上角添加第一个支出计划' : '已隐藏全部已结清计划，点击「显示结清」查看'}
          </div>
        )}
      </div>
    </div>
  );
}
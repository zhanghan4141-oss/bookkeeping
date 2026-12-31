import { useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Button, Input, NavBar, ProgressBar, Toast } from 'antd-mobile';
import MoreActions from '../components/MoreActions';
import { loanApi } from '../api/loan';
import { ledgerApi } from '../api/ledger';
import type { Ledger, Loan } from '../types';
import { formatFileTimestamp, formatMoney } from '../lib/format';

function progress(loan: Loan) {
  const total = loan.repayments.reduce((s, r) => s + Number(r.totalAmount), 0);
  const paid = loan.repayments.reduce((s, r) => s + Number(r.paidAmount), 0);
  return total > 0 ? Math.round((paid / total) * 100) : 0;
}

/** 勾选贷款的汇总（默认全选统计所有贷款） */
function computeTotals(loans: Loan[]) {
  let totalLoan = 0;
  let totalInterest = 0;
  let totalRemainingPrincipal = 0;
  let totalRemainingInterest = 0;
  for (const l of loans) {
    const principal = Number(l.principal ?? 0);
    const remainingPrincipal = Number(l.remainingPrincipal ?? 0);
    const remainingInterest = Number(l.remainingInterest ?? 0);
    const interest = (l.repayments ?? []).reduce((s, r) => s + Number(r.interestAmount), 0);
    totalLoan += principal;
    totalInterest += interest;
    totalRemainingPrincipal += remainingPrincipal;
    totalRemainingInterest += remainingInterest;
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  const totalPaidPrincipal = totalLoan - totalRemainingPrincipal;
  const totalPaidInterest = totalInterest - totalRemainingInterest;
  return {
    totalLoan: round(totalLoan),
    totalInterest: round(totalInterest),
    totalPrincipalAndInterest: round(totalLoan + totalInterest),
    totalRemaining: round(totalRemainingPrincipal + totalRemainingInterest),
    totalRemainingPrincipal: round(totalRemainingPrincipal),
    totalRemainingInterest: round(totalRemainingInterest),
    totalPaidPrincipal: round(totalPaidPrincipal),
    totalPaidInterest: round(totalPaidInterest),
    totalPaidPrincipalAndInterest: round(totalPaidPrincipal + totalPaidInterest),
  };
}

/** 贷款结束日期 = 还款计划（kind=period）最后一项的到期日；自定义/提前还款后以实际计划为准 */
function loanEndDate(loan: Loan): string {
  const periods = (loan.repayments ?? []).filter((r) => r.kind === 'period');
  if (periods.length === 0) return '';
  // 后端已按 dueDate 升序返回 repayments，过滤后仍保持顺序，最后一项即最晚的到期日
  const last = periods[periods.length - 1];
  return last.dueDate.slice(0, 10);
}

/** 排序方式：点击按钮循环切换（short 为按钮文字），选择持久化到 localStorage */
const SORT_STORAGE_KEY = 'bookkeeping-loans-sort';
const SORT_OPTIONS = [
  { short: '起始日 ↑', value: 'startDate_desc', key: 'startDate' },
  { short: '起始日 ↓', value: 'startDate_asc', key: 'startDate' },
  { short: '结束日 ↑', value: 'endDate_desc', key: 'endDate' },
  { short: '结束日 ↓', value: 'endDate_asc', key: 'endDate' },
  { short: '待还本金 ↑', value: 'remainingPrincipal_desc', key: 'remainingPrincipal' },
  { short: '待还本金 ↓', value: 'remainingPrincipal_asc', key: 'remainingPrincipal' },
];

function sortLoans(loans: Loan[], sort: string): Loan[] {
  const endDate = (l: Loan) => loanEndDate(l);
  const remPrincipal = (l: Loan) => Number(l.remainingPrincipal ?? 0);
  const arr = [...loans];
  switch (sort) {
    case 'startDate_asc':
      return arr.sort((a, b) => (a.startDate ?? '').localeCompare(b.startDate ?? ''));
    case 'endDate_asc':
      return arr.sort((a, b) => endDate(a).localeCompare(endDate(b)));
    case 'endDate_desc':
      return arr.sort((a, b) => endDate(b).localeCompare(endDate(a)));
    case 'remainingPrincipal_desc':
      return arr.sort((a, b) => remPrincipal(b) - remPrincipal(a));
    case 'remainingPrincipal_asc':
      return arr.sort((a, b) => remPrincipal(a) - remPrincipal(b));
    default: // startDate_desc：起始日从新到旧
      return arr.sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''));
  }
}

/**
 * 贷款列表页，两种模式：
 * - 单账本管理（/ledgers/:id/loans）：勾选统计 + 添加贷款 + 完整管理。
 * - 多账本只读（/loans?ledgerIds=a,b,c）：从还款页「贷款」入口进入，合并各账本贷款，
 *   标注所属账本；支持勾选统计，隐藏「添加贷款」（编辑仍进贷款详情）。
 */
export default function Loans() {
  const { id = '' } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const pageRef = useRef<HTMLDivElement>(null);

  // 多账本只读模式判定
  const ledgerIdsParam = searchParams.get('ledgerIds');
  const isMulti = !!ledgerIdsParam;
  const ledgerIds = isMulti ? ledgerIdsParam.split(',').filter(Boolean) : id ? [id] : [];

  // 各账本贷款（单账本仍是 ['loans', id] 同一个 key，缓存失效兼容）
  const loansResults = useQueries({
    queries: ledgerIds.map((lid) => ({
      queryKey: ['loans', lid],
      queryFn: async () => (await loanApi.list(lid)).data as Loan[],
    })),
  });

  // 多账本混排时标注所属账本
  const { data: ledgers = [] } = useQuery({
    queryKey: ['ledgers'],
    queryFn: async () => (await ledgerApi.list()).data as Ledger[],
    enabled: isMulti,
  });
  const ledgerNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of ledgers) m.set(l.id, l.name);
    return m;
  }, [ledgers]);

  // 单账本模式：获取当前账本角色，用于禁用「添加贷款」
  const { data: singleLedger } = useQuery({
    queryKey: ['ledger', id],
    queryFn: async () => (await ledgerApi.get(id)).data as Ledger,
    enabled: !!id && !isMulti,
  });
  const isViewer = singleLedger?.role === 'viewer';

  const loans = useMemo(() => {
    if (isMulti) return loansResults.flatMap((r) => r.data ?? []);
    return loansResults[0]?.data ?? [];
  }, [loansResults, isMulti]);

  // 勾选统计的贷款：null 表示默认全选，用户操作后变为显式集合（不持久化）
  const [selected, setSelected] = useState<Set<string> | null>(null);

  const toggle = (loanId: string) => {
    setSelected((prev) => {
      const next = new Set(prev ?? loans.map((l) => l.id));
      if (next.has(loanId)) next.delete(loanId);
      else next.add(loanId);
      return next;
    });
  };
  const selectedSet = selected ?? new Set(loans.map((l) => l.id));

  // 导出勾选贷款汇总（Excel）：走 axios 带 token 拉 blob 再下载。
  const [exporting, setExporting] = useState(false);
  const handleExport = async () => {
    const ids = [...selectedSet];
    if (ids.length === 0) {
      Toast.show({ content: '请先勾选要导出的贷款' });
      return;
    }
    setExporting(true);
    try {
      const res = await loanApi.exportSummary(ids);
      const blob = new Blob([res.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `贷款情况_${formatFileTimestamp(new Date())}.xlsx`;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      Toast.show({ icon: 'success', content: `已导出 ${ids.length} 笔贷款` });
    } catch (err: any) {
      Toast.show({ content: err.response?.data?.message ?? '导出失败' });
    } finally {
      setExporting(false);
    }
  };

  // 排序：点击按钮循环切换，选择持久化到 localStorage（下次进入保持）
  const [sort, setSort] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(SORT_STORAGE_KEY);
      if (saved && SORT_OPTIONS.some((o) => o.value === saved)) return saved;
    } catch {
      // ignore
    }
    return 'startDate_desc';
  });
  const currentSort = SORT_OPTIONS.find((o) => o.value === sort) ?? SORT_OPTIONS[0];
  // 当前按哪个值排序：用于把列表里对应的值高亮为金色
  const activeSortKey = currentSort.key;
  const cycleSort = () => {
    setSort((prev) => {
      const idx = SORT_OPTIONS.findIndex((o) => o.value === prev);
      const next = SORT_OPTIONS[(idx + 1) % SORT_OPTIONS.length];
      try {
        localStorage.setItem(SORT_STORAGE_KEY, next.value);
      } catch {
        // ignore
      }
      return next.value;
    });
  };
  const sortedLoans = useMemo(() => sortLoans(loans, sort), [loans, sort]);

  // 是否显示已结清（已还清/已关闭）的贷款：默认隐藏，仅显示进行中
  const [showSettled, setShowSettled] = useState(false);
  // 搜索：统一匹配贷款名称 / 还款卡号 / 本金（含格式化金额）
  const [search, setSearch] = useState('');
  const kw = search.trim().toLowerCase();
  const searchedLoans = useMemo(() => {
    if (!kw) return sortedLoans;
    return sortedLoans.filter((l) => {
      const cardNo = (l.repaymentCardNo ?? '').replace(/\s|-/g, '');
      const haystack = [
        l.name,
        cardNo,
        l.repaymentCardNo ?? '',
        String(Number(l.principal ?? 0)),
        formatMoney(Number(l.principal ?? 0)),
      ].join(' ').toLowerCase();
      return haystack.includes(kw);
    });
  }, [sortedLoans, kw]);
  const visibleLoans = useMemo(
    () => (showSettled ? searchedLoans : searchedLoans.filter((l) => l.status === 'active')),
    [searchedLoans, showSettled],
  );

  // 统计基数：搜索时只统计搜索命中的贷款（勾选仍可在结果内微调）
  const totalsSource = useMemo(
    () => loans.filter((l) => selectedSet.has(l.id) && (!kw || searchedLoans.some((s) => s.id === l.id))),
    [loans, selectedSet, kw, searchedLoans],
  );
  const totals = computeTotals(totalsSource);

  return (
    <div className="page" ref={pageRef}>
      <NavBar
        onBack={() => navigate(-1)}
        style={{ background: 'var(--card)' }}
        right={
          <MoreActions
            items={[
              { key: 'export', label: '导出', loading: exporting, onClick: handleExport },
              ...(!isMulti
                ? [{ key: 'add', label: '添加贷款', disabled: isViewer, onClick: () => navigate(`/ledgers/${id}/loans/new`) }]
                : []),
            ]}
          />
        }
      >
        贷款管理
      </NavBar>

      <div style={{ padding: 16 }}>
        {/* 统计栏：贷款金额 / 待还本息 / 待还本金 / 待还利息 */}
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
              <div className="text-secondary" style={{ fontSize: 12 }}>贷款金额</div>
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--primary)' }}>
                ¥{formatMoney(totals.totalLoan)}
              </div>
            </div>
            <div style={{ width: '50%', textAlign: 'center' }}>
              <div className="text-secondary" style={{ fontSize: 12 }}>待还本息</div>
              <div style={{ fontSize: 15, fontWeight: 600, color: '#ff8f1f' }}>
                ¥{formatMoney(totals.totalRemaining)}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', marginTop: 8 }}>
            <div style={{ width: '50%', textAlign: 'center' }}>
              <div className="text-secondary" style={{ fontSize: 12 }}>待还本金</div>
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--income)' }}>
                ¥{formatMoney(totals.totalRemainingPrincipal)}
              </div>
            </div>
            <div style={{ width: '50%', textAlign: 'center' }}>
              <div className="text-secondary" style={{ fontSize: 12 }}>待还利息</div>
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--expense)' }}>
                ¥{formatMoney(totals.totalRemainingInterest)}
              </div>
            </div>
          </div>
        </div>

        {/* 勾选统计（单/多账本都有）+ 排序 + 添加贷款（仅单账本管理模式） */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 8,
          }}
        >
          <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            统计 <span style={{ color: 'var(--primary)', fontWeight: 600 }}>{selectedSet.size}</span>/{loans.length} 笔贷款
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Button size="mini" fill="outline" color={showSettled ? 'primary' : 'default'} onClick={() => setShowSettled((v) => !v)}>
              {showSettled ? '隐藏结清' : '显示结清'}
            </Button>
            <Button size="mini" fill="outline" color="primary" onClick={cycleSort}>
              {currentSort.short}
            </Button>
          </div>
        </div>

        {/* 搜索框：统一匹配名称 / 卡号 / 本金（文字居中） */}
        <div style={{ marginBottom: 8 }}>
          <Input
            placeholder="搜索贷款（名称 / 卡号 / 本金）"
            value={search}
            onChange={setSearch}
            clearable
            onlyShowClearWhenFocus={false}
            style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, '--text-align': 'center' }}
          />
        </div>

        {visibleLoans.map((loan) => {
          const p = progress(loan);
          const statusColor =
            loan.status === 'paid_off'
              ? 'var(--income)'
              : loan.status === 'closed'
                ? 'var(--text-muted)'
                : 'var(--primary)';
          const statusText =
            loan.status === 'paid_off' ? '已还清' : loan.status === 'closed' ? '已关闭' : '进行中';
          return (
            <div
              key={loan.id}
              onClick={() => navigate(`/loans/${loan.id}`)}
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
              {/* 与账本页一致的勾选框（单/多账本均可勾选统计） */}
              <input
                type="checkbox"
                checked={selectedSet.has(loan.id)}
                onChange={() => toggle(loan.id)}
                // 停止冒泡，避免勾选操作同时触发行点击进入详情
                onClick={(e) => e.stopPropagation()}
                style={{ marginRight: 10, width: 18, height: 18, flexShrink: 0 }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                {/* 第一行：名称靠左、状态靠右，窄屏不再与日期/账本挤作一行 */}
                <div
                  style={{
                    fontSize: 15,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <span className="truncate" style={{ color: 'var(--text)', flex: 1, minWidth: 0 }}>{loan.name}</span>
                  <span style={{ fontSize: 12, color: statusColor, flexShrink: 0 }}>{statusText}</span>
                </div>
                {/* 第二行：日期范围 + 所属账本（各段 nowrap，窄屏按整体换行，不被从中间截断） */}
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                  <span style={{ whiteSpace: 'nowrap' }}>
                    （
                    <span style={{ color: activeSortKey === 'startDate' ? '#ff8f1f' : undefined }}>
                      {loan.startDate?.slice(0, 10)}
                    </span>
                    {' ~ '}
                    <span style={{ color: activeSortKey === 'endDate' ? '#ff8f1f' : undefined }}>
                      {loanEndDate(loan)}
                    </span>
                    ）
                  </span>
                  {isMulti && (
                    <span style={{ marginLeft: 4, whiteSpace: 'nowrap' }}>
                      〔{ledgerNameById.get(loan.ledgerId) ?? '未分类'}〕
                    </span>
                  )}
                </div>
                <div className="text-secondary" style={{ fontSize: 12, marginTop: 2 }}>
                  <span style={{ whiteSpace: 'nowrap' }}>本金 <span style={{ fontWeight: 600, color: 'var(--primary)' }}>¥{formatMoney(Number(loan.principal))}</span></span>
                  {' · '}
                  <span style={{ whiteSpace: 'nowrap' }}>年利率 <span style={{ fontWeight: 600, color: 'var(--primary)' }}>{loan.annualRate}%</span></span>
                  {' · '}
                  <span style={{ whiteSpace: 'nowrap' }}><span style={{ fontWeight: 600, color: 'var(--primary)' }}>{loan.termMonths}</span>期</span>
                  {loan.repaymentCardNo && (
                    <>
                      {' · '}
                      <span style={{ whiteSpace: 'nowrap' }}>还款尾号 <span style={{ fontWeight: 600, color: 'var(--primary)' }}>{loan.repaymentCardNo.slice(-4)}</span></span>
                    </>
                  )}
                </div>
                <div className="text-secondary" style={{ fontSize: 12, marginTop: 2 }}>
                  <span style={{ whiteSpace: 'nowrap' }}>剩余本金 <span style={{ fontWeight: 600, color: activeSortKey === 'remainingPrincipal' ? '#ff8f1f' : 'var(--income)' }}>¥{formatMoney(loan.remainingPrincipal ?? 0)}</span></span>
                  {' · '}
                  <span style={{ whiteSpace: 'nowrap' }}>剩余利息 <span style={{ fontWeight: 600, color: 'var(--expense)' }}>¥{formatMoney(loan.remainingInterest ?? 0)}</span></span>
                </div>
                <ProgressBar percent={p} style={{ '--track-width': '4px', marginTop: 6 }} />
              </div>
            </div>
          );
        })}
        {visibleLoans.length === 0 && (
          <div
            style={{
              textAlign: 'center',
              padding: 24,
              color: 'var(--text-muted)',
              borderRadius: 12,
              background: 'var(--card)',
            }}
          >
            {loans.length === 0 ? (isMulti ? '所选账本暂无贷款' : '点击右上角添加第一笔贷款') : '已隐藏全部已结清贷款，点击「显示结清」查看'}
          </div>
        )}

        {/* 九项汇总：贷款/已还/待还 × 金额/利息/本息 */}
        <div
          style={{
            background: 'var(--card)',
            borderRadius: 12,
            padding: '12px 0',
            marginTop: 12,
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', rowGap: 10 }}>
            <div style={{ textAlign: 'center' }}>
              <div className="text-secondary" style={{ fontSize: 12 }}>贷款金额</div>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--primary)' }}>¥{formatMoney(totals.totalLoan)}</div>
            </div>
            <div style={{ textAlign: 'center' }}>
              <div className="text-secondary" style={{ fontSize: 12 }}>贷款利息</div>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--expense)' }}>¥{formatMoney(totals.totalInterest)}</div>
            </div>
            <div style={{ textAlign: 'center' }}>
              <div className="text-secondary" style={{ fontSize: 12 }}>贷款本息</div>
              <div style={{ fontSize: 14, fontWeight: 600, color: '#ff8f1f' }}>¥{formatMoney(totals.totalPrincipalAndInterest)}</div>
            </div>
            <div style={{ textAlign: 'center' }}>
              <div className="text-secondary" style={{ fontSize: 11, opacity: 0.7 }}>已还本金</div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', opacity: 0.7 }}>¥{formatMoney(totals.totalPaidPrincipal)}</div>
            </div>
            <div style={{ textAlign: 'center' }}>
              <div className="text-secondary" style={{ fontSize: 11, opacity: 0.7 }}>已还利息</div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', opacity: 0.7 }}>¥{formatMoney(totals.totalPaidInterest)}</div>
            </div>
            <div style={{ textAlign: 'center' }}>
              <div className="text-secondary" style={{ fontSize: 11, opacity: 0.7 }}>已还本息</div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', opacity: 0.7 }}>¥{formatMoney(totals.totalPaidPrincipalAndInterest)}</div>
            </div>
            <div style={{ textAlign: 'center' }}>
              <div className="text-secondary" style={{ fontSize: 12 }}>待还本金</div>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--income)' }}>¥{formatMoney(totals.totalRemainingPrincipal)}</div>
            </div>
            <div style={{ textAlign: 'center' }}>
              <div className="text-secondary" style={{ fontSize: 12 }}>待还利息</div>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--expense)' }}>¥{formatMoney(totals.totalRemainingInterest)}</div>
            </div>
            <div style={{ textAlign: 'center' }}>
              <div className="text-secondary" style={{ fontSize: 12 }}>待还本息</div>
              <div style={{ fontSize: 14, fontWeight: 600, color: '#ff8f1f' }}>¥{formatMoney(totals.totalRemaining)}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

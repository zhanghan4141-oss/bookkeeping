import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, CenterPopup, DatePicker, Input, NavBar, Toast } from 'antd-mobile';
import { confirm } from '../lib/confirm';
import { repaymentApi } from '../api/misc';
import { loanApi } from '../api/loan';
import { expensePlanApi } from '../api/expense';
import { ledgerApi } from '../api/ledger';
import { spaceApi } from '../api/space';
import { useRepaymentLedgerSelection } from '../stores/repaymentLedgerSelection';
import { useSpaceSelection } from '../stores/spaceSelection';
import { SHARED_SPACE_ID } from '../lib/space';
import LedgerSelectPopup, { NONE_LEDGER_MARKER } from '../components/LedgerSelectPopup';
import ExpandableNote from '../components/ExpandableNote';
import { usePersistedState } from '../hooks/usePersistedState';
import { useBusy } from '../hooks/useBusy';
import { usePopupBack } from '../hooks/usePopupBack';
import type { Ledger, UserSpace } from '../types';
import { formatDate, formatMoney } from '../lib/format';
import { hapticTap } from '../lib/haptic';
import { invalidateFinancialData } from '../lib/invalidate';
import { Lunar, LunarMonth, Solar } from 'lunar-javascript';

/** 公历某年底（12-31）→ YYYY-MM-DD */
function solarYearEndOf(year: number): string {
  return formatDate(new Date(year, 11, 31));
}

/** 从 date 推进 months 个月；目标月无同日则取月末（保证含末日整天） */
function addMonthsToEnd(d: Date, months: number): string {
  const total = d.getFullYear() * 12 + d.getMonth() + months;
  const y2 = Math.floor(total / 12);
  const m2 = total % 12;
  const lastDay = new Date(y2, m2 + 1, 0).getDate();
  return formatDate(new Date(y2, m2, Math.min(d.getDate(), lastDay)));
}

/** 当前月份 + offset 月之后的那个月末 */
function monthEndOffset(offsetMonths: number): string {
  const now = new Date();
  return formatDate(new Date(now.getFullYear(), now.getMonth() + offsetMonths + 1, 0));
}

/** 当前季度最后一天（3/6/9/12 月末） */
function quarterEndNow(): string {
  const now = new Date();
  const qEndMonth = (Math.floor(now.getMonth() / 3) + 1) * 3;
  return formatDate(new Date(now.getFullYear(), qEndMonth, 0));
}

/** 农历某年底（腊月最后一天）→ YYYY-MM-DD */
function lunarYearEndOfYear(lunarYear: number): string {
  const dayCount = LunarMonth.fromYm(lunarYear, 12).getDayCount();
  const solar = Lunar.fromYmd(lunarYear, 12, dayCount).getSolar();
  return formatDate(new Date(solar.getYear(), solar.getMonth() - 1, solar.getDay()));
}

/** 统计截止日期快捷预设（分组） */
const END_DATE_GROUPS = [
  {
    title: '按月份',
    buttons: [
      { key: 'm1', label: '1个月后' },
      { key: 'm2', label: '2个月后' },
      { key: 'm3', label: '3个月后' },
      { key: 'm6', label: '半年后' },
      { key: 'm12', label: '一年后' },
    ],
  },
  {
    title: '月末',
    buttons: [
      { key: 'me0', label: '本月末' },
      { key: 'me1', label: '下月末' },
      { key: 'me2', label: '+2月末' },
      { key: 'me3', label: '+3月末' },
      { key: 'me4', label: '+4月末' },
      { key: 'me5', label: '+5月末' },
    ],
  },
  {
    title: '季末·年末',
    buttons: [
      { key: 'q0', label: '本季末' },
      { key: 'y0', label: '本年末' },
      { key: 'y1', label: '明年末' },
      { key: 'y2', label: '后年末' },
      { key: 'y3', label: '+3年末' },
    ],
  },
  {
    title: '农历年末',
    buttons: [
      { key: 'ly0', label: '今年农历年底' },
      { key: 'ly1', label: '明年农历年底' },
      { key: 'ly2', label: '后年农历年底' },
    ],
  },
];

/** 「所有」：截止到 2099-12-31，覆盖全部时间 */
const END_DATE_ALL = { key: 'all', label: '所有' };

/** 按尺度（日/月/年）合并按日分组的数据，并把原始日期注入每个 item（dueDate） */
function groupItemsByScale(
  items: any[],
  scale: 'day' | 'month' | 'year',
): { date: string; total: number; items: any[] }[] {
  const map = new Map<string, { date: string; total: number; items: any[] }>();
  for (const it of items) {
    const key =
      scale === 'day'
        ? it.dueDate
        : scale === 'month'
          ? it.dueDate.slice(0, 7)
          : it.dueDate.slice(0, 4);
    if (!map.has(key)) map.set(key, { date: key, total: 0, items: [] });
    const entry = map.get(key)!;
    entry.total += Number(it.totalAmount ?? it.amount ?? 0);
    entry.items.push(it);
  }
  return Array.from(map.values());
}

/** 中文星期（周一～周日） */
function weekdayZh(d: Date): string {
  return '周' + ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
}

export default function Repayments() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const selectedIds = useRepaymentLedgerSelection((s) => s.selectedIds);
  const deselectedIds = useRepaymentLedgerSelection((s) => s.deselectedIds);
  const setSelected = useRepaymentLedgerSelection((s) => s.setSelected);
  // 账本页当前所选空间：用于账本多选弹窗「仅当前空间默认展开」
  const selectedSpaceId = useSpaceSelection((s) => s.selectedSpaceId);
  const [showPicker, setShowPicker] = useState(false);
  const pageRef = useRef<HTMLDivElement>(null);
  // 截止日期选择弹窗
  const [showEndPicker, setShowEndPicker] = useState(false);

  usePopupBack(showEndPicker, () => setShowEndPicker(false));
  // 弹窗内待定的截止日期（点预设/改日期后，点「确定」才生效；打开时同步为当前值）
  const [tempEnd, setTempEnd] = useState('');
  // 截止日期（默认未来 30 天，持久化记住上次选择；切账号会重置）
  const [endDate, setEndDate] = usePersistedState(
    'bookkeeping-repayment-enddate',
    () => {
      const d = new Date();
      d.setDate(d.getDate() + 30);
      return formatDate(d);
    },
  );

  // 待还款/待支出列表的合并显示尺度：日/月/年（共用，同步切换）
  const [repayScale, setRepayScale] = useState<'day' | 'month' | 'year'>('day');
  // 搜索关键词（匹配日期/金额/贷款名/计划名），搜索后统计栏与列表只显示匹配结果
  const [searchKw, setSearchKw] = useState('');

  const { data: ledgers = [] } = useQuery({
    queryKey: ['ledgers'],
    queryFn: async () => (await ledgerApi.list()).data as Ledger[],
  });

  const { data: spaces = [] } = useQuery({
    queryKey: ['spaces'],
    queryFn: async () => (await spaceApi.list()).data as UserSpace[],
  });

  // 账本页当前所选空间（兜底：持久化 id 已删除/跨账号残留时视为默认空间；共享空间哨兵保留）
  const currentSpaceId =
    selectedSpaceId === SHARED_SPACE_ID
      ? SHARED_SPACE_ID
      : selectedSpaceId && spaces.some((s) => s.id === selectedSpaceId)
        ? selectedSpaceId
        : null;

  // 当前空间（账本页所选空间）下的账本 id；null = 默认空间、SHARED_SPACE_ID = 共享空间
  const currentSpaceLedgerIds = useMemo(() => {
    const spaceById = new Map(spaces.map((s) => [s.id, s] as const));
    return ledgers
      .filter((l) => {
        const sid = l.spaceId && spaceById.has(l.spaceId) ? l.spaceId : null;
        if (currentSpaceId === SHARED_SPACE_ID) return sid === null && l.role !== 'owner';
        if (currentSpaceId === null) return sid === null && l.role === 'owner';
        return sid === currentSpaceId;
      })
      .map((l) => l.id);
  }, [ledgers, spaces, currentSpaceId]);

  // 有效选中：空 = 默认选中当前空间全部账本（空间为空则 0 个）；__none__ = 0 个；否则按显式列表
  const effectiveSelectedIds = useMemo(() => {
    if (selectedIds.length === 0) {
      return currentSpaceLedgerIds.length ? currentSpaceLedgerIds : [NONE_LEDGER_MARKER];
    }
    return selectedIds;
  }, [selectedIds, currentSpaceLedgerIds]);

  // 账本选中切换（「空=当前空间全部」模型 + 哨兵「0个」）：
  // 空（当前空间全选）→ 排除该项（其他空间则加入）；0个→只选该项；部分→切换
  const handleToggle = (id: string) => {
    if (selectedIds.length === 0) {
      const next = currentSpaceLedgerIds.includes(id)
        ? currentSpaceLedgerIds.filter((x) => x !== id)
        : [...currentSpaceLedgerIds, id];
      setSelected(next.length ? next : [NONE_LEDGER_MARKER]);
    } else if (selectedIds[0] === NONE_LEDGER_MARKER) {
      setSelected([id]);
    } else if (selectedIds.includes(id)) {
      const rest = selectedIds.filter((x) => x !== id);
      setSelected(rest.length ? rest : [NONE_LEDGER_MARKER]);
    } else {
      setSelected([...selectedIds, id]);
    }
  };

  // 空间整体切换：该空间已全选 → 取消该空间全部；否则 → 选中该空间全部
  const handleToggleSpace = (spaceIds: string[]) => {
    const spaceSet = new Set(spaceIds);
    const currentSet =
      selectedIds.length === 0
        ? new Set(currentSpaceLedgerIds)
        : selectedIds[0] === NONE_LEDGER_MARKER
          ? new Set<string>()
          : new Set(selectedIds);
    const spaceAllSelected = spaceIds.every((id) => currentSet.has(id));
    let next: string[];
    if (spaceAllSelected) {
      next = [...currentSet].filter((id) => !spaceSet.has(id));
    } else {
      next = [...currentSet];
      for (const id of spaceIds) if (!currentSet.has(id)) next.push(id);
    }
    setSelected(next.length === ledgers.length ? ledgers.map((l) => l.id) : next.length === 0 ? [NONE_LEDGER_MARKER] : next);
  };

  // 切换空间时清空账本选择，让「空=当前空间全部」落到新空间（否则残留旧空间的显式选择）
  const prevSpaceRef = useRef(selectedSpaceId);
  useEffect(() => {
    if (prevSpaceRef.current !== selectedSpaceId) setSelected([]);
    prevSpaceRef.current = selectedSpaceId;
  }, [selectedSpaceId, setSelected]);

  // 「贷款」入口：把有效选中解析成真实账本 id（0 个 = 空数组，按钮置灰）
  const loanLedgerIds = useMemo(() => {
    return effectiveSelectedIds[0] === NONE_LEDGER_MARKER ? [] : effectiveSelectedIds;
  }, [effectiveSelectedIds]);

  const goToLoans = () => {
    if (loanLedgerIds.length === 0) return;
    navigate(`/loans?ledgerIds=${loanLedgerIds.join(',')}`);
  };

  // 截止日期 → 天数
  const days = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const end = new Date(endDate);
    end.setHours(0, 0, 0, 0);
    const diff = Math.ceil((end.getTime() - today.getTime()) / (24 * 3600 * 1000));
    return Math.min(Math.max(diff, 1), 365);
  }, [endDate]);

  // 打开截止日期弹窗：先把当前截止日期填入待定态
  const openEndPicker = () => {
    setTempEnd(endDate);
    setShowEndPicker(true);
  };

  // 预设按钮：点击即生效（直接设置截止日期并关闭弹窗）
  const applyEndPreset = (key: string) => {
    const now = new Date();
    let target: string | null = null;
    switch (key) {
      case END_DATE_ALL.key:
        target = '2099-12-31';
        break;
      case 'me0':
      case 'me1':
      case 'me2':
      case 'me3':
      case 'me4':
      case 'me5':
        target = monthEndOffset(Number(key.slice(-1)));
        break;
      case 'm1':
      case 'm2':
      case 'm3':
      case 'm6':
      case 'm12':
        target = addMonthsToEnd(now, Number(key.slice(1)));
        break;
      case 'q0':
        target = quarterEndNow();
        break;
      case 'y0':
      case 'y1':
      case 'y2':
      case 'y3':
        target = solarYearEndOf(now.getFullYear() + Number(key.slice(1)));
        break;
      case 'ly0':
      case 'ly1':
      case 'ly2':
        {
          const ly = Solar.fromDate(now).getLunar().getYear();
          target = lunarYearEndOfYear(ly + Number(key.slice(2)));
        }
        break;
      default:
        break;
    }
    if (target) {
      setEndDate(target);
      setShowEndPicker(false);
    }
  };

  const confirmEndDate = () => {
    if (!tempEnd) return;
    setEndDate(tempEnd);
    setShowEndPicker(false);
  };

  const { data, refetch } = useQuery({
    queryKey: ['repayments', 'upcoming', days, effectiveSelectedIds],
    queryFn: async () => (await repaymentApi.upcoming(days, effectiveSelectedIds)).data,
  });

  // ===== 手动标记已还 =====
  // 距「今天」的日差（到期日 = 日期分组头的 date 字符串）
  const daysUntil = (dateStr: string) => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return Math.ceil((new Date(`${dateStr}T00:00:00`).getTime() - start.getTime()) / 86400000);
  };

  const [markItem, setMarkItem] = useState<any>(null);

  usePopupBack(!!markItem, () => setMarkItem(null));
  const [markAmount, setMarkAmount] = useState('');
  const [markDate, setMarkDate] = useState(''); // 空 = 今天（后端取标记时刻，含时间）

  // 点「标记已还/标记支出」：提前 >3 天先二次确认，再打开标记弹窗
  const handleMarkClick = (it: any, dueDate: string) => {
    const daysN = daysUntil(dueDate);
    const isPlan = !!it.expensePlanId;
    const openMark = () => {
      setMarkItem(it);
      setMarkAmount(String(it.totalAmount ?? it.amount ?? 0));
      setMarkDate('');
    };
    if (daysN > 3) {
      confirm({
        title: '提前标记确认',
        content: isPlan
          ? `该期还有 ${daysN} 天才到期，标记支出会把这笔支出记到今天 ${formatDate(new Date())}，确定继续吗？`
          : `该期还有 ${daysN} 天才到期，标记为已还会把该笔支出记到标记时刻（今天 ${formatDate(new Date())}），确定继续吗？`,
        confirmText: '继续标记',
        cancelText: '取消',
        onConfirm: () => openMark(),
      });
      return;
    }
    openMark();
  };

  const { busy: markBusy, run: runMark } = useBusy();
  const submitMark = () => {
    if (!markItem) return;
    runMark(async () => {
      const amount = Number(markAmount);
      if (!markAmount || amount < 0) {
        Toast.show({ content: '请输入金额' });
        return;
      }
      try {
        const payload: { amount: number; paidDate?: string; syncTransactionsToPaidAt: boolean } = {
          amount,
          syncTransactionsToPaidAt: true,
        };
        // 默认今天 → 不传 paidDate，后端按标记时刻（精确时间）记录流水；
        // 显式选到其它日期才传 paidDate。
        if (markDate && markDate !== formatDate(new Date())) payload.paidDate = markDate;
        // 支出计划来源 → 标记支出（后端同步流水时间/金额）；否则走贷款标记已还
        if (markItem.expensePlanId) {
          await expensePlanApi.mark(markItem.expensePlanId, markItem.expensePeriodNo, {
            amount,
            paidDate: payload.paidDate,
          });
          Toast.show({ content: '已标记支出' });
        } else {
          await loanApi.pay(markItem.loanId, markItem.periodNo, payload);
          Toast.show({ content: '已标记已还' });
        }
        setMarkItem(null);
        // 标记还款/支出会同步修改流水日期；同时失效流水和统计缓存，账本页无需手动刷新
        invalidateFinancialData(queryClient);
        refetch();
      } catch (e: any) {
        Toast.show({ content: e.response?.data?.message ?? '标记失败' });
      }
    });
  };

  // 行内队列顺序：选中（按选中顺序）→ 最近取消选中（最新在前）→ 其余（原顺序）
  const orderedLedgers = useMemo(() => {
    const byId = new Map(ledgers.map((l) => [l.id, l] as const));
    const seen = new Set<string>();
    const result: Ledger[] = [];
    const push = (id: string) => {
      if (seen.has(id)) return;
      const l = byId.get(id);
      if (l) {
        result.push(l);
        seen.add(id);
      }
    };
    effectiveSelectedIds.forEach(push);
    deselectedIds.forEach(push);
    ledgers.forEach((l) => push(l.id));
    return result;
  }, [ledgers, effectiveSelectedIds, deselectedIds]);

  // 账本 id → 角色，用于只读账本的标记按钮禁用
  const roleByLedgerId = useMemo(
    () => new Map(ledgers.map((l) => [l.id, l.role] as const)),
    [ledgers],
  );
  const ledgerIsViewer = (ledgerId: string | undefined) =>
    roleByLedgerId.get(ledgerId ?? '') === 'viewer';

  const pendingExpense = data?.pendingExpense;

  // 点击待还款/计划待支出金额复制「姓名 换行 卡号 换行 金额」（手机银行转账可识别姓名/卡号/金额）
  const copyTransfer = async (name: string | null | undefined, cardNo: string | null | undefined, amount: number) => {
    const parts = [name?.trim(), cardNo?.trim(), amount.toFixed(2)].filter(Boolean);
    const text = parts.join('\n');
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
      hapticTap();
      Toast.show({
        content: (
          <div style={{ whiteSpace: 'pre-line' }}>
            {`已复制\n${text}`}
          </div>
        ),
      });
    } catch {
      Toast.show({ content: '复制失败' });
    }
  };

  // 搜索匹配：日期 / 金额 / 贷款名 / 计划名 / 类别名 / 备注 / 姓名
  const kwTrim = searchKw.trim();
  const kwNum = /^\d+(\.\d+)?$/.test(kwTrim) ? Number(kwTrim) : null;
  // 金额匹配前缀（分字符串）：输入 3361 → 命中 3361.15/3361.00；输入 3361.15 → 精确命中
  const kwCents = kwNum !== null ? kwTrim.replace('.', '') : null;
  const matchesSearch = (it: any) => {
    if (!kwTrim) return true;
    // 金额匹配（精确到分 或 前缀匹配多个金额字段）
    if (kwNum !== null) {
      const moneyTargets = [it.totalAmount, it.remain, it.amount, it.remainingPrincipal, it.principal, it.interest]
        .filter((v: any) => v != null && !Number.isNaN(Number(v)));
      for (const v of moneyTargets) {
        const cents = String(Math.round(Number(v) * 100));
        if (cents === kwCents || (kwCents && cents.startsWith(kwCents))) return true;
      }
    }
    const hay = `${it.dueDate ?? ''} ${it.loanName ?? ''} ${it.expensePlanName ?? ''} ${it.categoryName ?? ''} ${it.note ?? ''} ${it.borrowerName ?? ''} ${it.payeeName ?? ''} ${it.categoryIcon ?? ''}`.toLowerCase();
    return hay.includes(kwTrim.toLowerCase());
  };

  // 搜索：展开 daily → 过滤 item → 重新按尺度分组 / 重算统计
  const searching = !!kwTrim;
  const allRepayItems = ((data?.daily ?? []) as any[]).flatMap((g: any) =>
    (g.items ?? []).map((it: any) => ({ ...it, dueDate: g.date })),
  );
  const allExpenseItems = ((pendingExpense?.daily ?? []) as any[]).flatMap((g: any) =>
    (g.items ?? []).map((it: any) => ({ ...it, dueDate: g.date })),
  );
  const filteredRepayItems = searching ? allRepayItems.filter(matchesSearch) : allRepayItems;
  const filteredExpenseItems = searching ? allExpenseItems.filter(matchesSearch) : allExpenseItems;

  // 搜索后统计（待还款=剩余应还、本金=折算本金、利息=折算利息；待支出=金额合计）
  const searchRepayStats = (() => {
    let remain = 0;
    let principal = 0;
    let interest = 0;
    for (const it of filteredRepayItems) {
      remain += Number(it.remain ?? it.totalAmount ?? 0);
      principal += Number(it.principal ?? 0);
      interest += Number(it.interest ?? 0);
    }
    return {
      remain: Math.round(remain * 100) / 100,
      principal: Math.round(principal * 100) / 100,
      interest: Math.round(interest * 100) / 100,
    };
  })();
  const searchExpenseTotal = Math.round(
    filteredExpenseItems.reduce((s, it) => s + Number(it.amount ?? 0), 0) * 100,
  ) / 100;

  // 展示统计：搜索时只用搜索结果；未搜索用后端聚合（保持原有口径）
  const shownRepayTotal = searching ? searchRepayStats.remain : (data?.totalAmount ?? 0);
  const shownRepayPrincipal = searching ? searchRepayStats.principal : ((data as any)?.totalPrincipal ?? 0);
  const shownRepayInterest = searching ? searchRepayStats.interest : ((data as any)?.totalInterest ?? 0);
  const shownExpenseTotal = searching ? searchExpenseTotal : (pendingExpense?.totalAmount ?? 0);
  const shownTotal = Math.round((shownRepayTotal + shownExpenseTotal) * 100) / 100;

  // 按尺度合并分组（注入每笔原始日期 dueDate 供明细展示与标记已还使用）
  const groupedRepay = useMemo(
    () => groupItemsByScale(filteredRepayItems, repayScale),
    [filteredRepayItems, repayScale],
  );
  const groupedExpense = useMemo(
    () => groupItemsByScale(filteredExpenseItems, repayScale),
    [filteredExpenseItems, repayScale],
  );

  // 折叠展示：默认只展开最近一组（待还款 / 待支出由同一个按钮统一控制）
  const [expandedRepay, setExpandedRepay] = useState<Set<string>>(new Set());
  const [expandedExpense, setExpandedExpense] = useState<Set<string>>(new Set());

  // 切换尺度（按日/按月/按年）时默认只展开第一组；编辑等数据刷新不重置
  const repayHeadDate = (groupedRepay[0] as any)?.date ?? '';
  const expenseHeadDate = (groupedExpense[0] as any)?.date ?? '';
  useEffect(() => {
    setExpandedRepay(repayHeadDate ? new Set([repayHeadDate]) : new Set());
  }, [repayHeadDate]);
  useEffect(() => {
    setExpandedExpense(expenseHeadDate ? new Set([expenseHeadDate]) : new Set());
  }, [expenseHeadDate]);

  const toggleRepay = (date: string) => {
    setExpandedRepay((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  };

  const toggleExpense = (date: string) => {
    setExpandedExpense((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  };

  // 一键折叠/展开：待还款与待支出由同一个按钮统一控制
  const bothAllExpanded =
    (groupedRepay.length === 0 || groupedRepay.every((d: any) => expandedRepay.has(d.date))) &&
    (groupedExpense.length === 0 || groupedExpense.every((d: any) => expandedExpense.has(d.date)));
  const toggleCollapseAll = () => {
    if (bothAllExpanded) {
      setExpandedRepay(new Set());
      setExpandedExpense(new Set());
    } else {
      setExpandedRepay(new Set(groupedRepay.map((d: any) => d.date)));
      setExpandedExpense(new Set(groupedExpense.map((d: any) => d.date)));
    }
  };

  return (
    <div className="page" ref={pageRef}>
      <NavBar
        back={null}
        style={{ background: 'var(--card)' }}
        right={
          <span
            onClick={goToLoans}
            style={{
              fontSize: 14,
              color: loanLedgerIds.length === 0 ? 'var(--text-muted)' : 'var(--primary)',
              cursor: loanLedgerIds.length === 0 ? 'not-allowed' : 'pointer',
            }}
          >
            贷款
          </span>
        }
      >
        还款计划
      </NavBar>

      <div style={{ padding: 16 }}>
        {/* 统计截止时间（置于账本选择上方） */}
        <div
          style={{
            background: 'var(--card)',
            borderRadius: 12,
            padding: '8px 12px',
            marginBottom: 8,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <span className="text-secondary" style={{ fontSize: 13 }}>统计截止时间</span>
          <div
            onClick={openEndPicker}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              color: 'var(--primary)',
              fontSize: 13,
            }}
          >
            {endDate}（约 {days} 天）
          </div>
        </div>

        {/* 账本筛选（横向滑动浏览，点开弹窗多选） */}
        <div
          style={{
            background: 'var(--card)',
            borderRadius: 12,
            padding: '8px 12px',
            marginBottom: 8,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
          onClick={() => setShowPicker(true)}
        >
          <div className="hide-scrollbar" style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1 }}>
            <span className="text-secondary" style={{ fontSize: 13, flexShrink: 0 }}>账本</span>
            {orderedLedgers.map((l) => {
              const selected = effectiveSelectedIds.includes(l.id);
              return (
                <span
                  key={l.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggle(l.id);
                  }}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 12,
                    background: selected ? 'var(--primary-weak)' : 'var(--fill)',
                    color: selected ? 'var(--primary)' : 'var(--text-muted)',
                    fontSize: 13,
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                    cursor: 'pointer',
                  }}
                >
                  {l.name}
                </span>
              );
            })}
          </div>
          <span style={{ fontSize: 13, color: 'var(--primary)' }}>选择</span>
        </div>

        {/* 汇总：合计/待还款/待支出/本金/利息（横排，数字大可横滑；搜索时只统计匹配结果） */}
        <div
          className="hide-scrollbar"
          style={{
            background: 'var(--card)',
            borderRadius: 12,
            padding: '10px 12px',
            marginBottom: 12,
            display: 'flex',
            gap: '10px 20px',
          }}
        >
          {[
            { label: '合计', value: shownTotal, color: 'var(--income)', main: true },
            { label: '待还款', value: shownRepayTotal, color: 'var(--warning)', main: false },
            { label: '待支出', value: shownExpenseTotal, color: 'var(--purple)', main: false },
            { label: '本金', value: shownRepayPrincipal, color: 'var(--text-muted)', main: false },
            { label: '利息', value: shownRepayInterest, color: 'var(--text-muted)', main: false },
          ].map((s) => (
            <div key={s.label} style={{ display: 'flex', flexDirection: 'column', height: 36, flexShrink: 0 }}>
              <div className="text-secondary" style={{ fontSize: s.main ? 11 : 9 }}>{s.label}</div>
              <div style={{ marginTop: 'auto', fontSize: s.main ? 14 : 10, fontWeight: 600, color: s.color, whiteSpace: 'nowrap' }}>
                ¥{formatMoney(s.value)}
              </div>
            </div>
          ))}
        </div>

        {/* 搜索：匹配日期/金额/贷款名或计划名，过滤待还款与待支出；结果统计见上方汇总 */}
        <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Input
            placeholder="搜索日期、金额、贷款名或计划名"
            value={searchKw}
            onChange={setSearchKw}
            clearable
            onlyShowClearWhenFocus={false}
            style={{ flex: 1, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, padding: '0 12px' }}
          />
          <Button size="small" fill="outline" onClick={toggleCollapseAll} disabled={groupedRepay.length === 0 && groupedExpense.length === 0}>
            {bothAllExpanded ? '折叠' : '展开'}
          </Button>
        </div>

        {/* 待还款列表 */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <span style={{ fontWeight: 600, fontSize: 15 }}>
            待还款
            <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--text-muted)', marginLeft: 4 }}>
              （¥{formatMoney(shownRepayTotal)}）
            </span>
          </span>
          <div style={{ display: 'flex', gap: 4 }}>
            {(['day', 'month', 'year'] as const).map((k) => (
              <Button
                key={k}
                size="mini"
                color={repayScale === k ? 'primary' : 'default'}
                onClick={() => setRepayScale(k)}
              >
                {k === 'day' ? '按日' : k === 'month' ? '按月' : '按年'}
              </Button>
            ))}
          </div>
        </div>
        {groupedRepay.map((d: any) => {
          const isExpanded = expandedRepay.has(d.date);
          return (
            <div key={d.date} style={{ background: 'var(--card)', borderRadius: 12, overflow: 'hidden', marginBottom: 8 }}>
              <div
                onClick={() => toggleRepay(d.date)}
                style={{
                  padding: '10px 12px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  cursor: 'pointer',
                  borderBottom: isExpanded ? '1px solid var(--border)' : 'none',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ color: '#bbb', fontSize: 12, transition: 'transform 0.2s', transform: isExpanded ? 'rotate(90deg)' : 'none', display: 'inline-block' }}>
                    ▶
                  </span>
                  <span style={{ fontWeight: 600 }}>{d.date}</span>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{d.items.length} 笔</span>
                </span>
                <span style={{ fontWeight: 700, color: 'var(--text-muted)' }}>¥{formatMoney(d.total)}</span>
              </div>
              {isExpanded && d.items.map((it: any) => (
                <div key={it.repaymentId} style={{ fontSize: 13, color: 'var(--text-secondary)', padding: '8px 12px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center' }}>
                  <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
                    <span style={{ color: '#ff8f1f', fontSize: 12, whiteSpace: 'nowrap' }}>{it.dueDate}</span>
                    <span style={{ color: 'var(--text-muted)', fontSize: 12, whiteSpace: 'nowrap', marginLeft: 4, marginRight: 6 }}>
                      「{weekdayZh(new Date(it.dueDate + 'T00:00:00'))}」
                    </span>
                    <span
                      style={{ color: 'var(--primary)', cursor: 'pointer', whiteSpace: 'nowrap', maxWidth: '100%', display: 'inline-block', verticalAlign: 'bottom' }}
                      className="truncate"
                      onClick={() => it.loanId && navigate(`/loans/${it.loanId}`)}
                    >
                      {it.loanName}
                    </span>
                    <span style={{ whiteSpace: 'nowrap' }}>
                      {' '}{it.kind === 'prepay' ? (it.status === 'pending' ? '额外还款' : '提前还款') : <>第<span style={{ color: 'var(--primary)' }}>{it.periodNo}</span>期</>} · 剩余{' '}
                      <span style={{ color: 'var(--primary)' }}>¥{formatMoney(it.remainingPrincipal)}</span>
                      /{it.remainingPeriods}期
                    </span>
                    {(it.status === 'overdue' || it.status === 'partial') && (
                      <span style={{ marginLeft: 6, whiteSpace: 'nowrap', color: it.status === 'overdue' ? 'var(--expense)' : 'var(--text-muted)' }}>
                        {it.status === 'overdue' ? '逾期' : '部分还'}
                      </span>
                    )}
                  </div>
                  <div
                    style={{ flexShrink: 0, marginLeft: 8, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', cursor: 'pointer' }}
                    onClick={() => copyTransfer(it.borrowerName, it.repaymentCardNo, it.totalAmount)}
                    title="点击复制姓名、卡号和金额"
                  >
                    <span style={{ whiteSpace: 'nowrap' }}>
                      本期{' '}
                      <span style={{ color: 'var(--warning)', fontSize: 15, fontWeight: 600 }}>¥{formatMoney(it.totalAmount)}</span>
                    </span>
                    {it.repaymentCardNo && (
                      <span style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                        （尾号 <span style={{ color: 'var(--primary)' }}>{it.repaymentCardNo.slice(-4)}</span>）
                      </span>
                    )}
                  </div>
                  <Button size="mini" color="primary" fill="outline" style={{ flexShrink: 0, marginLeft: 8, opacity: ledgerIsViewer(it.ledgerId) ? 0.5 : 1 }} onClick={() => { if (ledgerIsViewer(it.ledgerId)) { Toast.show({ content: '当前账本为只读' }); return; } handleMarkClick(it, it.dueDate); }}>
                    标记已还
                  </Button>
                </div>
              ))}
            </div>
          );
        })}
        {!groupedRepay.length && (
          <div style={{ textAlign: 'center', padding: 16, color: 'var(--text-muted)', marginBottom: 16 }}>
            {searching ? '没有匹配的待还款' : '未来 30 天暂无待还款'}
          </div>
        )}

        {/* 待支出列表 */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, marginTop: 16 }}>
          <span style={{ fontWeight: 600, fontSize: 15 }}>
            待支出
            <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--text-muted)', marginLeft: 4 }}>
              （¥{formatMoney(shownExpenseTotal)}）
            </span>
          </span>
          <div style={{ display: 'flex', gap: 4 }}>
            {(['day', 'month', 'year'] as const).map((k) => (
              <Button
                key={k}
                size="mini"
                color={repayScale === k ? 'primary' : 'default'}
                onClick={() => setRepayScale(k)}
              >
                {k === 'day' ? '按日' : k === 'month' ? '按月' : '按年'}
              </Button>
            ))}
          </div>
        </div>
        {groupedExpense.map((d: any) => {
          const isExpanded = expandedExpense.has(d.date);
          return (
            <div key={d.date} style={{ background: 'var(--card)', borderRadius: 12, overflow: 'hidden', marginBottom: 8 }}>
              <div
                onClick={() => toggleExpense(d.date)}
                style={{
                  padding: '10px 12px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  cursor: 'pointer',
                  borderBottom: isExpanded ? '1px solid var(--border)' : 'none',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ color: '#bbb', fontSize: 12, transition: 'transform 0.2s', transform: isExpanded ? 'rotate(90deg)' : 'none', display: 'inline-block' }}>
                    ▶
                  </span>
                  <span style={{ fontWeight: 600 }}>{d.date}</span>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{d.items.length} 笔</span>
                </span>
                <span style={{ fontWeight: 700, color: 'var(--text-muted)' }}>¥{formatMoney(d.total)}</span>
              </div>
              {isExpanded && d.items.map((it: any) => (
                <div key={it.transactionId} style={{ fontSize: 13, color: 'var(--text-secondary)', padding: '8px 12px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center' }}>
                  <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
                    <span style={{ color: '#ff8f1f', fontSize: 12, whiteSpace: 'nowrap' }}>{it.dueDate}</span>
                    <span style={{ color: 'var(--text-muted)', fontSize: 12, whiteSpace: 'nowrap', marginLeft: 4, marginRight: 6 }}>
                      「{weekdayZh(new Date(it.dueDate + 'T00:00:00'))}」
                    </span>
                    {it.expensePlanId ? (
                      <>
                        <span
                          style={{ color: 'var(--primary)', cursor: 'pointer', whiteSpace: 'nowrap' }}
                          onClick={() => it.expensePlanId && navigate(`/expense-plans/${it.expensePlanId}`)}
                        >
                          {it.expensePlanName}
                        </span>
                        <span style={{ whiteSpace: 'nowrap' }}>
                          {' '}第<span style={{ color: 'var(--primary)' }}>{it.expensePeriodNo}</span>期
                        </span>
                      </>
                    ) : (
                      <>
                        <span style={{ whiteSpace: 'nowrap' }}>
                          {it.categoryIcon || '💸'} {it.categoryName} · <span style={{ color: 'var(--purple)', fontSize: 15, fontWeight: 600 }}>¥{formatMoney(it.amount)}</span>
                        </span>
                        {it.note && <ExpandableNote text={it.note} />}
                      </>
                    )}
                  </div>
                  {it.expensePlanId && (
                    <>
                      <div
                        style={{ flexShrink: 0, marginLeft: 8, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', cursor: 'pointer' }}
                        onClick={() => copyTransfer(it.payeeName, it.repaymentCardNo, it.amount)}
                        title="点击复制姓名、卡号和金额"
                      >
                        <span style={{ whiteSpace: 'nowrap' }}>
                          <span style={{ color: 'var(--purple)', fontSize: 15, fontWeight: 600 }}>¥{formatMoney(it.amount)}</span>
                        </span>
                        {it.repaymentCardNo && (
                          <span style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                            （尾号 <span style={{ color: 'var(--primary)' }}>{it.repaymentCardNo.slice(-4)}</span>）
                          </span>
                        )}
                      </div>
                      <Button size="mini" color="primary" fill="outline" style={{ flexShrink: 0, marginLeft: 8, opacity: ledgerIsViewer(it.ledgerId) ? 0.5 : 1 }} onClick={() => { if (ledgerIsViewer(it.ledgerId)) { Toast.show({ content: '当前账本为只读' }); return; } handleMarkClick(it, it.dueDate); }}>
                        标记已支
                      </Button>
                    </>
                  )}
                </div>
              ))}
            </div>
          );
        })}
        {!groupedExpense.length && (
          <div style={{ textAlign: 'center', padding: 16, color: 'var(--text-muted)' }}>
            {searching ? '没有匹配的待支出' : '未来 30 天暂无待支出'}
          </div>
        )}
      </div>

      <LedgerSelectPopup
        visible={showPicker}
        getContainer={() => pageRef.current ?? document.body}
        onClose={() => setShowPicker(false)}
        ledgers={ledgers}
        spaces={spaces}
        selectedIds={effectiveSelectedIds}
        onToggle={handleToggle}
        onToggleSpace={handleToggleSpace}
        onSelectAll={() => setSelected(ledgers.map((l) => l.id))}
        onSelectNone={() => setSelected([NONE_LEDGER_MARKER])}
        currentSpaceId={currentSpaceId}
      />

      {/* 统计截止时间选择弹窗 */}
      <CenterPopup
        visible={showEndPicker}
        onMaskClick={() => setShowEndPicker(false)}
        style={{ '--min-width': '90vw', '--max-width': '90vw' } as CSSProperties}
        bodyStyle={{ borderRadius: 12 }}
      >
        <div style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 16 }}>设置统计截止日期</h3>

          {/* 所有：覆盖全部时间 */}
          <div style={{ marginBottom: 12 }}>
            <Button size="mini" color="primary" fill="outline" onClick={() => applyEndPreset(END_DATE_ALL.key)}>
              {END_DATE_ALL.label}
            </Button>
          </div>

          {END_DATE_GROUPS.map((g) => (
            <div key={g.title} style={{ marginBottom: 10 }}>
              <div className="text-secondary" style={{ fontSize: 12, marginBottom: 4 }}>{g.title}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {g.buttons.map((b) => (
                  <Button key={b.key} size="mini" fill="outline" onClick={() => applyEndPreset(b.key)}>
                    {b.label}
                  </Button>
                ))}
              </div>
            </div>
          ))}

          <div style={{ marginBottom: 16 }}>
            <div className="text-secondary" style={{ fontSize: 13, marginBottom: 4 }}>截止日期</div>
            <DatePicker
              precision="day"
              value={tempEnd ? new Date(tempEnd) : new Date()}
              min={new Date()}
              onConfirm={(v) => setTempEnd(formatDate(v))}
            >
              {(value, actions) => (
                <div
                  onClick={() => actions.open()}
                  style={{ background: 'var(--fill)', borderRadius: 8, padding: '10px 12px' }}
                >
                  {value ? formatDate(value) : '选择日期'}
                </div>
              )}
            </DatePicker>
          </div>

          <Button block color="primary" onClick={confirmEndDate}>
            确定
          </Button>
        </div>
      </CenterPopup>

      {/* 标记为已还弹窗 */}
      <CenterPopup
        visible={!!markItem}
        onMaskClick={() => setMarkItem(null)}
        bodyStyle={{ borderRadius: 12 }}
      >
        <div style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 8 }}>{markItem?.expensePlanId ? '标记支出' : '标记为已还'}</h3>
          <div className="text-secondary" style={{ fontSize: 13, marginBottom: 16 }}>
            {markItem?.expensePlanId
              ? `${markItem.expensePlanName} 第${markItem.expensePeriodNo}期 · 金额 ¥${formatMoney(Number(markItem?.amount ?? 0))}`
              : `${markItem?.loanName} 第${markItem?.periodNo}期 · 应还 ¥${formatMoney(Number(markItem?.totalAmount ?? 0))}`}
          </div>
          <div style={{ marginBottom: 16 }}>
            <Input
              type="number"
              placeholder="还款金额"
              value={markAmount}
              onChange={setMarkAmount}
              clearable
              onlyShowClearWhenFocus={false}
              style={{ fontSize: 24, marginBottom: 12 }}
            />
            <DatePicker precision="day" value={markDate ? new Date(markDate) : new Date()} max={new Date()} onConfirm={(v) => setMarkDate(formatDate(v))}>
              {(_value, actions) => (
                <div onClick={() => actions.open()} style={{ background: 'var(--fill)', borderRadius: 8, padding: '10px 12px' }}>
                  {markDate || '今天'}
                </div>
              )}
            </DatePicker>
          </div>
          <Button block color="primary" loading={markBusy} onClick={submitMark}>确认标记</Button>
        </div>
      </CenterPopup>
    </div>
  );
}

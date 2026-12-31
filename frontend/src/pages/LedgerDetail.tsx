import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TabActiveContext } from '../components/KeepAlive';
import ExpandableNote from '../components/ExpandableNote';
import LockBadge from '../components/LockBadge';
import TransferLedgerPopup from '../components/TransferLedgerPopup';
import BatchModifyPopup from '../components/BatchModifyPopup';
import TransactionFormPopup from '../components/TransactionFormPopup';
import QuickAddCategoryPopup from '../components/QuickAddCategoryPopup';
import AmountInput from '../components/AmountInput';
import ChoiceButtons from '../components/ChoiceButtons';
import ClearableTextArea from '../components/ClearableTextArea';
import QuickFillChips from '../components/QuickFillChips';
import InlineEditName from '../components/InlineEditName';
import MoreActions from '../components/MoreActions';
import { useBusy } from '../hooks/useBusy';
import { usePopupBack } from '../hooks/usePopupBack';
import { useStuck } from '../hooks/useStuck';
import {
  Button,
  CenterPopup,
  DatePicker,
  NavBar,
  Popup,
  PullToRefresh,
  SearchBar,
  SpinLoading,
  SwipeAction,
  Toast,
} from 'antd-mobile';
import { confirm } from '../lib/confirm';
import UndoToast from '../components/UndoToast';
import { usePendingDelete } from '../hooks/usePendingDelete';
import { LeftOutline, RightOutline, TagOutline, UserOutline } from 'antd-mobile-icons';
import { ledgerApi } from '../api/ledger';
import { spaceApi } from '../api/space';
import { categoryApi } from '../api/category';
import { transactionApi } from '../api/transaction';
import { loanApi } from '../api/loan';
import { expensePlanApi } from '../api/expense';
import api from '../api/client';
import { invalidateFinancialData } from '../lib/invalidate';
import { formatDate, formatFileTimestamp, formatMoney, safeFilePart } from '../lib/format';
import { hapticTap } from '../lib/haptic';
import { quickFillsForCategory } from '../lib/noteQuickFills';
import type { Category, Transaction, UserSpace } from '../types';

function groupByDate(list: Transaction[]) {
  const map = new Map<string, Transaction[]>();
  for (const t of list) {
    const key = formatDate(new Date(t.occurredAt));
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(t);
  }
  return Array.from(map.entries());
}

function groupByMonth(list: Transaction[]) {
  const map = new Map<string, Transaction[]>();
  for (const t of list) {
    const key = formatDate(new Date(t.occurredAt)).slice(0, 7);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(t);
  }
  return Array.from(map.entries());
}

function groupByYear(list: Transaction[]) {
  const map = new Map<string, Transaction[]>();
  for (const t of list) {
    const key = formatDate(new Date(t.occurredAt)).slice(0, 4);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(t);
  }
  return Array.from(map.entries());
}

function fmt(n: string | number) {
  return formatMoney(n);
}

/** 格式化日期时间（本地时间，精确到分钟） */
function formatDateTime(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${h}:${min}`;
}

/** 中文星期（周一～周日） */
function weekdayZh(d: Date): string {
  return '周' + ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
}

export default function LedgerDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [year, setYear] = useState(() => String(new Date().getFullYear()));
  const [period, setPeriod] = useState<'month' | 'year' | 'all'>(() => {
    try {
      const saved = localStorage.getItem('ledger-detail-period');
      return saved === 'year' || saved === 'all' ? saved : 'month';
    } catch {
      return 'month';
    }
  });

  // 范围切换按钮（月/年/所有；顶部卡右，切换后记住）
  const choosePeriod = (next: 'month' | 'year' | 'all') => {
    setPeriod(next);
    try {
      localStorage.setItem('ledger-detail-period', next);
    } catch {
      // ignore
    }
  };

  // 聚合方式（按日/按月/按年），独立于范围选择；默认按日
  const [aggregation, setAggregation] = useState<'day' | 'month' | 'year'>(() => {
    try {
      const saved = localStorage.getItem('ledger-detail-aggregation');
      return saved === 'month' || saved === 'year' ? saved : 'day';
    } catch {
      return 'day';
    }
  });

  const chooseAggregation = (next: 'day' | 'month' | 'year') => {
    setAggregation(next);
    try {
      localStorage.setItem('ledger-detail-aggregation', next);
    } catch {
      // ignore
    }
  };

  // 是否显示未来流水（今天之后）；默认关闭，只显示今天及之前
  const [showFuture, setShowFuture] = useState(false);
  const pageRef = useRef<HTMLDivElement>(null);
  const isActive = useContext(TabActiveContext);
  const [searchField, setSearchField] = useState<'all' | 'category' | 'amount' | 'note'>('all');
  const [keyword, setKeyword] = useState('');
  // 搜索框是否聚焦（用于「有内容或聚焦时固定」）
  const [searchFocused, setSearchFocused] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // 长按批量选择模式
  const [batchMode, setBatchMode] = useState(false);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClick = useRef<string | null>(null);
  // 批量修改（类别/转移/备注）
  const [batchModifyOpen, setBatchModifyOpen] = useState(false);
  const [batchModifyTxIds, setBatchModifyTxIds] = useState<string[]>([]);
  const [batchModifyTxIdsByType, setBatchModifyTxIdsByType] = useState<{
    income: string[];
    expense: string[];
    transfer: string[];
  }>({ income: [], expense: [], transfer: [] });
  const [batchModifyTxSummary, setBatchModifyTxSummary] = useState<{ income: string; expense: string }>({ income: '', expense: '' });
  const [showImport, setShowImport] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{
    successCount: number;
    errors: { row: number; message: string }[];
    failed?: boolean;
    reason?: string;
  } | null>(null);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [copying, setCopying] = useState<Transaction | null>(null);

  usePopupBack(showImport, () => setShowImport(false));
  usePopupBack(!!editing, () => setEditing(null));
  // 转移流水弹窗状态
  const [transferTx, setTransferTx] = useState<Transaction | null>(null);
  // 展开的日期集合（默认展开最近一天，其余折叠）
  const [expandedDates, setExpandedDates] = useState<Set<string>>(new Set());
  const [editForm, setEditForm] = useState({
    type: 'expense',
    categoryId: '',
    amount: '',
    note: '',
    occurredAt: '',
  });
  const [quickAddType, setQuickAddType] = useState<'expense' | 'income' | null>(null);

  const { data: ledger } = useQuery({
    queryKey: ['ledger', id],
    queryFn: async () => (await ledgerApi.get(id)).data,
  });
  const isViewer = ledger?.role === 'viewer';
  // 「贷款」「支出」按钮角标：该账本下的贷款/支出计划笔数
  const { data: loans = [] } = useQuery({
    queryKey: ['loans', id],
    queryFn: async () => (await loanApi.list(id)).data,
    enabled: !!id,
  });
  const { data: plans = [] } = useQuery({
    queryKey: ['expense-plans', id],
    queryFn: async () => (await expensePlanApi.list(id)).data,
    enabled: !!id,
  });
  const { data: spaces = [] } = useQuery({
    queryKey: ['spaces'],
    queryFn: async () => (await spaceApi.list()).data as UserSpace[],
  });
  // 耗时操作按钮 loading（全局盖层之外的按钮级指示）
  const { busy: exportBusy, run: runExport } = useBusy();
  const { busy: batchBusy, run: runBatch } = useBusy();

  const { data: categories = [] } = useQuery({
    queryKey: ['categories', id],
    queryFn: async () => (await categoryApi.list(id)).data as Category[],
  });

  const { data: transactions = [] } = useQuery({
    queryKey: ['transactions', id, period, month, year],
    queryFn: async () => {
      const params: Record<string, string> = {};
      if (period === 'month') params.month = month;
      else if (period === 'year') params.year = year;
      return (await transactionApi.list(id, params)).data as Transaction[];
    },
  });

  // 「删除 + 撤销」：删除后立即从列表隐藏，4 秒内可撤销，超时才真正删除
  const undoDelete = usePendingDelete();

  // 搜索筛选（前端过滤）；未开启「显示未来」时先过滤掉今天之后的流水；
  // 待删除（撤销窗口内）的流水也先隐藏
  const filtered = useMemo(() => {
    let list = transactions;
    if (!showFuture) {
      const today = formatDate(new Date());
      list = list.filter((t) => formatDate(new Date(t.occurredAt)) <= today);
    }
    if (undoDelete.pendingId) {
      list = list.filter((t) => t.id !== undoDelete.pendingId);
    }
    const kw = keyword.trim();
    if (!kw) return list;
    const isNum = /^\d+(\.\d+)?$/.test(kw);
    const num = isNum ? Number(kw) : null;
    return list.filter((t) => {
      if (searchField === 'category') return (t.category?.name ?? '').includes(kw);
      if (searchField === 'amount') return num !== null && Number(t.amount) === num;
      if (searchField === 'note') return (t.note ?? '').includes(kw);
      return (
        (t.note ?? '').includes(kw) ||
        (t.category?.name ?? '').includes(kw) ||
        (num !== null && Number(t.amount) === num)
      );
    });
  }, [transactions, keyword, searchField, showFuture, undoDelete.pendingId]);

  // 可删除的流水（贷款/支出计划流水不可删，批量删除时排除）
  const deletableFiltered = useMemo(
    () => filtered.filter((t) => !t.loanId && !t.expensePlanId),
    [filtered],
  );

  const groups = useMemo(() => {
    if (aggregation === 'day') return groupByDate(filtered);
    if (aggregation === 'month') return groupByMonth(filtered);
    return groupByYear(filtered);
  }, [filtered, aggregation]);

  // 切换范围/聚合方式时默认展开最近一个分组；删除流水时不重置（修复删除后聚合收起）
  const groupKey = `${period}-${aggregation}-${month}-${year}`;
  const prevGroupKey = useRef('');
  useEffect(() => {
    if (groups.length > 0 && prevGroupKey.current !== groupKey) {
      setExpandedDates(new Set([groups[0][0]]));
      prevGroupKey.current = groupKey;
    }
  }, [groups, groupKey]);

  // 切换某天的展开/折叠
  const toggleDate = (date: string) => {
    setExpandedDates((prev) => {
      const next = new Set(prev);
      if (next.has(date)) {
        next.delete(date);
      } else {
        next.add(date);
      }
      return next;
    });
  };

  // 全部日期分组是否都已折叠（用于一键折叠/展开按钮的文案与动作）
  const allDatesCollapsed =
    groups.length > 0 && groups.every(([d]) => !expandedDates.has(d));
  const toggleCollapseAll = () => {
    setExpandedDates(
      allDatesCollapsed ? new Set(groups.map(([d]) => d)) : new Set(),
    );
  };

  // 切换时间（按月则切换月份，按年/所有则切换年份）
  const shiftTime = (delta: number) => {
    if (period === 'month') {
      setMonth((prev) => {
        const [y, m] = prev.split('-').map(Number);
        const d = new Date(y, m - 1 + delta, 1);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      });
    } else {
      setYear((prev) => String(Number(prev) + delta));
    }
  };

  const monthTotal = useMemo(() => {
    const tomorrow = new Date();
    tomorrow.setHours(0, 0, 0, 0);
    tomorrow.setDate(tomorrow.getDate() + 1);
    // 批量模式下勾选非空 → 只统计勾选的流水；否则统计搜索后的全部
    const source =
      batchMode && selectedIds.size > 0
        ? filtered.filter((t) => selectedIds.has(t.id))
        : filtered;
    let income = 0;
    let expense = 0;
    let pendingExpense = 0;
    for (const t of source) {
      const occurred = new Date(t.occurredAt);
      if (t.type === 'income') {
        if (occurred < tomorrow) income += Number(t.amount);
      } else if (t.type === 'expense') {
        if (occurred < tomorrow) expense += Number(t.amount);
        else pendingExpense += Number(t.amount);
      }
    }
    return {
      income,
      expense,
      surplus: income - expense,
      pendingExpense,
      pendingSurplus: income - expense - pendingExpense,
    };
  }, [filtered, batchMode, selectedIds]);

  const handleExport = async () => {
    try {
      const res = await api.get(`/ledgers/${id}/transactions/export`, {
        params: { month },
        responseType: 'blob',
      });
      const blob = new Blob([res.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      // 文件名：应用名_空间_账本_流水_月份_导出日期（无空间时省略空间段）
      const spaceName = (() => {
        if (ledger?.role !== 'owner' || !ledger.spaceId) return '';
        return spaces.find((s) => s.id === ledger.spaceId)?.name ?? '';
      })();
      const parts = [safeFilePart('记账本')];
      if (spaceName) parts.push(safeFilePart(spaceName));
      parts.push(safeFilePart(ledger?.name ?? '账本'));
      a.download = `${parts.join('_')}_流水_${month}_${formatFileTimestamp(new Date())}.xlsx`;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '导出失败' });
    }
  };

  // 刷新流水 + 相关统计
  const refreshAll = () => invalidateFinancialData(queryClient);

  const downloadTemplate = async () => {
    try {
      const res = await api.get(`/ledgers/${id}/transactions/import-template`, {
        responseType: 'blob',
      });
      const blob = new Blob([res.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = '流水导入模板.xlsx';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '模板下载失败' });
    }
  };

  const openImport = () => {
    setImportResult(null);
    setShowImport(true);
  };

  const handleImportFile = async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    setImporting(true);
    try {
      // 必须走 api 实例：Capacitor App 内 origin 是 https://localhost，
      // 裸 fetch 相对路径会打在本地 webview，永远到不了生产服务器
      const res = await api.post(`/ledgers/${id}/transactions/import`, form, {
        timeout: 120000,
      });
      const data = res.data;
      setImportResult({ ...data, failed: false, reason: '' });
      if (!data.errors?.length) {
        refreshAll();
      }
    } catch (e: any) {
      // 全有或全无：单行有误则整体失败，展示后端返回的具体错误行
      const body = e.response?.data;
      const errors = body?.errors ?? [];
      setImportResult({
        successCount: 0,
        errors,
        failed: true,
        reason: body?.message ?? '导入失败，未导入任何数据',
      });
      if (errors.length === 0) {
        Toast.show({ content: body?.message ?? '导入失败' });
      }
    } finally {
      setImporting(false);
    }
  };

  // 复制流水：打开新增流水弹窗并回填，用户确认后才真正创建
  const handleCopy = (t: Transaction) => {
    setCopying(t);
  };

  // 删除流水：不弹确认框，直接隐藏 + 底部撤销条（4 秒内可撤销，超时真正删除）
  const handleDelete = (t: Transaction) => {
    if (isViewer) {
      Toast.show({ content: '仅查看成员不可删除流水' });
      return;
    }
    hapticTap();
    undoDelete.request(
      t.id,
      async () => {
        try {
          await transactionApi.remove(t.id);
          // 若该条在批量删除勾选集中，同步移出，避免「删除选中」再提交已删 id
          setSelectedIds((prev) => {
            const next = new Set(prev);
            next.delete(t.id);
            return next;
          });
          refreshAll();
        } catch (e: any) {
          Toast.show({ content: e.response?.data?.message ?? '删除失败' });
          refreshAll();
        }
      },
    );
  };

  // 切换批量勾选
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // 长按进入批量选择模式（选中被长按的流水）
  const startLongPress = (t: Transaction) => {
    if (isViewer || !!t.loanId || !!t.expensePlanId) return;
    clearLongPress();
    longPressTimer.current = setTimeout(() => {
      longPressTimer.current = null;
      suppressClick.current = t.id;
      setBatchMode(true);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.add(t.id);
        return next;
      });
    }, 500);
  };
  const clearLongPress = () => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };
  // 退出批量模式
  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds(new Set());
  };

  // 行点击：长按后抑制本次 click；批量模式点击=选中/取消；否则打开编辑
  const handleRowClick = (t: Transaction) => {
    if (suppressClick.current === t.id) {
      suppressClick.current = null;
      return;
    }
    if (batchMode) {
      toggleSelect(t.id);
      return;
    }
    if (isViewer) {
      Toast.show({ content: '仅查看成员不可编辑流水' });
      return;
    }
    if (t.loanId) {
      Toast.show({ content: '贷款流水由还款计划自动生成，请到贷款详情中管理' });
      return;
    }
    if (t.expensePlanId) {
      Toast.show({ content: '支出计划流水由计划自动生成，请到支出计划详情中管理' });
      return;
    }
    openEdit(t);
  };
  // 长按事件绑定（非 viewer / 非锁定行才触发）
  const longPressProps = (t: Transaction) => ({
    onTouchStart: () => startLongPress(t),
    onTouchEnd: clearLongPress,
    onTouchMove: clearLongPress,
    onMouseDown: () => startLongPress(t),
    onMouseUp: clearLongPress,
    onMouseLeave: clearLongPress,
  });

  // 固定元素「是否已固定」：固定时加底部阴影（未固定保持原样）
  // 搜索框是否处于「固定」状态：有内容或光标聚焦
  const searchActive = keyword.trim() !== '' || searchFocused;
  const searchStuck = useStuck<HTMLDivElement>(45);
  const statsStuck = useStuck<HTMLDivElement>(searchActive ? 105 : 45);
  const batchStuckSearch = useStuck<HTMLDivElement>(searchActive ? 161 : 101);
  const batchStuckBatch = useStuck<HTMLDivElement>(searchActive ? 161 : 101);

  const toggleSelectAll = () => {
    if (selectedIds.size === deletableFiltered.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(deletableFiltered.map((t) => t.id)));
    }
  };

  // 批量删除
  const handleBatchDelete = async () => {
    if (selectedIds.size === 0) return;
    const ok = await new Promise((resolve) => {
      confirm({
        content: `删除选中的 ${selectedIds.size} 条流水？`,
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
    if (!ok) return;
    try {
      await transactionApi.removeMany([...selectedIds]);
      Toast.show({ content: '已删除' });
      setSelectedIds(new Set());
      refreshAll();
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '删除失败' });
    }
  };

  // 批量修改（类别/转移/备注）——打开时计算目标流水，并按类型分组（修改类别按类型分开选目标类别）
  const openBatchModify = () => {
    if (selectedIds.size === 0) return;
    const targets = filtered.filter(
      (t) => selectedIds.has(t.id) && !t.loanId && !t.expensePlanId,
    );
    if (!targets.length) {
      Toast.show({ content: '所选流水不支持修改（贷款/支出计划流水除外）' });
      return;
    }
    setBatchModifyTxIds(targets.map((t) => t.id));
    setBatchModifyTxIdsByType({
      income: targets.filter((t) => t.type === 'income').map((t) => t.id),
      expense: targets.filter((t) => t.type === 'expense').map((t) => t.id),
      transfer: targets.filter((t) => t.type === 'transfer').map((t) => t.id),
    });
    const breakdown = (ts: Transaction[]) => {
      const map = new Map<string, number>();
      for (const t of ts) {
        const label = t.category?.name ?? '未分类';
        map.set(label, (map.get(label) ?? 0) + 1);
      }
      return [...map.entries()].map(([name, count]) => `${name} ${count} 条`).join(' · ');
    };
    setBatchModifyTxSummary({
      income: breakdown(targets.filter((t) => t.type === 'income')),
      expense: breakdown(targets.filter((t) => t.type === 'expense')),
    });
    setBatchModifyOpen(true);
  };

  // 打开编辑弹窗
  const openEdit = (t: Transaction) => {
    setEditing(t);
    setEditForm({
      type: t.type,
      categoryId: t.categoryId ?? '',
      amount: t.amount,
      note: t.note ?? '',
      occurredAt: t.occurredAt, // 完整时间戳
    });
  };

  const saveEdit = async () => {
    if (!editing) return;
    try {
      const data: Record<string, unknown> = {
        type: editForm.type,
        amount: Number(editForm.amount),
        note: editForm.note || undefined,
        occurredAt: editForm.occurredAt
          ? new Date(editForm.occurredAt).toISOString()
          : undefined,
      };
      if (editForm.categoryId) {
        data.categoryId = editForm.categoryId;
      }
      await transactionApi.update(editing.id, data);
      Toast.show({ content: '已保存' });
      setEditing(null);
      refreshAll();
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '保存失败' });
    }
  };

  const typeCategories = categories.filter(
    (c) => c.type === (editForm.type === 'income' ? 'income' : 'expense'),
  );
  // 编辑弹窗备注快捷词：按当前选中类别名匹配
  const editCategoryName = typeCategories.find((c) => c.id === editForm.categoryId)?.name;
  const noteQuickFills = quickFillsForCategory(editCategoryName);

  return (
    <div className="page" ref={pageRef}>
      <NavBar
        onBack={() => navigate(-1)}
        style={{ background: 'var(--card)' }}
        right={
          <MoreActions
            items={[
              { key: 'export', label: '导出', loading: exportBusy, onClick: () => runExport(handleExport) },
              ...(!isViewer ? [{ key: 'import', label: '导入', onClick: openImport }] : []),
            ]}
          />
        }
      >
        <InlineEditName
          value={ledger?.name ?? '账本'}
          editable={!!ledger && !isViewer}
          className="truncate"
          style={{ display: 'inline-block', maxWidth: '100%', fontWeight: 600 }}
          emptyToast="账本名称不能为空"
          onSave={async (name) => {
            await ledgerApi.update(id, { name });
            queryClient.invalidateQueries({ queryKey: ['ledger', id] });
            queryClient.invalidateQueries({ queryKey: ['ledgers'] });
            Toast.show({ content: '已保存' });
          }}
        />
      </NavBar>

      {/* 下拉刷新：流水 + 统计 + 贷款/计划 */}
      <PullToRefresh onRefresh={async () => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['ledger', id] }),
          queryClient.invalidateQueries({ queryKey: ['transactions', id] }),
          queryClient.invalidateQueries({ queryKey: ['categories', id] }),
          queryClient.invalidateQueries({ queryKey: ['loans', id] }),
          queryClient.invalidateQueries({ queryKey: ['expense-plans', id] }),
        ]);
      }}>
      <div style={{ padding: '16px 16px 0' }}>
        <div
          style={{
            background: 'var(--card)',
            borderRadius: 12,
            padding: '6px 16px',
            marginBottom: 12,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {period !== 'all' && (
                <>
                  <div onClick={() => shiftTime(-1)} style={{ padding: '2px 6px', cursor: 'pointer' }}>
                    <LeftOutline fontSize={14} />
                  </div>
                  {period === 'month' ? (
                    <DatePicker
                      precision="month"
                      value={new Date(`${month}-01T00:00:00`)}
                      onConfirm={(v) => v && setMonth(formatDate(v).slice(0, 7))}
                    >
                      {(value, actions) => (
                        <div
                          onClick={() => actions.open()}
                          style={{ border: '1px solid var(--border)', borderRadius: 6, padding: '4px 8px', fontSize: 14, width: 'fit-content', background: 'var(--card)', color: 'var(--text)', textAlign: 'center', cursor: 'pointer' }}
                        >
                          {value ? formatDate(value).slice(0, 7) : month}
                        </div>
                      )}
                    </DatePicker>
                  ) : (
                    <DatePicker
                      precision="year"
                      value={new Date(`${year}-01-01T00:00:00`)}
                      onConfirm={(v) => v && setYear(formatDate(v).slice(0, 4))}
                    >
                      {(value, actions) => (
                        <div
                          onClick={() => actions.open()}
                          style={{ border: '1px solid var(--border)', borderRadius: 6, padding: '4px 8px', fontSize: 14, width: 'fit-content', background: 'var(--card)', color: 'var(--text)', textAlign: 'center', cursor: 'pointer' }}
                        >
                          {value ? formatDate(value).slice(0, 4) : year}
                        </div>
                      )}
                    </DatePicker>
                  )}
                  <div onClick={() => shiftTime(1)} style={{ padding: '2px 6px', cursor: 'pointer' }}>
                    <RightOutline fontSize={14} />
                  </div>
                </>
              )}
            </div>
            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              {(['month', 'year', 'all'] as const).map((p) => (
                <Button
                  key={p}
                  size="mini"
                  color={period === p ? 'primary' : 'default'}
                  onClick={() => choosePeriod(p)}
                >
                  {{ month: '月', year: '年', all: '所有' }[p]}
                </Button>
              ))}
            </div>
          </div>
        </div>

        {/* 搜索框：sticky 固定在 NavBar 下方 */}
        <div ref={searchStuck.ref} style={{ display: 'flex', alignItems: 'center', gap: 8, position: searchActive ? 'sticky' : 'static', top: searchActive ? 'calc(env(safe-area-inset-top) + 45px)' : undefined, background: 'var(--card)', zIndex: 40, borderRadius: 12, padding: '8px 12px', marginBottom: 8, boxShadow: searchStuck.stuck ? '0 2px 8px rgba(0,0,0,.08)' : undefined }}>
          <select
            value={searchField}
            onChange={(e) => setSearchField(e.target.value as any)}
            style={{ border: '1px solid var(--border)', borderRadius: 6, padding: '4px 6px', fontSize: 13, background: 'var(--card)', color: 'var(--text)' }}
          >
            <option value="all">所有</option>
            <option value="category">类别</option>
            <option value="amount">金额</option>
            <option value="note">备注</option>
          </select>
          <div style={{ flex: 1 }}>
            <SearchBar
              placeholder="搜索"
              value={keyword}
              onChange={setKeyword}
              onClear={() => setKeyword('')}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              style={{ '--background': 'var(--fill)', '--border-radius': '8px' }}
            />
          </div>
        </div>

        {/* 收支统计栏：独立 sticky 固定在 NavBar 下方（父容器需贯穿内容区，故置于卡片外） */}
        <div
          ref={statsStuck.ref}
          className="hide-scrollbar"
          style={{
            display: 'flex',
            gap: '10px 20px',
            position: 'sticky',
            top: searchActive ? 'calc(env(safe-area-inset-top) + 105px)' : 'calc(env(safe-area-inset-top) + 45px)',
            background: 'var(--card)',
            zIndex: 40,
            borderRadius: 12,
            padding: '10px 12px',
            marginBottom: 12,
            boxShadow: statsStuck.stuck ? '0 2px 8px rgba(0,0,0,.08)' : undefined,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', height: 36, flexShrink: 0 }}>
            <div className="text-secondary" style={{ fontSize: 11 }}>收入</div>
            <div style={{ marginTop: 'auto', fontSize: 14, fontWeight: 600, color: 'var(--income)', whiteSpace: 'nowrap' }}>
              ¥{fmt(monthTotal.income)}
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', height: 36, flexShrink: 0 }}>
            <div className="text-secondary" style={{ fontSize: 11 }}>支出</div>
            <div style={{ marginTop: 'auto', fontSize: 14, fontWeight: 600, color: 'var(--expense)', whiteSpace: 'nowrap' }}>
              ¥{fmt(monthTotal.expense)}
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', height: 36, flexShrink: 0 }}>
            <div className="text-secondary" style={{ fontSize: 11 }}>结余</div>
            <div style={{ marginTop: 'auto', fontSize: 14, fontWeight: 600, color: 'var(--primary)', whiteSpace: 'nowrap' }}>
              ¥{fmt(monthTotal.surplus)}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 20, flexShrink: 0 }}>
            <div style={{ display: 'flex', flexDirection: 'column', height: 36, opacity: 0.45 }}>
              <div className="text-secondary" style={{ fontSize: 10 }}>待支出</div>
              <div style={{ marginTop: 'auto', fontSize: 12, fontWeight: 600, color: 'var(--expense)', whiteSpace: 'nowrap' }}>
                ¥{fmt(monthTotal.pendingExpense)}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', height: 36, opacity: 0.45 }}>
              <div className="text-secondary" style={{ fontSize: 10 }}>待结余</div>
              <div style={{ marginTop: 'auto', fontSize: 12, fontWeight: 600, color: 'var(--primary)', whiteSpace: 'nowrap' }}>
                ¥{fmt(monthTotal.pendingSurplus)}
              </div>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <Button block size="small" fill="outline" onClick={() => navigate(`/ledgers/${id}/members`)}>
            <UserOutline /> 成员
          </Button>
          <Button block size="small" fill="outline" onClick={() => navigate(`/ledgers/${id}/categories`)}>
            <TagOutline /> 分类
          </Button>
          <Button block size="small" color="primary" onClick={() => navigate(`/ledgers/${id}/loans`)}>
            贷款 <span style={{ fontSize: 11 }}>{loans.length}</span>
          </Button>
          <Button block size="small" color="success" onClick={() => navigate(`/ledgers/${id}/expense-plans`)}>
            支出 <span style={{ fontSize: 11 }}>{plans.length}</span>
          </Button>
        </div>

        {keyword.trim() !== '' ? (
          <div>
            {!isViewer && (
              <div ref={batchStuckSearch.ref} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, position: 'sticky', top: searchActive ? 'calc(env(safe-area-inset-top) + 161px)' : 'calc(env(safe-area-inset-top) + 101px)', background: 'var(--card)', zIndex: 40, borderRadius: 12, padding: '8px 12px', boxShadow: batchStuckSearch.stuck ? '0 2px 8px rgba(0,0,0,.08)' : undefined }}>
                <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>已选 {selectedIds.size} 条</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button size="mini" fill="outline" onClick={toggleSelectAll}>
                    {selectedIds.size === deletableFiltered.length ? '取消全选' : '全选'}
                  </Button>
                  <Button size="mini" fill="outline" onClick={openBatchModify} disabled={selectedIds.size === 0}>
                    修改
                  </Button>
                  <Button size="mini" color="danger" loading={batchBusy} onClick={() => runBatch(handleBatchDelete)} disabled={selectedIds.size === 0}>
                    删除选中
                  </Button>
                  {batchMode && (
                    <Button size="mini" onClick={exitBatchMode}>取消</Button>
                  )}
                </div>
              </div>
            )}
            {filtered.map((t) => {
              const isLoanTx = !!t.loanId;
              const isLockedTx = isLoanTx || !!t.expensePlanId; // 贷款/支出计划流水不可编辑、不可批量操作
              const content = (
                <div
                  onClick={() => handleRowClick(t)}
                  {...longPressProps(t)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: isLockedTx ? 'var(--row)' : 'var(--card)',
                    cursor: isLockedTx || isViewer ? 'default' : 'pointer',
                  }}
                >
                  {!isViewer && !isLockedTx && (
                    <input
                      type="checkbox"
                      checked={selectedIds.has(t.id)}
                      onChange={() => toggleSelect(t.id)}
                      // 停止冒泡，避免勾选操作同时触发行点击打开编辑
                      onClick={(e) => e.stopPropagation()}
                      style={{ marginRight: 10, width: 18, height: 18, flexShrink: 0 }}
                    />
                  )}
                  {!isViewer && isLockedTx && (
                    <span style={{ marginRight: 10, width: 18, flexShrink: 0 }} />
                  )}
                  <span style={{ fontSize: 22, marginRight: 10 }}>
                    {t.category?.icon || (t.type === 'expense' ? '💸' : t.type === 'income' ? '💰' : '🔄')}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                      <span style={{ color: isLoanTx ? '#ff8f1f' : '#ffa94d', fontSize: 12, whiteSpace: 'nowrap' }}>
                        {formatDateTime(new Date(t.occurredAt))}
                      </span>
                      <span style={{ color: 'var(--text-muted)', fontSize: 12, whiteSpace: 'nowrap' }}>
                        「{weekdayZh(new Date(t.occurredAt))}」
                      </span>
                      <span style={{ fontSize: 15, whiteSpace: 'nowrap' }}>
                        {t.category?.name ?? (t.type === 'transfer' ? '转账' : '未分类')}<LockBadge t={t} isViewer={isViewer} />
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                      {t.note && <ExpandableNote text={t.note} />}
                      {isLoanTx && (
                        <span
                          onClick={(e) => { e.stopPropagation(); navigate(`/loans/${t.loanId}`); }}
                          className="truncate"
                          style={{ marginLeft: 6, maxWidth: '100%', color: 'var(--primary)', cursor: 'pointer', whiteSpace: 'nowrap', display: 'inline-block', verticalAlign: 'bottom' }}
                        >
                          〔{t.loan?.name ?? '贷款'}〕
                        </span>
                      )}
                      {!!t.expensePlanId && (
                        <span
                          onClick={(e) => { e.stopPropagation(); navigate(`/expense-plans/${t.expensePlanId}`); }}
                          className="truncate"
                          style={{ marginLeft: 6, maxWidth: '100%', color: 'var(--primary)', cursor: 'pointer', whiteSpace: 'nowrap', display: 'inline-block', verticalAlign: 'bottom' }}
                        >
                          〔{t.expensePlan?.name ?? '支出计划'}〕
                        </span>
                      )}
                    </div>
                  </div>
                  <span style={{ fontSize: 14, fontWeight: 600, color: t.type === 'income' ? 'var(--income)' : 'var(--expense)' }}>
                    {t.type === 'income' ? '+' : '-'}¥{fmt(t.amount)}
                  </span>
                </div>
              );

              // viewer：搜索出的流水同样只读（与普通列表一致）
              if (isViewer) {
                return <div key={t.id} style={{ marginBottom: 8 }}>{content}</div>;
              }

              // 非 viewer：贷款流水可复制、不可删除；普通流水：复制 + 删除
              return (
                <div key={t.id} style={{ marginBottom: 8 }}>
                  <SwipeAction
                    rightActions={
                      isLockedTx
                        ? [
                            {
                              key: 'copy',
                              text: '复制',
                              color: 'primary',
                              onClick: () => handleCopy(t),
                            },
                          ]
                        : [
                            {
                              key: 'transfer',
                              text: '转移',
                              color: 'warning',
                              onClick: () => setTransferTx(t),
                            },
                            {
                              key: 'copy',
                              text: '复制',
                              color: 'primary',
                              onClick: () => handleCopy(t),
                            },
                            {
                              key: 'delete',
                              text: '删除',
                              color: 'danger',
                              onClick: () => handleDelete(t),
                            },
                          ]
                    }
                  >
                    {content}
                  </SwipeAction>
                </div>
              );
            })}
            {filtered.length === 0 && (
              <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>无搜索结果</div>
            )}
          </div>
        ) : (
          <>
            {batchMode && !isViewer && (
              <div ref={batchStuckBatch.ref} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, position: 'sticky', top: searchActive ? 'calc(env(safe-area-inset-top) + 161px)' : 'calc(env(safe-area-inset-top) + 101px)', background: 'var(--card)', zIndex: 40, borderRadius: 12, padding: '8px 12px', boxShadow: batchStuckBatch.stuck ? '0 2px 8px rgba(0,0,0,.08)' : undefined }}>
                <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>已选 {selectedIds.size} 条</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button size="mini" fill="outline" onClick={toggleSelectAll}>
                    {selectedIds.size === deletableFiltered.length ? '取消全选' : '全选'}
                  </Button>
                  <Button size="mini" fill="outline" onClick={openBatchModify} disabled={selectedIds.size === 0}>修改</Button>
                  <Button size="mini" color="danger" loading={batchBusy} onClick={() => runBatch(handleBatchDelete)} disabled={selectedIds.size === 0}>删除选中</Button>
                  <Button size="mini" onClick={exitBatchMode}>取消</Button>
                </div>
              </div>
            )}
            {/* 显示未来 + 聚合方式（按日/按月/按年） */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4, marginBottom: 8 }}>
              <Button
                size="mini"
                color={showFuture ? 'primary' : 'default'}
                onClick={() => setShowFuture((v) => !v)}
              >
                显示未来
              </Button>
              <div style={{ display: 'flex', gap: 4 }}>
                {(['day', 'month', 'year'] as const).map((k) => (
                  <Button
                    key={k}
                    size="mini"
                    color={aggregation === k ? 'primary' : 'default'}
                    onClick={() => chooseAggregation(k)}
                  >
                    {k === 'day' ? '按日' : k === 'month' ? '按月' : '按年'}
                  </Button>
                ))}
                <Button size="mini" fill="outline" onClick={toggleCollapseAll} disabled={groups.length === 0}>
                  {allDatesCollapsed ? '展开' : '折叠'}
                </Button>
              </div>
            </div>
            {groups.map(([date, items]) => {
          const dayIncome = items.filter((t) => t.type === 'income').reduce((s, t) => s + Number(t.amount), 0);
          const dayExpense = items.filter((t) => t.type === 'expense').reduce((s, t) => s + Number(t.amount), 0);
          const isExpanded = expandedDates.has(date);
          return (
            <div key={date} style={{ background: 'var(--card)', marginBottom: 8, borderRadius: 12, overflow: 'hidden' }}>
              <div
                onClick={() => toggleDate(date)}
                style={{
                  padding: '8px 12px',
                  fontSize: 13,
                  color: 'var(--text-secondary)',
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
                  <span>{date}</span>
                  {aggregation === 'day' && (
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>「{weekdayZh(new Date(items[0].occurredAt))}」</span>
                  )}
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{items.length} 笔</span>
                </span>
                <span>
                  {dayExpense > 0 && <span style={{ color: 'var(--text-muted)' }}>支 ¥{fmt(dayExpense)} </span>}
                  {dayIncome > 0 && <span style={{ color: 'var(--text-muted)' }}>收 ¥{fmt(dayIncome)}</span>}
                </span>
              </div>
              {isExpanded && items.map((t) => {
                const isLoanTx = !!t.loanId;
                const isLockedTx = isLoanTx || !!t.expensePlanId; // 贷款/支出计划流水不可编辑
                const content = (
                  <div
                    key={t.id}
                    onClick={() => handleRowClick(t)}
                    {...longPressProps(t)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      padding: '10px 12px',
                      borderBottom: '1px solid var(--border)',
                      background: isLockedTx ? 'var(--row)' : 'var(--card)',
                      cursor: isLockedTx || isViewer ? 'default' : 'pointer',
                    }}
                  >
                    {batchMode && !isLockedTx && (
                      <input
                        type="checkbox"
                        checked={selectedIds.has(t.id)}
                        onChange={() => toggleSelect(t.id)}
                        onClick={(e) => e.stopPropagation()}
                        style={{ marginRight: 10, width: 18, height: 18, flexShrink: 0 }}
                      />
                    )}
                    {batchMode && isLockedTx && <span style={{ marginRight: 10, width: 18, flexShrink: 0 }} />}
                    <span style={{ fontSize: 22, marginRight: 10 }}>
                      {t.category?.icon || (t.type === 'expense' ? '💸' : t.type === 'income' ? '💰' : '🔄')}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                        <span style={{ color: isLoanTx ? '#ff8f1f' : '#ffa94d', fontSize: 12, whiteSpace: 'nowrap' }}>
                          {formatDateTime(new Date(t.occurredAt))}
                        </span>
                        <span style={{ color: 'var(--text-muted)', fontSize: 12, whiteSpace: 'nowrap' }}>
                          「{weekdayZh(new Date(t.occurredAt))}」
                        </span>
                        <span style={{ fontSize: 15 }}>
                          {t.category?.name ?? (t.type === 'transfer' ? '转账' : '未分类')}<LockBadge t={t} isViewer={isViewer} />
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                        {t.note && <ExpandableNote text={t.note} />}
                        {isLoanTx && (
                          <span
                            onClick={(e) => { e.stopPropagation(); navigate(`/loans/${t.loanId}`); }}
                            className="truncate"
                            style={{ marginLeft: 6, maxWidth: '100%', display: 'inline-block', verticalAlign: 'bottom', color: 'var(--primary)', cursor: 'pointer' }}
                          >
                            〔{t.loan?.name ?? '贷款'}〕
                          </span>
                        )}
                        {!!t.expensePlanId && (
                          <span
                            onClick={(e) => { e.stopPropagation(); navigate(`/expense-plans/${t.expensePlanId}`); }}
                            className="truncate"
                            style={{ marginLeft: 6, maxWidth: '100%', display: 'inline-block', verticalAlign: 'bottom', color: 'var(--primary)', cursor: 'pointer' }}
                          >
                            〔{t.expensePlan?.name ?? '支出计划'}〕
                          </span>
                        )}
                      </div>
                    </div>
                    <span style={{ fontSize: 14, fontWeight: 600, color: t.type === 'income' ? 'var(--income)' : 'var(--expense)' }}>
                      {t.type === 'income' ? '+' : '-'}¥{fmt(t.amount)}
                    </span>
                  </div>
                );

                // viewer：所有流水只读
                if (isViewer) return content;

                // 贷款流水：可复制、不可删除；普通流水：复制 + 删除
                return (
                  <SwipeAction
                    key={t.id}
                    rightActions={
                      isLockedTx
                        ? [
                            {
                              key: 'copy',
                              text: '复制',
                              color: 'primary',
                              onClick: () => handleCopy(t),
                            },
                          ]
                        : [
                            {
                              key: 'transfer',
                              text: '转移',
                              color: 'warning',
                              onClick: () => setTransferTx(t),
                            },
                            {
                              key: 'copy',
                              text: '复制',
                              color: 'primary',
                              onClick: () => handleCopy(t),
                            },
                            {
                              key: 'delete',
                              text: '删除',
                              color: 'danger',
                              onClick: () => handleDelete(t),
                            },
                          ]
                    }
                  >
                    {content}
                  </SwipeAction>
                );
              })}
            </div>
          );
        })}
          </>
        )}
        {!keyword.trim() && transactions.length === 0 && (
          <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>
            本月暂无流水，点击右下角记一笔
          </div>
        )}
      </div>
      </PullToRefresh>

      {/* 删除撤销提示条 */}
      <UndoToast pendingId={undoDelete.pendingId} label={undoDelete.label} onUndo={undoDelete.undo} />

      {/* 转移流水弹窗 */}
      <TransferLedgerPopup
        visible={!!transferTx}
        txId={transferTx?.id ?? ''}
        currentLedgerId={id}
        txType={(transferTx?.type as 'expense' | 'income' | 'transfer') ?? 'expense'}
        getContainer={() => pageRef.current ?? document.body}
        onClose={() => setTransferTx(null)}
      />

      {/* 编辑流水弹窗 */}
      <Popup
        visible={!!editing}
        onMaskClick={() => setEditing(null)}
        getContainer={() => pageRef.current ?? document.body}
        disableBodyScroll={isActive}
        bodyStyle={{ borderTopLeftRadius: 12, borderTopRightRadius: 12 }}
      >
        <div style={{ padding: 16 }}>
          <div style={{ textAlign: 'center', fontWeight: 600, fontSize: 16, marginBottom: 16 }}>编辑流水</div>

          {/* 类型切换 */}
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: 16 }}>
            <div style={{ width: 72, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0, lineHeight: '25.5px' }}>类型 <span style={{ color: 'var(--expense)' }}>*</span></div>
            <div style={{ flex: 1, display: 'flex', gap: 8 }}>
              {[
                { key: 'expense', label: '支出', color: 'var(--expense)' },
                { key: 'income', label: '收入', color: 'var(--income)' },
                { key: 'transfer', label: '转账', color: '#1677ff' },
              ].map((t) => (
                <div
                  key={t.key}
                  onClick={() => setEditForm((f) => ({ ...f, type: t.key, categoryId: '' }))}
                  style={{
                    flex: 1,
                    textAlign: 'center',
                    padding: '10px 0',
                    borderRadius: 8,
                    background: editForm.type === t.key ? t.color : 'var(--fill)',
                    color: editForm.type === t.key ? '#fff' : 'var(--text-secondary)',
                    fontWeight: editForm.type === t.key ? 600 : 400,
                  }}
                >
                  {t.label}
                </div>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'flex-start', marginBottom: 16 }}>
            <div style={{ width: 72, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0, lineHeight: '25.5px', marginTop: 6 }}>金额 <span style={{ color: 'var(--expense)' }}>*</span></div>
            <div style={{ flex: 1 }}>
              <AmountInput
                value={editForm.amount}
                onChange={(v) => setEditForm((f) => ({ ...f, amount: v }))}
                placeholder="0.00"
              />
            </div>
          </div>

          {editForm.type !== 'transfer' && (
            <div style={{ display: 'flex', alignItems: 'flex-start', marginBottom: 16 }}>
              <div style={{ width: 72, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0, lineHeight: '25.5px', marginTop: 6 }}>类别 <span style={{ color: 'var(--expense)' }}>*</span></div>
              <div style={{ flex: 1 }}>
                <ChoiceButtons
                  collapsible
                  options={typeCategories.map((c) => ({ label: c.name, value: c.id }))}
                  value={editForm.categoryId}
                  onChange={(v) => setEditForm((f) => ({ ...f, categoryId: String(v) }))}
                  onAdd={() => setQuickAddType(editForm.type === 'income' ? 'income' : 'expense')}
                />
              </div>
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', marginBottom: 16 }}>
            <div style={{ width: 72, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0, lineHeight: '25.5px' }}>时间 <span style={{ color: 'var(--expense)' }}>*</span></div>
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <DatePicker
                  precision="minute"
                  value={editForm.occurredAt ? new Date(editForm.occurredAt) : new Date()}
                  onConfirm={(v) => setEditForm((f) => ({ ...f, occurredAt: v.toISOString() }))}
                >
                  {(_value, actions) => (
                    <div
                      onClick={() => actions.open()}
                      style={{ background: 'var(--fill)', borderRadius: 8, padding: '10px 12px' }}
                    >
                      {editForm.occurredAt ? formatDateTime(new Date(editForm.occurredAt)) : '选择日期时间'}
                    </div>
                  )}
                </DatePicker>
              </div>
              <Button
                size="small"
                fill="outline"
                color="primary"
                onClick={() => {
                  hapticTap();
                  setEditForm((f) => ({ ...f, occurredAt: new Date().toISOString() }));
                }}
              >
                当前时间
              </Button>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'flex-start', marginBottom: 16 }}>
            <div style={{ width: 72, fontSize: 13, color: 'var(--text-secondary)', flexShrink: 0, lineHeight: '25.5px' }}>备注</div>
            <div style={{ flex: 1 }}>
              <ClearableTextArea
                value={editForm.note}
                onChange={(v) => setEditForm((f) => ({ ...f, note: v }))}
                placeholder="备注"
                maxLength={191}
                autoSize={{ minRows: 2, maxRows: 6 }}
              />
              {noteQuickFills.length > 0 && (
                <div style={{ marginTop: 8 }}>
                  <QuickFillChips
                    items={noteQuickFills.map((word) => ({
                      key: word,
                      label: word,
                      active: editForm.note === word,
                      onClick: () => setEditForm((f) => ({ ...f, note: word })),
                    }))}
                  />
                </div>
              )}
            </div>
          </div>

          <Button block color="primary" onClick={saveEdit}>保存</Button>
        </div>
      </Popup>

      <QuickAddCategoryPopup
        visible={quickAddType !== null}
        ledgerId={id}
        type={quickAddType ?? 'expense'}
        onClose={() => setQuickAddType(null)}
        onCreated={(c) => setEditForm((f) => ({ ...f, categoryId: c.id }))}
      />

      {/* 批量修改弹窗（类别/转移/备注） */}
      <BatchModifyPopup
        visible={batchModifyOpen}
        onClose={() => setBatchModifyOpen(false)}
        ledgerId={id}
        txIds={batchModifyTxIds}
        txIdsByType={batchModifyTxIdsByType}
        txSummary={batchModifyTxSummary}
        getContainer={() => pageRef.current ?? document.body}
        disableBodyScroll={isActive}
        onChanged={() => {
          setSelectedIds(new Set());
          refreshAll();
        }}
      />

      <TransactionFormPopup
        visible={!!copying}
        ledgerId={id}
        initial={copying ? {
          type: copying.type,
          categoryId: copying.categoryId ?? '',
          amount: copying.amount,
          note: copying.note ?? '',
          occurredAt: copying.occurredAt,
        } : undefined}
        onClose={() => setCopying(null)}
      />

      {/* 导入流水弹窗（居中） */}
      <CenterPopup
        visible={showImport}
        onMaskClick={() => setShowImport(false)}
        getContainer={() => pageRef.current ?? document.body}
        disableBodyScroll={isActive}
        bodyStyle={{ borderRadius: 12 }}
      >
        <div style={{ padding: 16, position: 'relative' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <Button size="mini" fill="outline" onClick={downloadTemplate}>下载模板</Button>
            <div style={{ fontWeight: 600, fontSize: 16 }}>导入流水</div>
            <span onClick={() => setShowImport(false)} style={{ fontSize: 22, color: 'var(--text-muted)', cursor: 'pointer', lineHeight: 1 }}>×</span>
          </div>
          <div className="text-secondary" style={{ fontSize: 12, marginBottom: 10 }}>
            支持本 app 模板（日期/类型/类别/金额）或随手记导出格式（自动识别，类别按二级分类创建）
          </div>

          <input
            ref={fileRef}
            type="file"
            accept=".xlsx"
            style={{ display: 'none' }}
            onChange={(e) => e.target.files?.[0] && handleImportFile(e.target.files[0])}
          />
          <Button block color="primary" onClick={() => fileRef.current?.click()}>
            选择 Excel 文件上传
          </Button>

          {importing && (
            <div
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                background: 'rgba(0,0,0,0.05)',
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                zIndex: 10,
              }}
            >
              <SpinLoading style={{ fontSize: 24, color: 'var(--primary)' }} />
              <div style={{ fontSize: 14, fontWeight: 600, marginLeft: 8 }}>正在导入...</div>
            </div>
          )}

          {importResult && (
            <div style={{ marginTop: 12 }}>
              {importResult.failed ? (
                <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 6, color: 'var(--expense)' }}>
                  {importResult.reason ?? '导入失败，未导入任何数据'}
                </div>
              ) : (
                <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 6 }}>
                  成功 {importResult.successCount} 笔
                  {importResult.errors.length > 0 ? `，失败 ${importResult.errors.length} 笔` : ''}
                </div>
              )}
              {importResult.errors.length > 0 && (
                <div style={{ maxHeight: '40vh', overflowY: 'auto' }}>
                  {importResult.errors.map((e, i) => (
                    <div key={i} style={{ fontSize: 13, color: 'var(--expense)', padding: '4px 0', borderBottom: '1px solid var(--border)' }}>
                      第 {e.row} 行：{e.message}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </CenterPopup>
    </div>
  );
}

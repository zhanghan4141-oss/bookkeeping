import { queryClient } from './queryClient';
import { useLedgerSelectionStore } from '../stores/ledgerSelection';
import { useStatLedgerSelection } from '../stores/statLedgerSelection';
import { useRepaymentLedgerSelection } from '../stores/repaymentLedgerSelection';
import { useLedgerPeriodStore } from '../stores/ledgerPeriod';

/**
 * 切换账号时重置所有用户相关的内存/持久化状态：
 * - queryClient 缓存：否则新账号首屏会先用上一个账号的缓存渲染 → 短暂闪现旧数据
 * - 各页账本选择 / 统计周期等用户级偏好（按账号隔离；空间分组选择除外，见下）
 * - 账本详情页右上周期偏好（localStorage）
 */
export function resetUserSession() {
  queryClient.clear();
  useLedgerSelectionStore.setState({ selectedIds: [], deselectedIds: [] });
  useStatLedgerSelection.setState({ selectedIds: [], deselectedIds: [] });
  useRepaymentLedgerSelection.setState({ selectedIds: [], deselectedIds: [] });
  useLedgerPeriodStore.setState({ period: 'month' });
  // 空间分组选择（useSpaceSelection）有意不重置：persist 记住上次使用的分组，
  // 重新登录后仍回到该分组；跨账号时残留的 spaceId 会由 Ledgers 页兜底归默认空间。
  localStorage.removeItem('ledger-detail-aggregation');
  localStorage.removeItem('ledger-detail-period');
  localStorage.removeItem('bookkeeping-repayment-enddate');
  localStorage.removeItem('bookkeeping-loans-sort');
  // 表单草稿（贷款/支出计划的名称、金额、期数等用户输入）
  localStorage.removeItem('expenseForm:draft');
  localStorage.removeItem('expenseForm:planDraft');
  localStorage.removeItem('loanForm:draft');
  localStorage.removeItem('loanForm:planDraft');
}
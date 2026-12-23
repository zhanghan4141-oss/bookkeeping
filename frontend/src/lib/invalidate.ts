import type { QueryClient } from '@tanstack/react-query';
import { syncReminderNotifications } from './reminderNotifications';
import { syncUpcomingWidgetIfNative } from './widgetSync';

/**
 * 财务数据变更后统一失效相关缓存，避免「操作完要手动刷新才显示最新数据」。
 * 覆盖：流水、统计、还款、贷款、账本汇总。
 * 记账、贷款增删改、提前还款、导入导出、分类增删等操作后调用。
 */
export function invalidateFinancialData(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: ['transactions'] });
  queryClient.invalidateQueries({ queryKey: ['stats'] });
  queryClient.invalidateQueries({ queryKey: ['repayments'] });
  queryClient.invalidateQueries({ queryKey: ['loans'] });
  queryClient.invalidateQueries({ queryKey: ['loan'] });
  queryClient.invalidateQueries({ queryKey: ['expense-plans'] });
  queryClient.invalidateQueries({ queryKey: ['expense-plan'] });
  queryClient.invalidateQueries({ queryKey: ['ledger-summaries'] });
  // 分类（含每个类别的流水数 _count.transactions）：流水增删改后数量会变
  queryClient.invalidateQueries({ queryKey: ['categories'] });
  // 财务数据变更后重排还款本地通知（原生 App 端）
  void syncReminderNotifications();
  // 财务数据变更后刷新桌面小组件的「未来待支出」（原生 App 端）
  void syncUpcomingWidgetIfNative();
}

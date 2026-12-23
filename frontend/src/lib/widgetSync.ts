import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { repaymentApi } from '../api/misc';
import { useAuthStore } from '../stores/auth';

/** 小组件读取的 SharedPreferences key（原生端 @capacitor/preferences 写入 CapacitorStorage） */
export const WIDGET_UPCOMING_KEY = 'widgetUpcoming';

interface UpcomingItem {
  /** 完整日期 YYYY-MM-DD，仅用于排序 */
  sort: string;
  /** 展示日期 MM-DD（跨年小组件不显示年份） */
  d: string;
  /** 名称（贷款名+期数 / 计划名 / 备注/类别名） */
  n: string;
  /** 金额 */
  a: number;
}

/**
 * 同步「未来 30 天待支出」到桌面小组件：
 * 合并待还款（贷款分期/提前还款）与待支出（未来支出流水，含支出计划自动生成的），
 * 取前 4 笔 + 总计，写入原生 SharedPreferences 供 Android Widget 读取。
 * 网页端写入 localStorage（Preferences 插件 web 实现），无副作用。
 */
export async function syncUpcomingWidget() {
  if (!useAuthStore.getState().accessToken) return;
  try {
    const { data } = await repaymentApi.upcoming(30);
    const items: UpcomingItem[] = [];

    // 待还款
    for (const g of data.daily ?? []) {
      for (const it of g.items ?? []) {
        const anyIt = it as Record<string, unknown>;
        const name = String(anyIt.loanName ?? '还款');
        const periodNo = anyIt.periodNo as number | undefined;
        items.push({
          sort: g.date ?? '',
          d: (g.date ?? '').slice(5),
          n: `${name} 第${periodNo ?? '?'}期${anyIt.borrowerName ? ` · ${anyIt.borrowerName}` : ''}`,
          a: Number(anyIt.remain ?? 0),
        });
      }
    }
    // 待支出（未来支出流水）
    for (const g of data.pendingExpense?.daily ?? []) {
      for (const it of g.items ?? []) {
        const anyIt = it as Record<string, unknown>;
        const planName = anyIt.expensePlanName as string | undefined;
        const periodNo = anyIt.expensePeriodNo as number | undefined;
        const name = planName
          ? `${planName} 第${periodNo ?? '?'}期`
          : String(anyIt.note || anyIt.categoryName || '支出');
        items.push({
          sort: g.date ?? '',
          d: (g.date ?? '').slice(5),
          n: name,
          a: Number(anyIt.amount ?? 0),
        });
      }
    }

    items.sort((a, b) => a.sort.localeCompare(b.sort));
    const total =
      Math.round(((Number(data.totalAmount) || 0) + (Number(data.pendingExpense?.totalAmount) || 0)) * 100) / 100;

    const payload = {
      u: Date.now(),
      t: total,
      c: items.length,
      // 小组件为可滚动列表，最多带 30 条；只暴露展示字段，不含排序字段
      items: items.slice(0, 30).map(({ d, n, a }) => ({ d, n, a })),
    };
    await Preferences.set({ key: WIDGET_UPCOMING_KEY, value: JSON.stringify(payload) });
  } catch {
    // 小组件数据是尽力而为：失败不影响主流程
  }
}

/** 原生 App 才有意义；网页端跳过（避免多余请求） */
export function syncUpcomingWidgetIfNative() {
  if (Capacitor.isNativePlatform()) {
    void syncUpcomingWidget();
  }
}
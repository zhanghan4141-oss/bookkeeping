package com.zhanghan.bookkeeping;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * 桌面小组件「待支出」：标题 + 可滚动列表（RemoteViewsService 填充，最多 30 条）。
 * 数据来自 WebView 侧 @capacitor/preferences 写入的 CapacitorStorage/widgetUpcoming。
 * 点击任意区域打开 App。
 */
public class UpcomingWidgetProvider extends AppWidgetProvider {

    static final String PREFS_NAME = "CapacitorStorage";
    static final String PREFS_KEY = "widgetUpcoming";

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        for (int id : appWidgetIds) {
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_upcoming);

            // 数据汇总（标题行 + 底部更新时间）
            int count = 0;
            double total = 0;
            long updated = 0;
            try {
                String raw = context
                    .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .getString(PREFS_KEY, null);
                if (raw != null && !raw.isEmpty()) {
                    JSONObject data = new JSONObject(raw);
                    count = data.optInt("c", 0);
                    total = data.optDouble("t", 0);
                    updated = data.optLong("u", 0);
                }
            } catch (Exception e) {
                // 忽略：走空态
            }

            views.setTextViewText(
                R.id.widget_count,
                count > 0 ? String.format(Locale.CHINA, "%d 笔 · ¥%.2f", count, total) : ""
            );
            views.setViewVisibility(R.id.widget_empty, count > 0 ? View.GONE : View.VISIBLE);
            views.setViewVisibility(R.id.widget_list, count > 0 ? View.VISIBLE : View.GONE);
            String time = updated > 0
                ? new SimpleDateFormat("HH:mm", Locale.CHINA).format(new Date(updated))
                : "";
            views.setTextViewText(
                R.id.widget_footer,
                time.isEmpty() ? "" : context.getString(R.string.widget_footer, time)
            );

            // 可滚动列表：RemoteViewsService 填充（Android 12+ 需显式指定可变 flag）
            Intent listIntent = new Intent(context, UpcomingWidgetService.class);
            listIntent.setData(android.net.Uri.parse(listIntent.toUri(Intent.URI_INTENT_SCHEME)));
            PendingIntent listPendingIntent;
            if (android.os.Build.VERSION.SDK_INT >= 31) {
                listPendingIntent = PendingIntent.getService(
                    context, 0, listIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
            } else {
                listPendingIntent = PendingIntent.getService(
                    context, 0, listIntent, PendingIntent.FLAG_UPDATE_CURRENT);
            }
            views.setRemoteAdapter(R.id.widget_list, listPendingIntent);
            // 列表行点击通过 PendingIntentTemplate 打开 App：
            // 行内 fill-in 意图要求模板可变（Android 12+ 必须 FLAG_MUTABLE，否则 fill-in 失效）
            views.setPendingIntentTemplate(R.id.widget_list, launchIntent(context, true));
            // 空态 / 整体点击也打开 App
            views.setOnClickPendingIntent(R.id.widget_root, launchIntent(context, false));

            manager.updateAppWidget(id, views);
        }
    }

    /** 数据更新后（App 写入 SharedPreferences）通知所有小组件刷新列表 */
    public static void notifyWidgets(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, UpcomingWidgetProvider.class));
        manager.notifyAppWidgetViewDataChanged(ids, R.id.widget_list);
    }

    /**
     * @param mutable 列表行 fill-in 模板必须可变（Android 12+ 要求），
     *                普通整块点击用不可变（安全默认）
     */
    private static PendingIntent launchIntent(Context context, boolean mutable) {
        Intent intent = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (intent == null) {
            intent = new Intent(context, MainActivity.class);
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (android.os.Build.VERSION.SDK_INT >= 31) {
            flags |= mutable ? PendingIntent.FLAG_MUTABLE : PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(context, 0, intent, flags);
    }
}

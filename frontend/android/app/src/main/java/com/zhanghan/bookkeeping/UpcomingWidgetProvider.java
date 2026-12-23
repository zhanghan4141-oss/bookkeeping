package com.zhanghan.bookkeeping;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * 桌面小组件「待支出」：读取 WebView 侧 @capacitor/preferences 写入的
 * CapacitorStorage/widgetUpcoming（未来 30 天待还款 + 待支出前 4 笔 + 总计），
 * 渲染为静态文本行。点击任意区域打开 App。
 */
public class UpcomingWidgetProvider extends AppWidgetProvider {

    static final String PREFS_NAME = "CapacitorStorage";
    static final String PREFS_KEY = "widgetUpcoming";
    static final int MAX_ROWS = 4;

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(PREFS_KEY, null);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_upcoming);
        renderData(context, views, raw);
        views.setOnClickPendingIntent(R.id.widget_root, launchIntent(context));

        for (int id : appWidgetIds) {
            manager.updateAppWidget(id, views);
        }
    }

    private static PendingIntent launchIntent(Context context) {
        Intent intent = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (intent == null) {
            intent = new Intent(context, MainActivity.class);
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        // API 31+ 必须显式声明 IMMUTABLE
        if (android.os.Build.VERSION.SDK_INT >= 31) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(context, 0, intent, flags);
    }

    private static void renderData(Context context, RemoteViews views, String raw) {
        try {
            if (raw == null || raw.isEmpty()) {
                views.setTextViewText(R.id.widget_count, "");
                views.setTextViewText(R.id.widget_row_0, context.getString(R.string.widget_empty));
                for (int i = 1; i < MAX_ROWS; i++) {
                    views.setViewVisibility(rowId(i), RemoteViews.GONE);
                }
                views.setViewVisibility(R.id.widget_row_0, RemoteViews.VISIBLE);
                views.setTextViewText(R.id.widget_footer, "");
                return;
            }

            JSONObject data = new JSONObject(raw);
            int count = data.optInt("c", 0);
            double total = data.optDouble("t", 0);
            JSONArray items = data.optJSONArray("items");

            views.setTextViewText(
                R.id.widget_count,
                count > 0 ? String.format(Locale.CHINA, "%d 笔 · ¥%.2f", count, total) : ""
            );

            int n = items == null ? 0 : Math.min(items.length(), MAX_ROWS);
            for (int i = 0; i < MAX_ROWS; i++) {
                int row = rowId(i);
                if (i < n) {
                    JSONObject it = items.getJSONObject(i);
                    String date = it.optString("d", "");
                    String name = it.optString("n", "");
                    double amount = it.optDouble("a", 0);
                    views.setTextViewText(
                        row,
                        String.format(Locale.CHINA, "%s  %s  ¥%.2f", date, name, amount)
                    );
                    views.setViewVisibility(row, RemoteViews.VISIBLE);
                } else {
                    views.setViewVisibility(row, RemoteViews.GONE);
                }
            }

            long updated = data.optLong("u", 0);
            String time = updated > 0
                ? new SimpleDateFormat("HH:mm", Locale.CHINA).format(new Date(updated))
                : "";
            views.setTextViewText(
                R.id.widget_footer,
                time.isEmpty() ? "" : context.getString(R.string.widget_footer, time)
            );
        } catch (Exception e) {
            views.setTextViewText(R.id.widget_row_0, context.getString(R.string.widget_empty));
            views.setTextViewText(R.id.widget_footer, "");
        }
    }

    private static int rowId(int i) {
        switch (i) {
            case 0: return R.id.widget_row_0;
            case 1: return R.id.widget_row_1;
            case 2: return R.id.widget_row_2;
            default: return R.id.widget_row_3;
        }
    }
}

package com.zhanghan.bookkeeping;

import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * 小组件「待支出」列表数据源：读取 WebView 侧写入的
 * CapacitorStorage/widgetUpcoming（未来 30 天待还款 + 待支出，最多 30 条）。
 */
public class UpcomingWidgetViewsFactory implements RemoteViewsService.RemoteViewsFactory {

    static final String PREFS_NAME = "CapacitorStorage";
    static final String PREFS_KEY = "widgetUpcoming";
    static final int MAX_ITEMS = 30;

    private final Context context;
    private final List<Item> items = new ArrayList<>();

    static class Item {
        final String date;
        final String name;
        final String amount;

        Item(String date, String name, String amount) {
            this.date = date;
            this.name = name;
            this.amount = amount;
        }
    }

    UpcomingWidgetViewsFactory(Context context) {
        this.context = context.getApplicationContext();
    }

    @Override
    public void onCreate() {
        onDataSetChanged();
    }

    @Override
    public void onDataSetChanged() {
        items.clear();
        try {
            String raw = context
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(PREFS_KEY, null);
            if (raw == null || raw.isEmpty()) return;
            JSONObject data = new JSONObject(raw);
            JSONArray arr = data.optJSONArray("items");
            if (arr == null) return;
            int n = Math.min(arr.length(), MAX_ITEMS);
            for (int i = 0; i < n; i++) {
                JSONObject it = arr.getJSONObject(i);
                items.add(new Item(
                    it.optString("d", ""),
                    it.optString("n", ""),
                    String.format(Locale.CHINA, "¥%.2f", it.optDouble("a", 0))
                ));
            }
        } catch (Exception e) {
            // 数据损坏时保持空列表，由小组件显示空态
        }
    }

    @Override
    public void onDestroy() {
        items.clear();
    }

    @Override
    public int getCount() {
        return items.size();
    }

    @Override
    public RemoteViews getViewAt(int position) {
        Item it = items.get(position);
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_upcoming_item);
        views.setTextViewText(R.id.widget_item_date, it.date);
        views.setTextViewText(R.id.widget_item_name, it.name);
        views.setTextViewText(R.id.widget_item_amount, it.amount);
        // 行点击打开 App（整个小组件共用同一 PendingIntent）
        Intent fillIn = new Intent();
        views.setOnClickFillInIntent(R.id.widget_item_root, fillIn);
        return views;
    }

    @Override
    public RemoteViews getLoadingView() {
        return null;
    }

    @Override
    public int getViewTypeCount() {
        return 1;
    }

    @Override
    public long getItemId(int position) {
        return position;
    }

    @Override
    public boolean hasStableIds() {
        return true;
    }
}

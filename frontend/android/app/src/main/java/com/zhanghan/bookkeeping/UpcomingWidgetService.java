package com.zhanghan.bookkeeping;

import android.content.Intent;
import android.widget.RemoteViewsService;

/** 小组件「待支出」列表数据服务 */
public class UpcomingWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new UpcomingWidgetViewsFactory(this);
    }
}

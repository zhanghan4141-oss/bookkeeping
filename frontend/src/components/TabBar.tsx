import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import KeepAlive from './KeepAlive';
import TransactionForm from '../pages/TransactionForm';
import { TabBar as AntdTabBar } from 'antd-mobile';
import {
  AddOutline,
  AppOutline,
  PayCircleOutline,
  HistogramOutline,
  UserOutline,
} from 'antd-mobile-icons';

// shift：中间「记一笔」按钮两侧的 tab 向各自外侧偏移，给中间按钮让出间距（避免贴太近）
const tabs = [
  { key: '/ledgers', title: '账本', icon: <AppOutline />, shift: 0 },
  { key: '/repayments', title: '还款', icon: <PayCircleOutline />, shift: -20 },
  { key: '/stats', title: '统计', icon: <HistogramOutline />, shift: 20 },
  { key: '/settings', title: '我的', icon: <UserOutline />, shift: 0 },
];

export default function TabBar() {
  const navigate = useNavigate();
  const location = useLocation();
  const current = tabs.find((t) => location.pathname.startsWith(t.key))?.key ?? '/ledgers';
  const [recordOpen, setRecordOpen] = useState(false);
  // 弹窗「打开或正在收起」期间都保持高 z-index：收起动画下滑时才不会盖住菜单栏
  const [recordActive, setRecordActive] = useState(false);

  // 记一笔打开期间在 body 上打标记，供 CSS 把其中的日期/时间选择器贴合到菜单栏上端
  // （Picker 弹层默认 portal 到 body，无法用弹窗内选择器定位）
  useEffect(() => {
    document.body.classList.toggle('record-open', recordActive);
    return () => document.body.classList.remove('record-open');
  }, [recordActive]);

  const toggleRecord = () => {
    if (recordOpen) {
      setRecordOpen(false); // 开始收起动画，recordActive 等 afterClose 再复位
    } else {
      setRecordActive(true);
      setRecordOpen(true);
    }
  };

  // 长按 App 图标快捷方式「记一笔」：通过 bookkeeping://record 唤起 → 直接弹出到记一笔
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let cleanup: (() => void) | undefined;
    CapacitorApp.addListener('appUrlOpen', ({ url }) => {
      if (url.startsWith('bookkeeping://record')) toggleRecord();
    }).then((h) => {
      cleanup = () => h.remove();
    });
    // 冷启动：App 由 shortcut 拉起时拿启动 URL
    CapacitorApp.getLaunchUrl().then((res) => {
      const url = res?.url;
      if (url?.startsWith('bookkeeping://record')) {
        setTimeout(() => toggleRecord(), 300); // 等首屏渲染完成
      }
    });
    return () => cleanup?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <div style={{ maxWidth: 520, margin: '0 auto' }}>
        <KeepAlive />
      </div>
      <div
        style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          maxWidth: 520,
          margin: '0 auto',
          background: 'var(--card)',
          borderTop: '1px solid var(--border)',
          // 记一笔弹窗打开或收起动画期间抬高到弹窗(1000/1010)之上，菜单栏不被遮罩压暗、也不被动画盖住
          zIndex: recordActive ? 1100 : 100,
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        <div style={{ position: 'relative', maxWidth: 520, margin: '0 auto' }}>
          <AntdTabBar activeKey={current}>
            {tabs.map((t) => (
              <AntdTabBar.Item
                key={t.key}
                icon={
                  <span
                    style={{
                      display: 'inline-flex',
                      transform: t.shift ? `translateX(${t.shift}px)` : undefined,
                    }}
                  >
                    {t.icon}
                  </span>
                }
                title={
                  <span
                    style={{
                      display: 'inline-block',
                      transform: t.shift ? `translateX(${t.shift}px)` : undefined,
                    }}
                  >
                    {t.title}
                  </span>
                }
                onClick={() => {
                  // 已在根路径时不重复跳转；否则（含再次点击当前激活 Tab 的深层子页）回到该 Tab 主页
                  if (location.pathname !== t.key) navigate(t.key);
                }}
              />
            ))}
          </AntdTabBar>

          {/* 中间「记一笔」凸起按钮：固定在还款/统计之间，替换原右下角悬浮按钮，不遮挡内容；点击开关全屏记账弹窗 */}
          <div
            onClick={toggleRecord}
            style={{
              position: 'absolute',
              left: '50%',
              top: -14,
              transform: 'translateX(-50%)',
              width: 48,
              height: 48,
              borderRadius: '50%',
              background: 'var(--primary)',
              color: '#fff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 3px 10px rgba(22, 119, 255, 0.35)',
              cursor: 'pointer',
            }}
          >
            <AddOutline fontSize={28} />
          </div>
        </div>
      </div>

      {/* 记一笔弹窗（始终挂载，visible 切换避免 StrictMode 下挂载即触发返回键关闭） */}
      <TransactionForm
        visible={recordOpen}
        onClose={() => setRecordOpen(false)}
        onClosed={() => setRecordActive(false)}
      />
    </>
  );
}

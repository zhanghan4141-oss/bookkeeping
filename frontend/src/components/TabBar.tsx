import { useLocation, useNavigate } from 'react-router-dom';
import KeepAlive from './KeepAlive';
import { TabBar as AntdTabBar, FloatingBubble } from 'antd-mobile';
import { AddOutline } from 'antd-mobile-icons';
import {
  AppOutline,
  PayCircleOutline,
  HistogramOutline,
  UserOutline,
} from 'antd-mobile-icons';

const tabs = [
  { key: '/ledgers', title: '账本', icon: <AppOutline /> },
  { key: '/repayments', title: '还款', icon: <PayCircleOutline /> },
  { key: '/stats', title: '统计', icon: <HistogramOutline /> },
  { key: '/settings', title: '我的', icon: <UserOutline /> },
];

export default function TabBar() {
  const navigate = useNavigate();
  const location = useLocation();
  const current = tabs.find((t) => location.pathname.startsWith(t.key))?.key ?? '/ledgers';
  // 记账表单页不显示全局「记一笔」按钮（避免在表单内再叠加）
  const isRecordPage =
    location.pathname === '/record' || /^\/ledgers\/[^/]+\/record$/.test(location.pathname);

  return (
    <>
      <div style={{ maxWidth: 520, margin: '0 auto' }}>
        <KeepAlive />
      </div>
      {!isRecordPage && (
        <FloatingBubble
          style={{
            '--initial-position-bottom': '90px',
            // 内容列最大 520px 居中：宽屏时让按钮贴内容列右缘，而不是浏览器窗口右缘
            '--initial-position-right': 'max(20px, calc((100vw - 520px) / 2 + 20px))',
          }}
          onClick={() => navigate('/record')}
        >
          <AddOutline fontSize={24} />
        </FloatingBubble>
      )}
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
          zIndex: 100,
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        <div style={{ maxWidth: 520, margin: '0 auto' }}>
          <AntdTabBar activeKey={current}>
            {tabs.map((t) => (
              <AntdTabBar.Item
                key={t.key}
                icon={t.icon}
                title={t.title}
                onClick={() => {
                  // 已在根路径时不重复跳转；否则（含再次点击当前激活 Tab 的深层子页）回到该 Tab 主页
                  if (location.pathname !== t.key) navigate(t.key);
                }}
              />
            ))}
          </AntdTabBar>
        </div>
      </div>
    </>
  );
}

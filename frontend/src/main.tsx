import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import AppErrorBoundary from './components/AppErrorBoundary';
import { queryClient } from './lib/queryClient';
import { applyTheme } from './lib/applyTheme';
import { effectiveDark } from './lib/theme';
import { useThemeStore } from './stores/themeStore';
import './index.css';

// 尽早应用主题（补齐 --primary-weak 等派生色；index.html 已预设 primary 与 data-theme 防闪烁）
{
  const s = useThemeStore.getState();
  applyTheme({ themeColor: s.themeColor, darkMode: effectiveDark(s.themeMode) });
}

// 页面回到前台（浏览器标签切换 / App 回前台）时失效财务数据缓存：
// 外部写入（MCP、其它设备、其它端）不经前端路由无法主动失效，此监听让返回页面即见最新数据。
// keep-alive 隐藏页的 query observer 仍活跃 → 失效后自动后台重查，返回时即为新数据。
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    void queryClient.invalidateQueries({ refetchType: 'active' });
  }
});

// 网页端（浏览器）注册 PWA Service Worker；App（Capacitor WebView）不注册，
// 避免本地资源被 Service Worker 缓存旧版本，导致覆盖安装后仍显示旧界面
if (Capacitor.isNativePlatform()) {
  // App WebView：主动注销旧版本残留的 SW + 清缓存兜底。
  // 覆盖安装不清 WebView 缓存，旧版本注册的 SW 会继续拦截页面返回旧界面，
  // 这里在启动时注销并清空缓存，彻底摆脱旧 SW。
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then((regs) => {
      regs.forEach((r) => r.unregister());
    });
  }
  if ('caches' in window) {
    caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))));
  }
} else {
  registerSW({ immediate: true });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppErrorBoundary>
          <App />
        </AppErrorBoundary>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);

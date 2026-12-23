import { useEffect, useState } from 'react';
import type { ThemeMode } from '../stores/themeStore';

/** 非组件场景（如 main.tsx 启动早期）：根据 themeMode 计算当前是否深色 */
export function effectiveDark(mode: ThemeMode): boolean {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
}

/** 订阅系统深色偏好变化（跟随系统时切换深色自动生效，无需刷新） */
function useSystemDark(): boolean {
  const [systemDark, setSystemDark] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);
  return systemDark;
}

/** 组件内获取「生效的深色模式」：const darkMode = useThemeModeDark(themeMode) */
export function useThemeModeDark(mode: ThemeMode): boolean {
  const systemDark = useSystemDark();
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  return systemDark;
}

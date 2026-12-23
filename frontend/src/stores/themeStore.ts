import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const THEME_COLORS = [
  { key: 'blue', value: '#1677ff', label: '蓝色' },
  { key: 'green', value: '#00b578', label: '绿色' },
  { key: 'purple', value: '#722ed1', label: '紫色' },
  { key: 'orange', value: '#fa8c16', label: '橙色' },
  { key: 'pink', value: '#eb2f96', label: '粉色' },
  { key: 'gray', value: '#666666', label: '深灰' },
];

/** 深色模式来源：跟随系统 / 手动浅色 / 手动深色 */
export type ThemeMode = 'system' | 'light' | 'dark';

interface ThemeState {
  /** 主题主色（hex） */
  themeColor: string;
  /** 深色模式来源 */
  themeMode: ThemeMode;
  setThemeColor: (c: string) => void;
  setThemeMode: (m: ThemeMode) => void;
}

/**
 * 主题偏好（主题色 + 深色模式来源）。持久化到 localStorage，由 applyTheme 应用到 DOM。
 */
export const useThemeStore = create<ThemeState>()(
  persist(
    (set) => ({
      themeColor: '#1677ff',
      themeMode: 'system',
      setThemeColor: (c) => set({ themeColor: c }),
      setThemeMode: (m) => set({ themeMode: m }),
    }),
    {
      name: 'bookkeeping-theme',
      version: 1,
      // 旧版本存的是布尔 darkMode → 迁移为 themeMode
      migrate: (persisted: unknown) => {
        const raw = persisted as { state?: any } | Record<string, any> | null;
        const src =
          raw && typeof raw === 'object' && 'state' in (raw as any) && (raw as any).state
            ? (raw as any).state
            : (raw ?? {});
        const mode: ThemeMode =
          typeof src.themeMode === 'string' ? src.themeMode : src.darkMode ? 'dark' : 'light';
        return { ...src, themeMode: mode };
      },
    },
  ),
);

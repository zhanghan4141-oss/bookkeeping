import { create } from 'zustand';

interface AppUpdateState {
  /** 是否正在下载更新包（显示遮罩） */
  downloading: boolean;
  /** 下载进度 0-1；-1 表示无法获取总量（不确定进度，显示转圈） */
  progress: number;
  /** 当前阶段文案 */
  status: string;
  startDownload: () => void;
  setProgress: (p: number) => void;
  setStatus: (s: string) => void;
  finishDownload: () => void;
}

/**
 * App 内更新下载状态（非持久化）：appUpdate.ts 在下载 APK 时更新，
 * AppUpdateOverlay 组件据此显示进度条遮罩。
 */
export const useAppUpdateStore = create<AppUpdateState>((set) => ({
  downloading: false,
  progress: -1,
  status: '',
  startDownload: () => set({ downloading: true, progress: -1, status: '正在下载更新包…' }),
  setProgress: (p) => set({ progress: p }),
  setStatus: (s) => set({ status: s }),
  finishDownload: () => set({ downloading: false, progress: -1, status: '' }),
}));

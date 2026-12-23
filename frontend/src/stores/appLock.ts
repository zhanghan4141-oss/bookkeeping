import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * 应用锁（设备本地，不与服务端同步）：
 * - enabled/pinHash 持久化（localStorage / 原生 SharedPreferences）
 * - locked 为会话态：App 启动默认锁定，解锁后置 false；退到后台再回来时重新锁定
 */
interface AppLockState {
  enabled: boolean;
  /** SHA-256(pin)，不存明文 */
  pinHash: string | null;
  setPin: (hash: string) => void;
  clearPin: () => void;
}

export const useAppLockStore = create<AppLockState>()(
  persist(
    (set) => ({
      enabled: false,
      pinHash: null,
      setPin: (pinHash) => set({ enabled: true, pinHash }),
      clearPin: () => set({ enabled: false, pinHash: null }),
    }),
    { name: 'bookkeeping-app-lock' },
  ),
);

interface LockGateState {
  locked: boolean;
  lock: () => void;
  unlock: () => void;
}

/** 会话级锁定状态（不持久化：每次启动 App 都要求解锁） */
export const useLockGateStore = create<LockGateState>()((set) => ({
  locked: true,
  lock: () => set({ locked: true }),
  unlock: () => set({ locked: false }),
}));

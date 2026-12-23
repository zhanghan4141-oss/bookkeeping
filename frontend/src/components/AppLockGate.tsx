import { useEffect, useState } from 'react';
import PinPad from './PinPad';
import { hashPin } from '../lib/pinHash';
import { useAppLockStore, useLockGateStore } from '../stores/appLock';
import { hapticTap } from '../lib/haptic';

/**
 * 应用锁全屏遮罩：启用且处于锁定态时覆盖整个 App（登录后才会渲染，登录页不受锁保护）。
 * - 启动时默认锁定
 * - 退到后台再回到前台时重新锁定
 */
export default function AppLockGate() {
  const enabled = useAppLockStore((s) => s.enabled);
  const pinHash = useAppLockStore((s) => s.pinHash);
  const locked = useLockGateStore((s) => s.locked);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState(false);

  // 回到前台时重新锁定（后台切回 = 离开过 App）
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        useLockGateStore.getState().lock();
        setAttempt((a) => a + 1);
        setError(false);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  if (!enabled || !pinHash || !locked) return null;

  const handleComplete = async (pin: string) => {
    const h = await hashPin(pin);
    if (h === useAppLockStore.getState().pinHash) {
      useLockGateStore.getState().unlock();
      setError(false);
      hapticTap();
    } else {
      setError(true);
      setAttempt((a) => a + 1);
      hapticTap();
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 3000,
        background: 'var(--bg)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        padding: 24,
      }}
    >
      <div style={{ fontSize: 34, marginBottom: 4 }}>🔒</div>
      <div style={{ fontSize: 17, fontWeight: 600 }}>输入密码解锁</div>
      <div style={{ fontSize: 13, color: error ? 'var(--expense)' : 'var(--text-muted)', marginBottom: 20, minHeight: 18 }}>
        {error ? '密码错误，请重试' : '请输入 4 位数字密码'}
      </div>
      <PinPad key={attempt} error={error} onComplete={handleComplete} />
    </div>
  );
}

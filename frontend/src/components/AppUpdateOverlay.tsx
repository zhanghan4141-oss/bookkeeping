import { ProgressBar, SpinLoading } from 'antd-mobile';
import { useAppUpdateStore } from '../stores/appUpdateStore';

/**
 * App 内更新下载遮罩：下载更新包时显示进度条（无法获取总量则转圈），
 * 用全屏遮罩阻止下载期间的误操作（此前只有 Toast，用户看不到进度也点不到取消）。
 */
export default function AppUpdateOverlay() {
  const downloading = useAppUpdateStore((s) => s.downloading);
  const progress = useAppUpdateStore((s) => s.progress);
  const status = useAppUpdateStore((s) => s.status);

  if (!downloading) return null;

  const indeterminate = progress < 0;
  const percent = Math.round(Math.max(0, Math.min(1, progress)) * 100);

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(0, 0, 0, 0.5)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        zIndex: 2000,
      }}
    >
      <div
        style={{
          width: 280,
          maxWidth: '80vw',
          background: 'var(--card)',
          borderRadius: 12,
          padding: '24px 20px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 16,
        }}
      >
        <div style={{ fontWeight: 600, fontSize: 16, color: 'var(--text)' }}>{status || '正在下载更新包…'}</div>

        {indeterminate ? (
          <SpinLoading style={{ fontSize: 32, color: 'var(--primary)' }} />
        ) : (
          <ProgressBar
            percent={percent}
            rounded
            text={(p) => `${Math.round(p)}%`}
            style={{ width: '100%', '--track-width': '8px' as string }}
          />
        )}

        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>下载过程中请勿关闭应用</div>
      </div>
    </div>
  );
}

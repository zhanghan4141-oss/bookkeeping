import { useContext, useRef, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button, CenterPopup, ImageViewer, Input, List, NavBar, Stepper, Switch, Toast } from 'antd-mobile';
import SelectDropdown from '../components/SelectDropdown';
import InlineEditName from '../components/InlineEditName';
import PinPad from '../components/PinPad';
import LedgerSelectPopup from '../components/LedgerSelectPopup';
import { Capacitor } from '@capacitor/core';
import api from '../api/client';
import { authApi } from '../api/auth';
import { ledgerApi } from '../api/ledger';
import { spaceApi } from '../api/space';
import { settingsApi } from '../api/misc';
import { checkAppUpdate } from '../lib/appUpdate';
import { downloadApk } from '../lib/downloadApk';
import { compressImageToDataUrl } from '../lib/imageCompress';
import { formatDate } from '../lib/format';
import { hashPin } from '../lib/pinHash';
import { hapticTap } from '../lib/haptic';
import { TabActiveContext } from '../components/KeepAlive';
import { useAuthStore } from '../stores/auth';
import { useAppLockStore, useLockGateStore } from '../stores/appLock';
import { useThemeStore, THEME_COLORS } from '../stores/themeStore';
import { useBusy } from '../hooks/useBusy';
import { usePopupBack } from '../hooks/usePopupBack';
import type { Ledger, ReminderSetting, UserSpace } from '../types';

export default function Settings() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const pageRef = useRef<HTMLDivElement>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const isActive = useContext(TabActiveContext);
  const logout = useAuthStore((s) => s.logout);
  const themeColor = useThemeStore((s) => s.themeColor);
  const themeMode = useThemeStore((s) => s.themeMode);
  const setThemeColor = useThemeStore((s) => s.setThemeColor);
  const setThemeMode = useThemeStore((s) => s.setThemeMode);
  const [showExport, setShowExport] = useState(false);
  const [exportLedgerIds, setExportLedgerIds] = useState<string[]>([]);
  const [exportFormat, setExportFormat] = useState<'excel' | 'json'>('excel');
  const [viewerOpen, setViewerOpen] = useState(false);
  const [showChangePwd, setShowChangePwd] = useState(false);
  const [oldPwd, setOldPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [changingPwd, setChangingPwd] = useState(false);
  // 全量导出耗时较长，按钮转圈防重复点击
  const { busy: exportBusy, run: runExport } = useBusy();

  usePopupBack(viewerOpen, () => setViewerOpen(false));
  usePopupBack(showChangePwd, () => setShowChangePwd(false));

  const { data: setting, refetch } = useQuery({
    queryKey: ['settings', 'reminder'],
    queryFn: async () => (await settingsApi.getReminder()).data as ReminderSetting,
  });

  const { data: ledgers = [] } = useQuery({
    queryKey: ['ledgers'],
    queryFn: async () => (await ledgerApi.list()).data as Ledger[],
  });

  const { data: spaces = [] } = useQuery({
    queryKey: ['spaces'],
    queryFn: async () => (await spaceApi.list()).data as UserSpace[],
  });

  const handleLogout = () => {
    // 退出登录后重新上锁（应用锁开启时，重新登录需再次解锁）
    useLockGateStore.getState().lock();
    logout();
    navigate('/login', { replace: true });
  };

  // 昵称快速修改
  const handleNicknameSave = async (nickname: string) => {
    const { data } = await authApi.updateProfile({ nickname });
    setUser({ ...user!, nickname: data.nickname, avatarUrl: data.avatarUrl });
    Toast.show({ content: '已保存' });
  };

  // 头像选择 → 压缩 → 保存
  const handleAvatarPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // 允许连续选同一张图
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      Toast.show({ content: '请选择图片文件' });
      return;
    }
    try {
      const dataUrl = await compressImageToDataUrl(file);
      const { data } = await authApi.updateProfile({ avatarUrl: dataUrl });
      setUser({ ...user!, nickname: data.nickname, avatarUrl: data.avatarUrl });
      Toast.show({ content: '头像已更新' });
    } catch (err: any) {
      Toast.show({ content: err?.response?.data?.message ?? '头像更新失败' });
    }
  };

  const save = async (patch: Partial<ReminderSetting>) => {
    try {
      await settingsApi.updateReminder(patch);
      refetch();
      Toast.show({ content: '已保存' });
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '保存失败' });
    }
  };

  const openExport = () => {
    setExportLedgerIds([]);
    setExportFormat('excel');
    setShowExport(true);
  };

  const openChangePwd = () => {
    setOldPwd('');
    setNewPwd('');
    setConfirmPwd('');
    setShowChangePwd(true);
  };

  const doChangePassword = async () => {
    if (!oldPwd) {
      Toast.show({ content: '请输入原密码' });
      return;
    }
    if (newPwd.length < 6) {
      Toast.show({ content: '新密码至少 6 位' });
      return;
    }
    if (newPwd !== confirmPwd) {
      Toast.show({ content: '两次输入的新密码不一致' });
      return;
    }
    setChangingPwd(true);
    try {
      await authApi.changePassword({ oldPassword: oldPwd, newPassword: newPwd });
      Toast.show({ content: '密码已修改，请重新登录' });
      setShowChangePwd(false);
      // 改密码已吊销所有旧 refresh token，本地会话失效 → 退出重新登录
      handleLogout();
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '修改失败' });
    } finally {
      setChangingPwd(false);
    }
  };

  // ===== 应用锁设置（开/关/改密码，PIN 弹窗流程）=====
  const appLockEnabled = useAppLockStore((s) => s.enabled);
  // set1=输入新密码 set2=再次确认 off=验证后关闭 change=验证旧密码后重设
  const [lockMode, setLockMode] = useState<'set1' | 'set2' | 'off' | 'change' | null>(null);
  const [lockFirstPin, setLockFirstPin] = useState('');
  const [lockError, setLockError] = useState(false);
  const [lockAttempt, setLockAttempt] = useState(0);

  usePopupBack(lockMode !== null, () => {
    setLockMode(null);
    setLockError(false);
    setLockFirstPin('');
  });

  const handleLockPin = async (pin: string) => {
    const { pinHash, setPin: savePin, clearPin: removePin } = useAppLockStore.getState();
    if (lockMode === 'set1') {
      setLockFirstPin(pin);
      setLockError(false);
      setLockAttempt((a) => a + 1);
      setLockMode('set2');
      return;
    }
    if (lockMode === 'set2') {
      if (pin !== lockFirstPin) {
        Toast.show({ content: '两次输入不一致，请重新设置' });
        setLockFirstPin('');
        setLockError(true);
        setLockAttempt((a) => a + 1);
        setLockMode('set1');
        return;
      }
      savePin(await hashPin(pin));
      // 刚开启不立即上锁（用户正在设置中），下次启动/回前台生效
      useLockGateStore.getState().unlock();
      setLockMode(null);
      setLockFirstPin('');
      Toast.show({ content: '应用锁已开启' });
      return;
    }
    // off / change：先验证当前密码
    if ((await hashPin(pin)) !== pinHash) {
      setLockError(true);
      setLockAttempt((a) => a + 1);
      return;
    }
    if (lockMode === 'off') {
      removePin();
      setLockMode(null);
      Toast.show({ content: '应用锁已关闭' });
      return;
    }
    // change → 进入重设流程
    setLockError(false);
    setLockAttempt((a) => a + 1);
    setLockFirstPin('');
    setLockMode('set1');
  };

  const toggleExportLedger = (id: string) => {
    setExportLedgerIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const toggleExportSpace = (spaceIds: string[]) => {
    setExportLedgerIds((prev) => {
      const allSelected = spaceIds.length > 0 && spaceIds.every((id) => prev.includes(id));
      if (allSelected) return prev.filter((id) => !spaceIds.includes(id));
      const next = new Set(prev);
      spaceIds.forEach((id) => next.add(id));
      return Array.from(next);
    });
  };

  const selectAllExportLedgers = () => setExportLedgerIds(ledgers.map((l) => l.id));
  const clearExportLedgers = () => setExportLedgerIds([]);

  const doExport = async () => {
    if (exportLedgerIds.length === 0) {
      Toast.show({ content: '请选择要导出的账本' });
      return;
    }
    try {
      const res = await api.get('/export/all', {
        params: { ledgerIds: exportLedgerIds.join(','), format: exportFormat },
        responseType: 'blob',
      });
      const ext = exportFormat === 'json' ? 'json' : 'xlsx';
      const mime =
        exportFormat === 'json'
          ? 'application/json'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      // 明确指定 blob 类型，避免部分浏览器（尤其移动端）丢失 MIME 导致文件被识别为未知类型
      const blob = new Blob([res.data], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      // 用英文文件名，避免中文导致移动端下载时后缀丢失
      const now = new Date();
      const dateStr = formatDate(now).replace(/-/g, '');
      const p = (n: number) => String(n).padStart(2, '0');
      const timeStr = `${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
      a.download = `bookkeeping_${dateStr}_${timeStr}.${ext}`;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setShowExport(false);
      Toast.show({ content: '已导出' });
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '导出失败' });
    }
  };

  return (
    <div className="page" ref={pageRef}>
      <NavBar
        back={null}
        style={{ background: 'var(--card)' }}
        right={
          <span
            style={{ fontSize: 14, color: 'var(--primary)', cursor: 'pointer' }}
            onClick={() => {
              // App 内：检测更新；Web/PWA：仍提供下载 App 入口
              if (Capacitor.isNativePlatform()) {
                checkAppUpdate({ notifyNoUpdate: true });
                return;
              }
              downloadApk();
            }}
          >
            {Capacitor.isNativePlatform() ? '检测更新' : '下载 App'}
          </span>
        }
      >
        我的
      </NavBar>

      <div style={{ padding: 16 }}>
        <div
          style={{
            background: 'var(--card)',
            borderRadius: 12,
            padding: '6px 16px',
            marginBottom: 12,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <InlineEditName
              value={user?.nickname ?? ''}
              style={{ fontSize: 22, fontWeight: 700, display: 'inline-block', maxWidth: 220 }}
              emptyToast="昵称不能为空"
              onSave={handleNicknameSave}
            />
            <div className="text-secondary" style={{ fontSize: 14 }}>{user?.email}</div>
          </div>
          {/* 头像：点击查看大图（无头像时点击=设置）；右下角相机角标更换头像。
              88px 大头像通过上下负边距溢出到卡片外，卡片高度相应缩小 */}
          <div style={{ position: 'relative', width: 88, height: 88, flexShrink: 0, margin: '-14px 0' }}>
            <div
              role="button"
              onClick={() => {
                if (user?.avatarUrl) {
                  setViewerOpen(true);
                } else {
                  avatarInputRef.current?.click();
                }
              }}
              style={{
                width: '100%',
                height: '100%',
                borderRadius: '50%',
                overflow: 'hidden',
                background: 'var(--primary-weak)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                color: 'var(--primary)',
                fontSize: 32,
                fontWeight: 700,
              }}
            >
              {user?.avatarUrl ? (
                <img src={user.avatarUrl} alt="头像" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : (
                <span>{(user?.nickname ?? '?').slice(0, 1)}</span>
              )}
            </div>
            {/* 相机角标：点击更换头像 */}
            <div
              role="button"
              title="更换头像"
              onClick={(e) => {
                e.stopPropagation();
                avatarInputRef.current?.click();
              }}
              style={{
                position: 'absolute',
                right: -2,
                bottom: -2,
                width: 26,
                height: 26,
                borderRadius: '50%',
                background: 'var(--primary)',
                border: '2px solid var(--card)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 16,
                fontWeight: 600,
                cursor: 'pointer',
                lineHeight: 1,
              }}
            >
              +
            </div>
          </div>
        </div>
        <input
          ref={avatarInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={handleAvatarPick}
        />

        <div style={{ fontWeight: 600, marginBottom: 8 }}>还款提醒设置</div>
        <List style={{ borderRadius: 12, overflow: 'hidden', marginBottom: 16 }}>
          <List.Item
            extra={
              <Stepper
                min={1}
                max={30}
                value={setting?.leadDays ?? 3}
                onChange={(v) => save({ leadDays: v })}
              />
            }
          >
            提前提醒天数
          </List.Item>
          <List.Item
            extra={
              <Switch
                checked={setting?.inappEnabled ?? true}
                onChange={(v) => save({ inappEnabled: v })}
              />
            }
          >
            站内提醒
          </List.Item>
          <List.Item
            extra={
              <Switch
                checked={setting?.pushEnabled ?? true}
                onChange={(v) => save({ pushEnabled: v })}
              />
            }
          >
            App 推送提醒
          </List.Item>
          {setting?.pushEnabled && (
            <List.Item
              extra={
                <SelectDropdown
                  value={setting?.remindTime ?? '08:00'}
                  options={[
                    { label: '08:00', value: '08:00' },
                    { label: '09:00', value: '09:00' },
                    { label: '12:00', value: '12:00' },
                    { label: '20:00', value: '20:00' },
                  ]}
                  onChange={(v) => save({ remindTime: v })}
                  triggerStyle={{ padding: '6px 10px' }}
                />
              }
            >
              提醒时间
            </List.Item>
          )}
          <List.Item
            extra={
              <Switch
                checked={setting?.emailEnabled ?? false}
                onChange={(v) => save({ emailEnabled: v })}
              />
            }
          >
            邮件提醒
          </List.Item>
        </List>

        {setting?.emailEnabled && (
          <List style={{ borderRadius: 12, overflow: 'hidden', marginBottom: 16 }}>
            <List.Item>
              <Input
                placeholder="提醒邮箱"
                defaultValue={setting?.email ?? ''}
                onBlur={(e) => {
                  const email = e.target.value.trim();
                  if (email && email !== setting?.email) save({ email });
                }}
              />
            </List.Item>
          </List>
        )}

        <div style={{ fontWeight: 600, marginBottom: 8 }}>通用</div>
        <List style={{ borderRadius: 12, overflow: 'hidden', marginBottom: 16 }}>
          <List.Item
            extra={
              <div style={{ display: 'flex', gap: 8 }}>
                {THEME_COLORS.map((c) => (
                  <div
                    key={c.key}
                    onClick={() => setThemeColor(c.value)}
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: '50%',
                      background: c.value,
                      cursor: 'pointer',
                      boxShadow:
                        themeColor === c.value
                          ? '0 0 0 2px var(--card), 0 0 0 4px ' + c.value
                          : undefined,
                    }}
                  />
                ))}
              </div>
            }
          >
            主题色
          </List.Item>
          <List.Item
            extra={
              <div style={{ display: 'flex', gap: 8 }}>
                {([
                  ['system', '跟随系统'],
                  ['light', '浅色'],
                  ['dark', '深色'],
                ] as const).map(([m, label]) => (
                  <div
                    key={m}
                    role="button"
                    onClick={() => setThemeMode(m)}
                    style={{
                      padding: '4px 10px',
                      borderRadius: 12,
                      background: themeMode === m ? 'var(--primary)' : 'var(--fill)',
                      color: themeMode === m ? '#fff' : 'var(--text-secondary)',
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                  >
                    {label}
                  </div>
                ))}
              </div>
            }
          >
            深色模式
          </List.Item>
          <List.Item
            extra={
              <Switch
                checked={appLockEnabled}
                onChange={(v) => {
                  hapticTap();
                  if (v) {
                    setLockMode('set1');
                  } else {
                    setLockMode('off');
                  }
                }}
              />
            }
          >
            应用锁
          </List.Item>
          {appLockEnabled && (
            <List.Item
              onClick={() => {
                hapticTap();
                setLockMode('change');
              }}
              extra={<span style={{ color: 'var(--text-muted)', fontSize: 13 }}>›</span>}
            >
              修改应用锁密码
            </List.Item>
          )}
          <List.Item
            onClick={openChangePwd}
            extra={<span style={{ color: 'var(--text-muted)', fontSize: 13 }}>›</span>}
          >
            修改登录密码
          </List.Item>
          <List.Item
            onClick={() => navigate('/settings/ledgers')}
            extra={<span style={{ color: 'var(--text-muted)', fontSize: 13 }}>›</span>}
          >
            账本管理
          </List.Item>
          <List.Item
            onClick={() => navigate('/settings/audit-logs')}
            extra={<span style={{ color: 'var(--text-muted)', fontSize: 13 }}>›</span>}
          >
            日志查询
          </List.Item>
          <List.Item
            onClick={() => navigate('/settings/mcp-tokens')}
            extra={<span style={{ color: 'var(--text-muted)', fontSize: 13 }}>›</span>}
          >
            MCP 授权
          </List.Item>
          <List.Item
            onClick={openExport}
            extra={<span style={{ color: 'var(--text-muted)', fontSize: 13 }}>›</span>}
          >
            导出数据
          </List.Item>
        </List>

        <Button block color="danger" fill="outline" onClick={handleLogout}>
          退出登录
        </Button>
      </div>

      {/* 导出数据弹窗（账本按空间分组，格式同统计页账本选择） */}
      <LedgerSelectPopup
        visible={showExport}
        onClose={() => setShowExport(false)}
        ledgers={ledgers}
        spaces={spaces}
        selectedIds={exportLedgerIds}
        onToggle={toggleExportLedger}
        onToggleSpace={toggleExportSpace}
        onSelectAll={selectAllExportLedgers}
        onSelectNone={clearExportLedgers}
        getContainer={() => pageRef.current ?? document.body}
        title="选择账本"
        style={{ '--min-width': '90vw', '--max-width': '90vw' } as CSSProperties}
      >
        <div style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '12px 0 6px' }}>格式</div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          {[
            { key: 'excel', label: 'Excel' },
            { key: 'json', label: 'JSON（备份）' },
          ].map((f) => (
            <div
              key={f.key}
              onClick={() => setExportFormat(f.key as 'excel' | 'json')}
              style={{
                flex: 1,
                textAlign: 'center',
                padding: '8px 0',
                borderRadius: 8,
                background: exportFormat === f.key ? 'var(--primary)' : 'var(--fill)',
                color: exportFormat === f.key ? '#fff' : 'var(--text-secondary)',
                fontSize: 13,
              }}
            >
              {f.label}
            </div>
          ))}
        </div>
        <Button block color="primary" loading={exportBusy} onClick={() => runExport(doExport)}>
          导出
        </Button>
      </LedgerSelectPopup>

      {/* 修改登录密码弹窗 */}
      <CenterPopup
        visible={showChangePwd}
        onMaskClick={() => setShowChangePwd(false)}
        getContainer={() => pageRef.current ?? document.body}
        disableBodyScroll={isActive}
        bodyStyle={{ borderRadius: 12 }}
      >
        <div style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 16 }}>修改登录密码</h3>
          <List style={{ borderRadius: 12, overflow: 'hidden', marginBottom: 16 }}>
            <List.Item>
              <Input
                type="password"
                placeholder="原密码"
                value={oldPwd}
                onChange={(v) => setOldPwd(v)}
              />
            </List.Item>
            <List.Item>
              <Input
                type="password"
                placeholder="新密码（至少 6 位）"
                value={newPwd}
                onChange={(v) => setNewPwd(v)}
              />
            </List.Item>
            <List.Item>
              <Input
                type="password"
                placeholder="再次输入新密码"
                value={confirmPwd}
                onChange={(v) => setConfirmPwd(v)}
              />
            </List.Item>
          </List>
          <Button block color="primary" loading={changingPwd} onClick={doChangePassword}>
            确认修改
          </Button>
        </div>
      </CenterPopup>

      {/* 应用锁密码弹窗（开/关/改密码共用） */}
      <CenterPopup
        visible={lockMode !== null}
        onMaskClick={() => {
          setLockMode(null);
          setLockError(false);
          setLockFirstPin('');
        }}
        getContainer={() => pageRef.current ?? document.body}
        disableBodyScroll={isActive}
        bodyStyle={{ borderRadius: 12 }}
      >
        <div style={{ padding: 24, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <h3 style={{ marginBottom: 4 }}>
            {lockMode === 'set1' && '设置 4 位数字密码'}
            {lockMode === 'set2' && '再次输入确认'}
            {lockMode === 'off' && '输入密码关闭应用锁'}
            {lockMode === 'change' && '输入当前密码'}
          </h3>
          <div
            style={{
              fontSize: 13,
              color: lockError ? 'var(--expense)' : 'var(--text-muted)',
              marginBottom: 20,
              minHeight: 18,
            }}
          >
            {lockError ? '密码错误，请重试' : lockMode === 'set2' ? '与上次输入一致才能开启' : '启用后打开 App 需输入密码'}
          </div>
          <PinPad key={`${lockMode}-${lockAttempt}`} error={lockError} onComplete={handleLockPin} />
        </div>
      </CenterPopup>

      {/* 头像大图查看（声明式，走 usePopupBack，返回键先关图） */}
      <ImageViewer
        image={user?.avatarUrl ?? ''}
        visible={viewerOpen}
        onClose={() => setViewerOpen(false)}
        getContainer={() => pageRef.current ?? document.body}
      />
    </div>
  );
}

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Form, Input, Toast } from 'antd-mobile';
import { Capacitor } from '@capacitor/core';
import { authApi } from '../api/auth';
import { useAuthStore } from '../stores/auth';
import { downloadApk } from '../lib/downloadApk';
import { resetUserSession } from '../lib/resetSession';

/** 常用邮箱后缀：聚焦邮箱输入框时提供快捷补全 */
const EMAIL_SUFFIXES = ['@qq.com', '@163.com', '@126.com', '@gmail.com', '@outlook.com', '@icloud.com', '@foxmail.com'];

export default function Login() {
  const navigate = useNavigate();
  const setAuth = useAuthStore((s) => s.setAuth);
  const [isRegister, setIsRegister] = useState(false);
  const [loading, setLoading] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [installState, setInstallState] = useState<'idle' | 'installing' | 'installed'>('idle');
  const [isIOS, setIsIOS] = useState(false);
  const [form] = Form.useForm();
  const [emailFocused, setEmailFocused] = useState(false);

  /** 点后缀：无 @ 则补全；已有 @ 则替换域名部分 */
  const applyEmailSuffix = (suffix: string) => {
    const cur = (form.getFieldValue('email') as string) || '';
    const at = cur.indexOf('@');
    form.setFieldValue('email', at >= 0 ? cur.slice(0, at) + suffix : cur + suffix);
  };

  useEffect(() => {
    // iOS 检测（用于「添加到主屏幕」引导）
    const ua = navigator.userAgent;
    setIsIOS(/iPhone|iPad|iPod/i.test(ua));

    // Android Chrome 等的 PWA 安装提示（beforeinstallprompt）
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);

    const installedHandler = () => {
      setInstallState('installed');
    };
    window.addEventListener('appinstalled', installedHandler);

    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
      window.removeEventListener('appinstalled', installedHandler);
    };
  }, []);

  const installPwa = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setInstallState('installing');
    }
    setDeferredPrompt(null);
  };

  const downloadApp = () => {
    downloadApk();
  };

  const onFinish = async (values: { email: string; password: string; nickname?: string }) => {
    setLoading(true);
    try {
      const res = isRegister
        ? await authApi.register({
            email: values.email,
            password: values.password,
            nickname: values.nickname ?? values.email.split('@')[0],
          })
        : await authApi.login({ email: values.email, password: values.password });
      const auth = res.data as {
        accessToken?: unknown;
        refreshToken?: unknown;
        user?: unknown;
      };
      // 不接受其他服务或旧版本返回的“登录成功”响应，避免保存无 token 状态后又被 RequireAuth 重定向回登录页。
      if (
        typeof auth.accessToken !== 'string' ||
        typeof auth.refreshToken !== 'string' ||
        !auth.user ||
        typeof auth.user !== 'object'
      ) {
        throw new Error('登录接口返回了无效的认证信息');
      }
      setAuth({
        accessToken: auth.accessToken,
        refreshToken: auth.refreshToken,
        user: auth.user as Parameters<typeof setAuth>[0]['user'],
      });
      // 登录新账号：清空上一个账号的 query 缓存与选择状态，避免短暂显示旧数据
      resetUserSession();
      Toast.show({ content: isRegister ? '注册成功' : '登录成功' });
      navigate('/ledgers', { replace: true });
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? e.message ?? '操作失败' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        maxWidth: 520,
        margin: '0 auto',
        minHeight: '100vh',
        background: 'var(--card)',
        padding: '40px 24px',
      }}
    >
      <h1 style={{ fontSize: 28, marginBottom: 8 }}>记账本</h1>
      <p className="text-secondary" style={{ marginBottom: 32 }}>
        {isRegister ? '创建账号，和家人一起记账' : '欢迎回来'}
      </p>

      <Form
        form={form}
        layout="vertical"
        onFinish={onFinish}
        footer={
          <Button block type="submit" color="primary" size="large" loading={loading}>
            {isRegister ? '注册' : '登录'}
          </Button>
        }
      >
        {isRegister && (
          <Form.Item name="nickname" label="昵称" rules={[{ required: true, message: '请输入昵称' }]}>
            <Input placeholder="你的昵称" clearable onlyShowClearWhenFocus={false} />
          </Form.Item>
        )}
        <Form.Item
          name="email"
          label="邮箱"
          rules={[
            { required: true, message: '请输入邮箱' },
            { type: 'email', message: '邮箱格式不正确' },
          ]}
        >
          <Input
            placeholder="example@email.com"
            type="email"
            clearable
            onlyShowClearWhenFocus={false}
            onFocus={() => setEmailFocused(true)}
            onBlur={() => setTimeout(() => setEmailFocused(false), 120)}
          />
        </Form.Item>
        {emailFocused && (
          <div style={{ marginTop: -6, marginBottom: 12, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {EMAIL_SUFFIXES.map((s) => (
              <span
                key={s}
                data-suffix={s}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => applyEmailSuffix(s)}
                style={{
                  padding: '4px 12px',
                  borderRadius: 14,
                  background: 'var(--fill)',
                  color: 'var(--text-secondary)',
                  fontSize: 13,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {s}
              </span>
            ))}
          </div>
        )}
        <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}>
          <Input placeholder="至少 6 位" type="password" clearable onlyShowClearWhenFocus={false} />
        </Form.Item>
      </Form>

      <div style={{ textAlign: 'center', marginTop: 16 }}>
        <a onClick={() => setIsRegister(!isRegister)} style={{ color: 'var(--primary)' }}>
          {isRegister ? '已有账号？去登录' : '没有账号？去注册'}
        </a>
      </div>

      {/* 下载 App / PWA 入口（App 内不显示） */}
      {!Capacitor.isNativePlatform() && (
        <div style={{ marginTop: 28, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
          <Button block fill="outline" onClick={downloadApp}>
            下载 Android App
          </Button>
          {deferredPrompt && (
            <div style={{ marginTop: 12 }}>
              <Button block fill="none" disabled={installState !== 'idle'} onClick={installPwa}>
                {installState === 'installing'
                  ? 'PWA正在安装...'
                  : installState === 'installed'
                    ? 'PWA已经安装，请等待弹窗添加到桌面'
                    : '安装到桌面（PWA）'}
              </Button>
            </div>
          )}
          {isIOS && (
            <div className="text-secondary" style={{ fontSize: 12, textAlign: 'center', marginTop: 12 }}>
              iOS 添加到主屏幕：Safari 点「分享」→「添加到主屏幕」
            </div>
          )}
        </div>
      )}
    </div>
  );
}

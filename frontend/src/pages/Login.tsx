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

/** 记住登录过的邮箱（本地存储，最近登录在前、去重，最多 5 个） */
const RECENT_EMAILS_KEY = 'bookkeeping-recent-emails';
const RECENT_EMAILS_MAX = 5;

function loadRecentEmails(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_EMAILS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string').slice(0, RECENT_EMAILS_MAX);
  } catch {
    return [];
  }
}

function rememberEmail(email: string): string[] {
  const e = email.trim();
  if (!e) return loadRecentEmails();
  const list = [e, ...loadRecentEmails().filter((x) => x !== e)].slice(0, RECENT_EMAILS_MAX);
  try {
    localStorage.setItem(RECENT_EMAILS_KEY, JSON.stringify(list));
  } catch {
    // 隐私模式/存储被禁用时忽略
  }
  return list;
}

function clearRecentEmails() {
  try {
    localStorage.removeItem(RECENT_EMAILS_KEY);
  } catch {
    // ignore
  }
}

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
  const [formError, setFormError] = useState<string | null>(null);
  const [recentEmails, setRecentEmails] = useState<string[]>(loadRecentEmails);
  const [emailValue, setEmailValue] = useState('');

  /** 点后缀：无 @ 则补全；已有 @ 则替换域名部分；选完收起下拉 */
  const applyEmailSuffix = (suffix: string) => {
    const cur = (form.getFieldValue('email') as string) || '';
    const at = cur.indexOf('@');
    form.setFieldValue('email', at >= 0 ? cur.slice(0, at) + suffix : cur + suffix);
    setEmailFocused(false);
  };

  /** 选择最近登录过的邮箱：回填并收起下拉 */
  const pickRecentEmail = (email: string) => {
    form.setFieldValue('email', email);
    setEmailValue(email);
    setEmailFocused(false);
  };

  /** 清空最近登录记录 */
  const clearRecent = () => {
    clearRecentEmails();
    setRecentEmails([]);
    setEmailFocused(false);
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
    if (!values.email || !values.email.trim()) {
      setFormError('请输入邮箱');
      return;
    }
    if (!values.password || !values.password.trim()) {
      setFormError('请输入密码');
      return;
    }
    setFormError(null);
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
      setRecentEmails(rememberEmail(values.email));
      Toast.show({ content: isRegister ? '注册成功' : '登录成功' });
      navigate('/ledgers', { replace: true });
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? e.message ?? '操作失败' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-inner">
        <header className="login-hero">
          <div className="login-emblem" aria-hidden="true">
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none">
              <rect x="4" y="3" width="16" height="18" rx="3" stroke="#fff" strokeWidth="1.8" />
              <path d="M8 9h8M8 13h8M8 17h5" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </div>
          <h1 className="login-title">记账本</h1>
        </header>

        <div className="login-card">
          <Form
            form={form}
            layout="horizontal"
            onFinish={onFinish}
            onFieldsChange={(_, allFields) => {
              const err = allFields.find((f) => f.errors && f.errors.length)?.errors?.[0];
              setFormError(err ? String(err) : null);
              const emailField = allFields.find((f) => f.name?.[0] === 'email');
              if (emailField) setEmailValue(typeof emailField.value === 'string' ? emailField.value : '');
            }}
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
            <div className="login-email-field">
              <Form.Item
                name="email"
                label="邮箱"
                validateTrigger="onBlur"
                rules={[
                  {
                    validator: (_: any, value: any) => {
                      const v = typeof value === 'string' ? value.trim() : '';
                      if (!v) return Promise.resolve(); // 空值：失焦不校验（提交时在 onFinish 另行拦截）
                      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
                        return Promise.reject(new Error('邮箱格式不正确'));
                      }
                      return Promise.resolve();
                    },
                  },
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
              {emailFocused &&
                (emailValue.trim() === '' && recentEmails.length > 0 ? (
                  <div className="login-recent">
                    {recentEmails.map((email) => (
                      <button
                        key={email}
                        type="button"
                        className="login-recent-item"
                        onPointerDown={(e) => e.preventDefault()}
                        onClick={() => pickRecentEmail(email)}
                      >
                        {email}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="login-recent-clear"
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={clearRecent}
                    >
                      清除记录
                    </button>
                  </div>
                ) : (
                  <div className="login-chips">
                    {EMAIL_SUFFIXES.map((s) => (
                      <span
                        key={s}
                        data-suffix={s}
                        onPointerDown={(e) => e.preventDefault()}
                        onClick={() => applyEmailSuffix(s)}
                        className="login-chip"
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                ))}
            </div>
            <Form.Item name="password" label="密码">
              <Input placeholder="至少 6 位" type="password" clearable onlyShowClearWhenFocus={false} />
            </Form.Item>
          </Form>

          {formError && <div className="login-form-error">{formError}</div>}

          <div className="login-switch">
            <a onClick={() => setIsRegister(!isRegister)}>{isRegister ? '已有账号？去登录' : '没有账号？去注册'}</a>
          </div>
        </div>

        {/* 下载 App / PWA 入口（App 内不显示） */}
        {!Capacitor.isNativePlatform() && (
          <div className="login-download">
            <Button block fill="outline" onClick={downloadApp}>
              下载 Android App
            </Button>
            {deferredPrompt && (
              <Button block fill="none" disabled={installState !== 'idle'} onClick={installPwa}>
                {installState === 'installing'
                  ? 'PWA正在安装...'
                  : installState === 'installed'
                    ? 'PWA已经安装，请等待弹窗添加到桌面'
                    : '安装到桌面（PWA）'}
              </Button>
            )}
            {isIOS && <div className="login-ios-tip">iOS 添加到主屏幕：Safari 点「分享」→「添加到主屏幕」</div>}
          </div>
        )}
      </div>
    </div>
  );
}

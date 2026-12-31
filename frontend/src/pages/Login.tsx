import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button, CenterPopup, Checkbox, Form, Input, Toast } from 'antd-mobile';
import { Capacitor } from '@capacitor/core';
import { authApi } from '../api/auth';
import { useAuthStore } from '../stores/auth';
import { downloadApk } from '../lib/downloadApk';
import { resetUserSession } from '../lib/resetSession';
import { usePersistedState } from '../hooks/usePersistedState';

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

/** 记住的密码（勾选「记住密码」后保存，本地明文存储，键为邮箱） */
const SAVED_PASSWORDS_KEY = 'bookkeeping-remembered-passwords';

function loadSavedPasswords(): Record<string, string> {
  try {
    const raw = localStorage.getItem(SAVED_PASSWORDS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function savePassword(email: string, password: string): Record<string, string> {
  const map = loadSavedPasswords();
  const e = email.trim();
  if (e) map[e] = password;
  try {
    localStorage.setItem(SAVED_PASSWORDS_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
  return map;
}

function clearSavedPasswords() {
  try {
    localStorage.removeItem(SAVED_PASSWORDS_KEY);
  } catch {
    // ignore
  }
}

/** 密码可见性图标（睁眼/闭眼） */
const EyeIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
    <circle cx="12" cy="12" r="3"></circle>
  </svg>
);

const EyeOffIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path>
    <line x1="1" y1="1" x2="23" y2="23"></line>
  </svg>
);

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  // 登录后可回跳的目标（OAuth 授权页：登录后自动回到授权流程保留参数）
  const returnTarget = useMemo(() => {
    const from = location.state?.from as any;
    if (typeof from === 'string' && from) return from;
    if (from && typeof from === 'object' && from.pathname) return from.pathname + (from.search ?? '');
    return '';
  }, [location]);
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
  const [rememberPassword, setRememberPassword] = usePersistedState<boolean>('bookkeeping-remember-password', false);
  const [savedPasswords, setSavedPasswords] = useState<Record<string, string>>(loadSavedPasswords);
  const [showPassword, setShowPassword] = useState(false);
  const [forgotVisible, setForgotVisible] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotCode, setForgotCode] = useState('');
  const [forgotNewPwd, setForgotNewPwd] = useState('');
  const [forgotConfirmPwd, setForgotConfirmPwd] = useState('');
  const [forgotSending, setForgotSending] = useState(false);
  const [forgotSubmitting, setForgotSubmitting] = useState(false);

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
    // 勾选「记住密码」且存有该账号密码时，自动回填密码
    if (rememberPassword && savedPasswords[email]) {
      form.setFieldValue('password', savedPasswords[email]);
    }
    setEmailFocused(false);
  };

  /** 清空最近登录记录 */
  const clearRecent = () => {
    clearRecentEmails();
    clearSavedPasswords();
    setRecentEmails([]);
    setSavedPasswords({});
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
      if (rememberPassword) {
        setSavedPasswords(savePassword(values.email, values.password));
      }
      Toast.show({ content: isRegister ? '注册成功' : '登录成功' });
      // 登录成功后回跳：若来自 OAuth 授权页（登录前点击“去登录”），回到 /oauth/authorize 继续授权流程并恢复状态参数
      navigate(returnTarget || '/ledgers', { replace: true });
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? e.message ?? '操作失败' });
    } finally {
      setLoading(false);
    }
  };

  const openForgot = () => {
    setForgotEmail('');
    setForgotCode('');
    setForgotNewPwd('');
    setForgotConfirmPwd('');
    setForgotVisible(true);
  };

  const sendCode = async () => {
    const email = forgotEmail.trim();
    if (!email) {
      Toast.show({ content: '请输入邮箱' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      Toast.show({ content: '邮箱格式不正确' });
      return;
    }
    setForgotSending(true);
    try {
      await authApi.forgotPassword(email);
      Toast.show({ content: '验证码已发送，请查收邮箱' });
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '发送失败' });
    } finally {
      setForgotSending(false);
    }
  };

  const submitReset = async () => {
    const email = forgotEmail.trim();
    if (!email) {
      Toast.show({ content: '请输入邮箱' });
      return;
    }
    if (!forgotCode.trim()) {
      Toast.show({ content: '请输入验证码' });
      return;
    }
    if (forgotNewPwd.length < 6) {
      Toast.show({ content: '新密码至少 6 位' });
      return;
    }
    if (forgotNewPwd !== forgotConfirmPwd) {
      Toast.show({ content: '两次输入的新密码不一致' });
      return;
    }
    setForgotSubmitting(true);
    try {
      await authApi.resetPassword({ email, code: forgotCode.trim(), newPassword: forgotNewPwd });
      Toast.show({ content: '密码已重置，请用新密码登录' });
      setForgotVisible(false);
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '重置失败' });
    } finally {
      setForgotSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      {!Capacitor.isNativePlatform() && (
        <Button className="login-download-app" size="small" fill="outline" onClick={downloadApp}>
          下载 App
        </Button>
      )}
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
              <>
                <div className="login-remember">
                  <Checkbox checked={rememberPassword} onChange={(checked) => setRememberPassword(checked)}>
                    记住密码
                  </Checkbox>
                </div>
                <Button block type="submit" color="primary" size="large" loading={loading}>
                  {isRegister ? '注册' : '登录'}
                </Button>
              </>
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
            <div className="login-password-field">
              <Form.Item name="password" label="密码">
                <Input
                  placeholder="至少 6 位"
                  type={showPassword ? 'text' : 'password'}
                  clearable
                  onlyShowClearWhenFocus={false}
                />
              </Form.Item>
              <button
                type="button"
                className={showPassword ? 'login-password-eye active' : 'login-password-eye'}
                aria-label={showPassword ? '隐藏密码' : '显示密码'}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => setShowPassword((v) => !v)}
              >
                {showPassword ? <EyeOffIcon /> : <EyeIcon />}
              </button>
            </div>
          </Form>

          {formError && <div className="login-form-error">{formError}</div>}

          <div className="login-switch">
            <a onClick={() => setIsRegister(!isRegister)}>{isRegister ? '已有账号？去登录' : '没有账号？去注册'}</a>
            {!isRegister && (
              <a onClick={openForgot} style={{ marginLeft: 12 }}>忘记密码？</a>
            )}
          </div>
        </div>

        {/* 忘记密码：邮箱验证码重置（居中弹窗，套用与登录卡片一致的浅色变量） */}
        <CenterPopup
          visible={forgotVisible}
          onMaskClick={() => setForgotVisible(false)}
          bodyStyle={{ borderRadius: 12, background: '#ffffff', color: '#1a1a1a' }}
        >
          <div className="login-popup" style={{ padding: 24 }}>
            <h3 style={{ marginBottom: 4 }}>重置密码</h3>
            <div style={{ fontSize: 13, color: '#666666', marginBottom: 16 }}>
              输入注册邮箱，我们会发送 6 位验证码
            </div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <Input
                placeholder="注册邮箱"
                type="email"
                value={forgotEmail}
                onChange={setForgotEmail}
                style={{ flex: 1 }}
              />
              <Button size="small" color="primary" fill="outline" loading={forgotSending} onClick={sendCode}>
                发送验证码
              </Button>
            </div>
            <Input placeholder="验证码" value={forgotCode} onChange={setForgotCode} style={{ marginBottom: 12 }} />
            <Input
              placeholder="新密码（至少 6 位）"
              type="password"
              value={forgotNewPwd}
              onChange={setForgotNewPwd}
              style={{ marginBottom: 12 }}
            />
            <Input
              placeholder="再次输入新密码"
              type="password"
              value={forgotConfirmPwd}
              onChange={setForgotConfirmPwd}
              style={{ marginBottom: 16 }}
            />
            <Button block color="primary" loading={forgotSubmitting} onClick={submitReset}>
              重置密码
            </Button>
          </div>
        </CenterPopup>

        {/* PWA 安装 / iOS 提示（底部；App 内不显示） */}
        {!Capacitor.isNativePlatform() && (deferredPrompt || isIOS) && (
          <div className="login-download">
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

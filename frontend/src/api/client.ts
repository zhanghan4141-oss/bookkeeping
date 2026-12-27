import axios from 'axios';
import { useAuthStore } from '../stores/auth';
import { beginRequest, endRequest } from '../lib/requestPending';

// Capacitor App 内 origin 是 https://localhost，API 必须走绝对地址；
// 网页端走相对路径 /api（Vite 代理 / nginx 反代）。
declare global {
  interface Window {
    Capacitor?: { isNativePlatform?: () => boolean };
    APP_SERVER_ORIGIN?: string;
  }
}

const IS_APP = !!(
  window.Capacitor &&
  window.Capacitor.isNativePlatform &&
  window.Capacitor.isNativePlatform()
);
const SERVER_ORIGIN = IS_APP
  ? window.APP_SERVER_ORIGIN || 'https://bookkeeping.zhangyuning.xyz'
  : '';
const BASE_URL = `${SERVER_ORIGIN}/api`;

const api = axios.create({
  baseURL: BASE_URL,
  timeout: 15000,
});

api.interceptors.request.use((config) => {
  // 写请求计入全局 pending（GET 查询不闪圈）
  if (config.method && config.method.toLowerCase() !== 'get') beginRequest();
  const token = useAuthStore.getState().accessToken;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (res) => {
    if (res.config.method && res.config.method.toLowerCase() !== 'get') endRequest();
    return res;
  },
  async (error) => {
    if (error.config?.method && error.config.method.toLowerCase() !== 'get') endRequest();
    const original = error.config;
    const status = error.response?.status;
    const store = useAuthStore.getState();

    // 会话失效（携带令牌却收到 401）：先尝试 refresh 续期，失败则清除用户数据并回登录页
    if (status === 401) {
      if (store.accessToken && !original?._retry && store.refreshToken) {
        original._retry = true;
        try {
          const res = await axios.post(`${BASE_URL}/auth/refresh`, {
            refreshToken: store.refreshToken,
          });
          const { accessToken, refreshToken, user } = res.data;
          useAuthStore.getState().setAuth({ accessToken, refreshToken, user });
          original.headers.Authorization = `Bearer ${accessToken}`;
          return api(original);
        } catch {
          // refresh 失败（refreshToken 也失效）→ 会话过期，清空数据
          useAuthStore.getState().logout();
        }
      } else if (store.accessToken) {
        // 有令牌但无法续期（无 refreshToken / 已重试过）→ 会话过期，清空数据
        useAuthStore.getState().logout();
      }
      // 无令牌（如登录页输错密码）不触发登出
    }
    return Promise.reject(error);
  },
);

export default api;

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

/** MCP 端点 URL（MCP 授权页复制配置用；与后端 mcpResourceUrl() 默认一致） */
export function mcpServerUrl(): string {
  const origin = SERVER_ORIGIN || window.location.origin;
  return `${origin}/api/mcp`;
}

const api = axios.create({
  baseURL: BASE_URL,
  timeout: 15000,
});

// 导出/下载类请求：GET + responseType blob（axios 对 blob 响应的 method 仍是 get，
// 普通 GET 不计数避免页面查询闪圈，但导出/下载是用户等待结果的操作，需要计入）
const isCountingRequest = (config: { method?: string; responseType?: string }) => {
  const method = (config.method ?? '').toLowerCase();
  if (method !== 'get') return true; // 所有写请求
  return config.responseType === 'blob'; // GET + blob = 导出/下载
};

// 按请求 URL 生成提示文字（优先最具体，fallback 通用文案）
function requestLabel(config: { url?: string; method?: string; responseType?: string }): string | undefined {
  const url = config.url ?? '';
  const method = (config.method ?? '').toLowerCase();
  if (url.includes('import-template') || url.includes('/export')) return '正在导出...';
  if (url.includes('/import')) return '正在导入...';
  if (method === 'get') return undefined; // 普通 GET（读查询）不显示全局遮罩，页面自行处理
  return '正在处理...';
}

api.interceptors.request.use((config) => {
  // 写请求 + 导出/下载计入全局 loading（普通 GET 查询不闪圈）
  if (isCountingRequest(config)) beginRequest(requestLabel(config));
  const token = useAuthStore.getState().accessToken;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (res) => {
    if (isCountingRequest(res.config)) endRequest();
    return res;
  },
  async (error) => {
    if (error.config && isCountingRequest(error.config)) endRequest();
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

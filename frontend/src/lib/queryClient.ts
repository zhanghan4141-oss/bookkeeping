import { QueryClient } from '@tanstack/react-query';

/** 全局唯一的 QueryClient：供组件与跨模块工具（如登出清理）共用 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // 网络错误 / 5xx（如后端未就绪返回 502）自动重试，指数退避；4xx（401/404/400 等）不重试
      retry: (failureCount, error) => {
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (typeof status === 'number' && status >= 400 && status < 500) return false;
        return failureCount < 5;
      },
      retryDelay: (failureCount) => Math.min(1000 * 2 ** failureCount, 10000),
      refetchOnWindowFocus: true,
      // 外部写入（MCP、另一设备、其它端）不经前端路由，无法主动失效缓存；
      // 打开窗口聚焦刷新（stale-aware，仅刷超过 staleTime 的查询）让「切回页面即见最新」。
      staleTime: 30_000,
    },
  },
});
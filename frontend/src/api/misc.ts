import api from './client';

export const repaymentApi = {
  upcoming: (days: number, ledgerIds?: string[]) =>
    api.get('/repayments/upcoming', {
      params: { days, ledgerIds: ledgerIds?.join(',') },
    }),
};

export const notificationApi = {
  list: () => api.get('/notifications'),
  markRead: (id: string) => api.patch(`/notifications/${id}/read`),
  markAllRead: () => api.patch('/notifications/read-all'),
};

export const settingsApi = {
  getReminder: () => api.get('/settings/reminder'),
  updateReminder: (data: Record<string, unknown>) =>
    api.patch('/settings/reminder', data),
};

export const statApi = {
  ledgerSummary: (ledgerId: string, params?: Record<string, string>) =>
    api.get(`/ledgers/${ledgerId}/stats/summary`, { params }),
  summary: (params?: Record<string, string>) =>
    api.get('/stats/summary', { params }),
  ledgerSummaries: (period: string) =>
    api.get('/stats/ledgers', { params: { period } }),
  // excludeLedgerIds：账本页统计勾选（未勾选账本从统计排除；不传=全部）
  overview: (excludeIds?: string[]) =>
    api.get('/stats/overview', {
      params: { excludeLedgerIds: excludeIds?.length ? excludeIds.join(',') : undefined },
    }),
  categoryTransactions: (params: Record<string, string>) =>
    api.get('/stats/category-transactions', { params }),
  transactions: (params: Record<string, string>) =>
    api.get('/stats/transactions', { params }),
};

export const auditLogApi = {
  list: (ledgerId: string, params?: Record<string, string>) =>
    api.get('/audit-logs', { params: { ledgerId, ...params } }),
};

export interface McpTokenRow {
  id: string;
  name: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revoked: boolean;
}

export const mcpTokensApi = {
  list: () => api.get<{ data: McpTokenRow[] }>('/mcp-tokens'),
  create: (name: string, scopes: string[]) =>
    api.post<{ data: { token: string; scopes: string[] } }>('/mcp-tokens', {
      name,
      scopes,
    }),
  revoke: (id: string) => api.delete(`/mcp-tokens/${id}`),
  remove: (id: string) => api.delete(`/mcp-tokens/${id}/permanent`),
};

/** OAuth 阶段二：授权确认（前端授权页同意后调用，返回带 code/state 的跳转 URL） */
export const mcpOAuthApi = {
  confirm: (data: Record<string, unknown>) =>
    api.post<{ data: { redirectUri: string } }>('/mcp/oauth/confirm', data),
};

import { useContext, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button, CenterPopup, Input, List, NavBar, Toast } from 'antd-mobile';
import { mcpTokensApi, type McpTokenRow } from '../api/misc';
import { mcpServerUrl } from '../api/client';
import { formatDate } from '../lib/format';
import { usePopupBack } from '../hooks/usePopupBack';
import { TabActiveContext } from '../components/KeepAlive';

/** scope 三档（顺序即授权等级递增） */
const SCOPE_OPTIONS: { key: string; label: string; desc: string; scopes: string[] }[] = [
  {
    key: 'read',
    label: '读',
    desc: '可查看账本/流水/统计',
    scopes: ['bookkeeping:read'],
  },
  {
    key: 'write',
    label: '读写',
    desc: '可查看 + 记一笔/改流水/贷款操作',
    scopes: ['bookkeeping:read', 'bookkeeping:write'],
  },
  {
    key: 'admin',
    label: '读写+管理',
    desc: '可查看 + 写入 + 删除/批量导入/提前还款',
    scopes: ['bookkeeping:read', 'bookkeeping:write', 'bookkeeping:admin'],
  },
];

function scopeBadges(scopes: string[]): string {
  const hasAdmin = scopes.includes('bookkeeping:admin');
  const hasWrite = scopes.includes('bookkeeping:write');
  const hasRead = scopes.includes('bookkeeping:read');
  if (hasAdmin) return '读写+管理';
  if (hasWrite) return '读写';
  if (hasRead) return '读';
  return '无权限';
}

function fmtTime(s: string | null): string {
  if (!s) return '从未使用';
  try {
    return formatDate(new Date(s));
  } catch {
    return s;
  }
}

/** 复制文本到剪贴板（clipboard API，非安全上下文回退 execCommand） */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return true;
  } catch {
    return false;
  }
}

export default function McpTokens() {
  const navigate = useNavigate();
  const pageRef = useRef<HTMLDivElement>(null);
  const isActive = useContext(TabActiveContext);
  const [name, setName] = useState('');
  const [scopeKey, setScopeKey] = useState('read');
  const [creating, setCreating] = useState(false);
  const [newToken, setNewToken] = useState('');

  usePopupBack(newToken !== '', () => setNewToken(''));

  const { data: tokens = [], refetch } = useQuery({
    queryKey: ['mcp-tokens'],
    queryFn: async () => {
      const res = await mcpTokensApi.list();
      // antd axios 返回 {data: [...]} 或 {data:{data:[]}} 兼容两种形态
      const raw = res.data as any;
      return Array.isArray(raw) ? (raw as McpTokenRow[]) : ((raw as any)?.data as McpTokenRow[]) ?? [];
    },
  });

  const scopeDesc = useMemo(
    () => SCOPE_OPTIONS.find((s) => s.key === scopeKey)?.desc ?? '',
    [scopeKey],
  );

  const handleCreate = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      Toast.show({ content: '请输入名称' });
      return;
    }
    setCreating(true);
    try {
      const opt = SCOPE_OPTIONS.find((s) => s.key === scopeKey)!;
      const res = await mcpTokensApi.create(trimmed, opt.scopes);
      const body = res.data as any;
      const token = typeof body?.token === 'string' ? body.token : (body as any)?.data?.token;
      refetch();
      setNewToken(token ?? '');
      setName('');
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '创建失败' });
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (id: string, name_: string) => {
    try {
      await mcpTokensApi.revoke(id);
      Toast.show({ content: `已撤销「${name_}」` });
      refetch();
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '撤销失败' });
    }
  };

  const handleRemove = async (id: string, name_: string) => {
    try {
      await mcpTokensApi.remove(id);
      Toast.show({ content: `已删除「${name_}」` });
      refetch();
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '删除失败' });
    }
  };

  const serverUrl = mcpServerUrl();
  const configJson = newToken
    ? JSON.stringify(
        {
          mcpServers: {
            bookkeeping: {
              type: 'http',
              url: serverUrl,
              headers: { Authorization: `Bearer ${newToken}` },
            },
          },
        },
        null,
        2,
      )
    : '';

  return (
    <div className="page" ref={pageRef}>
      <NavBar onBack={() => navigate('/settings')}>MCP 授权</NavBar>

      <div style={{ padding: 16 }}>
        <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 12 }}>
          生成 Agent Token，可让 AI 助手（Claude 等）通过 MCP 读取或操作你的账本数据。token 仅展示一次，请立即复制并妥善保管。
        </div>

        <div style={{ fontWeight: 600, marginBottom: 8 }}>新建授权</div>
        <List style={{ borderRadius: 12, overflow: 'hidden', marginBottom: 12 }}>
          <List.Item>
            <Input
              placeholder="名称（如：Claude Desktop）"
              value={name}
              onChange={(v) => setName(v)}
            />
          </List.Item>
        </List>

        <div style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
          {SCOPE_OPTIONS.map((s) => (
            <div
              key={s.key}
              role="button"
              onClick={() => setScopeKey(s.key)}
              style={{
                padding: '6px 12px',
                borderRadius: 12,
                background: scopeKey === s.key ? 'var(--primary)' : 'var(--fill)',
                color: scopeKey === s.key ? '#fff' : 'var(--text-secondary)',
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              {s.label}
            </div>
          ))}
        </div>
        <div className="text-secondary" style={{ fontSize: 12, marginBottom: 16 }}>
          {scopeDesc}
        </div>

        <Button block color="primary" loading={creating} onClick={handleCreate}>
          生成 token
        </Button>

        <div style={{ fontWeight: 600, marginBottom: 8, marginTop: 20 }}>已创建的授权</div>
        {tokens.length === 0 ? (
          <div className="text-secondary" style={{ fontSize: 13, paddingBottom: 8 }}>
            暂无 token
          </div>
        ) : (
          <List style={{ borderRadius: 12, overflow: 'hidden' }}>
            {tokens.map((t) => (
              <List.Item
                key={t.id}
                extra={
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span
                      style={{
                        fontSize: 12,
                        padding: '2px 8px',
                        borderRadius: 8,
                        background: t.revoked ? 'var(--fill)' : 'var(--primary-weak)',
                        color: t.revoked ? 'var(--text-secondary)' : 'var(--primary)',
                      }}
                    >
                      {t.revoked ? '已撤销' : scopeBadges(t.scopes)}
                    </span>
                    {t.revoked ? (
                      <Button
                        size="mini"
                        color="default"
                        onClick={() => handleRemove(t.id, t.name)}
                      >
                        删除
                      </Button>
                    ) : (
                      <Button
                        size="mini"
                        color="danger"
                        onClick={() => handleRevoke(t.id, t.name)}
                      >
                        撤销
                      </Button>
                    )}
                  </div>
                }
              >
                <div className="truncate" style={{ fontSize: 15 }}>{t.name}</div>
                <div className="text-secondary" style={{ fontSize: 12 }}>
                  {fmtTime(t.lastUsedAt)} · 创建于 {formatDate(new Date(t.createdAt))}
                </div>
              </List.Item>
            ))}
          </List>
        )}
      </div>

      {/* 新 token 一次性展示 */}
      <CenterPopup
        visible={newToken !== ''}
        onMaskClick={() => setNewToken('')}
        getContainer={() => pageRef.current ?? document.body}
        disableBodyScroll={isActive}
        bodyStyle={{ borderRadius: 12 }}
      >
        <div style={{ padding: 20 }}>
          <h3 style={{ marginBottom: 8 }}>token 已生成（仅展示一次）</h3>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 12 }}>
            请立即复制，关闭此窗口后无法再次查看。此 token 可访问你的账本，请勿分享给不可信任的人。
          </div>
          <div style={{ fontSize: 13, marginBottom: 4 }}>服务地址</div>
          <div
            style={{
              background: 'var(--fill)',
              borderRadius: 8,
              padding: '10px 14px',
              fontFamily: 'monospace',
              fontSize: 13,
              wordBreak: 'break-all',
              marginBottom: 12,
            }}
          >
            {serverUrl}
          </div>
          <div style={{ fontSize: 13, marginBottom: 4 }}>MCP 配置（含 token，可直接粘贴到客户端）</div>
          <div
            style={{
              background: 'var(--fill)',
              borderRadius: 8,
              padding: '12px 14px',
              fontFamily: 'monospace',
              fontSize: 12,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-all',
              lineHeight: 1.6,
              maxHeight: 220,
              overflow: 'auto',
              marginBottom: 16,
            }}
          >
            {configJson}
          </div>
          <Button
            block
            color="primary"
            onClick={async () => {
              await copyText(configJson);
              setNewToken('');
            }}
          >
            已复制，关闭
          </Button>
        </div>
      </CenterPopup>
    </div>
  );
}
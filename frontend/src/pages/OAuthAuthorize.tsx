import { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button } from 'antd-mobile';
import { mcpOAuthApi } from '../api/misc';
import { useAuthStore } from '../stores/auth';

function hideDomain(u: string): string {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
}

/** 权限档位（与服务端 VALID_SCOPES 一致） */
const SCOPE_LEVELS: { scope: string; label: string; desc: string }[] = [
  {
    scope: 'bookkeeping:read',
    label: '只读',
    desc: '仅可查看账本/流水/统计，不可修改任何数据',
  },
  {
    scope: 'bookkeeping:write',
    label: '读写',
    desc: '可查看账本/流水/统计；也可记一笔、改流水、执行贷款操作',
  },
  {
    scope: 'bookkeeping:admin',
    label: '读写 + 管理',
    desc: '可查看账本/流水/统计；也可写入、删除、批量导入、提前还款',
  },
];

/** OAuth 授权页：/oauth/authorize?client_id=..&redirect_uri=..&scope=..&state=..&code_challenge=.. （已登录直接同意页） */
export default function OAuthAuthorize() {
  const location = useLocation();
  const navigate = useNavigate();
  const accessToken = useAuthStore((s) => s.accessToken);
  const [err, setErr] = useState('');

  const q = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const clientId = q.get('client_id') ?? '';
  const redirectUri = q.get('redirect_uri') ?? '';
  const requestedScope = q.get('scope') ?? 'bookkeeping:read';
  const state = q.get('state') ?? '';
  const codeChallenge = q.get('code_challenge') ?? '';
  const codeChallengeMethod = q.get('code_challenge_method') ?? '';
  const clientHost = hideDomain(clientId);

  // 默认权限档：客户端请求的 scope 合法则沿用，否则回落只读
  const [selectedScope, setSelectedScope] = useState(
    SCOPE_LEVELS.some((l) => l.scope === requestedScope) ? requestedScope : 'bookkeeping:read',
  );

  if (!clientId || !redirectUri) {
    return (
      <div className="page" style={{ padding: 24, textAlign: 'center' }}>
        <div style={{ fontSize: 15 }}>链接不正确</div>
        <div className="text-secondary" style={{ fontSize: 13 }}>缺少 client_id 或 redirect_uri</div>
      </div>
    );
  }

  const approve = async () => {
    setErr('');
    try {
      const res = await mcpOAuthApi.confirm({
        clientId,
        redirectUri,
        scope: selectedScope,
        state,
        codeChallenge,
        codeChallengeMethod,
      });
      const body = res.data as any;
      const url = typeof body?.redirectUri === 'string' ? body.redirectUri : (body as any)?.data?.redirectUri;
      if (!url) {
        setErr('授权失败：服务未返回跳转地址');
        return;
      }
      window.location.assign(url);
    } catch (e: any) {
      setErr(e.response?.data?.message ?? '授权失败，请重试');
    }
  };

  const deny = () => {
    const sep = redirectUri.includes('?') ? '&' : '?';
    window.location.assign(
      `${redirectUri}${sep}error=access_denied${state ? `&state=${state}` : ''}`,
    );
  };

  const selectedDesc = SCOPE_LEVELS.find((l) => l.scope === selectedScope)?.desc ?? '';

  return (
    <div className="page" style={{ padding: 24 }}>
      <div style={{ fontSize: 20, fontWeight: 700, marginBottom: 12 }}>授权 AI 助手访问记账本</div>
      <div className="text-secondary" style={{ fontSize: 13, marginBottom: 20 }}>
        「{clientHost}」请求访问你的账本数据。
      </div>

      {!accessToken ? (
        <>
          <div className="text-secondary" style={{ fontSize: 13, marginBottom: 16 }}>
            请先登录。登录完成后会自动回到授权页继续授权。
          </div>
          <Button
            block
            color="primary"
            onClick={() =>
              navigate('/login', {
                state: { from: location.pathname + location.search },
                replace: true,
              })
            }
          >
            去登录
          </Button>
        </>
      ) : (
        <>
          {/* 权限档位选择 */}
          <div style={{ marginBottom: 16 }}>
            <div className="text-secondary" style={{ fontSize: 13, marginBottom: 8 }}>
              选择授权权限：
            </div>
            {SCOPE_LEVELS.map((l) => (
              <div
                key={l.scope}
                onClick={() => setSelectedScope(l.scope)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  padding: '10px 12px',
                  marginBottom: 8,
                  borderRadius: 8,
                  border: selectedScope === l.scope ? '1.5px solid var(--adm-color-primary)' : '1px solid rgba(0,0,0,0.08)',
                  background: selectedScope === l.scope ? 'rgba(56,132,255,0.06)' : 'transparent',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontSize: 14, fontWeight: 600, marginRight: 10 }}>{l.label}</div>
                <div className="text-secondary" style={{ fontSize: 13 }}>{l.desc}</div>
              </div>
            ))}
          </div>

          {selectedDesc ? (
            <div className="text-secondary" style={{ fontSize: 12, marginBottom: 12 }}>{selectedDesc}</div>
          ) : null}
          {err ? (
            <div className="text-secondary" style={{ fontSize: 12, marginBottom: 12 }}>{err}</div>
          ) : null}
          <Button block color="primary" onClick={approve}>同意授权</Button>
          <div style={{ marginTop: 12 }}>
            <Button block onClick={deny}>拒绝</Button>
          </div>
        </>
      )}
    </div>
  );
}
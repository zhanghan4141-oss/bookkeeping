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

/** 合法 scope 档位（与服务端 VALID_SCOPES 一致）：完整值 */
const VALID_SCORES = new Set(['bookkeeping:read', 'bookkeeping:write', 'bookkeeping:admin']);

/** 默认授权档位：客户端未声明 scope 时授予读写（记账核心能力，不扩到 admin） */
const DEFAULT_SCOPE = 'bookkeeping:write';

function scopeLabel(scope: string): string {
  if (scope.includes('admin')) return '读写 + 管理';
  if (scope.includes('write')) return '读写';
  return '只读';
}
function scopeDesc(scope: string): string {
  if (scope.includes('admin')) return '可查看账本/流水/统计；也可写入、删除、批量导入、提前还款';
  if (scope.includes('write')) return '可查看账本/流水/统计；也可记一笔、改流水、执行贷款操作';
  return '仅可查看账本/流水/统计，不可修改任何数据';
}

/** OAuth 授权页：/oauth/authorize?client_id=..&redirect_uri=..&scope=..&state=..&code_challenge=..
 * 权限档位由客户端请求决定（scope 参数合法则沿用；缺省默认读写），授权页仅展示并允许同意/拒绝。 */
export default function OAuthAuthorize() {
  const location = useLocation();
  const navigate = useNavigate();
  const accessToken = useAuthStore((s) => s.accessToken);
  const [err, setErr] = useState('');

  const q = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const clientId = q.get('client_id') ?? '';
  const redirectUri = q.get('redirect_uri') ?? '';
  // 客户端请求的 scope：合法完整值沿用；非法/缺省回落默认读写
  const requestedScope = q.get('scope') ?? '';
  const scope = VALID_SCORES.has(requestedScope) ? requestedScope : DEFAULT_SCOPE;
  const state = q.get('state') ?? '';
  const codeChallenge = q.get('code_challenge') ?? '';
  const codeChallengeMethod = q.get('code_challenge_method') ?? '';
  const clientHost = hideDomain(clientId);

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
        scope,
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

  return (
    <div className="page" style={{ padding: 24 }}>
      <div style={{ fontSize: 20, fontWeight: 700, marginBottom: 12 }}>授权 AI 助手访问记账本</div>
      <div className="text-secondary" style={{ fontSize: 13, marginBottom: 16 }}>
        「{clientHost}」请求访问你的账本数据，权限：
        <span style={{ fontWeight: 600 }}>{scopeLabel(scope)}</span>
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
          <div style={{ fontSize: 13, marginBottom: 16 }}>{scopeDesc(scope)}</div>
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
/** OAuth 阶段二 DTO（OAuth 2.1 + PKCE S256） */

export interface ConfirmAuthDto {
  clientId: string;
  redirectUri: string;
  /** 授权 scope：read / write / admin（三档，复用 Agent Token 语义） */
  scope: string;
  /** 客户端防篡改 state（可选；如提供则跳转回传） */
  state?: string;
  /** PKCE 挑战值（base64url，43-128 字符） */
  codeChallenge: string;
  /** 强制 S256 */
  codeChallengeMethod: string;
}

/** token 端点请求（OAuth 参数 snake_case） */
export interface TokenRequestDto {
  grant_type: string;
  code?: string;
  code_verifier?: string;
  redirect_uri?: string;
  client_id?: string;
}

/** RFC 7591 动态客户端注册请求（MCP Remote 客户端首次连接）。token_endpoint_auth_method 规范为数组，兼容字符串。 */
export interface RegisterClientDto {
  client_name?: string;
  redirect_uris: string[];
  grant_types?: string[];
  token_endpoint_auth_method?: string | string[];
}
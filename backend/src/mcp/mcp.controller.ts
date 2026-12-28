import {
  All,
  Controller,
  Req,
  Res,
} from '@nestjs/common';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { IncomingMessage } from 'node:http';
import type { ServerResponse } from 'node:http';
import { Public } from '../common/decorators/public.decorator.js';
import { McpAuthService } from './mcp-auth.service.js';
import { McpServerBuilder } from './mcp-server-builder.js';
import type { McpCaller } from './mcp.types.js';

/** MCP 资源端点（OAuth discovery 的 resource 值；与 main.ts 的 AS 元数据一致） */
function mcpResourceUrl(): string {
  return process.env.OAUTH_MCP_URL ?? 'https://bookkeeping.zhangyuning.xyz/api/mcp';
}

/**
 * MCP 路由适配（Streamable HTTP）。
 * - POST/GET /api/mcp → SDK StreamableHTTPServerTransport 处理
 * - 鉴权：从 Authorization header 解析（Bearer JWT / bk_ Agent Token / OAuth access token），
 *   结果注入 req.auth（SDK 会把它传到工具 handler 的 extra.authInfo）。
 * - 未授权返回 401 + `WWW-Authenticate: Bearer resource=...`（MCP/OAuth discovery 起点，
 *   客户端据此定位 /.well-known 发起动态注册与授权）。
 * - 全局 JwtAuthGuard 被 @Public 跳过，MCP 层自己做鉴权。
 */
@Controller('mcp')
export class McpController {
  constructor(
    private readonly auth: McpAuthService,
    private readonly builder: McpServerBuilder,
  ) {}

  @Public()
  @All('')
  async handle(
    @Req() req: any,
    @Res() res: any,
  ) {
    const caller: McpCaller | null = await this.auth.resolveAuthorization(
      req.headers?.authorization,
    );
    if (!caller) {
      res.setHeader('WWW-Authenticate', `Bearer resource="` + mcpResourceUrl() + `"`);
      res.status(401).json({
        message: '未授权：请提供有效的访问令牌',
        error: 'Unauthorized',
        statusCode: 401,
      });
      return;
    }

    // SDK 通过 req.auth 读取鉴权结果 → 注入工具 handler 的 extra.authInfo
    req.auth = {
      token: caller.userId,
      clientId: 'bookkeeping',
      scopes: caller.scopes,
      extra: { userId: caller.userId },
    };

    const server = await this.builder.build();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    await server.connect(transport);
    // Express req/res 是 Node IncomingMessage/ServerResponse 的子类，SDK 兼容
    await transport.handleRequest(
      req as IncomingMessage & { auth?: any },
      res as ServerResponse,
      req.body,
    );
  }
}
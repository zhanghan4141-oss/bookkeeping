import {
  All,
  Controller,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { IncomingMessage } from 'node:http';
import type { ServerResponse } from 'node:http';
import { Public } from '../common/decorators/public.decorator.js';
import { McpAuthService } from './mcp-auth.service.js';
import { McpServerBuilder } from './mcp-server-builder.js';
import type { McpCaller } from './mcp.types.js';

/**
 * MCP 路由适配（Streamable HTTP）。
 * - POST/GET /api/mcp → SDK StreamableHTTPServerTransport 处理
 * - 鉴权：从 Authorization header 解析（Bearer JWT 或 bk_ Agent Token），
 *   结果注入 req.auth（SDK 会把它传到工具 handler 的 extra.authInfo）。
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
      throw new UnauthorizedException('未授权：请提供有效的访问令牌');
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
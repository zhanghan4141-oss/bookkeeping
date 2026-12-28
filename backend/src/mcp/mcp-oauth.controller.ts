import {
  Body,
  Controller,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthUser } from '../common/decorators/current-user.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import { McpOAuthService } from './mcp-oauth.service.js';
import type { ConfirmAuthDto, RegisterClientDto, TokenRequestDto } from './dto/mcp-oauth.dto.js';

/**
 * OAuth 阶段二控制器：
 * - POST /api/mcp/oauth/confirm  授权确认（登录态 JWT；前端授权页同意后调用）→ 返回带 code/state 跳转 URL
 * - POST /api/mcp/oauth/token    授权码 + code_verifier 换 access token（客户端调用，@Public）
 * 资源发现端点（/.well-known/oauth-*）由 main.ts 直接以 Express 路由挂在域根（GlobalPrefix 之外）。
 */
@Controller('mcp/oauth')
export class McpOAuthController {
  constructor(private readonly oauth: McpOAuthService) {}

  @Post('confirm')
  confirm(@CurrentUser() user: AuthUser, @Body() dto: ConfirmAuthDto) {
    return this.oauth.confirm(user.id, dto);
  }

  @Public()
  @Post('token')
  token(@Body() dto: TokenRequestDto) {
    return this.oauth.exchangeToken(dto);
  }

  @Public()
  @Post('register')
  register(@Body() dto: RegisterClientDto) {
    return this.oauth.registerClient(dto);
  }
}
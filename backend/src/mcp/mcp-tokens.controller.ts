import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthUser } from '../common/decorators/current-user.decorator.js';
import { CreateMcpTokenDto } from './dto/create-mcp-token.dto.js';
import { McpTokensService } from './mcp-tokens.service.js';

/** MCP Agent Token 管理（前端「我的 → MCP 授权」页对接） */
@Controller('mcp-tokens')
export class McpTokensController {
  constructor(private readonly tokens: McpTokensService) {}

  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateMcpTokenDto) {
    return this.tokens.create(user.id, dto.name, dto.scopes);
  }

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    return this.tokens.list(user.id);
  }

  @Delete(':id')
  async revoke(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tokens.revoke(user.id, id);
  }

  @Delete(':id/permanent')
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tokens.remove(user.id, id);
  }
}
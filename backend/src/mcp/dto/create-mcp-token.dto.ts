import { IsArray, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

/** 创建 MCP Agent Token */
export class CreateMcpTokenDto {
  @IsString()
  @MaxLength(64, { message: '名称不能超过 64 个字符' })
  name!: string;

  @IsArray()
  @IsIn(['bookkeeping:read', 'bookkeeping:write', 'bookkeeping:admin'], { each: true })
  scopes!: string[];
}
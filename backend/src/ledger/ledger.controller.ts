import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { LedgerAccessService } from '../common/access/ledger-access.service.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthUser } from '../common/decorators/current-user.decorator.js';
import {
  AddMemberDto,
  CreateLedgerDto,
  MoveLedgerDto,
  UpdateLedgerDto,
  UpdateMemberDto,
} from './dto/ledger.dto.js';
import { LedgerService } from './ledger.service.js';

@Controller('ledgers')
export class LedgerController {
  constructor(
    private readonly ledgerService: LedgerService,
    private readonly access: LedgerAccessService,
  ) {}

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateLedgerDto) {
    return this.ledgerService.create(user.id, dto);
  }

  @Get()
  findAll(@CurrentUser() user: AuthUser) {
    return this.ledgerService.findAll(user.id);
  }

  @Get(':id')
  async findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.access.assertMember(id, user.id);
    return this.ledgerService.findOne(user.id, id);
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateLedgerDto,
  ) {
    await this.access.assertWritable(id, user.id);
    return this.ledgerService.update(id, dto);
  }

  @Delete(':id')
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.access.assertOwner(id, user.id);
    return this.ledgerService.remove(id);
  }

  /** 移动账本归属空间（仅限移到当前用户自己的空间；成员可移动共享账本做个人归类） */
  @Put(':id/space')
  async moveSpace(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: MoveLedgerDto,
  ) {
    await this.access.assertMember(id, user.id);
    return this.ledgerService.moveSpace(user.id, id, dto.spaceId ?? null);
  }

  // ---- 成员管理 ----

  @Get(':id/members')
  async listMembers(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.access.assertMember(id, user.id);
    return this.ledgerService.listMembers(id);
  }

  @Post(':id/members')
  async addMember(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: AddMemberDto,
  ) {
    await this.access.assertOwner(id, user.id);
    return this.ledgerService.addMember(id, dto);
  }

  @Patch(':id/members/:userId')
  async updateMember(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Body() dto: UpdateMemberDto,
  ) {
    await this.access.assertOwner(id, user.id);
    return this.ledgerService.updateMember(id, userId, dto.role);
  }

  @Delete(':id/members/:userId')
  async removeMember(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ) {
    await this.access.assertOwner(id, user.id);
    return this.ledgerService.removeMember(id, userId);
  }

  /** 转让所有权：仅当前 owner 可发起；原 owner 自动变为 editor */
  @Post(':id/members/:userId/transfer')
  async transferOwner(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ) {
    await this.access.assertOwner(id, user.id);
    return this.ledgerService.transferOwner(id, userId, user.id);
  }

  /** 成员自行退出账本（非 owner） */
  @Post(':id/members/leave')
  async leave(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    await this.access.assertMember(id, user.id);
    return this.ledgerService.leaveLedger(id, user.id);
  }
}

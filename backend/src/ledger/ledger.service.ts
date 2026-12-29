import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  AddMemberDto,
  CreateLedgerDto,
  UpdateLedgerDto,
} from './dto/ledger.dto.js';

// 内置类别模板（支出/收入各含兜底类）
const DAILY_EXPENSE_CATEGORIES = [
  '餐饮', '交通', '购物', '大额购物', '美容', '居住', '娱乐', '医疗', '教育', '人情', '保险', '通信', '赡养抚养', '投资', '其他支出',
];
const DAILY_INCOME_CATEGORIES = [
  '工资', '奖金', '兼职收入', '理财', '租金收入', '礼金红包', '其他收入',
];
const LOAN_CATEGORIES = [
  { name: '还款本金', type: 'expense' },
  { name: '还款利息', type: 'expense' },
  { name: '贷款', type: 'income' },
];
// 经营账本模板：聚焦经营损益，资本往来仅留「筹资投入/分红提现」两类兜底
const BUSINESS_EXPENSE_CATEGORIES = [
  '采购成本', '员工薪酬', '房租', '水电物业', '广告推广', '办公费用',
  '交通差旅', '业务招待', '税费', '分红提现', '其他经营支出',
];
const BUSINESS_INCOME_CATEGORIES = [
  '营业收入', '其他业务收入', '筹资投入', '其他收入',
];

@Injectable()
export class LedgerService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 启动时补齐内置类别：内置清单扩充后，已有账本缺的新内置类自动补 seed。
   * 按 (type, name) 比对避免重复；新增类 sortOrder 接在现有最大值之后（不插队）。
   * 幂等：启动多跑也只补缺失的。
   */
  async onModuleInit() {
    const ledgers = await this.prisma.ledger.findMany({
      where: { type: { in: ['daily', 'business'] } },
      select: { id: true, type: true },
    });
    for (const { id, type } of ledgers) {
      const templates = type === 'business'
        ? { expense: BUSINESS_EXPENSE_CATEGORIES, income: BUSINESS_INCOME_CATEGORIES }
        : { expense: DAILY_EXPENSE_CATEGORIES, income: DAILY_INCOME_CATEGORIES };
      await this.backfillBuiltinCategories(id, templates);
    }
  }

  private async backfillBuiltinCategories(
    ledgerId: string,
    templates: { expense: string[]; income: string[] },
  ) {
    const existing = await this.prisma.category.findMany({
      where: { ledgerId },
      select: { name: true, type: true, sortOrder: true },
    });
    const have = new Set(existing.map((c) => `${c.type}:${c.name}`));
    const maxOrder = { expense: -1, income: -1 };
    for (const c of existing) {
      if (c.type !== 'expense' && c.type !== 'income') continue;
      if (c.sortOrder > maxOrder[c.type]) maxOrder[c.type] = c.sortOrder;
    }

    const rows: Prisma.CategoryCreateManyInput[] = [];
    const push = (name: string, type: 'expense' | 'income') => {
      if (have.has(`${type}:${name}`)) return;
      rows.push({ ledgerId, name, type, sortOrder: ++maxOrder[type], isBuiltin: true });
    };
    templates.expense.forEach((name) => push(name, 'expense'));
    templates.income.forEach((name) => push(name, 'income'));
    if (rows.length > 0) {
      await this.prisma.category.createMany({ data: rows });
    }
  }

  /** 我拥有的账本（owner）内名称不可重复 */
  private async assertNameAvailable(
    userId: string,
    name: string,
    excludeLedgerId?: string,
  ) {
    const exists = await this.prisma.ledgerMember.findFirst({
      where: {
        userId,
        role: 'owner',
        ledger: { name },
        ...(excludeLedgerId ? { ledgerId: { not: excludeLedgerId } } : {}),
      },
      select: { id: true },
    });
    if (exists) {
      throw new BadRequestException('已存在同名账本');
    }
  }

  async create(userId: string, dto: CreateLedgerDto) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('账本名称不能为空');
    await this.assertNameAvailable(userId, name);

    // 账本 + 成员 + 内置类别 原子写入，避免账本已创建但类别缺失
    return this.prisma.$transaction(async (tx) => {
      const ledger = await tx.ledger.create({
        data: {
          name,
          type: dto.type,
          icon: dto.icon,
          color: dto.color,
          currency: dto.currency ?? 'CNY',
          members: {
            create: { userId, role: 'owner' },
          },
        },
      });

      await this.seedCategories(ledger.id, dto.type, tx);

      // 创建时可选归属空间（用户自己的空间；缺省 = 默认空间）
      if (dto.spaceId) {
        const sp = await tx.userSpace.findUnique({ where: { id: dto.spaceId } });
        if (!sp || sp.userId !== userId) throw new BadRequestException('空间不存在');
        await tx.ledgerSpace.create({
          data: { userId, ledgerId: ledger.id, spaceId: dto.spaceId },
        });
      }
      return ledger;
    });
  }

  async findAll(userId: string) {
    const members = await this.prisma.ledgerMember.findMany({
      where: { userId },
      include: {
        ledger: { include: { _count: { select: { members: true } } } },
      },
      orderBy: { createdAt: 'asc' },
    });
    // 我拥有的账本 → 空间映射（共享账本不产生记录，恒默认空间）
    const spaceRows = await this.prisma.ledgerSpace.findMany({
      where: { userId },
      select: { ledgerId: true, spaceId: true },
    });
    const spaceByLedger = new Map(spaceRows.map((s) => [s.ledgerId, s.spaceId]));
    return members.map((m) => ({
      ...m.ledger,
      role: m.role,
      memberCount: m.ledger._count.members,
      // 每用户自己的归类（自己拥有或共享的账本都可被归到自己的空间；未归类 = null）
      spaceId: spaceByLedger.get(m.ledger.id) ?? null,
    }));
  }

  async findOne(userId: string, ledgerId: string) {
    const member = await this.prisma.ledgerMember.findUnique({
      where: { ledgerId_userId: { ledgerId, userId } },
      include: { ledger: true },
    });
    if (!member) throw new NotFoundException('账本不存在或无权访问');
    return { ...member.ledger, role: member.role };
  }

  async update(ledgerId: string, dto: UpdateLedgerDto) {
    const data: Prisma.LedgerUpdateInput = { ...dto };
    if (dto.name !== undefined) {
      const name = dto.name.trim();
      if (!name) throw new BadRequestException('账本名称不能为空');
      data.name = name;
      const owner = await this.prisma.ledgerMember.findFirst({
        where: { ledgerId, role: 'owner' },
        select: { userId: true },
      });
      if (owner) {
        await this.assertNameAvailable(owner.userId, name, ledgerId);
      }
    }
    return this.prisma.ledger.update({
      where: { id: ledgerId },
      data,
    });
  }

  async remove(ledgerId: string) {
    await this.prisma.ledger.delete({ where: { id: ledgerId } });
    return { success: true };
  }

  /**
   * 迁移账本类型：把旧类别流水按映射归入新类型的内置类别，删除所有旧类别，并改账本类型。
   * 目标类型仅 daily/custom/business（loan 有还款计划，不适用）。
   * 单个事务保证原子性；映射未覆盖的旧类别流水会落到「未分类」。
   */
  async migrateType(
    ledgerId: string,
    targetType: 'daily' | 'custom' | 'business',
    mappings: { fromCategoryId: string; toCategoryName: string }[],
  ) {
    const templates =
      targetType === 'business'
        ? { expense: BUSINESS_EXPENSE_CATEGORIES, income: BUSINESS_INCOME_CATEGORIES }
        : targetType === 'daily'
          ? { expense: DAILY_EXPENSE_CATEGORIES, income: DAILY_INCOME_CATEGORIES }
          : { expense: [], income: [] };

    const nameToType = new Map<string, 'expense' | 'income'>();
    const order = new Map<string, number>();
    templates.expense.forEach((n, i) => {
      nameToType.set(n, 'expense');
      order.set(n, i);
    });
    templates.income.forEach((n, i) => {
      nameToType.set(n, 'income');
      order.set(n, i);
    });

    for (const m of mappings) {
      if (!nameToType.has(m.toCategoryName)) {
        throw new BadRequestException(`目标类别不在 ${targetType} 类型模板中：${m.toCategoryName}`);
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const planCount = await tx.expensePlan.count({ where: { ledgerId } });
      if (planCount > 0) {
        throw new BadRequestException('该账本存在支出计划，暂不支持类型迁移');
      }

      const existing = await tx.category.findMany({ where: { ledgerId } });

      // 1. 确保每个目标类别存在（复用同名同类型并转正为内置、校正 sortOrder）
      const targetIdByName = new Map<string, string>();
      for (const [name, type] of nameToType) {
        const sort = order.get(name)!;
        const found = existing.find((c) => c.name === name && c.type === type);
        if (found) {
          await tx.category.update({
            where: { id: found.id },
            data: { isBuiltin: true, sortOrder: sort },
          });
          targetIdByName.set(name, found.id);
        } else {
          const created = await tx.category.create({
            data: { ledgerId, name, type, isBuiltin: true, sortOrder: sort },
          });
          targetIdByName.set(name, created.id);
        }
      }

      // 2. 迁流水
      for (const m of mappings) {
        const targetId = targetIdByName.get(m.toCategoryName)!;
        await tx.transaction.updateMany({
          where: { categoryId: m.fromCategoryId },
          data: { categoryId: targetId },
        });
      }

      // 3. 删除旧类别（不在目标类别中的全部；残留流水兜底归未分类）
      const keepIds = new Set(targetIdByName.values());
      for (const c of existing) {
        if (keepIds.has(c.id)) continue;
        await tx.transaction.updateMany({
          where: { categoryId: c.id },
          data: { categoryId: null },
        });
        await tx.category.delete({ where: { id: c.id } });
      }

      // 4. 改账本类型
      await tx.ledger.update({ where: { id: ledgerId }, data: { type: targetType } });

      return { success: true, migratedCategories: mappings.length };
    });
  }

  /**
   * 移动账本归属空间（仅限当前用户自己的空间；成员可移动共享账本做个人归类）。
   * spaceId 为空 = 取消归类（回到默认空间 / 共享空间，按是否本人所有区分）。
   */
  async moveSpace(userId: string, ledgerId: string, spaceId?: string | null) {
    await this.prisma.$transaction(async (tx) => {
      if (spaceId) {
        const sp = await tx.userSpace.findUnique({ where: { id: spaceId } });
        if (!sp || sp.userId !== userId) throw new BadRequestException('空间不存在');
        await tx.ledgerSpace.upsert({
          where: { userId_ledgerId: { userId, ledgerId } },
          update: { spaceId },
          create: { userId, ledgerId, spaceId },
        });
      } else {
        await tx.ledgerSpace.deleteMany({ where: { userId, ledgerId } });
      }
    });
    return { success: true, spaceId: spaceId ?? null };
  }

  // ---- 成员管理 ----

  async listMembers(ledgerId: string) {
    return this.prisma.ledgerMember.findMany({
      where: { ledgerId },
      include: {
        user: { select: { id: true, email: true, nickname: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async addMember(ledgerId: string, dto: AddMemberDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (!user) throw new NotFoundException('该邮箱未注册');

    return this.prisma.ledgerMember.upsert({
      where: { ledgerId_userId: { ledgerId, userId: user.id } },
      update: { role: dto.role },
      create: { ledgerId, userId: user.id, role: dto.role },
    });
  }

  async updateMember(ledgerId: string, userId: string, role: string) {
    if (role === 'owner') {
      throw new BadRequestException('所有权只能通过转让产生，不能直接设置 owner');
    }
    return this.prisma.ledgerMember.update({
      where: { ledgerId_userId: { ledgerId, userId } },
      data: { role },
    });
  }

  async removeMember(ledgerId: string, userId: string) {
    const member = await this.prisma.ledgerMember.findUnique({
      where: { ledgerId_userId: { ledgerId, userId } },
    });
    if (!member) throw new NotFoundException('成员不存在');
    if (member.role === 'owner') {
      throw new BadRequestException('账本所有者不能被移除，请先转让所有权');
    }
    await this.prisma.ledgerMember.delete({ where: { ledgerId_userId: { ledgerId, userId } } });
    return { success: true };
  }

  /**
   * 转让所有权（原子双写，账本始终恰一名 owner；原 owner 自动变为 editor）。
   * @param operatorUserId 操作者（当前 owner），用于审计记录
   */
  async transferOwner(ledgerId: string, newOwnerUserId: string, operatorUserId: string) {
    await this.prisma.$transaction(async (tx) => {
      const owner = await tx.ledgerMember.findFirst({
        where: { ledgerId, role: 'owner' },
      });
      if (!owner) throw new NotFoundException('账本不存在或暂无所有者');
      if (owner.userId === newOwnerUserId) {
        throw new BadRequestException('不能转让给自己');
      }
      const target = await tx.ledgerMember.findUnique({
        where: { ledgerId_userId: { ledgerId, userId: newOwnerUserId } },
      });
      if (!target) throw new BadRequestException('目标用户不是该账本成员');

      await tx.ledgerMember.update({
        where: { id: owner.id },
        data: { role: 'editor' },
      });
      await tx.ledgerMember.update({
        where: { id: target.id },
        data: { role: 'owner' },
      });

      // 转让后旧 owner 不再拥有账本（恒默认空间），清理其归类记录，
      // 防止未来再次转让回时陈旧 spaceId「复活」
      await tx.ledgerSpace.deleteMany({
        where: { userId: owner.userId, ledgerId },
      });

      // 明确的转让审计记录（比两条 generic member update 更可追溯账本易主历史）
      try {
        await tx.auditLog.create({
          data: {
            ledgerId,
            userId: operatorUserId,
            action: 'transfer_owner',
            entity: 'LedgerMember',
            entityId: ledgerId,
            summary: `转让账本所有权：${owner.userId} → ${newOwnerUserId}`,
            before: JSON.stringify({ from: owner.userId, to: newOwnerUserId }),
          },
        });
      } catch {
        // 审计失败不影响转让
      }
    });
    return this.listMembers(ledgerId);
  }

  /** 成员自行退出账本（owner 不可退出，需先转让所有权） */
  async leaveLedger(ledgerId: string, userId: string) {
    const member = await this.prisma.ledgerMember.findUnique({
      where: { ledgerId_userId: { ledgerId, userId } },
    });
    if (!member) throw new NotFoundException('不在该账本中');
    if (member.role === 'owner') {
      throw new BadRequestException('账本所有者不能退出账本，请先转让所有权');
    }
    await this.prisma.ledgerMember.delete({ where: { id: member.id } });
    return { success: true };
  }

  // ---- 内置类别 ----

  private async seedCategories(
    ledgerId: string,
    type: string,
    tx?: Prisma.TransactionClient,
  ) {
    const db = tx ?? this.prisma;
    if (type === 'loan') {
      const data = LOAN_CATEGORIES.map((c, i) => ({
        ledgerId,
        name: c.name,
        type: c.type,
        sortOrder: i,
        isBuiltin: true,
      }));
      await db.category.createMany({ data });
      return;
    }

    // 自定义账本不预置内置类别，完全由用户自建
    if (type === 'custom') return;

    const expenseNames = type === 'business' ? BUSINESS_EXPENSE_CATEGORIES : DAILY_EXPENSE_CATEGORIES;
    const incomeNames = type === 'business' ? BUSINESS_INCOME_CATEGORIES : DAILY_INCOME_CATEGORIES;

    const expense = expenseNames.map((name, i) => ({
      ledgerId,
      name,
      type: 'expense',
      sortOrder: i,
      isBuiltin: true,
    }));
    const income = incomeNames.map((name, i) => ({
      ledgerId,
      name,
      type: 'income',
      sortOrder: i,
      isBuiltin: true,
    }));
    await db.category.createMany({ data: [...expense, ...income] });
  }
}

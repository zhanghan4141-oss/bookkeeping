import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateCategoryDto, UpdateCategoryDto } from './dto/category.dto.js';

@Injectable()
export class CategoryService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(ledgerId: string) {
    return this.prisma.category.findMany({
      where: { ledgerId },
      orderBy: [{ type: 'asc' }, { sortOrder: 'asc' }],
      include: { _count: { select: { transactions: true } } },
    });
  }

  /** 同一账本内「同名且同类型」视为重复（收入/支出类别分开），创建或改名前校验 */
  private async assertNameAvailable(
    ledgerId: string,
    name: string,
    type: string,
    excludeId?: string,
  ) {
    const exists = await this.prisma.category.findFirst({
      where: {
        ledgerId,
        name,
        type,
        ...(excludeId ? { NOT: { id: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (exists) {
      throw new BadRequestException('已存在同名类别');
    }
  }

  async create(ledgerId: string, dto: CreateCategoryDto) {
    await this.assertNameAvailable(ledgerId, dto.name, dto.type);
    return this.prisma.category.create({
      data: { ...dto, ledgerId },
    });
  }

  async update(id: string, dto: UpdateCategoryDto) {
    const category = await this.prisma.category.findUnique({ where: { id } });
    if (!category) throw new NotFoundException('类别不存在');
    if (dto.name !== undefined || dto.type !== undefined) {
      await this.assertNameAvailable(
        category.ledgerId,
        dto.name ?? category.name,
        dto.type ?? category.type,
        id,
      );
    }
    return this.prisma.category.update({ where: { id }, data: dto });
  }

  async remove(id: string, targetCategoryId?: string | null) {
    const category = await this.prisma.category.findUnique({ where: { id } });
    if (!category) throw new NotFoundException('类别不存在');
    await this.prisma.$transaction(async (tx) => {
      // 迁移该类别下的流水：目标类别（同类型同账本）或未分类
      if (targetCategoryId) {
        const target = await tx.category.findUnique({ where: { id: targetCategoryId } });
        if (!target || target.ledgerId !== category.ledgerId || target.type !== category.type) {
          throw new BadRequestException('目标类别无效');
        }
        await tx.transaction.updateMany({
          where: { categoryId: id },
          data: { categoryId: targetCategoryId },
        });
      } else {
        await tx.transaction.updateMany({
          where: { categoryId: id },
          data: { categoryId: null },
        });
      }
      await tx.category.delete({ where: { id } });
    });
    return { success: true };
  }

  async findOne(id: string) {
    const category = await this.prisma.category.findUnique({ where: { id } });
    if (!category) throw new NotFoundException('类别不存在');
    return category;
  }
}

import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateTransactionDto {
  @IsString()
  @IsNotEmpty({ message: '账本不能为空' })
  ledgerId!: string;

  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsIn(['expense', 'income', 'transfer'])
  type!: 'expense' | 'income' | 'transfer';

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: '金额不能为负' })
  @Type(() => Number)
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(191, { message: '备注不能超过 191 个字符' })
  note?: string;

  @IsDateString()
  occurredAt!: string;
}

export class UpdateTransactionDto {
  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsIn(['expense', 'income', 'transfer'])
  type?: 'expense' | 'income' | 'transfer';

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Type(() => Number)
  amount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(191, { message: '备注不能超过 191 个字符' })
  note?: string;

  @IsOptional()
  @IsDateString()
  occurredAt?: string;
}

/** 转移流水到其它账本（categoryId 可省略/空 = 未分类；autoCategorize 时按源类别在目标账本 find-or-create） */
export class TransferTransactionDto {
  @IsString()
  @IsNotEmpty({ message: '目标账本不能为空' })
  ledgerId!: string;

  @IsOptional()
  @IsString()
  categoryId?: string | null;

  @IsOptional()
  autoCategorize?: boolean;
}

export class QueryTransactionDto {
  @IsOptional()
  @IsString()
  month?: string; // YYYY-MM

  @IsOptional()
  @IsString()
  year?: string; // YYYY

  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsIn(['expense', 'income', 'transfer'])
  type?: 'expense' | 'income' | 'transfer';

  @IsOptional()
  @IsString()
  keyword?: string;
}

export class RemoveManyTransactionDto {
  @IsArray()
  @IsString({ each: true })
  ids!: string[];
}

export class UpdateCategoryManyDto {
  @IsArray()
  @IsString({ each: true })
  ids!: string[];

  @IsString()
  @IsNotEmpty({ message: '请选择类别' })
  categoryId!: string;
}

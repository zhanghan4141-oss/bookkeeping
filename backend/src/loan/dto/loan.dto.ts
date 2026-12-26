import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CustomPeriodDto {
  /** 已有计划行 ID：编辑/撤销时带上，后端按行更新而不是删光重建（缺失 = 新增行） */
  @IsOptional()
  @IsString()
  id?: string;

  @IsOptional()
  @IsIn(['period', 'prepay'])
  kind?: 'period' | 'prepay';

  @IsDateString()
  dueDate!: string;

  // 本金：kind=period 的分账本金；kind=prepay 的提前还本金
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  principal?: number;

  // 利息：kind=period 的分账利息；kind=prepay 的提前还利息（缺省 0）
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  interest?: number;

  // 合计：历史合并期仅给总额（本金/利息都缺省时，全额当本金）
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  totalAmount?: number;
}

export class CreateLoanDto {
  @IsString()
  ledgerId!: string;

  @IsString()
  name!: string;

  @IsOptional()
  @IsIn(['borrow', 'lend'])
  direction?: 'borrow' | 'lend';

  @IsNumber()
  @Min(0)
  @Type(() => Number)
  principal!: number;

  @IsNumber()
  @Min(0)
  @Max(100)
  @Type(() => Number)
  annualRate!: number;

  @IsDateString()
  startDate!: string;

  @IsInt()
  @Min(1)
  @Max(360)
  @Type(() => Number)
  termMonths!: number;

  @IsInt()
  @Min(1)
  @Max(31)
  @Type(() => Number)
  repaymentDay!: number;

  @IsIn(['equal_installment', 'equal_principal', 'interest_first', 'custom'])
  repaymentMethod!: 'equal_installment' | 'equal_principal' | 'interest_first' | 'custom';

  /** 自定义贷款：创建时直接带每期金额（不传则默认最后一期还本），随创建直接入库 */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CustomPeriodDto)
  customPeriods?: CustomPeriodDto[];

  @IsOptional()
  @IsString()
  @MaxLength(191, { message: '备注不能超过 191 个字符' })
  note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32, { message: '还款卡号不能超过 32 个字符' })
  repaymentCardNo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64, { message: '贷款人不能超过 64 个字符' })
  borrowerName?: string;
}

export class UpdateLoanDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsIn(['borrow', 'lend'])
  direction?: 'borrow' | 'lend';

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  principal?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  @Type(() => Number)
  annualRate?: number;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(360)
  @Type(() => Number)
  termMonths?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  @Type(() => Number)
  repaymentDay?: number;

  @IsOptional()
  @IsIn(['equal_installment', 'equal_principal', 'interest_first', 'custom'])
  repaymentMethod?: 'equal_installment' | 'equal_principal' | 'interest_first' | 'custom';

  @IsOptional()
  @IsString()
  @MaxLength(191, { message: '备注不能超过 191 个字符' })
  note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32, { message: '还款卡号不能超过 32 个字符' })
  repaymentCardNo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64, { message: '贷款人不能超过 64 个字符' })
  borrowerName?: string;

  @IsOptional()
  @IsIn(['active', 'paid_off', 'closed'])
  status?: 'active' | 'paid_off' | 'closed';

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CustomPeriodDto)
  customPeriods?: CustomPeriodDto[];
}

export class PayRepaymentDto {
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  amount!: number; // 本次还款金额

  @IsOptional()
  @IsDateString()
  paidDate?: string;

  @IsOptional()
  @IsBoolean()
  syncTransactionsToPaidAt?: boolean; // 手动标记已还：同步该期还款流水时间到 paidAt
}

export class PrepayDto {
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  amount!: number; // 提前还的本金金额

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  interest?: number; // 提前还的利息金额（缺省 0，仅自定义贷款有意义）

  @IsDateString()
  prepayDate!: string; // 提前还款日期

  @IsOptional()
  @IsIn(['reduce_term', 'reduce_payment'])
  mode?: 'reduce_term' | 'reduce_payment'; // 部分提前还款方式：缩短期限 / 降低月供（默认降低月供）
}

export class CreatePlanEntryDto {
  @IsDateString()
  dueDate!: string;

  @IsNumber()
  @Min(0)
  @Type(() => Number)
  principal!: number;

  @IsNumber()
  @Min(0)
  @Type(() => Number)
  interest!: number;
}

export class UpdateRepaymentsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CustomPeriodDto)
  customPeriods!: CustomPeriodDto[];
}

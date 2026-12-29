import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import ExcelJS from 'exceljs';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { LedgerAccessService } from '../common/access/ledger-access.service.js';
import { generateRepaymentPlan } from '../loan/loan-calculator.js';
import { LoanService } from '../loan/loan.service.js';

const TRANSACTION_COLUMNS = ['日期', '类型', '类别', '金额', '备注', '记录人'];

/** 本地时间格式化：YYYY-MM-DD HH:mm（精确到分钟，与前端记账一致） */
function formatDateTime(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * 导入日期解析：随手记导出与本 app 模板的日期均为北京时间、不带时区
 * （如 '2026-12-27 09:43:48'）。生产容器时区是 UTC，直接 new Date() 会偏移 8 小时，
 * 这里把无时区时间按 UTC+8 标记，再转回正确的 UTC 时刻存储。
 */
function parseImportDate(v: unknown): Date {
  if (v instanceof Date) {
    // ExcelJS 读出的日期对象已按容器时区构造成墙钟时间，同样视为北京时间：整体提前 8h
    return new Date(v.getTime() - 8 * 3600 * 1000);
  }
  const s = String(v ?? '').trim();
  // 已带时区（Z / ±HH:mm）→ 直接解析
  if (/[zZ]|[+-]\d{2}:\d{2}$/.test(s)) return new Date(s);
  // 纯日期补 T00:00:00，再按北京时间（+08:00）解析
  const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s;
  return new Date(`${t.replace(' ', 'T')}+08:00`);
}

@Injectable()
export class ImportExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly loanService: LoanService,
    private readonly access: LedgerAccessService,
  ) {}

  /** 导出某账本某月流水为 .xlsx buffer */
  async exportTransactions(
    ledgerId: string,
    month: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const start = new Date(`${month}-01T00:00:00`);
    const end = new Date(start);
    end.setMonth(end.getMonth() + 1);

    const transactions = await this.prisma.transaction.findMany({
      where: { ledgerId, occurredAt: { gte: start, lt: end } },
      include: {
        category: { select: { name: true } },
        user: { select: { nickname: true } },
      },
      orderBy: { occurredAt: 'asc' },
    });

    const ledger = await this.prisma.ledger.findUnique({ where: { id: ledgerId } });

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('流水');
    sheet.columns = TRANSACTION_COLUMNS.map((header) => ({
      header,
      key: header,
      width: header === '备注' ? 30 : 15,
      style: header === '金额' ? { numFmt: '0.00' } : undefined,
    }));

    for (const tx of transactions) {
      sheet.addRow({
        日期: formatDateTime(tx.occurredAt),
        类型: tx.type === 'expense' ? '支出' : tx.type === 'income' ? '收入' : '转账',
        类别: tx.category?.name ?? '',
        金额: Number(tx.amount),
        备注: tx.note ?? '',
        记录人: tx.user.nickname,
      });
    }

    const buffer = (await workbook.xlsx.writeBuffer()) as unknown as Buffer;
    return { buffer, filename: `${ledger?.name ?? '流水'}_${month}.xlsx` };
  }

  /** 导出指定账本的数据（备份）：excel=流水表格，json=完整结构化数据 */
  async exportAll(
    userId: string,
    ledgerIds: string[],
    format: 'excel' | 'json',
  ): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    // viewer 收紧：导出目标账本中若有「仅查看」身份则拒绝（防止完整数据副本外泄）
    const memberRows = await this.prisma.ledgerMember.findMany({
      where: {
        userId,
        ledgerId: ledgerIds.length ? { in: ledgerIds } : undefined,
      },
      select: { ledgerId: true, role: true },
    });
    if (memberRows.some((m) => m.role === 'viewer')) {
      throw new ForbiddenException(
        '部分账本你仅可查看，无法导出全部账本，请先排除仅查看的账本再导出',
      );
    }
    const members = await this.prisma.ledgerMember.findMany({
      where: {
        userId,
        ledgerId: ledgerIds.length ? { in: ledgerIds } : undefined,
      },
      include: {
        ledger: {
          include: {
            categories: true,
            loans: { include: { repayments: { orderBy: [{ dueDate: 'asc' }, { periodNo: 'asc' }] } } },
          },
        },
      },
    });

    const accessibleIds = members.map((m) => m.ledgerId);
    const ledgerById = new Map(members.map((m) => [m.ledgerId, m.ledger]));

    const transactions = await this.prisma.transaction.findMany({
      where: { ledgerId: { in: accessibleIds } },
      include: {
        category: { select: { name: true } },
        user: { select: { nickname: true } },
      },
      orderBy: [{ ledgerId: 'asc' }, { occurredAt: 'asc' }],
    });

    const dateStr = new Date().toISOString().slice(0, 10);

    if (format === 'json') {
      const data = members.map((m) => {
        const ledger = m.ledger;
        return {
          ledger: {
            name: ledger.name,
            type: ledger.type,
            icon: ledger.icon,
            color: ledger.color,
            currency: ledger.currency,
          },
          categories: ledger.categories.map((c) => ({
            name: c.name,
            type: c.type,
            icon: c.icon,
            color: c.color,
            sortOrder: c.sortOrder,
            isBuiltin: c.isBuiltin,
          })),
          loans: ledger.loans.map((l) => ({
            name: l.name,
            direction: l.direction,
            principal: l.principal.toFixed(2),
            annualRate: Number(l.annualRate),
            startDate: l.startDate.toISOString().slice(0, 10),
            termMonths: l.termMonths,
            repaymentDay: l.repaymentDay,
            repaymentMethod: l.repaymentMethod,
            status: l.status,
            note: l.note,
            repayments: l.repayments.map((r) => ({
              periodNo: r.periodNo,
              kind: r.kind,
              dueDate: r.dueDate.toISOString().slice(0, 10),
              principalAmount: r.principalAmount.toFixed(2),
              interestAmount: r.interestAmount.toFixed(2),
              totalAmount: r.totalAmount.toFixed(2),
              paidAmount: r.paidAmount.toFixed(2),
              status: r.status,
              paidDate: r.paidDate ? r.paidDate.toISOString().slice(0, 10) : null,
              note: r.note,
            })),
          })),
          transactions: transactions
            .filter((t) => t.ledgerId === ledger.id)
            .map((t) => ({
              type: t.type,
              amount: t.amount.toFixed(2),
              categoryName: t.category?.name ?? '',
              note: t.note,
              occurredAt: t.occurredAt.toISOString(),
              userName: t.user.nickname,
            })),
        };
      });

      const buffer = Buffer.from(JSON.stringify(data, null, 2), 'utf-8');
      return {
        buffer,
        filename: `记账本备份_${dateStr}.json`,
        contentType: 'application/json',
      };
    }

    // excel：流水表格
    const columns = ['账本', ...TRANSACTION_COLUMNS];
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('全部流水');
    sheet.columns = columns.map((header) => ({
      header,
      key: header,
      width: header === '备注' ? 30 : 15,
      style: header === '金额' ? { numFmt: '0.00' } : undefined,
    }));

    for (const tx of transactions) {
      sheet.addRow({
        账本: ledgerById.get(tx.ledgerId)?.name ?? '',
        日期: formatDateTime(tx.occurredAt),
        类型: tx.type === 'expense' ? '支出' : tx.type === 'income' ? '收入' : '转账',
        类别: tx.category?.name ?? '',
        金额: Number(tx.amount),
        备注: tx.note ?? '',
        记录人: tx.user.nickname,
      });
    }

    const buffer = (await workbook.xlsx.writeBuffer()) as unknown as Buffer;
    return {
      buffer,
      filename: `记账本流水_${dateStr}.xlsx`,
      contentType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  /** 导出流水导入模板（表头 + 一行示例） */
  async exportTransactionTemplate(): Promise<{ buffer: Buffer; filename: string }> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('流水导入模板');
    sheet.columns = TRANSACTION_COLUMNS.map((header) => ({
      header,
      key: header,
      width: header === '备注' ? 30 : 15,
      style: header === '金额' ? { numFmt: '0.00' } : undefined,
    }));

    // 必填列表头用红色文字
    const requiredColumns = ['日期', '类型', '类别', '金额'];
    TRANSACTION_COLUMNS.forEach((header, idx) => {
      if (requiredColumns.includes(header)) {
        sheet.getCell(1, idx + 1).font = { color: { argb: 'FFFF0000' } };
      }
    });

    sheet.addRow({
      日期: '2026-01-01 12:00',
      类型: '支出',
      类别: '餐饮',
      金额: 12,
      备注: '示例备注',
      记录人: '（忽略）',
    });
    const buffer = (await workbook.xlsx.writeBuffer()) as unknown as Buffer;
    return { buffer, filename: '流水导入模板.xlsx' };
  }

  /** 导入流水：解析 .xlsx，返回成功/失败明细 */
  async importTransactions(
    ledgerId: string,
    userId: string,
    buffer: Buffer,
  ): Promise<{ successCount: number; createdCategories: number; errors: { row: number; message: string }[] }> {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const firstSheet = workbook.worksheets[0];
    if (!firstSheet) throw new BadRequestException('Excel 文件为空');

    // 识别格式：表头第 1 列 = 「交易类型」→ 随手记导出格式；
    // 否则走本 app 模板格式（日期|类型|类别|金额|备注|记录人）
    const header1 = String(firstSheet.getRow(1).getCell(1).value ?? '').trim();
    const isSuiShouJi = header1 === '交易类型';
    // 随手记导出分「支出/收入」两个 sheet，全部遍历；本 app 模板只认第一个 sheet
    const sheets = isSuiShouJi ? workbook.worksheets : [firstSheet];

    // 读取类别映射
    const categories = await this.prisma.category.findMany({ where: { ledgerId } });
    const categoryByName = new Map(categories.map((c) => [`${c.type}:${c.name}`, c]));

    const typeMap: Record<string, string> = { 支出: 'expense', 收入: 'income', 转账: 'transfer' };
    const errors: { row: number; message: string }[] = [];
    const rows: {
      type: string;
      categoryKey: string;
      amount: number;
      note: string;
      occurredAt: Date;
    }[] = [];

    for (const sheet of sheets) {
      const sheetLabel = sheets.length > 1 ? sheet.name : '';
      sheet.eachRow((row, rowNumber) => {
        if (rowNumber === 1) return; // 表头
        const rowLabel = sheetLabel ? `${sheetLabel}#${rowNumber}` : `${rowNumber}`;
        let dateVal: unknown;
        let typeStr: string;
        let categoryName: string;
        let amountVal: unknown;
        let note: string;

        if (isSuiShouJi) {
          // 随手记导出列：交易类型|日期|一级分类|二级分类|账户|币种|金额|成员|商家|项目分类|项目|记账人|备注
          typeStr = String(row.getCell(1).value ?? '').trim();
          dateVal = row.getCell(2).value;
          const cat1 = String(row.getCell(3).value ?? '').trim();
          const cat2 = String(row.getCell(4).value ?? '').trim();
          categoryName = cat2 || cat1; // 二级分类优先（可能跨一级重复，复用同一类别）；空则用一级
          amountVal = row.getCell(7).value;
          note = String(row.getCell(13).value ?? '').trim();
        } else {
          dateVal = row.getCell(1).value;
          typeStr = String(row.getCell(2).value ?? '').trim();
          categoryName = String(row.getCell(3).value ?? '').trim();
          amountVal = row.getCell(4).value;
          note = String(row.getCell(5).value ?? '').trim();
        }

        const amount = Number(amountVal);
        if (
          !dateVal ||
          !typeStr ||
          !categoryName ||
          amountVal === null ||
          amountVal === undefined ||
          amountVal === '' ||
          isNaN(amount)
        ) {
          errors.push({ row: rowNumber, message: `${rowLabel}：日期/类型/类别/金额不能为空` });
          return;
        }
        const type = typeMap[typeStr];
        if (!type) {
          errors.push({ row: rowNumber, message: `${rowLabel}：类型「${typeStr}」无效（应为 支出/收入/转账）` });
          return;
        }
        // 本 app 模板格式：类别必须已存在；随手记格式：类别不存在时自动创建
        if (!isSuiShouJi && !categoryByName.get(`${type}:${categoryName}`)) {
          errors.push({ row: rowNumber, message: `${rowLabel}：类别「${categoryName}」不存在，请先在账本中创建` });
          return;
        }
        const occurredAt = parseImportDate(dateVal);
        if (isNaN(occurredAt.getTime())) {
          errors.push({ row: rowNumber, message: `${rowLabel}：日期「${dateVal}」格式无效` });
          return;
        }
        rows.push({ type, categoryKey: `${type}:${categoryName}`, amount, note, occurredAt });
      });
    }

    // 全有或全无：只要有任意一行有问题，整体失败，不写入任何流水/类别，
    // 并列明错误行让用户修正后重新导入
    if (errors.length > 0) {
      throw new BadRequestException({
        message: `导入失败：${errors.length} 行数据有误，未导入任何数据。请修正这些行后重新导入`,
        errors: errors.slice(0, 100),
      });
    }

    // 写入期：类别创建 + 流水插入在同一事务内，中途出错整体回滚
    return await this.prisma.$transaction(async (tx) => {
      // 随手记格式：按「类型:类别名」自动创建缺失类（同名类别复用，不重复创建；跨一级分类的同名二级也合并）
      let createdCategories = 0;
      if (isSuiShouJi) {
        const missingKeys = new Set(rows.map((r) => r.categoryKey));
        for (const key of missingKeys) {
          if (categoryByName.has(key)) continue;
          const [type, name] = key.split(':');
          const created = await tx.category.create({
            data: { ledgerId, name, type, sortOrder: 0 },
          });
          categoryByName.set(key, created);
          createdCategories++;
        }
      }

      if (rows.length > 0) {
        await tx.transaction.createMany({
          data: rows.map((r) => ({
            ledgerId,
            userId,
            type: r.type,
            categoryId: categoryByName.get(r.categoryKey)?.id ?? null,
            amount: new Prisma.Decimal(r.amount),
            note: r.note,
            occurredAt: r.occurredAt,
          })),
        });
      }

      return { successCount: rows.length, createdCategories, errors: [] };
    });
  }

  /** 导出贷款还款计划 */
  async exportLoan(loanId: string): Promise<{ buffer: Buffer; filename: string }> {
    const loan = await this.prisma.loan.findUnique({
      where: { id: loanId },
      include: { repayments: { orderBy: [{ dueDate: 'asc' }, { periodNo: 'asc' }] } },
    });
    if (!loan) throw new NotFoundException('贷款不存在');

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('还款计划');
    sheet.columns = [
      { header: '期数', key: 'periodNo', width: 10 },
      { header: '到期日', key: 'dueDate', width: 15 },
      { header: '本金', key: 'principal', width: 15, style: { numFmt: '0.00' } },
      { header: '利息', key: 'interest', width: 15, style: { numFmt: '0.00' } },
      { header: '合计', key: 'total', width: 15, style: { numFmt: '0.00' } },
    ];
    for (const r of loan.repayments) {
      sheet.addRow({
        periodNo: r.periodNo,
        dueDate: (r.dueDate as Date).toISOString().slice(0, 10),
        principal: Number(r.principalAmount),
        interest: Number(r.interestAmount),
        total: Number(r.totalAmount),
      });
    }
    const buffer = (await workbook.xlsx.writeBuffer()) as unknown as Buffer;
    return { buffer, filename: `${loan.name}_还款计划.xlsx` };
  }

  /** 导出勾选贷款汇总（复刻「贷款情况」模板：信息列 + 动态月份列 + 总计/利息/本金） */
  async exportLoansSummary(
    userId: string,
    loanIds: string[],
  ): Promise<{ buffer: Buffer; filename: string }> {
    if (loanIds.length === 0) {
      throw new BadRequestException('请先勾选要导出的贷款');
    }

    // findOne 的推断返回类型偏窄（withDerived 参数被显式收窄），这里用精确接口断言
    type ExportLoan = {
      id: string;
      ledgerId: string;
      name: string;
      principal: Prisma.Decimal;
      annualRate: Prisma.Decimal;
      startDate: Date;
      status: string;
      repaymentDay: number;
      repaymentCardNo: string | null;
      remainingPrincipal: number | null;
      actualAnnualRate: number | null;
      repayments: {
        dueDate: Date;
        totalAmount: Prisma.Decimal;
        interestAmount: Prisma.Decimal;
        paidAmount: Prisma.Decimal;
      }[];
    };
    const loans: ExportLoan[] = [];
    for (const id of loanIds) {
      const loan = (await this.loanService.findOne(id)) as unknown as ExportLoan;
      await this.access.assertMember(loan.ledgerId, userId);
      loans.push(loan);
    }

    const round2 = (n: number) => Math.round(n * 100) / 100;
    // 统一按 UTC 口径取日期/月份，避免本地时区把日期前移一天
    const fmtDay = (d: Date) => d.toISOString().slice(0, 10);
    const fmtMonth = (d: Date) => d.toISOString().slice(0, 7).replace('-', '');
    const ymToDate = (ym: string) =>
      new Date(`${ym.slice(0, 4)}-${ym.slice(4, 6)}-01T00:00:00.000Z`);

    // 动态月份范围：所有贷款开始日期与还款到期日的最早/最晚月份
    const monthKeys = new Set<string>();
    for (const loan of loans) {
      monthKeys.add(fmtMonth(new Date(loan.startDate)));
      for (const r of loan.repayments) monthKeys.add(fmtMonth(new Date(r.dueDate)));
    }
    const sortedKeys = [...monthKeys].sort();
    const months: string[] = [];
    if (sortedKeys.length > 0) {
      let d = ymToDate(sortedKeys[0]);
      const end = ymToDate(sortedKeys[sortedKeys.length - 1]);
      while (d.getTime() <= end.getTime()) {
        months.push(fmtMonth(d));
        d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
      }
    }
    if (months.length === 0) months.push(fmtMonth(new Date()));

    const headers = [
      '姓名', '初始金额', '剩余本金', '利率', '实际利率', '开始时间', '结束时间',
      '贷款银行', '产品名称', '还款日', '还本日', '余额', '还款卡号',
      ...months,
    ];

    // 按年份分组月份列（用于年份表头与年度汇总）
    const yearGroups: { year: string; startIdx: number; endIdx: number }[] = [];
    {
      let i = 0;
      while (i < months.length) {
        const year = months[i].slice(0, 4);
        let j = i;
        while (j < months.length && months[j].slice(0, 4) === year) j++;
        yearGroups.push({ year, startIdx: i, endIdx: j - 1 });
        i = j;
      }
    }

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('贷款情况');

    // 填色与边框：表头黄色，还款日/还本日与已还期绿色；模块边框见下方
    const solidFill = (argb: string): ExcelJS.Fill =>
      ({ type: 'pattern', pattern: 'solid', fgColor: { argb } } as ExcelJS.Fill);
    const yellowFill = solidFill('FFFFFF00');
    const greenFill = solidFill('FF70AD47');
    const lastCol = 13 + months.length;
    const thinB = { style: 'thin' as const };
    const mediumB = { style: 'medium' as const };

    // 第 1 行：年份分组表头（信息列合并，各年份月份列合并标注「YYYY年」）
    sheet.addRow(new Array(13 + months.length).fill(null));
    sheet.mergeCells(1, 1, 1, 13);
    for (const g of yearGroups) {
      if (g.endIdx > g.startIdx) {
        sheet.mergeCells(1, 14 + g.startIdx, 1, 14 + g.endIdx);
      }
      const c = sheet.getCell(1, 14 + g.startIdx);
      c.value = `${g.year}年`;
      c.alignment = { horizontal: 'center' };
    }

    // 第 2 行：列名
    sheet.addRow(headers);

    const monthTotals = new Array<number>(months.length).fill(0);
    const monthInterest = new Array<number>(months.length).fill(0);
    const monthPrincipal = new Array<number>(months.length).fill(0);
    let sumPrincipal = 0;
    let sumRemaining = 0;

    for (const loan of loans) {
      const perTotal = new Array<number>(months.length).fill(0);
      const perInterest = new Array<number>(months.length).fill(0);
      const perUnpaid = new Array<boolean>(months.length).fill(false);
      for (const r of loan.repayments) {
        const idx = months.indexOf(fmtMonth(new Date(r.dueDate)));
        if (idx < 0) continue;
        const total = Number(r.totalAmount);
        const interest = Number(r.interestAmount);
        const paid = Number(r.paidAmount);
        perTotal[idx] += total;
        perInterest[idx] += interest;
        if (paid < total - 0.005) perUnpaid[idx] = true; // 存在未还清 → 该月非「已还」
      }
      for (let i = 0; i < months.length; i++) {
        monthTotals[i] += perTotal[i];
        monthInterest[i] += perInterest[i];
        monthPrincipal[i] += perTotal[i] - perInterest[i]; // 本金 = 总额 − 利息
      }

      const principal = Number(loan.principal);
      const remaining = Number(loan.remainingPrincipal ?? 0);
      sumPrincipal += principal;
      sumRemaining += remaining;

      // 结束时间 = 最晚一笔到期日（含提前/额外还款），无计划则用开始日期
      const dueTimes = loan.repayments.map((r) => new Date(r.dueDate).getTime());
      const endDate = dueTimes.length
        ? new Date(Math.max(...dueTimes))
        : new Date(loan.startDate);

      const loanRow = sheet.addRow([
        loan.name,
        round2(principal),
        round2(remaining),
        Number(loan.annualRate),
        loan.actualAnnualRate == null ? null : Number(loan.actualAnnualRate),
        fmtDay(new Date(loan.startDate)),
        fmtDay(endDate),
        '', // 贷款银行 留空
        '', // 产品名称 留空
        loan.status === 'paid_off' ? 32 : loan.repaymentDay,
        '', // 还本日 留空
        '', // 余额 留空
        loan.repaymentCardNo ?? '',
        ...perTotal.map((v) => (v === 0 ? null : round2(v))),
      ]);
      // 还款日/还本日两列绿色；已还期（该月有计划且全部还清）月份列绿色
      loanRow.getCell(10).fill = greenFill;
      loanRow.getCell(11).fill = greenFill;
      for (let i = 0; i < months.length; i++) {
        if (perTotal[i] > 0 && !perUnpaid[i]) {
          loanRow.getCell(14 + i).fill = greenFill;
        }
      }
    }

    const infoBlank = new Array<null>(10).fill(null); // 利率..还款卡号（总计行已填初始金额/剩余本金）
    const allBlank = new Array<null>(12).fill(null); // 初始金额..还款卡号（利息/本金行全空）
    sheet.addRow([
      '总计',
      round2(sumPrincipal),
      round2(sumRemaining),
      ...infoBlank,
      ...monthTotals.map((v) => (v === 0 ? null : round2(v))),
    ]);
    sheet.addRow([
      '利息',
      ...allBlank,
      ...monthInterest.map((v) => (v === 0 ? null : round2(v))),
    ]);
    sheet.addRow([
      '本金',
      ...allBlank,
      ...monthPrincipal.map((v) => (v === 0 ? null : round2(v))),
    ]);

    // 年度汇总（模板样式）：标签紧贴年度数值左侧一格，标签+数值各加细边框
    const yearTotals: Record<string, number> = {};
    const yearInterest: Record<string, number> = {};
    const yearPrincipal: Record<string, number> = {};
    for (let i = 0; i < months.length; i++) {
      const y = months[i].slice(0, 4);
      yearTotals[y] = (yearTotals[y] ?? 0) + monthTotals[i];
      yearInterest[y] = (yearInterest[y] ?? 0) + monthInterest[i];
      yearPrincipal[y] = (yearPrincipal[y] ?? 0) + monthPrincipal[i];
    }
    const addYearRow = (label: string, totals: Record<string, number>) => {
      const row = sheet.addRow(new Array<number | null>(13 + months.length).fill(null));
      for (const g of yearGroups) {
        const valueCol = 14 + g.endIdx;
        row.getCell(valueCol).value = round2(totals[g.year] ?? 0);
        // 标签放在数值左侧一格（该年次末月列）；年份只有一个月时放最左列
        const labelCol = g.endIdx > g.startIdx ? valueCol - 1 : 1;
        row.getCell(labelCol).value = label;
        row.getCell(labelCol).border = { left: thinB, right: thinB, top: thinB, bottom: thinB };
        row.getCell(valueCol).border = { left: thinB, right: thinB, top: thinB, bottom: thinB };
      }
    };
    sheet.addRow([]);
    addYearRow('年还款额', yearTotals);
    addYearRow('年利息', yearInterest);
    addYearRow('年本金', yearPrincipal);

    // 样式：年份表头与列名加粗、冻结前两行、金额/月份列数字格式、列宽
    const yearHeaderRow = sheet.getRow(1);
    yearHeaderRow.font = { bold: true };
    yearHeaderRow.height = 18;
    const headerRow = sheet.getRow(2);
    headerRow.font = { bold: true };
    headerRow.alignment = { horizontal: 'center' };
    sheet.views = [{ state: 'frozen', ySplit: 2 }];

    sheet.getColumn(1).width = 16; // 姓名
    sheet.getColumn(2).width = 12;
    sheet.getColumn(3).width = 12;
    sheet.getColumn(4).width = 8;
    sheet.getColumn(5).width = 8;
    sheet.getColumn(6).width = 12;
    sheet.getColumn(7).width = 12;
    sheet.getColumn(8).width = 10;
    sheet.getColumn(9).width = 12;
    sheet.getColumn(10).width = 8;
    sheet.getColumn(11).width = 8;
    sheet.getColumn(12).width = 8;
    sheet.getColumn(13).width = 21;
    sheet.getColumn(2).numFmt = '0.00';
    sheet.getColumn(3).numFmt = '0.00';
    sheet.getColumn(4).numFmt = '0.00';
    sheet.getColumn(5).numFmt = '0.00';
    for (let i = 0; i < months.length; i++) {
      const col = sheet.getColumn(14 + i);
      col.width = 10;
      col.numFmt = '0.00';
    }

    // 表头两行黄色
    for (let c = 1; c <= lastCol; c++) {
      sheet.getCell(1, c).fill = yellowFill;
      sheet.getCell(2, c).fill = yellowFill;
    }

    // 模块边框（复刻模板）：信息块(姓名..还款卡号)与月份块各自外框 medium、内部网格 thin；
    // 信息块的表头下沿与总计行上沿为 medium 分隔线
    const totalRow = 3 + loans.length; // 总计行 = 年份表头(1) + 列名(2) + N 笔贷款 + 1
    for (let r = 2; r <= totalRow; r++) {
      for (let c = 1; c <= lastCol; c++) {
        const isInfo = c <= 13;
        const isFirst = isInfo ? c === 1 : c === 14;
        const isLast = isInfo ? c === 13 : c === lastCol;
        sheet.getCell(r, c).border = {
          left: isFirst ? mediumB : thinB,
          right: isLast ? mediumB : thinB,
          top: r === 2 || (isInfo && r === totalRow) ? mediumB : thinB,
          bottom: r === totalRow || (r === 2 && isInfo) ? mediumB : thinB,
        };
      }
    }

    const buffer = (await workbook.xlsx.writeBuffer()) as unknown as Buffer;
    return { buffer, filename: `贷款情况_${fmtDay(new Date())}.xlsx` };
  }

  /** 导入自定义还款计划 */
  async importLoan(
    loanId: string,
    buffer: Buffer,
  ): Promise<{ success: boolean; periods: number }> {
    const loan = await this.prisma.loan.findUnique({ where: { id: loanId } });
    if (!loan) throw new NotFoundException('贷款不存在');

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new BadRequestException('Excel 文件为空');

    const customPeriods: { dueDate: Date; totalAmount: number }[] = [];
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const dueDate = new Date(row.getCell(2).value as string | Date);
      const total = Number(row.getCell(5).value);
      if (!isNaN(dueDate.getTime()) && !isNaN(total)) {
        customPeriods.push({ dueDate, totalAmount: total });
      }
    });

    if (customPeriods.length !== loan.termMonths) {
      throw new BadRequestException(
        `期数不匹配：Excel 有 ${customPeriods.length} 期，贷款需要 ${loan.termMonths} 期`,
      );
    }

    const plan = generateRepaymentPlan({
      principal: Number(loan.principal),
      annualRate: Number(loan.annualRate),
      startDate: loan.startDate,
      termMonths: loan.termMonths,
      repaymentDay: loan.repaymentDay,
      method: 'custom',
      customPeriods,
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.loanRepayment.deleteMany({ where: { loanId } });
      await tx.loanRepayment.createMany({
        data: plan.map((p) => ({
          loanId,
          periodNo: p.periodNo,
          dueDate: p.dueDate,
          principalAmount: new Prisma.Decimal(p.principalAmount),
          interestAmount: new Prisma.Decimal(p.interestAmount),
          totalAmount: new Prisma.Decimal(p.totalAmount),
        })),
      });
    });

    return { success: true, periods: plan.length };
  }
}

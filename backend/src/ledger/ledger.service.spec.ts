import { LedgerService } from './ledger.service.js';

/** 构建一个可控 prisma 的 LedgerService（onModuleInit 的 ledger.findMany 返回空，避免真实查询） */
function makeService(overrides: Record<string, unknown> = {}) {
  const prisma = {
    ledger: { findMany: async () => [] as never[] },
    category: {
      findMany: async () => [],
      createMany: async () => ({ count: 0 }),
    },
    ledgerMember: { findFirst: async () => null },
    ...overrides,
  };
  return new LedgerService(prisma as never);
}

const DAILY_TEMPLATES = {
  expense: ['餐饮', '交通', '购物', '大额购物', '美容', '居住', '娱乐', '医疗', '教育', '人情', '保险', '通信', '赡养抚养', '投资', '其他支出'],
  income: ['工资', '奖金', '兼职收入', '理财', '租金收入', '礼金红包', '其他收入'],
};

const BUSINESS_TEMPLATES = {
  expense: ['采购成本', '员工薪酬', '房租', '水电物业', '广告推广', '办公费用', '交通差旅', '业务招待', '税费', '分红提现', '其他经营支出'],
  income: ['营业收入', '其他业务收入', '筹资投入', '其他收入'],
};

describe('builtin categories backfill', () => {
  it('补齐缺失内置类：sortOrder 接在现有最大值之后，已存在的同名类跳过', async () => {
    const created: unknown[] = [];
    const service = makeService({
      category: {
        // 账本已有：餐饮(内置 exp 0)、交通(内置 exp 1)、工资(内置 inc 0)、兼职收入(自定义 inc 0)
        findMany: async () => [
          { name: '餐饮', type: 'expense', sortOrder: 0 },
          { name: '交通', type: 'expense', sortOrder: 1 },
          { name: '工资', type: 'income', sortOrder: 0 },
          { name: '兼职收入', type: 'income', sortOrder: 0 },
        ],
        createMany: async (args: { data: unknown[] }) => {
          created.push(...args.data);
          return { count: args.data.length };
        },
      },
    });

    // 直接调用私有方法（通过类型收窄）
    const self = service as unknown as { backfillBuiltinCategories: (id: string, templates: { expense: string[]; income: string[] }) => Promise<void> };
    await self.backfillBuiltinCategories('ledger-1', DAILY_TEMPLATES);

    // 已存在的餐厅/交通/工资/兼职收入 → 不重复创建
    expect(created).not.toContainEqual(expect.objectContaining({ name: '餐饮' }));
    expect(created).not.toContainEqual(expect.objectContaining({ name: '兼职收入' }));

    // 新增内置类：支出补齐到完整清单，收入补齐
    const names = created.map((c) => ({ n: (c as any).name, t: (c as any).type, s: (c as any).sortOrder }));
    expect(names).toEqual([
      { n: '购物', t: 'expense', s: 2 },
      { n: '大额购物', t: 'expense', s: 3 },
      { n: '美容', t: 'expense', s: 4 },
      { n: '居住', t: 'expense', s: 5 },
      { n: '娱乐', t: 'expense', s: 6 },
      { n: '医疗', t: 'expense', s: 7 },
      { n: '教育', t: 'expense', s: 8 },
      { n: '人情', t: 'expense', s: 9 },
      { n: '保险', t: 'expense', s: 10 },
      { n: '通信', t: 'expense', s: 11 },
      { n: '赡养抚养', t: 'expense', s: 12 },
      { n: '投资', t: 'expense', s: 13 },
      { n: '其他支出', t: 'expense', s: 14 },
      { n: '奖金', t: 'income', s: 1 },
      { n: '理财', t: 'income', s: 2 },
      { n: '租金收入', t: 'income', s: 3 },
      { n: '礼金红包', t: 'income', s: 4 },
      { n: '其他收入', t: 'income', s: 5 },
    ]);
    // 全部标记内置
    expect(created.every((c) => (c as any).isBuiltin === true)).toBe(true);
  });

  it('幂等：已有全部内置类时不创建任何分类', async () => {
    let calls = 0;
    const service = makeService({
      category: {
        findMany: async () => [
          { name: '餐饮', type: 'expense', sortOrder: 0 },
          { name: '交通', type: 'expense', sortOrder: 1 },
          { name: '购物', type: 'expense', sortOrder: 2 },
          { name: '大额购物', type: 'expense', sortOrder: 3 },
          { name: '美容', type: 'expense', sortOrder: 4 },
          { name: '居住', type: 'expense', sortOrder: 5 },
          { name: '娱乐', type: 'expense', sortOrder: 6 },
          { name: '医疗', type: 'expense', sortOrder: 7 },
          { name: '教育', type: 'expense', sortOrder: 8 },
          { name: '人情', type: 'expense', sortOrder: 9 },
          { name: '保险', type: 'expense', sortOrder: 10 },
          { name: '通信', type: 'expense', sortOrder: 11 },
          { name: '赡养抚养', type: 'expense', sortOrder: 12 },
          { name: '投资', type: 'expense', sortOrder: 13 },
          { name: '其他支出', type: 'expense', sortOrder: 14 },
          { name: '工资', type: 'income', sortOrder: 0 },
          { name: '奖金', type: 'income', sortOrder: 1 },
          { name: '兼职收入', type: 'income', sortOrder: 2 },
          { name: '理财', type: 'income', sortOrder: 3 },
          { name: '租金收入', type: 'income', sortOrder: 4 },
          { name: '礼金红包', type: 'income', sortOrder: 5 },
          { name: '其他收入', type: 'income', sortOrder: 6 },
        ],
        createMany: async () => {
          calls += 1;
          return { count: 0 };
        },
      },
    });
    const self = service as unknown as { backfillBuiltinCategories: (id: string, templates: { expense: string[]; income: string[] }) => Promise<void> };
    await self.backfillBuiltinCategories('ledger-1', DAILY_TEMPLATES);
    expect(calls).toBe(0);
  });

  it('经营模板：补齐经营内置类且 sortOrder 正确', async () => {
    const created: unknown[] = [];
    const service = makeService({
      category: {
        findMany: async () => [
          { name: '采购成本', type: 'expense', sortOrder: 0 },
          { name: '营业收入', type: 'income', sortOrder: 0 },
        ],
        createMany: async (args: { data: unknown[] }) => {
          created.push(...args.data);
          return { count: args.data.length };
        },
      },
    });
    const self = service as unknown as { backfillBuiltinCategories: (id: string, templates: { expense: string[]; income: string[] }) => Promise<void> };
    await self.backfillBuiltinCategories('ledger-1', BUSINESS_TEMPLATES);

    const names = created.map((c) => ({ n: (c as any).name, t: (c as any).type }));
    expect(names).toEqual([
      { n: '员工薪酬', t: 'expense' },
      { n: '房租', t: 'expense' },
      { n: '水电物业', t: 'expense' },
      { n: '广告推广', t: 'expense' },
      { n: '办公费用', t: 'expense' },
      { n: '交通差旅', t: 'expense' },
      { n: '业务招待', t: 'expense' },
      { n: '税费', t: 'expense' },
      { n: '分红提现', t: 'expense' },
      { n: '其他经营支出', t: 'expense' },
      { n: '其他业务收入', t: 'income' },
      { n: '筹资投入', t: 'income' },
      { n: '其他收入', t: 'income' },
    ]);
  });
});

describe('migrateType', () => {
  it('迁移到经营：复用同名类别转正、迁流水、删旧类别、改类型', async () => {
    const existing = [
      { id: 'c-employee', name: '员工工资', type: 'expense', isBuiltin: false },
      { id: 'c-rent', name: '房租', type: 'expense', isBuiltin: false },
      { id: 'c-dining', name: '餐饮', type: 'expense', isBuiltin: true },
      { id: 'c-salary', name: '工资', type: 'income', isBuiltin: true },
    ];
    let nextId = 1;
    const categoryUpdates: { id: string; data: Record<string, unknown> }[] = [];
    const created: { id: string; name: string; type: string }[] = [];
    const flowMoves: { from: string; to: string | null }[] = [];
    const deletedIds: string[] = [];
    const ledgerUpdates: Record<string, unknown>[] = [];

    const tx = {
      expensePlan: { count: async () => 0 as number },
      category: {
        findMany: async () => existing,
        update: async (args: { where: { id: string }; data: Record<string, unknown> }) => {
          categoryUpdates.push({ id: args.where.id, data: args.data });
          return { id: args.where.id };
        },
        create: async (args: { data: { name: string; type: string } }) => {
          const c = { id: `new-${nextId++}`, name: args.data.name, type: args.data.type };
          created.push(c);
          return c;
        },
        delete: async (args: { where: { id: string } }) => {
          deletedIds.push(args.where.id);
        },
      },
      transaction: {
        updateMany: async (args: { where: { categoryId: string }; data: { categoryId: string | null } }) => {
          flowMoves.push({ from: args.where.categoryId, to: args.data.categoryId });
        },
      },
      ledger: {
        update: async (args: { data: Record<string, unknown> }) => {
          ledgerUpdates.push(args.data);
        },
      },
    };

    const service = makeService({
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    });

    const result = await service.migrateType('ledger-1', 'business', [
      { fromCategoryId: 'c-employee', toCategoryName: '员工薪酬' },
      { fromCategoryId: 'c-rent', toCategoryName: '房租' },
    ]);

    expect(result.success).toBe(true);
    expect(result.migratedCategories).toBe(2);

    // 复用同名「房租」转正为内置
    expect(categoryUpdates).toContainEqual({ id: 'c-rent', data: { isBuiltin: true, sortOrder: 2 } });

    // 缺失的经营类别被新建（含映射目标「员工薪酬」）
    expect(created.some((c) => c.name === '员工薪酬' && c.type === 'expense')).toBe(true);
    expect(created.some((c) => c.name === '营业收入' && c.type === 'income')).toBe(true);

    // 流水：员工工资 → 员工薪酬（新建 id）
    const employeeTarget = created.find((c) => c.name === '员工薪酬')!;
    expect(flowMoves).toContainEqual({ from: 'c-employee', to: employeeTarget.id });

    // 旧的员工工资、家庭内置「餐饮」「工资」被删；复用「房租」保留
    expect(deletedIds).toContain('c-employee');
    expect(deletedIds).toContain('c-dining');
    expect(deletedIds).toContain('c-salary');
    expect(deletedIds).not.toContain('c-rent');

    // 账本类型改为 business
    expect(ledgerUpdates).toContainEqual({ type: 'business' });
  });

  it('有支出计划的账本拒绝迁移', async () => {
    const tx = {
      expensePlan: { count: async () => 1 as number },
    };
    const service = makeService({
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    });

    await expect(
      service.migrateType('ledger-1', 'business', []),
    ).rejects.toThrow('该账本存在支出计划');
  });

  it('映射目标不在目标类型模板时拒绝', async () => {
    const tx = {
      expensePlan: { count: async () => 0 as number },
    };
    const service = makeService({
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    });

    await expect(
      service.migrateType('ledger-1', 'business', [
        { fromCategoryId: 'c1', toCategoryName: '不存在的类别' },
      ]),
    ).rejects.toThrow('目标类别不在 business 类型模板中');
  });
});
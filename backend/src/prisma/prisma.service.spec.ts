import { runBulkAudit } from './prisma.service.js';
import { runWithContext } from '../common/request-context.js';

describe('runBulkAudit', () => {
  it('updateMany：先取改前数组，按账本分组各记一条聚合日志，after 存计数', async () => {
    const logged: any[] = [];
    const client = {
      transaction: {
        findMany: async ({ where }: any) => [
          { id: 't1', ledgerId: 'L', name: '早午晚餐' },
          { id: 't2', ledgerId: 'L', note: '地铁费' },
          { id: 't3', ledgerId: 'M', note: '其它账本' },
        ],
      },
      auditLog: { create: async (args: any) => logged.push(args.data) },
    };
    const ranClient = { transaction: { updateMany: async () => ({ count: 2 }) } };

    const result = await runWithContext({ userId: 'u1' }, () =>
      runBulkAudit(
        client,
        'Transaction',
        'updateMany',
        { where: { id: { in: ['t1', 't2', 't3'] } }, data: { categoryId: 'c1' } },
        (a) => ranClient.transaction.updateMany(a),
      ),
    );

    expect(result).toEqual({ count: 2 });
    // 每账本一条聚合日志
    expect(logged).toHaveLength(2);
    const lLedger = logged.find((l) => l.ledgerId === 'L');
    expect(lLedger).toMatchObject({
      userId: 'u1',
      action: 'update',
      entity: 'Transaction',
      entityId: 'bulk',
      summary: '批量修改了2条流水',
    });
    const beforeL = JSON.parse(lLedger.before);
    expect(beforeL).toHaveLength(2);
    expect(beforeL[0].id).toBe('t1');
    expect(lLedger.after).toBe(JSON.stringify({ count: 2 }));

    const mLedger = logged.find((l) => l.ledgerId === 'M');
    expect(JSON.parse(mLedger.before)).toHaveLength(1);
  });

  it('deleteMany：action 为 delete，before 存被删数组', async () => {
    const logged: any[] = [];
    const client = {
      category: {
        findMany: async () => [{ id: 'c1', ledgerId: 'L', name: '早午晚餐' }],
      },
      auditLog: { create: async (args: any) => logged.push(args.data) },
    };

    await runWithContext({ userId: 'u1' }, () =>
      runBulkAudit(
        client,
        'Category',
        'deleteMany',
        { where: { id: { in: ['c1'] } } },
        () => ({ count: 1 }),
      ),
    );

    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      action: 'delete',
      entity: 'Category',
      summary: '批量删除了1条分类',
    });
    expect(JSON.parse(logged[0].before)).toHaveLength(1);
  });

  it('非审计模型 / 无登录用户：不写日志，主操作仍执行', async () => {
    const client = { user: { findMany: async () => [{ id: 'x' }] } };
    const ran = await runBulkAudit(
      client,
      'User',
      'updateMany',
      { where: { id: 'x' }, data: {} },
      () => ({ count: 1 }),
    );
    expect(ran).toEqual({ count: 1 });
  });

  it('日志写入失败不影响主操作', async () => {
    const client = {
      transaction: { findMany: async () => [{ id: 't1', ledgerId: 'L', note: 'x' }] },
      auditLog: {
        create: async () => {
          throw new Error('db down');
        },
      },
    };
    const result = await runWithContext({ userId: 'u1' }, () =>
      runBulkAudit(client, 'Transaction', 'updateMany', { where: {} }, () => ({ count: 1 })),
    );
    expect(result).toEqual({ count: 1 });
  });
});
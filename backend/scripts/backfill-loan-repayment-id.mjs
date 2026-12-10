/**
 * 回填脚本：为既有贷款流水补齐 `Transaction.loanRepaymentId`。
 *
 * 背景：`loanRepaymentId` 是后加的关联字段（见 migration
 * `20261209000000_add_transaction_loan_repayment_id`）。新增列后，历史贷款的
 * 每期还款/提前还款流水该列为 NULL；编辑这些旧贷款时后端按该列精确定位/删除流水，
 * NULL 会导致旧流水被误删或无法撤销。本脚本按现有备注/日期规则把 NULL 补齐。
 *
 * 匹配规则（与后端 `loan.service.ts` 生成流水时的备注格式一致）：
 *  - 放款收入（type=income，备注「{贷款名} 放款」）→ 不关联，跳过。
 *  - 普通期支出（备注含「第{N}期」）→ 按 periodNo 精确关联 kind='period' 的还款期。
 *  - 提前还款支出（备注含「提前还款/提前结清」）→ 按 occurredAt 日期关联 kind='prepay'
 *    的还款期；同日多笔再用「本金/利息 + 金额」区分。
 *  - 旧格式期支出（备注只写「还款/还款本金/还款利息」，无贷款名、无「第N期」）→
 *    按 occurredAt 日期（等于 dueDate，晚还时等于 paidDate）定位 kind='period' 的还款期；
 *    同日多期再用「本金/利息/合计 + 金额」区分。
 *  - 「额外还款」（未来日期的计划行）与本字段同一提交引入，历史无此类 NULL 流水，故不处理。
 *
 * 幂等：只处理 loanRepaymentId 为 NULL 的流水，可重复执行。
 *
 * 运行方式（backend 目录下，需 DATABASE_URL）：
 *   node --env-file=.env scripts/backfill-loan-repayment-id.mjs
 * 上线前可用 DRY_RUN=1 空跑验证（只打印匹配结果、不写库）。
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

// DRY_RUN=1 时只打印将匹配的结果、不写入数据库
const dryRun = process.env.DRY_RUN === '1';

// 与后端 loan.service.ts 的 fmtDay 保持一致的日期归一化（UTC 截断到日）
const fmtDay = (d) => new Date(d).toISOString().slice(0, 10);

async function main() {
  const loans = await prisma.loan.findMany({ select: { id: true } });

  let matched = 0;
  let skipped = 0;
  let dryLogged = 0;
  const unmatched = [];

  for (const { id: loanId } of loans) {
    const repayments = await prisma.loanRepayment.findMany({
      where: { loanId },
      select: {
        id: true,
        periodNo: true,
        kind: true,
        dueDate: true,
        paidDate: true,
        principalAmount: true,
        interestAmount: true,
        totalAmount: true,
      },
    });

    const periodByNo = new Map(
      repayments
        .filter((r) => r.kind === 'period')
        .map((r) => [r.periodNo, r]),
    );

    // prepay 按日期分组（同日可能有多笔：本金/利息、或用户同日做两次提前还款）
    const prepayByDate = new Map();
    for (const r of repayments.filter((r) => r.kind === 'prepay')) {
      const key = fmtDay(r.dueDate);
      if (!prepayByDate.has(key)) prepayByDate.set(key, []);
      prepayByDate.get(key).push(r);
    }

    // 旧格式期流水按日期定位：occurredAt 通常等于 dueDate，晚还时等于 paidDate
    const periodByDay = new Map();
    for (const r of repayments.filter((r) => r.kind === 'period')) {
      const keys = new Set([fmtDay(r.dueDate)]);
      if (r.paidDate) keys.add(fmtDay(r.paidDate));
      for (const key of keys) {
        if (!periodByDay.has(key)) periodByDay.set(key, []);
        periodByDay.get(key).push(r);
      }
    }

    const txs = await prisma.transaction.findMany({
      where: { loanId, loanRepaymentId: null },
      select: { id: true, note: true, occurredAt: true, type: true, amount: true },
    });

    for (const t of txs) {
      // 放款收入不关联任何还款期
      if (t.type === 'income') {
        skipped++;
        continue;
      }

      const note = t.note ?? '';
      let repaymentId = null;

      // 取最后一个「第N期」：贷款名在前、期号在后，避免贷款名里碰巧带「第N期」时误匹配
      const periodMatches = [...note.matchAll(/第(\d+)期/g)];
      const periodNo = periodMatches.length ? Number(periodMatches[periodMatches.length - 1][1]) : null;
      if (periodNo != null) {
        repaymentId = periodByNo.get(periodNo)?.id ?? null;
      } else if (/提前还款|提前结清/.test(note)) {
        const candidates = prepayByDate.get(fmtDay(t.occurredAt)) ?? [];
        if (candidates.length === 1) {
          repaymentId = candidates[0].id;
        } else if (candidates.length > 1) {
          const isInterest = note.includes('利息');
          const amount = t.amount.toNumber();
          const hit = candidates.find((r) => {
            const target = (isInterest ? r.interestAmount : r.principalAmount).toNumber();
            return Math.abs(target - amount) < 0.005;
          });
          repaymentId = hit?.id ?? null;
        }
      } else if (note.startsWith('还款')) {
        // 旧格式期流水：备注只写「还款/还款本金/还款利息」，无贷款名、无「第N期」，
        // 只能按 occurredAt 日期（等于 dueDate，晚还时等于 paidDate）定位还款期；
        // 同日多期再用「本金/利息/合计 + 金额」区分。
        const isInterest = note.startsWith('还款利息');
        const isPrincipal = note.startsWith('还款本金');
        const candidates = periodByDay.get(fmtDay(t.occurredAt)) ?? [];
        if (candidates.length === 1) {
          repaymentId = candidates[0].id;
        } else if (candidates.length > 1) {
          const amount = t.amount.toNumber();
          const hit = candidates.find((r) => {
            const target = (isInterest ? r.interestAmount : isPrincipal ? r.principalAmount : r.totalAmount).toNumber();
            return Math.abs(target - amount) < 0.005;
          });
          repaymentId = hit?.id ?? null;
        }
      }

      if (repaymentId) {
        if (dryRun) {
          if (dryLogged < 50) {
            console.log(`  [DRY] ${fmtDay(t.occurredAt)} | ${note} -> ${repaymentId}`);
            dryLogged++;
          }
        } else {
          await prisma.transaction.update({
            where: { id: t.id },
            data: { loanRepaymentId: repaymentId },
          });
        }
        matched++;
      } else {
        skipped++;
        unmatched.push({ txId: t.id, type: t.type, note, occurredAt: t.occurredAt });
      }
    }
  }

  console.log(`回填完成：已关联 ${matched} 笔，跳过 ${skipped} 笔${dryRun ? '（DRY_RUN，未实际写入）' : ''}`);
  if (unmatched.length > 0) {
    console.log('以下支出流水未能匹配到还款期（loanRepaymentId 保持 NULL）：');
    for (const u of unmatched.slice(0, 100)) {
      console.log(`  ${u.txId} | ${u.type} | ${fmtDay(u.occurredAt)} | ${u.note}`);
    }
    if (unmatched.length > 100) console.log(`  ... 共 ${unmatched.length} 笔`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

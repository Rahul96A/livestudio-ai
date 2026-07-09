import { prisma } from "@livestudio/db";
import { errors } from "@livestudio/shared/errors";
import { getPlan } from "@livestudio/shared/plans";

/**
 * Credit accounting. AI usage costs (micro-USD) are converted to credits
 * (1 credit = $0.01 → 10_000 micro-USD) and debited atomically. All
 * mutations go through the ledger for auditability.
 */

const MICRO_USD_PER_CREDIT = 10_000n;
const MICRO_PER_CREDIT = 1_000_000n;

export function microUsdToCreditsMicro(costMicroUsd: bigint): bigint {
  // credits = cost / 0.01 → creditsMicro = cost * 100
  return (costMicroUsd * MICRO_PER_CREDIT) / MICRO_USD_PER_CREDIT;
}

export async function getBalanceMicro(workspaceId: string): Promise<bigint> {
  const balance = await prisma.creditBalance.findUnique({ where: { workspaceId } });
  return balance?.balanceMicro ?? 0n;
}

/** Throws PAYMENT_REQUIRED when the workspace can't cover an estimate. */
export async function assertHasCredits(
  workspaceId: string,
  minimumCreditsMicro = 1_000_000n, // 1 credit
): Promise<void> {
  const balance = await getBalanceMicro(workspaceId);
  if (balance < minimumCreditsMicro) {
    throw errors.paymentRequired(
      "You are out of AI credits. Upgrade your plan or purchase more credits to continue.",
    );
  }
}

export async function debitForAiUsage(opts: {
  workspaceId: string;
  costMicroUsd: bigint;
  ref: string;
}): Promise<void> {
  const delta = microUsdToCreditsMicro(opts.costMicroUsd);
  if (delta === 0n) return;
  await prisma.creditBalance.update({
    where: { workspaceId: opts.workspaceId },
    data: {
      balanceMicro: { decrement: delta },
      ledger: {
        create: { deltaMicro: -delta, reason: "ai_usage", ref: opts.ref },
      },
    },
  });
}

export async function grantMonthlyCredits(workspaceId: string): Promise<void> {
  const workspace = await prisma.workspace.findUnique({ where: { id: workspaceId } });
  if (!workspace) return;
  const plan = getPlan(workspace.plan);
  await prisma.creditBalance.upsert({
    where: { workspaceId },
    create: {
      workspaceId,
      balanceMicro: plan.monthlyCreditsMicro,
      ledger: {
        create: {
          deltaMicro: plan.monthlyCreditsMicro,
          reason: "grant",
          ref: "monthly",
        },
      },
    },
    update: {
      balanceMicro: { increment: plan.monthlyCreditsMicro },
      ledger: {
        create: {
          deltaMicro: plan.monthlyCreditsMicro,
          reason: "grant",
          ref: "monthly",
        },
      },
    },
  });
}

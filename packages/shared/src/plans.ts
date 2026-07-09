/**
 * Plan definitions and quota limits, enforced server-side on every
 * metered operation (AI calls, sandbox minutes, projects, collaborators).
 */

export type PlanId = "FREE" | "PRO" | "TEAM" | "ENTERPRISE";

export interface PlanLimits {
  id: PlanId;
  label: string;
  priceMonthlyUsd: number;
  priceYearlyUsd: number;
  /** Monthly AI credit grant in micro-credits (1 credit ≈ 1 cent of AI cost) */
  monthlyCreditsMicro: bigint;
  maxProjects: number;
  maxCollaboratorsPerProject: number;
  maxWorkspaceMembers: number;
  maxSandboxMinutesPerMonth: number;
  maxDeploymentsPerMonth: number;
  maxFileSizeBytes: number;
  maxProjectSizeBytes: number;
  concurrentSandboxes: number;
  premiumModels: boolean;
  prioritySupport: boolean;
  customDomains: boolean;
}

const MICRO = 1_000_000n;

export const PLANS: Record<PlanId, PlanLimits> = {
  FREE: {
    id: "FREE",
    label: "Free",
    priceMonthlyUsd: 0,
    priceYearlyUsd: 0,
    monthlyCreditsMicro: 500n * MICRO, // 500 credits ≈ $5 of AI usage
    maxProjects: 3,
    maxCollaboratorsPerProject: 1,
    maxWorkspaceMembers: 1,
    maxSandboxMinutesPerMonth: 600,
    maxDeploymentsPerMonth: 5,
    maxFileSizeBytes: 2 * 1024 * 1024,
    maxProjectSizeBytes: 100 * 1024 * 1024,
    concurrentSandboxes: 1,
    premiumModels: false,
    prioritySupport: false,
    customDomains: false,
  },
  PRO: {
    id: "PRO",
    label: "Pro",
    priceMonthlyUsd: 25,
    priceYearlyUsd: 240,
    monthlyCreditsMicro: 5_000n * MICRO,
    maxProjects: 50,
    maxCollaboratorsPerProject: 5,
    maxWorkspaceMembers: 1,
    maxSandboxMinutesPerMonth: 6_000,
    maxDeploymentsPerMonth: 100,
    maxFileSizeBytes: 10 * 1024 * 1024,
    maxProjectSizeBytes: 1024 * 1024 * 1024,
    concurrentSandboxes: 3,
    premiumModels: true,
    prioritySupport: true,
    customDomains: true,
  },
  TEAM: {
    id: "TEAM",
    label: "Team",
    priceMonthlyUsd: 60,
    priceYearlyUsd: 576,
    monthlyCreditsMicro: 15_000n * MICRO,
    maxProjects: 200,
    maxCollaboratorsPerProject: 25,
    maxWorkspaceMembers: 25,
    maxSandboxMinutesPerMonth: 30_000,
    maxDeploymentsPerMonth: 500,
    maxFileSizeBytes: 25 * 1024 * 1024,
    maxProjectSizeBytes: 5 * 1024 * 1024 * 1024,
    concurrentSandboxes: 10,
    premiumModels: true,
    prioritySupport: true,
    customDomains: true,
  },
  ENTERPRISE: {
    id: "ENTERPRISE",
    label: "Enterprise",
    priceMonthlyUsd: 0, // custom pricing
    priceYearlyUsd: 0,
    monthlyCreditsMicro: 100_000n * MICRO,
    maxProjects: Number.MAX_SAFE_INTEGER,
    maxCollaboratorsPerProject: Number.MAX_SAFE_INTEGER,
    maxWorkspaceMembers: Number.MAX_SAFE_INTEGER,
    maxSandboxMinutesPerMonth: Number.MAX_SAFE_INTEGER,
    maxDeploymentsPerMonth: Number.MAX_SAFE_INTEGER,
    maxFileSizeBytes: 100 * 1024 * 1024,
    maxProjectSizeBytes: 50 * 1024 * 1024 * 1024,
    concurrentSandboxes: 50,
    premiumModels: true,
    prioritySupport: true,
    customDomains: true,
  },
};

export function getPlan(id: string): PlanLimits {
  const plan = PLANS[id as PlanId];
  if (!plan) throw new Error(`Unknown plan: ${id}`);
  return plan;
}

/** Can this plan use the given model tier? */
export function planAllowsModel(plan: PlanId, minPlan: "FREE" | "PRO" | "TEAM"): boolean {
  const order: PlanId[] = ["FREE", "PRO", "TEAM", "ENTERPRISE"];
  return order.indexOf(plan) >= order.indexOf(minPlan);
}

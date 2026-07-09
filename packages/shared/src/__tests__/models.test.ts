import { describe, it, expect } from "vitest";
import { calcCostMicroUsd, getModel, MODELS, DEFAULT_MODEL_ID } from "../models";
import { planAllowsModel, PLANS } from "../plans";

describe("model catalog", () => {
  it("has a valid default model", () => {
    expect(MODELS[DEFAULT_MODEL_ID]).toBeDefined();
  });

  it("every model has positive pricing and limits", () => {
    for (const model of Object.values(MODELS)) {
      expect(model.contextWindow).toBeGreaterThan(0);
      expect(model.maxOutputTokens).toBeGreaterThan(0);
      expect(model.inputPricePerMTokUsd).toBeGreaterThanOrEqual(0);
      expect(model.outputPricePerMTokUsd).toBeGreaterThanOrEqual(0);
    }
  });

  it("throws on unknown model id", () => {
    expect(() => getModel("does-not-exist")).toThrow();
  });

  it("computes cost as integer micro-USD", () => {
    // 1M input + 1M output tokens on Sonnet 5 ($3 in, $15 out) = $18 = 18_000_000 micro
    const cost = calcCostMicroUsd("claude-sonnet-5", 1_000_000, 1_000_000);
    expect(cost).toBe(18_000_000n);
    expect(typeof cost).toBe("bigint");
  });

  it("returns zero cost for zero usage", () => {
    expect(calcCostMicroUsd("gpt-4o", 0, 0)).toBe(0n);
  });
});

describe("plan gating", () => {
  it("FREE plan cannot use PRO-tier models", () => {
    expect(planAllowsModel("FREE", "PRO")).toBe(false);
    expect(planAllowsModel("FREE", "FREE")).toBe(true);
  });

  it("higher tiers unlock lower-tier models", () => {
    expect(planAllowsModel("TEAM", "PRO")).toBe(true);
    expect(planAllowsModel("ENTERPRISE", "TEAM")).toBe(true);
  });

  it("all plans define monthly credits", () => {
    for (const plan of Object.values(PLANS)) {
      expect(plan.monthlyCreditsMicro).toBeGreaterThan(0n);
    }
  });
});

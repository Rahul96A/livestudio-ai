import { describe, it, expect } from "vitest";
import { microUsdToCreditsMicro } from "../credits";

describe("credit conversion", () => {
  it("converts AI cost (micro-USD) to credits (micro) at 1 credit = $0.01", () => {
    // $0.01 of cost = 10_000 micro-USD → 1 credit → 1_000_000 micro-credits
    expect(microUsdToCreditsMicro(10_000n)).toBe(1_000_000n);
  });

  it("scales linearly", () => {
    // $1.00 = 1_000_000 micro-USD → 100 credits → 100_000_000 micro-credits
    expect(microUsdToCreditsMicro(1_000_000n)).toBe(100_000_000n);
  });

  it("handles zero", () => {
    expect(microUsdToCreditsMicro(0n)).toBe(0n);
  });
});

import { describe, it, expect } from "vitest";
import { buildUnifiedDiff } from "../runner";

describe("buildUnifiedDiff", () => {
  it("produces a diff for a single line change", () => {
    const diff = buildUnifiedDiff("a.txt", "line1\nline2\nline3\n", "line1\nCHANGED\nline3\n");
    expect(diff).toContain("--- a/a.txt");
    expect(diff).toContain("+++ b/a.txt");
    expect(diff).toContain("-line2");
    expect(diff).toContain("+CHANGED");
    expect(diff).toContain(" line1");
  });

  it("handles pure additions", () => {
    const diff = buildUnifiedDiff("a.txt", "", "new line\n");
    expect(diff).toContain("+new line");
  });

  it("handles pure deletions", () => {
    const diff = buildUnifiedDiff("a.txt", "gone\n", "");
    expect(diff).toContain("-gone");
  });

  it("returns only headers for identical content (no hunks)", () => {
    const diff = buildUnifiedDiff("a.txt", "same\n", "same\n");
    expect(diff).not.toContain("@@");
  });

  it("degrades gracefully on very large files", () => {
    const big = Array.from({ length: 3000 }, (_, i) => `l${i}`).join("\n");
    const big2 = Array.from({ length: 3000 }, (_, i) => `x${i}`).join("\n");
    const diff = buildUnifiedDiff("big.txt", big, big2);
    expect(diff).toContain("big.txt");
  });
});

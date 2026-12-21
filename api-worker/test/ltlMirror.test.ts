import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("mirrored modules", () => {
  it("keeps the LTL pipeline byte-for-byte identical in the API and the UI", () => {
    const api = readFileSync(new URL("../src/ltl.ts", import.meta.url), "utf8");
    const ui = readFileSync(new URL("../../src/utils/ltlPipeline.ts", import.meta.url), "utf8");
    expect(api).toBe(ui);
  });
});

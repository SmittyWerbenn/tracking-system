import { describe, expect, it } from "vitest";
import {
  AWB_ALPHABET,
  AWB_LENGTH,
  AWB_MAX_CLIENT_ID,
  AWB_MIN_RANDOM,
  AwbClientIdError,
  generateClientAwb,
  isClientAwbFormat,
  isDuplicateAwbError,
} from "./awb";

describe("generateClientAwb", () => {
  it("always returns exactly 15 characters", () => {
    for (const clientId of ["A", "JNT", "TATA", "ABCDEFGHI"]) {
      for (let i = 0; i < 200; i++) expect(generateClientAwb(clientId)).toHaveLength(AWB_LENGTH);
    }
  });

  it("starts with the Client ID, trimmed and uppercased", () => {
    const awb = generateClientAwb("  tata ");
    expect(awb.startsWith("TATA")).toBe(true);
    expect(isClientAwbFormat(awb, "TATA")).toBe(true);
  });

  it("uses only the unambiguous alphabet (no O, 0, I, 1, L) for the random part", () => {
    expect(AWB_ALPHABET).not.toMatch(/[O0I1L]/);
    for (let i = 0; i < 1000; i++) {
      const rest = generateClientAwb("TATA").slice(4);
      expect([...rest].every((c) => AWB_ALPHABET.includes(c))).toBe(true);
    }
  });

  it("produces no duplicates across 100,000 AWBs for one Client", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 100_000; i++) seen.add(generateClientAwb("TATA"));
    expect(seen.size).toBe(100_000);
  });

  it("keeps at least 6 random characters even for the longest Client ID", () => {
    const longest = "A".repeat(AWB_MAX_CLIENT_ID);
    const awb = generateClientAwb(longest);
    expect(awb.length - longest.length).toBeGreaterThanOrEqual(AWB_MIN_RANDOM);
  });

  it("is not sequential: consecutive AWBs share no predictable pattern", () => {
    const a = generateClientAwb("TATA");
    const b = generateClientAwb("TATA");
    expect(a).not.toBe(b);
    // Random characters are spread over the alphabet, not stuck on a few values.
    const used = new Set<string>();
    for (let i = 0; i < 2000; i++) for (const c of generateClientAwb("TATA").slice(4)) used.add(c);
    expect(used.size).toBe(AWB_ALPHABET.length);
  });

  it("rejects an empty or too-long Client ID with a clear error", () => {
    expect(() => generateClientAwb("   ")).toThrow(AwbClientIdError);
    expect(() => generateClientAwb("A".repeat(AWB_MAX_CLIENT_ID + 1))).toThrow(/maksimal 9 karakter/);
  });
});

describe("isClientAwbFormat", () => {
  it("accepts a generated AWB and rejects wrong length, prefix or characters", () => {
    expect(isClientAwbFormat(generateClientAwb("JNT"), "JNT")).toBe(true);
    expect(isClientAwbFormat("TATA0001", "TATA")).toBe(false); // old format stays valid data, just not this format
    expect(isClientAwbFormat("JNTABCDEFGHJKMN", "TATA")).toBe(false);
    expect(isClientAwbFormat("TATAABCDEFGHJK0", "TATA")).toBe(false); // 0 not allowed
    expect(isClientAwbFormat("TATAABCDEFGHJKMN", "TATA")).toBe(false); // 16 chars
  });
});

describe("isDuplicateAwbError", () => {
  it("recognises the D1 primary-key violation on shipments.awb", () => {
    expect(isDuplicateAwbError(new Error("D1_ERROR: UNIQUE constraint failed: shipments.awb"))).toBe(true);
  });

  it("does not treat other errors as an AWB duplicate", () => {
    expect(isDuplicateAwbError(new Error("UNIQUE constraint failed: users.username"))).toBe(false);
    expect(isDuplicateAwbError(new Error("network error"))).toBe(false);
  });
});

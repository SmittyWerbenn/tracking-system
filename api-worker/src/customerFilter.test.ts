import { describe, expect, it } from "vitest";
import { MAX_CUSTOMER_FILTER, customerFilterSql, parseCustomerFilter } from "./customerFilter";

describe("parseCustomerFilter", () => {
  it("treats empty / missing as no filter", () => {
    expect(parseCustomerFilter(null)).toEqual({ ids: [], includeNone: false });
    expect(parseCustomerFilter("")).toEqual({ ids: [], includeNone: false });
    expect(parseCustomerFilter(" , ,")).toEqual({ ids: [], includeNone: false });
  });

  it("keeps a single Client ID working as before", () => {
    expect(parseCustomerFilter("TATA")).toEqual({ ids: ["TATA"], includeNone: false });
  });

  it("splits, trims and de-duplicates several Client IDs", () => {
    expect(parseCustomerFilter("TATA, TATALK,TATA")).toEqual({ ids: ["TATA", "TATALK"], includeNone: false });
  });

  it("recognises __none__ alongside real IDs", () => {
    expect(parseCustomerFilter("__none__,TATA")).toEqual({ ids: ["TATA"], includeNone: true });
  });

  it("caps the number of IDs", () => {
    const raw = Array.from({ length: MAX_CUSTOMER_FILTER + 10 }, (_, i) => `C${i}`).join(",");
    expect(parseCustomerFilter(raw).ids).toHaveLength(MAX_CUSTOMER_FILTER);
  });
});

describe("customerFilterSql", () => {
  it("returns null when nothing is selected", () => {
    expect(customerFilterSql({ ids: [], includeNone: false }, "s.customer_id")).toBeNull();
  });

  it("uses = for one ID", () => {
    expect(customerFilterSql({ ids: ["TATA"], includeNone: false }, "s.customer_id")).toEqual({ sql: "s.customer_id = ?", params: ["TATA"] });
  });

  it("uses IN for several IDs", () => {
    expect(customerFilterSql({ ids: ["TATA", "TATALK"], includeNone: false }, "s.customer_id")).toEqual({
      sql: "s.customer_id IN (?, ?)",
      params: ["TATA", "TATALK"],
    });
  });

  it("handles only __none__", () => {
    expect(customerFilterSql({ ids: [], includeNone: true }, "s.customer_id")).toEqual({ sql: "s.customer_id IS NULL", params: [] });
  });

  it("wraps IDs + __none__ in one parenthesised OR so it cannot widen other AND conditions", () => {
    expect(customerFilterSql({ ids: ["TATA", "TATALK"], includeNone: true }, "s.customer_id")).toEqual({
      sql: "(s.customer_id IN (?, ?) OR s.customer_id IS NULL)",
      params: ["TATA", "TATALK"],
    });
  });
});

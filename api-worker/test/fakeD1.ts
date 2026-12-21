// Minimal D1 stand-in over node:sqlite, for integration tests that run the real worker
// (router + SQL) against a database built from migrations/. Test-only.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

type Val = string | number | bigint | null | Uint8Array;
const norm = (v: unknown): Val => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : (v as Val));

/** Parameter count as SQLite numbers them: each bare `?` is max+1, `?N` raises the max to N. */
function paramCount(sql: string): number {
  const code = sql.replace(/'(?:[^']|'')*'/g, "''").replace(/--[^\n]*/g, "");
  let n = 0;
  for (const m of code.matchAll(/\?(\d*)/g)) n = m[1] ? Math.max(n, Number(m[1])) : n + 1;
  return n;
}

class Stmt {
  constructor(private db: DatabaseSync, readonly sql: string, private args: Val[] = []) {}
  bind(...args: unknown[]) {
    return new Stmt(this.db, this.sql, args.map(norm));
  }
  private prep() {
    // Real D1 rejects a statement whose bound values don't match its parameters
    // ("Wrong number of parameter bindings"); node:sqlite would silently bind NULL instead.
    const expected = paramCount(this.sql);
    if (this.args.length !== expected) {
      throw new Error(`D1_ERROR: Wrong number of parameter bindings for SQL query. (expected ${expected}, got ${this.args.length})`);
    }
    return this.db.prepare(this.sql);
  }
  async first<T>(col?: string): Promise<T | null> {
    const row = (this.prep().get(...this.args) as Record<string, unknown> | undefined) ?? null;
    if (!row) return null;
    return (col ? row[col] : { ...row }) as T;
  }
  async all<T>() {
    const rows = this.prep().all(...this.args).map((r) => ({ ...(r as object) })) as T[];
    return { results: rows, success: true, meta: {} };
  }
  async run() {
    const r = this.prep().run(...this.args);
    return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  async raw<T>() {
    return this.prep().all(...this.args).map((r) => Object.values(r as object)) as T[];
  }
}

export function createFakeD1(migrationsDir: string) {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(migrationsDir).filter((n) => n.endsWith(".sql")).sort()) {
    db.exec(readFileSync(join(migrationsDir, f), "utf8"));
  }
  const d1 = {
    prepare: (sql: string) => new Stmt(db, sql),
    batch: async (stmts: Stmt[]) => {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of stmts) out.push(/^\s*(SELECT|WITH)/i.test(s.sql) ? await s.all() : await s.run());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    exec: async (sql: string) => {
      db.exec(sql);
      return { count: 0, duration: 0 };
    },
  };
  return { d1, db };
}

// Minimal D1 stand-in on node:sqlite, enough for the Worker's queries in tests.
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

class Stmt {
  constructor(private db: DatabaseSync, private sql: string, private args: unknown[] = []) {}
  bind(...args: unknown[]) {
    return new Stmt(this.db, this.sql, args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? Number(a) : a)));
  }
  async first<T = Record<string, unknown>>(): Promise<T | null> {
    return ((this.db.prepare(this.sql).get(...(this.args as never[])) as T) ?? null);
  }
  async all() {
    return { results: this.db.prepare(this.sql).all(...(this.args as never[])) };
  }
  async run() {
    const r = this.db.prepare(this.sql).run(...(this.args as never[]));
    return { meta: { changes: Number(r.changes) } };
  }
  exec() {
    return /^\s*(select|with)|returning/i.test(this.sql) ? this.all() : this.run().then((r) => ({ results: [], ...r }));
  }
}

export function makeD1() {
  const db = new DatabaseSync(':memory:');
  const dir = join(import.meta.dirname, '..', 'migrations');
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(join(dir, f), 'utf8'));
  return wrap(db);
}

/** Opens an existing SQLite file (e.g. wrangler's local D1 database) through the same shim. */
export function openD1(path: string) {
  return wrap(new DatabaseSync(path));
}

function wrap(db: DatabaseSync) {
  return {
    prepare: (sql: string) => new Stmt(db, sql),
    batch: async (stmts: Stmt[]) => {
      const out = [];
      for (const s of stmts) out.push(await s.exec());
      return out;
    },
    raw: db,
  } as unknown as D1Database & { raw: DatabaseSync };
}

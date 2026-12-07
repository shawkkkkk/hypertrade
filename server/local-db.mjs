import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
export function localDb(file = ":memory:") {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys=ON");
  if (
    !db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='traders'",
      )
      .get()
  )
    db.exec(
      fs.readFileSync(
        new URL("../drizzle/0000_demo.sql", import.meta.url),
        "utf8",
      ),
    );
  function prepared(sql, values = []) {
    const stmt = db.prepare(sql);
    return {
      bind: (...args) => prepared(sql, args),
      first: () => stmt.get(...values),
      all: () => ({ results: stmt.all(...values) }),
      run: () => ({ meta: stmt.run(...values) }),
      execute: () =>
        /^\s*SELECT/i.test(sql)
          ? { results: stmt.all(...values) }
          : { meta: stmt.run(...values) },
    };
  }
  return {
    prepare: prepared,
    batch: (statements) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const results = statements.map((s) => s.execute());
        db.exec("COMMIT");
        return results;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    close: () => db.close(),
  };
}

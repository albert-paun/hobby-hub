import { execFileSync } from "node:child_process";
import { pool } from "../src/db.ts";
// The tests run against PGDATABASE from ../.env.test, never the dev database.
function testDatabase(): string {
  const name = process.env.PGDATABASE ?? "";
  if (!name.endsWith("_test")) {
    throw new Error(`tests must run against a _test database, not "${name}"`);
  }
  return name;
}
/** Applies ../migrations to the test database. */
export function migrate(): void {
  execFileSync("sh", ["../scripts/db.sh", "migrate", testDatabase()], {
    stdio: ["ignore", "ignore", "inherit"],
  });
}
/** Empties every table the migrations made, so each test starts clean. */
export async function truncate(): Promise<void> {
  testDatabase();
  const { rows } = await pool.query<{ name: string }>(
    "select quote_ident(tablename) as name from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations'",
  );
  if (rows.length > 0) {
    await pool.query(`truncate ${rows.map((r) => r.name).join(", ")} restart identity cascade`);
  }
}

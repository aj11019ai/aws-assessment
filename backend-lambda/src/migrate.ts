import { getPool } from "./db";
import { log } from "./log";

// Migrations must be additive/backward compatible (expand/contract) so a rollback of the app
// never meets a schema it cannot work with.
const migrations: { id: string; sql: string }[] = [
  {
    id: "001_create_items",
    sql: `create table if not exists items (
            id uuid primary key default gen_random_uuid(),
            title text not null check (char_length(title) between 1 and 120),
            description text,
            created_at timestamptz not null default now()
          )`,
  },
  { id: "002_items_created_at_idx", sql: "create index if not exists items_created_at_idx on items (created_at desc)" },
];

export const handler = async (): Promise<{ applied: string[] }> => {
  const client = await (await getPool()).connect();
  const applied: string[] = [];
  try {
    await client.query("select pg_advisory_lock(727274)"); // one migrator at a time
    await client.query("create table if not exists schema_migrations (id text primary key, applied_at timestamptz not null default now())");
    for (const m of migrations) {
      const done = await client.query("select 1 from schema_migrations where id = $1", [m.id]);
      if (done.rowCount) continue;
      await client.query("begin");
      try {
        await client.query(m.sql);
        await client.query("insert into schema_migrations (id) values ($1)", [m.id]);
        await client.query("commit");
        applied.push(m.id);
      } catch (err) {
        await client.query("rollback");
        throw err;
      }
    }
    log("info", "migrations_done", { applied });
    return { applied };
  } finally {
    await client.query("select pg_advisory_unlock(727274)").catch(() => undefined);
    client.release();
  }
};

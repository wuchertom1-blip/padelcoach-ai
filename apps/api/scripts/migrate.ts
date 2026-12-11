/**
 * Local / CI migration runner for a plain PostgreSQL.
 * On a real Supabase project, use `supabase db push` instead (same SQL files).
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../supabase");

export async function migrate(url: string, { reset = false, quiet = false } = {}): Promise<void> {
  const sql = postgres(url, { onnotice: () => {}, max: 1 });
  try {
    if (reset) {
      await sql.unsafe(`drop schema if exists public cascade; create schema public; drop schema if exists auth cascade;`);
    }
    const [row] = await sql`select exists (select 1 from information_schema.tables where table_schema = 'auth' and table_name = 'users') as exists`;
    if (!row?.exists) {
      if (!quiet) console.log("auth schema missing: applying supabase/dev/auth_stub.sql (plain PostgreSQL)");
      await sql.unsafe(readFileSync(join(root, "dev/auth_stub.sql"), "utf8"));
    } else {
      // Older local stubs predate this column (real Supabase always has it).
      await sql`alter table auth.users add column if not exists email_confirmed_at timestamptz`;
    }
    await sql`create table if not exists public._dev_migrations (name text primary key, applied_at timestamptz not null default now())`;
    const done = new Set((await sql`select name from public._dev_migrations`).map((r) => r.name as string));
    for (const file of readdirSync(join(root, "migrations")).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(file)) continue;
      if (!quiet) console.log(`applying ${file}`);
      await sql.begin(async (tx) => {
        await tx.unsafe(readFileSync(join(root, "migrations", file), "utf8"));
        await tx`insert into public._dev_migrations (name) values (${file})`;
      });
    }
    await sql`revoke all on public._dev_migrations from authenticated, anon`;
  } finally {
    await sql.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  await migrate(url, { reset: process.argv.includes("--reset") });
  console.log("migrations ok");
}

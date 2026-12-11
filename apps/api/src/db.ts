import postgres from "postgres";

export type Sql = postgres.Sql<Record<string, unknown>>;
export type Tx = postgres.TransactionSql<Record<string, unknown>>;

export function createSql(url: string): Sql {
  return postgres(url, {
    transform: postgres.camel,
    max: 10,
    onnotice: () => {},
    types: {
      // Keep timestamps as ISO strings and dates as "YYYY-MM-DD" (no local-time Date surprises).
      date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x },
    },
  }) as unknown as Sql;
}

/**
 * Runs `fn` in a transaction as the Supabase "authenticated" role with the user's JWT claims,
 * so every query is filtered by Row Level Security exactly as PostgREST would do it.
 */
export async function asUser<T>(sql: Sql, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const claims = JSON.stringify({ sub: userId, role: "authenticated" });
  return (await sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${claims}, true)`;
    await tx`set local role authenticated`;
    return fn(tx);
  })) as T;
}

/** System work (webhooks, schedulers): owner role, RLS bypassed. Always filter by coach_id yourself. */
export async function asSystem<T>(sql: Sql, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return (await sql.begin(async (tx) => fn(tx))) as T;
}

/** postgres.js returns timestamptz as Date: normalise rows to ISO strings for JSON. */
export function iso(v: unknown): string {
  return v instanceof Date ? v.toISOString() : String(v);
}

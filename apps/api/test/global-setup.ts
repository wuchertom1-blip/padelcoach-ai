import { migrate } from "../scripts/migrate.js";

export const TEST_DATABASE_URL = process.env.DATABASE_URL ?? "postgres://padel:padel@localhost:5432/padelcoach_test";

export default async function setup() {
  await migrate(TEST_DATABASE_URL, { reset: true, quiet: true });
}

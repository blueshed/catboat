// Loaded before each test file (`bunfig.toml`): in a run by `tests/run.ts` with a PostgreSQL, `POSTGRES_URL` is the database of
// the worker the file runs in, so files run side by side each have one. A file given to `bun test` itself has the one it says.

/** The database of one of Bun's workers, beside the one `url` says. */
export function databaseOf(url: string, worker: number | string) {
  const its = new URL(url);
  its.pathname += `_worker_${worker}`;
  return its.toString();
}

const { WORKERS_POSTGRES_URL: shared, BUN_TEST_WORKER_ID: worker } = process.env;
if (shared && worker) process.env.POSTGRES_URL = databaseOf(shared, worker);

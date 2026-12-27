// Each credential asked to be checked: its address is asked, and how it answered is said on it.
import type { Ground } from "../running/source-store.ts";
import type { credentials } from "./credentials.ts";

/** What looks for credentials asked to be checked, each time it is called. */
export function checksOn(
  db: Ground["db"],
  { keys, mutate, stopped }: { keys: ReturnType<typeof credentials>; mutate: Ground["mutate"]; stopped: () => boolean },
) {
  /** Those whose check is out, as `<who>/<name>`. */
  const checking = new Set<string>();
  /** Check each credential asked to be checked, and say on it how its address answered; but one changed while its check
   * is out is checked again, not told the last one's answer. */
  return function checks() {
    if (stopped()) return;
    type Asked = Record<"who" | "name" | "url" | "host" | "value", string> & Record<"header" | "query", string | null>;
    const asked = db().query<Asked, []>(
      `select who, name, checking url, host, header, query, value from catboat_compute_credential
       where checking is not null`,
    );
    for (const { who, name, url, host, header, query, value } of asked.all()) {
      const key = `${who}/${name}`;
      if (checking.has(key)) continue;
      checking.add(key);
      void keys
        .check(who, name, url)
        .then(
          (said) => ({ said }),
          (e: Error) => ({ said: e.message, fails: true }),
        )
        .then((checked) =>
          mutate((on) =>
            on.run(
              `update catboat_compute_credential set checked = ?, checking = null
               where who = ? and name = ? and checking = ? and host = ? and header is ? and query is ? and value = ?`,
              [JSON.stringify(checked), who, name, url, host, header, query, value],
            ),
          ),
        )
        // what the store can't keep is the store's to say
        .catch(() => undefined)
        .finally(() => {
          checking.delete(key);
          checks();
        });
    }
  };
}

// Checks the credentials that members ask to have checked: asks an address with each, and keeps how it answered.
import type { Ground } from "../running/source-store.ts";
import type { credentials } from "./credentials.ts";

type AskedCheck = Record<"who" | "name" | "url" | "host" | "value", string> & Record<"header" | "query", string | null>;
type CheckOn = { credentials: ReturnType<typeof credentials>; mutate: Ground["mutate"]; isStopped: () => boolean };

/** Gives what looks for checks that have been asked for, and makes them. */
export function credentialChecker(db: Ground["db"], { credentials, mutate, isStopped }: CheckOn) {
  /** The checks not answered yet, as `<who>/<name>`. */
  const underway = new Set<string>();

  function checkAll() {
    if (isStopped()) return;
    const asked = db().query<AskedCheck, []>(
      `select who, name, checking url, host, header, query, value from catboat_compute_credential
       where checking is not null`,
    );
    for (const one of asked.all()) {
      const key = `${one.who}/${one.name}`;
      if (underway.has(key)) continue;
      underway.add(key);
      void check(one).finally(() => {
        underway.delete(key);
        checkAll();
      });
    }
  }

  async function check(asked: AskedCheck) {
    const answer = await credentials.check(asked.who, asked.name, asked.url).then(
      (said) => ({ said }),
      (e: Error) => ({ said: e.message, fails: true }),
    );
    await keepAnswer(asked, answer).catch(() => undefined); // where the store can't keep it, the store says so itself
  }

  /** Kept only where the credential is still the one that was checked: one changed meanwhile is checked again. */
  const keepAnswer = async (
    { who, name, url, host, header, query, value }: AskedCheck,
    answer: { said: string; fails?: boolean },
  ) =>
    mutate((on) =>
      on.run(
        `update catboat_compute_credential set checked = ?, checking = null
         where who = ? and name = ? and checking = ? and host = ? and header is ? and query is ? and value = ?`,
        [JSON.stringify(answer), who, name, url, host, header, query, value],
      ),
    );

  return checkAll;
}

// The names that `catboat()` had for its calls before every one of them answered a promise. They are kept for one version, for
// apps that use them, and go in 0.7 (`todo.jsonl`, 646).
type Call = (...given: never[]) => Promise<unknown>;
type Renamed = "read" | "open" | "write" | "changed" | "list" | "holds" | "called" | "hasView" | "hasAssembliesFor";

/** A call that can't be kept, as it answered at once who somebody is. An app checks `s.who(link) == null` to turn people away, and a
 * promise is never null, so everyone would be let in. It throws instead, and says what to write in its place. */
export const gone = (name: string, now: string) => (): never => {
  throw new Error(`${name} is now ${now}, which answers a promise: await it`);
};

export const oldNames = <S extends Record<Renamed | "whoHas" | "whoOf", Call>>(s: S) => ({
  /** @deprecated `read` */
  readAsync: s.read as S["read"],
  /** @deprecated `open` */
  openAsync: s.open as S["open"],
  /** @deprecated `write` */
  writeAsync: s.write as S["write"],
  /** @deprecated `changed` */
  changedAsync: s.changed as S["changed"],
  /** @deprecated `list` */
  listAsync: s.list as S["list"],
  /** @deprecated `holds` */
  holdsAsync: s.holds as S["holds"],
  /** @deprecated `called` */
  calledAsync: s.called as S["called"],
  /** @deprecated `hasView` */
  hasViewAsync: s.hasView as S["hasView"],
  /** @deprecated `hasAssembliesFor` */
  hasAssembliesForAsync: s.hasAssembliesFor as S["hasAssembliesFor"],
  /** @deprecated `whoHas` */
  whoAsync: s.whoHas as S["whoHas"],
  /** @deprecated `whoOf` */
  whoOfAsync: s.whoOf as S["whoOf"],
  /** @deprecated `whoHas`, awaited */
  who: gone("s.who(link)", "s.whoHas(link)") as (link: string | null | undefined, agent?: boolean) => never,
  /** @deprecated `whoIs`, awaited */
  current: gone("s.current(ws)", "s.whoIs(ws)") as (ws: unknown) => never,
});

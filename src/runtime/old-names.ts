// The names `catboat()` answered by before every call answered a promise, kept for one version for an app that has them
// (646).
type Call = (...given: never[]) => Promise<unknown>;
type Renamed = "read" | "open" | "write" | "changed" | "list" | "holds" | "called" | "hasView" | "hasAssembliesFor";

/** A call that answered at once, and is asked before someone is let in. `s.who(link) == null` would be false of any promise,
 * and let everyone in, so it fails where it is called, and says what to write in its place. */
export const gone = (was: string, is: string) => (): never => {
  throw new Error(`${was} is now ${is}, which answers a promise: await it`);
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

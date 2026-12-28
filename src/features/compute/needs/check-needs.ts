// Holds an assembly's needs files to those of the others that are live. A member has one set of cells for every app, so two
// files may need the same thing, but not different things by one name.
import { MAX_SOURCES } from "../sources/source-entry.ts";
import { type CellNeed, type CredentialNeed, fedBySource, isUnderSources, type Needs, readNeeds } from "./needs.ts";

type NeedsFile = { name: string; code: string };

/** Refuse a draft's needs file (`drafts`) that can't be read; that needs something else by a name one of the `live` files
 * has; or that asks for sources which can't all run for one member. The error names the file. */
export function checkNeeds(drafts: NeedsFile[], live: NeedsFile[]) {
  const others = live.map(({ name, code }) => ({ name, needs: readIfValid(code) }));
  for (const { name, code } of drafts)
    try {
      const needs = readNeeds(code);
      for (const other of others) {
        const clash = other.needs && conflictingNeed(needs, other.needs);
        if (clash)
          throw new Error(
            `${clash}: ${other.name} needs it to be something else, and a member's cells are named once for every app: name yours otherwise`,
          );
      }
      const why = whySourcesCantRun(needs, [...others.map((other) => other.needs), needs]);
      if (why) throw new Error(why);
      others.push({ name, needs });
    } catch (e) {
      throw new Error(`${name}: ${(e as Error).message}`, { cause: e });
    }
}

/** A file that went live before these checks were made may not pass them: that is no reason to refuse another. */
function readIfValid(code: string) {
  try {
    return readNeeds(code);
  } catch {
    return undefined;
  }
}

/** The name of the first of `needs` that `others` need to be something else, if there is one. */
export function conflictingNeed(needs: Needs, others: Needs): string | undefined {
  const cell = Object.keys(needs.cells).find((name) => {
    const other = others.cells[name];
    return other && !Bun.deepEquals(substance(name, needs.cells[name]!), substance(name, other));
  });
  return (
    cell ??
    Object.keys(needs.credentials).find((name) => {
      const other = others.credentials[name];
      return other && !Bun.deepEquals(place(needs.credentials[name]!), place(other));
    })
  );
}

/** What has to be the same for two files to need the same cell: its formula, or a source's entry. A plain value is each
 * member's to change, so two files may give it different first values. */
const substance = (name: string, { formula, json }: CellNeed) => formula ?? (isUnderSources(name) ? json : "a value");
const place = ({ host, header, query }: CredentialNeed) => [host, header?.toLowerCase(), query];

/** Why the sources that `needs` asks for can't run for a member who sets up all that `everyFile` needs: another source feeds
 * the same cell, or those that aren't optional come to more than a member may run. */
function whySourcesCantRun(needs: Needs, everyFile: (Needs | undefined)[]): string | undefined {
  const sources = everyFile.flatMap((file) =>
    Object.entries(file?.cells ?? {}).filter(([name]) => isUnderSources(name)),
  );
  const feeds = new Map<string, string>();
  for (const [name, need] of sources) {
    const into = fedBySource(need);
    const other = feeds.get(into);
    if (other && other !== name && needs.cells[name]) return `${name}: ${into} is fed by another source, ${other}`;
    feeds.set(into, name);
  }
  const required = new Set(sources.filter(([, { optional }]) => !optional).map(([name]) => name));
  if (required.size > MAX_SOURCES && Object.keys(needs.cells).some((name) => required.has(name)))
    return `at most ${MAX_SOURCES} sources run for a member, and with this they need ${required.size}`;
}

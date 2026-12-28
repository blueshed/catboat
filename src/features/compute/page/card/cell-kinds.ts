// The kinds of cell there are, which of them one is, and the way it shows.
import { describeSource } from "../source-says.ts";
import type { Way } from "./cell-views.ts";

/** A cell, as a doc of cells gives it. */
export type Cell = {
  /** What the doc knows it by: its name, or, for one in `cells/*`, how a formula names it (`/2/guests`). */
  key: string;
  name: string;
  /** Whose it is, where it is another member's. */
  by?: string;
  /** When its value was last set. */
  at?: string;
  /** For a source, when the cell it feeds was last set. */
  fed?: string;
  value: unknown;
  formula?: string;
  type?: string;
  /** Why it couldn't be worked out, or its source can't run. */
  error?: string;
  /** Why its value is out of date, though nothing is wrong with the cell itself. */
  trouble?: string;
  /** Who else may read it: members by number, or "*" for everyone; and those members' names. */
  shared: unknown[];
  with?: string;
};

/** For each kind of cell: its media type, how its field is labelled, and the ways it may show, its usual one first. */
export const CELL_KINDS = {
  text: { media: "text/plain", label: "Value", hint: "(words, kept as written)", ways: ["text", "markdown"] },
  number: {
    media: "application/json",
    label: "Value",
    hint: "(a number, as 60 or 2.5)",
    ways: ["number", "money", "text"],
  },
  markdown: {
    media: "text/markdown",
    label: "Value",
    hint: "(markdown, kept as written)",
    ways: ["markdown", "text"],
  },
  json: { media: "application/json", label: "Value", hint: "(JSON)", ways: ["tree", "line", "text"] },
  formula: {
    media: "application/json",
    label: "Formula",
    hint: "(a function of other cells, called with them)",
    ways: ["number", "money", "text", "markdown", "tree", "line"],
  },
  code: {
    media: "text/javascript",
    label: "Code",
    hint: "(a generator's body: what it yields is drawn, here alone)",
    ways: ["line", "tree"],
  },
  // a source shows as what it does, in words
  source: { media: "application/json", label: "What it does", hint: "", ways: [] },
} satisfies Record<string, { media: string; label: string; hint: string; ways: Way[] }>;
export type CellKind = keyof typeof CELL_KINDS;

/** Read a cell's media type, as `application/json; shows=money; currency=EUR`: what its value is, the way it shows, and that
 * way's options. */
export function readMediaType(type = "") {
  const [media = "", ...parameters] = type.split(";").map((part) => part.trim());
  const { shows, ...options }: Record<string, string | undefined> = Object.fromEntries(
    parameters.map((parameter) => {
      const equals = parameter.indexOf("=");
      return [parameter.slice(0, equals), parameter.slice(equals + 1)];
    }),
  );
  return { media, shows, options: options as Record<string, string> };
}

/** Whether a cell of this name is a source: one straight under `sources/`. */
export const isSourceEntry = (name: string) => /^sources\/[^/]+$/.test(name);

/** What a cell is. A formula or a source is one whatever its media type says, and an entry under `sources/` that is no
 * source is JSON, so that it can be put right. */
export function kindOf({ name, formula, type, value }: Cell): CellKind {
  if (formula != null) return "formula";
  if (isSourceEntry(name) && describeSource(value, "your")) return "source";
  const { media } = readMediaType(type);
  if (media === "text/markdown") return "markdown";
  if (media === "text/javascript") return "code";
  if (typeof value === "string") return "text";
  return typeof value === "number" ? "number" : "json";
}

/** The way a cell shows: the one its media type names, or its kind's usual one. A formula's usual way is whatever suits the
 * value it has come to. */
export function wayOf(cell: Cell): string {
  const { media, shows } = readMediaType(cell.type);
  if (shows) return shows;
  const kind = kindOf(cell);
  if (kind !== "formula") return CELL_KINDS[kind].ways[0] ?? "";
  if (media === "text/markdown") return "markdown";
  if (typeof cell.value === "number") return "number";
  return typeof cell.value === "string" ? "text" : "tree";
}

/** What a person can change of a cell, as text, to tell whether someone has. A formula's value isn't among it, as that
 * changes whenever what it reads does. */
export const cellFingerprint = ({ formula, value, type, shared }: Cell) =>
  JSON.stringify([formula ?? null, formula == null && value, type, shared]);

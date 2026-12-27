// What a cell can be, and which of them one is, by its name, its value and its media type; and the way it shows.
import { sourceSays } from "../source-says.ts";
import type { Way } from "./cell-views.ts";

/** A cell, as a doc of cells says it: the `key` it has there, its name, its value (none while it has none), its formula,
 * its media type, why it couldn't be worked out or isn't up to date, who it is shared with, and their names, and when it
 * was last set; whose it is, where it is another member's (`by`); and, a source, when the cell it feeds was (`fed`). */
export type Cell = {
  key: string;
  name: string;
  by?: string;
  at?: string;
  fed?: string;
  value: unknown;
  formula?: string;
  type?: string;
  error?: string;
  trouble?: string;
  shared: unknown[];
  with?: string;
};
/** What a cell can be, chosen before it is written (`edit-<type>` writes it): its media type, how its field is
 * labelled, and the ways it may show, the first its own. */
export const AS = {
  text: { media: "text/plain", is: "Value", hint: "(words, kept as written)", ways: ["text", "markdown"] },
  number: {
    media: "application/json",
    is: "Value",
    hint: "(a number, as 60 or 2.5)",
    ways: ["number", "money", "text"],
  },
  markdown: { media: "text/markdown", is: "Value", hint: "(markdown, kept as written)", ways: ["markdown", "text"] },
  json: { media: "application/json", is: "Value", hint: "(JSON)", ways: ["tree", "line", "text"] },
  formula: {
    media: "application/json",
    is: "Formula",
    hint: "(a function of other cells, called with them)",
    ways: ["number", "money", "text", "markdown", "tree", "line"],
  },
  code: {
    media: "text/javascript",
    is: "Code",
    hint: "(a generator's body: what it yields is drawn, here alone)",
    ways: ["line", "tree"],
  },
  // a source shows as what it does, in words, whatever its type says
  source: { media: "application/json", is: "What it does", hint: "", ways: [] },
} satisfies Record<string, { media: string; is: string; hint: string; ways: Way[] }>;
export type As = keyof typeof AS;

/** A cell's media type, read: what its value is, the way it shows, and that way's options. */
export function kept(type = "") {
  const [media = "", ...parameters] = type.split(";").map((p) => p.trim());
  const options: Record<string, string> = {};
  for (const p of parameters) options[p.slice(0, p.indexOf("="))] = p.slice(p.indexOf("=") + 1);
  const { shows, ...rest } = options;
  return { media, shows, options: rest };
}

/** Whether a cell of this name is a source: one by its name, straight under `sources/`. */
export const isSource = (name: string) => /^sources\/[^/]+$/.test(name);

/** What a member keeps of a cell, to tell whether it was changed: its formula or its value, its type, and who may read
 * it. A formula's value isn't: it changes as what it reads does. */
export const kepts = ({ formula, value, type, shared }: Cell) =>
  JSON.stringify([formula ?? null, formula == null && value, type, shared]);

/** A cell's type, as it is kept: a formula, a source by its name, markdown or code by its media type, or what its value
 * is. An entry no source is said by is JSON, to be put right as it is written. */
export function asOf({ name, formula, type, value }: Cell): As {
  if (formula != null) return "formula";
  if (isSource(name) && sourceSays(value, "your")) return "source";
  const { media } = kept(type);
  if (media === "text/markdown") return "markdown";
  if (media === "text/javascript") return "code";
  return typeof value === "string" ? "text" : typeof value === "number" ? "number" : "json";
}

/** The way a cell shows: the one it keeps, or its type's own, or, for a formula that keeps none, markdown where it says
 * it is, or what its value is. */
export function wayOf(cell: Cell): string {
  const { media, shows } = kept(cell.type);
  if (shows) return shows;
  const as = asOf(cell);
  if (as !== "formula") return AS[as].ways[0] ?? "";
  if (media === "text/markdown") return "markdown";
  return typeof cell.value === "number" ? "number" : typeof cell.value === "string" ? "text" : "tree";
}

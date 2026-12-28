// Hears which part of the code asks which as it runs, and compares that with a class diagram of `docs/uml/`.
import { expect } from "bun:test";

import { MORE, type Step, type Uml } from "./mermaid.ts";

/** What was asked, in order. */
export const heard: Step[] = [];
/** What each part that was asked has. */
const found = new Map<string, Set<string>>();
/** The part itself, by each stand-in for it. */
const parts = new WeakMap<object, object>();

/** A stand-in for a part, to give to `from`: it does what the part does, and what it is asked for is heard. */
export function ask<T extends object>(from: string, to: string, given: T): T {
  const part = (parts.get(given) ?? given) as T;
  has(to, part);
  const standIn = new Proxy(part, {
    get(_, name) {
      const value = Reflect.get(part, name) as unknown;
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        heard.push([from, to, String(name)]);
        return value.apply(part, args) as unknown;
      };
    },
  });
  parts.set(standIn, part);
  return standIn;
}

/** Note what a part has. One that others ask is noted by `ask`. */
export const has = (name: string, part: object) => found.set(name, new Set(Object.keys(part)));

/** Forget what was heard, for another run of the code. */
export function hearAfresh() {
  heard.length = 0;
  found.clear();
}

/** Compare a class diagram with the code that ran: where each part is, what it has, and what it was heard to ask. */
export async function matchesClasses({ parts, asks }: Uml) {
  for (const [part, { file, has: drawn }] of parts) {
    expect(await Bun.file(file).text(), file).toMatch(new RegExp(`^export (type|function) ${part}\\b`, "m"));
    const real = [...(found.get(part) ?? [])];
    const named = drawn.filter((it) => it !== MORE);
    if (drawn.includes(MORE)) expect(real, part).toEqual(expect.arrayContaining(named));
    else expect(real.sort(), part).toEqual(named.sort());
  }
  const words = ([from, to, what]: Step) => `${from} asks ${to} for ${what}`;
  // what isn't between two parts of the diagram is the sequence's to say, and so is what is asked of one file (`file.write`)
  const between = heard.filter(([from, to, what]) => parts.has(from) && parts.has(to) && !what.includes("."));
  expect([...new Set(between.map(words))].sort()).toEqual(asks.map(words).sort());
}

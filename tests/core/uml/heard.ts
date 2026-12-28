// Hearing which part of the code asks which, to hold it to its UML (`docs/uml/`): no more, no less, and in the same order.
// (What each part has is held to its diagram by its type, in `docs/uml/`.)
import { expect } from "bun:test";

import type { Classes, Step } from "../../../docs/uml/draw.ts";

const ROOT = new URL("../../../", import.meta.url).pathname;

/** What was asked, in order. */
export const heard: Step[] = [];

/** The part itself, by each stand-in for it. */
const parts = new WeakMap<object, object>();

/** A stand-in for a part, to give to `from`: it does what the part does, and what it is asked for is heard. */
export function ask<T extends object>(from: string, to: string, given: T): T {
  const part = (parts.get(given) ?? given) as T;
  const standIn = new Proxy(part, {
    get(_, name) {
      const has = Reflect.get(part, name) as unknown;
      if (typeof has !== "function") return has;
      return (...args: unknown[]) => {
        heard.push([from, to, String(name)]);
        return has.apply(part, args) as unknown;
      };
    },
  });
  parts.set(standIn, part);
  return standIn;
}

/** What was heard between the parts of a class diagram is each thing it says they ask, and nothing else. */
export function onlyAsks(classes: Classes) {
  const said = ([from, to, what]: Step) => `${from} asks ${to}: ${what}`;
  const drawn = classes.asks.flatMap(({ from, to, calls }) => calls.map((what) => said([from, to, what])));
  const own = heard.filter(([from, to, what]) => from in classes.parts && to in classes.parts && !what.includes("."));
  expect([...new Set(own.map(said))].sort()).toEqual(drawn.sort());
}

/** Each part is in the file its diagram says, by its name there; and the pictures are those drawn from it now. */
export async function drawnFrom(classes: Classes, pictures: Record<string, string>) {
  for (const [part, { in: file }] of Object.entries(classes.parts))
    expect(await Bun.file(ROOT + file).text()).toMatch(new RegExp(`^export (type|function) ${part}\\b`, "m"));
  for (const [file, picture] of Object.entries(pictures))
    expect(await Bun.file(`${ROOT}docs/uml/${file}`).text()).toBe(picture);
}

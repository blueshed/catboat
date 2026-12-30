// How the features of an app are made at a start (`makeFeatures`): each from the SQL and the features before it. The features here
// only say who they are.
import { expect, test } from "bun:test";

import { type AppFeature, makeFeatures, optionsOf } from "../../../src/core/feature.ts";

type Start = { sql: string; asked: string[]; made: object };
const named = <Name extends string>(name: Name) =>
  ({
    name,
    make: ({ sql, asked, made }) =>
      asked.includes(name)
        ? { sql: `${name}(${sql})`, serve: () => ({ [name]: true }), after: Object.keys(made).length }
        : undefined,
  }) satisfies AppFeature<Name, Start, unknown>;
const LIST = [{ ...named("last"), isServedLast: true }, named("one"), named("two")] as const;
const routes = (served: { serve?: (s: never, store: never) => unknown }[]) =>
  served.flatMap((feature) => Object.keys(feature.serve!(undefined as never, undefined as never) as object));

test("each is made round the SQL of those before it, and served in that order, but for one that is served last", () => {
  const { sql, served, made } = makeFeatures(LIST, "app", { asked: ["one", "last", "two"] });
  expect(sql).toBe("two(one(last(app)))");
  expect(routes(served)).toEqual(["one", "two", "last"]);
  // each is given those made before it
  expect([made.last?.after, made.one?.after, made.two?.after]).toEqual([0, 1, 2]);
});

test("one that the app doesn't ask for isn't made, and one with no SQL leaves the SQL as it is", () => {
  const door = { name: "door", make: () => ({ serve: () => ({ door: true }) }) } satisfies AppFeature<
    "door",
    unknown,
    unknown
  >;
  const { sql, served, made } = makeFeatures([...LIST, door] as const, "app", { asked: ["two"] });
  expect(sql).toBe("two(app)");
  expect(routes(served)).toEqual(["two", "door"]);
  expect(made.one).toBeUndefined();
});

test("asked for with `true`, a feature has its own defaults", () => {
  expect(optionsOf<{ max: number }>(true)).toEqual({});
  expect(optionsOf({ max: 3 })).toEqual({ max: 3 });
});

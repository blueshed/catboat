// Brought from blueshed/shinko test/destructuring.test.ts at 915f4fd by `bun run shinko` (tests/shinko/bring.ts): change it there
/**
 * Destructuring stories: a function's parameters can take a list or an object apart.
 *
 *   ([k, v]) => ...            a list pattern
 *   ({ a, b }) => ...          an object pattern, by name
 *   ({ a: x, b: [y] }) => ...  a key bound to a new name, or to a pattern of its own
 *
 * It only adds names, so what a formula can reach is unchanged: an object is
 * read by its own keys, as everywhere else in the language. What isn't there
 * (defaults, rest, holes, computed keys) is refused when the formula is
 * defined, and says so.
 */
import { describe, expect, test } from "bun:test";

import { FormulaError, run } from "../../src/features/compute/cells/shinko/formula.ts";
import type { Json } from "../../src/features/compute/cells/shinko/formula.ts";

/** Run a formula; `values` are what its {references} hold, keyed as written. */
const f = (source: string, values: Record<string, Json> = {}) => run(source, (ref) => values[ref]);

/** The message a formula fails with. */
const fails = (source: string, values: Record<string, Json> = {}) => {
  try {
    f(source, values);
  } catch (e) {
    expect(e).toBeInstanceOf(FormulaError);
    return (e as Error).message;
  }
  throw new Error(`expected ${source} to fail`);
};

/** `n0, n1, n2 ...`: that many distinct names. */
const names = (count: number) => Array.from({ length: count }, (_, i) => `n${i}`).join(", ");

describe("a list pattern takes a list apart", () => {
  test("by position: the pairs of Object.entries are the usual case", () => {
    expect(f("Object.entries({ a: 1, b: 2 }).map(([k, v]) => k + v)")).toEqual(["a1", "b2"]);
    expect(f("[[1, 2], [3, 4]].map(([a, b]) => a + b)")).toEqual([3, 7]);
    expect(f("Object.fromEntries(Object.entries({ a: 1, b: 2 }).map(([k, v]) => [k, v * 2]))")).toEqual({ a: 2, b: 4 });
  });

  test("in any position: each of reduce's, and sort's", () => {
    expect(f("Object.entries({ a: 1, b: 2 }).reduce((sum, [k, v]) => sum + v, 0)")).toBe(3);
    expect(f("Object.entries({ a: 1, b: 3, c: 2 }).sort(([ka, a], [kb, b]) => b - a).map(([k, v]) => k)")).toEqual([
      "b",
      "c",
      "a",
    ]);
  });

  test("over what a reference holds", () => {
    const rsvps = { "/alice/rsvp": "yes", "/brenda/rsvp": "no", "/celyn/rsvp": "yes" };
    expect(
      f("Object.entries({/*/rsvp}).filter(([who, r]) => r === 'yes').map(([who]) => who)", {
        "/*/rsvp": Object.freeze(rsvps),
      }),
    ).toEqual(["/alice/rsvp", "/celyn/rsvp"]);
  });

  test("it can be called on the spot, and its names are closed over", () => {
    expect(f("(([a, b]) => a * b)([6, 7])")).toBe(42);
    expect(f("(([a]) => (b) => a + b)([1])(2)")).toBe(3);
  });

  test("missing elements are undefined, and extra ones are ignored", () => {
    expect(f("(([a, b]) => b)([1])")).toBeUndefined();
    expect(f("(([a, b]) => b ?? 'none')([1])")).toBe("none");
    expect(f("(([a]) => a)([1, 2, 3])")).toBe(1);
    expect(f("(([]) => 5)([1])")).toBe(5);
  });

  test("it needs a list", () => {
    for (const [given, kind] of [
      ["undefined", "undefined"],
      ["null", "null"],
      ["5", "number"],
      ["'ab'", "text"],
      ["true", "boolean"],
      ["{ a: 1 }", "object"],
      ["(x) => x", "function"],
      ["Math", "function"],
    ]) {
      expect(fails(`(([a]) => a)(${given})`), given).toBe(`expected a list to take apart, not ${kind}`);
    }
    expect(fails("(([]) => 1)(5)")).toBe("expected a list to take apart, not number");
  });

  test("so a formula that maps over the wrong thing says what it was given", () => {
    expect(fails("{/xs}.map(([a]) => a)", { "/xs": [1, 2] })).toBe("expected a list to take apart, not number");
  });
});

describe("an object pattern takes an object apart", () => {
  test("by name, or by a name of your own", () => {
    expect(f("[{ n: 1, m: 2 }, { n: 3, m: 4 }].map(({ n, m }) => n + m)")).toEqual([3, 7]);
    expect(f("(({ a: x, b: y }) => x - y)({ a: 5, b: 2 })")).toBe(3);
    expect(f("(({ a, b: y }) => a - y)({ a: 5, b: 2 })")).toBe(3);
  });

  test("over what a reference holds", () => {
    const guests = Object.freeze([
      Object.freeze({ name: "Dan", diet: "veg" }),
      Object.freeze({ name: "Eve", diet: "any" }),
    ]);
    expect(f("{/guests}.filter(({ diet }) => diet === 'veg').map(({ name }) => name)", { "/guests": guests })).toEqual([
      "Dan",
    ]);
  });

  test("a key that is a word the language keeps is fine, as long as it is given another name", () => {
    expect(f("(({ new: n, in: i }) => n + i)({ new: 1, in: 2 })")).toBe(3);
    expect(fails("(({ new }) => new)({ new: 1 })")).toBe("syntax error: new can't be a name");
  });

  test("missing keys are undefined", () => {
    expect(f("(({ a }) => a)({ b: 1 })")).toBeUndefined();
    expect(f("(({ a }) => a ?? 'none')({})")).toBe("none");
    expect(f("(({}) => 5)({ a: 1 })")).toBe(5);
  });

  test("it needs an object", () => {
    for (const [given, kind] of [
      ["undefined", "undefined"],
      ["null", "null"],
      ["5", "number"],
      ["'ab'", "text"],
      ["true", "boolean"],
      ["[1, 2]", "list"],
      ["(x) => x", "function"],
      ["Object", "function"],
    ]) {
      expect(fails(`(({ a }) => a)(${given})`), given).toBe(`expected an object to take apart, not ${kind}`);
    }
    expect(fails("(({}) => 1)([])")).toBe("expected an object to take apart, not list");
  });

  test("and reads only its own keys", () => {
    expect(f("(({ constructor }) => constructor ?? 'none')({ a: 1 })")).toBe("none");
    expect(f("(({ length }) => length ?? 'none')({ a: 1 })")).toBe("none");
    expect(f("(({ a, b }) => a + b)({ a: 1, b: 2 })")).toBe(3);
    expect(f("(({ length }) => length)({ length: 7 })")).toBe(7); // an own key that has a familiar name is just a key
  });
});

describe("patterns nest, and mix with plain parameters", () => {
  test("a pattern inside a pattern", () => {
    expect(f("(([a, { b, c: [d] }]) => a + b + d)([1, { b: 2, c: [3] }])")).toBe(6);
    expect(f("(({ p: { q: [r, s] } }) => r + s)({ p: { q: [1, 2] } })")).toBe(3);
    expect(f("[['a', { n: 1 }], ['b', { n: 2 }]].map(([k, { n }]) => k + n)")).toEqual(["a1", "b2"]);
    expect(f("Object.entries({ x: { n: 1 } }).map(([k, { n }]) => [k, n])")).toEqual([["x", 1]]);
  });

  test("what is missing inside is missing, but what is there has to be the right kind", () => {
    expect(f("(([a, [b]]) => b)([1, []])")).toBeUndefined();
    expect(fails("(([a, [b]]) => b)([1])")).toBe("expected a list to take apart, not undefined");
    expect(fails("(({ p: { q } }) => q)({ p: 1 })")).toBe("expected an object to take apart, not number");
  });

  test("beside plain parameters", () => {
    expect(f("((n, [a, b], { c }) => n + a + b + c)(1, [2, 3], { c: 4 })")).toBe(10);
    expect(f("[[1, 2], [3, 4]].map(([a, b], i) => a + b + i)")).toEqual([3, 8]);
  });

  test("a name is its own in each function", () => {
    expect(f("(([a]) => ([a]) => a)([1])([2])")).toBe(2);
    expect(f("[[1], [2]].map(([a]) => [[a * 10]].map(([a]) => a))")).toEqual([[10], [20]]);
  });

  test("what is taken apart can be a function", () => {
    expect(f("(([g]) => g(2))([(x) => x * 2])")).toBe(4);
  });
});

describe("a name bound twice in one parameter list is a mistake", () => {
  test("however it is written", () => {
    for (const source of [
      "(a, a) => 1",
      "([a, a]) => 1",
      "([a], a) => 1",
      "(a, [b, [a]]) => 1",
      "({ a, b: a }) => 1",
      "({ a }, { b: a }) => 1",
    ]) {
      expect(fails(source), source).toBe("syntax error: a is bound twice in one parameter list");
    }
  });

  test("a name that another function has is not twice", () => {
    expect(f("((a) => ((a) => a)(2))(1)")).toBe(2);
    expect(f("(([a], [b]) => a + b)([1], [2])")).toBe(3);
  });
});

describe("what patterns don't have says so", () => {
  const defaults = "syntax error: default values (= ...) aren't supported in parameters";
  const rest = "syntax error: rest (...) isn't supported in parameters";

  test("default values", () => {
    for (const source of [
      "(a = 1) => a",
      "(a, b = 1) => a",
      "([a = 1]) => a",
      "({ a = 1 }) => a",
      "({ a: b = 1 }) => b",
      "([[a] = []]) => a",
    ]) {
      expect(fails(source), source).toBe(defaults);
    }
  });

  test("rest", () => {
    for (const source of [
      "(...r) => r",
      "(a, ...r) => r",
      "([a, ...r]) => r",
      "({ a, ...r }) => r",
      "({ a: [...r] }) => r",
    ]) {
      expect(fails(source), source).toBe(rest);
    }
  });

  test("holes, and computed keys, and keys that aren't names", () => {
    expect(fails("([, a]) => a")).toBe("syntax error: holes aren't supported in a list pattern: name each element");
    expect(fails("([a, , b]) => a")).toBe("syntax error: holes aren't supported in a list pattern: name each element");
    expect(fails("({ [k]: v }) => v")).toBe(
      "syntax error: computed keys ([k]: v) aren't supported in an object pattern",
    );
    expect(fails("({ 'a b': v }) => v")).toBe("syntax error: a key in an object pattern must be a name");
    expect(fails("({ 1: v }) => v")).toBe("syntax error: a key in an object pattern must be a name");
  });

  test("a trailing comma is fine, as elsewhere", () => {
    expect(f("(([a, b,], { c, }) => a + b + c)([1, 2], { c: 3 })")).toBe(6);
  });

  test("things that are not patterns", () => {
    expect(fails("(1 + 2) => 3")).toBe("syntax error: bad function parameter");
    expect(fails("(a.b) => 3")).toBe('syntax error: expected ) but found "."');
    expect(fails("([1]) => 3")).toBe("syntax error: bad function parameter");
    expect(fails("({ a: 1 }) => 3")).toBe("syntax error: bad function parameter");
    expect(fails("({/a}) => 3")).toBe("syntax error: bad function parameter");
    expect(fails("([a) => a")).toMatch(/syntax error/);
    expect(fails("(a b) => a")).toMatch(/syntax error/);
    expect(fails("(let) => 1")).toBe("syntax error: let can't be a name");
  });

  test("a parameter list that isn't followed by => is still an expression", () => {
    expect(f("([1, 2])")).toEqual([1, 2]);
    expect(f("({ a: 1 })")).toEqual({ a: 1 });
    expect(f("({ a: 1 }).a + ([2])[0]")).toBe(3);
    expect(f("(1 + 2) * 3")).toBe(9);
  });

  test("and it goes on saying so, in the middle of a longer formula", () => {
    expect(fails("{/xs}.map(([k, ...r]) => k)", { "/xs": [[1]] })).toBe(rest);
    expect(fails("{/xs}.map(([k = 0]) => k)", { "/xs": [[1]] })).toBe(defaults);
  });
});

describe("destructuring adds names and nothing else", () => {
  test("it can't reach the prototype, the constructor, or the Function inside a value", () => {
    const o = Object.freeze({ a: 1 });
    // each parses, and fails when it runs: for the reason given, which is not that it got to something
    for (const [source, why] of [
      ["(({ constructor }) => constructor('return process')())({})", "undefined is not a function"],
      ["(({ constructor }) => constructor('return process')())({/o})", "undefined is not a function"],
      ["(({ __proto__ }) => __proto__.constructor)({})", "can't read .constructor of undefined"],
      ["(({ __proto__: p }) => p.constructor('return process')())({/o})", "can't call .constructor on undefined"],
      ["(({ toString }) => toString())({})", "undefined is not a function"],
      ["(({ hasOwnProperty }) => hasOwnProperty('a'))({/o})", "undefined is not a function"],
      ["(({ map }) => map)([])", "expected an object to take apart, not list"],
      ["(({ length }) => length)('ab')", "expected an object to take apart, not text"],
      ["(({ constructor }) => constructor)((x) => x)", "expected an object to take apart, not function"],
      ["(({ keys }) => keys({}))(Object)", "expected an object to take apart, not function"],
      ["(([constructor]) => constructor('return process')())([[]])", "list is not a function"],
      [
        "(([__proto__]) => __proto__.constructor.constructor('return process')())([{}])",
        "can't call .constructor on undefined",
      ],
    ] as const) {
      expect(fails(source, { "/o": o }), source).toBe(why);
    }
  });

  test("what an object doesn't have of its own is undefined, whatever its prototype does", () => {
    const names = [
      "constructor",
      "__proto__",
      "toString",
      "valueOf",
      "hasOwnProperty",
      "__defineGetter__",
      "isPrototypeOf",
    ];
    for (const name of names) {
      expect(f(`(({ ${name}: x }) => x)({ a: 1 })`), name).toBeUndefined();
      expect(f(`(({ ${name}: x }) => x)({/o})`, { "/o": Object.freeze({ a: 1 }) }), name).toBeUndefined();
    }
  });

  test("a key called __proto__ that an object really has is only data", () => {
    const o = JSON.parse('{"__proto__": {"polluted": 1}}');
    expect(f("(({ __proto__: p }) => p)({/o})", { "/o": o })).toEqual({ polluted: 1 });
    expect(f("(({ __proto__: p }) => p.polluted)({/o})", { "/o": o })).toBe(1);
    expect(f("(({ __proto__: p }) => p)({ a: 1 })")).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  test("names like __proto__ and constructor are only names", () => {
    expect(f("(([__proto__]) => __proto__)([{ a: 1 }])")).toEqual({ a: 1 });
    expect(f("(([constructor, toString]) => constructor + toString)([1, 2])")).toBe(3);
    expect(f("(({ a: __proto__ }) => __proto__)({ a: 5 })")).toBe(5);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });

  test("a name from a pattern is out of scope outside its function", () => {
    expect(fails("[[1]].map(([a]) => a).concat(a)")).toMatch(/a is not defined/);
  });
});

describe("destructuring can't run away", () => {
  test("a pattern is a step for each name it binds, so a callback that takes a lot apart stops", () => {
    const pattern = `([${names(200)}]) => 1`;
    const few = Array.from({ length: 1000 }, () => []);
    const many = Array.from({ length: 6000 }, () => []); // 6000 calls, 200 names each: more than a million steps
    expect((f(`{/xs}.map(${pattern})`, { "/xs": few }) as unknown[]).length).toBe(1000);
    expect(fails(`{/xs}.map(${pattern})`, { "/xs": many })).toMatch(/too much work/);
  });

  test("and so is a long parameter list that doesn't take anything apart", () => {
    const params = `(${names(200)}) => 1`;
    const few = Array.from({ length: 1000 }, () => 0);
    const many = Array.from({ length: 6000 }, () => 0);
    expect((f(`{/xs}.map(${params})`, { "/xs": few }) as unknown[]).length).toBe(1000);
    expect(fails(`{/xs}.map(${params})`, { "/xs": many })).toMatch(/too much work/);
  });

  test("an object pattern costs the same", () => {
    const pattern = `({ ${names(200)} }) => 1`;
    const many = Array.from({ length: 6000 }, () => ({}));
    expect(fails(`{/xs}.map(${pattern})`, { "/xs": many })).toMatch(/too much work/);
  });

  test("nested loops that take their elements apart stop, as they do without", () => {
    const b = Array.from({ length: 200 }, (_, i) => [i]);
    const nest = "{/b}.map(([a]) => {/b}.map(([b]) => {/b}.map(([c]) => a + b + c)))";
    expect(fails(nest, { "/b": b })).toMatch(/too much work/);
    expect(f("{/b}.map(([a]) => {/b}.map(([b]) => a + b)).length", { "/b": b })).toBe(200);
  });

  test("a function that takes its own argument apart and calls itself stops", () => {
    expect(fails("(([self]) => self([self]))([([self]) => self([self])])")).toMatch(/calls itself too deeply/);
  });

  test("the calls end, so the next formula starts clean", () => {
    fails("(([self]) => self([self]))([([self]) => self([self])])");
    expect(f("(([a]) => a)([1])")).toBe(1);
    expect(f("((x) => x)(2)")).toBe(2);
  });

  test("a pattern nested deeply is an error, not a crash", () => {
    expect(fails(`(${"[".repeat(4000)}a${"]".repeat(4000)}) => 1`)).toMatch(/too deeply/);
    expect(fails(`(${"{a:".repeat(1500)}a${"}".repeat(1500)}) => 1`)).toMatch(/too deeply/);
  });

  test("but many patterns side by side are not nesting", () => {
    const each = Array.from({ length: 250 }, (_, i) => `(([a${i}, { b }]) => a${i})([${i}, {}])`);
    expect(f(`[${each.join(", ")}]`)).toEqual(Array.from({ length: 250 }, (_, i) => i));
  });

  test("a pattern fails as a formula, and leaves nothing behind", () => {
    fails("(([a]) => a)(1)");
    fails("([a, a]) => 1");
    expect(f("(([a, b]) => a + b)([1, 2])")).toBe(3);
  });
});

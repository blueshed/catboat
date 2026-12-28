// Brought from blueshed/shinko test/host-functions.test.ts at 915f4fd by `bun run shinko` (tests/shinko/bring.ts): change it there
/**
 * Host function stories: a host can give a formula functions of its own.
 *
 *   run(fn, lookup, { functions: { sum, days } })
 *   sum({/orders/total})         days({./born}, {/today}) / 365.25
 *
 * The language stays as it is: a host's function is found by name after the
 * formula's own names and the language's (which it can never replace), is
 * given plain values only (never a function, so it can't call back into the
 * formula), costs a step for each value it is given, and what it gives back is
 * checked as any value is. When it throws, the formula fails with its message.
 * check() doesn't know of them: names are found when a formula runs.
 */
import { describe, expect, test } from "bun:test";

import { check, FormulaError, MAX_SIZE, run } from "../../src/features/compute/cells/shinko/formula.ts";
import type { HostFunction, Json } from "../../src/features/compute/cells/shinko/formula.ts";

/** A date as ISO text, `2026-10-06`, or undefined. */
const day = (v: Json) =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(v) / 86_400_000 : undefined;

/** What LimaKilo asks for (docs/plans/formulas.md §13): pure, dates in and out as ISO text, no clock. */
const helpers: Record<string, HostFunction> = {
  sum: ([xs]) => {
    if (!Array.isArray(xs)) throw new Error("sum needs a list");
    return xs.reduce((total: number, x) => total + (typeof x === "number" ? x : 0), 0);
  },
  count: ([xs]) => {
    if (!Array.isArray(xs)) throw new Error("count needs a list");
    return xs.length;
  },
  days: ([from, to]) => {
    const [a, b] = [day(from), day(to)];
    if (a === undefined || b === undefined) throw new Error("days needs two dates");
    return b - a;
  },
  addDays: ([date, n]) => {
    const d = day(date);
    if (d === undefined || !Number.isInteger(n)) throw new Error("addDays needs a date and a whole number");
    return new Date((d + (n as number)) * 86_400_000).toISOString().slice(0, 10);
  },
  year: ([date]) => (day(date) === undefined ? undefined : Number((date as string).slice(0, 4))),
};

/** Run a formula with these functions; `values` are what its {references} hold, keyed as written. */
const f = (
  source: string,
  values: Record<string, Json> = {},
  functions: Record<string, HostFunction> = helpers,
  steps?: number,
) => run(source, (ref) => values[ref], { functions, steps });

/** The message a formula fails with. */
const fails = (
  source: string,
  values: Record<string, Json> = {},
  functions: Record<string, HostFunction> = helpers,
  steps?: number,
) => {
  try {
    f(source, values, functions, steps);
  } catch (e) {
    expect(e).toBeInstanceOf(FormulaError);
    return (e as Error).message;
  }
  throw new Error(`expected ${source} to fail`);
};

/** The message run refuses its functions with: the host's mistake, so an Error and not a FormulaError. Nothing is read. */
const refused = (functions: Record<string, unknown>) => {
  let read = 0;
  try {
    run("{/x} + 1", () => (read++, 1), { functions: functions as Record<string, HostFunction> });
  } catch (e) {
    expect(e).not.toBeInstanceOf(FormulaError);
    expect(read).toBe(0);
    return (e as Error).message;
  }
  throw new Error(`expected ${Object.keys(functions)} to be refused`);
};

/** A host function that says what it was given, and gives back `answer`. */
const probe = (answer: Json = 0) => {
  const calls: Json[][] = [];
  const fn: HostFunction = (args) => (calls.push(args), answer);
  return { calls, fn };
};

describe("a host gives a formula functions of its own", () => {
  test("called by name, as the language's own are", () => {
    const values = { "./totals": [10, 20, 12.5], "./born": "1990-10-06", "/today": "2026-10-06" };
    expect(f("sum({./totals})", values)).toBe(42.5);
    expect(f("count({./totals})", values)).toBe(3);
    expect(f("days('2026-10-01', '2026-10-06')")).toBe(5);
    expect(f("addDays('2026-10-06', 30)")).toBe("2026-11-05");
    expect(f("year({/today})", values)).toBe(2026);
    expect(f("Math.floor(days({./born}, {/today}) / 365.25)", values)).toBe(36);
  });

  test("with what the formula makes, spread too, and inside the rest of it", () => {
    expect(f("sum([...{/xs}, 4]) * 2", { "/xs": [1, 2, 3] })).toBe(20);
    expect(f("sum({/xs}.filter((x) => x > 1)) + count([])", { "/xs": [1, 2, 3] })).toBe(5);
    expect(f("{/xs}.map((x) => addDays('2026-12-30', x))", { "/xs": [1, 2] })).toEqual(["2026-12-31", "2027-01-01"]);
  });

  test("it is a function like any other: passed, kept, and called", () => {
    expect(f("[[1, 2], [3]].map(sum)")).toEqual([3, 3]);
    expect(f("(({ total }) => total([1, 2]))({ total: sum })")).toBe(3);
    expect(f("[count, sum].map((g) => g([1, 2, 3]))")).toEqual([3, 6]);
    expect(f("sum?.([1])")).toBe(1);
    expect(f("typeof sum")).toBe("function");
  });

  test("but it is not a value", () => {
    expect(fails("sum")).toMatch(/function is not a value/);
    expect(fails("{ s: sum }")).toMatch(/function is not a value/);
  });

  test("without them a name is not defined, as it always was, and one run's are not the next's", () => {
    expect(f("sum([1])")).toBe(1);
    expect(() => run("sum([1])", () => undefined)).toThrow("sum is not defined");
    expect(() => run("sum([1])", () => undefined, { functions: {} })).toThrow("sum is not defined");
    expect(fails("total([1])")).toBe("total is not defined");
  });

  test("a formula's own names come first", () => {
    expect(f("[1, 2].map((sum) => sum * 2)")).toEqual([2, 4]);
    expect(f("(({ count }) => count)({ count: 7 })")).toBe(7);
    expect(f("((days) => days)(3) + days('2026-10-01', '2026-10-02')")).toBe(4);
  });

  test("a function given its arguments: what the formula has, as it has it", () => {
    const { calls, fn } = probe();
    const kept = Object.freeze([1, 2]);
    f("look(1, 'a', null, {/none}, [true, { b: [2] }], {/kept})", { "/kept": kept }, { look: fn });
    expect(calls).toEqual([[1, "a", null, undefined, [true, { b: [2] }], [1, 2]]]);
    expect(calls[0]![5]).toBe(kept);
    f("look()", {}, { look: fn });
    expect(calls[1]).toEqual([]);
  });

  test("a host function can run a formula of its own, which has its own state", () => {
    const twice: HostFunction = ([x]) => run("{/x} * 2", () => x);
    expect(f("twice(twice(3)) + [1, 2, 3].map((n) => n).length", {}, { twice })).toBe(15);
  });
});

describe("a host's function never takes the place of the language's own", () => {
  test("its globals are refused by name, before anything runs", () => {
    for (const name of ["Math", "Object", "Array", "Number", "String", "Boolean", "parseInt", "parseFloat", "error"]) {
      expect(refused({ [name]: () => 1 }), name).toBe(
        `a host function can't be called ${name}: the language has that name already`,
      );
    }
  });

  test("and so are the words it keeps", () => {
    for (const name of [
      "true",
      "false",
      "null",
      "undefined",
      "typeof",
      "new",
      "this",
      "let",
      "return",
      "await",
      "in",
    ]) {
      expect(refused({ [name]: () => 1 }), name).toMatch(/the language has that name already/);
    }
  });

  test("a name a formula can't write is a mistake, and said to be", () => {
    for (const name of ["", "my sum", "a.b", "1st", "sum()", "{/x}", "days-between", "é"]) {
      expect(refused({ [name]: () => 1 }), name).toBe(
        `a host function is called by a name a formula can write, not ${JSON.stringify(name)}`,
      );
    }
    expect(f("_$1([1])", {}, { _$1: helpers.sum! })).toBe(1);
  });

  test("so is a function that isn't one", () => {
    expect(refused({ sum: 5 })).toBe("expected a function for sum, not number");
    expect(refused({ sum: null })).toBe("expected a function for sum, not null");
    expect(refused({ sum: undefined })).toBe("expected a function for sum, not undefined");
    expect(refused({ sum: { call: () => 1 } })).toBe("expected a function for sum, not object");
  });

  test("one mistake among good ones refuses them all", () => {
    expect(refused({ sum: helpers.sum, Math: () => 1 })).toMatch(/can't be called Math/);
  });

  test("the language's own still do what they did", () => {
    expect(fails("error('stop')")).toBe("stop");
    expect(f("Math.max(...{/xs}) + Object.keys({ a: 1 }).length", { "/xs": [1, 5] })).toBe(6);
  });

  test("and only its own names are there: nothing it inherits", () => {
    const functions = Object.create({ inherited: () => 1 }) as Record<string, HostFunction>;
    functions.own = () => 2;
    expect(f("own()", {}, functions)).toBe(2);
    for (const name of ["inherited", "constructor", "toString", "hasOwnProperty", "__proto__", "valueOf"]) {
      expect(fails(`${name}()`, {}, functions)).toBe(`${name} is not defined`);
    }
  });
});

describe("it is given plain values only", () => {
  test("never a function, so it can't call back into the formula", () => {
    const { calls, fn } = probe();
    for (const source of [
      "look((x) => x)",
      "look(1, (x) => x)",
      "look([(x) => x])",
      "look({ f: (x) => x })",
      "look([[{ a: [(x) => x] }]])",
      "look(Math.max)",
      "look([Math])",
      "look(look)",
      "look({ s: sum })",
      "look(...[1, (x) => x])",
    ]) {
      expect(fails(source, {}, { look: fn, sum: helpers.sum! }), source).toBe("look can't be given a function");
    }
    expect(calls).toEqual([]);
  });

  test("nor anything nested past what the language allows", () => {
    let deep: Json = 1;
    for (let i = 0; i < 300; i++) deep = [deep];
    expect(fails("count({/deep})", { "/deep": deep })).toBe("that value is nested too deeply");
  });

  test("a key called __proto__ in what it is given is only data, and is given", () => {
    const { calls, fn } = probe();
    f("look({ ...{/o} })", { "/o": JSON.parse('{"__proto__": [1], "a": 2}') }, { look: fn });
    expect(Object.hasOwn(calls[0]![0] as object, "__proto__")).toBe(true);
  });
});

describe("what it gives back is checked as any value is", () => {
  const giving = (answer: unknown) => ({ give: (() => answer) as HostFunction });

  test("JSON comes back as JSON, and the formula carries on with it", () => {
    expect(f("give() * 2", {}, giving(21))).toBe(42);
    expect(f("give().a[1].b", {}, giving({ a: [1, { b: "x" }] }))).toBe("x");
    expect(f("give()", {}, giving([null, true, "t", 1.5]))).toEqual([null, true, "t", 1.5]);
    expect(f("give().a", {}, giving(Object.assign(Object.create(null), { a: 1 })))).toBe(1);
  });

  test("no value is fine: it means there is nothing there", () => {
    expect(f("give()", {}, giving(undefined))).toBeUndefined();
    expect(f("give() ?? 'none'", {}, giving(undefined))).toBe("none");
    expect(f("year('not a date') ?? 0")).toBe(0);
    expect(f("Object.keys(give())", {}, giving({ a: 1, b: undefined }))).toEqual(["a"]);
  });

  test("but not in the middle of a list, which JSON can't hold", () => {
    expect(fails("give()", {}, giving([1, undefined]))).toBe("give gave back no value at [1] in a list");
    expect(fails("give()", {}, giving([1, , 3]))).toBe("give gave back no value at [1] in a list");
  });

  test("a number that isn't finite is an error, wherever it is", () => {
    for (const answer of [NaN, Infinity, -Infinity, [1, NaN], { a: { b: Infinity } }]) {
      expect(fails("typeof give()", {}, giving(answer)), String(answer)).toBe("not a finite number"); // not only when it is the result
    }
  });

  test("nothing bigger than a formula could make", () => {
    expect(fails("give()", {}, giving("x".repeat(MAX_SIZE + 1)))).toBe("that would be too big");
    expect(fails("give()", {}, giving(new Array(MAX_SIZE + 1).fill(0)))).toBe("that would be too big");
    expect((f("give()", {}, giving("x".repeat(1000))) as string).length).toBe(1000);
  });

  test("nothing that isn't JSON", () => {
    class Total {
      n = 1;
    }
    for (const [answer, what] of [
      [() => 1, "a function"],
      [10n, "a bigint"],
      [Symbol("s"), "a symbol"],
      [new Date(0), "an object that isn't plain"],
      [new Map(), "an object that isn't plain"],
      [new Total(), "an object that isn't plain"],
      [[new Set()], "an object that isn't plain"],
    ] as [unknown, string][]) {
      expect(fails("give()", {}, giving(answer)), what).toBe(`give gave back something that isn't JSON (${what})`);
    }
  });

  test("nor anything nested past what the language allows, or that holds itself", () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(fails("give()", {}, giving(loop))).toBe("that value is nested too deeply");
  });

  test("what comes back is a copy: a host that keeps its answer and changes it can't change what the formula was given", () => {
    const kept = { n: 0, a: [0] };
    const next: HostFunction = () => (kept.n++, kept.a.push(kept.n), kept);
    expect(f("((first) => [first, next()])(next())", {}, { next })).toEqual([
      { n: 1, a: [0, 1] },
      { n: 2, a: [0, 1, 2] },
    ]);
    const result = f("next()", {}, { next }) as { n: number };
    kept.n = 99;
    expect(result.n).toBe(3);
  });

  test("a key called __proto__ is only data", () => {
    const made = f("give()", {}, giving(JSON.parse('{"__proto__": {"polluted": 1}, "a": 1}'))) as Record<
      string,
      unknown
    >;
    expect(Object.getPrototypeOf(made)).toBe(Object.prototype);
    expect(Object.hasOwn(made, "__proto__")).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("when it fails, the formula fails, with its message", () => {
  test("what it throws is the formula's error", () => {
    expect(fails("days('2026-10-01')")).toBe("days needs two dates");
    expect(fails("sum(5)")).toBe("sum needs a list");
    expect(fails("addDays('2026-10-06', 1.5)")).toBe("addDays needs a date and a whole number");
  });

  test("whatever it throws", () => {
    const throwing = (thrown: unknown) => ({
      boom: (() => {
        throw thrown;
      }) as HostFunction,
    });
    expect(fails("boom()", {}, throwing(new RangeError("out of range")))).toBe("out of range"); // not "nested too deeply"
    expect(fails("boom()", {}, throwing(new TypeError("not a list")))).toBe("not a list");
    expect(fails("boom()", {}, throwing("said as text"))).toBe("said as text");
    const own = new FormulaError("its own");
    let caught: unknown;
    try {
      f("boom()", {}, throwing(own));
    } catch (e) {
      caught = e;
    }
    expect(caught).toBe(own);
  });

  test("its own mistakes too", () => {
    const careless: HostFunction = ([xs]) => (xs as number[]).reduce((a, b) => a + b);
    expect(fails("careless([])", {}, { careless })).toMatch(/empty array/i);
    expect(fails("careless(undefined)", {}, { careless })).toBeString();
  });

  test("it leaves nothing behind for the next", () => {
    fails("days(1, 2)");
    expect(f("days('2026-10-01', '2026-10-02')")).toBe(1);
  });
});

describe("its work is counted, as the language's is", () => {
  const xs = Array.from({ length: 10_000 }, (_, i) => i);

  test("a step for each item of a list it is given, so a sum over a long list is bounded as reduce is", () => {
    expect(fails("sum({/xs})", { "/xs": xs }, helpers, 10_000)).toBe("that formula does too much work");
    expect(f("sum({/xs})", { "/xs": xs }, helpers, 10_100)).toBe(49_995_000);
    expect(fails("{/xs}.reduce((a, b) => a + b, 0)", { "/xs": xs }, helpers, 10_100)).toBe(
      "that formula does too much work",
    );
  });

  test("however the list came, and however deep the items are in it", () => {
    expect(fails("sum({/xs})", { "/xs": Object.freeze([...xs]) }, helpers, 10_000)).toBe(
      "that formula does too much work",
    );
    const pairs = xs.map((x) => [x, x]);
    expect(fails("count({/pairs})", { "/pairs": pairs }, helpers, 20_000)).toBe("that formula does too much work");
    expect(f("count({/pairs})", { "/pairs": pairs }, helpers, 30_100)).toBe(10_000);
  });

  test("before it is called: a host function given too much is never asked", () => {
    const { calls, fn } = probe();
    expect(fails("look({/xs})", { "/xs": xs }, { look: fn }, 5_000)).toBe("that formula does too much work");
    expect(calls).toEqual([]);
  });

  test("and a step for each value in what it gives back", () => {
    const many: HostFunction = () => xs;
    expect(fails("many().length", {}, { many }, 10_000)).toBe("that formula does too much work");
    expect(f("many().length", {}, { many }, 10_100)).toBe(10_000);
  });

  test("called again and again, each call is counted", () => {
    expect(fails("{/xs}.map((x) => sum([x]))", { "/xs": xs }, helpers, 50_000)).toBe("that formula does too much work");
  });
});

describe("check() doesn't know of them, and needn't", () => {
  test("a name is found when the formula runs, so a call of one is no syntax error", () => {
    expect(() => check("sum({./totals}) / count({./totals})")).not.toThrow();
    expect(() => check("nobody(1)")).not.toThrow();
    expect(() => check("sum(")).toThrow("syntax error: unexpected end of formula");
  });

  test("and one the host doesn't give stays an error when it runs", () => {
    expect(fails("nobody(1)")).toBe("nobody is not defined");
  });
});

describe("a host's function opens no way out of the formula", () => {
  test("it has no members: no constructor, call, apply or bind", () => {
    for (const source of [
      "sum.constructor('return process')()",
      "sum.call(null, [1])",
      "sum.apply(null, [[1]])",
      "sum.bind(null)([1])",
      "sum['constructor']('return process')()",
      "sum.prototype.x",
    ]) {
      expect(() => f(source), source).toThrow(FormulaError);
    }
    expect(
      f(
        "[sum.name ?? null, sum.length ?? null, sum.constructor ?? null, sum['constructor'] ?? null, sum.__proto__ ?? null]",
      ),
    ).toEqual([null, null, null, null, null]);
  });

  test("nothing of the host is there to name, beside what it gave", () => {
    for (const source of [
      "process.cwd()",
      "globalThis",
      "fetch('http://example.com')",
      "Date.now()",
      "helpers.sum([1])",
      "f('1')",
    ]) {
      expect(() => f(source), source).toThrow(FormulaError);
    }
  });
});

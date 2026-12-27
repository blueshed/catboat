// Brought from blueshed/shinko test/formula.test.ts at 915f4fd by `bun run shinko` (tests/shinko/bring.ts): change it there
/**
 * Formula stories: the small expression language a formula is written in.
 *
 * A formula looks like the JavaScript you'd put in a spreadsheet cell, but it
 * is not JavaScript: it can only look at the values it names, so it can be run
 * for someone else. See formula.ts for what the language has.
 */
import { describe, expect, test } from "bun:test";

import { check, FormulaError, MAX_SOURCE, refs, run } from "../../src/features/compute/cells/shinko/formula.ts";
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

describe("a formula is an expression", () => {
  test("numbers, with the usual precedence", () => {
    expect(f("1 + 2 * 3")).toBe(7);
    expect(f("(1 + 2) * 3")).toBe(9);
    expect(f("2 ** 3 ** 2")).toBe(512);
    expect(f("7 % 4 - -2")).toBe(5);
    expect(f("1.5e2 + .5")).toBe(150.5);
  });

  test("text, joined with +", () => {
    expect(f('"a" + "b"')).toBe("ab");
    expect(f("'total: ' + 4 + true")).toBe("total: 4true");
    expect(f("1 + 1 + ' at ' + 2")).toBe("2 at 2");
    expect(f('"tab\\there \\u0041 \\"q\\""')).toBe('tab\there A "q"');
  });

  test("comparing and choosing", () => {
    expect([f("1 < 2"), f("2 <= 1"), f('"a" < "b"'), f("3 >= 3")]).toEqual([true, false, true, true]);
    expect(f("true && 'x'")).toBe("x");
    expect(f("null || 5")).toBe(5);
    expect(f("null ?? 5")).toBe(5);
    expect(f("0 ?? 5")).toBe(0);
    expect(f("!0")).toBe(true);
    expect(f("1 > 2 ? 'big' : 2 > 1 ? 'mid' : 'small'")).toBe("mid");
  });

  test("!= and !== are the same, and the opposite of == and ===", () => {
    expect(f("1 != 2")).toBe(true);
    expect(f("1 !== 1")).toBe(false);
    expect(f("[1] !== [1]")).toBe(false);
    expect(f("({ a: 1 }) != ({ a: 2 })")).toBe(true);
  });

  test("equality compares values, not identity", () => {
    expect(f("[1, [2]] === [1, [2]]")).toBe(true);
    expect(f("{ a: 1 } == { a: 1 }")).toBe(true);
    expect(f("{ a: 1 } !== { a: 2 }")).toBe(true);
    expect(f("1 === '1'")).toBe(false);
  });

  test("typeof", () => {
    expect(["1", "'a'", "true", "null", "[]", "{}", "(x) => x"].map((v) => f(`typeof (${v})`))).toEqual([
      "number",
      "string",
      "boolean",
      "object",
      "object",
      "object",
      "function",
    ]);
    expect(f("typeof {/x}")).toBe("undefined");
  });

  test("a reference is the value it names", () => {
    expect(f("{/a/x} * 2", { "/a/x": 21 })).toBe(42);
    expect(f("{./n} + {../m}", { "./n": 1, "../m": 2 })).toBe(3);
  });

  test("a { that doesn't begin a reference is an object", () => {
    expect(f("{ n: {/x}, m: [{/x}] }", { "/x": 21 })).toEqual({ n: 21, m: [21] });
  });
});

describe("lists", () => {
  test("map, filter, find and friends", () => {
    expect(f("[1, 2, 3].map((x) => x * 2)")).toEqual([2, 4, 6]);
    expect(f("[1, 2, 3].map((x, i) => x * i)")).toEqual([0, 2, 6]);
    expect(f("[1, 2, 3, 4].filter((x) => x % 2 === 0)")).toEqual([2, 4]);
    expect(f("[1, 2, 3].find((x) => x > 1)")).toBe(2);
    expect(f("[1, 2, 3].findIndex((x) => x > 1)")).toBe(1);
    expect(f("[1, 2, 3].some((x) => x > 2)")).toBe(true);
    expect(f("[1, 2, 3].every((x) => x > 2)")).toBe(false);
    expect(f("[[1], [2, 3]].flatMap((x) => x)")).toEqual([1, 2, 3]);
  });

  test("reduce", () => {
    expect(f("[1, 2, 3].reduce((a, b) => a + b, 10)")).toBe(16);
    expect(f("[1, 2, 3].reduce((a, b) => a + b)")).toBe(6);
    expect(fails("[].reduce((a, b) => a + b)")).toMatch(/empty/);
  });

  test("looking in a list compares by value", () => {
    expect(f("[[1], [2]].includes([2])")).toBe(true);
    expect(f("[[1], [2]].indexOf([2])")).toBe(1);
    expect(f("['a', 'b'].includes('c')")).toBe(false);
  });

  test("join leaves out nothing and nobody, and won't put a list or an object into text", () => {
    expect(f('[1, null, "a", undefined, true].join("-")')).toBe("1--a--true");
    expect(fails('[{}].join(",")')).toBe("can't put object into text");
    expect(fails('[[1]].join(",")')).toBe("can't put list into text");
  });

  test("join, slice, concat, flat, at, spread", () => {
    expect(f("['a', 'b', 1].join(', ')")).toBe("a, b, 1");
    expect(f("[1, 2, 3, 4].slice(1, 3)")).toEqual([2, 3]);
    expect(f("[1].concat([2, 3], 4)")).toEqual([1, 2, 3, 4]);
    expect(f("[[1], [[2]]].flat()")).toEqual([1, [2]]);
    expect(f("[1, 2, 3].at(-1)")).toBe(3);
    expect(f("[1, 2, 3][1]")).toBe(2);
    expect(f("[1, 2, 3][5]")).toBeUndefined();
    expect(f("[...{/a}, 4]", { "/a": [1, 2] })).toEqual([1, 2, 4]);
    expect(f("Math.max(...{/a})", { "/a": [1, 5, 3] })).toBe(5);
  });

  test("sorting numbers is numeric, and never changes the list it was given", () => {
    const xs = Object.freeze([10, 9, 1]);
    expect(f("{/xs}.sort()", { "/xs": xs })).toEqual([1, 9, 10]);
    expect(f("{/xs}.sort((a, b) => b - a)", { "/xs": xs })).toEqual([10, 9, 1]);
    expect(f("{/xs}.reverse()", { "/xs": xs })).toEqual([1, 9, 10]);
    expect(f("['b', 'a'].toSorted()")).toEqual(["a", "b"]);
    expect(xs).toEqual([10, 9, 1]);
    expect(fails("[1, 'a'].sort()")).toMatch(/compare/);
  });
});

describe("objects and text", () => {
  test("literals, spread, keys", () => {
    expect(f("{ a: 1, 'b c': 2, 3: 4 }")).toEqual({ a: 1, "b c": 2, "3": 4 });
    expect(f("{ ...{/o}, b: 2 }", { "/o": { a: 1 } })).toEqual({ a: 1, b: 2 });
    expect(f("Object.keys({ a: 1, b: 2 })")).toEqual(["a", "b"]);
    expect(f("Object.values({ a: 1, b: 2 })")).toEqual([1, 2]);
    expect(f("Object.entries({ a: 1 })")).toEqual([["a", 1]]);
    expect(f("Object.fromEntries([['a', 1], ['b', 2]])")).toEqual({ a: 1, b: 2 });
    expect(f("Object.assign({ a: 1 }, { b: 2 }, null)")).toEqual({ a: 1, b: 2 });
  });

  test("reading an object gives its own keys, or nothing", () => {
    const o = { a: 1, "b c": 2 };
    expect(f("{/o}.a", { "/o": o })).toBe(1);
    expect(f("{/o}['b c']", { "/o": o })).toBe(2);
    expect(f("{/o}.missing", { "/o": o })).toBeUndefined();
    expect(
      f("[{/o}.toString ?? null, {/o}.constructor ?? null, {/o}.__proto__ ?? null, {/o}.hasOwnProperty ?? null]", {
        "/o": o,
      }),
    ).toEqual([null, null, null, null]);
  });

  test("a number, a truth or text has no fields to read", () => {
    expect(f("true.x")).toBeUndefined();
    expect(f("(1).x")).toBeUndefined();
    expect(f("'a'.x")).toBeUndefined();
  });

  test("optional chaining stops the whole chain", () => {
    expect(f("{/x}?.a.b.c")).toBeUndefined();
    expect(f("{/x}?.a", { "/x": { a: 1 } })).toBe(1);
    expect(f("{/x}?.list.map((v) => v)")).toBeUndefined();
    expect(f("({/x} ?? []).length")).toBe(0);
    expect(fails("{/x}.a")).toMatch(/can't read \.a of undefined/);
  });

  test("text methods", () => {
    expect(f("'Ab'.toUpperCase() + 'Ab'.toLowerCase()")).toBe("ABab");
    expect(f("'  x '.trim()")).toBe("x");
    expect(f("'a,b,c'.split(',')")).toEqual(["a", "b", "c"]);
    expect(f("'hello'.includes('ell') && 'hello'.startsWith('he') && 'hello'.endsWith('lo')")).toBe(true);
    expect(f("'hello'.slice(1, 3) + 'hello'.substring(3) + 'hello'.at(-1)")).toBe("elloo");
    expect(f("'a-b-c'.replace('-', '+') + 'a-b-c'.replaceAll('-', '+')")).toBe("a+b-ca+b+c");
    expect(f("'5'.padStart(3, '0') + 'x'.padEnd(2, '.')")).toBe("005x.");
    expect(f("'ab'.repeat(2)")).toBe("abab");
    expect(f("'abc'.length + 'abc'[1]")).toBe("3b");
  });

  test("the rest of Math, text and lists", () => {
    expect(f("Math.trunc(-2.5) + Math.sign(-3)")).toBe(-3);
    expect(f("Math.cbrt(27) + Math.log2(8) + Math.log10(1000)")).toBe(9);
    expect(f("Math.exp(0) + Math.sin(0) + Math.cos(0) + Math.tan(0) + Math.atan(0) + Math.atan2(0, 1)")).toBe(2);
    expect(f("Math.hypot(3, 4)")).toBe(5);
    expect(f("[1, 2, 3].toReversed()")).toEqual([3, 2, 1]);
    expect(f("'  a '.trimStart() + '|' + ' a  '.trimEnd() + '|'")).toBe("a | a|");
    expect(f("'a'.toString() + (5).toString()")).toBe("a5");
  });

  test("Math, Number, String", () => {
    expect(f("Math.ceil(9 / 8)")).toBe(2);
    expect(f("Math.round(2.5) + Math.floor(2.5) + Math.abs(-1)")).toBe(6);
    expect(f("Math.min(3, 1, 2) + Math.pow(2, 3) + Math.sqrt(9)")).toBe(12);
    expect(f("Math.PI > 3 && Math.E < 3")).toBe(true);
    expect(f("(1.005).toFixed(2) + (2).toFixed()")).toBe("1.002");
    expect(f("Number('12') + parseInt('7', 10) + parseFloat('0.5')")).toBe(19.5);
    expect(f("String(5) + Number.isInteger(5) + Array.isArray([])")).toBe("5truetrue");
    expect(f("[1, 2].map(String)")).toEqual(["1", "2"]);
    expect(f("[0, 1, ''].filter(Boolean)")).toEqual([1]);
  });

  test("functions close over their names, and can be called on the spot", () => {
    expect(f("((a) => (b) => a + b)(1)(2)")).toBe(3);
    expect(f("((a, b) => a * b)(6, 7)")).toBe(42);
    expect(f("(() => 5)()")).toBe(5);
  });
});

describe("every built-in, called once", () => {
  test("lists", () => {
    expect(f("[1, 2, 3].find((x) => x > 1)")).toBe(2);
    expect(f("[1, 2, 3].findIndex((x) => x > 1)")).toBe(1);
    expect(f("[1, 2, 3].some((x) => x > 2)")).toBe(true);
    expect(f("[1, 2, 3].every((x) => x > 0)")).toBe(true);
    expect(f("[1, 2].flatMap((x) => [x, x * 10])")).toEqual([1, 10, 2, 20]);
    expect(f("[1, 2].flatMap((x) => x)")).toEqual([1, 2]);
    expect(f("[1, 2, 3].reduce((a, b) => a + b)")).toBe(6);
    expect(f("[[1], [2]].includes([2])")).toBe(true);
    expect(f("[[1], [2]].indexOf([2])")).toBe(1);
    expect(f("[1, 2, 3].toReversed()")).toEqual([3, 2, 1]);
    expect(f("[1, 3, 2].sort((a, b) => b - a)")).toEqual([3, 2, 1]);
    expect(f("[1, 3, 2].toSorted((a, b) => b - a)")).toEqual([3, 2, 1]);
    expect(f("[1, 3, 2].toSorted()")).toEqual([1, 2, 3]);
  });

  test("text and numbers", () => {
    expect(f("'a-b-a'.replace('a', 'x')")).toBe("x-b-a");
    expect(f("'a-b-a'.replaceAll('a', 'x')")).toBe("x-b-x");
    expect(f("' a '.trimStart() + '|' + ' a '.trimEnd()")).toBe("a | a");
    expect(f("'a'.concat(1, true)")).toBe("a1true");
    expect(f("'a'.toString() + (12).toString()")).toBe("a12");
    expect(f("'abc'.indexOf('c')")).toBe(2);
    expect(f("(1.005).toFixed(1)")).toBe("1.0");
  });

  test("Math, Object, and the rest", () => {
    expect(
      f("[Math.abs(-1), Math.ceil(1.2), Math.floor(1.8), Math.round(1.5), Math.trunc(-1.5), Math.sign(-3)]"),
    ).toEqual([1, 2, 1, 2, -1, -1]);
    expect(
      f("[Math.sqrt(9), Math.cbrt(27), Math.pow(2, 3), Math.min(1, 2), Math.max(1, 2), Math.hypot(3, 4)]"),
    ).toEqual([3, 3, 8, 1, 2, 5]);
    expect(
      f(
        "[Math.log(Math.E), Math.log2(8), Math.log10(100), Math.exp(0), Math.sin(0), Math.cos(0), Math.tan(0), Math.atan(0), Math.atan2(0, 1)]",
      ),
    ).toEqual([1, 3, 2, 1, 0, 1, 0, 0, 0]);
    expect(f("Object.entries({ a: 1 })")).toEqual([["a", 1]]);
    expect(f("Object.assign({ a: 1 }, null, { b: 2 })")).toEqual({ a: 1, b: 2 });
    expect(f("[Array.isArray([]), Array.isArray(1), Number.isInteger(2), Number.isInteger(2.5)]")).toEqual([
      true,
      false,
      true,
      false,
    ]);
    expect(f("[Number('2'), String(2), Boolean(0), parseInt('ff', 16), parseFloat('1.5')]")).toEqual([
      2,
      "2",
      false,
      255,
      1.5,
    ]);
    for (const name of ["Math", "Object", "Array"]) expect(fails(name + "()")).toBe(name + " is not a function");
  });
});

describe("references are found without running anything", () => {
  test("their place, as written", () => {
    expect(refs("{/a/b} + {./c} * {../d}")).toEqual([
      { ref: "/a/b", start: 0, end: 6 },
      { ref: "./c", start: 9, end: 14 },
      { ref: "../d", start: 17, end: 23 },
    ]);
  });

  test("{~/x} counts only for a person", () => {
    expect(refs("{~/x}")).toEqual([]);
    expect(refs("{~/x}", true)).toEqual([{ ref: "~/x", start: 0, end: 5 }]);
  });

  test("not inside text, and not an object's braces", () => {
    expect(refs("\"{/a}\" + '{/b}' + { a: 1 }")).toEqual([]);
    expect(f('"{/a}"', { "/a": 1 })).toBe("{/a}");
  });

  test("a formula that doesn't parse still says what it refers to", () => {
    expect(refs("{/n} *").map((r) => r.ref)).toEqual(["/n"]);
  });
});

describe("a formula can be checked without running it", () => {
  /** The message check fails with, if it does. */
  const checked = (source: string) => {
    try {
      check(source);
    } catch (e) {
      expect(e).toBeInstanceOf(FormulaError);
      return (e as Error).message;
    }
    return undefined;
  };

  test("what can't be parsed fails with the message a run would give", () => {
    for (const source of [
      "1 +",
      "1 2",
      "'open",
      "1 # 2",
      "(k =>",
      "{/n} *",
      "await 1",
      "x => { return 1 }",
      "([a = 1]) => a",
      "(a, a) => a",
      "1+".repeat(MAX_SOURCE) + "1",
    ]) {
      const message = checked(source);
      expect(message, source.slice(0, 40)).toBeString();
      expect(message).toBe(fails(source));
    }
  });

  test("what parses is fine, however it fails when it runs", () => {
    for (const source of [
      "1 + 2",
      "{/a}.map((x) => x)",
      "error('boom')",
      "1 / 0",
      "nope + 1",
      "{/x}.a",
      "[1].map(2)",
      "'x'.repeat(2000000)",
      "(x) => x",
      "([a]) => a",
      "process.cwd()",
      "{/b}.map((a) => {/b}.map((b) => {/b}.map((c) => a + b + c)))",
    ]) {
      expect(checked(source), source).toBeUndefined();
    }
  });

  test("and it says so again, and the same, and doesn't disturb what runs", () => {
    expect(checked("1 +")).toBe(checked("1 +"));
    expect(checked("1 +")).toBe(fails("1 +"));
    expect(f("1 + 2")).toBe(3);
    expect(checked("1 + 2")).toBeUndefined();
    expect(checked("1 + 2")).toBeUndefined();
  });
});

describe("a formula gives JSON, or fails and says why", () => {
  test("mistakes are errors, with a reason", () => {
    expect(fails("1 +")).toBe("syntax error: unexpected end of formula");
    expect(fails("(1")).toBe("syntax error: expected ) but found end of formula");
    expect(fails("1 2")).toMatch(/syntax/);
    expect(fails("'open")).toMatch(/unterminated/);
    expect(fails("1 # 2")).toMatch(/unexpected/);
    expect(fails("{/a} = 1")).toBe('syntax error: unexpected "=" (there is no assignment: to compare, use ===)');
    expect(fails("x += 1")).toMatch(/there is no assignment/);
    expect(fails("nope + 1")).toMatch(/nope is not defined/);
    expect(fails("1 + null")).toMatch(/can't/);
    expect(fails("'a' - 1")).toMatch(/expected a number/);
    expect(fails("1 < 'a'")).toMatch(/can't compare/);
    expect(fails("[1].map(2)")).toMatch(/not a function/);
    expect(fails("[1].nope()")).toMatch(/no \.nope\(\)/);
    expect(fails("error('too many')")).toBe("too many");
  });

  test("a number that isn't finite is an error, not NaN or Infinity", () => {
    expect(fails("1 / 0")).toMatch(/finite/);
    expect(fails("0 / 0")).toMatch(/finite/);
    expect(fails("Math.max()")).toMatch(/finite/);
    expect(fails("Number('abc')")).toMatch(/finite/);
    expect(fails("2 ** 10000")).toMatch(/finite/);
  });

  test("no value is fine: it means there is nothing there", () => {
    expect(f("{/x}")).toBeUndefined();
    expect(f("undefined")).toBeUndefined();
    expect(f("{ a: {/x}, b: 1 }")).toEqual({ b: 1 });
  });

  test("but not in the middle of a list, which JSON can't hold", () => {
    expect(fails("[1, {/x}]")).toMatch(/no value at \[1\]/);
    expect(f("[1, {/x} ?? null]")).toEqual([1, null]);
  });

  test("a function is not a value", () => {
    expect(fails("(x) => x")).toMatch(/function/);
    expect(fails("{ f: (x) => x }")).toMatch(/function/);
    expect(fails("Math")).toMatch(/function/);
  });

  test("what it was given comes back as it was", () => {
    const list = Object.freeze(["a"]);
    expect(f("{/x}", { "/x": list })).toBe(list);
  });

  test("the same formula on the same values gives the same result", () => {
    const values = { "/xs": [3, 1, 2] };
    expect(f("{/xs}.sort().join('-')", values)).toBe(f("{/xs}.sort().join('-')", values));
  });
});

describe("a formula can't reach outside itself", () => {
  test("nothing of the host is there to name", () => {
    for (const source of [
      "process.cwd()",
      "process.env",
      "globalThis",
      "global",
      "window",
      "self",
      "require('fs')",
      "module",
      "Bun",
      "fetch('http://example.com')",
      "setTimeout(() => 1, 0)",
      "eval('1')",
      "Function('return 1')()",
      "Reflect",
      "Proxy",
      "Symbol",
      "JSON.stringify({})",
      "Date.now()",
      "Math.random()",
      "console.log(1)",
    ]) {
      expect(() => f(source), source).toThrow(FormulaError);
    }
  });

  test("and there is no syntax to get it", () => {
    for (const source of [
      "this",
      "new Object()",
      "function () { return 1 }",
      "class A {}",
      "async () => 1",
      "await 1",
      "yield 1",
      "throw 1",
      "let x = 1",
      "const x = 1",
      "var x",
      "import('fs')",
      "x = 1",
      "x += 1",
      "delete x.y",
      "void 0",
      "if (1) 2",
      "`template ${1}`",
      "/regex/",
      "a, b",
      "x => { return 1 }",
      "1; 2",
      "// note\n1",
    ]) {
      expect(() => f(source), source).toThrow(FormulaError);
    }
  });

  test("a value has no way to its prototype, its constructor, or the Function inside it", () => {
    const o = { a: 1 };
    for (const source of [
      "[].constructor.constructor('return process')()",
      "''.constructor.constructor('return process')()",
      "({}).constructor.constructor('return process')()",
      "({}).__proto__.constructor",
      "({})['__proto__']['constructor']('x')",
      "((x) => x).constructor('return process')()",
      "[].map.constructor('return process')()",
      "[].map.call([], 1)",
      "'a'.toString.call(1)",
      "Object.getPrototypeOf({})",
      "Object.defineProperty({}, 'x', {})",
      "Object.constructor('return process')()",
      "Math.constructor('return process')()",
      "{/o}.constructor('return process')()",
      "[].constructor()", // a method must be one the language has, not one every object has
      "''.hasOwnProperty('a')",
      "[1].valueOf()",
      "'a'.toLocaleString()",
      "(5).constructor()",
      "[].__defineGetter__('x', 1)",
    ]) {
      expect(() => f(source, { "/o": o }), source).toThrow(FormulaError);
    }
    expect(
      f("[[].constructor ?? null, ''.constructor ?? null, ({}).__proto__ ?? null, {}.constructor ?? null]"),
    ).toEqual([null, null, null, null]);
  });

  test("a key called __proto__ is only data", () => {
    const made = f("{ '__proto__': { polluted: 1 }, a: 1 }") as Record<string, unknown>;
    expect(Object.getPrototypeOf(made)).toBe(Object.prototype);
    expect(Object.hasOwn(made, "__proto__")).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(f("Object.fromEntries([['__proto__', { polluted: 1 }]])")).not.toHaveProperty("polluted");
    expect(f("{ ...{/o} }", { "/o": JSON.parse('{"__proto__": {"polluted": 1}}') })).not.toHaveProperty("polluted");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  test("nothing it does can be seen from outside", () => {
    const before = Object.getOwnPropertyNames(Object.prototype).sort();
    for (const source of ["{ ...{/o}, x: 1 }", "{/xs}.sort()", "[...{/xs}, 4]"])
      f(source, { "/o": { a: 1 }, "/xs": [2, 1] });
    expect(Object.getOwnPropertyNames(Object.prototype).sort()).toEqual(before);
    expect((globalThis as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("a formula leaves nothing behind for the next", () => {
  test("a parse that fails part way doesn't affect the next", () => {
    fails("(".repeat(4000) + "1" + ")".repeat(4000)); // stops at the nesting limit, deep inside the parser
    fails("'unterminated");
    fails("1 +");
    expect(f("1 + 2")).toBe(3);
    expect(f("[[[1]]]")).toEqual([[[1]]]);
    fails("{ a: (x) => x }.a"); // a function result is an error, and must not poison what follows
    expect(f("'ok'")).toBe("ok");
  });

  test("the same formula gives the same answer, whatever ran in between", () => {
    const values = { "/xs": [3, 1, 2] };
    const first = f("{/xs}.sort().join('-') + 1.5e2 + .5", values);
    for (const between of [
      "1 +",
      "'x",
      "{/xs}.map((n) => n * 2)",
      "(".repeat(300),
      "[1, 2, 3].reduce((a, b) => a + b)",
    ]) {
      try {
        f(between, values);
      } catch {}
      expect(f("{/xs}.sort().join('-') + 1.5e2 + .5", values)).toBe(first);
    }
  });

  test("tokens and references are per call: scanning one formula tells nothing of the next", () => {
    expect(refs("{/a} + 1.5")).toEqual([{ ref: "/a", start: 0, end: 4 }]);
    expect(refs("{/b}")).toEqual([{ ref: "/b", start: 0, end: 4 }]);
    expect(refs("'{/c}' + 2")).toEqual([]);
    expect(refs("{/a} + 1.5")).toEqual([{ ref: "/a", start: 0, end: 4 }]);
  });

  test("a formula run from inside another gets its own state", () => {
    const inner = () => run("[1, 2, 3].map((n) => n * 2).length", () => undefined);
    expect(run("{/x} + {/y}", (ref) => (ref === "/x" ? inner() : run("10 + 1", () => undefined)))).toBe(3 + 11);
  });
});

describe("a formula can't run away", () => {
  test("calling itself without end stops", () => {
    expect(fails("((f) => f(f))((f) => f(f))")).toMatch(/calls itself too deeply/);
  });

  test("a lot of work stops", () => {
    const big = Array.from({ length: 200 }, (_, i) => i);
    expect(fails("{/b}.map((a) => {/b}.map((b) => {/b}.map((c) => a + b + c)))", { "/b": big })).toMatch(
      /too much work/,
    );
    expect(f("{/b}.map((a) => {/b}.map((b) => a + b)).length", { "/b": big })).toBe(200);
  });

  test("something too big to make stops", () => {
    expect(fails("'x'.repeat(2000000)")).toMatch(/too big/);
    expect(fails("'x'.repeat(1000).repeat(1000).repeat(1000)")).toMatch(/too big/);
    expect(fails("'x'.padStart(1000000000)")).toMatch(/too big/);
    expect(fails("'x'.repeat(-1)")).toMatch(/not be negative|negative/);
  });

  test("a formula has a length limit", () => {
    expect(fails("1+".repeat(MAX_SOURCE) + "1")).toMatch(/at most/);
  });

  test("what the host's lookup throws fails the formula, with its own message", () => {
    const throwing = (thrown: unknown) => () =>
      run("{/a} + 1", () => {
        throw thrown;
      });
    expect(throwing(new TypeError("the lookup broke"))).toThrow(new FormulaError("the lookup broke"));
    expect(throwing("a plain string")).toThrow(new FormulaError("a plain string"));
    expect(throwing(new RangeError("out of the host's range"))).toThrow(new FormulaError("out of the host's range"));
  });

  test("running out of stack is nested too deeply, not a crash", () => {
    const deeper = (): Json => [deeper()]; // not a tail call, which JavaScriptCore would loop forever
    expect(() => run("{/a}", deeper)).toThrow(new FormulaError("that formula is nested too deeply"));
  });

  test("deep nesting is an error, not a crash", () => {
    expect(fails("(".repeat(4000) + "1" + ")".repeat(4000))).toMatch(/too deeply/);
    expect(fails("[".repeat(4000) + "]".repeat(4000))).toMatch(/too deeply/);
    let outcome: unknown;
    try {
      outcome = f("1" + "+1".repeat(4000));
    } catch (e) {
      outcome = e;
    }
    expect(outcome === 4001 || outcome instanceof FormulaError).toBe(true);
  });
});

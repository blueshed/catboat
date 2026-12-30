// A 0.3.x assembly's styles and scripts, brought to 0.4 (`upgrade.ts`). In 0.3.x a field of a thing was an attribute of its own
// name, and in 0.4 it is `data-<field>`, so what reads one is rewritten. That is done only where it is plain that a field is
// meant, and not one of HTML's own attributes. Where it isn't plain, or where a script calls what 0.4 doesn't have, the file
// is left as it was, and the reasons are answered (`issues`).
import { scriptReader } from "../trials/check-files.ts";

type CarriedCode = { code: string; issues: string[] };

/** HTML's own attributes, which a style or a script may mean by a field's name. */
const HTML_ATTRIBUTES = new Set(
  (
    "disabled hidden open checked selected readonly required value name type role title id class style href src alt " +
    "part slot tabindex placeholder for action method key"
  ).split(" "),
);

const isHtmlAttribute = (field: string) => HTML_ATTRIBUTES.has(field.toLowerCase());
const attributeOf = (field: string) => `data-${field.toLowerCase()}`;

/** Code without its comments. A string is kept whole, whatever is in it. */
const uncommentedStyle = (code: string) =>
  code.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\/\*.*?(?:\*\/|$)/gs, (_, string?: string) => string ?? " ");
const uncommentedScript = (code: string) =>
  code.replace(
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\/\*.*?(?:\*\/|$)|\/\/[^\r\n\u2028\u2029]*/gs,
    (_, string?: string) => string ?? " ",
  );

const LIGHTSAIL = "uses retired lightsail name — update to catboat before upgrading";

/** A selector for a field is rewritten where it says whose attribute it is, an element's of the app's or its `:host`'s. */
export function carryStyle(code: string, fields: Set<string>): CarriedCode {
  const issues = /\blightsail\b/i.test(uncommentedStyle(code)) ? [LIGHTSAIL] : [];
  let next = code;
  for (const field of fields) {
    next = next.replaceAll(
      new RegExp(`((?:[a-z][a-z0-9]*-[a-z0-9-]*|:host\\()\\s*\\[)${field}(\\s*[\\]~=|^$*])`, "g"),
      `$1${attributeOf(field)}$2`,
    );
    if (!isHtmlAttribute(field) && new RegExp(`\\[${field}\\s*[\\]~=|^$*]`).test(uncommentedStyle(next)))
      issues.push(`ambiguous CSS attribute selector [${field}] — update to [${attributeOf(field)}] before upgrading`);
  }
  return { code: next, issues };
}

/** What a script may call that 0.4 doesn't have, and what to write now. */
const RETIRED_CALLS: [RegExp, string][] = [
  [/\blightsail\b/i, LIGHTSAIL],
  [/\.(?:names|named)\s*\(/, "uses retired Thing.names()/named() — update to setName()/nameOf() before upgrading"],
  [
    /\.edits\s*\((?!\s*\{)/,
    "uses positional Thing.edits() — update to edits({ field, name, read, shown }) before upgrading",
  ],
];

/** Whether a script calls `route(places, home, …)`. It takes one object now, which has `places` among its names. */
const hasPositionalRoute = (code: string) =>
  [...code.matchAll(/(?<![.\w$]|\bfunction\s+)route\s*\(\s*/g)].some(({ index, 0: call }) => {
    const start = index + call.length;
    return code[start] !== "{" || !/\bplaces\s*(?:[:,]|$)/.test(namesIn(code, start));
  });

/** The code of an object's own names, from its `{` at `start`, without what is inside its values' brackets. */
function namesIn(code: string, start: number) {
  let depth = 0;
  let names = "";
  for (let at = start; at < code.length; at++) {
    const char = code[at]!;
    if ("{[(".includes(char)) depth++;
    else if ("}])".includes(char)) depth--;
    else if (depth === 1) names += char;
    if (!depth) break;
  }
  return names;
}

/** What is wrong with a script that can't be rewritten safely. */
function scriptIssues(code: string, fields: Set<string>) {
  const issues = RETIRED_CALLS.filter(([call]) => call.test(code)).map(([, why]) => why);
  if (hasPositionalRoute(code))
    issues.push("uses positional route() — update to route({ places, home, beside, opened }) before upgrading");
  for (const field of fields) {
    if (new RegExp(`\\b(?:querySelector(?:All)?|closest|matches)\\s*\\([^)]*\\[${field}\\s*[\\]~=|^$*]`).test(code))
      issues.push(`reads field [${field}] in DOM selector — update to [${attributeOf(field)}] before upgrading`);
    if (
      !isHtmlAttribute(field) &&
      new RegExp(`(?<!\\bthis)\\.(?:getAttribute|hasAttribute)\\(\\s*(["'])${field}\\1\\s*\\)`).test(code)
    )
      issues.push(`reads field "${field}" on non-this element — update to "${attributeOf(field)}" before upgrading`);
  }
  return issues;
}

/** A field that a script reads of its own element is read as `data-<field>`. `typed`, which 0.4 doesn't have, is written in the
 * script, and the global `catboat` is imported. */
export function carryScript(code: string, fields: Set<string>): CarriedCode {
  const withoutComments = uncommentedScript(code);
  const issues = scriptIssues(withoutComments, fields);
  if (issues.length) return { code, issues };

  const typed = withoutTyped(code);
  let body = typed.names.length ? [typed.code.trimEnd(), ...typed.names.map(typedFunction)].join("\n") : typed.code;
  for (const field of fields)
    body = body.replaceAll(
      new RegExp(`(\\bthis\\.(?:getAttribute|hasAttribute)\\(\\s*)(["'])${field}\\2(\\s*\\))`, "g"),
      `$1$2${attributeOf(field)}$2$3`,
    );
  const next = [
    ...(typed.names.length ? [`import { sent as _catboat_sent } from "catboat/thing";`] : []),
    ...(usesGlobalCatboat(withoutComments) ? GLOBAL_CATBOAT : []),
    body,
  ].join("\n");
  try {
    if (next !== code) scriptReader.transformSync(next);
  } catch (e) {
    return { code, issues: [`carried module failed syntax validation: ${(e as Error).message}`] };
  }
  return { code: next, issues };
}

/** Take `typed` out of what a script imports from `catboat/thing`, and answer the names it had there. */
function withoutTyped(code: string) {
  const names = new Set<string>();
  const next = code.replace(
    /^[ \t]*import\s*\{([^}]*)\}\s*from\s*["']catboat\/thing["'];?[ \t]*\n?/gm,
    (all, list: string) => {
      if (!/\btyped\b/.test(list)) return all;
      const kept = list.split(",").filter((name) => {
        const typed = /^\s*typed(?:\s+as\s+(\w+))?\s*$/.exec(name);
        if (typed) names.add(typed[1] ?? "typed");
        return !typed && name.trim();
      });
      return kept.length ? `import { ${kept.map((name) => name.trim()).join(", ")} } from "catboat/thing";\n` : "";
    },
  );
  return { code: next, names: [...names] };
}

/** `typed`, as 0.3.x had it: Enter in a field writes what is there. */
const typedFunction = (name: string) =>
  `\nfunction ${name}(field, write) {\n` +
  `  field.addEventListener("keydown", (e) => {\n` +
  `    if (e.key !== "Enter" || e.isComposing) return;\n` +
  `    const words = field.value.trim();\n` +
  `    if (words) void _catboat_sent(write(words), field);\n` +
  `  });\n` +
  `}\n`;

/** The global `catboat` of 0.3.x, made of what replaced it. */
const GLOBAL_CATBOAT = [
  `import * as _ct from "catboat/thing";`,
  `import * as _cr from "catboat/route";`,
  `import * as _cs from "catboat/said";`,
  `import * as _cq from "catboat/qr";`,
  `const catboat = { ..._ct, ..._cr, ..._cs, ..._cq };`,
];

/** Whether a script uses the global `catboat`, and has nothing of its own by that name. */
function usesGlobalCatboat(code: string) {
  const hasOwn =
    /\b(?:const|let|var|function|class)\s+catboat\b|\bimport\s+(?:catboat\b|\*\s+as\s+catboat\b|\{[^}]*\bas\s+catboat\b)/;
  return !hasOwn.test(code) && /\bcatboat\b/.test(code.replace(/["']catboat\/[^"']*["']/g, ""));
}

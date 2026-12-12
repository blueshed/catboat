// A web component's script (`an-item.js`), read as a module is: what it imports, from catboat and from the web
// components beside it, by name (`import { Fields } from "./fields.js"`), and what it exports, for the scripts
// that import it. What it says otherwise is run as it is. The page runs it (`catboat/code`) once those it
// imports from have run; the store tries it (`catboat/assemblies`) before an assembly is approved.

/** A script, read: the scripts it imports from (by name, in order), each name it is given (`from`, the name there,
 * and its own name here), the names it exports, and its body: a function's, given `catboat` and those names,
 * answering its exports. */
export type Script = {
  from: string[];
  given: { from: string; name: string; as: string }[];
  exports: string[];
  body: string;
};

const NAME = /^[A-Za-z_$][\w$]*$/;

/** An import, as a web component's script says it (`import { a, b as c } from "catboat/thing";`, or
 * `import "./a-list.js";`): its names, and where from. It may be said over many lines (`import {\n  a,\n} from
 * "./c.js";`), and a word after it (`// needed`) is no part of it. */
export const IMPORT = /^[ \t]*import\s*(?:\{([^}]*)\}\s*from\s*)?["']([^"']+)["'];?[ \t]*(?:\/\/[^\n]*)?$/gm;

/** `a`, `a as b`: a name, and the name it has on the other side. */
function pairs(list: string) {
  return list
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const [a, b = a] = p.split(/\s+as\s+/) as [string, string?];
      if (!NAME.test(a) || !NAME.test(b)) throw new Error(`a name can't be ${p}`);
      return [a, b] as const;
    });
}

/** Code written by catboat's first name, lightsail (before 0.2.0), as it reads now: `<lightsail-doc>` is
 * `<catboat-doc>`, and `lightsail/thing` `catboat/thing`. A store keeps what was approved as it was written; this
 * runs it. */
export function renamed(code: string) {
  return code.replaceAll("lightsail-doc", "catboat-doc").replace(/(["'])lightsail\//g, "$1catboat/");
}

/** Read a web component's script. An import is from `catboat/…` (what the page has in reach as `catboat`) or
 * from a script beside it (`./fields.js`); anything else is said. An export is a declaration's name, or `export { … }`. */
export function script(code: string): Script {
  const from: string[] = [];
  const given: Script["given"] = [];
  const reach: string[] = [];
  let body = renamed(code).replace(IMPORT, (_, list: string | undefined, at: string) => {
    const them = pairs(list ?? "");
    if (at.startsWith("catboat/")) reach.push(...them.map(([a, b]) => (a === b ? a : `${a}: ${b}`)));
    else if (/^\.\/[\w.-]+\.js$/.test(at)) {
      // a script imported for nothing but its having run is waited for too
      const there = at.slice(2);
      if (!from.includes(there)) from.push(there);
      for (const [name, as] of them) given.push({ from: there, name, as });
    } else
      throw new Error(`a web component imports from catboat/… or from a script beside it, as ./fields.js: not ${at}`);
    return "";
  });
  const exports: string[] = [];
  const named: string[] = [];
  body = body
    .replace(
      /^([ \t]*)export\s+((?:async\s+)?(?:function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*))/gm,
      (_, space: string, declared: string, name: string) => {
        exports.push(name);
        named.push(name);
        return space + declared;
      },
    )
    .replace(/^[ \t]*export\s*\{([^}]*)\};?[ \t]*$/gm, (_, list: string) => {
      for (const [a, b] of pairs(list)) {
        exports.push(a === b ? a : `${b}: ${a}`);
        named.push(b);
      }
      return "";
    });
  const left = body.match(/^[ \t]*(import|export)\b.*$/m);
  if (left) throw new Error(`a web component ${left[1]}s by name, as \`${left[1]} { … }\`: not ${left[0].trim()}`);
  // and one that says the old name itself has it, as the same
  const old = /\blightsail\b/.test(body) ? `const lightsail = catboat;\n` : "";
  const head = old + (reach.length ? `const { ${reach.join(", ")} } = catboat;\n` : "");
  return { from, given, exports: named, body: `${head}${body}\nreturn { ${exports.join(", ")} };` };
}

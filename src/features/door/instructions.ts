// What an agent is told of an app (`read_instructions`): how the door is used, then the app's own words, and references read
// by their names.
import type { Catboat } from "../../runtime/loop.ts";
import type { Who } from "../../store/store.ts";
import compute from "../compute/compute.md" with { type: "text" };
import skill from "./door.md" with { type: "text" };

/** What a server tells every agent: words, said in `read_instructions`'s first answer; or words and references, each
 * read by its name (blank's `query`), listed there by its first `#` heading. */
export type Instructions = string | { instructions: string; named: Record<string, string> };

/** What an app says it tells its agents: nothing of its own (`true`), words, or a function that gives them, told whether
 * the app keeps compute. */
export type Briefing = true | Instructions | ((compute: boolean) => Instructions);

/** What an app tells its agents, with how a member's compute is used where it keeps any. */
export function briefing(told: Briefing, keeps: boolean): Instructions {
  const words = told === true ? "" : typeof told === "function" ? told(keeps) : told;
  if (!keeps) return words;
  const { instructions, named } = typeof words === "string" ? { instructions: words, named: {} } : words;
  return { instructions, named: { ...named, compute } };
}

/** What answers `read_instructions`: all of it, or the reference of a name. */
export function reading(words: string, named: Record<string, string>) {
  const references = new Map(
    Object.entries(named).map(([name, text]) => {
      const about = /^# (.+)$/m.exec(text)?.[1];
      if (!about) throw new Error(`a reference is listed by its # heading, and ${name} has none`);
      return [name, { about, text }];
    }),
  );

  return async function read(on: Catboat, me: Who, name: unknown) {
    // some agents say what they leave out, as null or ""
    if (name != null && name !== "") {
      if (typeof name !== "string") throw new Error("read_instructions takes a name as its list says it, in words");
      const found = references.get(name);
      if (found) return found.text;
      throw new Error(
        `no instructions called ${name}: read_instructions names ${[...references.keys()].join(", ") || "none"}; without a name it says how this app works`,
      );
    }
    const index = [...references].map(([n, { about }]) => `- \`${n}\`: ${about}`);
    const wordsOf = (await on.hasAssembliesForAsync(me))
      ? (await on.readAsync(me, "code"))
          .filter((t) => t.kind === "a-word")
          .map((t) => (t.fields as { code?: string } | null)?.code?.trim())
      : [];
    const told = [
      ...(await on.readAsync(me, "instructions")).map((t) => (t.fields as { text?: string } | null)?.text),
      ...wordsOf,
      words,
      index.length &&
        `Each of these is read by its name (\`read_instructions\` with \`{"name": "…"}\`):\n\n${index.join("\n")}`,
    ]
      .filter(Boolean)
      .join("\n\n");
    // what begins with a heading of its own needs none put before it
    return told ? `${skill}\n${told.startsWith("## ") ? "" : "## This app\n\n"}${told}\n` : skill;
  };
}

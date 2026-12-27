// What an agent at the door is told of assemblies: what one is, then each reference by its name. They are the words the
// repository's skills hold, without what only the repository has.
import elements from "../../.claude/skills/catboat/reference/elements.md" with { type: "text" };
import page from "../../.claude/skills/catboat/reference/page-and-routes.md" with { type: "text" };
import patterns from "../../.claude/skills/catboat/reference/patterns.md" with { type: "text" };
import query from "../../.claude/skills/catboat/reference/query.md" with { type: "text" };
import writes from "../../.claude/skills/catboat/reference/writes-and-rules.md" with { type: "text" };
import modelling from "../../.claude/skills/modelling-catboat/SKILL.md" with { type: "text" };
import needs from "../features/compute/needs/needs.md" with { type: "text" };
import type { Instructions } from "../features/door/mcp.ts";
import assembly from "./assemblies.md" with { type: "text" };

/** A reference as the door says it: an agent there has no file to follow and no page to scroll, so a skill's opening
 * frontmatter, its contents, and a paragraph that says where it is shown in catboat's repository are left out, and
 * each link outside code blocks/spans is its words alone. One written in another shape is an error at once, not words that
 * lead nowhere. */
export function served(reference: string, name = "reference"): string {
  const cleaned = reference
    .replaceAll("\r\n", "\n")
    .replace(/^---\n[\s\S]*?\n---\n+/, "")
    .replace(/^## Contents\n+(?:[ \t]*- \[.*\n+)+/m, "")
    .replace(/^In catboat's repository, [\s\S]*?(?:\n\n|(?![\s\S]))/gm, "")
    .replace(/^\n+/, "")
    .replace(/\n{3,}/g, "\n\n");
  const out = cleaned
    .split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g)
    .map((part, i) => {
      if (i % 2 === 1) return part;
      const stripped = part.replace(
        /(`[^`\n]+`)|!?\[((?:[^\]\n`]|`[^`\n]+`)+)\]\((?:[^()\s]|\([^()\s]*\))+\)/g,
        (_m, code: string | undefined, label: string | undefined) => code ?? label!,
      );
      if (/\[[^\]\n]+\]\(/.test(stripped.replace(/`[^`\n]+`/g, "")))
        throw new Error(`${name}: unstripped markdown link`);
      return stripped;
    })
    .join("");
  if (out.trimStart().startsWith("---")) throw new Error(`${name}: unclosed frontmatter`);
  if (/^## Contents\b/m.test(out)) throw new Error(`${name}: unstripped ## Contents`);
  if (/^In catboat's repository\b/m.test(out)) throw new Error(`${name}: unstripped repository paragraph`);
  return out;
}
/** What an agent is told of assemblies: what one is, then each reference by its name: how an app or a change is
 * modelled, and how each part of one is written, from the `catboat` and `modelling-catboat` skills, the same words an
 * app built in a repo reads. */
export const words = {
  instructions: served(assembly, "assemblies.md"),
  named: Object.fromEntries(
    Object.entries({ modelling, query, writes, elements, page, patterns, needs }).map(([name, text]) => [
      name,
      served(text, name),
    ]),
  ),
} satisfies Instructions;
const NO_COMPUTE = `## Compute is off here

This app keeps no cells. There are no docs called \`cells\`, \`credentials\` or \`needs\`, and a \`.needs.json\`, or a script that
imports \`catboat/the-cell\`, is refused. Keep what a member sets in a table, and what is worked out from it in a view.`;

/** What an agent is told (`words`) by an app that keeps compute, or keeps none. */
export function told(words: Exclude<Instructions, string>, compute: boolean): Instructions {
  if (compute) return words;
  const { needs: _, ...named } = words.named;
  return { instructions: `${words.instructions}\n\n${NO_COMPUTE}`, named };
}

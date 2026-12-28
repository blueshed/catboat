// Puts docs into a page's HTML before it is sent, so that they are there at once, with no script run. The browser draws a thing in
// the same way (`attrs.ts`). (`docs/spec.md`, runtime 4.)
import type { Thing } from "../read/json.ts";
import type { Whole } from "../read/parts.ts";
import { attrs, element, split } from "./attrs.ts";

function html({ kind, key, fields }: Thing): string {
  if (!element(kind)) return "";
  const { own, inside } = split(fields);
  const attributes = attrs(key, own).map(([name, value]) => ` ${name}="${Bun.escapeHTML(value)}"`);
  return `<${kind}${attributes.join("")}>${inside.map(html).join("")}</${kind}>`;
}

/** A page with each `<catboat-doc>` filled in with what `read` answers for it, and given the attribute `mark`, if any. */
export const filled = (page: string, read: (doc: string) => Promise<Whole> | undefined, mark?: string) =>
  new HTMLRewriter()
    .on("catboat-doc", {
      async element(el) {
        if (mark) el.setAttribute(mark, "");
        const doc = await read(el.getAttribute("doc") ?? "");
        if (!doc) return;
        el.setAttribute("rev", doc.rev);
        el.setInnerContent(doc.top.map(html).join(""), { html: true });
      },
    })
    .transform(new Response(page))
    .text();

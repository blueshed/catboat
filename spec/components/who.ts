// Who's in, as the page has been told: a point is drawn with its sayer's colour and a mark for each of the
// others, so it asks here what a name's colour is, whether they're an agent, and whether they're me.
export type Who = { key: number; colour: string; agent: boolean; me: boolean };
export const members = new Map<string, Who>();
/** Who's in has changed: every point draws itself again. */
export const told = () => dispatchEvent(new Event("members"));

// Lucide's `check` (ISC licence), beside the example's `user` and `bot`
export { AGENT, icon, PERSON } from "../../example/components/thing.ts";
export const TICK = `<path d="M20 6 9 17l-5-5"/>`;
/** A part of a point takes a member's colour, one of the stylesheet's six (a row says its own by `colour`;
 * a part is inside a display, where the stylesheet's attribute rules don't reach). */
export const hue = (el: HTMLElement | SVGElement, colour?: string) =>
  el.style.setProperty("--hue", colour ? `var(--m${colour})` : "inherit");

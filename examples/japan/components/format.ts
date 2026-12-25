// What Japan's things share: how a stop is reached, or what it is, and how a time, a place and a deck are said.
import { dayLabel } from "../../days.ts";

export const MODES: Record<string, { label: string; color: string }> = {
  see: { label: "See", color: "#4f46e5" },
  bike: { label: "Bike", color: "#059669" },
  walk: { label: "Walk", color: "#0d9488" },
  ferry: { label: "Ferry", color: "#0284c7" },
  train: { label: "Train", color: "#475569" },
  eat: { label: "Eat", color: "#d97706" },
  stay: { label: "Stay", color: "#7c3aed" },
};

/** The route to a doc: `#/` and its name. */
export const to = (doc: string) => `#/${doc}`;

/** What there is to say, a dot between each. */
export const dotted = (...words: (string | null | undefined | false)[]) => words.filter(Boolean).join(" · ");

/** Whole minutes: `1h 30m`, `2h`, `45m`, or nothing for none. */
export function duration(mins: number) {
  const [h, m] = [Math.floor(mins / 60), mins % 60];
  return [h && `${h}h`, m && `${m}m`].filter(Boolean).join(" ");
}

/** When a stop is: `07:30–09:00`, or nothing where it has no time. */
export const times = ({ start, end }: DOMStringMap) => (start ? `${start}–${end}` : "");

/** A place on the map: `34.9671°N, 135.7727°E`. */
export function coords(lat: string | null, lng: string | null) {
  if (lat == null || lng == null) return "";
  const said = (at: number, [over, under]: string) => `${Math.abs(at).toFixed(4)}°${at < 0 ? under : over}`;
  return `${said(Number(lat), "NS")}, ${said(Number(lng), "EW")}`;
}

/** The day a deck is for, if it has one. */
export const deckDay = ({ day }: DOMStringMap) => (day ? dayLabel(day) : "");

/** What a deck comes to: `7 stops · 2 visited · 6h 30m · ~5 km · 1 option`. */
export function sums({ stops, visited, mins, km, options }: DOMStringMap) {
  const some = (n: string | undefined, word: string) => `${n} ${word}${n === "1" ? "" : "s"}`;
  return dotted(
    some(stops, "stop"),
    Number(visited) > 0 && `${visited} visited`,
    duration(Number(mins)),
    Number(km) > 0 && `~${km} km`,
    Number(options) > 0 && some(options, "option"),
  );
}

/** A number, as a form's field says it: none where it is empty. */
export const number = (words = "") => (words ? Number(words) : null);

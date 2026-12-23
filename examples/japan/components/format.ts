// Shared formatting helpers for Japan decks, timings, modes, and map coordinates.

export const MODES: Record<string, { label: string; color: string }> = {
  see: { label: "See", color: "#4f46e5" },
  bike: { label: "Bike", color: "#059669" },
  walk: { label: "Walk", color: "#0d9488" },
  ferry: { label: "Ferry", color: "#0284c7" },
  train: { label: "Train", color: "#475569" },
  eat: { label: "Eat", color: "#d97706" },
  stay: { label: "Stay", color: "#7c3aed" },
};

const DAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** Format whole minutes as "1h 30m", "2h", or "45m". */
export function duration(mins: string | number | null): string {
  const n = Number(mins);
  if (!n) return "";
  const h = Math.floor(n / 60);
  const m = n % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

/** Format an ISO date ("2026-11-14") as "Sat 14 Nov". */
export function dayLabel(iso: string | null): string {
  if (!iso) return "";
  return DAY.format(new Date(`${iso}T12:00:00Z`)).replace(",", "");
}

/** Format decimal coordinates as "34.9671°N, 135.7727°E". */
export function coords(lat: string | null, lng: string | null): string {
  if (lat == null || lng == null || lat === "" || lng === "") return "";
  const la = Number(lat);
  const ln = Number(lng);
  return `${Math.abs(la).toFixed(4)}°${la >= 0 ? "N" : "S"}, ${Math.abs(ln).toFixed(4)}°${ln >= 0 ? "E" : "W"}`;
}

/** Parse "HH:MM" into minutes since midnight (or null). */
export function minutesOf(hhmm: string | null): number | null {
  if (!hhmm || !/^\d\d:\d\d$/.test(hhmm)) return null;
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
}

/** Format minutes since midnight as `"HH:MM"`; the next one is `"00:00"`. */
export function hhmm(mins: number): string {
  return `${String(Math.floor(mins / 60) % 24).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
}

/** Route hash for a doc name. */
export const to = (doc: string) => `#/${doc}`;

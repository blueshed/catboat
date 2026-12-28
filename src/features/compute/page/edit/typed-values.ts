// Values as they are typed in a field, and read back.

/** A value as words: text as it is, nothing as nothing, and anything else as JSON. */
export const asWords = (value: unknown) =>
  typeof value === "string" ? value : value == null ? "" : (JSON.stringify(value) ?? "");

/** The number that is typed, written as JSON writes one, or nothing where that is no number. */
export function readNumber(typed: string): number | undefined {
  const text = typed.trim();
  const number = Number(text);
  return /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(text) && Number.isFinite(number) ? number : undefined;
}

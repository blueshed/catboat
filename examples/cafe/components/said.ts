const GBP = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
/** Whole pence formatted as pounds and pence. */
export const money = (pence: string | null) => GBP.format(Number(pence ?? 0) / 100);

/** What an order is called: the table or the name it was opened for, or its number. */
export const called = (label: string | null, key: string | null) => label || `Order #${key}`;

/** How an order stands, as front of house says it. */
export const STANDS: Record<string, string> = {
  open: "Open",
  in: "Rung in",
  fired: "Fired",
  up: "Up",
  run: "Run",
  paid: "Paid",
  void: "Void",
};

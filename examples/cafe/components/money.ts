const GBP = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
/** Whole pence formatted as pounds and pence. */
export const money = (pence: string | null) => GBP.format(Number(pence ?? 0) / 100);

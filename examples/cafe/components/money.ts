/** Whole pence formatted as pounds and pence. */
export const money = (pence: string | null) => `£${(Number(pence ?? 0) / 100).toFixed(2)}`;

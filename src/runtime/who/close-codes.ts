// What a page's socket is closed with. One shut out (4401) says why, and stays away; the others come back by themselves.
export const LEASE_LOST = [1001, "Store lease lost: reconnect."] as const;
export const NOT_ASKED = [1011, "The store couldn't be asked: come back."] as const;
export const OUT_OF_DATE = [4401, "This page is from before an update: load it again."] as const;

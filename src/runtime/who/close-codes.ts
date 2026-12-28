// What a page's websocket is closed with. After 4401 the page says why and stays closed. After any other it comes back.
export const LEASE_LOST = [1001, "Store lease lost: reconnect."] as const;
export const NOT_ASKED = [1011, "The store couldn't be asked: come back."] as const;
export const OUT_OF_DATE = [4401, "This page is from before an update: load it again."] as const;

// What carries a page's messages to the server and back: the browser's `WebSocket`, unless the page says another before its
// first doc asks for one. A page in Preview's frame does, as it reaches no server (`preview/frame-socket.ts`).

/** As much of a `WebSocket` as a page's docs use. */
export type Carrier = {
  readyState: number;
  onopen?: (() => void) | null;
  onmessage?: ((e: { data: string }) => void) | null;
  onclose?: ((e: { code: number; reason: string }) => void) | null;
  send(text: string): void;
};

/** A carrier's `readyState` once it is open, as a `WebSocket` says it. */
export const OPEN = 1;

let make = (address: string): Carrier => new WebSocket(address) as Carrier;

/** Say what makes the page's carrier, in place of a `WebSocket`. */
export const carriedBy = (by: () => Carrier) => void (make = by);

/** A new carrier, to this address where it is a `WebSocket`. */
export const carrier = (address: string) => make(address);

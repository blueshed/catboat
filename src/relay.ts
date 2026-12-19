// A socket that is the page holding this frame: what is sent is posted to it, and what it posts back is heard.
// Made the frame's `WebSocket` before any doc asks for one (`src/frame.ts`). Both directions bind to the frame's
// per-draw `data-draw` nonce so stale or navigated documents never cross-talk with a new preview (review 056, finding 7).

let opening = 0;

/** Total docs currently awaiting their initial `opened` acknowledgement across relayed sockets (review 056, finding 5). */
export const pendingOpens = () => opening;

type RelayIn = { draw?: string; said?: { opened?: unknown; pass?: string; [k: string]: unknown } };
type RelayOut = { open?: unknown; [k: string]: unknown };

/** A WebSocket, as far as a doc uses one, by way of the page this frame is in. */
export class Relay {
  static readonly OPEN = 1;
  readyState = 0;
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: () => void;

  constructor() {
    addEventListener("message", (e: MessageEvent<RelayIn | null | undefined>) => {
      const draw = document.documentElement.dataset.draw;
      if (e.source !== parent || e.data?.said == null || (draw && e.data.draw !== draw)) return;
      // a doc said whole is the relay's to count, not the doc's to hear: when none is still being
      // said, the frame is told (`opened`)
      if (e.data.said.opened) return void (--opening || dispatchEvent(new Event("opened")));
      // the pass this frame reads a file by: it has no cookie (`catboat-doc` puts it in a file's address)
      if (e.data.said.pass) return void (document.documentElement.dataset.pass = e.data.said.pass);
      this.onmessage?.({ data: JSON.stringify(e.data.said) });
    });
    // open at once, once whoever made it has said what to do when it is
    queueMicrotask(() => ((this.readyState = Relay.OPEN), this.onopen?.()));
  }
  send(text: string) {
    const say = JSON.parse(text) as RelayOut;
    if (typeof say.open === "string") opening++;
    const draw = document.documentElement.dataset.draw;
    parent.postMessage(draw ? { draw, say } : { say }, "*");
  }
}
globalThis.WebSocket = Relay as unknown as typeof WebSocket;

// A socket that is the page holding this frame: what is sent is posted to it, and what it posts back is heard.
// Made the frame's `WebSocket` before any document asks for one (`src/frame.ts`).

/** A WebSocket, as far as a document uses one, by way of the page this frame is in. */
export class Relay {
  static readonly OPEN = 1;
  readyState = 0;
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: () => void;

  constructor() {
    addEventListener("message", (e) => {
      if (e.source !== parent || e.data?.said == null) return;
      this.onmessage?.({ data: JSON.stringify(e.data.said) });
    });
    // open at once, once whoever made it has said what to do when it is
    queueMicrotask(() => ((this.readyState = Relay.OPEN), this.onopen?.()));
  }
  send(text: string) {
    parent.postMessage({ say: JSON.parse(text) }, "*");
  }
}
globalThis.WebSocket = Relay as unknown as typeof WebSocket;

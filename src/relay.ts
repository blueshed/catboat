// A socket that is the page holding this frame: what is sent is posted to it, and what it posts back is heard.
// Made the frame's `WebSocket` before any doc asks for one (`src/frame.ts`).

/** A WebSocket, as far as a doc uses one, by way of the page this frame is in. */
export class Relay {
  static readonly OPEN = 1;
  readyState = 0;
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: () => void;

  /** Docs asked for and not yet all said. */
  #opening = 0;
  constructor() {
    addEventListener("message", (e) => {
      if (e.source !== parent || e.data?.said == null) return;
      // a doc said whole is the relay's to count, not the doc's to hear: when none is still being
      // said, the frame is told (`opened`)
      if (e.data.said.opened) return void (--this.#opening || dispatchEvent(new Event("opened")));
      // the pass this frame reads a file by: it has no cookie (`lightsail-doc` puts it in a file's address)
      if (e.data.said.pass) return void (document.documentElement.dataset.pass = e.data.said.pass);
      this.onmessage?.({ data: JSON.stringify(e.data.said) });
    });
    // open at once, once whoever made it has said what to do when it is
    queueMicrotask(() => ((this.readyState = Relay.OPEN), this.onopen?.()));
  }
  send(text: string) {
    const say = JSON.parse(text);
    if (typeof say.open === "string") this.#opening++;
    parent.postMessage({ say }, "*");
  }
}
globalThis.WebSocket = Relay as unknown as typeof WebSocket;

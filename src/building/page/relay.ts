// A socket that is the page holding this frame: what is sent is posted to it, and what it posts back is heard.
// Made the frame's `WebSocket` before any doc asks for one (`src/building/page/frame.ts`). Each says which drawing of Preview it is of
// (`data-draw`), so nothing from an earlier one, or from a page this frame has gone on to, is taken for this one's.

const drawing = () => document.documentElement.dataset.draw;

let opening = 0;
/** How many docs have been asked for and not yet said whole. */
export const pendingOpens = () => opening;

type Heard = { draw?: string; said?: { opened?: unknown; pass?: string; [k: string]: unknown } };

/** A WebSocket, as far as a doc uses one, by way of the page this frame is in. */
class Relay {
  static readonly OPEN = 1;
  readyState = 0;
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: () => void;

  constructor() {
    addEventListener("message", (e: MessageEvent<Heard | null | undefined>) => {
      if (e.source !== parent || e.data?.said == null || e.data.draw !== drawing()) return;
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
    const say = JSON.parse(text) as { open?: unknown };
    if (typeof say.open === "string") opening++;
    parent.postMessage({ draw: drawing(), say }, "*");
  }
}
globalThis.WebSocket = Relay as unknown as typeof WebSocket;

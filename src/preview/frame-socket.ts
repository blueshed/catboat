// The `WebSocket` of a page in Preview's frame. The frame can't reach the server, so this sends to the page that holds it, which
// passes it on (`assemblies/an-assembly.ts`). It takes the place of the browser's own before any doc asks for a socket (`frame.ts`).
// Each message has the mark of the drawing it is of (`data-draw`), so that none from an earlier one is taken for this one's.

const drawing = () => document.documentElement.dataset.draw;

let opening = 0;
/** How many docs have been asked for, and have not yet come whole. */
export const pendingOpens = () => opening;

type FromHolder = { draw?: string; said?: { opened?: unknown; pass?: string; [field: string]: unknown } };

/** As much of a WebSocket as a doc uses. */
class FrameSocket {
  static readonly OPEN = 1;
  readyState = 0;
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: () => void;

  constructor() {
    addEventListener("message", (e: MessageEvent<FromHolder | null | undefined>) => {
      if (e.source !== parent || e.data?.said == null || e.data.draw !== drawing()) return;
      const { said } = e.data;
      if (said.opened) {
        // a doc has come whole. Once none is on its way, the frame says how the page runs
        opening--;
        if (opening === 0) dispatchEvent(new Event("opened"));
      } else if (said.pass) {
        // a frame has no cookie: this goes in the address of each file and script it asks for
        document.documentElement.dataset.pass = said.pass;
      } else this.onmessage?.({ data: JSON.stringify(said) });
    });
    // it is open at once, but whoever made it has first to set `onopen`
    queueMicrotask(() => {
      this.readyState = FrameSocket.OPEN;
      this.onopen?.();
    });
  }
  send(text: string) {
    const say = JSON.parse(text) as { open?: unknown };
    if (typeof say.open === "string") opening++;
    parent.postMessage({ draw: drawing(), say }, "*");
  }
}
globalThis.WebSocket = FrameSocket as unknown as typeof WebSocket;

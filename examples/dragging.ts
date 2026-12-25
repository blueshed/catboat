// An event dragged in a week or a month (`week-and-month.ts`): by a mouse, or by a finger held on it. It goes to another day
// or hour, or is made longer by its foot or its end. What draws the event says what each move comes to.

/** How long (ms) a finger is held on an event before it goes along: one that moves sooner scrolls. */
const HOLD = 300;
/** How near an edge (px) an event is brought for what is past it to come into sight, and how far at each frame. */
const EDGE = 32;
const STEP = 8;

export type Dragged = {
  el: HTMLElement;
  /** Its hour goes to the day's column, and its day goes with the pointer. Its foot and its end are handles, taken at
   * once: a foot goes down its own day, and an end to another. */
  by: "hour" | "day" | "foot" | "end";
  /** The day it is taken from. */
  day: string;
  /** It is over `day`, `down` px below where it was taken. */
  over: (day: string, down: number) => void;
  /** It is put down. Answers whether that is told: then it stays where it is until the doc, or a refusal, draws it. */
  put: () => boolean;
};

/** The event in hand, one at a time. `draw` draws them all again, where what is put down isn't told. */
export class Dragging {
  readonly #root: ShadowRoot;
  readonly #draw: () => void;
  #it?: Dragged & { x: number; y: number; atX: number; atY: number; from: DOMRect; held: boolean; moved: boolean };
  #ended?: AbortController;
  #holding?: ReturnType<typeof setTimeout>;
  #frame = 0;
  #quiet?: ReturnType<typeof setTimeout>;
  #late = false;
  #justPut = false;

  constructor(root: ShadowRoot, draw: () => void) {
    this.#root = root;
    this.#draw = draw;
    // A finger with an event in hand scrolls nothing. Safari heeds this only where it is said before the touch begins, and
    // of the element itself: on its shadow root it isn't asked.
    root.host.addEventListener("touchmove", (e) => this.#it?.held && e.preventDefault(), { passive: false });
    root.addEventListener("contextmenu", (e) => this.#it && e.preventDefault());
    root.addEventListener("dragstart", (e) => e.preventDefault());
    const click = (e: Event) => {
      if (!this.#justPut) return;
      e.preventDefault();
      e.stopPropagation();
    };
    root.addEventListener("click", click, { capture: true });
  }

  /** Whether an event is in hand, and drawing waits until it is put down. */
  waits() {
    return (this.#late = this.#it?.held ?? false);
  }

  /** Said to a screen reader (`part="live"`). */
  say(words: string) {
    const live = this.#root.querySelector(`[part="live"]`)!;
    live.textContent = words;
    clearTimeout(this.#quiet);
    this.#quiet = setTimeout(() => (live.textContent = ""), 1000);
  }

  /** The day at a point of the page, by its `[data-day]`. */
  dayAt(x: number, y: number) {
    return [...this.#root.querySelectorAll<HTMLElement>("[data-day]")].find((el) => {
      const box = el.getBoundingClientRect();
      return box.width > 0 && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    })?.dataset.day;
  }

  start(e: PointerEvent, dragged: Dragged) {
    if (e.button !== 0 || this.#it) return;
    e.stopPropagation();
    const finger = e.pointerType === "touch" && (dragged.by === "hour" || dragged.by === "day");
    if (!finger) e.preventDefault();
    const from = dragged.el.parentElement!.getBoundingClientRect();
    const [x, y] = [e.clientX, e.clientY];
    const it = { ...dragged, x, y, atX: x, atY: y, from, held: !finger, moved: false };
    this.#it = it;
    if (finger)
      this.#holding = setTimeout(() => {
        it.held = it.moved = true;
        this.#mark();
      }, HOLD);

    const page = this.#root.ownerDocument;
    this.#ended = new AbortController();
    const { signal } = this.#ended;
    signal.addEventListener("abort", () => cancelAnimationFrame(this.#frame));
    const on = <K extends keyof DocumentEventMap>(type: K, then: (e: DocumentEventMap[K]) => void) =>
      page.addEventListener(type, then, { signal, capture: true });
    const its = (then: (e: PointerEvent) => void) => (m: PointerEvent) => m.pointerId === e.pointerId && then(m);
    on(
      "pointermove",
      its((m) => this.#to(m.clientX, m.clientY)),
    );
    on(
      "pointerup",
      its((m) => {
        this.#to(m.clientX, m.clientY);
        this.#end(true);
      }),
    );
    on(
      "pointercancel",
      its(() => this.#end(false)),
    );
    on("keydown", (k) => k.key === "Escape" && this.#end(false));
    on("scroll", () => this.#to(it.x, it.y));
    this.#scroll();
  }

  /** Its element is off the page: what is in hand is let go, and nothing is told, or drawn. */
  stop() {
    clearTimeout(this.#quiet);
    this.#letGo();
  }

  #letGo() {
    clearTimeout(this.#holding);
    this.#ended?.abort();
    this.#it = undefined;
  }

  /** The event in hand is said to be, and the day it is over; or neither. */
  #mark() {
    const it = this.#it;
    for (const el of this.#root.querySelectorAll<HTMLElement>(`[part~="dragging"], [part~="drop"]`))
      el.setAttribute("part", el.getAttribute("part")!.replace(/ (dragging|drop)$/, ""));
    if (!it) return;
    it.el.setAttribute("part", `${it.el.getAttribute("part")} dragging`);
    if (it.by === "foot") return;
    for (const el of this.#root.querySelectorAll(`[data-day="${it.day}"]`))
      el.setAttribute("part", `${el.getAttribute("part")} drop`);
  }

  #to(x: number, y: number) {
    const it = this.#it!;
    it.x = x;
    it.y = y;
    // from where it was taken, wherever that has scrolled to since
    const now = it.el.parentElement!.getBoundingClientRect();
    const right = x - it.atX - (now.left - it.from.left);
    const down = y - it.atY - (now.top - it.from.top);
    const far = Math.hypot(right, down);
    if (!it.held) {
      if (far > 6) this.#end(false);
      return;
    }
    if (!it.moved && far < 4) return;
    it.moved = true;
    if (it.by !== "foot") it.day = this.dayAt(x, y) ?? it.day;
    this.#mark();
    if (it.by === "day") it.el.style.translate = `${right}px ${down}px`;
    if (it.by === "hour") {
      const column = this.#root.querySelector(`[part~="col"][data-day="${it.day}"]`)!;
      it.el.style.translate = `${column.getBoundingClientRect().left - now.left}px`;
    }
    it.over(it.day, down);
  }

  /** While an event is held near an edge, the days scroll sideways and the page up and down. */
  #scroll = () => {
    const it = this.#it;
    if (!it) return;
    if (it.moved) {
      const step = (at: number, from: number, to: number) => (at < from + EDGE ? -STEP : at > to - EDGE ? STEP : 0);
      const days = it.el.closest(`[part~="days"]`)!;
      const box = days.getBoundingClientRect();
      if (it.by !== "foot") days.scrollBy({ left: step(it.x, box.left, box.right) });
      if (it.by !== "end") window.scrollBy({ top: step(it.y, 0, window.innerHeight) });
    }
    this.#frame = requestAnimationFrame(this.#scroll);
  };

  #end(put: boolean) {
    const it = this.#it;
    if (!it) return;
    this.#letGo();
    this.#mark();
    if (it.moved) {
      // the click that comes with letting go opens nothing
      this.#justPut = true;
      setTimeout(() => (this.#justPut = false), 0);
    }
    if (it.moved && put && it.put()) return;
    if (it.moved || this.#late) this.#draw();
  }
}

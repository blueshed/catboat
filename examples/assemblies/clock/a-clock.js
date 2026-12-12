const { Thing, define, template } = lightsail;
const display = template(`<svg part="face" viewBox="0 0 400 400" role="img"></svg>`);

/** The time where a zone says (the browser's own, where none is said): its hours, minutes and seconds. */
function time(zone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone || undefined,
    hourCycle: "h23",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date());
  const part = (type) => Number(parts.find((p) => p.type === type).value);
  return { h: part("hour"), m: part("minute"), s: part("second") };
}

/** A Swiss railway clock, as pips drew it (`/swiss_clock`): each second its face, as SVG, and how long until the
 * next. The time is where `zone()` says, asked each time. */
function* swiss(zone) {
  const [cx, cy] = [200, 200];
  const at = (angle, dist) => {
    const rad = ((angle - 90) * Math.PI) / 180;
    return [cx + dist * Math.cos(rad), cy + dist * Math.sin(rad)];
  };
  const line = ([x1, y1], [x2, y2], stroke, width) =>
    `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round"/>`;
  // a marker, from the rim in; a hand, from its tail behind the centre to its tip
  const marker = (angle, inner, stroke, width) => line(at(angle, 175), at(angle, inner), stroke, width);
  const hand = (angle, tail, tip, stroke, width) => line(at(angle + 180, tail), at(angle, tip), stroke, width);
  // the dial and its markers never move: drawn once
  const dial = [
    `<circle cx="${cx}" cy="${cy}" r="195" fill="#f5f0e8" stroke="#222" stroke-width="6"/>`,
    ...Array.from({ length: 12 }, (_, i) => marker(i * 30, 148, "#222", 8)),
    ...Array.from({ length: 60 }, (_, i) => (i % 5 ? marker(i * 6, 163, "#444", 2.5) : "")),
  ].join("");
  while (true) {
    const ms = new Date().getMilliseconds();
    const { h, m, s } = time(zone());
    const sec = s + ms / 1000;
    const min = m + sec / 60;
    const hr = (h % 12) + min / 60;
    const [discX, discY] = at(sec * 6, 130);
    const said = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}${zone() ? ` in ${zone()}` : ""}`;
    const svg =
      `<title>${said}</title>` +
      dial +
      // the hour hand, the minute hand, and the red second hand with its disc; a cap over the centre
      hand(hr * 30, 28, 110, "#1a1a1a", 13) +
      hand(min * 6, 32, 155, "#1a1a1a", 9) +
      hand(sec * 6, 42, 148, "#d0021b", 3) +
      `<circle cx="${discX}" cy="${discY}" r="20" fill="#d0021b"/>` +
      `<circle cx="${cx}" cy="${cy}" r="7" fill="#1a1a1a"/>`;
    // next as the second turns, so it ticks with the clock it shows
    yield { svg, delay: 1000 - ms };
  }
}

/** A clock, drawn in the browser: its face each second, where its `zone` says (`Europe/Zurich`). Nothing is asked
 * of the store, or said on the socket, as it ticks. */
define(
  "a-clock",
  class extends Thing {
    static observedAttributes = ["zone"];
    #frames;
    #timer;
    constructor() {
      super(display);
    }
    connectedCallback() {
      super.connectedCallback();
      this.#start();
    }
    disconnectedCallback() {
      clearTimeout(this.#timer);
      this.#frames = undefined;
    }
    // its zone changed: drawn there at once
    render() {
      this.#start();
    }
    #start() {
      clearTimeout(this.#timer);
      this.#frames = swiss(() => this.getAttribute("zone"));
      this.#tick();
    }
    #tick() {
      const { svg, delay } = this.#frames.next().value;
      this.$("face").innerHTML = svg;
      this.#timer = setTimeout(() => this.#tick(), delay);
    }
  },
);

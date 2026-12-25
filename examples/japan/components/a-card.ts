import { CLIP, define, drop, icon, template, Thing } from "catboat/thing";

import { coords, dotted, duration, MODES, number, times } from "./format.ts";

const MODE_OPTIONS = Object.entries(MODES)
  .map(([mode, { label }]) => `<option value="${mode}">${label}</option>`)
  .join("");

const display = template(
  `<div part="hero"><img part="pic" alt="" loading="lazy" hidden />` +
    `<div part="badges"><span part="seq"></span><span part="mode"></span><span part="time"></span></div>` +
    `<small part="credit"></small></div>` +
    `<div part="body"><div part="head"><button part="tick" role="checkbox" aria-label="Mark visited"></button>` +
    `<span part="words"></span><a part="ext" target="_blank" rel="noopener">↗</a></div>` +
    `<div part="meta"><span part="area"></span><span part="geo"></span></div>` +
    `<p part="notes"></p>` +
    `<div part="bar"><button part="control swap"></button><button part="control toggle-edit">Edit</button>` +
    `<button part="does attach" aria-label="Attach photo" title="Attach photo">${icon(CLIP, "clip")}</button>` +
    `<input part="pick" type="file" accept="image/*" aria-label="Photo for this card" hidden />` +
    `${drop("Remove card", "Remove?")}</div>` +
    `<form part="editor" hidden>` +
    `<label part="field">Name<input part="control writes f-name" name="name" required /></label>` +
    `<label part="field">Mode<select part="control chooses f-mode" name="mode">${MODE_OPTIONS}</select></label>` +
    `<label part="field">Day<input part="control writes f-day" name="day" type="date" /></label>` +
    `<label part="field">Start<input part="control writes f-start" name="start" type="time" /></label>` +
    `<label part="field">Mins<input part="control writes f-mins" name="mins" type="number" min="5" /></label>` +
    `<label part="field">Area<input part="control writes f-area" name="area" /></label>` +
    `<label part="field">Lat<input part="control writes f-lat" name="lat" type="number" step="any" /></label>` +
    `<label part="field">Lng<input part="control writes f-lng" name="lng" type="number" step="any" /></label>` +
    `<label part="field wide">Notes<textarea part="control writes f-notes" name="notes" rows="2"></textarea></label>` +
    `<label part="field wide">Photo URL<input part="control writes f-photo" name="photo" placeholder="https://…" /></label>` +
    `<div part="editor-actions"><button type="submit" part="control primary save">Save</button>` +
    `<button type="button" part="control unphoto">Clear photo</button>` +
    `<button type="reset" part="control cancel">Cancel</button></div></form></div>`,
);

/** A stop of a deck: a card with its picture, a line of the day's timeline, or what is said of a pin on the map, as the
 * page's stylesheet has it. */
export class ACard extends Thing {
  readonly #editor = this.$<HTMLFormElement>("editor");

  constructor() {
    super(display);
    this.$("tick").addEventListener("click", () => {
      if (this.yes("edit")) void this.write({ done: this.yes("done") ? 0 : 1 });
    });
    this.$("swap").addEventListener("click", () => void this.write({ opt: this.yes("opt") ? 0 : 1 }));
    this.$("unphoto").addEventListener("click", () => void this.write({ file: null, photo: null, credit: null }));

    // left without a Save, what was written goes
    this.$("toggle-edit").addEventListener("click", () => {
      if (this.#editor.hidden) this.#editor.hidden = false;
      else this.#editor.reset();
    });
    this.#editor.addEventListener("reset", () => (this.#editor.hidden = true));
    this.#editor.addEventListener("submit", (e) => {
      e.preventDefault();
      const { mins, lat, lng, ...words } = Object.fromEntries(new FormData(this.#editor)) as Record<string, string>;
      void this.write({ ...words, mins: number(mins) ?? 60, lat: number(lat), lng: number(lng) }).then(
        (no) => no || (this.#editor.hidden = true),
      );
    });

    const pick = this.$<HTMLInputElement>("pick");
    this.$("attach").addEventListener("click", () => pick.click());
    pick.addEventListener("change", () => {
      const [photo] = pick.files!;
      pick.value = "";
      if (photo) void this.doc.keep(photo).then((file) => file && this.write({ file }));
    });
  }

  render() {
    const [mine, option, done] = [this.yes("edit"), this.yes("opt"), this.yes("done")];
    const mode = MODES[this.field("mode")!]!;
    this.style.setProperty("--mode", mode.color);

    const file = this.field("file");
    const src = file ? this.doc.href(file) : this.field("photo");
    const pic = this.$<HTMLImageElement>("pic");
    pic.hidden = !src;
    pic.alt = this.field("name")!;
    if (src) pic.src = src;
    this.#say("credit", file ? "" : this.field("credit"));

    this.$("seq").textContent = option ? "Option" : `#${this.field("seq")}`;
    this.$("mode").textContent = mode.label;
    this.$("time").textContent = dotted(times(this.dataset), duration(Number(this.field("mins"))));
    this.$("words").textContent = this.field("name");
    this.#say("area", this.field("area"));
    this.#say("geo", coords(this.field("lat"), this.field("lng")));
    this.#say("notes", this.field("notes"));
    const url = this.field("url");
    const ext = this.$<HTMLAnchorElement>("ext");
    ext.hidden = !url;
    if (url) ext.href = url;

    const tick = this.$("tick");
    tick.ariaChecked = String(done);
    tick.hidden = !mine && !done;
    this.$("bar").hidden = !mine;
    this.$("swap").textContent = option ? "Add to plan" : "Move to options";
    this.$("unphoto").hidden = !src;
    if (!mine) this.#editor.hidden = true;
    for (const field of this.#editor.querySelectorAll<HTMLInputElement>("[name]"))
      this.fillIn(field, this.field(field.name) ?? "");
  }

  /** Say `words` in one of its parts, which is there only where there are some. */
  #say(part: string, words: string | null) {
    this.$(part).textContent = words;
    this.$(part).hidden = !words;
  }
}
define("a-card", ACard);

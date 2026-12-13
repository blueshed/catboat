import { CLIP, define, drop, icon, template, Thing } from "catboat/thing";

import { coords, duration, minutesOf, MODES } from "./format.ts";

const MODE_OPTIONS = Object.entries(MODES)
  .map(([k, v]) => `<option value="${k}">${v.label}</option>`)
  .join("");

const display = template(
  `<style>[hidden]{display:none!important}</style>` +
    `<div part="hero"><img part="pic" alt="" loading="lazy" hidden />` +
    `<div part="badges"><span part="seq"></span><span part="mode"></span><span part="time"></span></div>` +
    `<small part="credit" hidden></small></div>` +
    `<div part="body"><div part="head"><button part="tick" role="checkbox" aria-label="Mark visited"></button>` +
    `<span part="words"></span><a part="ext" target="_blank" rel="noopener" hidden>↗</a></div>` +
    `<div part="meta"><span part="area"></span><span part="geo"></span></div>` +
    `<p part="notes"></p>` +
    `<div part="bar"><button part="swap"></button><button part="toggle-edit">Edit</button>` +
    `<button part="does attach" aria-label="Attach photo" title="Attach photo">${icon(CLIP, "clip")}</button>` +
    `<input part="pick" type="file" accept="image/*" aria-label="Photo for this card" hidden />` +
    `${drop("Remove card", "Remove?")}</div>` +
    `<form part="editor" hidden>` +
    `<label part="field">Name<input part="f-name" name="name" required /></label>` +
    `<label part="field">Mode<select part="f-mode" name="mode">${MODE_OPTIONS}</select></label>` +
    `<label part="field">Day<input part="f-day" name="day" placeholder="YYYY-MM-DD" /></label>` +
    `<label part="field">Start<input part="f-start" name="start" placeholder="HH:MM" /></label>` +
    `<label part="field">Mins<input part="f-mins" name="mins" inputmode="numeric" /></label>` +
    `<label part="field">Area<input part="f-area" name="area" /></label>` +
    `<label part="field">Lat<input part="f-lat" name="lat" inputmode="decimal" /></label>` +
    `<label part="field">Lng<input part="f-lng" name="lng" inputmode="decimal" /></label>` +
    `<label part="field wide">Notes<textarea part="f-notes" name="notes" rows="2"></textarea></label>` +
    `<label part="field wide">Photo URL<input part="f-photo" name="photo" placeholder="https://…" /></label>` +
    `<div part="editor-actions"><button type="submit" part="save">Save</button>` +
    `<button type="button" part="unphoto" hidden>Clear photo</button>` +
    `<button type="button" part="cancel">Done</button></div></form></div>`,
);

/** One travel stop card: renders as a photo card (Deck), a timed block (Timeline), or a pinned detail (Map). */
export class ACard extends Thing {
  static observedAttributes = [
    "key",
    "seq",
    "name",
    "mode",
    "day",
    "start",
    "end",
    "mins",
    "lat",
    "lng",
    "area",
    "notes",
    "photo",
    "credit",
    "url",
    "file",
    "opt",
    "done",
    "edit",
  ];

  constructor() {
    super(display);
    this.$("tick").addEventListener("click", (e) => {
      e.stopPropagation();
      if (this.yes("edit")) this.write({ done: this.yes("done") ? 0 : 1 });
    });
    this.$("swap").addEventListener("click", (e) => {
      e.stopPropagation();
      this.write({ opt: this.yes("opt") ? 0 : 1 });
    });
    const editor = this.$<HTMLFormElement>("editor");
    this.$("toggle-edit").addEventListener("click", (e) => {
      e.stopPropagation();
      editor.hidden = !editor.hidden;
    });
    this.$("cancel").addEventListener("click", (e) => {
      e.stopPropagation();
      editor.hidden = true;
    });
    this.$("unphoto").addEventListener("click", (e) => {
      e.stopPropagation();
      this.write({ file: null, photo: null, credit: null });
    });
    editor.addEventListener("submit", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const num = (v: string) => (v.trim() === "" ? null : Number(v));
      const no = await this.write({
        name: this.$<HTMLInputElement>("f-name").value.trim(),
        mode: this.$<HTMLSelectElement>("f-mode").value,
        day: this.$<HTMLInputElement>("f-day").value.trim() || null,
        start: this.$<HTMLInputElement>("f-start").value.trim() || null,
        mins: Number(this.$<HTMLInputElement>("f-mins").value || 60),
        area: this.$<HTMLInputElement>("f-area").value.trim() || null,
        lat: num(this.$<HTMLInputElement>("f-lat").value),
        lng: num(this.$<HTMLInputElement>("f-lng").value),
        notes: this.$<HTMLTextAreaElement>("f-notes").value.trim() || null,
        photo: this.$<HTMLInputElement>("f-photo").value.trim() || null,
      });
      if (!no) editor.hidden = true;
    });
    const pick = this.$<HTMLInputElement>("pick");
    this.$("attach").addEventListener("click", (e) => {
      e.stopPropagation();
      pick.click();
    });
    pick.addEventListener("change", async () => {
      const [file] = pick.files!;
      pick.value = "";
      const name = file && (await this.doc.keep(file));
      if (name) this.write({ file: name });
    });
    this.addEventListener("click", () => {
      this.dispatchEvent(new CustomEvent("focus-card", { detail: this.getAttribute("key"), bubbles: true }));
    });
  }

  render() {
    const modeKey = this.getAttribute("mode") ?? "see";
    const mode = MODES[modeKey] ?? MODES.see!;
    const opt = this.yes("opt");
    const done = this.yes("done");
    const editable = this.yes("edit");

    // Set CSS custom properties so Timeline view positions and sizes this element purely in CSS
    const startMin = minutesOf(this.getAttribute("start"));
    const mins = Number(this.getAttribute("mins") ?? 60);
    this.style.setProperty("--mode", mode.color);
    this.style.setProperty("--start", String(Math.max(0, (startMin ?? 540) - 360)));
    this.style.setProperty("--span", String(Math.max(30, mins)));

    const seq = this.getAttribute("seq");
    this.$("seq").textContent = opt ? "Option" : seq ? `#${seq}` : "";
    this.$("mode").textContent = mode.label;
    const start = this.getAttribute("start");
    const end = this.getAttribute("end");
    const dur = duration(mins);
    this.$("time").textContent = start ? `${start}${end ? `–${end}` : ""} · ${dur}` : dur;

    const file = this.getAttribute("file");
    const photo = this.getAttribute("photo");
    const src = file ? this.doc.href(file) : photo;
    const img = this.$<HTMLImageElement>("pic");
    img.hidden = !src;
    if (src) {
      img.src = src;
      img.alt = this.getAttribute("name") ?? "";
    } else img.removeAttribute("src");
    const credit = this.getAttribute("credit") ?? "";
    const creditEl = this.$("credit");
    creditEl.textContent = !file && credit ? credit : "";
    creditEl.hidden = !creditEl.textContent;

    const tick = this.$("tick");
    tick.ariaChecked = String(done);
    tick.hidden = !editable && !done;
    this.$("words").textContent = this.getAttribute("name") ?? "";

    const url = this.getAttribute("url");
    const ext = this.$<HTMLAnchorElement>("ext");
    ext.hidden = !url;
    if (url) ext.href = url;

    const area = this.getAttribute("area") ?? "";
    const areaEl = this.$("area");
    areaEl.textContent = area;
    areaEl.hidden = !area;
    const geo = coords(this.getAttribute("lat"), this.getAttribute("lng"));
    const geoEl = this.$("geo");
    geoEl.textContent = geo;
    geoEl.hidden = !geo;

    const notes = this.getAttribute("notes") ?? "";
    const notesEl = this.$("notes");
    notesEl.textContent = notes;
    notesEl.hidden = !notes;

    this.$("bar").hidden = !editable;
    this.$("swap").textContent = opt ? "Add to plan" : "Move to options";
    this.$("unphoto").hidden = !src;
    if (!editable) this.$("editor").hidden = true;

    // Keep editor inputs in sync without overwriting what someone is typing
    this.fillIn(this.$("f-name"), this.getAttribute("name") ?? "");
    this.fillIn(this.$("f-mode"), modeKey);
    this.fillIn(this.$("f-day"), this.getAttribute("day") ?? "");
    this.fillIn(this.$("f-start"), start ?? "");
    this.fillIn(this.$("f-mins"), String(mins));
    this.fillIn(this.$("f-area"), area);
    this.fillIn(this.$("f-lat"), this.getAttribute("lat") ?? "");
    this.fillIn(this.$("f-lng"), this.getAttribute("lng") ?? "");
    this.fillIn(this.$("f-notes"), notes);
    this.fillIn(this.$("f-photo"), photo ?? "");
  }
}
define("a-card", ACard);

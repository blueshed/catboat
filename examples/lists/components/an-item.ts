import { CLIP, define, drop, icon, template, Thing } from "lightsail/thing";

const display = template(
  `<button part="toggle" role="checkbox"><i part="tick"></i><span part="words"></span></button>` +
    `<a part="file" target="_blank" rel="noopener"><img part="picture" hidden /><span part="type"></span></a>` +
    `<button part="does unclip" aria-label="Take the file off" title="Take the file off">×</button>` +
    `<button part="does attach" aria-label="Give it a file" title="Give it a file">${icon(CLIP, "clip")}</button>` +
    `<input part="pick" type="file" aria-label="A file for this item" hidden />${drop("Remove", "Remove?")}`,
);

/** What a browser draws as a picture, by how a file's name ends. */
const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg)$/;

/** An item: a checkbox that ticks it or unticks it, the file it holds (a picture is shown small; either opens
 * it) and × beside it to take it off, tapped twice (todo 38), a paperclip that gives it one in place of any it
 * has, and × to take the item away. */
export class AnItem extends Thing {
  static observedAttributes = ["text", "done", "file"];
  /** Where its file opens, and what takes it off: in its row only while it holds one. */
  readonly #file = this.$<HTMLAnchorElement>("file");
  readonly #unclip = this.$("unclip");

  constructor() {
    super(display);
    this.#file.remove();
    this.#unclip.remove();
    this.twice(this.#unclip, { file: null }, "Take off?");
    this.$("toggle").addEventListener("click", () => this.write({ done: this.done ? 0 : 1 }));
    const pick = this.$<HTMLInputElement>("pick");
    this.$("attach").addEventListener("click", () => pick.click());
    // the file is kept first, and then the item says it holds it: a refusal of either is the doc's to say
    pick.addEventListener("change", async () => {
      const [file] = pick.files!;
      pick.value = "";
      const name = file && (await this.doc.keep(file));
      if (name) this.write({ file: name });
    });
  }
  get done() {
    return this.yes("done");
  }
  render() {
    const text = this.getAttribute("text") ?? "";
    this.$("words").textContent = text;
    this.$("toggle").ariaChecked = String(this.done);
    const file = this.getAttribute("file");
    if (!file) return void (this.#file.remove(), this.#unclip.remove());
    const [picture, kind] = [this.#file.querySelector("img")!, this.#file.querySelector("span")!];
    const at = this.doc.href(file);
    this.#file.href = at;
    // a picture is named by the item's words; anything else by what kind of thing it says it is
    picture.hidden = !PICTURE.test(file);
    picture.alt = text;
    if (picture.hidden) picture.removeAttribute("src");
    else picture.src = at;
    kind.textContent = picture.hidden ? file.slice(file.lastIndexOf(".") + 1) : "";
    this.$("attach").before(this.#file, this.#unclip);
  }
}
define("an-item", AnItem);

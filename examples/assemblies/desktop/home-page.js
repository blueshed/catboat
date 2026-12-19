const bar = document.createElement("div");
const note = document.createElement("textarea");
note.setAttribute("aria-label", "Note");
const answer = document.createElement("output");

export function register(label, run) {
  const button = document.createElement("button");
  button.textContent = label;
  button.onclick = () => {
    answer.value = run(note.value);
  };
  bar.append(button);
}

customElements.define(
  "home-page",
  class extends HTMLElement {
    connectedCallback() {
      this.setAttribute("data-catboat-page", "");
      this.append(note, bar, answer);
    }
  },
);

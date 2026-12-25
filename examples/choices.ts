// What a `<select>` chooses from, where that is things in a doc.

/** Give it these, each an id and its words. They are made again only where they changed, and what is chosen stays. */
export function choices(select: HTMLSelectElement, these: [id: string | number, words: string][]) {
  const said = JSON.stringify(these);
  if (select.dataset.of === said) return;
  select.dataset.of = said;
  const was = select.value;
  select.replaceChildren(
    ...these.map(([id, words]) =>
      Object.assign(document.createElement("option"), { value: String(id), textContent: words }),
    ),
  );
  if (these.some(([id]) => String(id) === was)) select.value = was;
}

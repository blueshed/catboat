// The look of a cell's card, and the HTML of its back and of the dialogs it asks in (`catboat/the-cell`).
import { PANEL_CSS } from "../panel.ts";

/** What each of them is drawn with, after its own HTML: the look, the back, and the dialog it asks in. */
export const CSS = `${PANEL_CSS}
#cells { gap: 0.75rem; }
#cells > li { display: block; padding: 0.75rem 1rem; border: 1px solid var(--line); border-radius: 0.75rem; }
/* its type beneath its name, each the width there is beside Edit, however long the name */
.front header { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 0.5rem; }
.front header b { overflow-wrap: anywhere; }
.front header small { grid-row: 2; font-size: 0.75rem; opacity: 0.75; }
.front header button { grid-area: 1 / 2 / span 2; }
.front code { display: block; margin-block-start: 0.25rem; font-size: 0.85rem; overflow-wrap: anywhere; }
.front output { display: block; margin-block-start: 0.5rem; overflow-wrap: anywhere; }
.front .late { display: block; margin-block-start: 0.5rem; font-size: 0.85rem; overflow-wrap: anywhere; }
.front [data-does="run"] { margin-block-start: 0.5rem; }
.front .with, .front .fed { display: block; margin-block-start: 0.5rem; font-size: 0.8rem; opacity: 0.75; }
show-number, show-money { display: block; font-size: 1.6rem; font-weight: 600; }
show-text { display: block; white-space: pre-wrap; }
show-markdown { display: block; }
/* words of a cell's own: their lists and headings are the browser's, not the panel's rows and title */
#cells show-markdown :is(ul, ol, li, p, h2) { all: revert; }
#cells show-markdown > :first-child { margin-block-start: 0; }
#cells show-markdown > :last-child { margin-block-end: 0; }
show-tree { display: block; font-family: ui-monospace, monospace; font-size: 0.85rem; }
show-tree details { margin-inline-start: 1rem; }
show-tree summary { margin-inline-start: -1rem; cursor: pointer; }
show-tree b { font-weight: normal; opacity: 0.75; }
show-line { display: block; }
show-line svg { display: block; inline-size: 100%; block-size: 5rem; }
show-line polyline { fill: none; stroke: var(--blue); stroke-width: 2; vector-effect: non-scaling-stroke; }
show-line small { font-size: 0.8rem; opacity: 0.75; }
/* the back turns in each time it is put on a card: an element put in the page again starts its animation again */
#cells #edit { animation: turn 0.3s ease-out; }
@keyframes turn { from { transform: perspective(60rem) rotateY(-90deg); } }
@media (prefers-reduced-motion: reduce) { #cells #edit { animation: none; } }
/* the type and the way, each chosen as one of its buttons: each in sight, one press away */
#as, #ways { display: flex; flex-wrap: wrap; gap: 0.4rem; }
#ways button { text-transform: capitalize; }
#as [aria-pressed="true"], #ways [aria-pressed="true"] { color: Canvas; background: var(--blue); border-color: transparent; }
#remove-this { margin-inline-end: auto; }
/* on a phone, its three answers in one row, and its type in one beside Edit */
@media (max-width: 30rem) { #edit .answers button, .front header button { padding-inline: 0.5rem; } }
/* JSON, a formula and code in a fixed width, as written; a code cell's code shown over its lines */
.fixed, .front code.code { font-family: ui-monospace, monospace; }
.front code.code { white-space: pre-wrap; }
edit-source { display: grid; gap: 0.25rem; }
edit-source .when { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; }
#writing textarea:focus-visible { outline: 2px solid var(--blue); outline-offset: 1px; }
`;
export const BACK = `<div id="kept" hidden>
  <form id="edit" aria-labelledby="editing-title">
    <h2 id="editing-title">Add a cell</h2>
    <label for="name">Name <small id="name-hint" hidden>(kept under sources/)</small></label><input id="name" required pattern=".*[^ ].*" title="a name, not only spaces" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="price" />
    <label id="as-is">Type</label><div id="as" role="group" aria-labelledby="as-is"><button type="button" data-as="text">Text</button><button type="button" data-as="number">Number</button><button type="button" data-as="markdown">Markdown</button><button type="button" data-as="json">JSON</button><button type="button" data-as="formula">Formula</button><button type="button" data-as="code">Code</button><button type="button" data-as="source">Source</button></div>
    <label for="what"><span id="what-is">Value</span> <small id="what-hint"></small></label><div id="writing"></div>
    <label id="ways-is">Shows as</label><div id="ways" role="group" aria-labelledby="ways-is"></div>
    <div id="money" hidden><label for="currency">Currency <small>(its three letters, as EUR)</small></label><input id="currency" pattern="[A-Za-z]{3}" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="EUR" /></div>
    <label class="check"><input id="everyone" type="checkbox" /> Shared with everyone</label>
    <p id="editing-said" role="status"></p>
    <div class="answers"><button type="button" id="remove-this">Remove</button><button type="button" id="edit-up">Cancel</button><button class="does">Save</button></div>
  </form>
</div>
<dialog id="removing" aria-labelledby="removing-title">
  <form id="remove">
    <h2 id="removing-title">Remove <span id="removed"></span>?</h2>
    <p id="removing-said"></p>
    <div class="answers"><button type="button" id="keep">Keep it</button><button class="sure">Remove</button></div>
  </form>
</dialog>
<dialog id="asking" aria-labelledby="asking-title">
  <form id="ask">
    <h2 id="asking-title">Ask again now?</h2>
    <p id="asking-said"></p>
    <div class="answers"><button type="button" id="not-now">Not now</button><button class="does">Ask again</button></div>
  </form>
</dialog>`;

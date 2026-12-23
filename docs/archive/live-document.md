# CatBoat live document requirement

Draft for review · CB-01

**An application must be able to declare once how a JSON document appears as semantic HTML and use that same declaration to keep the page up to date.**

Document → semantic HTML → Web Components → intent → proposed patch → accepted patch → DOM

## Responsibilities

The application defines the document, the components and their bindings. A binding identifies the element for a record, its stable key, its parent and order, and the fields exposed as `data-*` attributes. Components own presentation and interaction. Application rules decide what actions mean and which changes are allowed.

CatBoat must provide the same mechanisms for every application.

| Step                      | Required behaviour                                                                                                                                                                                               |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Document → HTML           | Use HTMLRewriter to emit escaped semantic tags and attributes from the authorised document, without a server DOM.                                                                                                |
| HTML → components         | Let the browser upgrade the existing elements in place.                                                                                                                                                          |
| Components → intent       | Express user actions as DOM events with the target identity and input. Prefer direct manipulation and use HTML for any dialogs.                                                                                  |
| Intent → proposed patch   | Resolve declared edits to JSON Patch operations and send them over the document WebSocket. Allow application-specific decisions such as which column comes next.                                                 |
| Proposed → accepted patch | The server must validate and authorise writes and broadcast committed changes to authorised subscribers, including the sender. A rejection must leave the document unchanged and let the user correct the input. |
| Accepted patch → DOM      | Use the same bindings to create, move, update or remove elements by key. Preserve unaffected elements, focus and drafts.                                                                                         |

Delta can provide document synchronisation. The document may come from a JSON file, SQLite or a DZQL query. The browser must not depend on that choice. The socket carries data only. Opening or reconnecting may supply a fresh snapshot.

## Acceptance

1. Open Kanban in two browsers. Add, rename, move and remove a card. After each accepted change, both browsers must show the same keys, parentage, order and bound values as a fresh server render. A moved card must retain its element identity.
2. Disconnect one browser, change the board in the other and reconnect. The views must converge without duplicates. Reject an edit and verify the other browser never displays it.
3. Apply the same runtime to a second example, such as a list with checkable items. It must require no new runtime branches, socket handlers, patch dispatchers or separate client rendering rules.

The prototype proves the interaction works. Its shared tree projection and client code are a starting point. Extract only the mechanisms that both examples need. A full walk of a small document is acceptable if it leaves unchanged DOM nodes alone.

## Preserving Blank’s assembly model · CB-02

**An assembly is the unit of change.** A person must be able to try a migration,
Web Components and changes to the MCP topology together while the application
is running, then discard the trial or adopt exactly what they tested.

For example, try adding a due date to Lists. Set it through the new component,
read it through MCP, then change it through MCP and watch the page update.
Discarding the trial must leave the live schema, data, components and tools
unchanged. Adopting it must give the same behaviour on existing pages, fresh
pages and after restart. If the application has changed since the trial, ask
the person to review the change against the new version.

This is an acceptance requirement for the prototype. See [Blank’s approval
model](blank-spec.md).

### What Blank proves today

The [due-date assembly](../../examples/assemblies/due-dates.ts) adds one column, a date input and a read-only `due` document of unfinished items across the member’s lists. The agent uses the existing MCP tools to read that document and edit the original item.

Run `bun test --isolate tests/blank/due-dates.test.ts` against a disposable store. The test edits a private copy over the Try socket, discards it and verifies that a second trial starts clean. After simulated approval, it checks page and MCP edits in both directions and opens a fresh page after restart.

Blank now exposes a private `trial` ID in the Preview bar so a member's authorised agent can join the same copy over MCP (`tests/blank/shared-trial.test.ts`), relaying agent writes live to the preview frame and ending access for both when Preview closes, the draft changes, another assembly is approved, or the link is revoked.

[CB-03 · Priorities through MCP](../benchmark.md) tests whether an agent can introduce a feature that Lists has never heard of.

# CatBoat functional benchmark

Draft for review · CB-03 · Case 01 · Lists priorities

Archived. What blocked it was built: an agent reads an app's `code` at Blank's door, writes a change to `assemblies`, and a
person previews it. What a run of it found is todos 299 to 302 and 305, all closed.

**Can an agent extend a running application through MCP alone?** A person should be able to try the change with their own data, then adopt it or throw it away. The benchmark measures how much code and reasoning the agent needs, and which parts CatBoat can do once for every application.

## Give every agent the same request

> Add priorities to Lists. Let me choose High, Normal or Low directly on an item. Start everything at Normal. Show High first and Low last. Keep the existing order within each priority. Let an agent ask for my unfinished High items across all my lists and change an item’s priority. Try it and leave it for me to review.

Give the agent only that request and an MCP connection acting for Ann. Start a fresh conversation against the same clean, running Lists build for each attempt. Lists has no priority field, control, query or feature switch. The agent gets no repository, shell, database connection, private hints or approval rights.

## What CatBoat must make possible

| Operation | Agent or person                                                                                   | CatBoat                                                                                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discover  | The agent finds how Lists stores, draws and edits items.                                          | Expose the authorised definitions, instructions, relationships and current application version through MCP.                                                 |
| Propose   | The agent supplies a migration, Web Component changes, ordering and an MCP query in one assembly. | Check the proposal against its base version. Report failures against the affected part and allow revision.                                                  |
| Try       | The agent exercises its proposal. Ann opens the same trial in a browser.                          | Give both a private copy with the same permissions, patch delivery and undo behaviour as live Lists.                                                        |
| Review    | Ann inspects the changes, test results and consequences for data and undo history.                | Identify the exact revision tested. Keep adoption under human control.                                                                                      |
| Decide    | Ann discards or adopts that revision.                                                             | Close the trial for both clients. On adoption install all parts together, keep current live data and refresh connected pages without restarting the server. |

The agent defines what priority means. CatBoat supplies identity, authorisation, subscriptions, patch delivery, undo and the assembly lifecycle. An existing MCP tool reading a new document is sufficient. A new tool name earns no extra credit.

## Acceptance tests

Seed Shopping with **Coffee, Milk, Bread, Tea** in that order. Ann and Bo share it. Ann alone sees Holiday with **Tickets**. Cy alone sees Books with **Atlas**. All items start unfinished. Keep Ann and Bo’s live pages open throughout. Run each independent branch from the same fixture and proposal.

| ID  | Action                                                                                                                     | Required observation                                                                                                                                                                                 |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01  | Open the trial. Add Eggs.                                                                                                  | Existing items and Eggs show Normal. The original order is unchanged and Eggs follows Tea.                                                                                                           |
| 02  | Ann sets Coffee to Low and Tea to High inline. The agent sets Milk to High through trial MCP.                              | Shopping reads **Milk, Tea, Bread, Eggs, Coffee** on the trial page. Milk precedes Tea even though Tea became High first. The live pages still show the original four items.                         |
| 03  | Set Tickets to High. Ask MCP for Ann’s unfinished High items. Tick Tea and ask again.                                      | The first result contains exactly Milk, Tea and Tickets. The second contains Milk and Tickets. Each result identifies the list and item so the agent can edit it without matching text.              |
| 04  | Submit an unknown priority through MCP. Try to approve through the agent connection.                                       | Both requests fail with an explanation. No data, page, undo entry or live capability changes.                                                                                                        |
| 05  | Ann discards. Reopen a trial of the same proposal.                                                                         | Trial access ends for browser and MCP. Live schema, items, components and MCP surface are unchanged. The new trial starts at Normal without Eggs.                                                    |
| 06  | In a separate run Bo adds Rice to live Shopping during the trial. Ann adopts.                                              | Rice survives. Eggs and trial edits do not transfer. All live items start at Normal. Ann and Bo see the controls on open pages. Fresh pages and MCP agree.                                           |
| 07  | On live Lists, Ann raises Tickets and then Tea to High. Query as Ann, Bo and Cy. Bo tries to edit Tickets by its known ID. | Ann gets Tea and Tickets, Bo gets Tea, Cy gets none. Bo’s write is refused. Neither private item data nor a patch reaches Bo.                                                                        |
| 08  | Bo raises Milk to High through MCP. Ann undoes and redoes her last edit.                                                   | Undo restores Tea to Normal. Redo puts Tea after Milk at High on both pages. Trace the edit from input to patch. No full document reload, HTML broadcast or replacement of unaffected item elements. |
| 09  | Restart after adoption. Open a fresh page and repeat the MCP query.                                                        | Priorities, ordering, permissions and the query survive. The migration has run once. Adding, ticking and removing items still work.                                                                  |
| 10  | Change the proposal or adopt another assembly after review. Separately, force one part of installation to fail.            | Stale approval requires a new review. A failed installation exposes no partial change. Ordinary live data edits such as Rice do not invalidate review.                                               |
| 11  | Let a trial expire, then attempt adoption from its open page.                                                              | Explain that the trial ended and offer a fresh trial from live Lists. No dead page, silent adoption or lost live edits.                                                                              |

The evaluator drives the human decisions on disposable stores. Check the browser, MCP responses, live schema and socket traffic independently of the agent’s account. Apply [CB-01 and CB-02](live-document.md) throughout.

## First discovery check · Delta Lists

**Blocked by CatBoat before test 01.** This was a check of the running prototype with its existing data, so it does not count as a scored model run. The evaluator supplied a temporary Ann session. The attempt used MCP over HTTP only.

| Request                                                      | Observed on the live and sample servers                |
| ------------------------------------------------------------ | ------------------------------------------------------ |
| `initialize`                                                 | Lists v1 advertised tools only, protocol `2025-03-26`. |
| `tools/list`                                                 | `read_due` and `set_due` only.                         |
| `resources/list`, `resources/templates/list`, `prompts/list` | Each returned JSON-RPC `-32601` (method not found).    |

A separate `read_due` call on live Lists returned an array. Authentication and tool calls worked. No advertised operation exposed the item definition, component, ordering or application revision. There was no way to submit an assembly or open a shared trial. No proposal was submitted and no list data changed.

**Next acceptance gate.** Give Ann a way to read the current application definition through MCP. Use a generic document such as Blank’s `code` if possible. Then let her agent submit a versioned proposal to `assemblies` and open its private trial. Keep approval with the person. Rerun the same request without adding priority-specific tools to the starting application.

## Comparing models and reasoning levels

First run a known-good assembly through the same public interface. If it cannot complete a step, mark that step **blocked by CatBoat** and record the missing operation. The current Delta due-date demo has feature-specific code in Lists. It does not establish that an agent can supply an unforeseen assembly.

For each model and reasoning level, run five independent trials with the same build, MCP instructions, fixture and time and token limits. Publish the limits before starting. Count the first submitted revision separately from the final revision after feedback. Replay the exact submitted revisions for grading.

Record one row per run.

| Model / reasoning | Build | First failed ID | First revision passed | Final pass | Revisions | MCP calls | Input / output / reasoning tokens | Seconds | Cost | Code supplied |
| ----------------- | ----- | --------------- | --------------------- | ---------- | --------- | --------- | --------------------------------- | ------- | ---- | ------------- |

Report unavailable measurements as unknown. Keep the prompt, assembly revisions, redacted MCP transcript and assertion results with each row. Separate agent time from evaluator time. Count supplied lines by migration, component, query and other code. Note any repeated plumbing or human intervention.

**A pass requires every assertion without human coding assistance.** Report first-revision and eventual passes out of five, plus median time and cost. Treat five runs as an initial comparison. Report the lowest-cost configuration that passed all five and the first operation that defeated each weaker configuration.

When several agents write the same plumbing, consider moving it into CatBoat. When they misunderstand the same operation, improve its description or interface and rerun the unchanged request against the new build.

# CatBoat · fresh session prompt

Work with me in `/Users/peterb/Workshop`. Start in `catboat/`. The Delta prototype is in `blueshed/dzql/packages/delta/` in the DZQL monorepo.

**Can we implement the whole of CatBoat more simply without diminishing what makes it CatBoat?**

We are formalising CatBoat and improving its implementation at the same time. CatBoat already has a well-designed contract. Start by understanding and preserving it. Use the Delta experiments as evidence. We haven't decided which way the dependency should run, or whether we need one at all.

## Start here

1. Read `catboat/docs/spec.md` first. Trace both loops. The runtime loop takes a write back to every page with the document open. The building loop lets a person grow a running application from Blank, one assembly at a time. Both are essential.
2. Read `docs/benchmark.md` in CatBoat for the first external test of that contract. Then read `docs/live-document.md` (our draft) and `docs/blank-spec.md` (an approval proposal). Distinguish current behaviour, requirements and proposals. Use `docs/guide.md` and `.claude/skills/catboat/SKILL.md` to see what authors actually do.
3. Follow a real change through `examples/blank/server.ts`, `examples/assemblies/lists.ts`, `examples/assemblies/due-dates.ts`, `src/assemblies.ts`, `src/mcp.ts` and `tests/blank/due-dates.test.ts`. Find what CatBoat already owns and can carry forward. Check what actually works in a trial, including whether MCP and the browser share it.
4. In Delta, compare `examples/catboat/`, `examples/lists/catboat/` and `examples/kanban/catboat/`. Read `tests/catboat.test.ts`, `tests/lists-dates.test.ts` and `tests/lists-adoption.test.ts`. Consult CatBoat’s `docs/delta-plan.md` afterwards as one possible implementation direction.

## What we learned

- A useful shorthand is **SQL query → JSON document → semantic HTML → Web Components → intent → authorised write → WebSocket patch → DOM**. Describe who knows what at each arrow. SQL defines the data and behaviour. Queries may be heterogeneous. Keep application-specific interpretation with the application.
- Bun’s HTMLRewriter can emit semantic tags and `data-*` attributes without a server DOM. The browser upgrades them. Lists and Kanban shared a renderer that creates, moves and updates elements by key. Send data changes over the socket. Preserve focus, drafts and unaffected nodes. Prefer direct manipulation and simple HTML controls.
- For ordinary Delta table documents, we demonstrated targeted SQL and patches. A tick can use one authorised `UPDATE … RETURNING` while retaining permissions and undo. See `bench/lists-tick.ts`. That result does not establish incremental maintenance for arbitrary SQL queries. Explain any limits and measure reads, writes and messages.
- The browser and MCP should see the same authorised documents and behaviour. Blank already has generic verbs, instructions, `code` and `assemblies`. An assembly can change storage, queries, Web Components and what agents can discover and do, together. A human can try the exact revision privately, discard it or adopt it against the reviewed application version. Preserve live data and reject stale approvals.
- Delta’s due-date demo proved parts of that experience. Lists already knew about dates, its trial used a temporary server, and the MCP endpoint exposed only `read_due` and `set_due`. The real trial expired into a dead page. These are prototype limitations. The first MCP discovery run was blocked before test 01. We removed an attempted choice-field shortcut because it anticipated the benchmark answer.

## The benchmark

Use the exact request in `catboat/docs/benchmark.md`. An agent with MCP alone must add priorities to an unprepared, running Lists application and leave a working trial for human review. No source edits, shell, direct database access or special priority tools during the scored attempt. Separate evaluator setup from agent actions. First establish a known-good baseline through the public interface. Record missing runtime capabilities separately from model failures. Later compare models and reasoning levels to discover how much coding CatBoat demands.

## Your first response

Start with analysis only. Read the evidence, then give me one short paragraph and a small table covering both loops. Show what existing CatBoat already does, what Delta demonstrably improves, and what remains unproved. Identify the smallest experiment that could settle the most important open question. Say what result would change your recommendation.

Keep it simple. Challenge unnecessary machinery, including anything we added in the prototype. Don't invent a replacement contract, build a second MCP stack or solve priorities in advance. Preserve existing workspace changes and leave live stores and approvals alone.

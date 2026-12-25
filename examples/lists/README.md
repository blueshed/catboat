# Lists

Shared lists. Whoever makes a list can share it, and everyone who has it sees each change as it is made.

## Try it as two people

Once the repository is [installed](../../README.md#examples):

```bash
bun run dev
```

Open the address it prints. You are the first member.

1. Make a list called **Shopping**, open it, and add **Milk**.
2. Press your initial, at the top right, and invite **Sam**. Press Sam's name to copy their link, and open it in a private
   window. That window is Sam's, and the first is still yours.
3. Sam has no lists yet. In your window press **Share**, then **Sam**, and Shopping appears in Sam's.
4. As Sam, open it and tick Milk. It is ticked in your window too.
5. In your window, press × beside Sam's name on the list. The list goes from Sam's window, though they had it open. Sam is
   still a member.

## Follow the tick

1. **The page asks for a doc.** [`index.html`](index.html) has a place for the open list, `<catboat-doc id="list">`. At the
   address `#/list/1`, [`page.ts`](page.ts) puts the doc `list/1` there.
2. **A view says what is in it.** `doc_list`, in [`lists.migration.sql`](lists.migration.sql), gives each person the lists
   they made or were given, and what is on them. Milk is one row: its kind, `an-item`; its key, `1`; and its fields.
3. **Each row is an element on the page**, drawn by its component, [`an-item.ts`](components/an-item.ts):

   ```html
   <an-item key="1" data-text="Milk" data-done="0"></an-item>
   ```

4. **The tick is a write to the view.** The component calls `this.write({ done: 1 })`, and the view's trigger, `change_item`,
   changes the item in its table.
5. **Each person who has the list open is sent what changed.** CatBoat asks the view again for each of them. `data-done`
   becomes `1` in both windows, and the element draws itself again.

When you stop sharing, Sam's row goes from the `share` table. The view then gives Sam nothing of that list, so it leaves
their page.

[`server.ts`](server.ts) is where these meet: Bun bundles the page and carries the websocket, and CatBoat adds its routes.

## Change it

| To change                                               | Go to                                                                                                                                                       |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What is kept, who sees it, or what a write may do       | A new `.migration.sql` file, which [`server.ts`](server.ts) gives to `app()` below `lists`. Each runs once on a store, so one that has run is left as it is |
| How something looks, or what it does when it is pressed | Its [component](components), or [`lists.css`](lists.css)                                                                                                    |
| What an AI agent is told                                | [`lists.md`](lists.md)                                                                                                                                      |

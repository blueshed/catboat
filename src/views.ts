// Views kept in the store, for an app to take: `members(db, views(sql), { root })`. What a page draws with
// (what it is made of, how it looks, what it runs) is written through the `views` document as anything is:
// by a member at their page, or their agent at the door. A view written is a draft, on its writer's page
// alone; approved, by a person, it is everyone's. The page's side is `lightsail/a-view`.
//
// Taking this is saying that what the store's rules let in is run in each member's page, as them.
import words from "./views.md" with { type: "text" };
import rules from "./views.rules.sql" with { type: "text" };
import tables from "./views.sql" with { type: "text" };

/** The app's SQL with the views' around it: their tables and documents before, their rules after. */
export const views = (sql: string) => `${tables}\n${sql}\n${rules}`;

/** What an agent is told of them: for the app's own words at the door (`door(s, words + views.words)`). */
views.words = words;

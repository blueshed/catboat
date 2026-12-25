// What Northwind's two pages share: an element by its id, and the library's router (`catboat/route`).
import "catboat/doc";
import { say } from "catboat/said";

export { route } from "catboat/route";
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// a route opened starts with nothing said
addEventListener("hashchange", () => say(""));

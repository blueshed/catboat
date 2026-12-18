import { register } from "./home-page.js";

register("Count words", (text) => String(text.match(/\S+/g)?.length ?? 0));

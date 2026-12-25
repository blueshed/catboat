A desktop at /: a note to write in, a bar of commands, and what the last one answered. The note is kept nowhere: it goes when the page is loaded again. Add a command by an assembly of one script, which says its button's words, and what it answers when given the note:

```js
import { register } from "./home-page.js";

register("Count words", (text) => String(text.match(/\S+/g)?.length ?? 0));
```

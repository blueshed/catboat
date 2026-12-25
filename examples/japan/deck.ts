// A deck by its pocket link (`/deck?link=…`), on a phone: read, and seen to change, with no sign-in.
import "catboat/doc";
import "catboat/said";

import "./components/a-card.ts";
import "./components/the-deck.ts";
import { views } from "./components/views.ts";

views(document.getElementById("open")!);

// Carried pocket deck (`/deck?link=…`): read-only live Deck · Timeline · Map view on a phone, no sign-in needed.
import "catboat/doc";
import "catboat/said";

import "./components/a-card.ts";
import { type JapanMap, wireDeckView } from "./components/japan-map.ts";
import "./components/the-deck.ts";

wireDeckView(
  document.getElementById("open")!,
  document.getElementById("here")!,
  document.getElementById("map") as JapanMap,
);

// The customer's page: read-only, no fields. Shows only their own order and its status as it happens.
import "lightsail/doc";
import "./components/the-order.ts";
import "./components/an-order-line.ts";

const no = document.getElementById("no")!;
addEventListener("no", (e) => (no.textContent = (e as CustomEvent).detail));

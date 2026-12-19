// Minimal runnable `AUTH` sign-in plugin for local development (`AUTH=./examples/auth/dev.ts`).
// Accepts any subject name without external verification — do NOT use in production.
import { here } from "catboat";
import type { SignIn } from "catboat/sign-in";

const FORM = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Sign in (dev)</title>
  </head>
  <body>
    <main>
      <h1>Sign in</h1>
      <p>Local development plugin: enter the account name bound to your invitation.</p>
      <form method="post" action="/sign-in">
        <label>Account <input name="subject" required autofocus /></label>
        <button type="submit">Sign in</button>
      </form>
    </main>
  </body>
</html>`;

export default function devSignIn(): SignIn {
  return {
    routes: (signedIn) => ({
      "/sign-in": async (req) => {
        if (req.method === "POST") {
          if (!here(req)) return new Response("not from here", { status: 403 });
          const v = (await req.formData()).get("subject");
          const subject = typeof v === "string" ? v.trim() : "";
          return signedIn(req, { issuer: "dev", subject });
        }
        return new Response(FORM, { headers: { "content-type": "text/html; charset=utf-8" } });
      },
    }),
  };
}

// A sign-in as a module, made from the settings: a stand-in for another's service, which says the account is whoever
// `?as=` names, after a wait. `WAITS` makes one that doesn't answer at once.
import type { SignIn } from "catboat/sign-in";

export default (settings: Record<string, string | undefined>) =>
  (settings.WAITS
    ? Promise.resolve({ routes: () => ({}) })
    : {
        routes: (signedIn) => ({
          "/sign-in": async (req) => {
            await Bun.sleep(5);
            const subject = new URL(req.url).searchParams.get("as") ?? "";
            return signedIn(req, { issuer: "stand-in", subject });
          },
        }),
      }) as SignIn;

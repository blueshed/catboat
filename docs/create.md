# Starting an app with `bun create`

How someone starts a [blank](../examples/blank/) app with one command, without cloning the library's repo or
publishing to npm. What blank and its assemblies are is in the [specification](spec.md); how each part works is
the [guide](guide.md).

## Why not `bun create blueshed/catboat`

Running `bun create` directly against this repo breaks in two ways:

1. **Package self-references break.** `bun create` rewrites `"name"` in [package.json](../package.json) from
   `"catboat"` to the target folder's name. Every example imports the library through `"exports"` under the
   name `"catboat"` (`catboat/app`, `catboat/doc`, `catboat/page.css`…); renaming `"name"` breaks those
   imports.
2. **The library's repo lands in the app.** `bun create` downloads the whole default branch: `src/`, `tests/`,
   `docs/`, `feedback/`, `CHANGELOG.md`, `todo.jsonl`, all five examples, and [bunfig.toml](../bunfig.toml) with
   its 100% coverage threshold.

## A companion template repo

Blank's own code stays here, and the library gives it as `catboat/blank` (`examples/blank/server.ts`, with its
page, look and favicon beside it). The template, `blueshed/blank`, is a small repo of its own that depends on
this one through GitHub and starts blank where it is:

```bash
bun create blueshed/blank my-app
cd my-app
bun run dev
```

`bun create` downloads the template, sets `"name"` in its `package.json` to `my-app`, runs `bun install`, and
starts git. No npm publish is needed: Bun installs `"catboat": "github:blueshed/catboat#v0.4.5"`, and an
import resolves through [package.json](../package.json)'s `"exports"` as TypeScript and CSS, with no build step.
A fix to blank's page reaches an app when its tag is moved on; nothing of blank is copied into it.

Blank's version is the catboat it is on, so a person can see which they run. A catboat version, once tagged and pushed, is taken to the template the same day: its `package.json`'s
`version` and its pin both to the new number, `bun install` for its `bun.lock`, its README's logo read at the
tag, the checklist below walked, and the template committed (`Blank 0.3.2, on catboat 0.3.2`), tagged the same,
and pushed. Railway tells every deploy from the template that an update is there when the template's `main`
changes; each takes it when its owner applies it, and keeps its store on its volume.

### Files in the template repo

- `main.ts`: two lines, so that how Blank starts is said once, in catboat (`examples/blank/start.ts`), and a new setting
  comes with a new version:

  ```ts
  import { start } from "catboat/blank/start";
  await start(import.meta.dir);
  ```

  Its store and files are in that folder unless its settings say where: `BLANK` and `FILES`; PostgreSQL, when
  `POSTGRES_URL` or `DATABASE_URL` is set (unless `BLANK` names a SQLite file); Google Cloud Storage, when `GCS_BUCKET`
  is; and S3, for the files, when `S3_BUCKET` is. On your own machine it says the first member's link and the agent's
  door.

- `package.json`: `dev` (`bun --watch main.ts`) and `start` (`NODE_ENV=production bun main.ts`), its
  `version` and catboat at the same tag, and `@types/bun`.
- `tsconfig.json`: this repo's, and catboat's declarations of `.sql` and `.md` imports
  (`node_modules/catboat/src/*.d.ts`), which a type check of the app doesn't otherwise see.
- `.env.example`: blank's settings only (`ROOT_TOKEN`, `WRITER_TOKEN`, `LINK_KEY`, `AUTH`, `TRAIL`, `PORT`, `BLANK`,
  `POSTGRES_URL`, `POSTGRES_SCHEMA`, `POSTGRES_TRIAL_URL`, `FILES`, `S3_*`, `GCS_BUCKET`, `GCS_PREFIX`,
  `SWEEP_FILES`, `NODE_ENV`).
- `.gitignore`: `node_modules`, `.env`, `*.sqlite*`, `files`.
- `gcp/deploy.sh`, `gcp/setup.sh`, `gcp/Dockerfile`, `app.json`, `google.md`: Google Cloud Run deployment scripts and
  guide (container file kept under `gcp/` and built remotely via Cloud Build or `app.json`'s `prebuild` hook so
  Railway never switches off its `package.json` builder).
- `README.md`: starting it, giving an agent the door, and getting in on Railway, Google Cloud or
  [Nibrun](https://github.com/blueshed/blank#on-nibrun).

`"private": true` in [package.json](../package.json) only stops `npm publish`; it doesn't stop a GitHub install.

## Try it on Railway

The template repo is also a Railway template, published as `blank` at
[railway.com/new/template/blank-template?referralCode=trvYvZ](https://railway.com/new/template/blank-template?referralCode=trvYvZ), with a **Deploy on Railway** button
in the repo's README. The button opens a preconfigured deployment in the visitor's Railway account.
Railway generates the secrets and gives each new app its own store.

For a trial from a terminal, see [Railway without an account](https://github.com/blueshed/blank#railway-without-an-account).
That starts a temporary VM. The instructions below describe the published template.

### The template

One service, from the template repo:

- **Start command:** none set; Railway runs the repo's `start` script, `NODE_ENV=production bun main.ts`.
- **A volume** mounted at `/data`: the store and its files live there, and survive a redeploy.
- **Variables:**

  | Variable       | Value                | Why                                                                    |
  | -------------- | -------------------- | ---------------------------------------------------------------------- |
  | `NODE_ENV`     | `production`         | no default tokens, and no link printed at the start                    |
  | `BLANK`        | `/data/blank.sqlite` | the store, on the volume                                               |
  | `FILES`        | `/data/files`        | the files people keep, on the volume                                   |
  | `ROOT_TOKEN`   | `${{secret(32)}}`    | the first member's link, `/in/<ROOT_TOKEN>`: made anew for each deploy |
  | `WRITER_TOKEN` | `${{secret(32)}}`    | the agent's door, `/mcp/<WRITER_TOKEN>`, that writes assemblies        |
  | `LINK_KEY`     | `${{secret(32)}}`    | links sealed in the store (unsaid, they are kept as they are)          |

  `${{secret(32)}}` is a Railway template function: each deploy gets its own random value.

### How it was made

From a project of its own, never `simple`, which holds lists too, and live's tokens:

1. A project with the one service from `blueshed/blank`, its volume at `/data`, a public domain, and the
   variables above, each secret written as `${{secret(32)}}` (Railway makes a value for it there too). Its first
   start, before the volume was attached, stopped: `/data` wasn't there.
2. `railway templates create --project <id>` clones it into an unpublished template. The secrets come as
   `${{secret(32)}}`; the plain values (`BLANK`, `FILES`, `NODE_ENV`) come empty, for the visitor to fill.
3. In Railway's template editor: the plain values, a description on every variable (publishing asks for one),
   and the name, icon and description in its Settings. Each edit is only staged, and the deploy page doesn't see
   it, until **Apply** at the top of the editor's canvas is clicked; a narrow window hides that bar.
4. `railway templates publish <id> --category Starters --description … --readme-file … --image …`. The overview
   needs Railway's sections (`railway templates publish` names a missing one), and loses anything written in
   `<…>`. The overview is kept in the template repo as `railway.md`; `railway templates update <id>
--readme-file railway.md` sends a change. The icon is blueshed's mark,
   `https://www.blueshed.co.uk/static/images/mark.png`.

The project it was made from isn't needed after: the template is a copy. Every variable is read in the editor
before publishing: a token there is in every deploy.

### After the click

Production prints no link, so the template's overview says how in: open the service's **Variables** in Railway,
copy `ROOT_TOKEN`, and go to `https://<the service's domain>/in/<ROOT_TOKEN>`. The page then shows the command
that gives Claude its door, `https://<the service's domain>/mcp/<WRITER_TOKEN>`.

### What a visitor's account allows

From Railway's pricing pages (December 2026):

- A new account has a 30-day trial with a one-time $5, then the Free plan: $5 of use a month, no card.
- Free and trial accounts have one volume of 0.5 GB: enough for a store of lists and their words, not for many
  pictures.
- On the Free plan a service sleeps after 5 to 10 minutes with nothing going out, and wakes on the next request.
  Railway counts a WebSocket held open as staying awake; a page left open holds one.
- Volumes made on a trial account are deleted 30 days after its credits end, unless the account is upgraded.
- A deploy runs from the template's repo until the visitor ejects it (**Upstream Repo** in the service's
  settings) into a copy of their own.
- A published open-source template earns a share of what its deploys spend (Railway's kickback program).

### Growing onto Railway PostgreSQL and S3 / R2

When a Railway SQLite Blank app outgrows one replica or one volume:

1. Add a PostgreSQL service to the project, and give Blank's service its address: a variable `DATABASE_URL` whose value
   is the reference `${{Postgres.DATABASE_URL}}` (`Postgres` is that service's name). An S3 / Cloudflare R2 bucket is
   optional (`S3_BUCKET`, `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`). Leave
   `BLANK=/data/blank.sqlite` set while migrating so the running app stays on SQLite until you switch over.
2. Make the role a draft's SQL is tried as, which Blank needs before an assembly may hold SQL here, and say its address in
   `POSTGRES_TRIAL_URL`: what it may and mayn't have is [the skill's](../.claude/skills/catboat/reference/blank.md#blank-on-postgresql)
   (Trial isolation).
3. Take a clean copy of `/data/blank.sqlite` (and `/data/files` if moving uploads to S3/R2) and, from a checkout of
   catboat at the app's version (the template hasn't the script), run:
   `bun run blank:to-postgres blank.sqlite ./pg-export --files-from ./files`, with `DATABASE_URL` set in its environment.
   This copies `member`, `catboat_link` (preserving IDs and `LINK_KEY`-sealed tokens), auth/file/trail tables, each member's cells, sources
   and credentials, and every app table + row + FK + named check + index + sequence into PostgreSQL, copies kept files to `Bun.s3`, and exports live
   `*.js`, `*.css`, `*.needs.json`, `places.json`, original `sqlite-sql/*.sql`, and `MIGRATE.md` to `./pg-export`.
4. Remove `BLANK` from the Railway service's variables (keeping `ROOT_TOKEN`, `WRITER_TOKEN`, `LINK_KEY`, `DATABASE_URL`,
   `POSTGRES_TRIAL_URL` and `S3_*`). Blank restarts on PostgreSQL with every existing member and agent link working immediately.
5. Translate `./pg-export/sqlite-sql/*.sql` to PostgreSQL in `./pg-export/*.sql`, run, from the same checkout,
   `bun run blank:in <writer-door> ./pg-export "PostgreSQL views and triggers"`, verify in Preview against the migrated
   rows, and approve.

## Try it on Google Cloud Run

The template repo carries `./gcp/deploy.sh`, `./gcp/setup.sh`, `gcp/Dockerfile`, and `google.md` beside Railway's
template — leaving Railway's zero-config `package.json` build untouched (no root `Dockerfile`). Rather than relying on
Google's Cloud Run Button wizard (whose project picker cannot create a new project inline), an AI coding agent with
`gcloud` — or a person in a terminal — runs one command:

```bash
./gcp/deploy.sh --project my-blank-app --create-project --region europe-west2
```

- Creates the GCP project if `--create-project` is passed and links the account's open billing account.
- Enables `run.googleapis.com`, `cloudbuild.googleapis.com`, `artifactregistry.googleapis.com`, `storage.googleapis.com`,
  `secretmanager.googleapis.com`, and `iam.googleapis.com`.
- Builds `gcp/Dockerfile` remotely via Cloud Build into Artifact Registry (using a temporary `cloudbuild.yaml` so the
  repo root stays free of a `Dockerfile`).
- Runs `gcp/setup.sh precreate` to create a private GCS bucket (`gs://<project>-<service>-data`) with uniform
  bucket-level access and public access prevention, a dedicated runtime service account granted only
  `roles/storage.objectUser` on that bucket and `roles/secretmanager.secretAccessor` on its secrets, and URL-safe
  `ROOT_TOKEN`, `WRITER_TOKEN`, and `LINK_KEY` values in Secret Manager (reusing existing secrets on re-deploy).
- Deploys Cloud Run with `--max-instances=1`, `--no-use-http2`, `/_ready` startup/liveness probes
  (`periodSeconds=5,timeoutSeconds=4,failureThreshold=12`), `GCS_BUCKET`, and Secret Manager bindings.
- Runs `gcp/setup.sh open` to fetch `<service>-root-token` directly in the shell and open
  `https://<service-url>/in/<ROOT_TOKEN>` in the local browser without printing the token to stdout or agent logs.
- Re-running `./gcp/deploy.sh` against the same project rolls out a new revision with cooperative `K_REVISION` lease
  handoff (~10 s on the predecessor's renewal tick) so the GCS store, assemblies, and uploaded files survive unchanged
  and open browser tabs reconnect: one open since an earlier version is asked to load the page again.
- `app.json` remains in the repo for visitors who already have a GCP project with billing linked and prefer Cloud Shell.

## Checklist before sharing

Walk this in a fresh folder as a visitor (not inside this repo), once its tag (`v0.4.5`) is pushed:

1. Run `bun create blueshed/blank try-blank && cd try-blank`.
2. Confirm `bun install` fetches `github:blueshed/catboat#v0.4.5`, and not catboat's `devDependencies`
   (`@happy-dom/global-registrator`), which a folder install (`file:`) does bring.
3. Run `bun run dev` and open the printed link; `bun check` finds no type errors.
4. Give an MCP client the printed door (`claude mcp add --transport http blank <door>`), ask it to write an
   assembly, click **Preview** to see it in the frame, and click **Approve**.
5. Start it as production (`NODE_ENV=production ROOT_TOKEN=… WRITER_TOKEN=… bun run start`): it says only its
   address; without `ROOT_TOKEN` it won't start.
6. Deploy it with the Railway template, sign in with `ROOT_TOKEN` from its Variables, and see the store kept on
   the volume across a redeploy.

Walked from a folder install of this repo (12 Dec 2026): steps 3 to 5 hold, but for **Approve**, which is a
person's; the favicon is bundled from inside `node_modules`. Walked from GitHub once `v0.1.0` was public (12 Dec
2026): steps 1 to 3 hold, and the install brings catboat, `@types/bun` and its types only. Step 6 from the
template's Deploy button: it builds and starts, refuses `/in/foo`, signs in with its own `ROOT_TOKEN`, shows the
command for Claude, and its door answers as catboat; an assembly written through its door is still waiting after
a redeploy.

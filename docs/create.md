# Starting an app with `bun create`

Someone starts a [blank](../examples/blank/) app with one command, from a template, [`blueshed/blank`](https://github.com/blueshed/blank):

```bash
bun create blueshed/blank my-app
cd my-app
bun run dev
```

This says what the template holds, where it runs, and what to check before a version of it is shared. Blank itself is in
[Grown from blank](../.claude/skills/catboat/reference/blank.md). The order of a release is the `releasing-catboat` skill's.

## The template

Blank's code stays in this repository, which gives it as `catboat/blank`. The template depends on it through GitHub, as
`"catboat": "github:blueshed/catboat#v0.6.0"`, so nothing of blank is copied into an app, and there is no npm publish and no build
step. Its version is that of the catboat it is on, and both move together.

`bun create blueshed/catboat` isn't a way to start: it would bring this whole repository, and rename the package that every
example imports as `catboat`.

It holds:

- `main.ts`, two lines, so that how Blank starts is said once, in `examples/blank/start.ts`:

  ```ts
  import { start } from "catboat/blank/start";
  await start(import.meta.dir);
  ```

- `package.json`: `dev` (`bun --watch main.ts`), `start` (`NODE_ENV=production bun main.ts`), its `version`, catboat at the same
  tag, and `@types/bun`.
- `tsconfig.json`: this repository's, and `node_modules/catboat/src/*.d.ts`, without which a type check doesn't know `.sql` and
  `.md` imports.
- `.env.example`: Blank's settings alone: `ROOT_TOKEN`, `WRITER_TOKEN`, `LINK_KEY`, `LINK_HOST`, `AUTH`, `TRAIL`, `PORT`, `BLANK`, `POSTGRES_URL`,
  `POSTGRES_SCHEMA`, `POSTGRES_TRIAL_URL`, `FILES`, `S3_*`, `GCS_BUCKET`, `GCS_PREFIX`, `SWEEP_FILES`, `NODE_ENV`.
- `.gitignore`: `node_modules`, `.env`, `*.sqlite*`, `files`.
- `README.md`: starting it, giving an agent its way in, and Railway, Google Cloud and Nibrun. `railway.md`, `google.md` and
  `NIBRUN.md` have each at length.
- `gcp/` and `app.json`: Google Cloud's. No `Dockerfile` stands at the root, or Railway would build with it in place of
  `package.json`.

## Railway

The template repository is also a
[Railway template](https://railway.com/new/template/blank-template?referralCode=trvYvZ), behind the **Deploy on Railway** button in
its README. It has one service, with no start command set (Railway runs `start`), a volume at `/data`, and these variables:

| Variable       | Value                | Why                                                 |
| -------------- | -------------------- | --------------------------------------------------- |
| `NODE_ENV`     | `production`         | no default tokens, and no link printed at the start |
| `BLANK`        | `/data/blank.sqlite` | the database, on the volume                         |
| `FILES`        | `/data/files`        | the files people keep, on the volume                |
| `ROOT_TOKEN`   | `${{secret(32)}}`    | the owner's sign-in link, `/in/<ROOT_TOKEN>`        |
| `WRITER_TOKEN` | `${{secret(32)}}`    | the agent's MCP endpoint, `/mcp/<WRITER_TOKEN>`     |
| `LINK_KEY`     | `${{secret(32)}}`    | what links and credentials are encrypted with       |

Railway makes a new value for each `${{secret(32)}}` in each deploy. Production prints no link, so the owner copies `ROOT_TOKEN`
from the service's **Variables** and opens `https://<domain>/in/<ROOT_TOKEN>`.

A deploy pinned to a commit is told of an update when the template's `main` changes. Its owner applies it, and the volume stays.

### Changing the Railway template

- An edit in Railway's template editor is only staged until **Apply**, at the top of its canvas, is clicked. A narrow window
  hides that bar.
- Read every variable before publishing: a token written there is in every deploy. A secret is always `${{secret(32)}}`.
- Its overview is the template repository's `railway.md`. Send it with `railway templates update <id> --readme-file railway.md`.
  Railway asks for sections of its own, and drops anything written in `<…>`.
- To make it again: a project of its own with the one service, volume, domain and variables above, then
  `railway templates create --project <id>`. The plain values come out of that empty, and are filled in the editor. Then
  `railway templates publish <id>`. The project isn't needed after.

### What a free account allows

From Railway's pricing pages, December 2026:

- $5 of use once, for 30 days, and then $5 a month, with no card.
- One volume of 0.5 GB: enough for words, not for many pictures.
- A volume made on a trial account is deleted 30 days after its credits end, unless the account is upgraded.
- On the Free plan a service sleeps after 5 to 10 minutes with nothing going out, and wakes at the next request. An open page
  keeps it awake. Compute's timed sources don't run while it sleeps.

### Growing onto Railway PostgreSQL and S3 / R2

When a Blank on Railway outgrows one server or one volume, it is
[moved to PostgreSQL](../.claude/skills/catboat/reference/blank.md#moving-a-blank-from-sqlite-to-postgresql). On Railway:

1. Add a PostgreSQL service to the project. Give Blank's service a variable `DATABASE_URL`, whose value is
   `${{Postgres.DATABASE_URL}}` (`Postgres` is that service's name). For files in a bucket, give it `S3_BUCKET`, `S3_ENDPOINT`,
   `S3_REGION`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`. While `BLANK` is set, Blank stays on SQLite.
2. Make [the role that an assembly is tried as](../.claude/skills/catboat/reference/blank.md#blank-on-postgresql), and set its address
   as `POSTGRES_TRIAL_URL`.
3. Follow the steps of the move, with copies of `/data/blank.sqlite` and `/data/files`. To start Blank on PostgreSQL, delete
   the variable `BLANK`.

## Google Cloud Run

Someone with `gcloud`, or their agent, runs one command in the template's folder:

```bash
./gcp/deploy.sh --project my-blank-app --create-project --region europe-west2
```

It makes the project, builds the image there, keeps the three tokens in Secret Manager and the database and files in a private
bucket, starts one instance, and opens the owner's link in the browser without printing it. Run again, it puts a new version in
place, and the bucket stays. Each step is in the template's
[`google.md`](https://github.com/blueshed/blank/blob/main/google.md).

`app.json` is for someone who already has a project with billing, and uses Cloud Shell.

## Checklist before sharing

Walk this as a visitor, in a fresh folder outside this repository, once the tag `v0.6.0` is pushed:

1. `bun create blueshed/blank try-blank && cd try-blank`.
2. `bun install` brought `github:blueshed/catboat#v0.6.0`, and not catboat's `devDependencies` (`@happy-dom/global-registrator`).
   An install from a folder (`file:`) does bring those.
3. `bun run dev`, and open the printed link. `bun check` finds no type errors.
4. Give an MCP client the printed address (`claude mcp add --transport http blank <address>`), and ask it to write an assembly.
   See it in **Preview**. A person clicks **Approve**.
5. Start it as production (`NODE_ENV=production ROOT_TOKEN=… WRITER_TOKEN=… bun run start`): it says only its address. Without
   `ROOT_TOKEN` it doesn't start.
6. Deploy it from the Railway template. `/in/foo` is refused, `ROOT_TOKEN` from its Variables signs in, and the database is there
   after a redeploy.

# Browser tests

Playwright signs in as an administrator and two machinists and works through a
made-up 140-part season: claiming, CAM, QC, finishing, printing, bulk actions,
stealing, assigning, notes, files, alerts, hiding a robot, sync settings and review, phone layout, and
many people writing at once. Everything runs in Docker on your machine. It never reads `.env.local` or
contacts production, Onshape, Slack, or email.

## Running

Start Docker Desktop, then install the browser once:

```powershell
npx playwright install chromium
```

```powershell
npm run e2e
```

The first run downloads the Supabase images (about 4 GB). After that the suite
takes two to three minutes, plus the app build. Add `-- --ui` to watch and replay it,
or `-- --project=shop` for one group. Each group first syncs a new season.

To click around by hand, run `npm run e2e:serve` and open
<http://localhost:3190>. After at least one test run, the accounts and
passwords are in `e2e/.output/run.json`. While it is running, `npm run e2e`
tests that server, so restart it after changing app code.

Both commands leave a build in `.next` that points at the local database. Run
`npm run build` again before using `npm start` for anything else.

## Data

Tests never delete anything: each run adds its own numbered season, so earlier
ones pile up. Writes read the whole shop, so after ten or so runs they get
noticeably slower. New migrations are added to the existing database, but editing
an old one, or upgrading the `supabase` package, can need a fresh start. To erase the local test database:

```powershell
npx supabase stop --no-backup --workdir e2e/stack
```

To stop the containers and keep the data, leave out `--no-backup`.

## Layout

- `support/stack.mts` starts Supabase, installs the schema in the production
  runbook's order, and refuses any address that isn't this machine.
- `support/season.mts` builds the season and sends it through the same database
  functions the Onshape sync uses. `SCENARIO_PARTS` gives each test its own part,
  so tests can run at the same time.
- `support/fixtures.mts` has the signed-in pages and shared steps.

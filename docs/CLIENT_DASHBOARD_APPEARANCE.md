# Client dashboard appearance

The client overview supports Classic (existing default), Donut, Bento, Compact, Dark, and Action center. Each layout reads the existing authenticated Hubstaff overview and workflow responses. The rest of the client portal, saved AI reports, credits, permissions, and detailed Monthly Time page are unchanged.

## Configure

1. Open **Admin → Dashboard Appearance** (also linked under Assistant Settings → Related settings).
2. Choose a client account.
3. Select a visual layout card. Switch Desktop, Tablet or Mobile to preview its responsive arrangement with illustrative figures.
4. Select **Save dashboard style**. The setting is specific to that client and applies on the next dashboard load. No AI test or publishing step is needed.
5. To revert, select Classic and save. Existing clients remain on Classic until changed.

The dark style is scoped to the overview, not the entire portal. The review link opens the first review stage with waiting tasks (or the first available review stage), without approving any tasks.

## Additive database setup

Style preferences are stored in a dedicated table `public.portal_client_dashboard_appearance`. Existing rows and assistant configurations are not edited. The default before migration is Classic, and the admin UI disables saving until the table is available.

Run against an approved development/staging database first. The migration uses the existing `DATABASE_URL` in `.env.local`. Confirm the target database name without displaying its credentials:

```powershell
node --env-file=.env.local -e "console.log(decodeURIComponent(new URL(process.env.DATABASE_URL).pathname.slice(1)))"
npm run dashboard-appearance:migrate -- --confirm-database YOUR_DATABASE_NAME
```

For an explicitly approved remote database, add `--allow-remote`. The script verifies the database identity, uses a transaction and an advisory lock, and only creates the new table if missing. The connecting role must be permitted to create the table and reference the existing clients table. If migrations use a separate owner, the runtime role needs SELECT, INSERT and UPDATE privileges on this new table. Do not run the migration on an unapproved production target. Restart or reload the application after successful setup. No new environment variables, dependencies or Python backend update are required.

## Verification

```powershell
npm run test:dashboard-appearance
npm run lint
npm run build
npx playwright test --config tests/client-readiness/playwright.config.mjs dashboard-appearance.spec.mjs portal.spec.mjs
```

The model/repository tests cover the supplied sample calculation, null versus zero, over-budget handling, recurrence, review coverage, allowed styles, cross-client preference isolation, stale saves, and missing-table fallback. The isolated browser fixtures cover switching styles, the save payload, responsive previews, live fixture values, and opening the corresponding review stage.

Review each layout locally at desktop, tablet and narrow mobile widths. Check an hour-only budget, a monetary budget, a missing budget, and zero or unavailable review counts. Test a real admin save and a different client's dashboard in a disposable/staging database before production rollout.

Security: the save route requires the existing authenticated active admin context, trusted origin and admin operation audit. The client page reads the preference using the client ID from its authenticated portal context; there is no client-facing style mutation or tenant selector. No additional Hubstaff or AI tool permissions are granted.

# Integrata Documents — working rules

Document management as a product of its own: workspaces, folders, folder access, versions, search, audit. The spec
is `docs/SPEC.md` (release plan: step 2 = this skeleton; step 3 = documents). How other products connect:
`docs/CONNECTING-PRODUCTS.md`.

## Integrata Standard (read first)

This product follows the **Integrata Standard** — `integrata-platform/STANDARD.md` and `GLOSSARY.md`
(https://github.com/rsambamurthy/integrata-platform).

- Import the standard, never copy it: screens from `@integrata/ui`, server set-up from `@integrata/server-kit`, public
  API and webhooks from `@integrata/api-kit` (from step 5). If a second product would need it, it goes into a kit first.
- Kits are pinned by release commit in package.json (server-kit 0.11.0, ui 0.6.2).
- TypeScript strict, zod on every input, Drizzle with versioned migrations, pg-boss jobs, pino logs, tests with every change.
- Plain English on screens, sentence case; dates `10 Dec 2026`; money with currency (INR with Indian grouping).
- 404 for anything a person may not see; at most 20 problems in an error; every change in the audit log.

### Differences from the Integrata Standard
- Product accent `#b45309` (amber) is set in `web/src/app.css` until it is added to the kit's token list (STANDARD.md §2.2).
- The Documents nav icon uses the kit's `orders` icon until the kit has a folder icon.

## Reuse, never duplicate (standing rule from the product owner)

Build anything needed twice once, and use it from both places. Search before writing a helper.

### Where the shared pieces live
- **From the kit:** sessions (`createSessions`), passwords, audit log (`createAudit`, table `kit_audit_log`, append-only),
  mailer, two-step codes (`newTotp` / `verifyTotp`), Integrata sign-in (`integrataRoutes`, `matchIntegrataUser`), rate
  limits, permissions engine (`definePermissions`), storage (`createStorage`, from step 3). Set up once in
  `server/src/lib/context.ts` (`sessions`, `platformSessions`, `audit`, `record`, `mailer`, `secrets`, `integrata`).
- **Permissions:** one catalogue, `server/src/lib/permissions.ts` (codes `area.action`, built-in roles). Screens read the
  person's permissions from `/api/auth/me`; never re-type them on the web side.
- **Plan features:** `server/src/lib/features.ts`. **Plans and prices:** rows in `plans`, edited in the platform console;
  `lib/plans.ts` has only the starting rows (`ensurePlans` never overwrites), `effectiveLimits` = workspace deal →
  price lock (prices when subscribed, until renewal) → plan.
- **Workspaces, people, roles, invites:** `server/src/services/workspaces.ts` — every route uses these rules.
- **Who is asking:** `services/access.ts` (`signedIn` sets `req.me`; `can(permission)`).
- **Two-step for people and platform staff:** `services/twoStep.ts` (one set of rules).
- **Routes:** `routes/auth.ts` (sign-up, sign-in, two-step, invites, switch, Integrata; `/api/me`), `routes/admin.ts`
  (Administration), `routes/platform.ts` (platform console, its own cookie `dm_platform`, two-step always).
- **Screens:** `web/src/Shell.tsx` (AppFrame: work first, then Administration), `web/src/pages/…`, platform console in
  `web/src/pages/platform/Platform.tsx`. Session: `web/src/lib/session.tsx`; API calls: `web/src/lib/api.ts`.

## Conventions
- Tests: `npm test` (needs Postgres; `TEST_DATABASE_URL`), browser `npm run e2e` against a running server with
  `E2E_HOOKS=1` (never in production). Test helpers: `server/tests/helpers.ts` (`signUp`, `browser`, `inviteToken`).
- Schema changes: edit `server/src/db/schema.ts`, then `npx drizzle-kit generate --name <what>`. The kit's tables run
  first (`runKitMigrations`, recorded in `kit_migrations`), then `drizzle/`. Both run on start.
- Platform staff are added from the command line: `node server/dist/cli.js staff add <email> "<name>"`.
- Nothing is deployed without the owner's go-ahead. Secrets only in Railway variables.

# Integrata Documents

Document management for companies and associations: folders, who can see what, versions, search, and a full record
of who did what. Part of the Integratatech.ai product family; other products connect through its public API.

Spec: [docs/SPEC.md](docs/SPEC.md) · Working rules: [CLAUDE.md](CLAUDE.md)

## Running it locally

```bash
npm install
cp .env.example .env            # set DATABASE_URL and SECRETS_KEY (openssl rand -base64 32)
npm run build && npm start      # API and screens on :4600 (migrations run on start)
npm run dev & npm run dev:web   # or: API with reload on :4600, screens on :5180
node server/dist/cli.js staff add you@integratatech.ai "Your name"   # platform console at /platform
```

Tests: `npm test` (Postgres; set `TEST_DATABASE_URL`), `npm run e2e` (against a running server started with `E2E_HOOKS=1`).

## Deploying (Railway)

Dockerfile build, health check `/api/health`. Variables: `DATABASE_URL`, `PUBLIC_URL`, `SECRETS_KEY`, `SMTP_URL`,
`MAIL_FROM`, `PLATFORM_ALERT_EMAILS`, and for Sign in with Integrata `INTEGRATA_ISSUER` / `_CLIENT_ID` / `_CLIENT_SECRET`.
Storage and virus-scan variables arrive with release step 3.

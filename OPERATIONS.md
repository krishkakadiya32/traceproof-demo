# TRACEPROOF commercial demo operations

## Local review on Node 24.19.0

Run these commands inside the separate demo checkout. Enquiries and hosted trial storage stay off with no environment settings.

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run build
npm.cmd test
npm.cmd start
```

Open the [homepage](http://127.0.0.1:3093/), [decision studio](http://127.0.0.1:3093/decision), [guided demo](http://127.0.0.1:3093/demo) and [Professional](http://127.0.0.1:3093/professional). Use HTTPS or a loopback address for browser verification. The public asset allowlist excludes the database, administrative commands, configuration, tests, screenshots and mathematical source.

### Resume the existing local review

If the ignored files `secrets/local-review.sqlite` and `secrets/local-review.txt` are already present, use the saved invitation. After stopping the existing preview, start it again from this checkout in a clean local PowerShell session.

```powershell
$env:DEMO_BIND = '127.0.0.1'
$env:TRIAL_DB = (Resolve-Path ./secrets/local-review.sqlite).Path
$env:ENQUIRY_VERIFIED = '0'
npm.cmd start
```

### Local invitation

Stop the local service before changing its environment. Run this once for a new local test identity. The command prints a confidential invitation. Never share a production key in logs, Git, chat or URLs. Use a protected directory and keep the same path on subsequent starts. The path below is in the ignored local demo folder.

```powershell
New-Item -ItemType Directory -Force -Path ./secrets | Out-Null
$env:TRIAL_DB = Join-Path (Resolve-Path ./secrets).Path 'customers.sqlite'
node demo/invite.mjs review-team
npm.cmd start
```

On later starts set `TRIAL_DB` to that same file and run `npm.cmd start`. To replace a lost key use `node demo/invite.mjs review-team --rotate`. Rotation invalidates the old key while preserving the usage count and existing proof bundles. Local SQLite is intentionally unavailable under Render, production mode and all-interface binding.

### What counts

- A person handling invitations verifies each business and uses one stable, non-personal customer reference. Keep the customer-to-reference mapping in the operator's existing controlled records. Never allocate a second identity to renew a trial. No anonymous sign-up or browser ID can create an allowance.
- The count follows that invitation across days, devices and browser resets. Anyone with the key can use the shared allowance. Identity verification and deduplication across different invitations are operator responsibilities. The trial is for invited US and UK businesses. Region selection does not establish residency.
- One accepted, verified optimum uses one slot, even for a repeated request made intentionally after the previous success. A changed scenario that is freshly solved counts. Comparing already saved plans, replaying, exporting, entering data and viewing examples do not. Validation failures, infeasible models, worker failures and incomplete results are uncharged.
- Each request carries the last observed count. The server reads the authoritative value, validates a bounded model and passes it to an isolated worker. Only a complete, independently checked optimum can reach the conditional counter increment. Concurrent attempts at the same slot cannot both receive a solution. A failed ledger operation releases no result. Refresh the counter after a lost response. A disconnect after the commit may consume a slot without delivering the response. Inputs are deliberately unavailable for server recovery.
- Preserve the ledger across upgrades and rollbacks. Retain aggregate account counts and verification keys for the trial lifetime. Losing the database, resetting counts or assigning duplicate identities breaks lifetime enforcement. Restore backed-up counts and reconcile any newer commits before reopening trials.

## Hosted trials on Render and Neon

The original `91cb7e9` supports local SQLite and HTTPS PostgREST only. The direct PostgreSQL adapter in this revision uses `pg` with a two-connection pool. Release this revision only after approval. Keep the original checkpoint available for recovery. Rolling back to it disables direct PostgreSQL trials.

### Required configuration

| Setting | Purpose |
| --- | --- |
| `DATABASE_URL` | Secret PostgreSQL URI for the dedicated `tp_trial_api` role in the correct database on the intended Neon branch |
| `NODE_ENV=production` | Hosted operation |
| `NODE_VERSION=24.19.0` | Tested runtime, also pinned in the checkout |
| `DEMO_BIND=0.0.0.0` | Render web service binding |
| `PORT` | Supplied by Render |
| `TRIAL_DB`, `TRIAL_RPC_URL`, `TRIAL_RPC_TOKEN` | Leave unset for the Neon adapter. Conflicting configurations disable trials. |

The [Blueprint](render.yaml) declares the secret with `sync: false`. Existing Blueprint services keep their separately configured value. An existing owner URL must be replaced privately with the restricted login URL before deployment. Never put a connection string into code, a command line, a ticket, logs, a screenshot, a static asset or chat. No new PostgREST service, API key or AI configuration is needed. Enquiry settings are independent.

### Database preparation requiring approval

1. Verify the target project, branch and **dedicated** database in Neon. Record a recovery point and confirm backup and retention arrangements. Use the database owner with permission to create roles through a trusted direct connection for migrations. Keep this identity outside Render. Check for existing roles and objects first. SQL roles are branch-wide. Stop on an unexpected collision or partial installation.
2. For an empty database apply [migration 1](demo/trial.sql) exactly once. This creates the private table, the original conditional-update function and a legacy non-login role. If that exact schema is already installed, preserve the existing rows, counters, fingerprints and signing secrets. Skip migration 1.
3. Review and apply [migration 2](demo/neon.sql) once as the same owner. It creates a new login without a password and grants access to the reviewed function. It revokes PUBLIC rights to create schemas and temporary objects in this database and to create objects in the public schema. These changes affect other users in the same database. Never apply this migration to a shared database. The login has no group membership, private schema access, direct table access or administrative privileges. The role has a connection limit of five. The calculation cap is enforced independently by the table and function.
4. Use an approved secure administrator session to set the new login's password, for example with the interactive psql command `\password tp_trial_api` and SCRAM authentication. Do not paste passwords into SQL. Avoid a console-created owner role. [Neon's SQL role guide](https://neon.com/docs/manage/roles) explains the privilege difference.
5. In the operator's private secret store construct the role-specific PostgreSQL URL using the selected branch host and database. Percent-encode reserved characters. Choose a [pooled endpoint](https://neon.com/docs/connect/connection-pooling) for the service, or a direct endpoint within the connection budget. Prefer `sslmode=verify-full&channel_binding=require`. The adapter also accepts the Neon default `sslmode=require&channel_binding=require` and still verifies the certificate and host. If channel binding is required, it rejects connections without SCRAM-SHA-256-PLUS. Only `sslmode`, `channel_binding` and `sslrootcert=system` are recognized URI options. Follow [Neon's TLS guidance](https://neon.com/docs/connect/connect-securely).
6. Before rollout, run `npm run db:check` from an authorized, trusted Node 24 environment with the role-specific secret already injected as `DATABASE_URL`. This command checks the catalog without reading customer records or charging a slot. It verifies TLS, effective permissions, the persistent table and keys, the five-use constraint, and the original function body and access rules. The only output is a sanitized pass or failure. A failure blocks release. The command requires neither an interactive Render shell nor an owner password. Do not assume a Render Free shell is available.
7. With approval, update the Render secret through controlled settings. Saving changes or synchronizing a Blueprint may start deployment. Check the selected Git revision and manual release controls first. The Blueprint targets `main`. The private backup branch alone does not update that branch. Nothing runs migrations at build time, startup or during requests.
8. After an approved release check `GET /health` for web service liveness and `GET /availability` for the trial flag. PostgreSQL readiness is checked for new connections and briefly cached for 30 seconds on success or five seconds on failure. Guided examples stay available while trials are offline. Use one dedicated synthetic customer to verify five successful calculations, lockout, free proof replay and persistence after restart. Exercise competing final-slot requests in an approved test environment. Do not use real customer allowances. Review provider limits and backup continuity before admitting customers.

A hosted trial never falls back to SQLite or an empty in-memory count. Render Free local storage cannot provide lifetime enforcement. The older PostgREST transport remains available only as an alternative configured with both `TRIAL_RPC_URL` and `TRIAL_RPC_TOKEN`. Never alternate between different databases for the same trial population.

### Repeat the isolated PostgreSQL tests

With PostgreSQL 17 or 18 binaries and OpenSSL installed, run `npm run test:postgres` outside Render. If the tools are outside PATH, set `POSTGRES_BIN` to the folder containing initdb, postgres and pg_ctl, and `OPENSSL_EXE` to the executable path. The test starts a disposable TLS cluster on loopback in the ignored cache, generates temporary credentials, tests both migrations and the real application, restarts the cluster, then removes it. It ignores the inherited hosted connection string. The normal build and `npm test` do not connect to any provider.

### Hosted customer provisioning

The database owner must verify the customer and allocate a stable opaque reference. Generate a 32-byte random lowercase hexadecimal key with a cryptographic generator. Store only its SHA-256 hex digest, calculated over the exact ASCII key string. Deliver the key privately. The local invitation command operates on local SQLite only. For PostgreSQL, use bound parameters in the owner's approved administrative client. Run the insert for enrolment or the update for rotation, never both.

```sql
INSERT INTO tp_private.trials (customer_id, token) VALUES ($1, $2);
-- For key rotation only, keep the same customer reference and signing key.
UPDATE tp_private.trials SET token = $2 WHERE customer_id = $1;
```

## Enquiries

Delivery is off by default. Do not activate it until the organization confirms the contact recipient, privacy terms, authentication and destination. The operator must verify retention practices and any required notices for the intended markets before live collection. The product does not assert legal compliance.

| Private environment setting | Purpose |
| --- | --- |
| `ENQUIRY_URL` | Company-controlled HTTPS webhook, without credentials, query parameters or redirects |
| `ENQUIRY_TOKEN` | Raw private bearer credential, at least 24 characters, with no spaces or Bearer prefix. For the reference receiver use 32 random bytes encoded as base64url without padding. |
| `ENQUIRY_RECIPIENT` | Public recipient name shown before consent |
| `ENQUIRY_PRIVACY_URL` | Published HTTPS privacy notice with contact and retention details, separate from the private webhook |
| `ENQUIRY_VERIFIED` | Set to `1` only after verifying the preceding settings and receiving approval to activate |

The form sends `type` (sales or pilot), `email`, `company`, `market`, `interest` and affirmative `consent`. The webhook must deduplicate by `Idempotency-Key` and return HTTP 2xx plus `{"accepted":true}` only after durable acceptance. It should acknowledge within five seconds. Redirects, timeouts and missing acknowledgements do not show success. No automated booking occurs. Do not enable request-body or authorization logging.

Leave the destination unset during preparation. Never place credentials in the Blueprint or the browser. With approval, test the company receiver privately using synthetic US sales and UK pilot requests. Confirm delivery in the target inbox, duplicate suppression, rejection of an invalid secret and the privacy link. Only then request activation. Confirm that `/availability` exposes just the enabled flag, display name and privacy URL under `contact`. To pause delivery, unset the activation flag in the running configuration. Verify a disabled response and the fallback in both dialogs after the approved configuration change takes effect.

## Data boundaries

The editor accepts up to four whole-unit products or services, each capped at 500 units, minimum combined output, an optional total cost budget and up to three capacity rows. Prices and resource rates allow up to two decimal places, between zero and 99,999. Limits and budgets can be up to 99,999,999. A cost goal needs a positive minimum. Annualisation, taxes, fixed charges and currency conversion are outside this model. The USD and GBP selector changes denomination only.

The worker retains only fixed example results. The trial ledger stores a customer reference, key fingerprint, per-account verification secret and counter. Custom data travels in JSON request bodies for processing and replay. It is never sent to the ledger, the enquiry system or an AI service. Keep downloaded reports, proof JSON and replay bundles private. The reopener validates the original authenticated bundle before replaying the mathematical proof. Individual decision and model files work with the existing independent checker.

Trial requests are capped at 4,096 bytes, sealed checks at 200,000 bytes, enquiries at 2,048 bytes and guided inputs at 256 bytes. The original isolated worker, memory limits, queue and deadline apply. The server enforces a shared budget and short-lived peer limits. Customers behind the same proxy can share a throttle. Invitation counts are separate. Enquiry protection includes a one-use challenge, minimum dwell time, expiry, a hidden trap, explicit consent, field limits and a separate submission throttle. Monitor abuse and delivery failures without collecting models or keys.

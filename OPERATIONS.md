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

## Render review, subject to separate approval

The [Blueprint](render.yaml) keeps automatic deployments off. The [Render Free documentation](https://render.com/docs/free) describes an ephemeral filesystem, no persistent disk for a free web instance and expiry of free Postgres databases after 30 days. Neither the local ledger nor expiring storage is suitable for a lifetime quota. No new service has been provisioned.

1. Review repository privacy and the tested commit. After explicit deployment approval, select the standalone demo repository on branch `main`, the free web plan, and Node 24.19.0. Check the build, start, binding and health settings against the Blueprint. Keep automatic deployment off. Never attach the private research repository.
2. A deployment with no external configuration serves the film, brochures, guided examples, Professional information and editor. Trial calculations and enquiries are disabled. Check `GET /health` and `GET /availability` separately. The latter reports feature configuration, without secrets, and does not prove remote connectivity.
3. For hosted trials, obtain separate authorization for a durable PostgreSQL database with an HTTPS PostgREST endpoint. The optional adapter is prepared locally only. Confirm retention, backups, service limits, jurisdiction, cost and privacy arrangements with the provider. Do not rely on a free plan unless its actual retention and allowances meet the requirement.
4. Review [demo/trial.sql](demo/trial.sql) with the database operator. Apply it once in the approved database as the owner. Configure PostgREST to use its dedicated `tp_demo` role for an authenticated server token. Expose only the `tp_trial` function to that role. Deny public execution and direct table access. Do not grant the demo owner credentials. Bind `TRIAL_RPC_URL` to the full HTTPS endpoint ending in `/rpc/tp_trial`, and `TRIAL_RPC_TOKEN` to the private, least-privileged bearer token. Keep secrets in the host's secret settings.
5. Before admitting customers, verify the live role permissions, expiry handling, persistence, retries and concurrent fifth-use behavior in an approved test environment. A request has a token hash and either a null lookup or an expected count. The RPC returns a single JSON object with integer `used` and a private `seal`, or JSON null on no match. No product inputs or contact details go to this store.
6. Exercise USD and GBP scenarios, the fifth-use lock, replay from a separate browser, PDF and XLSX downloads, privacy links and the unconfigured enquiry state. Verify that the media and both brochures still load. Roll back the application revision on regression, retaining the authoritative usage database.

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
| `ENQUIRY_TOKEN` | Private bearer secret of at least 24 characters |
| `ENQUIRY_RECIPIENT` | Public recipient name shown before consent |
| `ENQUIRY_PRIVACY_URL` | Published HTTPS privacy notice with contact and retention details |
| `ENQUIRY_VERIFIED` | Set to `1` only after verifying the preceding settings and receiving approval to activate |

The form sends `type` (sales or pilot), `email`, `company`, `market`, `interest` and affirmative `consent`. The webhook must deduplicate by `Idempotency-Key` and return HTTP 2xx plus `{"accepted":true}` after accepting the enquiry. Redirects, timeouts and missing acknowledgements do not show success. No automated booking occurs. Removing the activation flag disables delivery. Do not enable request-body or authorization logging. No real enquiry has been submitted during development.

## Data boundaries

The editor accepts up to four whole-unit products or services, each capped at 500 units, minimum combined output, an optional total cost budget and up to three capacity rows. Prices and resource rates allow up to two decimal places, between zero and 99,999. Limits and budgets can be up to 99,999,999. A cost goal needs a positive minimum. Annualisation, taxes, fixed charges and currency conversion are outside this model. The USD and GBP selector changes denomination only.

The worker retains only fixed example results. The trial ledger stores a customer reference, key fingerprint, per-account verification secret and counter. Custom data travels in JSON request bodies for processing and replay. It is never sent to the ledger, the enquiry system or an AI service. Keep downloaded reports, proof JSON and replay bundles private. The reopener validates the original authenticated bundle before replaying the mathematical proof. Individual decision and model files work with the existing independent checker.

Trial requests are capped at 4,096 bytes, sealed checks at 200,000 bytes, enquiries at 2,048 bytes and guided inputs at 256 bytes. The original isolated worker, memory limits, queue and deadline apply. The server enforces a shared budget and short-lived peer limits. Customers behind the same proxy can share a throttle. Invitation counts are separate. Enquiry protection includes a one-use challenge, minimum dwell time, expiry, a hidden trap, explicit consent, field limits and a separate submission throttle. Monitor abuse and delivery failures without collecting models or keys.

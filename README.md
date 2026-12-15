# TRACEPROOF customer demo

A Node.js 24 website for US and UK businesses with free guided decisions, a custom workspace for invited customers, and a Professional overview. The homepage and the guided demo use the same mathematical service. The animations illustrate the business context. The numerical plans are computed from the sample models.

## Run locally

Use Node.js 24.19.0 and its bundled npm. The server uses the pinned open-source pg driver for PostgreSQL. The guided examples require no account or API key. All fonts, artwork, video, captions and browser modules are local.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
npm start
```

Open [the cinematic homepage](http://127.0.0.1:3093/) or [the guided demo](http://127.0.0.1:3093/demo). The local default is 127.0.0.1 on port 3093. Stop the process with Ctrl+C. The build creates a disposable compression cache in `.cache/`. The server can also start without it.

## Custom decisions and Professional

Open [Create Your Own Decision](http://127.0.0.1:3093/decision) or [TRACEPROOF Professional](http://127.0.0.1:3093/professional). The editor is always available. Calculations require a provisioned customer invitation and an authoritative usage ledger. Each account has five successful custom optima in total. The two examples, saved reports, comparisons between existing results and proof rechecks are free.

Read the [deployment and operator guide](OPERATIONS.md) before issuing a local invitation or configuring hosted trials. Enquiries are disabled by default. No advanced private engines, customer accounts or service credentials are bundled. The [readiness audit](READINESS.md) describes the remaining launch gates.

## Present the product in a minute

| Time | What to show |
| --- | --- |
| 0–10 seconds | A business owner chooses a goal and an operating limit. TRACEPROOF calculates a feasible plan and checks whether a better allowed plan exists. |
| 10–25 seconds | Choose one case below. Explain the starting quantities and the decision metric. |
| 25–40 seconds | Select **Compare a change** and adjust just one limit. |
| 40–55 seconds | Select **Check the proof**, then **Recheck proof**. Use **Test a changed total** to see a copy fail. The original remains available to download. |
| 55–60 seconds | Ask which weekly decision the owner would like a second person to review. **Private pilot** prepares a checklist and optional local brief. |

**[US manufacturing](http://127.0.0.1:3093/demo#us/plan)** starts with 60 cutting hours and 35 finishing hours. The verified plan is 21 small shelves and 6 large, with $558.75 in illustrative weekly contribution. At 64 and 68 cutting hours, contribution is $596.25 because all finishing hours are in use. The cost of buying more hours is excluded.

**[UK distribution](http://127.0.0.1:3093/demo#uk/plan)** requires at least 35 cases. One standard crate and 11 large crates cost £218.75 and use 25 handling hours. Four standard and nine large cost the same and take 30 hours. A second objective breaks the tie. Select 36 cases to see the packing mix change.

The proof covers the supplied rules, amounts and objectives. A business must confirm its assumptions separately. These are illustrative calculations without customer outcome claims.

Use **Watch film** for the [90-second film](public/TRACEPROOF.mp4) with [English captions](public/film.vtt) and an on-screen transcript. The two linked print editions are [US Letter](public/brochure-US.pdf) and [UK A4](public/brochure-UK.pdf).

## Reports and downloads

Choose **Preview report** on a calculated plan, comparison, proof, or the homepage calculator. The inputs dialog also links to the same preview. Use the arrow buttons to review every page and the zoom button to read details. Use a secure browser context (HTTPS or the local loopback address) for the SHA-256 check.

- **Download PDF** saves a dated US Letter or UK A4 report. It covers the recommended quantities, unit economics, constraints, proof and model limits. The chart compares a changed setting with its starting plan. At the starting setting it shows each item's share of the total.
- **Excel workbook** saves Decision tables and Business data as two linked worksheets. Quantities, unit rates and resource use feed formulas with cached values. Editing the workbook changes the arithmetic only. Return to the demo to calculate and verify another plan.
- **Advanced Technical Downloads** contains the unmodified decision certificate and original inputs. The PDF and workbook include the SHA-256 digest of the exact compact decision JSON. The existing checker accepts the parsed decision and inputs as separate arguments.
- **Private pilot** saves a three-page PDF with the local checklist followed by a verified example for the chosen market. Its Excel and technical downloads cover that example only. Checklist choices never enter a calculation request.

Files are generated in the browser. The browser verifies sample receipts by digest. It rechecks each decision used in a report, including a custom comparison plan, through the corresponding verifier. Save the custom replay bundle in Advanced Technical Downloads to reopen it using the same account. Individual input and certificate JSON files remain available. A failed check leaves downloads unavailable. Wait briefly and retry if the service is busy. The preview and PDF share one set of vector layout instructions. Both document libraries load on demand from local assets.

## Hosting configuration for review

[render.yaml](render.yaml) defines a single free Node web service on branch `main`. It sets `DEMO_BIND=0.0.0.0` and honors Render's injected `PORT`. The health endpoint is `GET /health`. Node 24.19.0 is pinned in the Blueprint and [.node-version](.node-version). The guided examples work without external services. Hosted custom calculations use a dedicated PostgreSQL login and a durable trial table. See the [Neon migration and release checklist](OPERATIONS.md#hosted-trials-on-render-and-neon).

Only after separate approval, connect this standalone repository to Render as a Blueprint, confirm that the plan is **Free**, and review the build and start commands before applying. Applying a Blueprint can create a publicly accessible service. `autoDeployTrigger: "off"` disables automatic code deployments. Keep Blueprint syncing and future releases under operator control. Use a verified invitation for each customer.

For a manual web-service configuration use the same settings as the Blueprint.

| Setting | Value |
| --- | --- |
| Runtime and branch | Node · main |
| Build | `npm ci --ignore-scripts --no-audit --no-fund && npm run build && npm test` |
| Start | `node --max-old-space-size=160 server.mjs` |
| Health check | `/health` |
| Environment | `NODE_VERSION=24.19.0`, `NODE_ENV=production`, `DEMO_BIND=0.0.0.0` |
| Hosted trial secret | `DATABASE_URL` using the restricted `tp_trial_api` login |
| Automatic code deployment | Off |

After an approved launch, confirm that health returns HTTP 200, open both demonstrations, replay both proofs, seek in the film, and download both brochures, compare the report with its Excel totals and check the JSON certificate against its inputs. If anything disagrees, stop demonstrations and restore the last verified revision. Keep the current usage ledger across rollbacks.

Render's [free instance limitations](https://render.com/docs/free) include idle spin-down after 15 minutes, a possible wake-up delay of about one minute, and shared usage allowances. Open the homepage ahead of a meeting and check available bandwidth before sharing the video. Keep this edition for demonstration use. See the [web service port requirements](https://render.com/docs/web-services), [Blueprint specification](https://render.com/docs/blueprint-spec) and [Node version settings](https://render.com/docs/node-version).

## Scope and limits

- The server maps an explicit list of public files. Only optional local trial mode needs a writable database. Browser downloads are saved on the viewer's device. The pilot checklist stays in the tab and submits no contact information. Hosting infrastructure may maintain its own access logs.
- The free guided examples accept a US cutting limit of 48–72 whole hours or a UK requirement of 30–48 whole cases. Their JSON selections are capped at 256 bytes. Custom trials accept a separate restricted business schema. The only import is an authenticated replay bundle.
- A single worker uses a 64 MiB old-generation heap limit. Up to five more jobs can wait. A 4.5-second deadline includes waiting time. The shared budget allows a burst of 16 requests and replenishes five per second. When busy, pause briefly and retry. The limits suit a small demonstration audience.
- The worker solves each guided setting on first use and caches at most 44 verified results in memory. The receipt identifies the exact evidence file by SHA-256. Each recheck runs the mathematical verifier against independently reconstructed sample inputs. The changed-total option modifies a copy before verification. A receipt alone proves no mathematical claim.
- The test suite independently enumerates feasible whole-number choices, checks the secondary UK goal, tests proof acceptance and rejection, and verifies request constraints, queue limits, receipt reuse across worker restarts, public files and media ranges.
- Report tests generate a PDF and workbook for every guided setting and representative custom selections, compare the saved values against the calculator and exercise rejection of stale or altered evidence.
- The build generates Brotli and gzip versions of text assets. Media supports byte-range requests. Video downloads start on demand. The guided 3D scene loads separately from the homepage. Reduced-motion settings and still-image fallbacks are supported.
- The browser bundles include [Three.js](licenses/Three.txt), [Inter](licenses/Inter.txt) and [IBM Plex Mono](licenses/IBM-Plex.txt).
- Local exports use [pdf-lib 1.17.1](licenses/pdf-lib.txt) and [fflate 0.8.2](licenses/fflate.txt). Their browser modules under `public/vendor` come from `pdf-lib/dist/pdf-lib.esm.min.js` and `fflate/esm/browser.js`.

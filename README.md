# Becda piece for Activepieces

Becda is a decision model for repeated choices, such as which account or category code a record gets. It learns from the codes people approve, decides on its own when it is sure, and asks a person, with a reason, when it is not.

This piece adds four Becda actions to Activepieces.

| Action | What it does | Key needed |
|---|---|---|
| **Predict Code** | Sends the record's fields (and an optional description) and returns `code`, `route`, `confidence` and `reason`. | read-only or read/write |
| **Learn Approved or Corrected Code** | Teaches the code a person approved, or the code a person chose instead of the suggestion. | read/write |
| **Roll Back Learned Record** | Undoes one wrongly taught record exactly. Waits for the background job by default. | read/write |
| **Get Status** | Number of learned records, cold start, alarm, closed codes. | read-only or read/write |

## Branch on the decision

Predict Code returns `auto_approved` and `route`. **Branch on `auto_approved`.** It is `true` only when the record may be processed without a person.

Add a **Router** step after Predict Code. Give a branch the condition `Predict Code > auto_approved` (Boolean) *is true*: process the record there. Send everything else, the "Otherwise" branch, to a person. After the person decides, run **Learn Approved or Corrected Code** with the code they approved or chose, so the next decision is better.

**Teach only decisions a person made.** Do not run Learn on the code of an auto-approved decision: Becda would then learn from its own answers, and a mistake would confirm itself.

Do not branch on `route == confident` alone. A confident decision can still go to a person, and then `auto_approved` is `false`:

| Flag in the answer | Meaning |
|---|---|
| `audit: true` | A random quality check: Becda sends a confident decision to a person on purpose. |
| `alarm: true` | Becda saw a bulk change in decisions and paused automatic processing. |
| `cold_start: true` | An early suggestion from few records; never automatic. |

`route` tells the person's screen why the record came to them:

| `route` | Meaning | Usual next step |
|---|---|---|
| `confident` | Becda is sure. | If `auto_approved` is `true`, process. Otherwise (audit, alarm), ask a person. |
| `known_pattern` | A familiar record, but not sure enough. | Ask a person to confirm. |
| `ask_human` | Unclear. | Ask a person; show `reason`. |
| `no_suggestion` | No suggestion (`code` is null). | Ask a person. |

Send the same **Item ID** (for example `invoice-uuid:line`) to Predict and Learn. Becda then counts how often its suggestions were accepted.

## Connection

| Field | Value |
|---|---|
| API Key | From the Becda portal, "API keys". A read-only key can run Predict Code and Get Status only. |
| Tenant ID | The tenant (company) ID the key belongs to. Every action uses this tenant; no action has a tenant input. |
| Base URL | `https://api.becda.com`. Change it only for a self-hosted or test Becda server. It must be `https://`; plain `http://` is accepted only for `localhost`, `127.0.0.1` and `::1`. |

When you save the connection, the piece calls `GET /v2/tenants/{tenant}/whoami` and refuses a wrong key or tenant with the server's message.

## Notes

- **Fields** is a JSON object. Use the same field names and value formats for Predict and Learn.
- **Date** (Learn, Roll Back) takes `YYYYMMDD` or `YYYY-MM-DD`; empty means today (UTC).
- **Test Step really runs the action.** On Learn and Roll Back it changes the tenant's data. Use a test tenant while you build a flow.
- Errors keep the server message, HTTP status and Becda error code, for example `Too many requests. (HTTP 429, rate_limited)`. A read-only key on Learn or Roll Back gives a clear message that names the allowed actions.
- Redirects are not followed. A 3xx answer is an error, so the API key is never sent to another address.
- **Roll Back** sends an `Idempotency-Key`. If you leave the field empty, the key is made from the flow run ID and the request body. A retried step in the same run gets the same job back and does not roll back twice.
- Every request sends `X-Becda-Client: activepieces/<version>`. Becda keeps only counts per client, not content.

## Install on a self-hosted Activepieces

Build the package (Node 20 or later):

```
npm install
npm test        # type check, build, 29 unit tests with a fake HTTP layer
npm run pack    # dist/becda-piece-becda-<version>.tgz
```

Then, as a platform admin, open **Platform Admin > Setup > Pieces > Install Piece**:

- **From npm** (after it is published): Package Type "NPM Registry", Piece Name `@becda/piece-becda`, version.
- **From the .tgz**: Package Type "Packed Archive (.tgz)". In the Community Edition this choice is greyed out in the UI; the same request works through the API:

```
curl -X POST "$AP_URL/api/v1/pieces" -H "Authorization: Bearer $AP_TOKEN" \
  --form-string packageType=ARCHIVE --form-string scope=PLATFORM \
  --form-string pieceName=@becda/piece-becda --form-string pieceVersion=0.1.0 \
  -F "pieceArchive=@dist/becda-piece-becda-0.1.0.tgz;type=application/gzip"
```

Activepieces caches a piece by name and version. Raise the version for every new build you install.

`e2e/` has a script that does all of this in Docker against a local Becda API, and the record of the check in a real Activepieces (screenshots in `magaza/`). That recorded flow branched on `route`; this README now recommends `auto_approved`.

## How this package is built

Activepieces normally creates pieces inside its own monorepo (`npm run cli pieces create`). This package is standalone instead: `scripts/build.mjs` bundles `src/` and `@activepieces/pieces-framework` with esbuild into one file, `src/index.js`, with no runtime dependencies. This is the same shape as the pieces Activepieces publishes (for example `@activepieces/piece-slack`). The bundle keeps class names, because the engine finds the piece by the class name `Piece`.

## Publishing (needs the owner's approval; not done)

Proposed npm name: **`@becda/piece-becda`** (needs an npm organisation `becda`). Without an organisation: `activepieces-piece-becda`. The steps are in `magaza/YAYIN-LISTESI.md`.

## License

MIT

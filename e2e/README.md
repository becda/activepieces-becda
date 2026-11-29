# End-to-end check in a real Activepieces

Done on 2026-11-28 with `activepieces/activepieces:latest` (Community Edition, PGLite, in-memory Redis) on Docker Desktop, against a local Becda API with a throwaway test tenant. Screenshots are in `../magaza/`.

## Steps

1. `bash eklentiler/activepieces-becda/e2e/run-activepieces.sh`
   - builds the piece and the `.tgz`, starts a local Becda API with a test tenant, starts Activepieces,
   - installs the piece (`POST /api/v1/pieces`, `packageType=ARCHIVE`),
   - creates three connections: read/write key, read-only key, wrong key. The wrong key is refused by the piece's own check (`whoami`): "A valid Bearer API key is required. (HTTP 401, unauthorized)",
   - runs `e2e/api-smoke.js`: all four actions against the real API (Learn, Predict, Roll Back, Get Status, read-only key, wrong key).
2. Teach a few records so that Predict has something to say (the script's smoke test teaches one and rolls it back; for the flow below 12 records with `{"supplier":"T12","unit":"pcs"}` and code `770` were taught).
3. In the browser (`http://localhost:18087`), build the flow:
   1. Trigger: Manual Trigger.
   2. Becda, Predict Code: connection "read/write", Fields `{"supplier": "T12", "unit": "pcs"}`, Description `office paper A4`, Item ID `inv-1001:1`.
   3. Router: branch "Confident" if `2. Predict Code > route` (Text) exactly matches `confident`; otherwise branch.
   4. In "Confident": Becda, Learn Approved or Corrected Code: Fields as above, Code = `2. Predict Code > code`.
   5. In "Otherwise": Becda, Get Status with the read-only connection.
4. Publish, Run Flow.

The Learn step in "Confident" only checks that the steps connect. It is **not** the pattern to use: a real flow branches on `auto_approved` and teaches only the code a person approved or corrected (see the main README).

## Result

| Check | Result | Screenshot |
|---|---|---|
| Piece installed and listed in Platform admin > Pieces | yes | `01-parca-yuklendi.jpg` |
| Four actions in the step picker | yes | `02-dort-eylem.jpg` |
| Predict Code, Test Step | `route: "confident"`, `code: "770"`, reason | `03-karar-ver-cikti.jpg` |
| Full run: Predict, Router took "Confident", Learn ran, "Otherwise" skipped | Run Succeeded, 335 ms | `04-akis-dallandi.jpg` |
| Learn output | `status: "learned"`, `observations: 13` | `05-onay-kaydedildi.jpg` |
| Get Status with the read-only key | works | `06-durum-salt-okunur-anahtar.jpg` |
| Learn with the read-only key | stops with the read-only message | `07-salt-okunur-anahtar-hatasi.jpg` |
| Roll Back | only in `api-smoke.js` (real API, not in the Activepieces UI): job `done`, count back from 14 to 13 | — |

## Things learned (they are in the build and the script)

- The engine finds the piece by the class name `Piece`. A minified bundle must keep names (`keepNames: true` in `scripts/build.mjs`). Without it the install fails with "Failed to extract piece from module ... found constructors: Xm".
- In the Community Edition UI the "Packed Archive (.tgz)" choice in "Install Piece" is greyed out; only "NPM Registry" can be picked. The same API call with `packageType=ARCHIVE` works. On a paid edition, or after publishing to npm, the UI path works.
- Activepieces caches an installed piece by name and version. To try a changed build, raise the version or start a fresh container.
- With a host port other than 80, set `AP_INTERNAL_URL=http://127.0.0.1:80`, or flow runs fail with `ECONNREFUSED 127.0.0.1:<host port>`.
- Plain http to `host.docker.internal` is refused by default (only `localhost`, `127.0.0.1`, `::1`). The script starts the container with the test-only variable `BECDA_TEST_ALLOW_HTTP_HOSTS=host.docker.internal`.
- "Test Step" really runs the action. On Learn and Roll Back it changes the tenant's data.

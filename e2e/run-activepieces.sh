#!/usr/bin/env bash
# Local end-to-end setup: a LOCAL Becda API with a throwaway test tenant, Activepieces in Docker,
# the built piece installed, and three Becda connections. Then build the flow in the browser
# (see e2e/README.md) and run the real-API smoke test.
# Run from anywhere: bash eklentiler/activepieces-becda/e2e/run-activepieces.sh   (needs Docker, Python, Node)
# Everything here is test-only: the API key lives in a temp DB, the Activepieces login exists only in the container.
set -u
PKG="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$PKG/../.." && pwd)"
WORK="$PKG/e2e/work"
API_PORT="${BECDA_E2E_PORT:-18086}"
AP_PORT="${AP_E2E_PORT:-18087}"
IMAGE="${AP_IMAGE:-activepieces/activepieces:latest}"
NAME="becda-ap-e2e"
AP_EMAIL="e2e@example.test"
AP_PASSWORD="E2e-Local-Only-2026"
export MSYS_NO_PATHCONV=1 PYTHONUTF8=1
winpath() { (cd "$1" && (pwd -W 2>/dev/null || pwd)); }
json() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s)$1))"; }

rm -rf "$WORK"; mkdir -p "$WORK"
(cd "$PKG" && npm run --silent pack) || exit 1
TGZ="$(winpath "$PKG/dist")/$(cd "$PKG/dist" && ls *.tgz | head -1)"

cd "$ROOT"
W_WORK="$(winpath "$WORK")"
PYTHONPATH="$(winpath "$ROOT")" python "$(winpath "$PKG")/../n8n-nodes-becda/e2e/seed.py" "$W_WORK/data" > "$WORK/creds.json" || exit 1
python -m api --host 0.0.0.0 --port "$API_PORT" --veri-dizini "$W_WORK/kiracilar" --portal-db "$W_WORK/data/portal.db" > "$WORK/api.log" 2>&1 &
echo "local Becda API pid $! (stop it yourself when done)"
for _ in $(seq 1 60); do curl -sf "http://127.0.0.1:$API_PORT/v2/health" >/dev/null && break; sleep 0.5; done

docker rm -f "$NAME" >/dev/null 2>&1
# BECDA_TEST_ALLOW_HTTP_HOSTS: test only; lets the piece use plain http to the local API on the Docker host.
# AP_INTERNAL_URL: the engine calls the Activepieces API from inside the container (port 80),
# not through the host port in AP_FRONTEND_URL.
docker run -d --name "$NAME" -p "$AP_PORT:80" --add-host host.docker.internal:host-gateway \
  -e AP_DB_TYPE=PGLITE -e AP_REDIS_TYPE=MEMORY -e AP_EDITION=ce -e AP_EXECUTION_MODE=UNSANDBOXED \
  -e AP_FRONTEND_URL="http://localhost:$AP_PORT" -e AP_INTERNAL_URL=http://127.0.0.1:80 \
  -e AP_ENCRYPTION_KEY=0123456789abcdef0123456789abcdef -e AP_JWT_SECRET=e2e-test-jwt-not-secret \
  -e AP_TELEMETRY_ENABLED=false -e BECDA_TEST_ALLOW_HTTP_HOSTS=host.docker.internal "$IMAGE" >/dev/null || exit 1
for _ in $(seq 1 100); do curl -sf "http://127.0.0.1:$AP_PORT/api/v1/flags" >/dev/null && break; sleep 3; done

AP="http://127.0.0.1:$AP_PORT/api/v1"
curl -s -X POST "$AP/authentication/sign-up" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$AP_EMAIL\",\"password\":\"$AP_PASSWORD\",\"firstName\":\"E2E\",\"lastName\":\"Test\",\"trackEvents\":false,\"newsLetter\":false}" >/dev/null
SIGNIN="$(curl -s -X POST "$AP/authentication/sign-in" -H 'Content-Type: application/json' -d "{\"email\":\"$AP_EMAIL\",\"password\":\"$AP_PASSWORD\"}")"
TOKEN="$(echo "$SIGNIN" | json .token)"
PROJECT="$(echo "$SIGNIN" | json .projectId)"

# Same request the "Install Piece" dialog sends. The Community Edition UI greys out ".tgz" upload; the API accepts it.
echo "install piece:"
curl -s -X POST "$AP/pieces" -H "Authorization: Bearer $TOKEN" \
  --form-string packageType=ARCHIVE --form-string scope=PLATFORM \
  --form-string pieceName="$(node -p "require('$(winpath "$PKG")/package.json').name")" \
  --form-string pieceVersion="$(node -p "require('$(winpath "$PKG")/package.json').version")" \
  -F "pieceArchive=@$TGZ;type=application/gzip" | json '.displayName'

TENANT="$(json .tenantId < "$WORK/creds.json")"
connection() {
  curl -s -X POST "$AP/app-connections" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
    -d "{\"externalId\":\"$1\",\"displayName\":\"$2\",\"pieceName\":\"@becda/piece-becda\",\"projectId\":\"$PROJECT\",\"type\":\"CUSTOM_AUTH\",\"value\":{\"type\":\"CUSTOM_AUTH\",\"props\":{\"apiKey\":\"$3\",\"tenantId\":\"$TENANT\",\"baseUrl\":\"http://host.docker.internal:$API_PORT\"}}}" \
    | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const r=JSON.parse(s);console.log('connection \"$2\":',r.status||JSON.stringify(r.params||r))})"
}
connection becda-rw "Becda (test, read/write)" "$(json .apiKey < "$WORK/creds.json")"
connection becda-ro "Becda (test, read-only)" "$(json .readOnlyKey < "$WORK/creds.json")"
connection becda-bad "Becda (wrong key)" "wrong-key-123"   # must be refused by the piece's whoami check

echo
echo "real-API smoke test:"
node "$(winpath "$PKG")/e2e/api-smoke.js" "$W_WORK/creds.json" "http://127.0.0.1:$API_PORT"
echo
echo "Activepieces: http://localhost:$AP_PORT  (login in e2e/run-activepieces.sh). Build the flow as in e2e/README.md."
echo "Stop: docker rm -f $NAME"

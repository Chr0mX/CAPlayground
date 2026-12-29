#!/usr/bin/env bash
# Runs a built server image and uses it: sign-in gate, certificate, first account, saving a file, stopping.
# Used by .github/workflows/docker.yml; runs anywhere Docker does.
#
#   scripts/ci/smoke-test.sh <image> [https port] [plain port]
set -euo pipefail

image="${1:?usage: smoke-test.sh <image> [https port] [plain port]}"
port="${2:-13443}"
plain="${3:-13000}"
name="cap-smoke-$$"
work="$(mktemp -d)"
base="https://localhost:$port"

cleanup() {
  local status=$?
  if ((status != 0)); then
    echo "--- server log ---"
    docker logs "$name" 2>&1 | tail -n 60 || true
  fi
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker volume rm "$name" >/dev/null 2>&1 || true
  rm -rf -- "$work"
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "ok: $*"; }
get() { curl -s --noproxy '*' --max-time 30 --cacert "$work/ca.crt" -b "$work/jar" "$@"; }
code() { get -o /dev/null -w '%{http_code}' "$@"; }

token="smoke-$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
docker run -d --init --name "$name" \
  -p "127.0.0.1:$port:3443" -p "127.0.0.1:$plain:3000" \
  -e CAP_TLS_NAMES=localhost -e PUBLIC_HTTPS_PORT="$port" -e PUBLIC_HTTP_PORT="$plain" \
  -e AUTH_STARTUP_ADMIN=false -e AUTH_SETUP_TOKEN="$token" \
  -v "$name:/data" "$image" >/dev/null

# The image's own health check must pass.
health=""
for _ in $(seq 1 60); do
  health="$(docker inspect -f '{{.State.Health.Status}}' "$name")"
  [[ "$health" == healthy ]] && break
  [[ "$(docker inspect -f '{{.State.Running}}' "$name")" == true ]] || fail "the server stopped"
  sleep 2
done
[[ "$health" == healthy ]] || fail "not healthy after two minutes (status: $health)"
pass "healthy"

: >"$work/jar"
curl -s --noproxy '*' -f -o "$work/ca.crt" "http://localhost:$plain/ca.crt" || fail "no certificate on the plain port"
[[ "$(code "$base/welcome")" == 200 ]] || fail "/welcome over https with that certificate"
pass "https with the server's own certificate"

location="$(curl -s --noproxy '*' -o /dev/null -w '%{redirect_url}' "http://localhost:$plain/projects")"
[[ "$location" == "https://localhost:$port/projects" ]] || fail "plain port redirected to '$location'"
pass "plain port redirects to the published https port"

[[ "$(code "$base/api/auth/me")" == 401 ]] || fail "signed in without an account"
[[ "$(code "$base/api/store/projects")" == 401 ]] || fail "projects readable without signing in"
pass "nothing without signing in"

json=(-H "Origin: $base" -H 'Content-Type: application/json')
body="{\"username\":\"owner\",\"password\":\"correct-horse-battery\",\"setupToken\":\"$token\"}"
reply="$(get -c "$work/jar" "${json[@]}" -d "$body" "$base/api/auth/setup")"
csrf="$(sed -n 's/.*"csrfToken":"\([^"]*\)".*/\1/p' <<<"$reply")"
[[ -n "$csrf" ]] || fail "could not create the first account: $reply"
pass "first account created with the setup token"

for folder in projects imports "user imports"; do
  docker exec "$name" test -d "/data/$folder" || fail "/data/$folder was not made"
done
pass "the data folders exist"

json+=(-H "X-CSRF-Token: $csrf")
[[ "$(code "${json[@]}" -d '{"id":"1","name":"Smoke","width":390,"height":844}' "$base/api/store/projects")" == 201 ]] || fail "could not create a project"
[[ "$(code -X PUT "${json[@]}" --data-binary 'kept' "$base/api/store/projects/1/file?path=Smoke.ca/note.txt")" == 200 ]] || fail "could not save a file"
[[ "$(get "$base/api/store/projects/1/file?path=Smoke.ca/note.txt")" == kept ]] || fail "the saved file did not come back"
[[ "$(code "$base/api/templates/tendies")" == 200 ]] || fail "the export template is not in the image"
pass "projects are saved and read back"

# The native image library, which differs per processor.
docker exec "$name" node -e 'require("sharp")({create:{width:8,height:8,channels:3,background:"#000"}}).webp().toBuffer().catch(()=>process.exit(1))' || fail "sharp does not work"
pass "image resizing works"

reply="$(docker exec "$name" reset-admin 2>&1)"
password="$(sed -n 's/^| *password: \([^ ]*\).*/\1/p' <<<"$reply")"
[[ -n "$password" && "$reply" == *"username: owner"* ]] || fail "reset-admin printed no new password: $reply"
[[ "$(code -H "Origin: $base" -H 'Content-Type: application/json' -d "{\"username\":\"owner\",\"password\":\"$password\"}" "$base/api/auth/login")" == 200 ]] || fail "the new password does not sign in"
pass "reset-admin gives a password that signs in"

docker stop "$name" >/dev/null
status="$(docker inspect -f '{{.State.ExitCode}}' "$name")"
[[ "$status" == 0 ]] || fail "did not stop cleanly (exit code $status)"
pass "stops cleanly"

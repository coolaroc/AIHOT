#!/usr/bin/env bash
# Deploys origin/main on the site's own server once its checks have passed (docs/deploy.md “合并后自动上线”).
# Installed as a copy in /usr/local/sbin: a merge cannot change the script that deploys it.
#   auto-deploy.sh            one pass, run by the timer; does nothing when main is already live
#   auto-deploy.sh --retry    forget that this commit failed or was held, and try again
#   auto-deploy.sh --adopt    a person has put main live by hand: record it as the deployed commit
# Changes that need a person (migrations, compose, Caddyfile, .env.example, seed sources) are held, not deployed.
set -euo pipefail

APP=${AIHOT_APP:-/opt/feixiaohao}
STATE=${AIHOT_DEPLOY_STATE:-/opt/aihot-deploy}
REPO=${AIHOT_REPO:-coolaroc/AIHOT}
API=${AIHOT_GITHUB_API:-https://api.github.com}
LOCK=${AIHOT_DEPLOY_LOCK:-/var/lock/fxhai-aux-build.lock}
SLICE=${AIHOT_BUILD_SLICE-fxhaidevbuild.slice}
HEALTH_TRIES=${AIHOT_HEALTH_TRIES:-45}
MANUAL='^(database/migrations/|modules/[^/]+/migrations/|docker-compose\.yml$|deploy/Caddyfile$|\.env\.example$|industry/sources\.json$)'

mkdir -p "$STATE"
exec 9>"$LOCK"
flock -n 9 || exit 0
cd "$APP"

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" | tee -a "$STATE/deploy.log"; }
hold() { [ "$(cat "$STATE/held" 2>/dev/null)" = "$SHA" ] || { echo "$SHA" >"$STATE/held"; log "HELD $SHORT: $1"; }; exit 0; }
wait_for() { [ "$(cat "$STATE/waiting" 2>/dev/null)" = "$SHA $1" ] || { echo "$SHA $1" >"$STATE/waiting"; log "waiting $SHORT: $1"; }; exit 0; }

git fetch -q origin main
SHA=$(git rev-parse FETCH_HEAD)
SHORT=${SHA:0:7}
case "${1:-}" in
  --adopt) [ "$(git rev-parse HEAD)" = "$SHA" ] || { echo "the checkout is not at origin/main" >&2; exit 1; }
    echo "$SHA" >"$STATE/live"; rm -f "$STATE/held" "$STATE/failed" "$STATE/waiting"; log "adopted $SHORT"; exit 0 ;;
  --retry) rm -f "$STATE/held" "$STATE/failed" "$STATE/waiting" ;;
esac
LIVE=$(cat "$STATE/live")
[ "$SHA" != "$LIVE" ] || exit 0
[ "$(cat "$STATE/failed" 2>/dev/null)" != "$SHA" ] || exit 0
[ "$(cat "$STATE/held" 2>/dev/null)" != "$SHA" ] || exit 0

git merge-base --is-ancestor "$LIVE" "$SHA" || hold "main no longer contains the live commit ${LIVE:0:7}"
CHANGED=$(git diff --name-only "$LIVE" "$SHA")
# Not a pipe into grep -q: under pipefail an early match on a long list would read as no match.
NEEDS=$(grep -E "$MANUAL" <<<"$CHANGED" || true)
[ -z "$NEEDS" ] || hold "needs a person: $(head -5 <<<"$NEEDS" | tr '\n' ' ')"

# Both required jobs of check.yml on exactly this commit; the latest run of each counts.
RUNS=$(curl -fsS -m 20 -H 'Accept: application/vnd.github+json' "$API/repos/$REPO/commits/$SHA/check-runs?filter=latest&per_page=100") || exit 0
result() { jq -r --arg n "$1" '[.check_runs[] | select(.name==$n and .app.slug=="github-actions")] | sort_by(.started_at) | last | .conclusion // "pending"' <<<"$RUNS"; }
for job in check docker; do
  case "$(result "$job")" in
    success) ;;
    pending) wait_for "checks not finished" ;;
    *) wait_for "check '$job' did not pass" ;;
  esac
done

log "deploying $SHORT (from ${LIVE:0:7})"
OLD_RELEASE=$(sed -n 's/^AIHOT_RELEASE=//p' .env | tail -1)
OLD_IMAGE=$(docker inspect -f '{{.Image}}' aihot-api-1)
release() {
  if grep -q '^AIHOT_RELEASE=' .env; then sed -i "s/^AIHOT_RELEASE=.*/AIHOT_RELEASE=$1/" .env; else echo "AIHOT_RELEASE=$1" >>.env; fi
}
fail() { echo "$SHA" >"$STATE/failed"; log "FAILED $SHORT: $1"; exit 1; }

# From the commit, not the working directory: that one also holds database dumps.
SRC=$(mktemp -d "$STATE/build.XXXXXX")
trap 'rm -rf "$SRC"' EXIT
git archive "$SHA" | tar -x -C "$SRC"
docker build -q ${SLICE:+--cgroup-parent="/$SLICE"} -t "aihot-app:main-$SHORT" "$SRC" >>"$STATE/deploy.log" 2>&1 || fail "image build"

healthy() { # <service> <release>
  local i
  for i in $(seq 1 "$HEALTH_TRIES"); do
    if [ "$1" = api ]; then
      docker exec aihot-api-1 node -e "const f=(p)=>fetch('http://127.0.0.1:3000'+p,{signal:AbortSignal.timeout(8000)});
        Promise.all([f('/api/health').then(r=>r.json()),f('/api/site/timeline?limit=1')]).then(([h,t])=>process.exit(h.ok&&h.release===process.argv[1]&&t.ok?0:1),()=>process.exit(1))" "$2" >/dev/null 2>&1 && return 0
    elif docker logs aihot-worker-1 2>&1 | grep -q '"msg":"worker started"'; then
      sleep 10
      [ "$(docker inspect -f '{{.State.Running}} {{.RestartCount}}' aihot-worker-1)" = "true 0" ] && return 0
      return 1
    fi
    sleep 2
  done
  return 1
}
up() { docker compose up -d --no-deps --no-build "$1" >>"$STATE/deploy.log" 2>&1; }
rollback() {
  docker tag "$OLD_IMAGE" aihot-app:latest
  release "$OLD_RELEASE"
  up api && healthy api "$OLD_RELEASE" || log "ROLLBACK of api is not healthy: a person is needed"
  if [ "${1:-}" = worker ]; then up worker && healthy worker "$OLD_RELEASE" || log "ROLLBACK of worker is not healthy: a person is needed"; fi
  fail "${2:-api not healthy}, back on $OLD_RELEASE"
}

docker tag "$OLD_IMAGE" aihot-app:previous
docker tag "aihot-app:main-$SHORT" aihot-app:latest
release "main-$SHORT"
{ up api && healthy api "main-$SHORT"; } || rollback api "api not healthy"
# The worker finishes the paid calls it has sent before it stops, which can take minutes.
{ up worker && healthy worker "main-$SHORT"; } || rollback worker "worker not healthy"

echo "$SHA" >"$STATE/live"
rm -f "$STATE/held" "$STATE/failed" "$STATE/waiting"
# Only the record of what runs; local edits of the Caddyfile stay (commits touching it are held above).
git merge -q --ff-only "$SHA" || log "warn: the checkout could not follow to $SHORT"
log "live $SHORT"
docker images --format '{{.CreatedAt}}\t{{.Tag}}' aihot-app | grep -P '\tmain-' | sort -r | tail -n +4 | cut -f2 \
  | xargs -r -I{} docker rmi "aihot-app:{}" >/dev/null 2>&1 || true

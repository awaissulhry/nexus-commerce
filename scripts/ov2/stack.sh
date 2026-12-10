#!/bin/zsh
# Outbound v2 (local build only) — the ONE local stack every Outbound v2 builder shares. Dropped before the final PR.
#   Postgres :55450 (nexus_ov2_test + nexus_ov2_unit_test) · Redis :6450 · API :8095 (HTTP only) · web dev :3200–3206.
# Nothing here reads a .env, starts the worker or the scheduler, or reaches a non-loopback host (`prove` checks it).
#
#   stack.sh up                         start (or create) the Postgres and Redis containers
#   stack.sh db [--scenario picking]    create + bootstrap both databases, smoke owner, Outbound seed (first time / after reset)
#   stack.sh reseed [--scenario …]      the Outbound seed again (no restart): run it before every board comparison
#   stack.sh api-start | api-stop       the API on :8095 from $OV2_API_TREE (default: the integration worktree)
#   stack.sh web-start <port> <tree>    `next dev` of a builder's worktree on <port> (3200–3206, at most 3 at once)
#   stack.sh web-stop <port>            stop that next dev
#   stack.sh status                     what runs
#   stack.sh prove [--base URL]         P1–P6: it is local (readings for the LEDGER)
#   stack.sh reset                      api-stop, drop nexus_ov2_test, db, api-start (new nonce and password)
#   stack.sh down                       api-stop, every web-stop, stop the containers
set -euo pipefail

HERE=${0:A:h}
SEED_TREE=${HERE:h:h}                                   # the worktree that holds these scripts
WT=${OV2_API_TREE:-$HOME/nexus-worktrees/outbound-v2}   # the integration worktree: the API runs from it
S=${OV2_STACK_DIR:-$HOME/nexus-archive/outbound-v2/stack}
FIXTURES=${OV2_FIXTURES:-$HOME/nexus-commerce/design/fulfillment-2026-12-09/canvas/outbound/FIXTURES.json}
PG=nexus-ov2-pg; REDIS=nexus-ov2-redis
ADMIN=postgresql://postgres@127.0.0.1:55450/nexus_ov2_test
UNIT=postgresql://postgres@127.0.0.1:55450/nexus_ov2_unit_test
API_PORT=8095
CLEAN_ENV=(env -i HOME=$HOME PATH=$PATH TERM=${TERM:-dumb})

die() { print -u2 "✗ $*"; exit 1; }
listening() { lsof -tiTCP:$1 -sTCP:LISTEN 2>/dev/null || true }
psql_admin() { docker exec -i $PG psql -U postgres -d nexus_ov2_test -tAq -v ON_ERROR_STOP=1 "$@"; }
scenario_args() { [[ "${1:-}" == "--scenario" && -n "${2:-}" ]] && print -- "--scenario $2" || true }

prepare_dir() {
  mkdir -p $S && chmod 700 $S
  [[ -s $S/enc.key ]] || { openssl rand -base64 32 > $S/enc.key && chmod 600 $S/enc.key; }
}

cmd_up() {
  prepare_dir
  if docker inspect $PG >/dev/null 2>&1; then docker start $PG >/dev/null
  else docker run -d --name $PG -p 127.0.0.1:55450:5432 -e POSTGRES_HOST_AUTH_METHOD=trust --memory 1g pgvector/pgvector:pg17 >/dev/null; fi
  if docker inspect $REDIS >/dev/null 2>&1; then docker start $REDIS >/dev/null
  else docker run -d --name $REDIS -p 127.0.0.1:6450:6379 --memory 128m redis:7-alpine >/dev/null; fi
  for i in {1..60}; do docker exec $PG pg_isready -U postgres -q 2>/dev/null && break; sleep 1; done
  docker exec $PG pg_isready -U postgres -q || die "Postgres did not start"
  print "✓ up: Postgres 127.0.0.1:55450, Redis 127.0.0.1:6450"
}

seed() {
  ( cd $SEED_TREE && $CLEAN_ENV npx tsx scripts/ov2/seed-outbound.mts --url $ADMIN --fixtures $FIXTURES \
      --enc-key-file $S/enc.key --out $S/ov2-seed.json $(scenario_args "$@") )
}

cmd_db() {
  prepare_dir
  ( cd $SEED_TREE
    $CLEAN_ENV npx tsx scripts/ci/prepare-test-database.mts --url $ADMIN
    $CLEAN_ENV npx tsx scripts/ci/seed-smoke.mts --url $ADMIN --out $S/smoke.json
    $CLEAN_ENV npx tsx scripts/ci/prepare-test-database.mts --url $UNIT )
  seed "$@"
}

api_pid() { listening $API_PORT | head -1 }

# SAFETY — a .env in the tree would be loaded by the app (env.ts loads the CWD .env, then the root .env) and could
# point it at production. Refuse to start when one exists; tracked *.example templates are never loaded.
refuse_env_files() {
  setopt local_options null_glob
  local tree=$1 app=$2
  local -a found=($tree/.env* $tree/apps/$app/.env*); found=(${found:#*.example})
  (( ${#found} == 0 )) || die "refusing to start: .env file(s) in the tree: ${found[*]} (move them out first)"
}

cmd_api_start() {
  refuse_env_files $WT api
  [[ -z "$(api_pid)" ]] || die "something already listens on :$API_PORT (stack.sh api-stop first)"
  [[ -s $S/smoke.json ]] || die "no $S/smoke.json: run stack.sh db first"
  local app_db; app_db=$(node -p "require('$S/smoke.json').appDatabaseUrl")
  [[ "$app_db" == postgresql://nexus_smoke_app:*@127.0.0.1:55450/nexus_ov2_test ]] || die "smoke.json app database is not the local one"
  ( cd $WT/apps/api && $CLEAN_ENV NODE_ENV=production PORT=$API_PORT NEXUS_API_HOST=127.0.0.1 \
      DATABASE_URL=$app_db DIRECT_DATABASE_URL=$app_db REDIS_URL=redis://127.0.0.1:6450 \
      NEXUS_WORKSPACES_ENABLED=1 NEXUS_RBAC_MODE=enforce NEXUS_AMAZON_ENV_TOKEN=off \
      NEXUS_ENABLE_SENDCLOUD_REAL=false NEXUS_CREDENTIAL_ENC_KEY=$(cat $S/enc.key) \
      nohup node --import tsx src/index.ts > $S/api.log 2>&1 & )
  for i in {1..90}; do curl -sf http://127.0.0.1:$API_PORT/api/health/ready >/dev/null 2>&1 && break; sleep 1; done
  curl -sf http://127.0.0.1:$API_PORT/api/health/ready >/dev/null || die "API did not become ready (see $S/api.log)"
  print "✓ API :$API_PORT ready (pid $(api_pid), tree $WT)"
}

cmd_api_stop() {
  local p; for p in $(listening $API_PORT); do kill $p; done
  for i in {1..20}; do [[ -z "$(api_pid)" ]] && break; sleep 0.5; done
  print "✓ API :$API_PORT stopped"
}

cmd_web_start() {
  local port=${1:-} tree=${2:-}
  [[ "$port" == 320[0-6] ]] || die "web-start <port 3200–3206> <worktree>"
  [[ -d "$tree/apps/web" ]] || die "no apps/web in '$tree'"
  refuse_env_files $tree web
  [[ -z "$(listening $port)" ]] || die ":$port already listens"
  local running=0 p; for p in {3200..3206}; do [[ -n "$(listening $p)" ]] && running=$((running + 1)); done
  (( running < 3 )) || die "3 next dev already run (Mac memory): stop one first"
  local app_db; app_db=$(node -p "require('$S/smoke.json').appDatabaseUrl")
  ( cd $tree/apps/web && $CLEAN_ENV NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_WORKSPACES_ENABLED=1 \
      NEXT_PUBLIC_API_URL=http://localhost:$API_PORT NEXUS_API_PROXY_TARGET=http://localhost:$API_PORT DATABASE_URL=$app_db \
      nohup nice -n 15 npx next dev -p $port > $S/web-$port.log 2>&1 & )
  for i in {1..120}; do curl -s -o /dev/null http://localhost:$port/login 2>/dev/null && break; sleep 1; done
  print "✓ web :$port (tree $tree, log $S/web-$port.log)"
}

cmd_web_stop() {
  local port=${1:-}; [[ "$port" == 320[0-6] ]] || die "web-stop <port 3200–3206>"
  local p; for p in $(listening $port); do pkill -P $p 2>/dev/null || true; kill $p 2>/dev/null || true; done
  print "✓ web :$port stopped"
}

cmd_status() {
  docker ps --filter name=nexus-ov2 --format '{{.Names}} {{.Status}} {{.Ports}}'
  print "API :$API_PORT pid ${$(api_pid):-none}"
  local p; for p in {3200..3206}; do [[ -n "$(listening $p)" ]] && print "web :$p pid $(listening $p | head -1)"; done
  [[ -s $S/ov2-seed.json ]] && print "seed: $(node -p "const s=require('$S/ov2-seed.json'); s.scenario+' '+JSON.stringify(s.counts)")"
  true
}

cmd_prove() {
  local base=http://localhost:3200
  [[ "${1:-}" == "--base" && -n "${2:-}" ]] && base=$2
  setopt local_options null_glob
  local ok=1 pid; pid=$(api_pid)
  [[ -n "$pid" ]] || die "the API does not run"
  # P1 — no .env in the API tree nor in this tree
  local -a found=($WT/.env* $WT/apps/*/.env* $SEED_TREE/.env* $SEED_TREE/apps/*/.env*); found=(${found:#*.example}); local envs=${#found}  # tracked *.env.example templates are never loaded
  print "P1 .env files in the trees (not counting tracked .env.example): $envs (expected 0)${found:+ → $found}"; [[ $envs == 0 ]] || ok=0
  # P2 — the API's database and Redis are local
  local penv; penv=$(ps eww -o command= -p $pid | tr ' ' '\n' | grep -E '^(DATABASE_URL|DIRECT_DATABASE_URL|REDIS_URL)=' | sed -E 's#//([^:@/]+):[^@]*@#//\1:***@#')
  print "P2 API env:"; print -- "$penv" | sed 's/^/   /'
  if print -- "$penv" | grep -vqE '@127\.0\.0\.1:55450/|//127\.0\.0\.1:6450$'; then ok=0; print "   ✗ a non-local target"; fi
  [[ $(print -- "$penv" | wc -l | tr -d ' ') == 3 ]] || { ok=0; print "   ✗ expected 3 variables"; }
  # P3 — every open connection of the API is loopback
  local remotes; remotes=$(lsof -a -nP -iTCP -sTCP:ESTABLISHED -p $pid 2>/dev/null | awk 'NR>1 {split($9,a,"->"); print a[2]}' | sed -E 's/:[0-9]+$//' | sort -u | tr '\n' ' ')
  print "P3 API remote hosts: ${remotes:-none}"
  for h in ${=remotes}; do [[ "$h" == 127.0.0.1 || "$h" == "[::1]" || "$h" == localhost ]] || { ok=0; print "   ✗ $h"; }; done
  # P4 — no worker, no scheduler
  local bg; bg=$(pgrep -fl 'background.ts|dev:worker|dev:scheduler' || true)
  print "P4 worker/scheduler processes: ${bg:-none}"; [[ -z "$bg" ]] || ok=0
  # P5 — the seed's rows
  local p5; p5=$(psql_admin -c "SELECT (SELECT count(*) FROM \"Order\" WHERE id LIKE 'ov2\\_%') || ' / ' ||
    (SELECT count(*) FROM \"ChannelConnection\" WHERE COALESCE(\"accessToken\",\"refreshToken\",\"ebayAccessToken\",\"ebayRefreshToken\",\"credentialsEnc\") IS NOT NULL) || ' / ' ||
    (SELECT count(*) FROM \"Product\" WHERE id LIKE 'ov2\\_%')")
  print "P5 orders ov2 / connections with credentials / products ov2: $p5 (expected 34 / 0 / 49)"; [[ "$p5" == "34 / 0 / 49" ]] || ok=0
  # P6 — the browser: nonce, tab counts, upload counts, orders, no request leaves the Mac
  print "P6 browser on $base:"
  if ( cd $SEED_TREE && $CLEAN_ENV node scripts/ov2/prove-local.mjs --base $base --seed $S/smoke.json --ov2 $S/ov2-seed.json ); then :; else ok=0; fi
  (( ok )) && print "✓ PROVE GREEN" || die "PROVE RED"
}

cmd_reset() {
  cmd_api_stop
  docker exec $PG psql -U postgres -qc 'DROP DATABASE IF EXISTS nexus_ov2_test WITH (FORCE)'
  docker exec $PG psql -U postgres -qc 'DROP DATABASE IF EXISTS nexus_ov2_unit_test WITH (FORCE)'
  cmd_db "$@"
  cmd_api_start
  # The smoke seed gave the app login a new password: a running next dev still holds the old one.
  local p; for p in {3200..3206}; do [[ -n "$(listening $p)" ]] && print "! restart web :$p (stack.sh web-stop $p && stack.sh web-start $p <tree>): its database password changed"; done
  true
}

cmd_down() {
  cmd_api_stop
  local p; for p in {3200..3206}; do [[ -n "$(listening $p)" ]] && cmd_web_stop $p; done
  docker stop $PG $REDIS >/dev/null 2>&1 || true
  print "✓ down"
}

sub=${1:-status}; (( $# )) && shift
case $sub in
  up) cmd_up ;;
  db) cmd_db "$@" ;;
  reseed) prepare_dir; seed "$@" ;;
  api-start) cmd_api_start ;;
  api-stop) cmd_api_stop ;;
  web-start) cmd_web_start "$@" ;;
  web-stop) cmd_web_stop "$@" ;;
  status) cmd_status ;;
  prove) cmd_prove "$@" ;;
  reset) cmd_reset "$@" ;;
  down) cmd_down ;;
  *) die "unknown command '$sub' (see the header of $0)" ;;
esac

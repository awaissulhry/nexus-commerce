#!/bin/zsh
# Outbound v2 (local build only) — the ONE local stack every Outbound v2 builder shares. Kept on main (Owner 2026-12-14): made-up data only; the Outbound smoke suite needs it.
#   Postgres :55450 (nexus_ov2_test + nexus_ov2_unit_test) · Redis :6450 · API :8095 (HTTP only) · web dev :3200–3206.
# Nothing here reads a .env, starts the worker or the scheduler, or reaches a non-loopback host (`prove` checks it).
#
#   stack.sh up                         start (or create) the Postgres and Redis containers
#   stack.sh db [--scenario picking]    create + bootstrap both databases, smoke owner, Outbound seed (first time / after reset)
#   stack.sh reseed [--scenario …]      the Outbound seed + the FBA seed (seed-fba.mts) again (no restart): before every board comparison
#                                       (waits while another worktree's `stack.sh e2e` runs; see E2E LOCK below)
#                                       --scenario picking: PL-0912 open (the pick/pack specs) · --scenario review: base + the
#                                       pick floor, Trash, shipping rules, routing log, FBA hold/options/Amazon-cancel plans and
#                                       3 PENDING cards (the Owner's review server and audits; the e2e specs reseed base themselves)
#   stack.sh e2e <playwright args…>     `npx playwright test <args>` from this tree's apps/web, holding the E2E LOCK
#                                       e.g. OUTBOUND_BASE_URL=http://localhost:3201 stack.sh e2e -c smoke/outbound.config.ts smoke/outbound/pick.spec.ts
#   stack.sh api-start | api-stop       the API on :8095 from $OV2_API_TREE (default: the integration worktree)
#   stack.sh web-start <port> <tree>    `next dev` of a builder's worktree on <port> (3200–3206, at most 3 at once)
#   stack.sh web-stop <port>            stop that next dev
#   stack.sh status                     what runs
#   stack.sh prove [--base URL]         P1–P6: it is local (readings for the LEDGER); waits on the E2E LOCK like reseed, db, reset
#   stack.sh reset                      api-stop, drop nexus_ov2_test, db, api-start (new nonce and password)
#   stack.sh down                       api-stop, every web-stop, stop the containers
#
# E2E LOCK — nexus_ov2_test is shared by every worktree; a reseed in the middle of someone's Playwright run breaks it.
#   `e2e` takes an EXCLUSIVE flock on $S/e2e.lock (one file for all worktrees) for the whole run and writes who holds it
#   (worktree, pid, start, args) to $S/e2e.lock.holder. `reseed`, `prove`, `db` and `reset` take a SHARED lock on the same file, so they
#   wait while an e2e run holds it (and an e2e run waits for them). A reseed started BY the holding run (specs call
#   `stack.sh reseed` in beforeAll) sees OV2_E2E_LOCK_HELD=<lockfile>:<pid>, which `e2e` exports to its children, and
#   does not wait. Waits print the holder and give up after OV2_LOCK_TIMEOUT seconds (default 1800). The kernel drops
#   the lock when the holder exits, even on kill -9; Ctrl-C ends the run and releases it.
#   Use `stack.sh e2e …` instead of `npx playwright test …` for every run against this stack.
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
      --enc-key-file $S/enc.key --out $S/ov2-seed.json $(scenario_args "$@") \
    && $CLEAN_ENV npx tsx scripts/ov2/seed-fba.mts --url $ADMIN --out $S/ov2-seed.json $(scenario_args "$@") )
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

# ── E2E LOCK (see the header) ───────────────────────────────────────────────────────────────────────────────────────────
zmodload zsh/system
LOCK=$S/e2e.lock
LOCK_TIMEOUT=${OV2_LOCK_TIMEOUT:-1800}
lock_holder() {
  local h; h=$(cat $LOCK.holder 2>/dev/null) || { print "unknown (no $LOCK.holder)"; return; }
  local pid=${${(s: :)h}[2]:-}
  [[ -n "$pid" ]] && kill -0 $pid 2>/dev/null && print -- "$h" || print -- "$h (that pid is gone: the lock is held by another process)"
}
# take_lock <exclusive|shared>: sets LOCK_FD; waits up to LOCK_TIMEOUT, telling who holds it.
take_lock() {
  local -a mode; [[ $1 == shared ]] && mode=(-r)
  prepare_dir; : >> $LOCK
  zsystem flock -t 0 $mode -f LOCK_FD $LOCK 2>/dev/null && return 0
  print -u2 "… waiting for the e2e lock ($LOCK, up to ${LOCK_TIMEOUT}s); held by: $(lock_holder)"
  zsystem flock -t $LOCK_TIMEOUT -i 2 $mode -f LOCK_FD $LOCK 2>/dev/null \
    || die "gave up after ${LOCK_TIMEOUT}s waiting for the e2e lock $LOCK; held by: $(lock_holder)"
  print -u2 "✓ e2e lock free"
}
# A reseed/prove inside the run that holds the lock: OV2_E2E_LOCK_HELD=<this lock file>:<a live pid>.
inside_holder() {
  local m=${OV2_E2E_LOCK_HELD:-}
  [[ "${m%:*}" == "$LOCK" && -n "${m##*:}" ]] && kill -0 ${m##*:} 2>/dev/null
}
with_shared_lock() { inside_holder || take_lock shared; "$@" }

cmd_e2e() {
  inside_holder && die "already inside a stack.sh e2e run (OV2_E2E_LOCK_HELD=$OV2_E2E_LOCK_HELD)"
  take_lock exclusive
  print -- "$SEED_TREE $$ $(date '+%Y-%m-%dT%H:%M:%S%z') $*" > $LOCK.holder
  e2e_release() { [[ "$(cut -d' ' -f2 $LOCK.holder 2>/dev/null)" == $$ ]] && rm -f $LOCK.holder; zsystem flock -u $LOCK_FD 2>/dev/null || true }
  trap 'e2e_release; exit 130' INT; trap 'e2e_release; exit 143' TERM HUP
  print -u2 "✓ e2e lock held ($LOCK) by $SEED_TREE pid $$"
  local rc=0
  ( cd $SEED_TREE/apps/web && OV2_E2E_LOCK_HELD=$LOCK:$$ npx playwright test "$@" ) || rc=$?
  e2e_release
  return $rc
}

# SAFETY — a .env in the tree would be loaded by the app (env.ts loads the CWD .env, then the root .env) and could
# point it at production. Refuse to start when one exists; tracked *.example templates are never loaded.
refuse_env_files() {
  setopt local_options null_glob
  local tree=$1 app=$2
  local -a found=($tree/.env* $tree/apps/$app/.env*); found=(${found:#*.example})
  (( ${#found} == 0 )) || die "refusing to start: .env file(s) in the tree: ${found[*]} (move them out first)"
}

# NEXUS_ENABLE_FBA_AUTOMATION_CRON=1 only lets the FBA automation's level read Propose (as the boards draw it): its cron is
# registered by runtime/scheduler.ts alone, which this stack never starts, and a run never calls Amazon.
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
      NEXUS_ENABLE_FBA_AUTOMATION_CRON=1 \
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
  # Only real node/npm programs count: a shell whose command TEXT names these words (a builder's own check) is not a worker.
  local bg; bg=$(ps -ax -o pid=,command= | grep -E '^ *[0-9]+ (node|npm|npx)[^ ]* .*(background\.ts|dev:worker|dev:scheduler)' || true)
  print "P4 worker/scheduler processes: ${bg:-none}"; [[ -z "$bg" ]] || ok=0
  # P5 — the seed's rows
  local p5; p5=$(psql_admin -c "SELECT (SELECT count(*) FROM \"Order\" WHERE id LIKE 'ov2\\_%') || ' / ' ||
    (SELECT count(*) FROM \"ChannelConnection\" WHERE COALESCE(\"accessToken\",\"refreshToken\",\"ebayAccessToken\",\"ebayRefreshToken\",\"credentialsEnc\") IS NOT NULL) || ' / ' ||
    (SELECT count(*) FROM \"Product\" WHERE id LIKE 'ov2\\_%')")
  local orders_expected; orders_expected=$(node -p "require('$S/ov2-seed.json').counts.orders ?? 34")   # 34 fixture + hero + history orders
  print "P5 orders ov2 / connections with credentials / products ov2: $p5 (expected $orders_expected / 0 / 49)"; [[ "$p5" == "$orders_expected / 0 / 49" ]] || ok=0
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
  db) with_shared_lock cmd_db "$@" ;;
  reseed) prepare_dir; with_shared_lock seed "$@" ;;
  e2e) cmd_e2e "$@" ;;
  api-start) cmd_api_start ;;
  api-stop) cmd_api_stop ;;
  web-start) cmd_web_start "$@" ;;
  web-stop) cmd_web_stop "$@" ;;
  status) cmd_status ;;
  prove) with_shared_lock cmd_prove "$@" ;;
  reset) with_shared_lock cmd_reset "$@" ;;
  down) cmd_down ;;
  *) die "unknown command '$sub' (see the header of $0)" ;;
esac

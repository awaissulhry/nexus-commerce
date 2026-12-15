#!/bin/zsh
# ISR v2 (local build only) — the ONE local stack every ISR v2 builder (Inbound · Stock · Replenishment) shares.
# Copy of scripts/ov2/stack.sh with its own ports, database, locks and seeds. Made-up data only.
#   Postgres :55460 (nexus_isr2_test + nexus_isr2_unit_test) · Redis :6460 · API :8096 (HTTP only)
#   web dev: :3210 lead/Owner review · :3211 Inbound · :3212 Stock · :3213 Replenishment · :3214–3216 spare
# Nothing here reads a .env, starts the worker or the scheduler, or reaches a non-loopback host (`prove` checks it).
#
#   stack.sh up                              start (or create) the Postgres and Redis containers
#   stack.sh db                              create + bootstrap both databases, smoke owner, base seed + the 3 page seeds
#   stack.sh reseed <inbound|stock|replenishment|fba>   that page's seed again (deletes + re-inserts only that page's rows);
#                                            `reseed replenishment` runs the fba seed after it (R's purge recreates BrandSettings + PO-2662)
#   stack.sh reseed base                     LEAD ONLY: base + all 3 page seeds again (takes the base lock exclusively)
#   stack.sh e2e --tree <worktree> --page <inbound|stock|replenishment|fba|outbound> <playwright args…>
#                                            `npx playwright test <args>` from <worktree>/apps/web, holding that page's lock
#   stack.sh api-start | api-stop            the API on :8096 from $ISR2_API_TREE (default: the integration worktree)
#   stack.sh web-start <port> <tree>         `next dev` of a worktree on <port> (3210–3216; at most 3 next dev on the Mac, 3200–3216)
#   stack.sh web-look <port> <tree>          a PRODUCTION web for look checks: `next build` (through heavy.sh, 8 GB) then
#                                            `next start -p <port>`, with web-start's env (API :8096, proxy, workspaces on)
#   stack.sh web-stop <port>                 stop that next dev / next start
#   stack.sh status                          what runs, the seed counts
#   stack.sh prove [--base URL]              P1–P6: it is local, and the seeds are there (readings for the LEDGER)
#   stack.sh reset                           LEAD ONLY: api-stop, drop nexus_isr2_test, db, api-start (new nonce and password)
#   stack.sh down                            api-stop, every web-stop 3210–3216, stop the containers
#
# LOCKS — nexus_isr2_test is shared by every worktree. Two kinds of lock file in $S:
#   base.lock       `e2e`, `reseed <page>` and `prove` take it SHARED; `db`, `reseed base`, `reset` take it EXCLUSIVE.
#   e2e-<page>.lock `e2e --page <page>` takes it EXCLUSIVE for the whole run; `reseed <page>` takes it SHARED.
#   So one page's e2e never waits for another page's e2e; a base reseed waits for every run.
#   A reseed started BY the holding run (specs call `stack.sh reseed <page>` in beforeAll) sees
#   ISR2_E2E_LOCK_HELD=<page>:<pid>, which `e2e` exports, and does not wait. Waits give up after ISR2_LOCK_TIMEOUT s (1800).
#   Inbound specs receive into IT-RCV-E2E only, so Stock specs never see their numbers move.
set -euo pipefail

HERE=${0:A:h}
SEED_TREE=${HERE:h:h}                                    # the worktree that holds these scripts
WT=${ISR2_API_TREE:-$HOME/nexus-worktrees/isr-v2}        # the integration worktree: the API runs from it
S=${ISR2_STACK_DIR:-$HOME/nexus-archive/isr-v2/stack}
PG=nexus-isr2-pg; REDIS=nexus-isr2-redis
PG_PORT=55460; REDIS_PORT=6460; API_PORT=${ISR2_API_PORT:-8096}
# A SECOND STACK (the gate): its own database, API port, Redis number, app login and state folder. Set all five or none:
#   ISR2_DB=nexus_isr2_gate_test ISR2_API_PORT=8094 ISR2_REDIS_DB=4 ISR2_APP_LOGIN=nexus_gate_app ISR2_STACK_DIR=…/stack-gate
# The login is its own because a role belongs to the whole server: `db` gives it a new password, and on the shared login
# that would cut off the API on :8096.
DB=${ISR2_DB:-nexus_isr2_test}; REDIS_DB=${ISR2_REDIS_DB:-0}; APP_LOGIN=${ISR2_APP_LOGIN:-nexus_smoke_app}
own_db=0; [[ $DB != nexus_isr2_test ]] && own_db=1
own_parts=0
[[ $API_PORT != 8096 ]] && own_parts=$((own_parts + 1))
[[ $REDIS_DB != 0 ]] && own_parts=$((own_parts + 1))
[[ $APP_LOGIN != nexus_smoke_app ]] && own_parts=$((own_parts + 1))
[[ ${S:A} != ${HOME:A}/nexus-archive/isr-v2/stack ]] && own_parts=$((own_parts + 1))
(( own_parts == own_db * 4 )) || { print -u2 "✗ a second stack sets ISR2_DB, ISR2_API_PORT, ISR2_REDIS_DB, ISR2_APP_LOGIN and ISR2_STACK_DIR together"; exit 1; }
[[ $DB == nexus_isr2_*test && $DB != nexus_isr2_unit_test && $REDIS_DB == <0-15> ]] || { print -u2 "✗ bad ISR2_DB or ISR2_REDIS_DB"; exit 1; }
REDIS_TARGET=redis://127.0.0.1:$REDIS_PORT; (( REDIS_DB )) && REDIS_TARGET+=/$REDIS_DB
ADMIN=postgresql://postgres@127.0.0.1:$PG_PORT/$DB
UNIT=postgresql://postgres@127.0.0.1:$PG_PORT/nexus_isr2_unit_test
PAGES=(inbound stock replenishment fba)   # fba LAST: it reads the other pages' rows
CLEAN_ENV=(env -i HOME=$HOME PATH=$PATH TERM=${TERM:-dumb} TZ=UTC)

die() { print -u2 "✗ $*"; exit 1; }
listening() { lsof -tiTCP:$1 -sTCP:LISTEN 2>/dev/null || true }
is_page() { (( ${PAGES[(Ie)$1]} )) }

prepare_dir() {
  mkdir -p $S && chmod 700 $S
  [[ -s $S/enc.key ]] || { openssl rand -base64 32 > $S/enc.key && chmod 600 $S/enc.key; }
}

cmd_up() {
  prepare_dir
  if docker inspect $PG >/dev/null 2>&1; then docker start $PG >/dev/null
  else docker run -d --name $PG -p 127.0.0.1:$PG_PORT:5432 -e POSTGRES_HOST_AUTH_METHOD=trust -e TZ=UTC --memory 1g pgvector/pgvector:pg17 >/dev/null; fi
  if docker inspect $REDIS >/dev/null 2>&1; then docker start $REDIS >/dev/null
  else docker run -d --name $REDIS -p 127.0.0.1:$REDIS_PORT:6379 --memory 128m redis:7-alpine >/dev/null; fi
  for i in {1..60}; do docker exec $PG pg_isready -U postgres -q 2>/dev/null && break; sleep 1; done
  docker exec $PG pg_isready -U postgres -q || die "Postgres did not start"
  print "✓ up: Postgres 127.0.0.1:$PG_PORT, Redis 127.0.0.1:$REDIS_PORT"
}

# seed_one <base|inbound|stock|replenishment|fba> [extra args]: one seed file; it writes its own part of isr2-seed.json.
seed_one() {
  local what=$1; shift
  ( cd $SEED_TREE && $CLEAN_ENV npx tsx scripts/isr2/seed-$what.mts --url $ADMIN --enc-key-file $S/enc.key --out $S/isr2-seed.json "$@" )
}
seed_all() { seed_one base "$@"; local p; for p in $PAGES; do seed_one $p; done }

cmd_db() {
  prepare_dir
  ( cd $SEED_TREE
    $CLEAN_ENV npx tsx scripts/ci/prepare-test-database.mts --url $ADMIN
    $CLEAN_ENV npx tsx scripts/ci/seed-smoke.mts --url $ADMIN --out $S/smoke.json --app-login $APP_LOGIN
    (( own_db )) || $CLEAN_ENV npx tsx scripts/ci/prepare-test-database.mts --url $UNIT )
  seed_all "$@"
}

api_pid() { listening $API_PORT | head -1 }

# ── LOCKS (see the header) ──────────────────────────────────────────────────────────────────────────────────────────────
zmodload zsh/system
LOCK_TIMEOUT=${ISR2_LOCK_TIMEOUT:-1800}
lock_holder() {
  local h; h=$(cat $1.holder 2>/dev/null) || { print "unknown (no $1.holder)"; return; }
  local pid=${${(s: :)h}[2]:-}
  [[ -n "$pid" ]] && kill -0 $pid 2>/dev/null && print -- "$h" || print -- "$h (that pid is gone: the lock is held by another process)"
}
# take_lock <file> <exclusive|shared> <fd var name>: waits up to LOCK_TIMEOUT, telling who holds it.
take_lock() {
  local file=$1 kind=$2 var=$3; local -a mode; [[ $kind == shared ]] && mode=(-r)
  prepare_dir; : >> $file
  zsystem flock -t 0 $mode -f $var $file 2>/dev/null && return 0
  print -u2 "… waiting for $file (${kind}, up to ${LOCK_TIMEOUT}s); held by: $(lock_holder $file)"
  zsystem flock -t $LOCK_TIMEOUT -i 2 $mode -f $var $file 2>/dev/null \
    || die "gave up after ${LOCK_TIMEOUT}s waiting for $file; held by: $(lock_holder $file)"
  print -u2 "✓ $file free"
}
# Inside the e2e run that holds a page lock: ISR2_E2E_LOCK_HELD=<page>:<a live pid>.
inside_holder() {
  local m=${ISR2_E2E_LOCK_HELD:-}
  [[ -n "$m" && -n "${m##*:}" ]] && kill -0 ${m##*:} 2>/dev/null
}
BASE_FD=0; PAGE_FD=0
with_base_shared() { inside_holder || take_lock $S/base.lock shared BASE_FD; "$@" }
with_base_exclusive() { inside_holder && die "not allowed inside an e2e run"; take_lock $S/base.lock exclusive BASE_FD; "$@" }

cmd_reseed() {
  local what=${1:-}; (( $# )) && shift
  if [[ "$what" == base ]]; then
    with_base_exclusive seed_all "$@"
  elif is_page "$what"; then
    if inside_holder; then seed_one $what "$@"; if [[ "$what" == replenishment ]]; then seed_one fba; fi; return; fi
    take_lock $S/base.lock shared BASE_FD
    take_lock $S/e2e-$what.lock shared PAGE_FD
    seed_one $what "$@"
    # F NEED 02:32: R's purge recreates BrandSettings + PO-2662, which the fba rows point at → fba again, under the same base lock.
    if [[ "$what" == replenishment ]]; then seed_one fba; fi
  else
    die "reseed <inbound|stock|replenishment|fba|base>"
  fi
}

cmd_e2e() {
  local tree= page=
  while [[ "${1:-}" == --tree || "${1:-}" == --page ]]; do
    if [[ "$1" == --tree ]]; then tree=${2:-}; else page=${2:-}; fi; shift 2
  done
  [[ -d "$tree/apps/web" ]] || die "e2e --tree <worktree> --page <page> <playwright args…>: no apps/web in '$tree'"
  [[ "$page" == (inbound|stock|replenishment|fba|outbound) ]] || die "e2e --page must be inbound, stock, replenishment, fba or outbound"
  inside_holder && die "already inside a stack.sh e2e run (ISR2_E2E_LOCK_HELD=$ISR2_E2E_LOCK_HELD)"
  local lock=$S/e2e-$page.lock
  take_lock $S/base.lock shared BASE_FD
  take_lock $lock exclusive PAGE_FD
  print -- "$tree $$ $(date -u '+%Y-%m-%dT%H:%M:%SZ') $page $*" > $lock.holder
  e2e_release() { [[ "$(cut -d' ' -f2 $lock.holder 2>/dev/null)" == $$ ]] && command rm -f $lock.holder; zsystem flock -u $PAGE_FD 2>/dev/null || true }
  trap 'e2e_release; exit 130' INT; trap 'e2e_release; exit 143' TERM HUP
  print -u2 "✓ $lock held by $tree pid $$"
  local rc=0
  ( cd $tree/apps/web && ISR2_E2E_LOCK_HELD=$page:$$ ISR2_STACK=$HERE/stack.sh ISR2_SEED_JSON=$S/isr2-seed.json ISR2_SMOKE_JSON=$S/smoke.json ISR2_ADMIN_DB_URL=$ADMIN \
      npx playwright test "$@" ) || rc=$?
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

# NEXUS_DISABLE_RATE_LIMIT=1: this local API only. Every lane and spec here is one IP, so a long run passes 2000 requests a minute.
# NEXUS_ENABLE_AUTO_PO_CRON=0 always (Owner O8): auto-PO stays off. The scheduler is never started here anyway.
cmd_api_start() {
  refuse_env_files $WT api
  [[ -z "$(api_pid)" ]] || die "something already listens on :$API_PORT (stack.sh api-stop first)"
  [[ -s $S/smoke.json ]] || die "no $S/smoke.json: run stack.sh db first"
  local app_db; app_db=$(node -p "require('$S/smoke.json').appDatabaseUrl")
  [[ "$app_db" == postgresql://$APP_LOGIN:*@127.0.0.1:$PG_PORT/$DB ]] || die "smoke.json app database is not the local one"
  ( cd $WT/apps/api && $CLEAN_ENV NODE_ENV=production PORT=$API_PORT NEXUS_API_HOST=127.0.0.1 \
      DATABASE_URL=$app_db DIRECT_DATABASE_URL=$app_db REDIS_URL=$REDIS_TARGET \
      NEXUS_WORKSPACES_ENABLED=1 NEXUS_RBAC_MODE=enforce NEXUS_AMAZON_ENV_TOKEN=off \
      NEXUS_ENABLE_SENDCLOUD_REAL=false NEXUS_CREDENTIAL_ENC_KEY=$(cat $S/enc.key) \
      NEXUS_DISABLE_RATE_LIMIT=1 \
      NEXUS_ENABLE_AUTO_PO_CRON=0 CLOUDINARY_CLOUD_NAME= CLOUDINARY_API_KEY= CLOUDINARY_API_SECRET= CLOUDINARY_URL= \
      nohup node --import tsx src/index.ts > $S/api.log 2>&1 & )
  for i in {1..90}; do curl -sf http://127.0.0.1:$API_PORT/api/health/ready >/dev/null 2>&1 && break; sleep 1; done
  curl -sf http://127.0.0.1:$API_PORT/api/health/ready >/dev/null || die "API did not become ready (see $S/api.log)"
  print "✓ API :$API_PORT ready (pid $(api_pid), tree $WT @ $(git -C $WT rev-parse --short HEAD))"
}

cmd_api_stop() {
  local p; for p in $(listening $API_PORT); do kill $p; done
  for i in {1..20}; do [[ -z "$(api_pid)" ]] && break; sleep 0.5; done
  print "✓ API :$API_PORT stopped"
}

cmd_web_start() {
  local port=${1:-} tree=${2:-}
  [[ "$port" == 321[0-6] ]] || die "web-start <port 3210–3216> <worktree>"
  [[ -d "$tree/apps/web" ]] || die "no apps/web in '$tree'"
  refuse_env_files $tree web
  [[ -z "$(listening $port)" ]] || die ":$port already listens"
  local running=0 p; for p in {3200..3216}; do [[ -n "$(listening $p)" ]] && running=$((running + 1)); done
  (( running < 3 )) || die "3 next dev already run on this Mac (3200–3216; memory): stop one first"
  local app_db; app_db=$(node -p "require('$S/smoke.json').appDatabaseUrl")
  ( cd $tree/apps/web && $CLEAN_ENV NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_WORKSPACES_ENABLED=1 NODE_OPTIONS=--max-old-space-size=8192 \
      NEXT_PUBLIC_API_URL=http://localhost:$API_PORT NEXUS_API_PROXY_TARGET=http://localhost:$API_PORT DATABASE_URL=$app_db \
      nohup nice -n 15 npx next dev -p $port > $S/web-$port.log 2>&1 & )
  for i in {1..120}; do curl -s -o /dev/null http://localhost:$port/login 2>/dev/null && break; sleep 1; done
  print "✓ web :$port (tree $tree, log $S/web-$port.log)"
}

# 2026-12-15 (LEAD TASK S 00:36): the look-check web. One env for every lane (R hit CORS building it by hand): the same
# variables as web-start, baked in by `next build` (NEXT_PUBLIC_* are read at build time), then `next start`.
cmd_web_look() {
  local port=${1:-} tree=${2:-}
  [[ "$port" == 321[0-6] ]] || die "web-look <port 3210–3216> <worktree>"
  [[ -d "$tree/apps/web" ]] || die "no apps/web in '$tree'"
  refuse_env_files $tree web
  [[ -z "$(listening $port)" ]] || die ":$port already listens"
  local running=0 p; for p in {3200..3216}; do [[ -n "$(listening $p)" ]] && running=$((running + 1)); done
  # LEAD 2026-12-15 18:04: 5 for production builds (small once started; builds queue in heavy.sh). next dev stays at 3.
  (( running < 5 )) || die "5 web servers already run on this Mac (3200–3216; memory): stop one first"
  [[ -s $S/smoke.json ]] || die "no $S/smoke.json: run stack.sh db first"
  local app_db; app_db=$(node -p "require('$S/smoke.json').appDatabaseUrl")
  local heavy=$HOME/nexus-factory-v2/build/tools/lead/heavy.sh
  local web_env=(NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_WORKSPACES_ENABLED=1 NODE_OPTIONS=--max-old-space-size=8192
    NEXT_PUBLIC_API_URL=http://localhost:$API_PORT NEXUS_API_PROXY_TARGET=http://localhost:$API_PORT DATABASE_URL=$app_db)
  print "… next build of $tree (heavy.sh queue; log $S/web-$port-build.log)"
  ( cd $tree/apps/web && $CLEAN_ENV $web_env zsh $heavy npx next build > $S/web-$port-build.log 2>&1 ) \
    || die "next build failed (see $S/web-$port-build.log)"
  ( cd $tree/apps/web && $CLEAN_ENV $web_env nohup nice -n 15 npx next start -p $port > $S/web-$port.log 2>&1 & )
  for i in {1..120}; do curl -s -o /dev/null http://localhost:$port/login 2>/dev/null && break; sleep 1; done
  curl -s -o /dev/null http://localhost:$port/login 2>/dev/null || die "next start did not answer on :$port (see $S/web-$port.log)"
  print "✓ web :$port production build (tree $tree @ $(git -C $tree rev-parse --short HEAD), log $S/web-$port.log)"
}

cmd_web_stop() {
  local port=${1:-}; [[ "$port" == 321[0-6] ]] || die "web-stop <port 3210–3216>"
  local p; for p in $(listening $port); do pkill -P $p 2>/dev/null || true; kill $p 2>/dev/null || true; done
  print "✓ web :$port stopped"
}

cmd_status() {
  docker ps --filter name=nexus-isr2 --format '{{.Names}} {{.Status}} {{.Ports}}'
  print "API :$API_PORT pid ${$(api_pid):-none}"
  local p; for p in {3200..3216}; do [[ -n "$(listening $p)" ]] && print "web :$p pid $(listening $p | head -1)"; done
  [[ -s $S/isr2-seed.json ]] && node -e "const s=require('$S/isr2-seed.json'); for (const k of ['base','inbound','stock','replenishment','fba']) if (s[k]) console.log('seed '+k+' '+s[k].seededAt+' '+JSON.stringify(s[k].counts))"
  true
}

cmd_prove() {
  local base=http://localhost:3210
  [[ "${1:-}" == "--base" && -n "${2:-}" ]] && base=$2
  setopt local_options null_glob
  local ok=1 pid; pid=$(api_pid)
  [[ -n "$pid" ]] || die "the API does not run"
  # P1 — no .env in the API tree nor in this tree
  local -a found=($WT/.env* $WT/apps/*/.env* $SEED_TREE/.env* $SEED_TREE/apps/*/.env*); found=(${found:#*.example}); local envs=${#found}
  print "P1 .env files in the trees (not counting tracked .env.example): $envs (expected 0)${found:+ → $found}"; [[ $envs == 0 ]] || ok=0
  # P2 — the API's database and Redis are local
  local penv; penv=$(ps eww -o command= -p $pid | tr ' ' '\n' | grep -E '^(DATABASE_URL|DIRECT_DATABASE_URL|REDIS_URL)=' | sed -E 's#//([^:@/]+):[^@]*@#//\1:***@#')
  print "P2 API env:"; print -- "$penv" | sed 's/^/   /'
  if print -- "$penv" | grep -vqE "@127\.0\.0\.1:$PG_PORT/$DB\$|^REDIS_URL=$REDIS_TARGET\$"; then ok=0; print "   ✗ a non-local target"; fi
  [[ $(print -- "$penv" | wc -l | tr -d ' ') == 3 ]] || { ok=0; print "   ✗ expected 3 variables"; }
  # P3 — every open connection of the API is loopback
  local remotes; remotes=$(lsof -a -nP -iTCP -sTCP:ESTABLISHED -p $pid 2>/dev/null | awk 'NR>1 {split($9,a,"->"); print a[2]}' | sed -E 's/:[0-9]+$//' | sort -u | tr '\n' ' ')
  print "P3 API remote hosts: ${remotes:-none}"
  for h in ${=remotes}; do [[ "$h" == 127.0.0.1 || "$h" == "[::1]" || "$h" == localhost ]] || { ok=0; print "   ✗ $h"; }; done
  # P4 — no worker, no scheduler (only real node/npm programs count)
  local bg; bg=$(ps -ax -o pid=,command= | grep -E '^ *[0-9]+ (node|npm|npx)[^ ]* .*(background\.ts|dev:worker|dev:scheduler)' || true)
  print "P4 worker/scheduler processes: ${bg:-none}"; [[ -z "$bg" ]] || ok=0
  # P5 — the seeds' rows, counted in the database, against isr2-seed.json
  print "P5 seed rows (database vs isr2-seed.json):"
  if ( cd $SEED_TREE && $CLEAN_ENV npx tsx scripts/isr2/prove-rows.mts --url $ADMIN --seed $S/isr2-seed.json ); then :; else ok=0; fi
  # P6 — the browser: nonce through the page proxy, the 3 pages' reads, no request leaves the Mac
  print "P6 browser on $base:"
  if ( cd $SEED_TREE && $CLEAN_ENV node scripts/isr2/prove-local.mjs --base $base --seed $S/smoke.json --isr2 $S/isr2-seed.json ); then :; else ok=0; fi
  (( ok )) && print "✓ PROVE GREEN" || die "PROVE RED"
}

cmd_reset() {
  (( own_db )) && die "reset is for the shared stack only"
  cmd_api_stop
  docker exec $PG psql -U postgres -qc 'DROP DATABASE IF EXISTS nexus_isr2_test WITH (FORCE)'
  docker exec $PG psql -U postgres -qc 'DROP DATABASE IF EXISTS nexus_isr2_unit_test WITH (FORCE)'
  cmd_db "$@"
  cmd_api_start
  local p; for p in {3210..3216}; do [[ -n "$(listening $p)" ]] && print "! restart web :$p (stack.sh web-stop $p && stack.sh web-start $p <tree>): its database password changed"; done
  true
}

cmd_down() {
  (( own_db )) && die "down stops the shared containers: use api-stop and web-stop here"
  cmd_api_stop
  local p; for p in {3210..3216}; do [[ -n "$(listening $p)" ]] && cmd_web_stop $p; done
  docker stop $PG $REDIS >/dev/null 2>&1 || true
  print "✓ down"
}

sub=${1:-status}; (( $# )) && shift
case $sub in
  up) cmd_up ;;
  db) with_base_exclusive cmd_db "$@" ;;
  reseed) prepare_dir; cmd_reseed "$@" ;;
  e2e) cmd_e2e "$@" ;;
  api-start) cmd_api_start ;;
  api-stop) cmd_api_stop ;;
  web-start) cmd_web_start "$@" ;;
  web-look) cmd_web_look "$@" ;;
  web-stop) cmd_web_stop "$@" ;;
  status) cmd_status ;;
  prove) with_base_shared cmd_prove "$@" ;;
  reset) with_base_exclusive cmd_reset "$@" ;;
  down) cmd_down ;;
  *) die "unknown command '$sub' (see the header of $0)" ;;
esac

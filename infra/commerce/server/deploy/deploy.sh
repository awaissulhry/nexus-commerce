#!/usr/bin/env bash
# The ONE way a release reaches Commerce's own server (docs/local-hosting/deploy/plan.md).
#
#   deploy.sh deploy <sha>     the release flow; GitHub starts it through deploy-entry.sh, a person may run it by hand
#   deploy.sh rollback <sha>   an older main commit back, WITHOUT migrations (refused when production has a migration
#                              that commit does not hold)
#
# Order of a deploy: pull both images while the old version serves → check the web image → refresh repo/ from the
# release → backup when the release adds migrations → env-check, db-guard, migrate, app-login (one-shots; the old API
# still serves) → api (ready AND build = sha) → web → worker + scheduler (exactly one each) → the public check → prune.
# A failure before the API switch changes nothing that runs. A failure after it puts the previous tag back by itself.
# Only one failure does not: the public address is silent now, and it was silent for the old version before the release too.
#
# Public logs: GitHub streams this output into a PUBLIC repository's run log. Print SHAs, names and timings only:
# never a host, a domain, an address or a secret.
set -Eeuo pipefail

BASE=/opt/commerce-server
SETTINGS="$BASE/settings.env"
DC="$BASE/dc"
SRC="$BASE/src/nexus-commerce"
HERE="$BASE/deploy"
HISTORY="$HERE/history.log"
KEEP=5
API_LOCAL=http://127.0.0.1:8180/api/health/ready
WEB_LOCAL=http://127.0.0.1:3100/

say() { printf '%s %s\n' "$(date -u +%H:%M:%S)" "$*"; }
die() { say "✗ $*"; exit 1; }
setting() { sed -n "s/^$1=//p" "$SETTINGS" | tail -1; }
set_tag() { sed -i "s/^COMMERCE_IMAGE_TAG=.*/COMMERCE_IMAGE_TAG=$1/" "$SETTINGS"; [ "$(setting COMMERCE_IMAGE_TAG)" = "$1" ] || die "could not set the tag"; }
record() { printf '%s %s %s %s %ss\n' "$(date -u +%FT%TZ)" "$1" "$2" "$3" "$(( $(date +%s) - START ))" >> "$HISTORY"; }

# api ready AND serving the expected build (the first 8 of the SHA), polled every 2 s.
wait_api() {
  local want=${1:0:8} limit=$2 t=0
  while [ "$t" -lt "$limit" ]; do
    if curl -fsS --max-time 4 "$API_LOCAL" 2>/dev/null | grep -q "\"build\":\"$want\""; then return 0; fi
    sleep 2; t=$((t + 2))
  done
  return 1
}
wait_web() {
  local limit=$1 t=0 code
  while [ "$t" -lt "$limit" ]; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 4 "$WEB_LOCAL" || true)
    if [ -n "$code" ] && [ "$code" != 000 ] && [ "$code" -lt 500 ]; then return 0; fi
    sleep 2; t=$((t + 2))
  done
  return 1
}
container() { docker ps -q --filter "label=com.docker.compose.project=commerce-server" --filter "label=com.docker.compose.service=$1"; }
wait_healthy() {
  local svc=$1 limit=$2 t=0 id
  while [ "$t" -lt "$limit" ]; do
    id=$(container "$svc" | head -1)
    if [ -n "$id" ] && [ "$(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null)" = healthy ]; then return 0; fi
    sleep 3; t=$((t + 3))
  done
  return 1
}
exactly_one() { local n; n=$(container "$1" | wc -l); [ "$n" -eq 1 ] || { say "$1 runs $n times (must be 1)"; return 1; }; }

# Start programs. Docker's own words can hold a name of this server, so they stay in a file here and never go to the public log.
start() {
  "$DC" up -d --no-deps "$@" > "$HERE/last-start.log" 2>&1 && return 0
  say "Docker did not start: $* (its words: $HERE/last-start.log)"; return 1
}

# One question over the public address: does it serve this build? Leaves the answer code in PUBLIC_CODE; prints nothing.
PUBLIC_CODE=
ask_public() {
  local want=${1:0:8} body
  body=$(curl -sS --max-time 10 -w '\n%{http_code}' "$(setting COMMERCE_PUBLIC_API_URL)/api/health/ready" 2>/dev/null) || true
  PUBLIC_CODE=${body##*$'\n'}
  [ "$PUBLIC_CODE" = 200 ] && grep -q "\"build\":\"$want\"" <<< "$body"
}
# A few tries: one lost call is no reason to take a good release back. Says the answer code, never the address.
wait_public() {
  local sha=$1 tries=$2 n
  for n in $(seq 1 "$tries"); do
    ask_public "$sha" && return 0
    [ "$n" = "$tries" ] || sleep 3
  done
  say "the public address does not serve ${sha:0:8} ($tries tries, the last answer: ${PUBLIC_CODE:-none})"; return 1
}

switch_programs() {
  local sha=$1
  say "api → ${sha:0:8}"
  start api || return 1
  wait_api "$sha" 180 || { say "api did not serve ${sha:0:8} within 3 min"; return 1; }
  say "web → ${sha:0:8}"
  start web || return 1
  wait_web 120 || { say "web did not answer within 2 min"; return 1; }
  say "worker + scheduler → ${sha:0:8}"
  start worker scheduler || return 1
  wait_healthy worker 180 || { say "worker not healthy within 3 min"; return 1; }
  wait_healthy scheduler 180 || { say "scheduler not healthy within 3 min"; return 1; }
  exactly_one worker && exactly_one scheduler
}

# After the switch began: the previous tag back on every program, no migrations (the old image's applied-but-missing
# gate would refuse the newer rows; additive migrations leave the old code working).
roll_back() {
  local from=$1 to=$2
  say "↩ rolling back to ${to:0:8}"
  set_tag "$to"
  start api web worker scheduler || true
  if wait_api "$to" 180; then
    say "↩ ${to:0:8} serves again"; record rolled-back "$from" "$to"
    # The API alone is not Nexus: without these two no order comes in and no stock number goes out.
    local svc; for svc in worker scheduler; do wait_healthy "$svc" 120 && say "↩ $svc runs again" || say "✗ $svc does NOT run: a person must look now"; done
  else say "✗ ${to:0:8} is NOT healthy either: a person must look now"; record rollback-failed "$from" "$to"; fi
  exit 1
}

pull_and_check() {
  local sha=$1 registry
  registry=$(setting COMMERCE_REGISTRY)
  say "images nexus-api + nexus-web-home ${sha:0:8}"
  # An image already on the server is used as it is: older releases (and a web built on the server) may not be on GHCR.
  local name
  for name in nexus-api nexus-web-home; do
    docker image inspect "$registry/$name:$sha" >/dev/null 2>&1 && continue
    docker pull -q "$registry/$name:$sha" >/dev/null || die "$name:${sha:0:8} is neither on the server nor on GHCR"
  done
  local url; url=$(setting COMMERCE_PUBLIC_API_URL)
  [ -n "$url" ] || die "COMMERCE_PUBLIC_API_URL is missing from settings.env"
  "$BASE/repo/check-web-image.sh" "$registry/nexus-web-home:$sha" "$url" >/dev/null 2>&1 || die "the web image check failed (run repo/check-web-image.sh by hand)"
  say "✓ both images pulled and the web image checked"
}

refresh_repo() {
  local sha=$1 tmp
  tmp=$(mktemp -d)
  git -C "$SRC" archive "$sha" infra/commerce/server | tar -x -C "$tmp"
  cp -a "$tmp/infra/commerce/server/." "$BASE/repo/"
  rm -rf "$tmp"
}

prune() {
  local registry keep previous=$1
  registry=$(setting COMMERCE_REGISTRY)
  keep=$(awk '$2=="deployed"||$2=="rolled-back-by-hand"{print $4}' "$HISTORY" 2>/dev/null | tail -n "$KEEP")
  docker images --format '{{.Repository}}:{{.Tag}}' | grep -E "^$registry/nexus-(api|web-home):[0-9a-f]{40}$" | while read -r img; do
    tag=${img##*:}
    grep -qx "$tag" <<< "$keep" && continue
    [ "$tag" = "$(setting COMMERCE_IMAGE_TAG)" ] && continue
    [ "$tag" = "$previous" ] && continue
    docker rmi "$img" >/dev/null 2>&1 || true
  done
}

main() {
  local mode=${1:-} sha=${2:-}
  [[ "$mode" =~ ^(deploy|rollback)$ ]] || die "usage: deploy.sh deploy|rollback <40-character sha>"
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || die "the sha must be 40 lowercase hex characters"
  exec 9>"$HERE/.lock"; flock -n 9 || die "another deploy runs now"
  START=$(date +%s)
  local current; current=$(setting COMMERCE_IMAGE_TAG)
  git -C "$SRC" fetch -q origin main
  git -C "$SRC" merge-base --is-ancestor "$sha" origin/main || die "${sha:0:8} is not on main"

  if [ "$mode" = deploy ]; then
    if [ "$sha" = "$current" ]; then say "✓ ${sha:0:8} is live already: nothing to do"; exit 0; fi
    git -C "$SRC" merge-base --is-ancestor "$current" "$sha" || die "${sha:0:8} is not newer than the live ${current:0:8}"
  else
    git -C "$SRC" merge-base --is-ancestor "$sha" "$current" || die "${sha:0:8} is not older than the live ${current:0:8}"
    # Every migration production applied must exist in the target, or its gate refuses to start.
    local missing
    missing=$(comm -23 \
      <(docker exec commerce-server-postgres-1 sh -c 'psql -U "$POSTGRES_USER" -d nexus_production -tAc "select migration_name from _prisma_migrations where finished_at is not null and rolled_back_at is null"' | sort -u) \
      <(git -C "$SRC" ls-tree --name-only "$sha" packages/database/prisma/migrations/ | xargs -n1 basename | sort -u))
    [ -z "$missing" ] || die "${sha:0:8} lacks migrations production has: $(tr '\n' ' ' <<< "$missing")— restore a backup instead"
  fi
  say "${mode} ${current:0:8} → ${sha:0:8}"

  pull_and_check "$sha"
  refresh_repo "$sha"

  if [ "$mode" = rollback ]; then
    set_tag "$sha"
    switch_programs "$sha" || roll_back "$sha" "$current"
    record rolled-back-by-hand "$current" "$sha"; say "✓ ${sha:0:8} serves (rollback)"; exit 0
  fi

  # Does the public address serve the version that runs now? Asked before anything changes: at the end it says whose fault a silence is.
  local public_before=no
  wait_public "$current" 2 && public_before=yes

  local new_migrations
  new_migrations=$(git -C "$SRC" diff --name-only --diff-filter=A "$current" "$sha" -- packages/database/prisma/migrations | grep -c '/migration\.sql$' || true)
  if [ "$new_migrations" -gt 0 ]; then
    say "backup first: the release adds $new_migrations migration(s)"
    sudo -n systemctl start commerce-backup.service || die "the backup failed: nothing changed"
    say "✓ backup done"
  fi

  set_tag "$sha"
  # The one-shots run while the old programs still serve. A failure here: the tag goes back and nothing that runs changed.
  local step
  for step in env-check db-guard migrate app-login; do
    say "$step"
    if ! "$DC" run --rm --no-deps "$step" > "$HERE/last-$step.log" 2>&1; then
      set_tag "$current"
      tail -20 "$HERE/last-$step.log" | grep -vE 'https?://|@' || true
      record failed-before-switch "$current" "$sha"
      die "$step failed: the live version ${current:0:8} keeps running"
    fi
  done
  [ "$new_migrations" -gt 0 ] && grep -E 'Applying migration|applied|No pending' "$HERE/last-migrate.log" | sed 's/^/  /' || true

  switch_programs "$sha" || roll_back "$sha" "$current"

  local public_after=yes
  if wait_public "$sha" 10; then say "✓ the public address serves ${sha:0:8}"
  elif [ "$public_before" = yes ]; then roll_back "$sha" "$current"
  else
    public_after=no
    # It did not serve the old version either, so the fault is not in the release, and the old version would not bring it back.
    say "⚠ it did not serve the old version before this release either: ${sha:0:8} stays. A person must look at the tunnel, the DNS and COMMERCE_PUBLIC_API_URL"
  fi

  prune "$current" || say "the old images were not cleaned up"
  record deployed "$current" "$sha"
  # The next deploy runs this release's own scripts. `install` writes a new file, so the copy running now is untouched.
  install -m 755 "$BASE/repo/deploy/deploy.sh" "$BASE/repo/deploy/deploy-entry.sh" "$HERE/"
  say "✓ deployed ${sha:0:8} in $(( $(date +%s) - START ))s"
  # Red on purpose: the run is green only when people reach what was released (GitHub e-mails a red run).
  [ "$public_after" = yes ] || die "it runs, but nobody reaches it over the public address"
}

main "$@"

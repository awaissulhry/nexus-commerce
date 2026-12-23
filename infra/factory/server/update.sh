#!/bin/bash
# update.sh: puts a new build of the factory on this machine, safely (README.md § Update to a new build).
#
#   bash update.sh sha-0123456789               the whole update. It asks you to type YES before anything live changes.
#   bash update.sh back FOLDER                  back to the build and the data from before an update. FOLDER is the one
#                                               the update named. It asks you to type BACK first.
#
# What it does, in this order:
#   1. finds the running factory and its settings file (Docker knows both), and says which build runs now;
#   2. downloads the new build's images and its compose.yml;
#   3. makes a copy of the live database in a folder that only you can read;
#   4. REHEARSES: puts that copy into a throwaway PostgreSQL without a network, runs the new migrations on it, measures
#      them, and counts the rows before and after. When anything is wrong it stops here: the live factory was only read;
#   5. asks you to type YES;
#   6. stops the programs, makes the last copy, starts the new build, and waits until the API and the web are healthy.
#
# It prints counts, names and times: never a row, never a secret. It works with the bash of a Mac and of Linux.
# Settings from the environment, all optional: FACTORY_SETTINGS (the settings file, when Docker does not know it),
# FACTORY_UPDATE_SOURCE (where compose.yml comes from), FACTORY_UPDATE_WAIT (seconds to wait for "healthy", 900).
set -euo pipefail
umask 077

PROJECT=factory-server
SOURCE=${FACTORY_UPDATE_SOURCE:-https://raw.githubusercontent.com/awaissulhry/nexus-commerce}
WAIT=${FACTORY_UPDATE_WAIT:-900}
PG_IMAGE=postgres:17-alpine
throwaway=''

say() { echo "update: $*"; }
die() { echo "update: STOP: $*" >&2; exit 2; }
trap '[ -z "$throwaway" ] || docker rm -f -v "$throwaway" >/dev/null 2>&1 || true' EXIT
# One KEY=value line of a settings file (the last one wins; outer quotes removed). The file is read, never run.
setting() { sed -n "s/^$1=//p" "$2" | tail -1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"; }
# The settings file again, with another build in it.
with_tag() { grep -v '^FACTORY_IMAGE_TAG=' "$1" || true; echo "FACTORY_IMAGE_TAG=$2"; }
label() { docker inspect -f "{{ index .Config.Labels \"$2\" }}" "$1" 2>/dev/null || true; }
service() { docker ps -a -q --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$1" | head -1; }
# Docker's own word for a service: healthy, starting, unhealthy, or how it ended.
state() {
  local id; id=$(service "$1"); [ -n "$id" ] || { echo missing; return; }
  docker inspect -f '{{ if .State.Health }}{{ .State.Health.Status }}{{ else }}{{ .State.Status }}{{ end }}' "$id"
}
answer() { # answer WORD: true when the person at the keyboard types exactly this word
  local typed=''
  (: >/dev/tty) 2>/dev/null || die "nobody can answer here: run it in a terminal"
  printf '%s' "       Type $1 and press Enter (anything else stops): " >/dev/tty
  read -r typed </dev/tty || true
  [ "$typed" = "$1" ]
}

ROWS=$(cat <<'SQL'
select format('%I.%I', table_schema, table_name) || '|' ||
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
from information_schema.tables
where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema') and table_name <> '_prisma_migrations'
order by 1
SQL
)
DONE_MIGRATIONS='select count(*) from _prisma_migrations where finished_at is not null and rolled_back_at is null'

command -v docker >/dev/null || die "Docker is not installed on this machine: is this the factory's machine?"
docker info >/dev/null 2>&1 || die "Docker does not run. Start it (on a Mac: open Docker Desktop), then run this again"
docker compose version >/dev/null 2>&1 || die "this Docker has no 'docker compose'"

live_db=$(service postgres)
[ -n "$live_db" ] || die "no factory lives on this machine (no Docker project '$PROJECT'). Run this on the machine where it runs"
settings=${FACTORY_SETTINGS:-$(label "$live_db" com.docker.compose.project.environment_file)}
[ -n "$settings" ] && [ -f "$settings" ] || die "Docker does not say where the settings file is. Run: FACTORY_SETTINGS=/path/to/compose.env bash update.sh …"
live_compose=$(label "$live_db" com.docker.compose.project.config_files)
[ -f "$live_compose" ] || live_compose=''
home=$(cd "$(dirname "$settings")" && pwd)
settings="$home/$(basename "$settings")"

live_sql() { docker exec -i "$live_db" psql -X -At -v ON_ERROR_STOP=1 -U postgres -d factory -c "$1" </dev/null; }

# Waits until the API and the web say "healthy". The migrations run first, so a long first minute is right.
wait_healthy() {
  local end api web; end=$(( $(date +%s) + WAIT ))
  while :; do
    api=$(state factory-api); web=$(state factory-web)
    [ "$api" = healthy ] && [ "$web" = healthy ] && return 0
    [ "$(date +%s)" -lt "$end" ] || { say "the API is '$api', the web is '$web'"; return 1; }
    sleep 5
  done
}

# --- back ---------------------------------------------------------------------------------------------------------------
if [ "${1:-}" = back ]; then
  folder=${2:?usage: update.sh back FOLDER}
  [ -f "$folder/factory.dump" ] && [ -f "$folder/settings.before" ] && [ -f "$folder/compose.before.yml" ] || die "this folder is not one of an update: $folder"
  old=$(setting FACTORY_IMAGE_TAG "$folder/settings.before")
  say "back to the build $old, with the data of $(cat "$folder/when"). What people did after that moment is lost."
  answer BACK || die "nothing was changed"
  old_dc() { docker compose --env-file "$settings" -f "$folder/compose.before.yml" "$@"; }
  cp "$folder/settings.before" "$settings.new" && mv "$settings.new" "$settings"
  old_dc stop factory-web factory-api factory-worker factory-scheduler >/dev/null
  old_dc start postgres >/dev/null
  docker exec "$live_db" dropdb -U postgres --force --if-exists factory
  docker exec -i "$live_db" pg_restore -U postgres -d postgres --create --exit-on-error <"$folder/factory.dump"
  say "the data is back; the old build starts"
  old_dc up -d
  wait_healthy || die "the old build is not healthy yet. Look: docker compose --env-file $settings -f $folder/compose.before.yml logs --tail 50 migrate factory-api"
  say "DONE: the factory runs again as before the update."
  exit 0
fi

# --- 1. what runs now ---------------------------------------------------------------------------------------------------
tag=${1:?usage: update.sh sha-0123456789}
case "$tag" in sha-*) ;; *) die "a build is named sha-<the first 10 characters of its commit>" ;; esac
commit=${tag#sha-}
case "$commit" in *[!0-9a-f]*|'') die "this is not the name of a build: $tag" ;; esac
old=$(setting FACTORY_IMAGE_TAG "$settings")
[ -n "$old" ] || die "the settings file names no build (FACTORY_IMAGE_TAG): $settings"
[ "$(state postgres)" = healthy ] || die "the live database is not healthy now: '$(state postgres)'"
say "the factory on this machine runs the build $old"
[ "$old" != "$tag" ] || die "this build runs already: nothing to do"
# Docker's own disk is what must not run full (on a Mac it is not the Mac's disk), so ask from inside a container.
free=$(docker run --rm --network none --entrypoint df "$PG_IMAGE" -Pk / | awk 'NR == 2 { print int($4 / 1024 / 1024) }')
[ "$free" -ge 6 ] || die "Docker has only $free GB free. It needs 6 GB for the new images and the rehearsal"

# --- 2. the new build ---------------------------------------------------------------------------------------------------
folder="$home/update-$(date -u +%Y%m%d-%H%M%S)-$commit"
mkdir -m 700 "$folder"
curl -fsSL "$SOURCE/$commit/infra/factory/server/compose.yml" -o "$folder/compose.yml" || die "cannot download compose.yml of $commit"
grep -q "^name: $PROJECT\$" "$folder/compose.yml" || die "what was downloaded is not the factory's compose.yml"
cp "$settings" "$folder/settings.before"
with_tag "$settings" "$tag" >"$folder/settings.after"
new_dc() { docker compose --env-file "$1" -f "$folder/compose.yml" "${@:2}"; }
# The old compose file, as it is now: the way back must not depend on a checkout that moves on.
if [ -n "$live_compose" ]; then cp "$live_compose" "$folder/compose.before.yml"; else cp "$folder/compose.yml" "$folder/compose.before.yml"; fi
say "downloading the new build (about 1 GB; the factory goes on working)"
new_dc "$folder/settings.after" pull -q || die "the images of $tag cannot be downloaded. Is the build ready on GitHub (Factory images)? Is there internet?"

# --- 3. the copy --------------------------------------------------------------------------------------------------------
copy_live() { docker exec "$live_db" pg_dump -U postgres -d factory -Fc >"$folder/factory.dump.new" && mv "$folder/factory.dump.new" "$folder/factory.dump" && date -u '+%Y-%m-%d %H:%M UTC' >"$folder/when"; }
copy_live || die "the live database could not be copied"
docker exec "$live_db" pg_dumpall -U postgres --roles-only --no-role-passwords >"$folder/roles.sql"
say "a copy of the live database is in $folder"

# --- 4. the rehearsal ---------------------------------------------------------------------------------------------------
throwaway="factory-rehearsal-$$"
docker run -d --name "$throwaway" --network none -e POSTGRES_HOST_AUTH_METHOD=trust "$PG_IMAGE" >/dev/null
# 127.0.0.1 answers only after the image's first start is over (that one listens on the socket alone).
for _ in $(seq 90); do docker exec "$throwaway" pg_isready -q -h 127.0.0.1 -U postgres && break; sleep 1; done
grep -v '^CREATE ROLE postgres;$' "$folder/roles.sql" | docker exec -i "$throwaway" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres >/dev/null
docker exec -i "$throwaway" pg_restore -U postgres -d postgres --create --exit-on-error <"$folder/factory.dump"
copy_sql() { docker exec -i "$throwaway" psql -X -At -v ON_ERROR_STOP=1 -U postgres -d factory -c "$1" </dev/null; }
before=$(copy_sql "$DONE_MIGRATIONS"); copy_sql "$ROWS" >"$folder/rows.before"
say "rehearsal: the copy opens ($(wc -l <"$folder/rows.before" | tr -d ' ') tables, $(awk -F'|' '{ n += $2 } END { print n + 0 }' "$folder/rows.before") rows, $before database steps)"
began=$(date +%s)
if ! docker run --rm --network "container:$throwaway" -e CHECKPOINT_DISABLE=1 -e PRISMA_HIDE_UPDATE_MESSAGE=1 \
  -e FACTORY_MIGRATION_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/factory --entrypoint /app/node_modules/.bin/prisma \
  "$(setting FACTORY_REGISTRY "$settings")/factory-migrate:$tag" migrate deploy >"$folder/rehearsal.log" 2>&1; then
  tail -20 "$folder/rehearsal.log" >&2
  die "the new database steps do not go through on the copy. NOTHING LIVE WAS CHANGED. Send me the lines above"
fi
took=$(( $(date +%s) - began ))
after=$(copy_sql "$DONE_MIGRATIONS"); copy_sql "$ROWS" >"$folder/rows.after"
open=$(copy_sql 'select count(*) from _prisma_migrations where finished_at is null and rolled_back_at is null')
[ "$open" = 0 ] || die "$open database steps did not finish on the copy. NOTHING LIVE WAS CHANGED"
lost=$(awk -F'|' 'NR == FNR { new[$1] = $2; next } !($1 in new) { print "  " $1 ": the table is gone (" $2 " rows)"; next } new[$1] + 0 < $2 + 0 { print "  " $1 ": " $2 " rows before, " new[$1] " after" }' "$folder/rows.after" "$folder/rows.before")
if [ -n "$lost" ]; then
  echo "$lost" >&2
  die "the update takes rows away on the copy (above). NOTHING LIVE WAS CHANGED. Send me these lines first"
fi
docker rm -f -v "$throwaway" >/dev/null; throwaway=''
say "rehearsal: GOOD. $((after - before)) new database steps in $took seconds, no row lost"

# --- 5. your word -------------------------------------------------------------------------------------------------------
echo
echo "       Now the live factory: from the build $old to $tag."
echo "       It stands still for about $(( took / 60 + 3 )) minutes. Nobody should be working in it now."
answer YES || die "nothing live was changed. The copy stays in $folder"

# --- 6. the update ------------------------------------------------------------------------------------------------------
say "stopping the programs (the worker may take two minutes to finish what it does)"
new_dc "$folder/settings.before" stop factory-web factory-api factory-scheduler factory-worker >/dev/null
undo_hint="Way back: bash $0 back $folder"
if ! copy_live; then
  new_dc "$folder/settings.before" start factory-api factory-worker factory-scheduler factory-web >/dev/null || true
  die "the last copy could not be made: the old build runs again, nothing was changed"
fi
cp "$folder/settings.after" "$settings.new" && mv "$settings.new" "$settings"
new_dc "$settings" up -d || die "the new build did not start. Look: docker logs $PROJECT-migrate-1. $undo_hint"
say "waiting until the API and the web are healthy"
wait_healthy || die "the new build is not healthy. Look: docker compose --env-file $settings -f $folder/compose.yml logs --tail 50 migrate factory-api. $undo_hint"
now=$(live_sql "$DONE_MIGRATIONS")
[ "$now" = "$after" ] || die "the live database has $now steps, the rehearsal had $after. $undo_hint"
for name in factory-worker factory-scheduler; do [ "$(state $name)" = running ] || die "$name does not run: '$(state $name)'. $undo_hint"; done
echo
say "DONE: the factory runs the build $tag. Everybody who has a page open presses reload once."
say "From now on this machine's compose file is $folder/compose.yml"
say "The copy from before stays in $folder: it holds real data, so delete the folder when all is well for a week."
say "$undo_hint"

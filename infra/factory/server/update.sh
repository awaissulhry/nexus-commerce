#!/bin/bash
# update.sh: puts a new build of the factory on this machine, safely (README.md § Update to a new build).
#
#   bash update.sh sha-0123456789               the whole update. It asks you to type YES before anything live changes.
#   bash update.sh back FOLDER                  back to the build and the data from before an update. FOLDER is the one
#                                               the update named. It asks you to type BACK first.
#   bash update.sh scanner                      only the virus scanner: on when the machine can carry it, else off, in words.
#                                               Every update does this at its end. Nothing else is touched.
#
# What it does, in this order:
#   1. finds the running factory and its settings file (Docker knows both), and says which build runs now;
#   2. downloads the new build's images and its compose.yml;
#   3. makes a copy of the live database in a folder that only you can read;
#   4. REHEARSES: puts that copy into a throwaway PostgreSQL without a network, runs the new migrations on it, measures
#      them, and counts the rows before and after. When anything is wrong it stops here: the live factory was only read;
#   5. asks you to type YES;
#   6. stops the programs, makes the last copy and reads it once to its end, starts the new build, and waits until the
#      API and the web are healthy. The first time it also gives the programs their keys for alarms on phones;
#   7. when all of that is done, starts the virus scanner if the machine has the memory for it. Files from customers and
#      suppliers can be added only while it works, and after the Owner allowed it in the app. It can never make an update fail or go back: without it these doors stay
#      shut, and the script says why.
#
# No step deletes live data. `back` does not drop the live database: it puts it aside under another name, and puts it back
# when the copy does not go in. Stopped in the middle (Ctrl-C), it starts the old build again as long as nothing was
# changed; after that it says the way back. A closed window or a cut connection stops it only before YES (or BACK): after
# that it goes on to its end alone, and says all in the file update.log (or back.log) of its folder.
#
# It prints counts, names and times: never a row, never a secret. It works with the bash of a Mac and of Linux.
# Settings from the environment, all optional: FACTORY_SETTINGS (the settings file, when Docker does not know it),
# FACTORY_UPDATE_SOURCE (where compose.yml comes from, when the images are not on ghcr.io), FACTORY_UPDATE_WAIT (seconds to
# wait for "healthy", 900), FACTORY_SCANNER_WAIT (the same for the virus scanner, 600). Only auto.sh sets these: FACTORY_UPDATE_YES (the answer that was given before), FACTORY_UPDATE_COMMIT
# (the build's whole commit) and FACTORY_UPDATE_IMAGES (the fingerprint of each image that may go in).
set -euo pipefail
umask 077
# A value left in this shell would win over the settings file: another build, or a second, empty factory.
unset FACTORY_IMAGE_TAG FACTORY_REGISTRY FACTORY_SECRETS_FILE FACTORY_DB_SECRETS_FILE FACTORY_SCANNER
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES COMPOSE_DISABLE_ENV_FILE

PROJECT=factory-server
WAIT=${FACTORY_UPDATE_WAIT:-900}
PG_IMAGE=postgres:17-alpine
PROGRAMS='factory-api factory-worker factory-scheduler factory-web'
NEEDED="postgres redis migrate app-login $PROGRAMS" # without one of these there is no factory; without the scanner there is
SCANNER='scanner scanner-signatures'
SCANNER_NEEDS=3072 # MB of free memory: the limits of its two parts in compose.yml (2.1 GB), and 1 GB of air for the programs
self="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
throwaway='' # the rehearsal's containers, while they exist
lock=''      # the folder that says "an update runs"
folder=''    # this update's own folder
aside=''     # the name the live database has while a copy goes in at its place
stopped=''   # the programs this script stopped, while nothing else has changed: they start again when it ends
undo_hint='' # the way back, once the live factory has changed
finished=''  # the new build runs: from here on nothing that ends takes anything back

exec 3>&1 4>&2 # the person's screen: also when the script is stopped inside a silent command
log=''       # once something live changes: the file that gets every word too
tell() { echo "$1" 2>/dev/null || true; [ -z "$log" ] || echo "$1" >>"$log"; } # a window that is gone stops nothing
say() { tell "update: $*"; }
die() { tell "update: STOP: $*" >&2; exit 2; }

# The live database has its own name again. `factory` is dropped only when the live one stands beside it, whole.
put_back() {
  local try not_moved=0
  for try in 1 2 3 4 5 6; do
    # Only a clear 1 lets anything be dropped; no answer is not a yes. A clear 0 counts when it is seen twice: the new name
    # can still be on its way.
    case "$(live_sql postgres "select count(*) from pg_database where datname = '$aside'" 2>/dev/null)" in
      0) not_moved=$((not_moved + 1)); [ "$not_moved" -lt 2 ] || { aside=''; return 0; } ;;
      1) live_sql postgres 'drop database if exists factory with (force)' >/dev/null 2>&1 &&
           live_sql postgres "alter database $aside rename to factory" >/dev/null 2>&1 && { aside=''; return 0; } ;;
    esac
    sleep 1
  done
  say "the live database is safe, but it still has the name $aside. Do not start the factory: ask for help first"
  return 1
}

# Every way out goes through here, also Ctrl-C and a closed window (then nothing can be printed any more: go on all the same).
leave() {
  local code=$?
  set +e
  trap - EXIT
  trap '' INT TERM HUP PIPE
  exec 1>&3 2>&4
  [ -z "$throwaway" ] || docker rm -f -v "$throwaway-steps" "$throwaway" >/dev/null 2>&1 || true
  if [ -n "$aside" ] && ! put_back; then
    :
  elif [ -n "$stopped" ]; then
    say "the programs from before start again; nothing was changed"
    # shellcheck disable=SC2086 # container ids, one word each
    docker start $stopped >/dev/null || say "they did NOT start: docker start $(echo "$stopped" | tr '\n' ' ')"
  elif [ "$code" != 0 ] && [ -n "$undo_hint" ]; then
    tell "update: the live factory is between two builds. $undo_hint" >&2
  elif [ -n "$finished" ]; then
    [ "$code" = 0 ] || say "stopped. The factory itself is as it should be; only the virus scanner may not be ready. Once more: bash $(printf '%q' "$self") scanner"
  elif [ "$code" -gt 128 ]; then
    say "stopped. Nothing live was changed"
  fi
  [ -z "$lock" ] || rmdir "$lock" 2>/dev/null || true
  # A folder without a copy in it is of no use to anybody.
  if [ -n "$folder" ] && [ -d "$folder" ]; then
    if [ ! -f "$folder/factory.dump" ]; then rm -rf "$folder"
    elif [ "$code" != 0 ] && [ -z "$undo_hint" ]; then say "a copy with real data stays in $folder. Delete that folder when nobody needs it"; fi
  fi
  exit "$code"
}
trap leave EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

# From here on a closed window or a cut connection stops nothing: it goes on to its end, and FILE says what happened.
go_on_alone() { # go_on_alone FILE
  log=$1; : >"$log"
  trap '' HUP
}

# One KEY=value line of a settings file (the last one wins; outer quotes removed). The file is read, never run.
setting() { sed -n "s/^$1=//p" "$2" | tail -1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"; }
# The settings file again, with another build in it.
with_tag() { grep -v '^FACTORY_IMAGE_TAG=' "$1" || true; echo "FACTORY_IMAGE_TAG=$2"; }
label() { docker inspect -f "{{ index .Config.Labels \"$2\" }}" "$1" 2>/dev/null || true; }
service() { docker ps -a -q --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$1" --filter 'label=com.docker.compose.oneoff=False' | head -1; }
# Docker's own word for a service: healthy, starting, unhealthy, or how it ended.
state() {
  local id; id=$(service "$1"); [ -n "$id" ] || { echo missing; return; }
  docker inspect -f '{{ if .State.Health }}{{ .State.Health.Status }}{{ else }}{{ .State.Status }}{{ end }}' "$id"
}
answer() { # answer WORD THING: true when the person at the keyboard types exactly this word
  local typed=''
  # auto.sh: the person said yes once, for every finished build. It names the word and the one thing it is for.
  if [ -n "${FACTORY_UPDATE_YES:-}" ]; then
    [ "$FACTORY_UPDATE_YES" = "$1 $2" ] || return 1
    say "nobody is asked: the yes was given once for every finished build (auto.sh)"
    return 0
  fi
  (: >/dev/tty) 2>/dev/null || die "nobody can answer here: run it in a terminal"
  printf '%s' "       Type $1 and press Enter (anything else stops): " >/dev/tty
  read -r typed </dev/tty || true
  [ "$typed" = "$1" ]
}
# The lines of an error without the values of a row.
no_rows() { sed -e 's/detail: Some(.*/detail: (left out here: it can hold data)/' -e 's/^\( *DETAIL:\).*/\1 (left out here: it can hold data)/' -e 's/Failing row contains.*/Failing row (left out here)/'; }

ROWS="select format('%I.%I', table_schema, table_name) || '|' ||
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
from information_schema.tables
where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema') and table_name <> '_prisma_migrations'
order by 1"
DONE_MIGRATIONS='select count(*) from _prisma_migrations where finished_at is not null and rolled_back_at is null'

command -v docker >/dev/null || die "Docker is not installed on this machine: is this the factory's machine?"
docker info >/dev/null 2>&1 || die "Docker does not run. Start it (on a Mac: open Docker Desktop), then run this again"
docker compose version >/dev/null 2>&1 || die "this Docker has no 'docker compose'"
say "Docker on '$(docker info -f '{{ .Name }}')' (${DOCKER_HOST:-$(docker context inspect -f '{{ .Endpoints.docker.Host }}' 2>/dev/null || echo 'its usual address')})"

first_db=$(service postgres)
[ -n "$first_db" ] || die "no factory lives on this machine (no Docker project '$PROJECT'). Run this on the machine where it runs"
settings=${FACTORY_SETTINGS:-$(label "$first_db" com.docker.compose.project.environment_file)}
[ -n "$settings" ] && [ -f "$settings" ] || die "Docker does not say where the settings file is. Run: FACTORY_SETTINGS=/path/to/compose.env bash update.sh …"
live_compose=$(label "$first_db" com.docker.compose.project.config_files)
case "$live_compose" in *,*) die "this factory was started with more than one compose file ($live_compose): this script would lose the second" ;; esac
home=$(cd "$(dirname "$settings")" && pwd)
settings="$home/$(basename "$settings")"
# The compose file the factory runs with lives here, beside the settings file: not in a checkout that moves on, and not in
# an update's folder that is deleted one day.
running_compose="$home/compose.running.yml"

mkdir "$home/.update.lock" 2>/dev/null || die "another update runs on this machine. If you know that none does: rmdir '$home/.update.lock'"
lock="$home/.update.lock"

# PostgreSQL's container is asked for each time: a new build can bring a new one.
live_db() { service postgres; }
live_sql() { docker exec -i "$(live_db)" psql -X -At -v ON_ERROR_STOP=1 -U postgres -d "$1" -c "$2" </dev/null; }
# Reads a copy to its end; writes nothing. A copy that was cut off does not pass.
whole_copy() { docker exec -i "$(live_db)" pg_restore -f /dev/null <"$1" >/dev/null 2>&1; }
docker_free_gb() { docker run --rm --network none --entrypoint df "$PG_IMAGE" -Pk / | awk 'NR == 2 { print int($4 / 1024 / 1024) }'; }
live_gb() { live_sql postgres "select ceil(pg_database_size('factory') / 1073741824.0)::int"; }

# The programs stop as Docker knows them (the worker has its own long goodbye), and the very same ones can start again.
stop_programs() {
  local name id ids=''
  for name in $PROGRAMS; do
    id=$(service "$name"); [ -n "$id" ] || continue
    [ "$(docker inspect -f '{{ .State.Running }}' "$id")" = true ] || continue
    ids="$ids $id"
  done
  stopped=$ids
  # shellcheck disable=SC2086 # container ids, one word each
  [ -z "$ids" ] || docker stop $ids >/dev/null
  # Docker lets the helper of an update that was cut run on: it would write into the data that comes back.
  for name in migrate app-login; do
    id=$(service "$name"); [ -z "$id" ] || docker stop "$id" >/dev/null 2>&1 || true
  done
}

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
# start_build FOLDER (for its log) [SERVICE; else the four programs], each with what it needs; never the virus scanner. A slow machine can need longer
# than Docker waits: then once more.
start_build() {
  # shellcheck disable=SC2086 # names of services, one word each
  docker compose --env-file "$settings" -f "$running_compose" up -d ${2:-$PROGRAMS} >>"$1/start.log" 2>&1 </dev/null && return 0
  say "it needs longer to start: once more"
  # shellcheck disable=SC2086
  docker compose --env-file "$settings" -f "$running_compose" up -d ${2:-$PROGRAMS} >>"$1/start.log" 2>&1 </dev/null || { tail -5 "$1/start.log" >&2; return 1; }
}
why_not() { # the last lines of the two services that say why a build does not start
  local name id line
  for name in migrate factory-api; do
    id=$(service "$name"); [ -n "$id" ] || continue
    tell "--- $name ($(state "$name")):" >&2
    docker logs --tail 12 "$id" 2>&1 | no_rows | while IFS= read -r line; do tell "$line" >&2; done
  done
}

# --- the virus scanner --------------------------------------------------------------------------------------------------
# The programs ask for it once a minute, and the doors for files from outside are open only while it works (and the Owner allowed them, in the app), so
# nothing starts again here. The settings file
# remembers it: FACTORY_SCANNER=1 is written here, FACTORY_SCANNER=0 only by a person, and then it stays off.
free_memory() { docker run --rm --network none --entrypoint awk "$PG_IMAGE" '/^MemAvailable:/ { print int($2 / 1024) }' /proc/meminfo 2>/dev/null; }
scanner_line() { # scanner_line [1]: the settings file with this line, or without one
  { grep -v '^FACTORY_SCANNER=' "$settings" || true; [ -z "${1:-}" ] || echo "FACTORY_SCANNER=$1"; } >"$settings.new" && mv "$settings.new" "$settings"
}
scanner_parts() { # scanner_parts LOG: as many as the settings say: one of each, or none
  # shellcheck disable=SC2086 # names of services, one word each
  docker compose --env-file "$settings" -f "$running_compose" up -d --no-deps $SCANNER >>"$1" 2>&1 </dev/null
}
scanner_off() { # scanner_off LOG WHY
  scanner_line && scanner_parts "$1"
  say "the virus scanner is OFF: $2"
  say "So customers and suppliers cannot add photos and files yet; the pages tell them so. Everything else works. The next update tries again"
}
scanner_step() { # scanner_step LOG. Called so that nothing in it can end the update.
  local free said end name id
  if ! grep -q '^  scanner:$' "$running_compose"; then # a build from before the scanner: a scanner that still runs would only fill the memory
    for name in $SCANNER; do id=$(service "$name"); [ -z "$id" ] || docker stop "$id" >/dev/null 2>&1; done
    return 0
  fi
  if [ "$(setting FACTORY_SCANNER "$settings")" = 0 ]; then
    scanner_parts "$1"
    say "the virus scanner stays off, as a person wrote in $settings (FACTORY_SCANNER=0): customers and suppliers cannot add photos and files"
    return 0
  fi
  if [ "$(state scanner)" != healthy ]; then # one that runs well has its memory already
    free=$(free_memory)
    if [ "${free:-0}" -lt "$SCANNER_NEEDS" ]; then scanner_off "$1" "it needs $SCANNER_NEEDS MB of free memory, and this machine has ${free:-?} MB"; return 0; fi
    say "the virus scanner starts (the first time it is downloaded: about 400 MB)"
  fi
  scanner_line 1
  if ! scanner_parts "$1"; then tail -3 "$1" >&2; scanner_off "$1" "it could not be started (above)"; return 0; fi
  end=$(( $(date +%s) + ${FACTORY_SCANNER_WAIT:-600} )) # it begins with a first load of its signatures: 15 seconds, on a slow machine minutes
  while :; do
    said=$(docker exec "$(service factory-api)" node dist/platform/files/scan/cli.js 2>/dev/null) && break
    if [ "$(date +%s)" -ge "$end" ]; then scanner_off "$1" "it does not answer as it should (${said:-the program could not be asked})"; return 0; fi
    sleep 5
  done
  case "$said" in
    'works, but'*) # so it is on every first start: the list that comes with the program is weeks old
      say "the virus scanner works. Every file that people send is looked at now"
      say "But ${said#works, but }. It fetches a new one by itself: look again in ten minutes (bash check.sh). Until then nobody outside can send files" ;;
    *) say "the virus scanner ${said:-works}. Every file that people send is looked at now" ;;
  esac
  say "Customers and suppliers can send files when the Owner has allowed it: in the app, Settings, one press (\"Allow\")"
}
if [ "${1:-}" = scanner ]; then
  [ -f "$running_compose" ] || running_compose=$live_compose
  [ -f "$running_compose" ] || die "the compose file this factory was started with is gone: $live_compose"
  [ "$(state factory-api)" = healthy ] || die "the API is not healthy now: '$(state factory-api)'"
  finished=yes
  scanner_step "$home/scanner.log" || true
  exit 0
fi

# A person who goes back does not want this build again: auto.sh puts it in no more, and waits for a newer one (auto/failed, one build on a line).
# When auto.sh itself goes back, it wrote it down before.
no_more() { # no_more BUILD
  [ -d "$home/auto" ] || return 0
  if ! grep -qx "$1" "$home/auto/failed" 2>/dev/null; then echo "$1" >>"$home/auto/failed" || { say "LOOK: $home/auto/failed cannot be written: switch auto.sh off, or it puts $1 in again"; return 0; }; fi
  if [ "$(head -c 2 "$home/auto/state" 2>/dev/null)" = on ]; then say "$1 does not go in again by itself. The next newer build does"; fi
}

# --- back ---------------------------------------------------------------------------------------------------------------
if [ "${1:-}" = back ]; then
  from=${2:?usage: update.sh back FOLDER}
  [ -f "$from/factory.dump" ] && [ -f "$from/settings.before" ] && [ -f "$from/compose.before.yml" ] || die "this folder is not one of an update: $from"
  from=$(cd "$from" && pwd)
  old=$(setting FACTORY_IMAGE_TAG "$from/settings.before")
  left=$(setting FACTORY_IMAGE_TAG "$settings")
  [ "$(state postgres)" = healthy ] || die "the live database is not healthy now: '$(state postgres)'"
  whole_copy "$from/factory.dump" || die "the copy in $from cannot be read to its end. Nothing was changed"
  need=$(( $(live_gb) + 2 )); free=$(docker_free_gb)
  [ "$free" -ge "$need" ] || die "Docker has only $free GB free. Going back needs $need GB, because the data of now is kept too"
  say "back to the build $old, with the data of $(cat "$from/when")."
  say "What people did after that moment is not in it."
  say "What the factory sent after that moment, it does not remember: mails, invoices to the tax office."
  say "It can send some of it AGAIN. Look at these lists first when it runs."
  tell "       If the connection is cut after this, it goes on alone. Then look here: cat $(printf '%q' "$from/back.log")"
  answer BACK "$from" || die "nothing was changed"
  go_on_alone "$from/back.log"

  say "stopping the programs (the worker may take two minutes to finish what it does)"
  stop_programs
  say "the data of now goes aside, the copy goes in at its place"
  kept="factory_until_$(date -u +%Y%m%d_%H%M%S)"
  put_aside() {
    live_sql postgres "select pg_terminate_backend(pid) from pg_stat_activity where datname = 'factory' and pid <> pg_backend_pid()" >/dev/null
    live_sql postgres "alter database factory rename to $kept" >/dev/null
  }
  aside=$kept
  put_aside 2>/dev/null || { sleep 2; put_aside; } || die "the live database is still in use"
  docker exec -i "$(live_db)" pg_restore -U postgres -d postgres --create --exit-on-error <"$from/factory.dump" || die "the copy does not go in: the data of now comes back"
  undo_hint="The data of now is safe in the same PostgreSQL, as the database $kept. Run the same line once more: bash $(printf '%q' "$self") back $(printf '%q' "$from")"
  stopped=''; aside=''
  cp "$from/settings.before" "$settings.new" && mv "$settings.new" "$settings"
  cp "$from/compose.before.yml" "$running_compose.new" && mv "$running_compose.new" "$running_compose"
  # Where auto.sh works, repo/compose.yml is always the file that runs: also after a way back.
  if [ -d "$home/auto" ] && [ -f "$home/repo/compose.yml" ]; then cp "$running_compose" "$home/repo/compose.yml" || say "LOOK: $home/repo/compose.yml is still the one of $left"; fi
  [ "$left" = "$old" ] || no_more "$left"
  say "the data is back; the old build starts"
  start_build "$from" || { why_not; die "the old build did not start"; }
  wait_healthy || { why_not; die "the old build is not healthy yet"; }
  undo_hint=''
  say "DONE: the factory runs the build $old again, as before the update."
  say "The data of until now is not deleted: the database $kept, $(live_sql postgres "select pg_size_pretty(pg_database_size('$kept'))")."
  say "When you are sure that nobody needs it: docker exec $PROJECT-postgres-1 dropdb -U postgres $kept"
  finished=yes
  scanner_step "$from/start.log" || true
  exit 0
fi

# --- 1. what runs now ---------------------------------------------------------------------------------------------------
tag=${1:?usage: update.sh sha-0123456789}
case "$tag" in sha-*) ;; *) die "a build is named sha-<the first 10 characters of its commit>" ;; esac
commit=${tag#sha-}
case "$commit" in *[!0-9a-f]*|'') die "this is not the name of a build: $tag" ;; esac
if [ -n "${FACTORY_UPDATE_COMMIT:-}" ]; then # ten characters can have a twin, the whole name cannot
  [[ $FACTORY_UPDATE_COMMIT =~ ^[0-9a-f]{40}$ ]] && [ "${FACTORY_UPDATE_COMMIT:0:10}" = "$commit" ] || die "$FACTORY_UPDATE_COMMIT is not the whole name of $tag"
  commit=$FACTORY_UPDATE_COMMIT
fi
old=$(setting FACTORY_IMAGE_TAG "$settings")
registry=$(setting FACTORY_REGISTRY "$settings")
[ -n "$old" ] || die "the settings file names no build (FACTORY_IMAGE_TAG): $settings"
[ -n "$registry" ] || die "the settings file does not say where the images are (FACTORY_REGISTRY): $settings"
[ "$(state postgres)" = healthy ] || die "the live database is not healthy now: '$(state postgres)'"
runs=$(docker inspect -f '{{ .Config.Image }}' "$(service factory-api)" 2>/dev/null) || die "the API has no container: start the factory first (README.md § Start)"
[ "$runs" = "$registry/factory-api:$old" ] || die "the settings file names the build $old, but the API runs $runs. Bring these two together first (README.md § Start)"
say "the factory on this machine runs the build $old"
source_of_builds=${FACTORY_UPDATE_SOURCE:-}
if [ -z "$source_of_builds" ]; then
  case "$registry" in
    ghcr.io/*/*|ghcr.io/) die "FACTORY_REGISTRY is not ghcr.io/OWNER: $registry" ;;
    ghcr.io/*) source_of_builds="https://raw.githubusercontent.com/${registry#ghcr.io/}/nexus-commerce" ;;
    *) die "the images are not on ghcr.io ($registry), so say where compose.yml comes from: FACTORY_UPDATE_SOURCE=https://…" ;;
  esac
fi
[ "$old" != "$tag" ] || die "this build runs already: nothing to do"
# Docker's own disk is what must not run full (on a Mac it is not the Mac's disk), so ask from inside a container.
size=$(live_gb); need=$(( 6 + 3 * size )); free=$(docker_free_gb)
[ "$free" -ge "$need" ] || die "Docker has only $free GB free. It needs $need GB for the new images and the rehearsal"
need=$(( 1 + 2 * size )); free=$(df -Pk "$home" | awk 'NR == 2 { print int($4 / 1024 / 1024) }')
[ "$free" -ge "$need" ] || die "the disk of $home has only $free GB free. The copies need $need GB"

# --- 2. the new build ---------------------------------------------------------------------------------------------------
folder="$home/update-$(date -u +%Y%m%d-%H%M%S)-${tag#sha-}"
mkdir -m 700 "$folder"
compose_of() { curl -fsSL "$source_of_builds/$1/infra/factory/server/compose.yml" -o "$2" && grep -q "^name: $PROJECT\$" "$2"; }
compose_of "$commit" "$folder/compose.yml" || die "cannot download the factory's compose.yml of $commit. Is there internet? Is the name right?"
# The compose file of now: the one it was started with, else the one of its build.
if [ -n "$live_compose" ] && [ -f "$live_compose" ]; then cp "$live_compose" "$folder/compose.before.yml"
else compose_of "${old#sha-}" "$folder/compose.before.yml" || die "the compose file this factory was started with is gone ($live_compose), and the one of $old cannot be downloaded"; fi
cp "$settings" "$folder/settings.before"
with_tag "$settings" "$tag" >"$folder/settings.after"
cp "$self" "$folder/update.sh"
say "downloading the new build: about 1 GB, so some minutes. The factory goes on working"
# shellcheck disable=SC2086 # names of services, one word each
docker compose --env-file "$folder/settings.after" -f "$folder/compose.yml" pull -q $NEEDED >"$folder/download.log" 2>&1 </dev/null || { tail -5 "$folder/download.log" >&2; false; } || die "the images of $tag cannot be downloaded. Is the build ready on GitHub (Factory images)? Is there internet?"
# A tag can be moved, a fingerprint cannot: only the images that were tested go in.
for one in ${FACTORY_UPDATE_IMAGES:-}; do
  image="$registry/${one%@*}"
  docker image inspect -f '{{ range .RepoDigests }}{{ println . }}{{ end }}' "$image:$tag" 2>/dev/null | grep -qxF "$image@${one#*@}" ||
    die "the image ${one%@*} of $tag is not the one that was tested. NOTHING LIVE WAS CHANGED"
done

# --- 3. the copy --------------------------------------------------------------------------------------------------------
copy_live() {
  docker exec "$(live_db)" pg_dump -U postgres -d factory -Fc >"$folder/factory.dump.new" || return 1
  whole_copy "$folder/factory.dump.new" || return 1
  mv "$folder/factory.dump.new" "$folder/factory.dump" && date -u '+%Y-%m-%d %H:%M UTC' >"$folder/when"
}
copy_live || die "the live database could not be copied"
docker exec "$(live_db)" pg_dumpall -U postgres --roles-only --no-role-passwords >"$folder/roles.sql"
say "a copy of the live database is in $folder"

# --- 4. the rehearsal ---------------------------------------------------------------------------------------------------
throwaway="factory-rehearsal-$$"
steps_image="$registry/factory-migrate:$tag"
docker run -d --name "$throwaway" --network none -e POSTGRES_HOST_AUTH_METHOD=trust "$PG_IMAGE" >/dev/null
# 127.0.0.1 answers only after the image's first start is over (that one listens on the socket alone).
for _ in $(seq 90); do docker exec "$throwaway" pg_isready -q -h 127.0.0.1 -U postgres && break; sleep 1; done
grep -v '^CREATE ROLE postgres;$' "$folder/roles.sql" | docker exec -i "$throwaway" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres >/dev/null
docker exec -i "$throwaway" pg_restore -U postgres -d postgres --create --exit-on-error <"$folder/factory.dump" || die "the copy does not open again. NOTHING LIVE WAS CHANGED"
copy_sql() { docker exec -i "$throwaway" psql -X -At -v ON_ERROR_STOP=1 -U postgres -d factory -c "$1" </dev/null; }
before=$(copy_sql "$DONE_MIGRATIONS"); copy_sql "$ROWS" >"$folder/rows.before"
[ -s "$folder/rows.before" ] || die "the copy holds no table. NOTHING LIVE WAS CHANGED"
say "rehearsal: the copy opens ($(wc -l <"$folder/rows.before" | tr -d ' ') tables, $(awk -F'|' '{ n += $2 } END { print n + 0 }' "$folder/rows.before") rows, $before database steps)"
# An older build does not know the newest steps of this database: it would run on data it cannot read.
docker run --rm --network none --name "$throwaway-steps" --entrypoint ls "$steps_image" prisma/migrations >"$folder/steps.of-the-build" 2>/dev/null ||
  die "the new build does not start on this machine (processor: $(uname -m)). NOTHING LIVE WAS CHANGED"
copy_sql 'select distinct migration_name from _prisma_migrations' >"$folder/steps.of-the-data"
unknown=$(awk 'NR == FNR { known[$1] = 1; next } !($1 in known)' "$folder/steps.of-the-build" "$folder/steps.of-the-data" | wc -l | tr -d ' ')
[ "$unknown" = 0 ] || die "the build $tag is OLDER than this database: it does not know $unknown of its steps. NOTHING LIVE WAS CHANGED"
began=$(date +%s)
if ! docker run --rm --name "$throwaway-steps" --network "container:$throwaway" -e CHECKPOINT_DISABLE=1 -e PRISMA_HIDE_UPDATE_MESSAGE=1 \
  -e FACTORY_MIGRATION_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/factory --entrypoint /app/node_modules/.bin/prisma \
  "$steps_image" migrate deploy >"$folder/rehearsal.log" 2>&1; then
  tail -20 "$folder/rehearsal.log" | no_rows >&2
  die "the new database steps do not go through on the copy. NOTHING LIVE WAS CHANGED. Send me the lines above"
fi
took=$(( $(date +%s) - began ))
after=$(copy_sql "$DONE_MIGRATIONS"); copy_sql "$ROWS" >"$folder/rows.after"
open=$(copy_sql 'select count(*) from _prisma_migrations where finished_at is null and rolled_back_at is null')
[ "$open" = 0 ] || die "$open database steps did not finish on the copy. NOTHING LIVE WAS CHANGED"
[ -s "$folder/rows.after" ] || die "the copy holds no table after the new steps. NOTHING LIVE WAS CHANGED"
lost=$(awk -F'|' 'NR == FNR { new[$1] = $2; next } !($1 in new) { print "  " $1 ": the table is gone (" $2 " rows)"; next } new[$1] + 0 < $2 + 0 { print "  " $1 ": " $2 " rows before, " new[$1] " after" }' "$folder/rows.after" "$folder/rows.before")
if [ -n "$lost" ]; then
  echo "$lost" >&2
  die "the update takes rows away on the copy (above). NOTHING LIVE WAS CHANGED. Send me these lines first"
fi
docker rm -f -v "$throwaway" >/dev/null; throwaway=''
say "rehearsal: GOOD. $((after - before)) new database steps in $took seconds, no row lost"

# Phones ring in the pocket only with these keys. A file that names one of them already is never touched: a new pair would
# silence every phone that is registered.
secrets_file=$(setting FACTORY_SECRETS_FILE "$settings")
address=''; phone_keys=no
if [ -f "$secrets_file" ] && ! grep -q '^FACTORY_VAPID_' "$secrets_file"; then
  address=$(setting FACTORY_WEB_ORIGIN "$secrets_file")
  case "$address" in https://?*) phone_keys=yes ;; *) say "phones cannot ring yet: the web's address (FACTORY_WEB_ORIGIN) is not https" ;; esac
fi
give_phone_keys() {
  local pair
  pair=$(docker run --rm --network none --entrypoint node "$registry/factory-api:$tag" -e "
    const k = require('crypto').generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' })
    const b = (s) => Buffer.from(s, 'base64url')
    console.log('FACTORY_VAPID_PUBLIC_KEY=' + Buffer.concat([Buffer.from([4]), b(k.x), b(k.y)]).toString('base64url'))
    console.log('FACTORY_VAPID_PRIVATE_KEY=' + k.d)" 2>/dev/null) || return 1
  [ "$(echo "$pair" | grep -cE '^FACTORY_VAPID_(PUBLIC_KEY=[A-Za-z0-9_-]{87}|PRIVATE_KEY=[A-Za-z0-9_-]{43})$')" = 2 ] || return 1
  cp "$secrets_file" "$folder/secrets.before" || return 1
  # One write, at the end of the file: what stands there stays. A last line without its end gets it first.
  { [ -z "$(tail -c 1 "$secrets_file")" ] || echo; echo "$pair"; echo "FACTORY_VAPID_SUBJECT=$address"; } >"$folder/phone-keys" || return 1
  cat "$folder/phone-keys" >>"$secrets_file" || return 1
  rm -f "$folder/phone-keys"
}

# --- 5. your word -------------------------------------------------------------------------------------------------------
echo
echo "       Now the live factory: from the build $old to $tag."
echo "       It stands still for about $(( took / 60 + 3 )) minutes. Nobody should be working in it now."
[ "$phone_keys" = no ] || echo "       It also adds three lines to the programs' secrets file: the keys for alarms on phones."
tell "       If the connection is cut after this, it goes on alone. Then look here: cat $(printf '%q' "$folder/update.log")"
answer YES "$tag" || die "nothing live was changed"
go_on_alone "$folder/update.log"

# --- 6. the update ------------------------------------------------------------------------------------------------------
say "stopping the programs (the worker may take two minutes to finish what it does)"
stop_programs
copy_live || die "the last copy could not be made or not be read again"
undo_hint="Way back: bash $(printf '%q' "$folder/update.sh") back $(printf '%q' "$folder")"
stopped=''
cp "$folder/compose.yml" "$running_compose.new" && mv "$running_compose.new" "$running_compose"
cp "$folder/settings.after" "$settings.new" && mv "$settings.new" "$settings"
if [ "$phone_keys" = yes ]; then
  if give_phone_keys; then say "phones can ring now: each leader turns the alarm on, on their own phone"
  else say "the keys for alarms on phones could not be made: the update goes on without them"; fi
fi
# The pages first. The worker and the scheduler send mails and invoices: they start only when the pages are open.
start_build "$folder" factory-web || { why_not; die "the new build did not start"; }
say "waiting until the API and the web are healthy"
wait_healthy || { why_not; die "the new build is not healthy"; }
date -u '+%Y-%m-%d %H:%M UTC' >"$folder/open" # from here on people can work in it (auto.sh: nothing goes back by itself)
start_build "$folder" || { why_not; die "the pages are open, but not every program of the new build started"; }
now=$(live_sql factory "$DONE_MIGRATIONS")
[ "$now" = "$after" ] || die "the live database has $now steps, the rehearsal had $after"
for name in factory-worker factory-scheduler; do case "$(state $name)" in running|healthy|starting) ;; *) die "$name does not run: '$(state $name)'" ;; esac; done
hint=$undo_hint; undo_hint=''; finished=yes
tell ''
say "DONE: the factory runs the build $tag. Everybody who has a page open presses reload once."
say "It runs with the compose file $running_compose (for 'docker compose --env-file … -f …')."
say "The copy from before stays in $folder: it holds real data, so delete the folder when all is well for a week."
say "$hint"
scanner_step "$folder/start.log" || true

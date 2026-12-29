#!/bin/bash
# The nightly locked copy of the factory on a server of its own (GOLIVE step 6). How to set it up and how to restore:
# README.md § Backups. restic (https://restic.net) locks every copy with the backup password.
#
#   backup.sh SETTINGS init   once: make the main repository, and each copy that does not exist yet
#   backup.sh SETTINGS        each night: four snapshots into the main repository, old ones thinned, then the copies
#
# SETTINGS is the settings file of compose.yml (README.md). Besides the compose variables it names:
#   FACTORY_BACKUP_REPOSITORY     the main restic repository: a folder on this machine (absolute path)
#   FACTORY_BACKUP_PASSWORD_FILE  the backup password: outside the repository, mode 600. Keep a copy OFF this machine:
#                                 without it no backup opens.
#   FACTORY_BACKUP_COPIES         optional: more repositories, separated by spaces, no space inside one (a disk beside
#                                 the machine, Cloudflare R2 as s3:https://ACCOUNT.r2.cloudflarestorage.com/BUCKET)
#   FACTORY_BACKUP_S3_ENV_FILE    optional: AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY for an s3: copy (mode 600)
#
# The four snapshots, by tag (each also tagged `factory`, host `factory-server`):
#   database  pg_dump -Fc of the database `factory`
#   roles     pg_dumpall --roles-only --no-role-passwords: the dump's grants and policies name these roles
#   files     a tar of the volume factory_files (the app's stored files)
#   secrets   the two secrets files and SETTINGS: FACTORY_SECRETS_MASTER_KEY must travel with the backups
# The dumps stream straight into restic: nothing unlocked is written to disk. A copy that fails (a disk not plugged in)
# does not stop the others; the run then ends with 1, after everything else is done.
#
# After it a small note lies beside the app's files (backup/last.json in the volume factory_files): when, how big the
# repository is, how many of the copies went out. The app reads it: Admin > Security & health says when the last copy was
# made, and the Owner hears of it when there was none for a day and a half, or when the check found damage. No path, no address and no password stands in it.
set -euo pipefail

settings=${1:?usage: backup.sh SETTINGS [init]}
[ -f "$settings" ] && settings="$(cd "$(dirname "$settings")" && pwd)/$(basename "$settings")"  # absolute: the secrets snapshot stores the path
mode=${2:-run}
here=$(cd "$(dirname "$0")" && pwd)
compose_file="$here/compose.yml"
# compose.yml fixes the project name (`name: factory-server`), so the files volume always has this name.
files_volume=factory-server_factory_files
tags_filter=(--tag factory --host factory-server)

stamp() { date -u +%Y-%m-%dT%H:%M:%SZ; }
say() { echo "$(stamp) backup: $*"; }
die() { say "STOP: $*" >&2; exit 2; }

# One KEY=value line of a settings file (the last one wins; outer quotes removed). The file is read, never run.
setting() { sed -n "s/^$1=//p" "$2" | tail -1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"; }
# GNU stat first: on Linux `stat -f` means the file system and would print something else.
mode_of() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }
private_file() {
  [ -f "$1" ] || die "$2 is not a file: $1"
  [ "$(mode_of "$1")" = 600 ] || die "$2 must be mode 600 (chmod 600 $1)"
}

[ -f "$settings" ] || die "no settings file: $settings"
[ -f "$compose_file" ] || die "no compose.yml beside this script: $compose_file"
repo=$(setting FACTORY_BACKUP_REPOSITORY "$settings")
password_file=$(setting FACTORY_BACKUP_PASSWORD_FILE "$settings")
copies=$(setting FACTORY_BACKUP_COPIES "$settings")
s3_env=$(setting FACTORY_BACKUP_S3_ENV_FILE "$settings")
secrets_file=$(setting FACTORY_SECRETS_FILE "$settings")
db_secrets_file=$(setting FACTORY_DB_SECRETS_FILE "$settings")
case "$repo" in /*) ;; *) die "FACTORY_BACKUP_REPOSITORY must be an absolute path" ;; esac
private_file "$password_file" FACTORY_BACKUP_PASSWORD_FILE
command -v restic >/dev/null || die "restic is not installed"
# --stdin-from-command came with 0.17; Ubuntu 24.04 brings 0.16, and there every copy would fail.
if [[ $(restic version 2>/dev/null) =~ ^restic\ 0\.([0-9]+)\. ]] && [ "${BASH_REMATCH[1]}" -lt 17 ]; then die "restic is too old (0.${BASH_REMATCH[1]}): it must be 0.17 or newer (README.md § Backups)"; fi

export RESTIC_PASSWORD_FILE="$password_file" RESTIC_FROM_PASSWORD_FILE="$password_file"
if [ -n "$s3_env" ]; then
  private_file "$s3_env" FACTORY_BACKUP_S3_ENV_FILE
  AWS_ACCESS_KEY_ID=$(setting AWS_ACCESS_KEY_ID "$s3_env")
  AWS_SECRET_ACCESS_KEY=$(setting AWS_SECRET_ACCESS_KEY "$s3_env")
  export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY
fi

exists() { restic -r "$1" cat config >/dev/null 2>&1 </dev/null; }

# The note for the app. The volume is Docker's, so a throwaway container reads and writes it. A note that cannot be left is
# said and stops nothing: the copy is what counts.
note() { docker run --rm -i --network none -v "$files_volume:/files$1" --entrypoint sh postgres:17-alpine -c "$2"; }
noted() { note :ro 'cat /files/backup/last.json 2>/dev/null || true' </dev/null 2>/dev/null | sed -n "s/.*\"$1\":\"\([0-9TZ:-]*\)\".*/\1/p" || true; }
leave_note() { # leave_note JSON
  echo "$1" | note '' 'mkdir -p /files/backup && cat >/files/backup/last.new && chmod 755 /files/backup && chmod 644 /files/backup/last.new && mv /files/backup/last.new /files/backup/last.json' \
    || say "the note for the app could not be left (the copy itself is made)"
}
was_damaged() { note :ro 'cat /files/backup/last.json 2>/dev/null || true' </dev/null 2>/dev/null | grep -q '"damaged":true'; }
text() { [ -n "$1" ] && echo "\"$1\"" || echo null; }

if [ "$mode" = init ]; then
  if exists "$repo"; then say "main repository is there"; else restic -r "$repo" init </dev/null; fi
  for copy in $copies; do
    # Same chunking as the main repository, so a copy stores each piece once.
    if exists "$copy"; then say "copy is there: $copy"; else restic -r "$copy" init --from-repo "$repo" --copy-chunker-params </dev/null; fi
  done
  # From now on the app expects a copy each night: one that never comes is told too.
  if docker volume inspect "$files_volume" >/dev/null 2>&1 && [ -z "$(noted finishedAt)$(noted setUpAt)" ]; then
    leave_note "{\"version\":1,\"setUpAt\":\"$(stamp)\",\"finishedAt\":null,\"bytes\":null,\"copies\":$(echo $copies | wc -w | tr -d ' '),\"copiesDone\":0,\"copiedAt\":null,\"checkedAt\":null,\"damaged\":false}"
  fi
  exit 0
fi
[ "$mode" = run ] || die "unknown mode: $mode (init, or nothing)"

private_file "$secrets_file" FACTORY_SECRETS_FILE
private_file "$db_secrets_file" FACTORY_DB_SECRETS_FILE
docker volume inspect "$files_volume" >/dev/null || die "no volume $files_volume (is the stack set up?)"
exists "$repo" || die "no main repository at $repo: run backup.sh SETTINGS init first"

say "start"
snap() { restic -r "$repo" backup --host factory-server --tag "factory,$1" "${@:2}" </dev/null; }
snap database --stdin-filename factory.dump --stdin-from-command -- \
  docker compose --env-file "$settings" -f "$compose_file" exec -T postgres pg_dump -U postgres -d factory -Fc
snap roles --stdin-filename factory-roles.sql --stdin-from-command -- \
  docker compose --env-file "$settings" -f "$compose_file" exec -T postgres pg_dumpall -U postgres --roles-only --no-role-passwords
snap files --stdin-filename factory-files.tar --stdin-from-command -- \
  docker run --rm --network none -v "$files_volume:/files:ro" --entrypoint tar postgres:17-alpine -C /files -cf - .
snap secrets "$secrets_file" "$db_secrets_file" "$settings"

failed=0
# Sundays: read back a tenth of the stored data, so a damaged repository shows up: the next tenth each week, so in ten weeks all of it was
# read (a random tenth can miss a damaged piece for half a year). After a damage each night ALL of it, until that is good again: a tenth
# that is well says nothing about the rest. The other places are still served: theirs may be the copy that comes back.
checked=$(noted checkedAt)
damaged=false
if was_damaged; then damaged=true; fi
if [ "$(date +%u)" = 7 ] || [ "$damaged" = true ]; then
  answer=0
  if [ "$damaged" = true ]; then part=--read-data; else part="--read-data-subset=$(($(date +%s) / 604800 % 10 + 1))/10"; fi
  restic -r "$repo" check "$part" </dev/null || answer=$?
  case "$answer" in
    0) damaged=false; checked=$(stamp) ;;
    1) damaged=true; checked=$(stamp); failed=1; say "THE COPIES ARE DAMAGED (above): $repo" ;;
    *) failed=1; say "the check could not be made (restic says $answer, above)" ;; # another run held the lock, for example: no damage
  esac
fi

# Old copies are thinned only while the repository is well: a damaged one may still need them.
keep=(--group-by host,tags --keep-daily 14 --keep-weekly 8 --keep-monthly 12 --prune)
if [ "$damaged" = false ]; then restic -r "$repo" forget "${tags_filter[@]}" "${keep[@]}" </dev/null; fi

wanted=0
out=0
for copy in $copies; do
  wanted=$((wanted + 1))
  if restic -r "$copy" copy --from-repo "$repo" "${tags_filter[@]}" </dev/null \
    && restic -r "$copy" forget "${tags_filter[@]}" "${keep[@]}" </dev/null; then
    say "copy done: $copy"
    out=$((out + 1))
  else
    say "COPY FAILED: $copy"
    failed=1
  fi
done
now=$(stamp)
# When every copy was last out: tonight, or as the note before says; since when they are missing, when they never were.
if [ "$wanted" -gt 0 ] && [ "$out" = "$wanted" ]; then copied=$now; else copied=$(noted copiedAt); fi
since=$(noted setUpAt)
size=$(du -sk "$repo" | awk '{ print $1 * 1024 }') || size=null
leave_note "{\"version\":1,\"setUpAt\":\"${since:-$now}\",\"finishedAt\":\"$now\",\"bytes\":${size:-null},\"copies\":$wanted,\"copiesDone\":$out,\"copiedAt\":$(text "$copied"),\"checkedAt\":$(text "$checked"),\"damaged\":$damaged}"
say "done$([ "$failed" = 0 ] || echo ' (not all of it is well: above)')"
exit "$failed"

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

export RESTIC_PASSWORD_FILE="$password_file" RESTIC_FROM_PASSWORD_FILE="$password_file"
if [ -n "$s3_env" ]; then
  private_file "$s3_env" FACTORY_BACKUP_S3_ENV_FILE
  AWS_ACCESS_KEY_ID=$(setting AWS_ACCESS_KEY_ID "$s3_env")
  AWS_SECRET_ACCESS_KEY=$(setting AWS_SECRET_ACCESS_KEY "$s3_env")
  export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY
fi

exists() { restic -r "$1" cat config >/dev/null 2>&1 </dev/null; }

if [ "$mode" = init ]; then
  if exists "$repo"; then say "main repository is there"; else restic -r "$repo" init </dev/null; fi
  for copy in $copies; do
    # Same chunking as the main repository, so a copy stores each piece once.
    if exists "$copy"; then say "copy is there: $copy"; else restic -r "$copy" init --from-repo "$repo" --copy-chunker-params </dev/null; fi
  done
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

keep=(--group-by host,tags --keep-daily 14 --keep-weekly 8 --keep-monthly 12 --prune)
restic -r "$repo" forget "${tags_filter[@]}" "${keep[@]}" </dev/null
# Sundays: read back a tenth of the stored data, so a damaged repository shows up.
if [ "$(date +%u)" = 7 ]; then restic -r "$repo" check --read-data-subset=10% </dev/null; fi

failed=0
for copy in $copies; do
  if restic -r "$copy" copy --from-repo "$repo" "${tags_filter[@]}" </dev/null \
    && restic -r "$copy" forget "${tags_filter[@]}" "${keep[@]}" </dev/null; then
    say "copy done: $copy"
  else
    say "COPY FAILED: $copy"
    failed=1
  fi
done
say "done$([ "$failed" = 0 ] || echo ' (a copy failed)')"
exit "$failed"

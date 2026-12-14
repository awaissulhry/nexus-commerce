#!/bin/bash
# shellcheck disable=SC2054 # commas inside restic's arguments (host,paths; commerce,nightly)
# Locked copies of Commerce on its own server (restic, https://restic.net; version 0.17 or newer). How to set it up and
# how to restore: README.md § Backups. Runs on Linux (the server) and macOS. Copied from infra/factory/server/backup.sh.
#
#   backup.sh SETTINGS init      once: make the main repository and each copy that does not exist yet
#   backup.sh SETTINGS           every 2 hours: database + roles into the main repository, then COMMERCE_BACKUP_COPIES
#   backup.sh SETTINGS nightly   each night: database + roles + exports + secrets, tagged `nightly`; old snapshots thinned
#                                and pruned; then COMMERCE_BACKUP_COPIES, then the nightly snapshots alone to
#                                COMMERCE_BACKUP_NIGHTLY_COPIES (Cloudflare R2); Sundays a `restic check`
#
# SETTINGS is the settings file of compose.yml (settings.example.env). Besides the compose variables it names:
#   COMMERCE_BACKUP_REPOSITORY      the main restic repository: a folder on this machine (absolute path)
#   COMMERCE_BACKUP_PASSWORD_FILE   the backup password: outside the repository, mode 600. Keep a copy OFF this machine:
#                                   without it no backup opens.
#   COMMERCE_BACKUP_COPIES          optional: repositories that get every snapshot (a second disk), separated by spaces
#   COMMERCE_BACKUP_NIGHTLY_COPIES  optional: repositories that get the nightly snapshots only (R2:
#                                   s3:https://ACCOUNT.r2.cloudflarestorage.com/BUCKET/commerce)
#   COMMERCE_BACKUP_S3_ENV_FILE     optional: AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY for an s3: copy (mode 600)
#   COMMERCE_BACKUP_HEARTBEAT_URL   optional: an https address fetched after a run that ended 0 (an uptime check's
#                                   heartbeat, so a backup that silently stops raises an alarm)
#   COMMERCE_BACKUP_EXTRA_FILES     optional: more private files (absolute paths, mode 600, separated by spaces) that
#                                   the nightly `secrets` snapshot takes too, e.g. the worker's and scheduler's own env
#
# The snapshots, by tag (each also tagged `commerce`, host `commerce-server`):
#   database  pg_dump -Fc -Z0 of nexus_production (uncompressed, so restic finds the unchanged parts and compresses)
#   roles     pg_dumpall --roles-only --no-role-passwords: the dump's grants and policies name these roles
#   exports   a tar of the volume `exports` (export and flat-file artifacts)                         nightly only
#   secrets   the three secrets files, COMMERCE_BACKUP_EXTRA_FILES and SETTINGS: NEXUS_CREDENTIAL_ENC_KEY must travel
#             with the dumps                                                                         nightly only
# The dumps stream straight into restic: nothing unlocked is written to disk. A copy that fails does not stop the others;
# the run then ends with 1, after everything else is done. Two runs never overlap (flock, where the system has it).
set -euo pipefail

settings=${1:?usage: backup.sh SETTINGS [init|nightly]}
[ -f "$settings" ] && settings="$(cd "$(dirname "$settings")" && pwd)/$(basename "$settings")"  # absolute: the secrets snapshot stores the path
mode=${2:-run}
here=$(cd "$(dirname "$0")" && pwd)
compose_file="$here/compose.yml"
# compose.yml fixes the project name (`name: commerce-server`), so the exports volume always has this name.
exports_volume=commerce-server_exports
host=commerce-server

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
repo=$(setting COMMERCE_BACKUP_REPOSITORY "$settings")
password_file=$(setting COMMERCE_BACKUP_PASSWORD_FILE "$settings")
copies=$(setting COMMERCE_BACKUP_COPIES "$settings")
nightly_copies=$(setting COMMERCE_BACKUP_NIGHTLY_COPIES "$settings")
s3_env=$(setting COMMERCE_BACKUP_S3_ENV_FILE "$settings")
heartbeat=$(setting COMMERCE_BACKUP_HEARTBEAT_URL "$settings")
extra_files=$(setting COMMERCE_BACKUP_EXTRA_FILES "$settings")
secrets_file=$(setting COMMERCE_SECRETS_FILE "$settings")
web_secrets_file=$(setting COMMERCE_WEB_SECRETS_FILE "$settings")
db_secrets_file=$(setting COMMERCE_DB_SECRETS_FILE "$settings")
pg_image=$(setting COMMERCE_POSTGRES_IMAGE "$settings"); pg_image=${pg_image:-pgvector/pgvector:0.8.2-pg17-bookworm}
case "$repo" in /*) ;; *) die "COMMERCE_BACKUP_REPOSITORY must be an absolute path" ;; esac
private_file "$password_file" COMMERCE_BACKUP_PASSWORD_FILE
command -v restic >/dev/null || die "restic is not installed"

export RESTIC_PASSWORD_FILE="$password_file" RESTIC_FROM_PASSWORD_FILE="$password_file"
if [ -n "$s3_env" ]; then
  private_file "$s3_env" COMMERCE_BACKUP_S3_ENV_FILE
  AWS_ACCESS_KEY_ID=$(setting AWS_ACCESS_KEY_ID "$s3_env")
  AWS_SECRET_ACCESS_KEY=$(setting AWS_SECRET_ACCESS_KEY "$s3_env")
  export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY
fi

exists() { restic -r "$1" cat config >/dev/null 2>&1 </dev/null; }

if [ "$mode" = init ]; then
  if exists "$repo"; then say "main repository is there"; else restic -r "$repo" init </dev/null; fi
  for copy in $copies $nightly_copies; do
    # Same chunking as the main repository, so a copy stores each piece once.
    if exists "$copy"; then say "copy is there: $copy"; else restic -r "$copy" init --from-repo "$repo" --copy-chunker-params </dev/null; fi
  done
  exit 0
fi
case "$mode" in run|nightly) ;; *) die "unknown mode: $mode (init, nightly, or nothing)" ;; esac

# One run at a time: an every-2-hours run and the nightly one may meet.
if command -v flock >/dev/null; then
  exec 9>"$(dirname "$repo")/commerce-backup.lock"
  flock -w 7200 9 || die "another backup run still holds the lock after 2 hours"
fi

docker compose --env-file "$settings" -f "$compose_file" exec -T postgres pg_isready -q -h 127.0.0.1 -U postgres \
  || die "the stack's postgres does not answer (is it up?)"
exists "$repo" || die "no main repository at $repo: run backup.sh SETTINGS init first"

tags=commerce
[ "$mode" = nightly ] && tags=commerce,nightly
say "start ($mode)"
snap() { restic -r "$repo" backup --host "$host" --tag "$tags,$1" "${@:2}" </dev/null; }
snap database --stdin-filename commerce.dump --stdin-from-command -- \
  docker compose --env-file "$settings" -f "$compose_file" exec -T postgres pg_dump -U postgres -d nexus_production -Fc -Z0
snap roles --stdin-filename commerce-roles.sql --stdin-from-command -- \
  docker compose --env-file "$settings" -f "$compose_file" exec -T postgres pg_dumpall -U postgres --roles-only --no-role-passwords
if [ "$mode" = nightly ]; then
  private_file "$secrets_file" COMMERCE_SECRETS_FILE
  private_file "$web_secrets_file" COMMERCE_WEB_SECRETS_FILE
  private_file "$db_secrets_file" COMMERCE_DB_SECRETS_FILE
  extra=()
  for f in $extra_files; do
    case "$f" in /*) ;; *) die "COMMERCE_BACKUP_EXTRA_FILES takes absolute paths: $f" ;; esac
    private_file "$f" COMMERCE_BACKUP_EXTRA_FILES
    extra+=("$f")
  done
  docker volume inspect "$exports_volume" >/dev/null || die "no volume $exports_volume (is the stack set up?)"
  snap exports --stdin-filename commerce-exports.tar --stdin-from-command -- \
    docker run --rm --network none -v "$exports_volume:/files:ro" --entrypoint tar "$pg_image" -C /files -cf - .
  snap secrets "$secrets_file" "$web_secrets_file" "$db_secrets_file" ${extra[@]+"${extra[@]}"} "$settings"
fi

# Each kind (database, roles, exports, secrets: one path each) keeps 12 two-hourly, 14 daily, 8 weekly, 12 monthly.
filter=(--host "$host" --tag commerce)
keep=(--group-by host,paths --keep-hourly 12 --keep-daily 14 --keep-weekly 8 --keep-monthly 12)
# The off-site copy keeps nightly snapshots only: 7 daily, 4 weekly, 6 monthly (R2's free 10 GB is shared).
nightly_filter=(--host "$host" --tag commerce,nightly)
nightly_keep=(--group-by host,paths --keep-daily 7 --keep-weekly 4 --keep-monthly 6)
prune=()
[ "$mode" = nightly ] && prune=(--prune)

restic -r "$repo" forget "${filter[@]}" "${keep[@]}" "${prune[@]}" </dev/null
# Sundays: read back a tenth of the stored data, so a damaged repository shows up.
if [ "$mode" = nightly ] && [ "$(date +%u)" = 7 ]; then restic -r "$repo" check --read-data-subset=10% </dev/null; fi

failed=0
for copy in $copies; do
  if restic -r "$copy" copy --from-repo "$repo" "${filter[@]}" </dev/null \
    && restic -r "$copy" forget "${filter[@]}" "${keep[@]}" "${prune[@]}" </dev/null; then
    say "copy done: $copy"
  else
    say "COPY FAILED: $copy"
    failed=1
  fi
done
if [ "$mode" = nightly ]; then
  for copy in $nightly_copies; do
    if restic -r "$copy" copy --from-repo "$repo" "${nightly_filter[@]}" </dev/null \
      && restic -r "$copy" forget "${nightly_filter[@]}" "${nightly_keep[@]}" --prune </dev/null; then
      say "nightly copy done: $copy"
    else
      say "NIGHTLY COPY FAILED: $copy"
      failed=1
    fi
  done
fi

if [ "$failed" = 0 ] && [ -n "$heartbeat" ]; then
  curl -fsS -m 20 --retry 3 -o /dev/null "$heartbeat" || say "the heartbeat did not answer (the backup itself is done)"
fi
say "done ($mode)$([ "$failed" = 0 ] || echo ' (a copy failed)')"
exit "$failed"

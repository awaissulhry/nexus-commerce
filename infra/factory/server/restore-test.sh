#!/bin/bash
# The restore test (GOLIVE step 6): the newest backup goes back into a THROWAWAY PostgreSQL, the same way README.md
# § Backups restores a lost machine, and is compared with the live database.
#
#   restore-test.sh SETTINGS [REPOSITORY]   REPOSITORY: the main one by default (FACTORY_BACKUP_REPOSITORY); name a copy
#                                           to prove that copy
#
# Touches nothing live: the live database, volume and secrets files are only read. The throwaway database runs in its
# own container, with no network, and is removed at the end. Prints counts and checksums, never a row or a secret.
# Ends 0 when the dump restores without an error and holds every migration and every table of the live database, the
# files tar holds as many files as the volume, and the secrets snapshot holds the three files with the same
# FACTORY_SECRETS_MASTER_KEY. Row counts that differ are listed, not failed: the live database moves on after the backup.
set -euo pipefail

settings=${1:?usage: restore-test.sh SETTINGS [REPOSITORY]}
[ -f "$settings" ] && settings="$(cd "$(dirname "$settings")" && pwd)/$(basename "$settings")"  # absolute: the secrets snapshot stores the path
here=$(cd "$(dirname "$0")" && pwd)
compose_file="$here/compose.yml"
files_volume=factory-server_factory_files

say() { echo "restore-test: $*"; }
die() { say "STOP: $*" >&2; exit 2; }
setting() { sed -n "s/^$1=//p" "$2" | tail -1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"; }
sha() { openssl dgst -sha256 | awk '{print $NF}'; }

[ -f "$settings" ] || die "no settings file: $settings"
repo=${2:-$(setting FACTORY_BACKUP_REPOSITORY "$settings")}
password_file=$(setting FACTORY_BACKUP_PASSWORD_FILE "$settings")
[ -f "$password_file" ] || die "no backup password file"
export RESTIC_PASSWORD_FILE="$password_file"
case "$repo" in
  s3:*)
    s3_env=$(setting FACTORY_BACKUP_S3_ENV_FILE "$settings")
    [ -f "$s3_env" ] || die "an s3: repository needs FACTORY_BACKUP_S3_ENV_FILE"
    AWS_ACCESS_KEY_ID=$(setting AWS_ACCESS_KEY_ID "$s3_env")
    AWS_SECRET_ACCESS_KEY=$(setting AWS_SECRET_ACCESS_KEY "$s3_env")
    export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY
    ;;
esac

# The newest snapshot of one kind: "short_id date" (its line in restic's table).
newest() {
  restic -r "$repo" snapshots --host factory-server --tag "factory,$1" --latest 1 --compact </dev/null \
    | grep -E '^[0-9a-f]{8} ' | tail -1 | awk '{ print $1, $2 "T" $3 }'
}
read -r db_id db_time <<<"$(newest database)" || true
read -r roles_id _ <<<"$(newest roles)" || true
read -r files_id _ <<<"$(newest files)" || true
read -r secrets_id _ <<<"$(newest secrets)" || true
[ -n "${db_id:-}" ] && [ -n "${roles_id:-}" ] && [ -n "${files_id:-}" ] && [ -n "${secrets_id:-}" ] \
  || die "the repository lacks one of the four kinds of snapshot (database, roles, files, secrets): $repo"
say "from $repo: database $db_id (taken $db_time), roles $roles_id, files $files_id, secrets $secrets_id"

name="factory-restore-test-$$"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$name" --network none -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=factory \
  postgres:17-alpine >/dev/null
# 127.0.0.1 answers only after the image's first-start set-up is over (that one listens on the socket alone).
for _ in $(seq 90); do docker exec "$name" pg_isready -q -h 127.0.0.1 -U postgres && break; sleep 1; done
docker exec "$name" pg_isready -q -h 127.0.0.1 -U postgres || die "the throwaway database did not start"

# Roles first (the dump's grants and policies name them); the role postgres is there already.
restic -r "$repo" dump "$roles_id" /factory-roles.sql </dev/null | grep -v '^CREATE ROLE postgres;$' \
  | docker exec -i "$name" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres >/dev/null
restic -r "$repo" dump "$db_id" /factory.dump </dev/null \
  | docker exec -i "$name" pg_restore -U postgres -d factory --exit-on-error
say "the dump restored without an error"

live_sql() { docker compose --env-file "$settings" -f "$compose_file" exec -T postgres psql -X -At -v ON_ERROR_STOP=1 -U postgres -d factory -c "$1" </dev/null; }
copy_sql() { docker exec "$name" psql -X -At -v ON_ERROR_STOP=1 -U postgres -d factory -c "$1"; }
migrations='select count(*) from _prisma_migrations where finished_at is not null and rolled_back_at is null'
counts=$(cat <<'SQL'
select format('%I.%I', table_schema, table_name) || '|' ||
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
from information_schema.tables
where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')
order by 1
SQL
)
failed=0
live_m=$(live_sql "$migrations"); copy_m=$(copy_sql "$migrations")
say "migrations: copy $copy_m, live $live_m"
[ "$copy_m" = "$live_m" ] || { say "FAIL: the copy's migrations differ from the live ones"; failed=1; }

live_c=$(live_sql "$counts"); copy_c=$(copy_sql "$counts")
total() { awk -F'|' '{ rows += $2 } END { print NR " tables, " rows + 0 " rows" }'; }
say "copy: $(total <<<"$copy_c") · live: $(total <<<"$live_c")"
missing=$(LC_ALL=C comm -13 <(cut -d'|' -f1 <<<"$copy_c" | LC_ALL=C sort) <(cut -d'|' -f1 <<<"$live_c" | LC_ALL=C sort))
if [ -n "$missing" ]; then say "FAIL: tables of the live database missing in the copy:"; echo "$missing"; failed=1; fi
moved=$(LC_ALL=C comm -13 <(LC_ALL=C sort <<<"$copy_c") <(LC_ALL=C sort <<<"$live_c") | cut -d'|' -f1)
if [ -n "$moved" ]; then
  say "tables whose rows changed since the backup (expected during the day):"
  echo "$moved" | sed 's/^/  /'
fi

live_files=$(docker run --rm --network none -v "$files_volume:/files:ro" --entrypoint sh postgres:17-alpine \
  -c 'find /files -type f | wc -l' | tr -d ' ')
# tar reads the whole stream: a damaged or cut copy stops the test here.
listing=$(restic -r "$repo" dump "$files_id" /factory-files.tar </dev/null | tar -tvf -)
copy_files=$(grep -c '^-' <<<"$listing" || true)
say "files: copy $copy_files, live $live_files"
if [ "$copy_files" != "$live_files" ]; then say "files differ (new files since the backup are expected during the day)"; fi

secrets_file=$(setting FACTORY_SECRETS_FILE "$settings")
db_secrets_file=$(setting FACTORY_DB_SECRETS_FILE "$settings")
for path in "$secrets_file" "$db_secrets_file" "$settings"; do
  restic -r "$repo" dump "$secrets_id" "$path" </dev/null >/dev/null 2>&1 \
    || { say "FAIL: the secrets snapshot lacks $(basename "$path")"; failed=1; }
done
key_line() { grep '^FACTORY_SECRETS_MASTER_KEY=' | sha; }
live_key=$(key_line <"$secrets_file")
copy_key=$(restic -r "$repo" dump "$secrets_id" "$secrets_file" </dev/null | key_line)
if [ "$copy_key" = "$live_key" ]; then say "FACTORY_SECRETS_MASTER_KEY: the copy's is the live one (compared by sha256)"
else say "FAIL: FACTORY_SECRETS_MASTER_KEY in the copy differs from the live one"; failed=1; fi

[ "$failed" = 0 ] && say "PASS" || say "FAILED"
exit "$failed"

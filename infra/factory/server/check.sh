#!/bin/bash
# check.sh: looks at the factory on this machine and says OK or LOOK for each point. It only reads: it starts, stops and
# changes nothing.
#
#   bash check.sh
#
# It prints counts, names of parts and times: never a row, never a secret. It works with the bash of a Mac and of Linux.
set -uo pipefail
PROJECT=factory-server
bad=0
ok() { echo "  OK    $*"; }
look() { bad=$((bad + 1)); echo "  LOOK  $*"; }
service() { docker ps -a -q --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$1" --filter 'label=com.docker.compose.oneoff=False' | head -1; }
setting() { sed -n "s/^$1=//p" "$2" | tail -1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"; }

docker info >/dev/null 2>&1 || { echo "check: Docker does not run on this machine"; exit 2; }
db=$(service postgres)
[ -n "$db" ] || { echo "check: no factory lives on this machine"; exit 2; }
sql() { docker exec -i "$db" psql -X -At -v ON_ERROR_STOP=1 -U postgres -d factory -c "set default_transaction_read_only = on" -c "$1" </dev/null 2>/dev/null | grep -v '^SET$'; }
echo "check: the factory at $(date -u '+%Y-%m-%d %H:%M UTC')"

echo "1. The parts"
for name in postgres redis factory-api factory-worker factory-scheduler factory-web; do
  id=$(service "$name")
  if [ -z "$id" ]; then look "$name is not there"; continue; fi
  read -r status health again image <<<"$(docker inspect -f '{{ .State.Status }} {{ if .State.Health }}{{ .State.Health.Status }}{{ else }}-{{ end }} {{ .RestartCount }} {{ .Config.Image }}' "$id")"
  words="$name: $status, $health, started again by itself $again times (${image##*/})"
  if [ "$status" = running ] && { [ "$health" = healthy ] || [ "$health" = - ]; } && [ "$again" = 0 ]; then ok "$words"; else look "$words"; fi
done
for name in migrate app-login; do
  id=$(service "$name"); [ -n "$id" ] || { look "$name is not there"; continue; }
  code=$(docker inspect -f '{{ .State.Status }} {{ .State.ExitCode }}' "$id")
  if [ "$code" = 'exited 0' ]; then ok "$name: done"; else look "$name: $code"; fi
done

echo "2. The pages"
api=$(service factory-api); web=$(service factory-web)
asks() { docker exec "$1" node -e "fetch($2, { redirect: 'manual', signal: AbortSignal.timeout(20000) }).then((r) => console.log(r.status), (e) => console.log('no answer: ' + ((e.cause && e.cause.code) || e.name)))" 2>/dev/null || echo 'could not ask'; }
answer=$(asks "$api" "'http://127.0.0.1:8190/ready'"); if [ "$answer" = 200 ]; then ok "the program, its database and Redis answer"; else look "the program: $answer"; fi
answer=$(asks "$web" "'http://127.0.0.1:3200/floor/version'"); if [ "$answer" = 200 ]; then ok "the web answers on this machine"; else look "the web on this machine: $answer"; fi
answer=$(asks "$api" "process.env.FACTORY_WEB_ORIGIN + '/api/ready'"); if [ "$answer" = 200 ]; then ok "the web answers at its public address"; else look "the web at its public address: $answer"; fi

echo "3. The data"
steps=$(sql 'select count(*) from _prisma_migrations where finished_at is not null and rolled_back_at is null')
open=$(sql 'select count(*) from _prisma_migrations where finished_at is null and rolled_back_at is null')
if [ -n "$steps" ] && [ "$open" = 0 ]; then ok "$steps database steps, none open"; else look "database steps: '$steps' done, '$open' open"; fi
settings=$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.environment_file" }}' "$db" 2>/dev/null)
home=''; [ -n "$settings" ] && [ -f "$settings" ] && home=$(cd "$(dirname "$settings")" && pwd)
folder=''; [ -z "$home" ] || for f in "$home"/update-*; do [ -f "$f/rows.before" ] && folder=$f; done
if [ -n "$folder" ]; then
  now=$(sql "select format('%I.%I', table_schema, table_name) || '|' ||
    (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
    from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema') and table_name <> '_prisma_migrations'")
  fewer=$(echo "$now" | awk -F'|' 'NR == FNR { new[$1] = $2; next } !($1 in new) { print "        " $1 ": gone"; next } new[$1] + 0 < $2 + 0 { print "        " $1 ": " $2 " before, " new[$1] " now" }' - "$folder/rows.before")
  total=$(awk -F'|' '{ n += $2 } END { print n + 0 }' "$folder/rows.before")
  if [ -z "$now" ]; then look "the rows could not be counted"
  elif [ -z "$fewer" ]; then ok "every table has at least the rows from before the update ($total rows then)"
  else look "these tables have fewer rows than before the update (it can be right: lists of what waits get shorter):"; echo "$fewer"; fi
  if [ -s "$folder/factory.dump" ]; then ok "the copy from before the update is there: $(du -h "$folder/factory.dump" | awk '{ print $1 }')"; else look "the copy from before the update is not in $folder"; fi
else look "no folder of an update was found beside the settings file"; fi
counts=$(sql "select (select count(*) from \"Company\") || ' companies, ' || (select count(*) from \"User\") || ' people, ' || (select count(*) from \"Style\") || ' products, ' || (select count(*) from \"SalesOrder\") || ' orders, ' || (select count(*) from \"WorkOrder\") || ' work orders'")
if [ -n "$counts" ]; then ok "$counts"; else look "the companies, people and orders could not be counted"; fi

echo "4. People"
since=$(docker inspect -f '{{ .State.StartedAt }}' "$api"); since=${since%%.*}; since=${since%Z}
used=$(sql "select count(distinct \"userId\") from \"Session\" where \"revokedAt\" is null and \"lastSeenAt\" > '${since}Z'")
if [ "${used:-0}" -gt 0 ] 2>/dev/null; then ok "$used people used it since this start (${since}Z)"; else look "nobody used it since this start (${since}Z): sign in once and look"; fi
secrets=''; [ -z "$home" ] || secrets=$(setting FACTORY_SECRETS_FILE "$settings")
keys=0; [ -f "$secrets" ] && keys=$(grep -c '^FACTORY_VAPID_[A-Z_]*=.' "$secrets")
if [ "$keys" = 3 ]; then ok "the keys for alarms on phones are there"; else look "$keys of 3 keys for alarms on phones are there"; fi
phones=$(sql 'select count(*) from "PushSubscription" where "revokedAt" is null')
if [ "${phones:-0}" -gt 0 ] 2>/dev/null; then ok "$phones phones or computers have the alarm on"; else look "no phone has the alarm on yet: each leader turns it on, on their own phone"; fi

echo "5. Files from customers and suppliers (the virus scanner)"
wanted=''; [ -z "$settings" ] || [ ! -f "$settings" ] || wanted=$(setting FACTORY_SCANNER "$settings")
if [ "$wanted" = 0 ]; then ok "off, as a person wrote (FACTORY_SCANNER=0): customers and suppliers cannot add photos and files"
elif [ "$wanted" != 1 ]; then look "off: customers and suppliers cannot add photos and files. Why: the end of the last update.log. Try again: bash update.sh scanner"
else
  answer=$(docker exec "$api" node dist/platform/files/scan/cli.js 2>/dev/null)
  case "$answer" in
    works:*) ok "it finds the test virus and passes a good file (${answer#works: })" ;;
    *) look "it does not work, so the doors for files from outside close by themselves: ${answer:-the program could not be asked}" ;;
  esac
  for name in scanner scanner-signatures; do
    id=$(service "$name"); [ -n "$id" ] || { look "$name is not there"; continue; }
    words="$name: $(docker inspect -f '{{ .State.Status }}, {{ .State.Health.Status }}, started again by itself {{ .RestartCount }} times' "$id")"
    case "$words" in *' running, healthy, '*' 0 times' | 'scanner-signatures: running, starting, '*' 0 times') ok "$words" ;; *) look "$words" ;; esac
  done
  days=$(docker exec "$(service scanner)" sh -c 'echo $(( ($(date +%s) - $(stat -c %Y /var/lib/clamav/daily.c?d | sort -n | tail -1)) / 86400 ))' 2>/dev/null)
  if [ "${days:-99}" -le 3 ] 2>/dev/null; then ok "its signatures are $days days old"
  elif [ "$(docker inspect -f '{{ .State.Health.Status }}' "$id" 2>/dev/null)" = starting ]; then ok "its signatures are ${days:-?} days old, and it fetches the newest now"
  else look "its signatures are ${days:-?} days old: new ones come every day. Look: docker logs $PROJECT-scanner-signatures-1"; fi
fi
yes=$(sql 'select count(*) from "SecuritySettings" where "outsideFiles"')
if [ "${yes:-0}" -gt 0 ] 2>/dev/null; then ok "the Owner allowed files from customers and suppliers"; else ok "the Owner has not allowed files from customers and suppliers (in the app: Settings, \"Allow\")"; fi
waits=$(sql "select count(*) from \"StoredFile\" where status = 'QUARANTINED' and \"quarantineReason\" = 'scan_pending' and \"updatedAt\" < now() - interval '15 minutes'")
if [ "$waits" = 0 ]; then ok "no file waits for its check"; else look "${waits:-?} files have waited for their check for more than 15 minutes: nobody can open them yet"; fi
virus=$(sql "select count(*) from \"StoredFile\" where status = 'QUARANTINED' and \"quarantineReason\" = 'virus_found'")
if [ "$virus" = 0 ]; then ok "no file with a virus was sent"; else look "${virus:-?} files with a virus were sent: they are held, and nobody can open them"; fi

echo "6. The logs since this start"
for name in factory-api factory-worker factory-scheduler factory-web; do
  id=$(service "$name"); [ -n "$id" ] || continue
  n=$(docker logs --since "${since}Z" "$id" 2>&1 | grep -cE '"level":(50|60)|^ *(Error|TypeError|Unhandled)' || true)
  if [ "$n" = 0 ]; then ok "$name: no error"; else look "$name: $n lines with an error"; fi
done
free=$(docker exec "$db" df -Pk / | awk 'NR == 2 { print int($4 / 1024 / 1024) }')
if [ "${free:-0}" -ge 10 ]; then ok "Docker has $free GB free"; else look "Docker has only ${free:-?} GB free"; fi

echo
if [ "$bad" = 0 ]; then echo "check: ALL OK"; else echo "check: $bad to look at (above)"; fi

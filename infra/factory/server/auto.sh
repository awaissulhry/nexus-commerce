#!/bin/bash
# auto.sh: each finished build goes live on this machine by itself (README.md § Finished builds by themselves).
#
#   bash auto.sh on        from now on. It asks you to type YES, once. The build that waits now goes in at once.
#   bash auto.sh off       no more. The factory runs on as it is; `on` starts it again.
#   bash auto.sh status    what runs, what waits, and the last words of the last update. It only reads.
#   bash auto.sh look      what the timer runs every ten minutes: when a finished build waits, it puts it in.
#
# How a build is chosen: one line on GitHub names it (LIVE below), "sha-0123456789 now" or "sha-0123456789 quiet". It goes in
# only when it is on the project's main branch, newer than the build that runs, and when the whole test of the factory
# (factory-end-check.yml) was green on exactly its files. "quiet": only between 20:00 and 03:00 UTC.
#
# How it goes in: update.sh, as by hand: a copy of the data, the whole update tried on the copy, then the live factory. When
# the new build's pages never open, the old build AND its data come back by themselves. Once they are open, nothing goes
# back without a person: somebody can have typed something. A build that failed is not tried again; the next one is.
#
# It deletes no file: the copies that updates leave (update-… beside the settings file) are for a person to delete. Of the
# images it takes away those of builds older than the one before.
#
# Settings from the environment, all optional: FACTORY_SETTINGS (the settings file, when Docker does not know it),
# FACTORY_AUTO_LIVE (the address of the line), FACTORY_AUTO_TOOLS (where `on` takes update.sh and check.sh from, when they
# do not lie beside it), FACTORY_AUTO_PROJECT and FACTORY_UPDATE_SOURCE (OWNER/REPOSITORY, and where its files are read, when
# the images are not on ghcr.io), FACTORY_AUTO_NO_TIMER=1 (`on` makes no timer: a machine without systemd).
set -uo pipefail
umask 077

PROJECT=factory-server
UNIT=factory-auto
WHOLE_TEST=45 # the jobs of a whole run of factory-end-check.yml; a part alone has far fewer
self="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
say() { echo "auto: $*"; }
die() { echo "auto: STOP: $*" >&2; exit 2; }

# As in update.sh: one KEY=value line of a settings file, never run.
setting() { sed -n "s/^$1=//p" "$2" | tail -1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"; }
service() { docker ps -a -q --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$1" --filter 'label=com.docker.compose.oneoff=False' | head -1; }
is_build() { [[ $1 =~ ^sha-[0-9a-f]{10}$ ]]; }
get() { curl -fsSL --retry 2 -m 60 "$@"; }

docker info >/dev/null 2>&1 || die "Docker does not run on this machine"
db=$(service postgres)
[ -n "$db" ] || die "no factory lives on this machine (no Docker project '$PROJECT')"
settings=${FACTORY_SETTINGS:-$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.environment_file" }}' "$db" 2>/dev/null)}
[ -n "$settings" ] && [ -f "$settings" ] || die "Docker does not say where the settings file is. Run: FACTORY_SETTINGS=/path/to/settings.env bash auto.sh …"
home=$(cd "$(dirname "$settings")" && pwd) || die "the folder of the settings file cannot be opened"
settings="$home/$(basename "$settings")"
registry=$(setting FACTORY_REGISTRY "$settings")
project=${FACTORY_AUTO_PROJECT:-}
if [ -z "$project" ]; then
  [[ $registry =~ ^ghcr\.io/[A-Za-z0-9-]+$ ]] || die "the images are not on ghcr.io/OWNER ($registry): this machine is updated by hand"
  project="${registry#ghcr.io/}/nexus-commerce"
fi
files=${FACTORY_UPDATE_SOURCE:-https://raw.githubusercontent.com/$project}
LIVE=${FACTORY_AUTO_LIVE:-$files/refs/heads/claude/blissful-davinci-9a26g2-live/infra/factory/server/LIVE}
place="$home/auto" # its own folder: the tools, the state (on or off), the log, what failed
running() { setting FACTORY_IMAGE_TAG "$settings"; }
healthy() { [ "$(docker inspect -f '{{ if .State.Health }}{{ .State.Health.Status }}{{ end }}' "$(service "$1")" 2>/dev/null)" = healthy ]; }
# An update needs minutes. A lock that stands for more than half an hour belongs to one that was cut.
CUT="ASK FOR HELP: an update was cut in the middle. The way back stands in the newest folder update-…, in update.log"
was_cut() { [ -n "$(find "$home/.update.lock" -maxdepth 0 -mmin +30 2>/dev/null)" ]; }
api_runs() { [ "$(docker inspect -f '{{ .State.Running }}' "$(service factory-api)" 2>/dev/null)" = true ]; }
is_on() { [ "$(head -c 2 "$place/state" 2>/dev/null)" = on ]; }

ask() { get -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/$project/$1" 2>/dev/null | tr -d ' \n'; }
# "ahead", "behind", "identical", "diverged": how the second commit stands to the first, in GitHub's words.
stands() { ask "compare/$1...$2" | grep -oE '"status":"(ahead|behind|identical|diverged)"' | head -1 | cut -d'"' -f4; }
# yes, no, or nothing when GitHub does not answer: was the WHOLE test green on exactly the files of this commit? The same
# workflow can also run a part alone; that one has few jobs and does not count.
tested() {
  local tree runs run jobs seen=no
  tree=$(ask "commits/$1" | grep -oE '"tree":\{"sha":"[0-9a-f]{40}"' | head -1 | cut -d'"' -f6)
  runs=$(ask 'actions/workflows/factory-end-check.yml/runs?status=success&per_page=50' | grep -oE '"id":[0-9]+,"name":|"tree_id":"[0-9a-f]{40}"')
  [ -n "$tree" ] && [ -n "$runs" ] || return 0
  for run in $(awk -F'[:,"]+' -v tree="$tree" '$2 == "id" { id = $3 } $2 == "tree_id" && $3 == tree { print id }' <<<"$runs"); do
    jobs=$(ask "actions/runs/$run/jobs?per_page=1" | grep -oE '"total_count":[0-9]+' | head -1 | cut -d: -f2)
    [ -n "$jobs" ] || return 0
    [ "$jobs" -lt "$WHOLE_TEST" ] || seen=yes
  done
  echo "$seen"
}

# The newest tools that know how to work without a person: the new build's own, else the ones that are here.
tools_of() { # tools_of COMMIT
  local name
  for name in update.sh check.sh; do
    get "$files/$1/infra/factory/server/$name" -o "$place/new-$name" 2>/dev/null || continue
    bash -n "$place/new-$name" 2>/dev/null || continue
    [ "$name" != update.sh ] || grep -q FACTORY_UPDATE_YES "$place/new-$name" || continue
    mv "$place/new-$name" "$place/$name"
  done
  grep -q FACTORY_UPDATE_YES "$place/update.sh" 2>/dev/null
}
# A helper that starts the factory with repo/compose.yml must know the file that runs now (README.md § Update to a new build).
same_compose() {
  if [ -f "$home/repo/compose.yml" ] && [ -f "$home/compose.running.yml" ]; then cp "$home/compose.running.yml" "$home/repo/compose.yml"; fi
}
# Of the images only the build that runs and the one before it stay: each build is about 1 GB.
old_images_go() { # old_images_go NEW OLD
  local image tag
  docker image ls --format '{{ .Repository }}:{{ .Tag }}' | while IFS= read -r image; do
    tag=${image##*:}
    case "${image%:*}" in "$registry/factory-api"|"$registry/factory-migrate"|"$registry/factory-web") ;; *) continue ;; esac
    is_build "$tag" && [ "$tag" != "$1" ] && [ "$tag" != "$2" ] || continue
    docker image rm "$image" >/dev/null 2>&1 || true
  done
}

look() {
  local tag='' when='' old commit hour folder
  is_on || { say "it is off. To start it: bash $self on"; return 0; }
  read -r tag when _ <<<"$(get "$LIVE" 2>/dev/null | head -1)"
  [ -n "$tag" ] || return 0 # no answer from GitHub: the next look asks again
  is_build "$tag" || { say "the line on GitHub names no build"; return 1; }
  old=$(running)
  [ "$tag" != "$old" ] || return 0
  if grep -qx "$tag" "$place/failed" 2>/dev/null; then return 0; fi
  if [ "$when" = quiet ]; then hour=$((10#$(date -u +%H))); [ "$hour" -ge 20 ] || [ "$hour" -lt 3 ] || return 0; fi
  if systemctl is-active --quiet factory-backup.service 2>/dev/null; then return 0; fi # the nightly backup reads the data now
  if [ -d "$home/.update.lock" ]; then # an update by hand runs; or one was cut in the middle, by the power for example
    if was_cut; then say "$(date -u '+%Y-%m-%d %H:%M UTC'): $CUT"; return 1; fi
    return 0
  fi
  commit=${tag#sha-}
  case "$(stands main "$commit")" in
    identical|behind) ;;
    '') return 0 ;;
    *) say "$tag is not on the main branch: it does not go in"; echo "$tag" >>"$place/failed"; return 1 ;;
  esac
  case "$(stands "${old#sha-}" "$commit")" in
    ahead) ;;
    '') return 0 ;;
    *) say "$tag is not newer than $old: it does not go in"; echo "$tag" >>"$place/failed"; return 1 ;;
  esac
  case "$(tested "$commit")" in
    yes) ;;
    '') return 0 ;;
    *) say "the whole test was not green on $tag: it does not go in"; echo "$tag" >>"$place/failed"; return 1 ;;
  esac
  tools_of "$commit" || { say "there is no update.sh here that works alone"; return 1; }

  say "$(date -u '+%Y-%m-%d %H:%M UTC'): a finished build waits: $tag. It goes in now"
  if FACTORY_SETTINGS="$settings" FACTORY_UPDATE_YES="YES $tag" bash "$place/update.sh" "$tag"; then
    same_compose
    say "the new build runs. What the check says:"
    bash "$place/check.sh" || true
    old_images_go "$tag" "$old"
    say "LIVE: $tag since $(date -u '+%Y-%m-%d %H:%M UTC')"
    return 0
  fi
  # It stopped. The settings name the old build and its API runs: nothing live has changed. A download can fail: three tries.
  if [ "$(running)" = "$old" ] && api_runs; then
    echo "$tag" >>"$place/tried"
    if [ "$(grep -cx "$tag" "$place/tried")" -ge 3 ]; then echo "$tag" >>"$place/failed"; say "$tag did not go in, three times. Nothing live was changed. It is not tried again"; fi
    return 1
  fi
  echo "$tag" >>"$place/failed"
  if healthy factory-api && healthy factory-web; then
    say "ASK FOR HELP: $tag runs and its pages are open, but not every part of it works (above). Nothing goes back by itself"
    return 1
  fi
  folder=$(ls -1d "$home"/update-*-"$commit" 2>/dev/null | tail -1)
  say "the pages of $tag do not open: the build $old and its data come back"
  if [ -n "$folder" ] && FACTORY_SETTINGS="$settings" FACTORY_UPDATE_YES="BACK $folder" bash "$place/update.sh" back "$folder"; then
    same_compose
    say "the build $old runs again, with its data. $tag is not tried again"
  else
    say "ASK FOR HELP: the way back did not end well. The line that goes back: bash $place/update.sh back $folder"
  fi
  return 1
}
# One look at a time.
guarded_look() {
  exec 9>"$place/lock" || die "this user may not write in $place"
  if command -v flock >/dev/null && ! flock -n 9; then say "another look runs"; return 0; fi
  look
}

on() {
  local word='' name beside
  beside=$(dirname "$self")
  command -v curl >/dev/null || die "curl is not installed"
  echo "auto: the factory on this machine runs the build $(running)."
  echo "      From now on each finished build goes live by itself. It looks every ten minutes."
  echo "      Each time: a copy of your data, the update tried on the copy, then the live factory. It stands still for some minutes."
  echo "      Only a build that passed the whole test. When it does not open, the old one comes back by itself, with its data."
  echo "      To stop it one day: bash $place/auto.sh off"
  (: >/dev/tty) 2>/dev/null || die "nobody can answer here: run it in a terminal"
  printf '%s' "       Type YES and press Enter (anything else stops): " >/dev/tty
  read -r word </dev/tty || true
  [ "$word" = YES ] || die "nothing was changed"

  mkdir -p "$place" || die "this user may not write in $home"
  for name in update.sh check.sh; do
    if [ "$beside" = "$place" ]; then [ -f "$place/$name" ] || die "$name is not in $place"
    elif [ -f "$beside/$name" ] && [ -z "${FACTORY_AUTO_TOOLS:-}" ]; then cp "$beside/$name" "$place/$name"
    else get "${FACTORY_AUTO_TOOLS:?say where update.sh and check.sh are}/$name" -o "$place/$name" || die "$name cannot be downloaded"; fi
    bash -n "$place/$name" || die "$name did not arrive whole"
  done
  grep -q FACTORY_UPDATE_YES "$place/update.sh" || die "this update.sh does not work alone: take auto.sh and update.sh of one build"
  [ "$self" = "$place/auto.sh" ] || cp "$self" "$place/auto.sh"
  : >"$place/failed"; : >"$place/tried"
  echo "on since $(date -u '+%Y-%m-%d %H:%M UTC')" >"$place/state"

  if [ -z "${FACTORY_AUTO_NO_TIMER:-}" ]; then
    printf '%s\n' '[Unit]' 'Description=Nexus Factory: each finished build goes live by itself' 'Wants=network-online.target docker.service' \
      'After=network-online.target docker.service' '' '[Service]' 'Type=oneshot' "User=$(id -un)" "Group=$(id -gn)" "Environment=FACTORY_SETTINGS=$settings" \
      "ExecStart=/bin/bash $place/auto.sh look" "StandardOutput=append:$place/auto.log" "StandardError=append:$place/auto.log" 'TimeoutStartSec=infinity' |
      sudo -n tee "/etc/systemd/system/$UNIT.service" >/dev/null || die "this user may not make a timer (sudo). Nothing live was changed"
    printf '%s\n' '[Unit]' 'Description=Nexus Factory: looks for a finished build every ten minutes' '' '[Timer]' 'OnCalendar=*:3/10' 'RandomizedDelaySec=30s' \
      'Persistent=true' '' '[Install]' 'WantedBy=timers.target' |
      sudo -n tee "/etc/systemd/system/$UNIT.timer" >/dev/null || die "this user may not make a timer (sudo). Nothing live was changed"
    sudo -n systemctl daemon-reload && sudo -n systemctl enable --now "$UNIT.timer" >/dev/null 2>&1 || die "the timer does not start. Look: systemctl status $UNIT.timer"
    say "the timer runs"
  fi
  say "now the first look. A finished build that waits goes in at once: about ten minutes"
  if [ -n "${FACTORY_AUTO_NO_TIMER:-}" ]; then guarded_look 2>&1 | tee -a "$place/auto.log"
  else
    # The machine runs it, not this window: a cut connection stops nothing.
    local follow=''
    touch "$place/auto.log"
    tail -n 0 -f "$place/auto.log" & follow=$!
    sudo -n systemctl start "$UNIT.service" || say "it did not end well: read the words above"
    sleep 1; kill "$follow" 2>/dev/null; wait "$follow" 2>/dev/null
  fi
  say "DONE. The factory runs the build $(running). From now on you do nothing"
}

off() {
  if [ -z "${FACTORY_AUTO_NO_TIMER:-}" ]; then sudo -n systemctl disable --now "$UNIT.timer" >/dev/null 2>&1 || say "the timer was not there"; fi
  [ ! -d "$place" ] || echo "off since $(date -u '+%Y-%m-%d %H:%M UTC')" >"$place/state"
  say "it is off. The factory runs on: $(running)"
}

status() {
  local line
  line=$(get "$LIVE" 2>/dev/null | head -1) || true
  echo "auto: $(cat "$place/state" 2>/dev/null || echo 'never switched on')"
  echo "      runs:  $(running)"
  if ! api_runs; then echo "      LOOK:  the API does not run now"; fi
  if was_cut; then echo "      $CUT"; fi
  echo "      waits: ${line:-GitHub does not answer}"
  [ ! -s "$place/failed" ] || echo "      did not go in: $(sort -u "$place/failed" | tr '\n' ' ')"
  [ ! -s "$place/auto.log" ] || { echo "      the last words:"; tail -25 "$place/auto.log" | sed 's/^/      /'; }
}

case "${1:-}" in
  on) on ;;
  off) off ;;
  status) status ;;
  look) guarded_look ;;
  *) sed -n '3,6p' "$self" | sed 's/^# *//'; exit 2 ;;
esac

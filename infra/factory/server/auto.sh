#!/bin/bash
# auto.sh: each finished build goes live on this machine by itself (README.md § Finished builds by themselves).
#
#   bash auto.sh on        from now on. It asks you to type YES, once. The build that waits now goes in at once.
#   bash auto.sh off       no more. The factory runs on as it is; `on` starts it again.
#   bash auto.sh status    what runs, what waits, and the last words of the last update. It only reads.
#   bash auto.sh look      what the timer runs every ten minutes: when a finished build waits, it puts it in.
#
# How a build is chosen: the file LIVE beside this one, on the project's main branch, names it: the whole commit, when ("now",
# or "quiet": only between 20:00 and 03:00 UTC), and the fingerprint of each of its three images. Main changes only through
# a pull request. A person, or who works for them, writes the file when the whole test was green and the images stand. The
# build goes in only when its commit is on main too, is newer than the build that runs, and the images are exactly those.
#
# How it goes in: update.sh, as by hand: a copy of the data, the whole update tried on the copy, then the live factory: the
# pages first, the worker and the scheduler after them. When the pages never open, the old build AND its data come back by
# themselves. Once they were open, nothing goes back without a person: somebody can have typed something. A build that
# failed is not tried again; the next one is.
#
# It deletes no file: the copies that updates leave (update-… beside the settings file) are for a person to delete (`status`
# says how many). Of the images it takes away those of builds older than the one before.
#
# Settings from the environment, all optional; `on` writes them into the timer too: FACTORY_SETTINGS (the settings file, when
# Docker does not know it), FACTORY_AUTO_PROJECT and FACTORY_UPDATE_SOURCE (OWNER/REPOSITORY, and where its files are read,
# when the images are not on ghcr.io), FACTORY_AUTO_API (GitHub's API), FACTORY_AUTO_TOOLS (where `on` takes update.sh and
# check.sh from, when they do not lie beside it), FACTORY_AUTO_NO_TIMER=1 (no timer: a machine without systemd).
set -uo pipefail
umask 077

PROJECT=factory-server
UNIT=factory-auto
self="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
say() { echo "auto: $*"; }
die() { echo "auto: STOP: $*" >&2; exit 2; }

# As in update.sh: one KEY=value line of a settings file, never run.
setting() { sed -n "s/^$1=//p" "$2" | tail -1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"; }
service() { docker ps -a -q --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$1" --filter 'label=com.docker.compose.oneoff=False' | head -1; }
is_build() { [[ $1 =~ ^sha-[0-9a-f]{10}$ ]]; }
get() { curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 -m 60 "$@"; }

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
github=${FACTORY_AUTO_API:-https://api.github.com}/repos/$project
place="$home/auto" # its own folder: the tools, the state (on or off), the log, what failed
running() { setting FACTORY_IMAGE_TAG "$settings"; }
# The line that starts the build the settings name: with the compose file from before an update, when that update's folder has one, else with the
# one the factory runs with: update.sh's own, or (before the first update) the one Docker remembers. Only a file that is there is named.
start_line() { # start_line [FOLDER]
  local file
  for file in "${1:+$1/compose.before.yml}" "$home/compose.running.yml" "$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.config_files" }}' "$db" 2>/dev/null)"; do
    if [ -n "$file" ] && [ -f "$file" ]; then echo "docker compose --env-file $settings -f $file up -d"; return 0; fi
  done
  echo "(no compose file is here any more: somebody who knows the factory has to start it)"
}
# An update needs minutes. A lock that stands for more than half an hour belongs to one that was cut.
cut_words() { # what to do depends on how far it came: only a build that was changed goes back
  local folder old start
  folder=$(ls -1d "$home"/update-2* 2>/dev/null | tail -1)
  # A folder from before the cut update is another update's: this one had not begun yet.
  [ -n "$(find "${folder:-/nothing}" -maxdepth 0 -newer "$home/.update.lock" 2>/dev/null)" ] || folder=''
  old=$(setting FACTORY_IMAGE_TAG "$folder/settings.before" 2>/dev/null)
  start=$(start_line)
  echo "ASK FOR HELP: an update was cut in the middle. If the factory runs: rmdir '$home/.update.lock'."
  if [ -n "$(find "$home"/update-2*/back.log -newer "$home/.update.lock" 2>/dev/null)" ]; then
    echo "      It was the way back itself that was cut: the data is safe in PostgreSQL, perhaps under the name factory_until_…. Start nothing before somebody has looked"
  elif [ -z "$old" ] || [ "$(running)" = "$old" ]; then
    start=$(start_line "$folder")
    echo "      If it stands still: nothing of your data was changed, so nothing goes back. This starts it: $start"
  elif [ -f "$folder/open" ]; then
    echo "      If it stands still: the new build was open already, and somebody can have typed something. Do not go back. This starts it: $start"
  else
    echo "      If it stands still, this brings back the build and the data from before it: rmdir '$home/.update.lock'; bash $folder/update.sh back $folder"
  fi
}
was_cut() { [ -n "$(find "$home/.update.lock" -maxdepth 0 -mmin +30 2>/dev/null)" ]; }
api_runs() { [ "$(docker inspect -f '{{ .State.Running }}' "$(service factory-api)" 2>/dev/null)" = true ]; }
is_on() { [ "$(head -c 2 "$place/state" 2>/dev/null)" = on ]; }

# --- the note for the app: Admin > Security & health says which build runs and since when, and the Owner hears of what stopped an update.
# auto/last.json lies beside the app's files (the volume factory_files, as the note of backup.sh). Codes, times and numbers: no path, no address.
# What is wrong stands in the file `trouble` until it is over: CODE BUILD SINCE FREE NEED.
#   DISK     too little room, nothing was changed         STOPPED  it did not go in three times, nothing was changed
#   BACK     its pages did not open, the old build is back  HELP     a person must look: not every program runs
#   CUT      an update was cut in the middle              SILENT   for a day nobody could read which build waits
trouble() { # trouble CODE BUILD [FREE NEED]
  local code='' build='' since='' rest=''
  read -r code build since rest 2>/dev/null <"$place/trouble" || true
  [ "$code $build" = "$1 $2" ] || since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  echo "$1 $2 $since ${3:-null} ${4:-null}" >"$place/trouble"
}
trouble_is() { grep -q "^$1 " "$place/trouble" 2>/dev/null; }
over() { rm -f "$place/trouble"; }
all_run() { # every program runs, and none of them says that it is not well
  local name
  for name in factory-api factory-worker factory-scheduler factory-web; do
    case "$(docker inspect -f '{{ .State.Running }} {{ if .State.Health }}{{ .State.Health.Status }}{{ end }}' "$(service "$name")" 2>/dev/null)" in true|'true '|'true healthy') ;; *) return 1 ;; esac
  done
}
# A note that cannot be left stops nothing.
tell_app() {
  local code='' build='' since='' free='' need='' wrong=null is_on=false runs began
  if is_on; then is_on=true; fi
  read -r code build since free need 2>/dev/null <"$place/trouble" || true
  if is_build "$build"; then build="\"$build\""; else build=null; fi # by hand a settings file can name something else
  if [ -n "$need" ]; then wrong="{\"code\":\"$code\",\"build\":$build,\"since\":\"$since\",\"free\":$free,\"need\":$need}"; fi
  runs=$(running); if is_build "$runs"; then runs="\"$runs\""; else runs=null; fi
  # Its container was made when it went in.
  began=$(docker inspect -f '{{ .Created }}' "$(service factory-api)" 2>/dev/null)
  if [[ $began =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2} ]]; then began="\"${BASH_REMATCH[0]}Z\""; else began=null; fi
  echo "{\"version\":1,\"lookedAt\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"on\":$is_on,\"build\":$runs,\"runsSince\":$began,\"trouble\":$wrong}" |
    docker run --rm -i --network none -v "${PROJECT}_factory_files:/files" --entrypoint sh postgres:17-alpine \
      -c 'mkdir -p /files/auto && cat >/files/auto/last.new && chmod 755 /files/auto && chmod 644 /files/auto/last.new && mv /files/auto/last.new /files/auto/last.json' >/dev/null 2>&1 || true
}

ask() { get -H 'Accept: application/vnd.github+json' "$github/$1" 2>/dev/null | tr -d ' \n'; }
# "ahead", "behind", "identical", "diverged": how the second commit stands to the first, in GitHub's words.
stands() { ask "compare/$1...$2" | grep -oE '"status":"(ahead|behind|identical|diverged)"' | head -1 | cut -d'"' -f4; }
# The commit that the BRANCH main stands at. Only its whole name is asked for: "main" alone could also be a tag.
main_now() { ask 'git/ref/heads/main' | grep -oE '"object":\{"sha":"[0-9a-f]{40}"' | cut -d'"' -f6; }
# The whole commit of the build that runs: written down when it went in, else GitHub is asked once.
whole_name() {
  if grep -qxE "$1[0-9a-f]{30}" "$place/runs" 2>/dev/null; then cat "$place/runs"; return; fi
  ask "commits/$1" | grep -oE '^\{"sha":"[0-9a-f]{40}"' | cut -d'"' -f4
}

# The file LIVE, read word by word: nothing of it is run, and one line that is not as it must be makes all of it no build.
head=''; commit=''; when=''; images=''
read_live() { # 0: a build; 1: a file that is not right; 2: no answer
  local text line name
  commit=''; when=''; images=''
  head=$(main_now); [ -n "$head" ] || return 2
  text=$(get "$files/$head/infra/factory/server/LIVE" 2>/dev/null) && [ -n "$text" ] || return 2
  while IFS= read -r line; do
    if [[ $line =~ ^(#.*)?$ ]]; then continue
    elif [[ -z $commit && $line =~ ^commit\ ([0-9a-f]{40})$ ]]; then commit=${BASH_REMATCH[1]}
    elif [[ -z $when && $line =~ ^when\ (now|quiet)$ ]]; then when=${BASH_REMATCH[1]}
    elif [[ $line =~ ^(factory-(api|migrate|web))\ (sha256:[0-9a-f]{64})$ ]]; then images="$images ${BASH_REMATCH[1]}@${BASH_REMATCH[3]}"
    else return 1; fi
  done <<<"$text"
  for name in factory-api factory-migrate factory-web; do [ "$(grep -o " $name@" <<<"$images" | wc -l)" = 1 ] || return 1; done
  [ -n "$commit" ] && [ -n "$when" ]
}

# The newest tools that know how to work without a person: the new build's own, else the ones that are here.
tools_of() { # tools_of COMMIT
  local name
  for name in update.sh check.sh; do
    get "$files/$1/infra/factory/server/$name" -o "$place/new-$name" 2>/dev/null || continue
    bash -n "$place/new-$name" 2>/dev/null || continue
    [ "$name" != update.sh ] || grep -q FACTORY_UPDATE_IMAGES "$place/new-$name" || continue
    mv "$place/new-$name" "$place/$name"
  done
  grep -q FACTORY_UPDATE_IMAGES "$place/update.sh" 2>/dev/null
}
say_once() { # say_once WHY WORDS: the same WHY is not said again at every look (auto/said keeps the last one)
  grep -qxF "$1" "$place/said" 2>/dev/null || say "$(date -u '+%Y-%m-%d %H:%M UTC'): $2"
  echo "$1" >"$place/said"
}
# After a build went in well the machine's own helpers follow it: this script, and the scripts beside repo/compose.yml. They come from the same whole
# commit as the build and its update.sh (LIVE names it, and it is on main), never from a branch or a tag. Each must arrive whole and be what it says; a new
# auto.sh must also be able to say how it stands (`status` only reads). The one before stays beside it as NAME.before. A helper that does not come stops
# nothing: the old one works on, and the next build brings it again.
renew() { # renew COMMIT
  local name target new mark says
  local all=yes
  for name in auto.sh backup.sh restore-test.sh; do
    if [ "$name" = auto.sh ]; then target="$place/$name"; mark='^guarded_look() {'
    else target="$home/repo/$name"; mark='FACTORY_BACKUP_REPOSITORY'; fi
    [ -f "$target" ] || continue
    new="$target.new"
    if ! : 2>/dev/null >"$new"; then say "this user may not write in ${target%/*}: the old $name works on"; all=no; continue; fi
    if ! get "$files/$1/infra/factory/server/$name" -o "$new" 2>/dev/null || ! bash -n "$new" 2>/dev/null || ! grep -q "$mark" "$new"; then
      rm -f "$new"; say "the new $name did not arrive whole: the old one works on"; all=no; continue
    fi
    if cmp -s "$new" "$target"; then rm -f "$new"; continue; fi
    says=''
    # It gets five minutes, and not the lock of this look: what it leaves behind would keep every later look out.
    if [ "$name" = auto.sh ]; then says=$(FACTORY_SETTINGS="$settings" FACTORY_AUTO_PROJECT="$project" FACTORY_UPDATE_SOURCE="$files" timeout 300 bash "$new" status 2>/dev/null 9>&-) || says=''; fi
    if [ "$name" = auto.sh ] && [[ $says != *"runs:  $(running)"* ]]; then
      rm -f "$new"; say "the new auto.sh does not work here: the old one works on"; all=no; continue
    fi
    # Moved, not written over: a script that runs now reads its old file to the end.
    # What stood here before the first renewal can hold the words of a person: it is kept for good.
    if { [ -e "$target.first" ] || cp -p "$target" "$target.first"; } && cp -p "$target" "$target.before" && chmod 755 "$new" && mv "$new" "$target"; then say "$name is now the one of this build (the one before: $target.before)"
    else rm -f "$new"; say "this user may not renew $target: the old one works on"; all=no; fi
  done
  if [ "$all" = yes ]; then echo "${1:0:10}, since $(date -u '+%Y-%m-%d %H:%M UTC')" >"$place/helpers"; fi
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
  local tag old before hour folder from full
  is_on || { say "it is off. To start it: bash $self on"; return 0; }
  # First of all: after a cut the settings can name the new build already, and then nothing seems to wait.
  if was_cut; then trouble CUT "$(running)"; say "$(date -u '+%Y-%m-%d %H:%M UTC'): $(cut_words)"; return 1; fi
  if trouble_is CUT; then if all_run; then over; else trouble HELP "$(running)"; fi; fi
  if trouble_is HELP && all_run; then over; fi
  read_live
  from=$?
  if [ "$from" = 0 ]; then
    rm -f "$place/silent"
    if trouble_is SILENT; then over; fi
  elif [ ! -f "$place/silent" ]; then : >"$place/silent"
  elif [ -n "$(find "$place/silent" -mmin +1440)" ] && [ ! -s "$place/trouble" ]; then trouble SILENT "$(running)"; fi
  case $from in
    0) ;;
    2) return 0 ;;
    *) # said once for each state of main, not at every look
      say_once "$head" "the file LIVE on GitHub is not as it must be: nothing goes in"; return 1 ;;
  esac
  tag="sha-${commit:0:10}"
  old=$(running)
  if [ "$tag" = "$old" ]; then trouble_is HELP || over; return 0; fi
  if grep -qx "$tag" "$place/failed" 2>/dev/null; then
    # Help came and everything runs again: that this build was given up is still to be said.
    [ -s "$place/trouble" ] || trouble STOPPED "$tag"
    return 0
  fi
  if [ "$when" = quiet ]; then hour=$((10#$(date -u +%H))); [ "$hour" -ge 20 ] || [ "$hour" -lt 3 ] || return 0; fi
  # The nightly backup reads the data now ("activating" is systemd's word for a unit of this kind that works).
  case "$(systemctl show -p ActiveState --value factory-backup.service 2>/dev/null)" in active|activating|reloading) return 0 ;; esac
  if [ -d "$home/.update.lock" ]; then return 0; fi # an update by hand runs
  if [ -n "$(find "$place/full" -mmin -60 2>/dev/null)" ]; then return 0; fi # the disk was too full: asked again each hour
  # These two can change (GitHub is slow, a merge is on its way): they are asked again at the next look, not written down.
  case "$(stands "$head" "$commit")" in identical|behind) ;; '') return 0 ;; *) say_once "$head main" "$tag is not on the main branch: it does not go in"; return 1 ;; esac
  before=$(whole_name "${old#sha-}"); [ -n "$before" ] || return 0
  case "$(stands "$before" "$commit")" in ahead) ;; '') return 0 ;; *) say_once "$head newer" "$tag is not newer than $old: it does not go in"; return 1 ;; esac
  tools_of "$commit" || { say "there is no update.sh here that works alone"; return 1; }

  say "$(date -u '+%Y-%m-%d %H:%M UTC'): a finished build waits: $tag. It goes in now"
  from=$(wc -c <"$place/auto.log" 2>/dev/null || echo 0)
  if FACTORY_SETTINGS="$settings" FACTORY_UPDATE_YES="YES $tag" FACTORY_UPDATE_COMMIT="$commit" FACTORY_UPDATE_IMAGES="$images" bash "$place/update.sh" "$tag"; then
    same_compose
    say "the new build runs. What the check says:"
    bash "$place/check.sh" || true
    old_images_go "$tag" "$old"
    echo "$commit" >"$place/runs"
    say "LIVE: $tag since $(date -u '+%Y-%m-%d %H:%M UTC')"
    rm -f "$place/full"; over
    renew "$commit"
    return 0
  fi
  # It stopped while the settings name the old build: nothing live has changed, so nothing goes back. A download can fail: three tries.
  if [ "$(running)" = "$old" ]; then
    # update.sh says so before it does anything. Room can be made, so this counts as no try.
    full=$(tail -c "+$((from + 1))" "$place/auto.log" 2>/dev/null | grep -oE 'only [0-9]+ GB free\. .* needs? [0-9]+ GB' | tail -1 | grep -oE '[0-9]+ GB' | grep -oE '[0-9]+' | tr '\n' ' ')
    if [[ $full =~ ^([0-9]+)\ ([0-9]+)\ $ ]]; then : >"$place/full"; trouble DISK "$tag" "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}"
    else
      echo "$tag" >>"$place/tried"
      if [ "$(grep -cx "$tag" "$place/tried")" -ge 3 ]; then echo "$tag" >>"$place/failed"; trouble STOPPED "$tag"; say "$tag did not go in, three times. Nothing live was changed. It is not tried again"; fi
    fi
    api_runs || trouble HELP "$old"
    api_runs || say "ASK FOR HELP: the build $old is there, but its API does not run. To start it: $(start_line "$(ls -1d "$home"/update-*-"${commit:0:10}" 2>/dev/null | tail -1)")"
    return 1
  fi
  echo "$tag" >>"$place/failed"
  folder=$(ls -1d "$home"/update-*-"${commit:0:10}" 2>/dev/null | tail -1)
  if [ -z "$folder" ] || [ -f "$folder/open" ]; then
    trouble HELP "$tag"
    say "ASK FOR HELP: the pages of $tag were open, but not every part of it works (above). Nothing goes back by itself: somebody can have typed something"
    return 1
  fi
  say "the pages of $tag do not open: the build $old and its data come back"
  if FACTORY_SETTINGS="$settings" FACTORY_UPDATE_YES="BACK $folder" bash "$place/update.sh" back "$folder"; then
    same_compose
    trouble BACK "$tag"
    say "the build $old runs again, with its data. $tag is not tried again"
  else
    trouble HELP "$tag"
    say "ASK FOR HELP: the way back did not end well. The line that goes back: bash $place/update.sh back $folder"
  fi
  return 1
}
# One look at a time.
guarded_look() {
  exec 9>"$place/lock" || die "this user may not write in $place"
  if command -v flock >/dev/null && ! flock -n 9; then say "another look runs"; return 0; fi
  look
  local ended=$?
  tell_app
  return "$ended"
}

on() {
  local word='' name beside
  beside=$(dirname "$self")
  command -v curl >/dev/null || die "curl is not installed"
  echo "auto: the factory on this machine runs the build $(running)."
  echo "      From now on each finished build goes live by itself. It looks every ten minutes."
  echo "      Each time: a copy of your data, the update tried on the copy, then the live factory. It stands still for some minutes."
  echo "      When a new build does not open, the old one comes back by itself, with its data."
  echo "      With each build it also exchanges the scripts on this machine itself: this one, and those of the nightly copy."
  echo "      The one before stays beside it as NAME.before, the one of today as NAME.first: to go back, copy that one over the new one."
  echo "      So whoever can merge into main on GitHub decides what runs on this machine, your data included."
  echo "      To stop it one day: bash $place/auto.sh off"
  (: >/dev/tty) 2>/dev/null || die "nobody can answer here: run it in a terminal"
  printf '%s' "       Type YES and press Enter (anything else stops): " >/dev/tty
  read -r word </dev/tty || true
  [ "$word" = YES ] || die "nothing was changed"

  # Who may write beside the settings could say yes in your place: from now on only this user may.
  for name in "$home" "$settings"; do [ -O "$name" ] && chmod go-w "$name" || die "$name does not belong to this user: nothing was changed"; done
  mkdir -p "$place" || die "this user may not write in $home"
  [ -O "$place" ] && chmod go-w "$place" || die "$place does not belong to this user: nothing was changed"
  # A look that runs may be putting a build in, with these very scripts: nothing is changed under it. The lock is the one of guarded_look.
  exec 9>"$place/lock" || die "this user may not write in $place"
  if command -v flock >/dev/null && ! flock -n 9; then
    say "a look runs now, perhaps a build goes in: this waits until it is done (at most an hour)"
    flock -w 3600 9 || die "the other look still runs: nothing was changed. Look: bash $place/auto.sh status"
  fi
  # All of them arrive whole first, then all of them take their places: moved, not written over.
  if [ "$beside" = "$place" ]; then
    for name in update.sh check.sh; do [ -f "$place/$name" ] && bash -n "$place/$name" || die "$name is not whole in $place"; done
  else
    for name in update.sh check.sh; do
      if [ -f "$beside/$name" ] && [ -z "${FACTORY_AUTO_TOOLS:-}" ]; then cp "$beside/$name" "$place/$name.new"
      else get "${FACTORY_AUTO_TOOLS:?say where update.sh and check.sh are}/$name" -o "$place/$name.new"; fi || die "$name cannot be fetched: nothing was changed"
      bash -n "$place/$name.new" || die "$name did not arrive whole: nothing was changed"
    done
    cp "$self" "$place/auto.sh.new" || die "auto.sh cannot be copied: nothing was changed"
  fi
  name=$place/update.sh; [ "$beside" = "$place" ] || name=$name.new
  grep -q FACTORY_UPDATE_IMAGES "$name" || die "this update.sh does not work alone: take auto.sh and update.sh of one build"
  if [ "$beside" != "$place" ]; then
    # The auto.sh of before is kept, as the renewal does it.
    if [ -f "$place/auto.sh" ] && ! cmp -s "$place/auto.sh" "$place/auto.sh.new"; then
      { [ -e "$place/auto.sh.first" ] || cp -p "$place/auto.sh" "$place/auto.sh.first"; } && cp -p "$place/auto.sh" "$place/auto.sh.before" || die "the auto.sh of before cannot be kept: nothing was changed"
    fi
    for name in update.sh check.sh auto.sh; do mv "$place/$name.new" "$place/$name" || die "$name cannot take its place"; done
  fi
  : >"$place/failed"; : >"$place/tried"; : >"$place/said"
  rm -f "$place/trouble" "$place/silent" "$place/full"
  echo "on since $(date -u '+%Y-%m-%d %H:%M UTC')" >"$place/state"
  exec 9>&- # the first look takes the lock itself

  if [ -z "${FACTORY_AUTO_NO_TIMER:-}" ]; then
    printf '%s\n' '[Unit]' 'Description=Nexus Factory: each finished build goes live by itself' 'Wants=network-online.target docker.service' \
      'After=network-online.target docker.service' '' '[Service]' 'Type=oneshot' "User=$(id -un)" "Group=$(id -gn)" "Environment=FACTORY_SETTINGS=$settings" \
      "Environment=FACTORY_AUTO_PROJECT=$project" "Environment=FACTORY_UPDATE_SOURCE=$files" "Environment=FACTORY_AUTO_API=${FACTORY_AUTO_API:-https://api.github.com}" \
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
  read_live
  how_it_went $?
}
# Said to the person who switched it on, after the first look. DONE only when the build that waited runs, and every program of it.
how_it_went() { # how_it_went ANSWER, the one of read_live, which also left `commit` and `when`
  local now tries=0
  now=$(running)
  # A program that has just started says for some seconds that it is not well yet.
  until all_run || [ "$((tries += 1))" -ge "${FACTORY_AUTO_PATIENCE:-12}" ]; do sleep 5; done
  if trouble_is HELP || trouble_is CUT || ! all_run; then
    say "ASK FOR HELP: it is on, but not every part of the factory works. Read the words above, and send them to the one who helps you"
    say "The build that is there: $now"
    return
  fi
  case "$1" in
    0) if [ "$now" = "sha-${commit:0:10}" ]; then say "DONE. The factory runs the build $now. From now on you do nothing"; return; fi
       say "it is on, but a finished build waits and did not go in: sha-${commit:0:10}. $(why_it_waits)" ;;
    1) say "it is on, but the file LIVE on GitHub is not as it must be: nothing goes in until it is right. Send these words to the one who helps you" ;;
    *) say "it is on, but GitHub does not answer: nobody can say now whether a finished build waits. It looks again every ten minutes" ;;
  esac
  say "The factory runs the build $now, as before"
}
why_it_waits() {
  local code='' free='' need=''
  read -r code _ _ free need 2>/dev/null <"$place/trouble" || true
  case "$code" in
    DISK) echo "The disk is too full: $free GB free, it needs $need GB. Make room; it is tried again each hour" ;;
    '') # It was tried, or it was refused, or its hour has not come.
      if grep -qx "sha-${commit:0:10}" "$place/tried" 2>/dev/null; then echo "Read the words above. It is tried again by itself$([ "$when" != quiet ] || echo ', at a quiet hour')"
      elif [ -s "$place/said" ]; then echo "Read the words above, and send them to the one who helps you"
      elif [ "$when" = quiet ]; then echo "It goes in by itself at a quiet hour"
      else echo "It looks again every ten minutes"; fi ;;
    *) echo "Read the words above, and send them to the one who helps you" ;;
  esac
}

off() {
  if [ -z "${FACTORY_AUTO_NO_TIMER:-}" ]; then sudo -n systemctl disable --now "$UNIT.timer" >/dev/null 2>&1 || say "the timer was not there"; fi
  [ ! -d "$place" ] || echo "off since $(date -u '+%Y-%m-%d %H:%M UTC')" >"$place/state"
  [ ! -d "$place" ] || tell_app
  say "it is off. The factory runs on: $(running)"
}

status() {
  local copies
  echo "auto: $(cat "$place/state" 2>/dev/null || echo 'never switched on')"
  echo "      runs:  $(running)"
  echo "      its helpers on this machine: $(cat "$place/helpers" 2>/dev/null || echo 'as a person put them here')"
  if ! api_runs; then echo "      LOOK:  the API does not run now"; fi
  if was_cut; then echo "      $(cut_words)"; fi
  read_live; case $? in 0) echo "      waits: sha-${commit:0:10} ($when)" ;; 2) echo "      waits: GitHub does not answer, or names no build yet" ;; *) echo "      waits: the file LIVE on GitHub is not as it must be" ;; esac
  [ ! -s "$place/trouble" ] || echo "      wrong: $(cut -d' ' -f1-3 "$place/trouble")"
  [ ! -s "$place/failed" ] || echo "      did not go in: $(sort -u "$place/failed" | tr '\n' ' ')"
  copies=$(ls -1d "$home"/update-2* 2>/dev/null)
  [ -z "$copies" ] || echo "      copies of the data from updates: $(wc -l <<<"$copies" | tr -d ' '), $(du -sch "$home"/update-2* 2>/dev/null | tail -1 | cut -f1), the oldest $(basename "$(head -1 <<<"$copies")"): a person deletes them"
  [ ! -s "$place/auto.log" ] || { echo "      the last words:"; tail -25 "$place/auto.log" | tr -cd '[:print:]\n' | sed 's/^/      /'; }
}

case "${1:-}" in
  on) on ;;
  off) off ;;
  status) status ;;
  look) guarded_look ;;
  *) sed -n '3,6p' "$self" | sed 's/^# *//'; exit 2 ;;
esac

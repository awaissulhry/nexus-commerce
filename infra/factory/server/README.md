# The factory on a server of your own (GOLIVE)

`compose.yml` runs the whole factory on one machine with Docker Compose: PostgreSQL 17, Redis, the migrations, the API,
the worker, the scheduler and the web. GitHub builds the images (`.github/workflows/factory-images.yml`). The machine
only downloads them; it never builds them.

This is not the local stack. `infra/factory/docker-compose.yml` is every developer session's local database. Never mix
the two.

## What you need first
1. Docker with Compose v2 on the machine, started at login.
2. Two secrets files OUTSIDE the repository, readable only by you (`chmod 600`). The top of `compose.yml` lists every
   line they hold. Make every secret new on the machine with `openssl rand`. Never copy one from a note, a chat or
   another machine. Never print one.
3. A settings file outside the repository, for example `~/factory-server/compose.env`. It holds no secret:

       FACTORY_REGISTRY=ghcr.io/example-owner
       FACTORY_IMAGE_TAG=sha-0123456789
       FACTORY_SECRETS_FILE=/absolute/path/to/factory.env
       FACTORY_DB_SECRETS_FILE=/absolute/path/to/factory-db.env

4. If the images are private: `docker login ghcr.io` with a token that may only read packages.

Below, `dc` stands for:

    docker compose --env-file ~/factory-server/compose.env -f infra/factory/server/compose.yml

## Start
    dc up -d
    dc ps

PostgreSQL and Redis start first. Then `migrate` brings the database up to date, and `app-login` gives the runtime login
its password. Both stop when done: "exited (0)" is right. Then the API, the worker and the scheduler start, and the web
last. `factory-api` and `factory-web` should say "healthy".

The web answers on `http://127.0.0.1:3200`, on this machine only. Signing in needs the https address of the tunnel
(step 5): the sign-in cookies are secure, and the API accepts changes only from that address.

Logs: `dc logs factory-api` (also `factory-worker`, `factory-scheduler`, `factory-web`, `migrate`).

## Stop
    dc stop      # everything stops; nothing is deleted
    dc down      # the containers go; the database and the files stay

Never `dc down -v`: it deletes the database and every file.

## Update to a new build
1. Take the tag `sha-<commit>` from the "Factory images" run of that commit on GitHub.
2. On this machine, in a terminal, when nobody works in the factory:

       bash update.sh sha-0123456789

`update.sh` (beside this file) finds the running factory by itself. It downloads the new build, copies the live database
into a folder that only you can read, and REHEARSES the new migrations on that copy in a throwaway PostgreSQL: it counts
the rows before and after and measures the time. Until then the live factory is only read. Then it asks you to type YES,
stops the programs, makes the last copy and reads it once to its end, starts the new build and waits until the API and
the web are healthy. Ctrl-C is safe at every moment: it starts the old programs again, or says the way back. A closed
window or a cut connection (ssh) stops it only before YES; after that it goes on to its end alone, and `update.log` in
the update's folder says what happened.

The first time, it adds three lines to the programs' secrets file: the keys that let phones ring for alarms. A file that
has them already is not touched.

From then on the factory runs with the compose file `compose.running.yml` beside the settings file: use that one in `dc`.
Where `dc` is a helper that names another file, copy it there after each update (it restarts nothing that runs right):

    cp /opt/factory-server/compose.running.yml /opt/factory-server/repo/compose.yml

Each update leaves a folder `update-…` beside the settings file, with a copy of the database and of the secrets file.
Delete it when all is well for a week.

Going back, to the old build AND the data from before the update:

    bash update.sh back FOLDER        # the folder that the update named

What people did since then is not in it, and what the factory sent since then (mails, invoices to the tax office) it can
send AGAIN: look at these lists first. The data of until now is not deleted: it is kept as another database in the same
PostgreSQL, and the script says its name and its size. The stored files and Redis stay as they are.
A build that a person went back from does not go in again by itself: auto.sh waits for a newer one (`auto.sh on` forgets it).

By hand, without the rehearsal: put the tag in `FACTORY_IMAGE_TAG` of the settings file, then `dc pull`, then `dc up -d`.
`migrate` runs the new migrations first, then the programs start again on the new images. The old tag alone brings you
back only when the new build added no migration: a migration does not undo itself.

## Finished builds by themselves

    bash auto.sh on        # once, in a terminal: it asks you to type YES

From then on the machine looks every ten minutes (a systemd timer, `factory-auto.timer`) at the file `LIVE` beside this one,
on the main branch, and puts the build that it names in with `update.sh`: the copy, the rehearsal, then the live factory:
the pages first, the worker and the scheduler after them. When the pages never open, the old build comes back by itself,
with its data, and that build is not tried again. Once they were open nothing goes back without a person.

`LIVE` is written by a pull request of its own, after the whole test of the factory was green on exactly these files and the
images stand. `node scripts/factory/live-file.mjs <the whole commit> now` (or `quiet`) writes it: it asks ghcr.io for the
fingerprints and compares them with what the push job wrote down. Every line counts; a line that is not as below makes all of
it no build:

    commit 0123456789012345678901234567890123456789
    when now                  # or: when quiet (only between 20:00 and 03:00 UTC); no words after it
    factory-api sha256:…      # the fingerprint of each image: a tag can be moved, this cannot
    factory-migrate sha256:…
    factory-web sha256:…

    bash /opt/factory-server/auto/auto.sh status     # what runs, what waits, the copies of the data, the last words
    bash /opt/factory-server/auto/auto.sh off        # no more; the factory runs on

It deletes no file: the folders `update-…` with the copies of the data stay until a person deletes them. Of the images it
keeps the build that runs and the one before it. `update.sh` by hand works as before.

After a build went in well, `auto.sh`, `repo/backup.sh` and `repo/restore-test.sh` are renewed from the same whole commit that `LIVE`
named, never from a branch or a tag; the one before stays beside it as `….before`, the one from before the first renewal as `….first`: to go back, copy that one over
the new one. So whoever can merge into main decides what runs on this machine. A script that does not arrive whole, or a new `auto.sh`
that cannot say its `status` here, is not taken. An `auto.sh` from before this can not renew itself: a person switches the new one on
once, with a YES. `update.sh` by hand renews nothing.

Each look leaves a small note for the app (`auto/last.json` among its files). Admin › Security & health says which build runs and since
when; the Owner is told by the bell and on Today when a build did not go in (the disk is too full, it went back, it did not start), when
an update was cut, and when for a day nobody could read which build waits. A disk that is too full is asked again each hour.

## Files from outside (the virus scanner)
Customers and suppliers can add photos and files only when two things are true: a virus scanner (ClamAV) works on this machine, and
the Owner said yes in the app (Settings, the line "Customers and suppliers may send files", one press; off until then, and the same
press stops it). Nobody has to start the scanner:
- At the end of each update, when the new build runs, `update.sh` looks whether the machine has 3 GB of free memory. If it has, it
  starts the two parts `scanner` and `scanner-signatures`, asks for the test virus, and writes `FACTORY_SCANNER=1` into the settings
  file. If it has not, or if the scanner does not answer as it should, it stays off, and the script says why. The update is good all
  the same, and the next one tries again.
- The API asks the scanner once a minute. It works: the doors are open, if the Owner allowed them. It is silent: a file from outside waits, held, and nobody can
  open it; the page says that it is being checked. Silent for half an hour: these doors shut, and the page says so before anybody
  drops a file. It works again: all goes on by itself, and what waited is checked within five minutes.
- Your own people (office, tablets) are never stopped by it: while the scanner is silent, their files go in unchecked, as without one.
- New signatures (its list of viruses) come four times a day. For some 15 seconds the scanner loads them; a file that comes then waits.
- A list older than three days is not good enough for files from strangers: the doors shut until a new one is there. The first list
  comes with the program and is weeks old, so the doors open some minutes after the first start. `check.sh` and the page Settings
  say it.
- The scanner has no way to the internet, the database or the stored files. When the machine runs out of memory it ends first, and it
  starts again after five minutes.

      bash update.sh scanner      # try again now (after the machine got more memory, for example)

To keep it off: write `FACTORY_SCANNER=0` into the settings file, then `bash update.sh scanner`.

ClamAV gives signatures only to versions that it still cares for. The version stands in `compose.yml`, with its fingerprint; when
the log of `scanner-signatures` says OUTDATED for weeks, a person puts a newer one there.

## Is all well?
    bash check.sh

It only reads. It says OK or LOOK for each part, the pages, the data (every table against the last update's copy), who used it,
the phones, the virus scanner and the logs: counts and times, never a row or a secret.

## After the machine restarts
Docker starts the database, Redis and the programs again by itself (`restart: unless-stopped`), once Docker runs.

## The secrets
- They live only in the two files named in the settings file: outside the repository, mode 600.
- To change one: edit the file, then `dc up -d`.
- A new cookie secret signs everybody out.
- `FACTORY_SECRETS_MASTER_KEY` locks the secrets the app stores. Never change it, and keep a copy with the backups:
  without it they cannot be opened.
- `POSTGRES_PASSWORD` is set only when the database is first made. Changing it in the file later does not change it in
  the database.
- `FACTORY_APP_DB_PASSWORD` and the password inside `FACTORY_DATABASE_URL` must be the same.

## Backups
Each night `backup.sh` puts a locked (restic, https://restic.net) copy into a repository on this machine: the database,
its roles, the stored files, and the secrets files with the settings file. Then it copies them to each extra repository
(a disk beside the machine, Cloudflare R2). `restore-test.sh` proves that a copy opens. Both scripts sit beside
`compose.yml`; their tops say what they do.

### Set up once
1. Install restic from its release page: 0.17 or newer (the one of Ubuntu 24.04 is too old). Check the file against the release's `SHA256SUMS`, and that file's signature.
2. Make the backup password ON the machine. Never print it:

       (umask 077; openssl rand -base64 33 | tr -d '\n' > /absolute/path/to/secrets/backup-password)

   Then put a copy OFF the machine, in the Owner's password manager (read it on the machine's own screen). Without it no
   backup opens, not even the copies.
3. Add to the settings file:

       FACTORY_BACKUP_REPOSITORY=/absolute/path/to/factory-backups/restic
       FACTORY_BACKUP_PASSWORD_FILE=/absolute/path/to/secrets/backup-password
       # optional, separated by spaces: a disk beside the machine, R2
       FACTORY_BACKUP_COPIES=/Volumes/ExampleDisk/factory-restic s3:https://ACCOUNT.r2.cloudflarestorage.com/example-bucket
       # with an s3: copy: a file (mode 600) with AWS_ACCESS_KEY_ID=… and AWS_SECRET_ACCESS_KEY=… (an R2 token)
       FACTORY_BACKUP_S3_ENV_FILE=/absolute/path/to/secrets/backup-r2.env

4. `./backup.sh /absolute/path/to/compose.env init`. Run it again after you add a copy.
5. Each night: on Linux the EXAMPLE units `systemd/factory-backup.{service,timer}` (22:00 UTC); they ping the uptime
   service only after a night that fully succeeded. On macOS a LaunchAgent at 03:15 (`StartCalendarInterval`,
   `/bin/bash backup.sh SETTINGS`, the log in `backup.log`, a `PATH` that finds docker and restic).

A night keeps 14 daily, 8 weekly and 12 monthly snapshots of each kind. On Sundays it also reads back a tenth of the stored
data (`restic check`), each week the next one. If a copy fails (for example, the disk is not plugged in), the others still run, and the run ends with
exit code 1. Read `backup.log`, or on Linux
`journalctl -u factory-backup`.

The run leaves a small note for the app (`backup/last.json` among its files: when, how big, how many copies went out). Admin ›
Security & health shows it, and the Owner is told by the bell and on Today when no copy was made for 36 hours, none went out of
this machine for 36 hours though one is set up, or the check found damage (it then reads all of them each night until they are good again). A machine whose `backup.sh` is older leaves no note: the page says that it knows of
none. Take the new `backup.sh`; the next night's run leaves the first one.

### Restore test
    ./restore-test.sh /absolute/path/to/compose.env              # the main repository
    ./restore-test.sh /absolute/path/to/compose.env REPOSITORY   # a copy

PASS means all four checks are true:
- The newest dump restored without an error into a throwaway PostgreSQL (no network; removed at the end).
- It holds every migration and every table of the live database.
- The files archive opens.
- The copy's `FACTORY_SECRETS_MASTER_KEY` is the live one.

Run the test after you set up each copy, and once a month.

### Restore a lost machine
`latest` below is right for a LOST machine. When you MOVE to another machine, write down the four snapshot ids of the last
backup (`restic -r REPO snapshots --tag factory`) and use each id in place of `latest`: a later run on either machine would
change what `latest` means. One machine writes to a repository at a time.

`REPO` is the repository you restore from. Every `restic` command below needs
`RESTIC_PASSWORD_FILE=/absolute/path/to/backup-password`.
1. Set up the machine (§ What you need first). Install restic. Put the backup password file back from the password manager.
2. The secrets and the settings file: `restic -r REPO restore latest --host factory-server --tag factory,secrets --target
   /restored`, then move the three files where the settings file names them (mode 600).
3. `dc create` (makes the containers and volumes; starts nothing), then `dc start postgres`. Wait until `dc ps` says
   postgres is healthy. Do not start the rest yet: `migrate` would fill the empty database first.
4. The roles, then the database:

       restic -r REPO dump --host factory-server --tag factory,roles latest /factory-roles.sql \
         | grep -v '^CREATE ROLE postgres;$' | dc exec -T postgres psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres
       restic -r REPO dump --host factory-server --tag factory,database latest /factory.dump \
         | dc exec -T postgres pg_restore -U postgres -d factory --exit-on-error

5. The files:

       restic -r REPO dump --host factory-server --tag factory,files latest /factory-files.tar \
         | docker run --rm -i -v factory-server_factory_files:/files --entrypoint tar postgres:17-alpine -C /files -xf -

6. `dc up -d`. `migrate` finds every migration done. `app-login` gives `factory_app` its password again.

## A rented server
Commerce's `bootstrap.sh` prepares a fresh Debian or Ubuntu server for the factory too (SSH keys only, firewall, security
updates, swap, Docker, restic, cloudflared; ../../commerce/server/README.md § Set up the server). As root:

    SERVER_DIR=/opt/factory-server bash bootstrap.sh ops
    SERVER_DIR=/opt/factory-server bash bootstrap.sh --check

Its own file names keep the word `commerce`; nothing of Commerce is installed. Put this folder at
`/opt/factory-server/repo`, the settings file at `/opt/factory-server/settings.env`, the secrets in
`/opt/factory-server/secrets` (each file mode 600). The factory has a server, secrets, tunnel and backup bucket of its own.

## The address
1. Make a NAMED Cloudflare tunnel for the factory and its DNS name; `cloudflared.example.yml` is the configuration. It
   connects to `127.0.0.1:3200`.
2. Set `FACTORY_WEB_ORIGIN` in the programs' secrets file to that https address, with no slash at the end; `dc up -d`.
3. Add no "cache everything" rule at Cloudflare for this name: private answers say `no-store`, and such a rule ignores it.

The sign-in cookies belong to this one name. Changing it later signs everybody out, tablets are enrolled again, and labels
and papers already printed keep the old address in their QR codes. Print none before the name is final.

## Alarms
`systemd/factory-health-ping.{service,timer}` (EXAMPLE) ping an uptime service every 5 minutes while the public
`/api/ready` answers and the disk is under 80 % full. The service alarms when the pings stop.

## Not here yet
- The first company and the first Owner sign-in: step 2's command is in the factory-api image
  (`node dist/platform/admin/first-company/cli.js`, apps/factory-api CLAUDE.md); how to run it here comes with step 4.
- Mail: off.

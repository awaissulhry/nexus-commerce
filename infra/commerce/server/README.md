# Nexus Commerce on a server of its own

`compose.yml` runs Commerce on one Linux server (Debian 13 or Ubuntu LTS, Docker Engine with the compose plugin) with
Docker Compose: PostgreSQL 17 with pgvector, Redis, the checks before start, the migrations, the API, the worker, the
scheduler and the web. GitHub builds the images (`.github/workflows/images.yml`: `nexus-api` and `nexus-web-home`).
The server only downloads them; it never builds them, and it holds no repository checkout with dev tools and no `.env`.

Until the move day Railway and Neon stay production. Nothing in this folder talks to them, except `compare-db.sh`, which
reads a source database you name, and only with a read-only login.

Files here:

| File | What |
|---|---|
| `compose.yml` | the stack; its top lists every variable |
| `bootstrap.sh` | prepares a fresh Debian or Ubuntu server once (SSH, firewall, updates, Docker, swap, restic, cloudflared); `--check` |
| `initdb/10-roles.sh` | roles and the empty database `nexus_production`, made once on a new volume |
| `env-check.sh` | the one-shot that refuses settings pointing at Railway/Neon (also runs alone) |
| `check-web-image.sh` | refuses a `nexus-web-home` image whose baked API address names Railway |
| `check-db-urls.sql` | lists the `ChannelApp` redirect URIs in the database that still name Railway |
| `compare-db.sh` | Neon vs this database after a restore: counts, migrations, policies, sequences, checksums |
| `backup.sh`, `restore-test.sh` | restic backups (every 2 h + nightly) and the restore test |
| `systemd/*` | EXAMPLE timer and service units for the backups |
| `cloudflared.example.yml` | EXAMPLE tunnel ingress (`app.` → web, `api.` → API, 404 for the rest) |
| `settings.example.env`, `programs.example.env`, `web.example.env`, `db.example.env` | EXAMPLE files: names only |

## Set up the server (bootstrap.sh)
Once, on a fresh Debian 13 (trixie) or Ubuntu 24.04 / 26.04 LTS server (x86_64 or arm64), as root, logged in with
your SSH key. The provider
may put no firewall in front of the server: the script makes `ufw` the firewall.

    scp infra/commerce/server/bootstrap.sh root@server.example.com:
    ssh root@server.example.com
    bash bootstrap.sh ops            # ops = the admin user it makes; pick any name

It refuses to start when `/root/.ssh/authorized_keys` is empty (it switches root login and passwords off, so a key must
work first). It is safe to run again: each step looks first and changes only what is not right yet. The log is
`/var/log/commerce-bootstrap.log`.

What it does:
- `apt full-upgrade`; unattended-upgrades for **security updates only**, with **no automatic reboot** (a reboot stops the
  shop). A pending reboot (Ubuntu's `/run/reboot-required`, or a newer kernel in `/boot` than the one running) is
  logged each morning (`journalctl -t commerce-reboot-pending`) and `--check` warns. Docker,
  cloudflared and restic are updated by hand (a Docker update restarts every container).
- Time zone UTC; NTP on (chrony when installed, else systemd-timesyncd).
- The admin user: root's `authorized_keys` copied (a provider's `command="Please login as…"` option is dropped), groups
  `sudo` and `docker`, sudo without a password (the account has no password; the SSH key is the login). The group
  `docker` is as good as root.
- sshd (`/etc/ssh/sshd_config.d/00-commerce-hardening.conf`): keys only, no root login, no passwords. `sshd -t` checks
  it first (on a refusal the old file comes back and nothing reloads); then a reload, which keeps open sessions open.
- `ufw`: deny incoming, allow outgoing, SSH only (the port sshd uses); enabled. fail2ban guards sshd (5 failures in
  10 minutes: banned for an hour).
- A 4 GB `/swapfile`, `vm.swappiness=10`: a safety net under the memory caps, not for normal use.
- Docker Engine + the compose plugin from Docker's apt repository for the distribution (`linux/debian` or
  `linux/ubuntu`; the key's fingerprint is checked). `daemon.json`:
  json-file logs, 5 × 10 MB per container, and **127.0.0.1 as the default address of a published port**.
- restic (the release binary: its signature and a pinned checksum are checked) and cloudflared (Cloudflare's apt
  repository, key fingerprint checked): **installed only**. The tunnel token and the backup repository are the Owner's
  steps (§ Cloudflare tunnel, § Backups).
- `/opt/commerce-server` (the admin, mode 750) for the settings file, and `/opt/commerce-server/secrets` (the admin,
  mode 700) for the secrets files, each mode 600. The script never writes, reads or prints a secret. Below, wherever
  this README says `/etc/commerce/settings.env` and `/etc/commerce/secrets/…`, use `/opt/commerce-server/settings.env`
  and `/opt/commerce-server/secrets/…`.

**Before you close the root session:** in a new terminal `ssh ops@server.example.com`, then `sudo -v`. Both must work.
Only then log out. A reboot it reports pending is fine now, while nothing runs yet (`sudo reboot`).

Docker writes its own iptables rules, so a port Docker publishes on `0.0.0.0` is open to the internet **whatever ufw
says**. `compose.yml` publishes only on 127.0.0.1 (the tunnel reaches the web and the API there), `daemon.json` makes
127.0.0.1 the default, and `--check` fails when a container port is published on `0.0.0.0` / `[::]` or anything but SSH
listens on a public address.

### The check
    sudo bash bootstrap.sh --check

prints one row per check (PASS / WARN / FAIL) and ends 1 on any FAIL: root login off, passwords off, keys on; the
admin's sudo and keys; ufw on with SSH alone open; the fail2ban jail; security-only updates without automatic reboot
(WARN: a reboot is pending); Docker, the compose plugin, log rotation, the 127.0.0.1 default; **no container port on
0.0.0.0**, no public TCP listener but SSH; swap and swappiness; UTC and NTP; restic ≥ 0.17 and cloudflared (WARN until
the tunnel runs); the folders' owners and modes, and every secrets file at 600 (modes only: no file is opened). Run it
after the set-up, after `dc up -d`, and after any change to the server.

## What you need first
1. The server: 16 GB, Debian 13 or Ubuntu LTS, Docker Engine + compose plugin, SSH by key only, the firewall on with
   SSH alone open (§ Set up the server: `bootstrap.sh` does all of it). The web is reached through the Cloudflare
   tunnel only: no port 80/443 opens.
2. This folder on the server, e.g. a checkout of the repository at `/srv/nexus-commerce` used for these files only (no
   `npm install`).
3. Three secrets files OUTSIDE the repository, mode 600 (`chmod 600`), made on the server: the programs' file
   (`programs.example.env`), the web's (`web.example.env`) and the database's (`db.example.env`). Make every key new with
   `openssl rand -hex 32`, except `NEXUS_CREDENTIAL_ENC_KEY`: base64 of 32 bytes, `openssl rand -base64 32` (a hex
   key decodes to 48 bytes and fails the first time a credential is encrypted or decrypted, not at boot). Never copy
   one from a note, a chat or another machine. Never print one.
4. A settings file outside the repository (`settings.example.env`), e.g. `/etc/commerce/settings.env`. No secret in it.
   Fill in the database locale and the runtime login's name as they are on Neon (rehearsal step 1 reads them):

       select datlocprovider, datcollate, datctype, datlocale from pg_database where datname = current_database();
       select rolname from pg_roles where rolcanlogin and not rolbypassrls;   -- the runtime login

5. The images are public on GHCR; no `docker login` is needed. `nexus-web-home` exists only once the repository
   variables `HOME_NEXT_PUBLIC_API_URL` (the tunnel's https API address), `HOME_NEXT_PUBLIC_WORKSPACES_ENABLED`,
   `HOME_NEXT_PUBLIC_AUTH_ENFORCE` and the secret `HOME_AG_GRID_LICENSE_KEY` are set: until then `images.yml` skips it
   (the run still ends green). Set them, then let the next Deploy API run push both images (§ Update, step 2).

   For a rehearsal without a domain (no tunnel yet), build the web on the server from the same commit as the API image
   and give it the tag compose expects. The build needs a checkout of that commit (the repository root is the context)
   and, on a machine with less than 16 GB, may stop at Node's heap limit:

       git -C /srv/nexus-commerce checkout --detach <sha>
       docker build -f apps/web/Dockerfile \
         --build-arg NEXT_PUBLIC_API_URL=http://api:8080 \
         --build-arg NEXT_PUBLIC_WORKSPACES_ENABLED=1 \
         --build-arg NEXUS_API_PROXY_TARGET=http://api:8080 \
         -t ghcr.io/OWNER/nexus-web-home:<sha> /srv/nexus-commerce
       ./check-web-image.sh ghcr.io/OWNER/nexus-web-home:<sha> http://api:8080

   `COMMERCE_IMAGE_TAG` = that `<sha>`. With a local web image `dc pull` fails on `web`: pull the API image alone
   (`dc pull api`), never `dc pull` the whole stack until GHCR holds the web image too. Such an image is for the
   rehearsal only; the move day uses the GHCR one.

Below, `dc` stands for:

    docker compose --env-file /etc/commerce/settings.env -f /srv/nexus-commerce/infra/commerce/server/compose.yml

## Start
    dc up -d
    dc ps

PostgreSQL and Redis start first. Then four one-shots run in order and stop ("exited (0)" is right):
`env-check` → `db-guard` → `migrate` → `app-login`. Then the API, and the web once the API is healthy. `api` and `web`
should say "healthy". A plain `up -d` never starts `worker` and `scheduler`: they are in the profile `background`, and
only the move day sets `COMPOSE_PROFILES=background` in the settings file, after Railway's worker and scheduler are
stopped. Never two schedulers on two Redis instances: every cron would run twice.

- `env-check` REFUSED: it names the variable (never the value). Fix the secrets file, `dc up -d` again.
- `db-guard` REFUSED: the database is empty. That is right on a new volume: restore a dump first (§ Restore). Never
  get past it by migrating: the migration history does not replay from zero.

The web answers on `http://127.0.0.1:3100`, the API on `http://127.0.0.1:8180`, on this machine only (for the tunnel).
Logs: `dc logs api` (also `web`, `worker`, `scheduler`, `migrate`, `env-check`); each container keeps 5 × 10 MB.

Check the settings alone, without starting anything: `dc run --rm --no-deps env-check`.

## Stop
    dc stop      # everything stops; nothing is deleted
    dc down      # the containers go; the database, Redis and the exports stay

Never `dc down -v` on a live server: it deletes the database, Redis and every export. (The rehearsal's tear-down is the
one exception, once, while the volumes hold only the rehearsal.)

## Update to a new release
A merge to `main` that touches the app or this folder deploys by itself: `.github/workflows/release.yml` builds and
pushes `nexus-api:<sha>` and `nexus-web-home:<sha>`, then starts `deploy/deploy.sh deploy <sha>` on the server over SSH
(a key whose forced command is `deploy/deploy-entry.sh`; it accepts only `deploy <sha>`). The script, in order: pull
both images while the old version serves → `check-web-image.sh` → copy this folder from the release into `repo/` →
backup when the release adds migrations → `env-check`, `db-guard`, `migrate`, `app-login` → api (ready with the new
build) → web → worker + scheduler (exactly one each) → the public address → keep the last 5 releases' images. A failure
before the API switch changes nothing that runs; after it, the previous tag comes back by itself and the run goes red.
Every deploy writes one line to `deploy/history.log`; `journalctl -u 'commerce-deploy@*'` has the full log.

By hand, on the server: `deploy/deploy.sh deploy <sha>` (a `main` commit newer than the live one), or
`deploy/deploy.sh rollback <sha>` (an older one, without migrations; refused when production holds a migration that
commit does not have: then restore a backup). Going back is safe only over additive migrations.

### Install once
1. `sudo mkdir -p /opt/commerce-server/deploy && sudo chown ops: /opt/commerce-server/deploy`; copy
   `deploy/deploy.sh` and `deploy/deploy-entry.sh` there (`chmod 755`).
2. `sudo cp systemd/commerce-deploy@.service /etc/systemd/system/ && sudo systemctl daemon-reload`.
3. `settings.env`: `COMMERCE_PUBLIC_API_URL=https://api.<domain>` (not secret; the server only).
4. A new key pair for GitHub only. In `~ops/.ssh/authorized_keys`:
   `restrict,command="/opt/commerce-server/deploy/deploy-entry.sh" ssh-ed25519 AAAA… github-release`.
5. GitHub environment `production` (main only): secrets `DEPLOY_HOST`, `DEPLOY_SSH_KEY` (the private key),
   `DEPLOY_KNOWN_HOSTS` (`ssh-keyscan` of the server). Repository variables `HOME_NEXT_PUBLIC_*` = the values the web
   is built with, `EBAY_CLIENT_ID` / `EBAY_RUNAME` = the server's.

## After the server restarts
Docker starts everything again by itself (`restart: unless-stopped`), in the same order. cloudflared and the backup
timers are systemd units and start by themselves too.

## The secrets
- They live only in the three files named in the settings file: outside the repository, mode 600.
- To change one: edit the file, then `dc up -d`.
- `NEXUS_CREDENTIAL_ENC_KEY` decrypts the channel tokens stored in the database. Never change it on a live server, and
  keep it with the backups (the nightly `secrets` snapshot holds it): a database copy without it cannot use a channel.
- `POSTGRES_PASSWORD` is set only when the volume is first made. `COMMERCE_OWNER_DB_PASSWORD` and
  `COMMERCE_APP_DB_PASSWORD` are set again by `app-login` at every start; the runtime password must also be the one in
  both `DATABASE_URL`s (programs and web).
- The programs' file never holds `MIGRATION_DATABASE_URL`: `migrate` builds the owner's URL from the database file.

## The database: roles and restore
`initdb/10-roles.sh` runs once, on a new volume, and makes: `nexus_owner` (LOGIN, NOSUPERUSER, **BYPASSRLS**: the
definer functions read 0 rows without it, with no error), `nexus_workspace_runtime`, the three `nexus_ebay_quarantine_*`
roles, placeholder roles for Neon's own names (`neondb_owner neon_superuser neon_service token_roles`), the runtime login (no password; `app-login` sets it),
and the empty database `nexus_production` with Neon's locale. The superuser `postgres` is for admin only.

### Restore (from Neon on the rehearsal and the move day, or from a backup)
1. `dc up -d postgres` on a new volume (initdb makes the roles and the empty database). Nothing else yet.
2. The dump, from Neon's DIRECT host with a read-only login that has BYPASSRLS, made in the pgvector container so the
   tools match the server's major version. The URL sits in a mode-600 file and reaches the container through the
   environment only (never on a command line); the dump folder is root-only:

       install -d -m 700 /var/lib/commerce-move
       SRC=$(cat /path/to/source-url-file) docker run --rm -e SRC -v /var/lib/commerce-move:/move \
         --entrypoint sh pgvector/pgvector:0.8.2-pg17-bookworm -c 'pg_dump "$SRC" -Fc -f /move/neon.dump'

3. Restore as `nexus_owner` over the stack's own network, keeping the grants (never `--no-privileges`: it drops every
   grant the row-level security needs), then `ANALYZE`:

       docker run --rm --network commerce-server_data --env-file /etc/commerce/secrets/db.env \
         -v /var/lib/commerce-move:/move --entrypoint bash pgvector/pgvector:0.8.2-pg17-bookworm -c '
       set -euo pipefail; export PGPASSWORD="$COMMERCE_OWNER_DB_PASSWORD"
       pg_restore -l /move/neon.dump | grep -v -e "COMMENT - EXTENSION vector" \
         -e "DEFAULT ACL public DEFAULT PRIVILEGES FOR .* cloud_admin" > /move/restore.list
       pg_restore --no-owner --section=pre-data -L /move/restore.list -f - /move/neon.dump \
         | grep -v "SET (pg_attver=" \
         | psql -X -q -h postgres -U nexus_owner -d nexus_production -v ON_ERROR_STOP=1 >/dev/null
       pg_restore -h postgres -U nexus_owner -d nexus_production --no-owner --exit-on-error -j 4 \
         --section=data --section=post-data -L /move/restore.list /move/neon.dump'
       dc exec -T postgres psql -U postgres -d nexus_production -c 'ANALYZE'

   Three Neon-only things are left out (rehearsal 2026-12-13: 9.3 GB, dump 3 min, restore 2.5 min):
   - `COMMENT ON EXTENSION vector`: pgvector is not a trusted extension, so initdb made it as `postgres`, and only its
     owner may comment on it; everything else restores as `nexus_owner`.
   - `ALTER TABLE ... ALTER COLUMN ... SET (pg_attver=...)` (143 lines): a column option only Neon's PostgreSQL knows;
     plain PostgreSQL stops with `unrecognized parameter "pg_attver"`. It holds no data. This is why the pre-data part
     goes through `psql` and a filter; data and indexes then restore in parallel.
   - `ALTER DEFAULT PRIVILEGES FOR ROLE cloud_admin`: Neon's platform admin; the role does not exist here.

   An error naming a missing role: add it to `COMMERCE_DB_PLACEHOLDER_ROLES` (names split by SPACES, not commas),
   start again from a new volume. Delete
   `/var/lib/commerce-move` once the copy is checked (it holds every row, unlocked).
4. `./compare-db.sh SETTINGS /path/to/source-url-file` (exit 0 = the same; while Neon is still live, the tables that
   moved after the dump differ, as expected) and `check-db-urls.sql` (§ Move day).
5. `dc up -d`: `migrate` must say that nothing is pending.

From a backup instead of Neon: § Backups › Restore a lost server.

## Rehearsal (no worker, no scheduler, no channel credential)
- Settings: `COMMERCE_MODE=rehearsal`, `COMPOSE_PROFILES` empty. env-check then refuses any `AMAZON_*`, `EBAY_*`,
  `SHOPIFY_*`, `ETSY_*`, `WOOCOMMERCE_*`, `GOOGLE_ADS_*`, `META_*`, `NEXUS_SENDCLOUD_*`, `NEXUS_AMS_*`, `AWS_*`,
  `RESEND_API_KEY`, `NEXUS_KMS_KEY_ID` name, and the background profile.
- The programs' file gets a NEW `NEXUS_CREDENTIAL_ENC_KEY`: the copied database's channel tokens cannot be decrypted, so
  nothing can reach a channel.
- Restore as above, time the dump and the restore, `compare-db.sh`, `dc up -d`, then through Cloudflare Access: sign in,
  a live page stays live 10 minutes, the upload and time limits below, the logged client IP. `docker stats` for 24 h.
- Tear-down once, while the volumes hold only the rehearsal: `dc down -v`. The move day restores into new volumes.

## Cloudflare tunnel and limits
cloudflared runs as a systemd service on the server (not in this stack, so it survives a `dc down`). Install the
release package from Cloudflare (check its checksum), then either `cloudflared service install <tunnel token>` (ingress
set in the dashboard, as in `cloudflared.example.yml`) or a config file at `/etc/cloudflared/config.yml` from the
example. `systemctl status cloudflared`; it starts at boot.

- Ingress: `app.<domain>` → `http://127.0.0.1:3100`, `api.<domain>` → `http://127.0.0.1:8180`, everything else 404.
- During the rehearsal both hostnames sit behind a Cloudflare Access policy (the Owner's e-mail only).
- Cache bypass on both hostnames; Bot Fight Mode off and a WAF skip rule for `/webhooks/*`, `/api/cx/callback/*` and
  `/mcp`, or channel POSTs get a challenge they cannot answer.
- **100 MB**: Cloudflare refuses a request body over 100 MB (free and Pro plans). The app allows 512 MB proxied uploads
  (the Content Hub ZIP); through the tunnel the limit is 100 MB. Test 90 MB (passes) and 110 MB (fails cleanly).
- **100 s**: Cloudflare ends a request that has had no answer byte for 100 seconds (error 524). The Amazon media ZIP may
  wait ~90 s for its first byte: time the slowest export in the rehearsal. Live updates (SSE) ping every ≤ 25 s: fine.
- The client IP: the API trusts one proxy hop today (`trustProxy: 1`); behind cloudflared check the logged IP is the
  real one (a separate code change makes it a setting).

## Backups
`backup.sh` puts locked (restic, https://restic.net, 0.17 or newer) copies into a repository on this server, and copies
them on. Two modes:
- every 2 hours: the database (`pg_dump -Fc -Z0`) and its roles; to the main repository and `COMMERCE_BACKUP_COPIES`;
- nightly (`backup.sh SETTINGS nightly`): also the exports volume and the secrets files (with
  `COMMERCE_BACKUP_EXTRA_FILES`) with the settings file, tagged
  `nightly`; old snapshots thinned (12 two-hourly, 14 daily, 8 weekly, 12 monthly) and pruned; then the nightly snapshots
  alone to `COMMERCE_BACKUP_NIGHTLY_COPIES` (Cloudflare R2: 7 daily, 4 weekly, 6 monthly; the free 10 GB is shared with
  the factory, so check the bucket's size after a week); Sundays `restic check` reads back a tenth of the data.
A failed copy does not stop the others; the run ends 1. A good run fetches `COMMERCE_BACKUP_HEARTBEAT_URL`, so an
uptime check alarms when backups stop.

### Alarms
Two free uptime checks (for example healthchecks.io), each alarming when its pings stop:
- **backups**: `COMMERCE_BACKUP_HEARTBEAT_URL`; period 1 day, grace 3 hours (the nightly run pings after a good run;
  the every-2-hours runs ping too);
- **health**: `systemd/commerce-health-ping.{service,timer}` pings every 5 minutes while `/api/health/ready` says
  healthy; period 5 minutes, grace 10 minutes. It goes through the public address, so a stopped tunnel alarms too.

### Set up once
1. Install restic from its release page (check `SHA256SUMS` and its signature).
2. Make the backup password ON the server, then put a copy in the Owner's password manager. Without it no backup opens:

       (umask 077; openssl rand -base64 33 | tr -d '\n' > /etc/commerce/secrets/backup-password)

3. The R2 token (scoped to the one bucket) in a mode-600 file: `AWS_ACCESS_KEY_ID=…` and `AWS_SECRET_ACCESS_KEY=…`.
4. Fill the backup lines of the settings file, then `./backup.sh /etc/commerce/settings.env init`. Run it, and every
   later `backup.sh`, `restore-test.sh` and `restic` command on the main repository, as the admin user (`ops`), never
   as root or with `sudo`: the repository (and the folder above it, where the lock file goes), the password file and
   the secrets files belong to that user, and a root run would leave root-owned files in the repository.
5. The timers: copy `systemd/*` to `/etc/systemd/system/`, put in the real paths and the admin user (`User=`/`Group=`,
   `ops` in the examples), then
   `systemctl daemon-reload && systemctl enable --now commerce-backup.timer commerce-backup-nightly.timer`.
   `systemctl list-timers commerce-*` shows the next runs; `journalctl -u commerce-backup` the logs.

### Restore test
    ./restore-test.sh /etc/commerce/settings.env                 # the main repository
    ./restore-test.sh /etc/commerce/settings.env REPOSITORY      # a copy (e.g. the R2 one)
    ./restore-test.sh SETTINGS REPOSITORY --no-live              # on another machine, without the stack

PASS means: the newest dump restored without an error into a throwaway PostgreSQL (no network, removed at the end); it
holds every migration, every table and as many row-level-security policies as the live database; `nexus_owner` keeps
BYPASSRLS; the exports archive opens; the secrets snapshot holds the files and the live `NEXUS_CREDENTIAL_ENC_KEY`.

Run it after each copy is set up and once a month on ANOTHER machine from the R2 copy (`--no-live`). There the settings
file needs `COMMERCE_BACKUP_PASSWORD_FILE`, `COMMERCE_BACKUP_S3_ENV_FILE`, the database locale lines, and the three
secrets-file paths exactly as the server names them (the snapshot stores those paths).

### Restore a lost server
`REPO` is the repository you restore from; every `restic` command needs `RESTIC_PASSWORD_FILE`.
1. Set up the server (§ What you need first). Install restic. Put the backup password file back from the password manager.
2. The secrets and the settings file: `restic -r REPO restore latest --host commerce-server --tag commerce,secrets
   --target /restored`, then move the four files where the settings file names them (mode 600).
3. `dc up -d postgres` (a new volume: initdb makes the roles and the empty database). Nothing else yet.
4. The database (as `postgres`, owners kept; the roles are already there):

       restic -r REPO dump --host commerce-server --tag commerce,database latest /commerce.dump \
         | dc exec -T postgres pg_restore -U postgres -d nexus_production --exit-on-error
       dc exec -T postgres psql -U postgres -d nexus_production -c 'ANALYZE'

5. The exports:

       restic -r REPO dump --host commerce-server --tag commerce,exports latest /commerce-exports.tar \
         | docker run --rm -i -v commerce-server_exports:/files --entrypoint tar pgvector/pgvector:0.8.2-pg17-bookworm -C /files -xf -

6. `dc up -d`. `migrate` finds every migration done; `app-login` sets the passwords again.

## Move day
The order is in the move plan; the parts that touch this folder:
1. `check-db-urls.sql` after the restore: every `ChannelApp` redirect URI it lists is changed with the channel's console.

       dc exec -T postgres psql -X -U postgres -d nexus_production -f - < check-db-urls.sql

2. The live programs' file: the Railway API service's variables exported straight into a mode-600 file (never printed),
   addresses rewritten to the new hostnames, `DATABASE_URL` to `postgres`, every `RAILWAY_*`, `PUBLIC_API_URL`,
   `MIGRATION_DATABASE_URL` and `DIRECT_DATABASE_URL` dropped. `COMMERCE_MODE=live`, then `dc run --rm --no-deps
   env-check` must end 0 before anything starts with it.
3. `COMPOSE_PROFILES=background` only after the API and web are up at home and Railway's worker and scheduler are
   stopped; the scheduler last.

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
2. Put it in `FACTORY_IMAGE_TAG` of the settings file.
3. `dc pull`, then `dc up -d`.

`migrate` runs the new migrations first, then the programs start again on the new images. Going back to the old tag
works only when the new build added no migration: a migration does not undo itself.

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

## Not here yet
- The tunnel and the https address (step 5). It will connect to `127.0.0.1:3200`.
- Backups (step 6). Until then the database and the files live only in Docker's volumes on this machine.
- The first company and the first Owner sign-in: step 2's command is in the factory-api image
  (`node dist/platform/admin/first-company/cli.js`, apps/factory-api CLAUDE.md); how to run it here comes with step 4.
- Mail: off.

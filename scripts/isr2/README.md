# scripts/isr2 — the ISR v2 local stack (build only; dropped before the final PR)

One local stack for every ISR v2 builder (Inbound · Stock · Replenishment). Nothing here reads a `.env`, starts the
worker or the scheduler, or reaches a host outside this Mac. Spec: `docs/fulfillment-redesign/isr-v2/plan-notes/P3-process.md` §3.

| Part | Where |
|---|---|
| Postgres 17 (`nexus-isr2-pg`) | 127.0.0.1:55460 — `nexus_isr2_test` (the app), `nexus_isr2_unit_test` (API unit tests) |
| Redis (`nexus-isr2-redis`) | 127.0.0.1:6460 |
| API (HTTP only, auto-PO off) | :8096, run from the integration worktree `~/nexus-worktrees/isr-v2` (`ISR2_API_TREE`) |
| web `next dev` | :3210 lead/Owner · :3211 Inbound · :3212 Stock · :3213 Replenishment (at most 3 next dev on the Mac, 3200–3216) |
| state (mode 700) | `~/nexus-archive/isr-v2/stack/`: `enc.key`, `smoke.json` (sign-in), `isr2-seed.json` (counts), logs, locks |

```sh
ISR2=~/nexus-worktrees/isr-v2/scripts/isr2/stack.sh
$ISR2 up && $ISR2 db && $ISR2 api-start                 # first time (lead)
$ISR2 web-start 3212 ~/nexus-worktrees/isr2-<task>      # your screen, your port
$ISR2 reseed stock                                      # before every board comparison: only your page's rows
$ISR2 e2e --tree ~/nexus-worktrees/isr2-<task> --page stock -c smoke/stock.config.ts
$ISR2 prove --base http://localhost:3212                # P1–P6; paste the readings into the LEDGER
$ISR2 status | $ISR2 web-stop 3212                      # lead only: reseed base · reset · api-stop · down
```

Sign in at `http://localhost:<port>/login` with `email` / `password` from `stack/smoke.json` (never commit them).
Business `nexus_legacy_workspace`: `/w/nexus_legacy_workspace/fulfillment/{inbound,stock,replenishment}`.

- **Seeds** (`seed-<part>.mts`, shared helpers `lib.mts`): one transaction each, idempotent (purge own rows by id prefix,
  then insert). `base` `isr2_b_` (51 products + parents + photos, 4 warehouses incl. receive-only `IT-RCV-E2E`, IT-MAIN
  bins, FBA read rows, 11 suppliers, 4 connections WITHOUT credentials) · `inbound` `isr2_in_` · `stock` `isr2_st_`
  (owns every own-warehouse level) · `replenishment` `isr2_re_` (runs last: picks sales speeds from the stock it reads).
- **Counts**: each seed writes its part of `isr2-seed.json` (`counts`, `rows`, `extra` ids). Specs and `prove` read
  them; never pin a number.
- **Locks**: `base.lock` (shared for page work, exclusive for `db` / `reseed base` / `reset`) and `e2e-<page>.lock`
  (exclusive for that page's e2e run). Inbound specs receive into `IT-RCV-E2E` only.
- **Times are UTC**; the board clock is Mon 14 Dec 2026 10:42 Rome, moved by whole days to today.
- After `reset` the app login gets a new password: restart every `next dev`.

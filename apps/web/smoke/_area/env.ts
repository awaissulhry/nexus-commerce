/**
 * ISR v2 harness — where an Inbound / Stock / Replenishment run points, read from the environment only (never a .env).
 *
 *   ISR2_BASE_URL      the lane's own `next dev`: http://localhost:3210 … :3216 (S 3210, I 3211, K 3212, R 3213, F 3214).
 *                      Anything else is refused: the web app falls back to the PRODUCTION API without
 *                      NEXT_PUBLIC_API_URL, so these suites only ever drive the local ISR v2 stack (API :8096).
 *   ISR2_E2E_LOCK_HELD set by `scripts/isr2/stack.sh e2e --tree <tree> --page <page>`, which holds that page's lock;
 *                      a run without it is refused (two lanes writing one page's rows at once would race).
 *   ISR2_SEED_JSON     isr2-seed.json (the seeds' counts and ids; read counts from it, never pin a number)
 *   ISR2_SMOKE_JSON    smoke.json (the owner's sign-in and the nonce, from scripts/ci/seed-smoke.mts)
 *   ISR2_ADMIN_DB_URL  the stack's admin database (default postgresql://postgres@127.0.0.1:55460/nexus_isr2_test); used
 *                      once, to make the no-permission profile. Loopback and a "test" database name, or refused.
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

export const ISR2_PORTS = [3210, 3211, 3212, 3213, 3214, 3215, 3216] as const
export const WORKSPACE = 'nexus_legacy_workspace'
export type IsrPage = 'inbound' | 'stock' | 'replenishment'
export const ISR_PAGES: readonly IsrPage[] = ['inbound', 'stock', 'replenishment']

export function isr2BaseUrl(): string {
  const raw = process.env.ISR2_BASE_URL ?? 'http://localhost:3210'
  const url = new URL(raw)
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error(`ISR v2 specs run only against localhost, not ${url.hostname}`)
  if (!ISR2_PORTS.includes(Number(url.port) as (typeof ISR2_PORTS)[number])) {
    throw new Error(`ISR2_BASE_URL must be a lane port ${ISR2_PORTS[0]}–${ISR2_PORTS.at(-1)}, not "${url.port || '(none)'}"`)
  }
  return url.origin
}

export const stackDir = () => process.env.ISR2_STACK_DIR ?? join(homedir(), 'nexus-archive', 'isr-v2', 'stack')
export const seedJsonPath = () => process.env.ISR2_SEED_JSON ?? join(stackDir(), 'isr2-seed.json')
export const smokeJsonPath = () => process.env.ISR2_SMOKE_JSON ?? join(stackDir(), 'smoke.json')

/** The page whose lock this run holds ("inbound:<pid>" → inbound); null outside `stack.sh e2e`. */
export function lockedPage(): string | null {
  const held = process.env.ISR2_E2E_LOCK_HELD ?? ''
  const page = held.split(':')[0]
  return page || null
}

/** One saved session per profile and per port, so two lanes never share a cookie jar. */
export function storageStatePath(profile: 'owner' | 'no-permission', base = isr2BaseUrl()): string {
  return join(tmpdir(), `nexus-isr2-${profile}-${new URL(base).port}.json`)
}

export interface Isr2Seed {
  workspace: string
  /** The boards' clock ("10:42 in Rome") the seeds were written for. */
  boardNow: string
  base: { counts: Record<string, number> } & Record<string, unknown>
  inbound?: { counts?: Record<string, unknown> } & Record<string, unknown>
  stock?: { counts?: Record<string, unknown> } & Record<string, unknown>
  replenishment?: { counts?: Record<string, unknown> } & Record<string, unknown>
}

export function isr2Seed(): Isr2Seed {
  const path = seedJsonPath()
  if (!existsSync(path)) throw new Error(`${path} is missing: run scripts/isr2/stack.sh reseed <page> first`)
  return JSON.parse(readFileSync(path, 'utf8')) as Isr2Seed
}

/** A count the page's seed wrote ("allLive", "reservations", …); throws when the seed did not write it. */
export function seedCount(page: IsrPage, key: string): number {
  const block = isr2Seed()[page] as Record<string, unknown> | undefined
  const counts = (block?.counts ?? block) as Record<string, unknown> | undefined
  const value = counts?.[key]
  if (typeof value !== 'number') throw new Error(`isr2-seed.json has no ${page} count "${key}": reseed ${page}, or ask its lane`)
  return value
}

/** The stack's admin URL, checked the way scripts/ci/sheet-fixture-target.mjs checks it. */
export function adminDatabaseUrl(): string {
  const raw = process.env.ISR2_ADMIN_DB_URL ?? 'postgresql://postgres@127.0.0.1:55460/nexus_isr2_test'
  const url = new URL(raw)
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const database = decodeURIComponent(url.pathname.slice(1))
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '::1'].includes(host) || !/^[A-Za-z0-9_-]*test[A-Za-z0-9_-]*$/.test(database)) {
    throw new Error('The no-permission profile is made only on a loopback database whose name contains "test"')
  }
  return raw
}

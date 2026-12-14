/**
 * Outbound v2 harness — where the run points, read from the environment only (never a .env file).
 *
 *   OUTBOUND_BASE_URL  the builder's own `next dev`: http://localhost:3200 … :3206 (A 3200, B 3201, C 3202). Anything else
 *                      is refused: the web app falls back to the PRODUCTION API without NEXT_PUBLIC_API_URL, so this suite
 *                      only ever drives the local Outbound v2 stack.
 *   OV2_STACK_DIR      the stack's state folder (default ~/nexus-archive/outbound-v2/stack): smoke.json (the owner's
 *                      sign-in, from scripts/ci/seed-smoke.mts) and ov2-seed.json (the Outbound seed's counts).
 *   OV2_ADMIN_DB_URL   the stack's admin database (default postgresql://postgres@127.0.0.1:55450/nexus_ov2_test); used
 *                      once, to make the no-permission profile. Loopback and a "test" database name, or refused.
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

export const OUTBOUND_PORTS = [3200, 3201, 3202, 3203, 3204, 3205, 3206] as const
export const WORKSPACE = 'nexus_legacy_workspace'

export function outboundBaseUrl(): string {
  const raw = process.env.OUTBOUND_BASE_URL ?? 'http://localhost:3202'
  const url = new URL(raw)
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error(`Outbound specs run only against localhost, not ${url.hostname}`)
  if (!OUTBOUND_PORTS.includes(Number(url.port) as (typeof OUTBOUND_PORTS)[number])) {
    throw new Error(`OUTBOUND_BASE_URL must be a builder port ${OUTBOUND_PORTS[0]}–${OUTBOUND_PORTS.at(-1)}, not "${url.port || '(none)'}"`)
  }
  return url.origin
}

export const stackDir = () => process.env.OV2_STACK_DIR ?? join(homedir(), 'nexus-archive', 'outbound-v2', 'stack')

/** One saved session per profile and per port, so two builders never share a cookie jar. */
export function storageStatePath(profile: 'owner' | 'no-permission', base = outboundBaseUrl()): string {
  return join(tmpdir(), `nexus-ov2-${profile}-${new URL(base).port}.json`)
}

export interface Ov2Seed {
  workspace: string
  shiftMs: number
  scenario: string
  counts: { orders: number; products: number; connectionsWithCredentials: number } & Record<string, unknown>
}

export function ov2Seed(): Ov2Seed {
  const path = join(stackDir(), 'ov2-seed.json')
  if (!existsSync(path)) throw new Error(`${path} is missing: run stack.sh db (or reseed) first`)
  return JSON.parse(readFileSync(path, 'utf8')) as Ov2Seed
}

/** The stack's admin URL, checked the way scripts/ci/sheet-fixture-target.mjs checks it. */
export function adminDatabaseUrl(): string {
  const raw = process.env.OV2_ADMIN_DB_URL ?? 'postgresql://postgres@127.0.0.1:55450/nexus_ov2_test'
  const url = new URL(raw)
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const database = decodeURIComponent(url.pathname.slice(1))
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '::1'].includes(host) || !/^[A-Za-z0-9_-]*test[A-Za-z0-9_-]*$/.test(database)) {
    throw new Error('The no-permission profile is made only on a loopback database whose name contains "test"')
  }
  return raw
}

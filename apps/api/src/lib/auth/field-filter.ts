/**
 * Phase S2 (RBAC engine) — the one field-level financial filter.
 *
 * Runs as a `preSerialization` hook so it sees the raw response OBJECT
 * before Fastify serializes it: restricted money fields are left out for
 * callers who lack the matching `financials.*` permission, so they never
 * reach the wire (master prompt §3.3). Because it recurses, it also strips
 * money smuggled inside JSON blobs (AuditLog.before/after, amazonMetadata,
 * PO snapshots) — the bypass channels S0 flagged.
 *
 * It works on a COPY (25 December 2026): deleting inside the answer itself
 * changed what a cache keeps for the next person, and threw on a frozen table
 * (the A+ editor stayed grey for everybody without the money right).
 *
 * What is money: RESTRICTED_FIELDS (financial-fields.ts, by name) and
 * answer-money.ts (a general name at one address, a field named in a value,
 * a sentence of ours that names a cost).
 *
 * Gated to enforce mode: in shadow it is a no-op, so deploying it can't
 * strip fields from the still-unauthenticated app. SSE payloads bypass
 * serialization; export writers and finished text (JSON.stringify, CSV, PDF)
 * bypass the hook — they must call moneyFilteredFor() themselves.
 */

import type { FastifyRequest } from 'fastify'
import { moneyAt, valueIsMoney, withoutCosts } from './answer-money.js'
import { RESTRICTED_FIELDS } from './financial-fields.js'
import type { ResolvedPermissions } from './rbac.js'
import { FIELDS } from '@nexus/shared/permissions'

/** Deeper than any answer. What is deeper was not looked at, so it is not handed out. */
const MAX_DEPTH = 100

/** Money keys of one route: the permission that reveals each. A list: all of them (a share of two numbers gives the other one away); an empty one is no right at all, so nobody. */
export type MoneyKeys = Readonly<Record<string, string | readonly [string, ...string[]]>>
const hasRight = (perms: Set<string>, gate: MoneyKeys[string]): boolean => (typeof gate === 'string' ? perms.has(gate) : gate.length > 0 && gate.every((g) => perms.has(g)))

/** Leave out the restricted financial fields the caller can't see. Owners and `financials.view` holders see everything. */
export function filterFinancialPayload(payload: unknown, resolved: ResolvedPermissions, address?: string): unknown {
  return financialPayloadCopy(payload, resolved, address === undefined ? undefined : moneyAt(address))
}

/**
 * The strip, on a copy: the payload itself is never changed. The approval gate stores the raw preview (each reader is
 * filtered when the row is read) and hands the caller a filtered one.
 *
 * Decimal, Date and everything else that writes itself (toJSON) is returned as it is, so a copy serializes exactly like the
 * original. `extra` names money keys that the shared registry does not (an agent tool's `revenue`, a general name of one address).
 */
export function financialPayloadCopy<T>(
  payload: T,
  resolved: ResolvedPermissions,
  extra?: MoneyKeys,
): T {
  if (resolved.isOwner || resolved.permissions.has(FIELDS.financialsView)) return payload
  return copyWalk(payload, resolved.permissions, extra, 0) as T
}

const own = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key)

/** May this person not see what stands under this key? */
function hidden(key: string, perms: Set<string>, extra: MoneyKeys | undefined): boolean {
  // Own keys only: a payload key named `constructor` must not match Object.prototype.
  const gate = own(RESTRICTED_FIELDS, key)
    ? RESTRICTED_FIELDS[key]
    : extra && own(extra, key)
      ? extra[key]
      : undefined
  return !!gate && !hasRight(perms, gate)
}

function copyWalk(
  value: unknown,
  perms: Set<string>,
  extra: MoneyKeys | undefined,
  depth: number,
): unknown {
  if (typeof value === 'string') return perms.has(FIELDS.financialsCostsView) ? value : withoutCosts(value)
  if (value == null || typeof value !== 'object') return value
  if (depth > MAX_DEPTH) return undefined
  if (Array.isArray(value)) return value.map((item) => copyWalk(item, perms, extra, depth + 1))
  if (typeof (value as { toJSON?: unknown }).toJSON === 'function' || ArrayBuffer.isView(value)) return value
  const out: Record<string, unknown> = {}
  const named = valueIsMoney(value as Record<string, unknown>, extra)
  const kept = named && !hasRight(perms, named.right) ? named.holds : null
  for (const [key, item] of Object.entries(value)) {
    if (hidden(key, perms, extra) || kept?.(key)) continue
    out[key] = copyWalk(item, perms, extra, depth + 1)
  }
  return out
}

const NO_PERMS: ResolvedPermissions = { isOwner: false, permissions: new Set() }

const filtering = () => process.env.NEXUS_RBAC_MODE === 'enforce' || process.env.NEXUS_WORKSPACES_ENABLED === '1'

/**
 * The same strip for one route plugin whose answers carry money under a key the shared registry does not name
 * (`extra`: key → the permission that reveals it). For the ads areas, which keep their own lists; every other area stands in
 * answer-money.ts. Registered on the plugin, it runs after the global hook.
 */
export function financialFilterHookWith(extra: MoneyKeys) {
  return async (req: FastifyRequest, _reply: unknown, payload: unknown): Promise<unknown> =>
    filtering() ? financialPayloadCopy(payload, req.__rbacResolved ?? NO_PERMS, extra) : payload
}

/**
 * Which keys were taken out of the answers this caller got, by the same rule as {@link financialFilterHookWith}; null: none.
 * For a save that sends back what it read (keep-hidden.ts).
 */
export function hiddenKeys(req: FastifyRequest, extra?: MoneyKeys): ((key: string) => boolean) | null {
  const who = req.__rbacResolved ?? NO_PERMS
  if (!filtering() || who.isOwner || who.permissions.has(FIELDS.financialsView)) return null
  return (key) => hidden(key, who.permissions, extra)
}

/** preSerialization hook — enforce-mode field stripping. */
export async function financialFilterHook(
  req: FastifyRequest,
  _reply: unknown,
  payload: unknown,
): Promise<unknown> {
  return moneyFilteredFor(req, payload)
}

/** What the hook does, for an answer that becomes finished text (a file) before the hook could see it. */
export function moneyFilteredFor(req: FastifyRequest, payload: unknown): unknown {
  if (!filtering()) return payload
  // Reuse the perms the RBAC gate already resolved this request; absent
  // (no session / PUBLIC route) → no financial perms → strip everything.
  return filterFinancialPayload(payload, req.__rbacResolved ?? NO_PERMS, req.routeOptions?.url ?? req.url)
}

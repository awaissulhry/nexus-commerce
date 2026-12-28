/**
 * ISR v2 RP-2 — reorder settings: the one store per product is ReplenishmentRule (board R17, UI-2).
 *
 *   - read one product's settings, or a page of them;
 *   - save one product (PUT) or many (bulk PUT, each row on its own: a stale row never blocks the others);
 *   - stale check without a migration (RULINGS L5): the token is the rule's `updatedAt` as the screen read it, null for
 *     "no rule yet". A save whose token is not the stored one answers STALE_RULE with what is stored now;
 *   - one audit row per saved product, naming the signed-in person and the fields that changed;
 *   - `safetyStockDays` is not editable (Owner N4; the column stays) — sending it is refused like any unknown field.
 *
 * "Use as reorder qty" on Insights (R19) saves through `saveRule` with source 'insights-eoq'.
 * Nothing here calls a marketplace, writes stock or switches auto-PO on.
 */
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { auditLogService } from '../audit-log.service.js'

export const RULE_FIELDS = [
  'minStock', 'reorderPoint', 'reorderQuantity', 'preferredSupplierId',
  'isManufactured', 'isActive', 'autoTriggerEnabled', 'notes',
] as const
export type RuleField = (typeof RULE_FIELDS)[number]

export interface RulePatch {
  minStock?: number | null
  reorderPoint?: number | null
  reorderQuantity?: number | null
  preferredSupplierId?: string | null
  isManufactured?: boolean
  isActive?: boolean
  autoTriggerEnabled?: boolean
  notes?: string | null
}

export type RuleSource = 'page' | 'insights-eoq' | 'bulk'

export class RuleError extends Error {
  constructor(public statusCode: number, public code: string, message: string, public details: Record<string, unknown> = {}) {
    super(message)
  }
}

const RULE_SELECT = {
  id: true, productId: true, minStock: true, reorderPoint: true, reorderQuantity: true, preferredSupplierId: true,
  isManufactured: true, isActive: true, autoTriggerEnabled: true, notes: true, updatedAt: true,
} as const

export type StoredRule = {
  id: string | null
  productId: string
  minStock: number | null
  reorderPoint: number | null
  reorderQuantity: number | null
  preferredSupplierId: string | null
  isManufactured: boolean
  isActive: boolean
  autoTriggerEnabled: boolean
  notes: string | null
  /** The stale-check token; null = no rule stored yet (the defaults below apply). */
  updatedAt: Date | null
}

/** What a product without a stored rule behaves as (the column defaults). */
export function defaultRule(productId: string): StoredRule {
  return {
    id: null, productId, minStock: null, reorderPoint: null, reorderQuantity: null, preferredSupplierId: null,
    isManufactured: false, isActive: true, autoTriggerEnabled: true, notes: null, updatedAt: null,
  }
}

const NOTES_MAX = 2000

/** Checks a body and returns the typed patch. Unknown keys (safetyStockDays included) → 400 UNKNOWN_FIELD. */
export function parseRulePatch(body: unknown): RulePatch {
  if (body == null || typeof body !== 'object' || Array.isArray(body)) throw new RuleError(400, 'BAD_BODY', 'Send an object of fields to change.')
  const patch: RulePatch = {}
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (!(RULE_FIELDS as readonly string[]).includes(k)) {
      throw new RuleError(400, 'UNKNOWN_FIELD', k === 'safetyStockDays'
        ? 'Safety stock is worked out from demand and lead time; it cannot be set.'
        : `"${k}" is not a reorder setting.`, { field: k })
    }
    const key = k as RuleField
    switch (key) {
      case 'minStock': case 'reorderPoint': case 'reorderQuantity':
        if (v !== null && !(typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10_000_000)) {
          throw new RuleError(400, 'BAD_VALUE', `${key} must be a whole number of 0 or more, or empty.`, { field: key })
        }
        patch[key] = v as number | null
        break
      case 'preferredSupplierId':
        if (v !== null && !(typeof v === 'string' && v.length > 0 && v.length <= 64)) {
          throw new RuleError(400, 'BAD_VALUE', 'preferredSupplierId must be a supplier id or empty.', { field: key })
        }
        patch[key] = v as string | null
        break
      case 'isManufactured': case 'isActive': case 'autoTriggerEnabled':
        if (typeof v !== 'boolean') throw new RuleError(400, 'BAD_VALUE', `${key} must be true or false.`, { field: key })
        patch[key] = v
        break
      case 'notes':
        if (v !== null && !(typeof v === 'string' && v.length <= NOTES_MAX)) {
          throw new RuleError(400, 'BAD_VALUE', `notes must be text of at most ${NOTES_MAX} characters, or empty.`, { field: key })
        }
        patch[key] = v === '' ? null : (v as string | null)
        break
    }
  }
  if (Object.keys(patch).length === 0) throw new RuleError(400, 'NOTHING_TO_SAVE', 'No reorder setting to change.')
  return patch
}

/** The token as the screen sends it: an ISO date string, or null for "there was no rule". */
export function parseExpectedUpdatedAt(v: unknown): Date | null {
  if (v === null) return null
  if (typeof v === 'string') {
    const d = new Date(v)
    if (!Number.isNaN(d.getTime())) return d
  }
  throw new RuleError(400, 'EXPECTED_UPDATED_AT_REQUIRED', 'expectedUpdatedAt is required: the updatedAt you read, or null when there was no rule.')
}

export async function readRule(productId: string): Promise<StoredRule & { sku: string; name: string }> {
  const [product, rule] = await Promise.all([
    prisma.product.findUnique({ where: { id: productId }, select: { id: true, sku: true, name: true } }),
    prisma.replenishmentRule.findUnique({ where: { workspace_productId: workspaceKey({ productId }) }, select: RULE_SELECT }),
  ])
  if (!product) throw new RuleError(404, 'PRODUCT_NOT_FOUND', 'Product not found.')
  return { ...(rule ?? defaultRule(productId)), sku: product.sku, name: product.name }
}

/** A page of stored rules (only products that have one), keyset by id. `productIds` narrows to those products. */
export async function listRules(args: { productIds?: string[]; cursor?: string | null; limit?: number }) {
  const take = Math.max(1, Math.min(500, args.limit ?? 200))
  const rows = await prisma.replenishmentRule.findMany({
    where: args.productIds ? { productId: { in: args.productIds } } : {},
    orderBy: { id: 'asc' },
    take: take + 1,
    ...(args.cursor ? { cursor: { id: args.cursor }, skip: 1 } : {}),
    select: RULE_SELECT,
  })
  const page = rows.slice(0, take)
  // ReplenishmentRule has no relation to Product: one read for the names of this page.
  const products = page.length > 0
    ? await prisma.product.findMany({ where: { id: { in: page.map((r) => r.productId) } }, select: { id: true, sku: true, name: true } })
    : []
  const byId = new Map(products.map((p) => [p.id, p]))
  return {
    items: page.map((r) => ({ ...r, sku: byId.get(r.productId)?.sku ?? null, name: byId.get(r.productId)?.name ?? null })),
    nextCursor: rows.length > take ? page[page.length - 1]!.id : null,
  }
}

export interface OldPoint { productId: string; sku: string; name: string; places: Array<{ code: string; point: number }> }

/**
 * The reorder points somebody typed on the old Stock page (one per product and own warehouse, `StockLevel.reorderThreshold`) that
 * are not the reorder point of these settings. Read only: the suggestions never used them, a person decides whether to type one here.
 */
export async function listOldPoints(): Promise<{ items: OldPoint[] }> {
  const levels = await prisma.stockLevel.findMany({
    where: { reorderThreshold: { gt: 0 }, variationId: null, location: { type: 'WAREHOUSE', isActive: true }, product: { isParent: false, deletedAt: null, status: { not: 'INACTIVE' } } },
    select: { reorderThreshold: true, location: { select: { code: true } }, product: { select: { id: true, sku: true, name: true } } },
    orderBy: [{ product: { sku: 'asc' } }, { location: { code: 'asc' } }],
  })
  const rules = levels.length ? await prisma.replenishmentRule.findMany({ where: { productId: { in: [...new Set(levels.map((l) => l.product.id))] } }, select: { productId: true, reorderPoint: true } }) : []
  const used = new Map(rules.map((r) => [r.productId, r.reorderPoint]))
  const items = new Map<string, OldPoint>()
  for (const l of levels) {
    if (used.get(l.product.id) === l.reorderThreshold) continue
    const at = items.get(l.product.id) ?? { productId: l.product.id, sku: l.product.sku, name: l.product.name, places: [] }
    at.places.push({ code: l.location.code, point: l.reorderThreshold! })
    items.set(l.product.id, at)
  }
  return { items: [...items.values()] }
}

function sameValue(a: unknown, b: unknown) {
  return a === b
}

/**
 * Saves one product's reorder settings if the stored rule is still the one the person read. One audit row names the
 * fields that changed. A save that changes nothing writes nothing and answers the stored rule.
 */
export async function saveRule(args: {
  productId: string
  patch: RulePatch
  expectedUpdatedAt: Date | null
  actor: string | null
  source: RuleSource
}): Promise<{ rule: StoredRule; changed: RuleField[] }> {
  const { productId, patch, expectedUpdatedAt } = args
  const product = await prisma.product.findUnique({ where: { id: productId }, select: { id: true } })
  if (!product) throw new RuleError(404, 'PRODUCT_NOT_FOUND', 'Product not found.')
  if (patch.preferredSupplierId) {
    const supplier = await prisma.supplier.findUnique({ where: { id: patch.preferredSupplierId }, select: { id: true } })
    if (!supplier) throw new RuleError(400, 'SUPPLIER_NOT_FOUND', 'That supplier does not exist.', { field: 'preferredSupplierId' })
  }

  const stale = (current: StoredRule) =>
    new RuleError(409, 'STALE_RULE', 'Someone changed these reorder settings after you opened them. Here is what is saved now.', { current })

  const before = await prisma.replenishmentRule.findUnique({ where: { workspace_productId: workspaceKey({ productId }) }, select: RULE_SELECT })
  const beforeOrDefault: StoredRule = before ?? defaultRule(productId)
  const storedToken = before?.updatedAt?.getTime() ?? null
  if ((expectedUpdatedAt?.getTime() ?? null) !== storedToken) throw stale(beforeOrDefault)

  const changed = (Object.keys(patch) as RuleField[]).filter((k) => !sameValue(patch[k], beforeOrDefault[k]))
  if (changed.length === 0) return { rule: beforeOrDefault, changed }
  const data = Object.fromEntries(changed.map((k) => [k, patch[k]]))

  let after: StoredRule
  if (!before) {
    try {
      after = await prisma.replenishmentRule.create({ data: { productId, ...data }, select: RULE_SELECT })
    } catch (err) {
      // Another save made the rule first (unique per product).
      if ((err as { code?: string })?.code === 'P2002') {
        const now = await prisma.replenishmentRule.findUnique({ where: { workspace_productId: workspaceKey({ productId }) }, select: RULE_SELECT })
        throw stale(now ?? defaultRule(productId))
      }
      throw err
    }
  } else {
    // Compare-and-set: matches only while updatedAt is still the token, so two saves at once never both win.
    const res = await prisma.replenishmentRule.updateMany({ where: { id: before.id, updatedAt: before.updatedAt }, data })
    const now = await prisma.replenishmentRule.findUnique({ where: { workspace_productId: workspaceKey({ productId }) }, select: RULE_SELECT })
    if (res.count === 0) throw stale(now ?? defaultRule(productId))
    after = now!
  }

  await auditLogService.write({
    userId: args.actor ?? null,
    entityType: 'ReplenishmentRule',
    entityId: after.id ?? productId,
    action: 'reorder-settings-save',
    before: Object.fromEntries(changed.map((k) => [k, beforeOrDefault[k]])),
    after: Object.fromEntries(changed.map((k) => [k, after[k]])),
    metadata: { productId, source: args.source, created: !before },
  })
  return { rule: after, changed }
}

/** Bulk PUT: each row is saved on its own; the answer lists what saved and what did not, with the reason. */
export async function saveRules(args: {
  rows: Array<{ productId: string; expectedUpdatedAt: unknown; [k: string]: unknown }>
  actor: string | null
}) {
  const saved: Array<{ productId: string; rule: StoredRule; changed: RuleField[] }> = []
  const notSaved: Array<{ productId: string; code: string; error: string; current?: unknown }> = []
  for (const row of args.rows) {
    const productId = typeof row?.productId === 'string' ? row.productId : ''
    try {
      if (!productId) throw new RuleError(400, 'PRODUCT_REQUIRED', 'productId is required.')
      const { productId: _p, expectedUpdatedAt, ...fields } = row
      const r = await saveRule({
        productId,
        patch: parseRulePatch(fields),
        expectedUpdatedAt: parseExpectedUpdatedAt(expectedUpdatedAt),
        actor: args.actor,
        source: 'bulk',
      })
      saved.push({ productId, ...r })
    } catch (err) {
      if (err instanceof RuleError) notSaved.push({ productId, code: err.code, error: err.message, ...(err.details.current ? { current: err.details.current } : {}) })
      else notSaved.push({ productId, code: 'SAVE_FAILED', error: err instanceof Error ? err.message.slice(0, 300) : String(err) })
    }
  }
  return { saved, notSaved }
}

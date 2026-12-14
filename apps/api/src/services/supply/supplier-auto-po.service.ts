/**
 * ISR v2 RP-3a — a supplier's auto-PO opt-in, written by a person on the Replenishment page.
 *
 * Writes only the four Supplier columns that already exist (autoTriggerEnabled, autoTriggerMaxQtyPerPo,
 * autoTriggerMaxCostCentsPerPo, autoTriggerEventPrep). It does NOT switch auto-PO on: the cron stays behind
 * NEXUS_ENABLE_AUTO_PO_CRON, which nothing here reads or writes, and Claude's upsert-supplier still refuses these
 * fields. With the cron on, an opted-in supplier gets DRAFT POs only, within its ceilings.
 *
 * Stale writes: the caller sends the supplier's updatedAt it last read (expectedUpdatedAt); the update matches on it,
 * so a supplier that moved since answers 409 STALE_SUPPLIER and nothing is written. Every change writes one audit row
 * naming the signed-in user (never a body field).
 */
import prisma from '../../db.js'
import { auditLogService } from '../audit-log.service.js'

export const AUTO_PO_FIELDS = [
  'autoTriggerEnabled',
  'autoTriggerMaxQtyPerPo',
  'autoTriggerMaxCostCentsPerPo',
  'autoTriggerEventPrep',
] as const
type AutoPoField = (typeof AUTO_PO_FIELDS)[number]

export interface SupplierAutoPoPatch {
  autoTriggerEnabled?: boolean
  autoTriggerMaxQtyPerPo?: number | null
  autoTriggerMaxCostCentsPerPo?: number | null
  autoTriggerEventPrep?: boolean
}

const INT_MAX = 2_147_483_647
const SELECT = {
  id: true,
  name: true,
  autoTriggerEnabled: true,
  autoTriggerMaxQtyPerPo: true,
  autoTriggerMaxCostCentsPerPo: true,
  autoTriggerEventPrep: true,
  updatedAt: true,
} as const

export class SupplierAutoPoError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

/** Parse the body. Only the four fields and expectedUpdatedAt are accepted; anything else is a 400. */
export function parseSupplierAutoPoBody(body: unknown): { patch: SupplierAutoPoPatch; expectedUpdatedAt: Date } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new SupplierAutoPoError(400, 'INVALID_BODY', 'Send a JSON object.')
  }
  const input = body as Record<string, unknown>
  const unknown = Object.keys(input).filter((k) => k !== 'expectedUpdatedAt' && !(AUTO_PO_FIELDS as readonly string[]).includes(k))
  if (unknown.length) {
    throw new SupplierAutoPoError(400, 'UNKNOWN_FIELD', `Only the auto-PO fields can be changed here, not: ${unknown.join(', ')}.`, { fields: unknown })
  }
  const raw = input.expectedUpdatedAt
  const expectedUpdatedAt = typeof raw === 'string' && raw.trim() ? new Date(raw) : null
  if (!expectedUpdatedAt || Number.isNaN(expectedUpdatedAt.getTime())) {
    throw new SupplierAutoPoError(400, 'EXPECTED_UPDATED_AT_REQUIRED', 'expectedUpdatedAt (the supplier\'s updatedAt you last read) is required.')
  }
  const patch: SupplierAutoPoPatch = {}
  for (const field of ['autoTriggerEnabled', 'autoTriggerEventPrep'] as const) {
    if (!(field in input)) continue
    if (typeof input[field] !== 'boolean') throw new SupplierAutoPoError(400, 'INVALID_FIELD', `${field} must be true or false.`, { field })
    patch[field] = input[field] as boolean
  }
  for (const field of ['autoTriggerMaxQtyPerPo', 'autoTriggerMaxCostCentsPerPo'] as const) {
    if (!(field in input)) continue
    const value = input[field]
    // null = use the env default ceiling; 0 = this supplier never gets an auto-PO (deny by default).
    if (value === null) { patch[field] = null; continue }
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > INT_MAX) {
      throw new SupplierAutoPoError(400, 'INVALID_FIELD', `${field} must be a whole number of 0 or more, or null for the default.`, { field })
    }
    patch[field] = value
  }
  if (!Object.keys(patch).length) {
    throw new SupplierAutoPoError(400, 'NOTHING_TO_CHANGE', `Name at least one of: ${AUTO_PO_FIELDS.join(', ')}.`)
  }
  return { patch, expectedUpdatedAt }
}

/**
 * Write the opt-in. `actor` is the signed-in user (sessionActor), undefined for a coarse API key.
 * Throws SupplierAutoPoError: 400 (body), 404 (no such supplier), 409 STALE_SUPPLIER (moved since read).
 */
export async function setSupplierAutoPo(supplierId: string, body: unknown, actor: string | undefined) {
  const { patch, expectedUpdatedAt } = parseSupplierAutoPoBody(body)
  const before = await prisma.supplier.findUnique({ where: { id: supplierId }, select: SELECT })
  if (!before) throw new SupplierAutoPoError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found.')
  const stale = () => new SupplierAutoPoError(409, 'STALE_SUPPLIER', `Supplier "${before.name}" changed since you read it: reload and try again. Nothing was saved.`, {
    currentUpdatedAt: before.updatedAt,
  })
  if (before.updatedAt.getTime() !== expectedUpdatedAt.getTime()) throw stale()

  const changed = (Object.keys(patch) as AutoPoField[]).filter((k) => patch[k] !== before[k])
  if (!changed.length) return { supplier: before, changed: [] as AutoPoField[] }

  // The match on updatedAt makes the check and the write one step: a write in between makes count 0.
  const result = await prisma.supplier.updateMany({
    where: { id: supplierId, updatedAt: before.updatedAt },
    data: Object.fromEntries(changed.map((k) => [k, patch[k]])),
  })
  if (result.count !== 1) throw stale()
  const after = await prisma.supplier.findUnique({ where: { id: supplierId }, select: SELECT })

  await auditLogService.write({
    userId: actor ?? null,
    entityType: 'Supplier',
    entityId: supplierId,
    action: 'auto-po-opt-in',
    before: Object.fromEntries(changed.map((k) => [k, before[k]])),
    after: Object.fromEntries(changed.map((k) => [k, after ? after[k] : patch[k]])),
    metadata: { route: 'PATCH /api/fulfillment/suppliers/:id/auto-po', expectedUpdatedAt: expectedUpdatedAt.toISOString() },
  })
  return { supplier: after ?? before, changed }
}

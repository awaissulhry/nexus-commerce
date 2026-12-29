/**
 * ISR v2 RP-4a / RP-4b — the Replenishment events editor (board R13) and the upcoming-events read (R01, R13).
 *
 * RP-4a: create / update / delete of CUSTOM retail events — the demand bumps a person types in Replenishment (name,
 * window, scope, lift, prep days). Every other event is read-only here and answers 409 EVENT_READ_ONLY; only one that sets
 * sale prices has a page to go to ("Open in Pricing"), the others say what to do instead:
 *   - an event with any RetailEventPriceAction is a sale (Pricing promotions, ads "create_amazon_promotion" and
 *     "liquidate_aged_stock"): editing its window here would move prices the scheduler sets on the channels;
 *   - source 'AUTOMATION' is written by the ads automation (automation-action-handlers.ts, promotion-ad-coordinator);
 *   - any other source than 'CUSTOM' (AMAZON_OFFICIAL, INDUSTRY_CAL, or none) is a calendar seed
 *     (packages/database/scripts/seed-retail-events.ts).
 * Pricing's POST /pricing/promotions also writes source 'CUSTOM'; without a price action such an event is a plain
 * demand bump with no prices, the same thing this editor makes, so it is editable here. No marketplace is called:
 * an event only changes the lift and "last day to PO" of suggestions in Nexus.
 *
 * Stale writes: PATCH takes `expectedUpdatedAt` (the `updatedAt` the screen read) and writes with a compare-and-set on
 * it; a row changed meanwhile answers 409 STALE_EVENT with the current `updatedAt`. Who did it comes from the session
 * (route: sessionActor) into one AuditLog row per write.
 *
 * RP-4b: the upcoming-events read also returns, per event, the SKUs it lifts and how many still need a PO.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { auditLogService } from '../audit-log.service.js'

export type ReadOnlyReason = 'PRICING' | 'AUTOMATION' | 'CALENDAR'

export class RetailEventEditError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: 'VALIDATION' | 'NOT_FOUND' | 'EVENT_READ_ONLY' | 'STALE_EVENT',
    message: string,
    public readonly extra: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

export const OPEN_IN_PRICING_HINT = 'Open in Pricing'

/** Why an event cannot be edited here, or null when it is a CUSTOM event this editor may change. */
export function readOnlyReason(event: { source: string | null; priceActionCount: number }): ReadOnlyReason | null {
  if (event.priceActionCount > 0) return 'PRICING'
  if (event.source === 'AUTOMATION') return 'AUTOMATION'
  if (event.source !== 'CUSTOM') return 'CALENDAR'
  return null
}

const READ_ONLY_COPY: Record<ReadOnlyReason, string> = {
  PRICING: 'This event sets sale prices. Edit it in Pricing.',
  AUTOMATION: 'An ads rule made this event. Change the rule in Ads, or make your own event.',
  CALENDAR: 'This event came with the event list. Make your own event to change it.',
}

// ── Validation ────────────────────────────────────────────────────

const DAY = /^\d{4}-\d{2}-\d{2}$/
const CREATE_KEYS = ['name', 'startDate', 'endDate', 'channel', 'marketplace', 'productType', 'expectedLift', 'prepLeadTimeDays', 'isActive', 'description'] as const
const UPDATE_KEYS = [...CREATE_KEYS, 'expectedUpdatedAt'] as const
/** RetailEvent.expectedLift is Decimal(4, 2). */
const MAX_LIFT = 99.99
const MAX_PREP_DAYS = 365

export interface RetailEventFields {
  name?: string
  startDate?: Date
  endDate?: Date
  channel?: string | null
  marketplace?: string | null
  productType?: string | null
  expectedLift?: number
  prepLeadTimeDays?: number
  isActive?: boolean
  description?: string | null
}

function invalid(message: string): never {
  throw new RetailEventEditError(400, 'VALIDATION', message)
}

/** A calendar day 'YYYY-MM-DD' (the column is @db.Date) as UTC midnight. */
export function parseDay(value: unknown, field: string): Date {
  if (typeof value !== 'string' || !DAY.test(value)) invalid(`${field} must be a date YYYY-MM-DD`)
  const d = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) invalid(`${field} is not a real date`)
  return d
}

function optionalText(value: unknown, field: string, max: number): string | null {
  if (value === null) return null
  if (typeof value !== 'string') invalid(`${field} must be text or null`)
  const t = value.trim()
  if (t.length > max) invalid(`${field} is longer than ${max} characters`)
  return t === '' ? null : t
}

/** Typed fields from a body; unknown keys and wrong types are refused (400). */
export function parseEventFields(body: unknown, mode: 'create' | 'update'): RetailEventFields & { expectedUpdatedAt?: Date } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid('The body must be an object')
  const raw = body as Record<string, unknown>
  const allowed: readonly string[] = mode === 'create' ? CREATE_KEYS : UPDATE_KEYS
  const unknown = Object.keys(raw).filter((k) => !allowed.includes(k))
  if (unknown.length) invalid(`Unknown field${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}`)

  const out: RetailEventFields & { expectedUpdatedAt?: Date } = {}
  if ('name' in raw) {
    if (typeof raw.name !== 'string' || !raw.name.trim()) invalid('name is required')
    if (raw.name.trim().length > 200) invalid('name is longer than 200 characters')
    out.name = raw.name.trim()
  }
  if ('startDate' in raw) out.startDate = parseDay(raw.startDate, 'startDate')
  if ('endDate' in raw) out.endDate = parseDay(raw.endDate, 'endDate')
  if ('channel' in raw) out.channel = optionalText(raw.channel, 'channel', 64)
  if ('marketplace' in raw) out.marketplace = optionalText(raw.marketplace, 'marketplace', 64)
  if ('productType' in raw) out.productType = optionalText(raw.productType, 'productType', 200)
  if ('description' in raw) out.description = optionalText(raw.description, 'description', 2000)
  if ('expectedLift' in raw) {
    const v = raw.expectedLift
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) invalid('expectedLift must be a number above 0')
    if (v > MAX_LIFT) invalid(`expectedLift must be at most ${MAX_LIFT}`)
    out.expectedLift = Math.round(v * 100) / 100
  }
  if ('prepLeadTimeDays' in raw) {
    const v = raw.prepLeadTimeDays
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) invalid('prepLeadTimeDays must be a whole number of days, 0 or more')
    if (v > MAX_PREP_DAYS) invalid(`prepLeadTimeDays must be at most ${MAX_PREP_DAYS}`)
    out.prepLeadTimeDays = v
  }
  if ('isActive' in raw) {
    if (typeof raw.isActive !== 'boolean') invalid('isActive must be true or false')
    out.isActive = raw.isActive
  }
  if (mode === 'update') {
    const e = raw.expectedUpdatedAt
    if (typeof e !== 'string' || Number.isNaN(new Date(e).getTime())) {
      invalid('expectedUpdatedAt is required: the updatedAt of the event you read')
    }
    out.expectedUpdatedAt = new Date(e)
  }
  if (mode === 'create') {
    if (out.name === undefined) invalid('name is required')
    if (!out.startDate || !out.endDate) invalid('startDate and endDate are required (YYYY-MM-DD)')
  }
  return out
}

// ── Shapes ────────────────────────────────────────────────────────

type EventRow = Prisma.RetailEventGetPayload<{ include: { _count: { select: { priceActions: true } } } }>

const day = (d: Date) => d.toISOString().slice(0, 10)

export function toEventDto(e: EventRow) {
  const reason = readOnlyReason({ source: e.source, priceActionCount: e._count.priceActions })
  return {
    id: e.id,
    name: e.name,
    startDate: day(e.startDate),
    endDate: day(e.endDate),
    channel: e.channel,
    marketplace: e.marketplace,
    productType: e.productType,
    expectedLift: Number(e.expectedLift),
    prepLeadTimeDays: e.prepLeadTimeDays,
    description: e.description,
    isActive: e.isActive,
    source: e.source,
    editable: reason === null,
    readOnlyReason: reason,
    updatedAt: e.updatedAt.toISOString(),
  }
}

const withCount = { _count: { select: { priceActions: true } } } as const

/** The slim audit picture of an event: the fields this editor writes. */
function auditShape(e: EventRow | null) {
  if (!e) return null
  const { id: _id, source: _s, editable: _e, readOnlyReason: _r, updatedAt: _u, ...fields } = toEventDto(e)
  return fields
}

function assertEditable(e: EventRow): void {
  const reason = readOnlyReason({ source: e.source, priceActionCount: e._count.priceActions })
  if (reason) {
    throw new RetailEventEditError(409, 'EVENT_READ_ONLY', READ_ONLY_COPY[reason], { readOnlyReason: reason, ...(reason === 'PRICING' ? { hint: OPEN_IN_PRICING_HINT } : {}) })
  }
}

// ── Reads ─────────────────────────────────────────────────────────

/** Every event, editable ones and read-only ones, upcoming first. `includeInactive` adds switched-off events. */
export async function listRetailEvents(opts: { includeInactive?: boolean } = {}) {
  const rows = await prisma.retailEvent.findMany({
    where: opts.includeInactive ? {} : { isActive: true },
    orderBy: [{ startDate: 'asc' }, { name: 'asc' }],
    include: withCount,
    take: 500,
  })
  return { events: rows.map(toEventDto) }
}

// ── Writes ────────────────────────────────────────────────────────

export async function createRetailEvent(body: unknown, actor: string | undefined) {
  const f = parseEventFields(body, 'create')
  if (f.endDate! < f.startDate!) invalid('endDate must be on or after startDate')
  const created = await prisma.retailEvent.create({
    data: {
      name: f.name!,
      startDate: f.startDate!,
      endDate: f.endDate!,
      channel: f.channel ?? null,
      marketplace: f.marketplace ?? null,
      productType: f.productType ?? null,
      description: f.description ?? null,
      // Schema defaults when absent: lift 1 (no bump), 30 prep days.
      ...(f.expectedLift !== undefined ? { expectedLift: new Prisma.Decimal(f.expectedLift) } : {}),
      ...(f.prepLeadTimeDays !== undefined ? { prepLeadTimeDays: f.prepLeadTimeDays } : {}),
      isActive: f.isActive ?? true,
      source: 'CUSTOM',
    },
    include: withCount,
  })
  await auditLogService.write({
    userId: actor ?? null, entityType: 'RetailEvent', entityId: created.id, action: 'create',
    before: null, after: auditShape(created), metadata: { via: 'replenishment-events' },
  })
  return { event: toEventDto(created) }
}

export async function updateRetailEvent(id: string, body: unknown, actor: string | undefined) {
  const f = parseEventFields(body, 'update')
  const current = await prisma.retailEvent.findUnique({ where: { id }, include: withCount })
  if (!current) throw new RetailEventEditError(404, 'NOT_FOUND', 'Event not found')
  assertEditable(current)
  const start = f.startDate ?? current.startDate
  const end = f.endDate ?? current.endDate
  if (end < start) invalid('endDate must be on or after startDate')

  const { expectedUpdatedAt, expectedLift, ...rest } = f
  const data: Prisma.RetailEventUpdateManyMutationInput = {
    ...rest,
    ...(expectedLift !== undefined ? { expectedLift: new Prisma.Decimal(expectedLift) } : {}),
  }
  // Compare-and-set on updatedAt: a write in between (another screen, Pricing) makes this one count 0.
  const written = await prisma.retailEvent.updateMany({
    where: { id, updatedAt: expectedUpdatedAt!, source: 'CUSTOM', priceActions: { none: {} } },
    data,
  })
  const after = await prisma.retailEvent.findUnique({ where: { id }, include: withCount })
  if (written.count !== 1) {
    if (!after) throw new RetailEventEditError(404, 'NOT_FOUND', 'Event not found')
    assertEditable(after)
    throw new RetailEventEditError(409, 'STALE_EVENT', 'Someone changed this event since you opened it. Reload it and try again.', {
      currentUpdatedAt: after.updatedAt.toISOString(),
    })
  }
  await auditLogService.write({
    userId: actor ?? null, entityType: 'RetailEvent', entityId: id, action: 'update',
    before: auditShape(current), after: auditShape(after), metadata: { via: 'replenishment-events' },
  })
  return { event: toEventDto(after!) }
}

/** Removes a CUSTOM event for good. `expectedUpdatedAt`, when sent, refuses a delete of an event changed meanwhile. */
export async function deleteRetailEvent(id: string, expectedUpdatedAtRaw: unknown, actor: string | undefined) {
  let expected: Date | undefined
  if (expectedUpdatedAtRaw !== undefined && expectedUpdatedAtRaw !== null && expectedUpdatedAtRaw !== '') {
    if (typeof expectedUpdatedAtRaw !== 'string' || Number.isNaN(new Date(expectedUpdatedAtRaw).getTime())) {
      invalid('expectedUpdatedAt must be a date-time')
    }
    expected = new Date(expectedUpdatedAtRaw)
  }
  const current = await prisma.retailEvent.findUnique({ where: { id }, include: withCount })
  if (!current) throw new RetailEventEditError(404, 'NOT_FOUND', 'Event not found')
  assertEditable(current)
  const removed = await prisma.retailEvent.deleteMany({
    where: { id, source: 'CUSTOM', priceActions: { none: {} }, ...(expected ? { updatedAt: expected } : {}) },
  })
  if (removed.count !== 1) {
    const now = await prisma.retailEvent.findUnique({ where: { id }, include: withCount })
    if (!now) throw new RetailEventEditError(404, 'NOT_FOUND', 'Event not found')
    assertEditable(now)
    throw new RetailEventEditError(409, 'STALE_EVENT', 'Someone changed this event since you opened it. Reload it and try again.', {
      currentUpdatedAt: now.updatedAt.toISOString(),
    })
  }
  await auditLogService.write({
    userId: actor ?? null, entityType: 'RetailEvent', entityId: id, action: 'delete',
    before: auditShape(current), after: null, metadata: { via: 'replenishment-events' },
  })
  return { ok: true as const, deleted: true as const, id }
}

// ── RP-4b: upcoming events with the SKUs they lift ────────────────

/** How many SKUs per event the read lists by name; `skuCount` is always the full number. */
export const LIFTED_SKU_CAP = 25

interface ScopeFacts {
  skuCount: number
  skus: Array<{ productId: string; sku: string; name: string }>
  needPoCount: number
}

/**
 * The products an event lifts and how many of them still need a PO, per product-type scope.
 *
 * Scope = the event's productType (null = every product), matching how suggestions apply the lift
 * (event-prep.service.ts eventAppliesToProduct). Like suggestions, channel / marketplace scope is not narrowed per
 * product, and an event with lift ≤ 1 lifts nothing. Products: sellable SKUs (not a parent, status ACTIVE).
 *
 * "Still need a PO" reads the STORED ReplenishmentRecommendation, not open PO lines: a product in scope whose ACTIVE
 * recommendation says needsReorder and has no resultingPoId (no PO made from it yet). This is the same row the
 * suggestions list shows, so the event and the list agree.
 */
async function scopeFacts(productType: string | null): Promise<ScopeFacts> {
  const productWhere: Prisma.ProductWhereInput = {
    isParent: false,
    status: 'ACTIVE',
    ...(productType != null ? { productType } : {}),
  }
  const [skuCount, rows, needPoCount] = await Promise.all([
    prisma.product.count({ where: productWhere }),
    prisma.product.findMany({ where: productWhere, select: { id: true, sku: true, name: true }, orderBy: { sku: 'asc' }, take: LIFTED_SKU_CAP }),
    // A product can hold several ACTIVE rows (one per channel scope), so count PRODUCTS, never rows (ISR v2: the
    // event said "92 still need a PO" while the list showed 41 SKUs).
    prisma.replenishmentRecommendation.findMany({
      where: { status: 'ACTIVE', needsReorder: true, resultingPoId: null, product: productWhere },
      select: { productId: true },
      distinct: ['productId'],
    }),
  ])
  return { skuCount, skus: rows.map((r) => ({ productId: r.id, sku: r.sku, name: r.name })), needPoCount: needPoCount.length }
}

const NO_LIFT: ScopeFacts = { skuCount: 0, skus: [], needPoCount: 0 }

/**
 * F.5 — upcoming retail events for the banner and the R13 list: active events whose window overlaps the next 90 days,
 * startDate ascending, at most 20. Each carries `prepDeadline` = startDate − prepLeadTimeDays. RP-4b adds per event:
 * `skuCount`, `skus` (first LIFTED_SKU_CAP by SKU), `needPoCount`, and `editable` / `readOnlyReason` / `source` /
 * `updatedAt` for the editor. The fields the banner reads are unchanged.
 */
export async function listUpcomingEvents(now: Date = new Date()) {
  const today = new Date(now)
  today.setUTCHours(0, 0, 0, 0)
  const horizonEnd = new Date(today)
  horizonEnd.setUTCDate(horizonEnd.getUTCDate() + 90)

  const events = await prisma.retailEvent.findMany({
    where: { isActive: true, startDate: { lte: horizonEnd }, endDate: { gte: today } },
    orderBy: { startDate: 'asc' },
    take: 20,
    include: withCount,
  })

  // One lookup per distinct scope, not per event.
  const scopes = new Map<string, Promise<ScopeFacts>>()
  const factsFor = (e: EventRow): Promise<ScopeFacts> => {
    if (Number(e.expectedLift) <= 1) return Promise.resolve(NO_LIFT)
    const key = e.productType ?? '\u0000all'
    if (!scopes.has(key)) scopes.set(key, scopeFacts(e.productType))
    return scopes.get(key)!
  }
  const facts = await Promise.all(events.map(factsFor))

  return {
    events: events.map((e, i) => {
      const prepDeadline = new Date(e.startDate)
      prepDeadline.setUTCDate(prepDeadline.getUTCDate() - e.prepLeadTimeDays)
      const daysUntilStart = Math.ceil((e.startDate.getTime() - today.getTime()) / 86400000)
      const daysUntilDeadline = Math.ceil((prepDeadline.getTime() - today.getTime()) / 86400000)
      const reason = readOnlyReason({ source: e.source, priceActionCount: e._count.priceActions })
      return {
        id: e.id,
        name: e.name,
        startDate: day(e.startDate),
        endDate: day(e.endDate),
        channel: e.channel,
        marketplace: e.marketplace,
        productType: e.productType,
        expectedLift: Number(e.expectedLift),
        prepLeadTimeDays: e.prepLeadTimeDays,
        prepDeadline: day(prepDeadline),
        daysUntilStart,
        daysUntilDeadline,
        description: e.description,
        skuCount: facts[i].skuCount,
        skus: facts[i].skus,
        needPoCount: facts[i].needPoCount,
        source: e.source,
        editable: reason === null,
        readOnlyReason: reason,
        updatedAt: e.updatedAt.toISOString(),
      }
    }),
  }
}

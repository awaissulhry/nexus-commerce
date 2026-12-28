/**
 * Claude tools for fulfilment, PR 8 — reordering (plan: mcp-tools/plan.md):
 *
 *   set-reorder-settings   the low level, the reorder point, the order units and the supplier of products
 *   set-retail-event       make, change or delete an own sales event that raises the forecast
 *   run-supply-scenario    make, change or run a what-if
 *
 * They write through the services the Replenishment pages use (services/replenishment/*, scenario-planner.service.ts), only
 * in the caller's business. Nothing here orders, e-mails a supplier or calls a marketplace. The automatic order switch (of
 * the business, a supplier or a product) is not offered: a person sets it in Nexus. Which actions a person always decides:
 * person-locks.ts. The reads are in supply-stock-read.tools.ts (replenishment-setup).
 */
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import prisma from '../../../db.js'
import { createRetailEvent, deleteRetailEvent, OPEN_IN_PRICING_HINT, parseEventFields, readOnlyReason, RetailEventEditError, toEventDto, updateRetailEvent } from '../../replenishment/retail-events.service.js'
import { defaultRule, listRules, RuleError, saveRules, type RulePatch } from '../../replenishment/rules.service.js'
import { createScenario, mergeScenarioParams, PARAM_KEYS_BY_KIND, parseScenarioPatch, ScenarioEditError, updateScenario } from '../../replenishment/scenario-edit.service.js'
import { readScenario } from '../../replenishment/scenario-read.service.js'
import { executeScenarioRun, type ScenarioKind } from '../../scenario-planner.service.js'
import { personLockOf } from '../person-locks.js'
import type { AgentTool, ToolChange, ToolResult } from '../tool-types.js'
import { PRODUCT_NOT_FOUND } from './live-product.js'
import { staleRefusal } from './stale-preview.js'

const WAITS = 'Waits for a person: approved in Nexus, or confirmed in Claude with the asker\'s authenticator code when the business set it so.'
const NOT_YET = 'Nothing changes until a person approves this.'
const MAX_PRODUCTS = 50
const idArg = z.string().trim().min(1).max(64)
const dayArg = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date YYYY-MM-DD')
const units = z.number().int().min(0).max(10_000_000).nullable()
const lower = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase() : value)
const upper = (value: unknown) => (typeof value === 'string' ? value.trim().toUpperCase() : value)
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

type Changes = Record<string, { from: unknown; to: unknown }>
const changesOf = (before: Record<string, unknown>, after: Record<string, unknown>): Changes =>
  Object.fromEntries(Object.keys(after).filter((key) => !same(before[key], after[key])).map((key) => [key, { from: before[key] ?? null, to: after[key] ?? null }]))
const side = (changes: Changes, which: 'from' | 'to') => Object.fromEntries(Object.entries(changes).map(([key, c]) => [key, c[which]]))

/** A refusal in plain words: nothing was changed. */
class Wrong extends Error {}
async function answer(work: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof RetailEventEditError && error.code === 'EVENT_READ_ONLY') return { ok: false, error: `${error.message} (${OPEN_IN_PRICING_HINT})` }
    if (error instanceof Wrong || error instanceof RuleError || error instanceof RetailEventEditError || error instanceof ScenarioEditError) return { ok: false, error: error.message }
    throw error
  }
}
/** The fields each action takes: a field of another action is refused, never left out in silence. */
function checkFields(args: Record<string, unknown> & { action: string }, fields: Record<string, readonly string[]>, needed: Record<string, readonly string[]>) {
  const stray = Object.keys(args).filter((key) => key !== 'action' && key !== 'business' && args[key] !== undefined && !fields[args.action].includes(key))
  if (stray.length) throw new Wrong(`${stray.join(', ')}: not for ${args.action}.`)
  const missing = needed[args.action].filter((key) => args[key] === undefined)
  if (missing.length) throw new Wrong(`${args.action} needs ${missing.join(' and ')}.`)
}
const contract = { category: 'fulfillment' as const, riskTier: 'medium' as const, readOnly: false, requiresApprovalDefault: true, openWorld: false, maxClaudeTrust: 'confirm' as const, requires: [F.replenishmentRun] as const }

/* ── set-reorder-settings ─────────────────────────────────────────────────────────────────────── */

const SETTING_ACTIONS = ['low-level', 'reorder'] as const
interface SettingRow { productId: string; version?: string | null; minStock?: number | null; reorderPoint?: number | null; reorderQuantity?: number | null; supplierId?: string | null }
interface SettingArgs { action: (typeof SETTING_ACTIONS)[number]; items: SettingRow[] }
/** What each action may change. Only `reorder` holds what the suggestions, and so automatic orders, are counted from. */
const SETTINGS_OF = { 'low-level': ['minStock'], reorder: ['reorderPoint', 'reorderQuantity', 'supplierId'] } as const
const SETTING_MATERIAL = ['action', 'products'] as const

async function planSettings(a: SettingArgs) {
  const ids = a.items.map((p) => p.productId)
  if (new Set(ids).size !== ids.length) throw new Wrong('A product is named twice: name each product once.')
  const found = new Map((await prisma.product.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true, sku: true } })).map((p) => [p.id, p.sku]))
  if (ids.some((id) => !found.has(id))) throw new Wrong(PRODUCT_NOT_FOUND)
  const asked = [...new Set(a.items.flatMap((p) => p.supplierId ?? []))]
  const named = new Map((asked.length ? await prisma.supplier.findMany({ where: { id: { in: asked } }, select: { id: true, name: true } }) : []).map((s) => [s.id, s.name]))
  if (asked.some((id) => !named.has(id))) throw new Wrong('Supplier not found')
  const supplied = new Set((asked.length ? await prisma.supplierProduct.findMany({ where: { supplierId: { in: asked }, productId: { in: ids } }, select: { supplierId: true, productId: true } }) : []).map((s) => `${s.supplierId} ${s.productId}`))
  const rules = new Map((await listRules({ productIds: ids })).items.map((r) => [r.productId, r]))
  const problems: string[] = []
  const rows = a.items.flatMap((p) => {
    const sku = found.get(p.productId)!
    const { preferredSupplierId, updatedAt, ...now } = rules.get(p.productId) ?? defaultRule(p.productId)
    const version = updatedAt?.toISOString() ?? null
    if (p.version !== undefined && (p.version === null ? null : new Date(p.version).getTime()) !== (updatedAt?.getTime() ?? null)) {
      problems.push(`${sku}: its settings changed since you read them (read replenishment-setup again)`)
      return []
    }
    const given = Object.keys(p).filter((key) => key !== 'productId' && key !== 'version' && p[key as keyof SettingRow] !== undefined)
    const stray = given.filter((key) => !(SETTINGS_OF[a.action] as readonly string[]).includes(key))
    if (stray.length || !given.length) throw new Wrong(`${a.action} changes ${SETTINGS_OF[a.action].join(', ')}${stray.length ? `: ${stray.join(', ')} needs the other action` : ''}.`)
    if (p.supplierId && !supplied.has(`${p.supplierId} ${p.productId}`)) {
      problems.push(`${named.get(p.supplierId)} does not supply ${sku} (upsert-supplier adds it)`)
      return []
    }
    const before = { minStock: now.minStock, reorderPoint: now.reorderPoint, reorderQuantity: now.reorderQuantity, supplierId: preferredSupplierId }
    const changes = changesOf(before, Object.fromEntries(given.map((key) => [key, p[key as keyof SettingRow]])))
    return Object.keys(changes).length ? [{ productId: p.productId, sku, version, changes }] : []
  })
  if (problems.length) throw new Wrong(`Not queued: ${problems.slice(0, 10).join('; ')}${problems.length > 10 ? `; and ${problems.length - 10} more` : ''}.`)
  if (!rows.length) throw new Wrong('Nothing to change: the settings are that already.')
  // The names of the suppliers, for the person who decides.
  const from = rows.flatMap((r) => (r.changes.supplierId?.from as string | null) ?? []).filter((id) => !named.has(id))
  for (const s of from.length ? await prisma.supplier.findMany({ where: { id: { in: from } }, select: { id: true, name: true } }) : []) named.set(s.id, s.name)
  const name = (id: unknown) => (id ? named.get(id as string) ?? id : null)
  const unchanged = a.items.length - rows.length
  const preview = {
    action: a.action,
    summary: a.action === 'low-level'
      ? `The low level of ${rows.length} product${rows.length === 1 ? '' : 's'} changes. It is shown with the reorder settings; no suggestion and no order is counted from it.`
      : `The reorder settings of ${rows.length} product${rows.length === 1 ? '' : 's'} change. Nexus counts the next reorder suggestions with them. Where a person switched on automatic orders, those orders can then buy more, or buy from another supplier.`,
    products: rows.map(({ changes: { supplierId, ...changes }, ...r }) => ({ ...r, changes: { ...changes, ...(supplierId ? { supplier: { from: name(supplierId.from), to: name(supplierId.to) } } : {}) } })),
    ...(unchanged ? { unchanged } : {}),
    note: `${NOT_YET} Nothing is ordered here. An empty reorder point or order units means Nexus works it out.`,
  }
  return { rows, preview }
}
type SettingState = Array<{ productId: string } & Record<string, unknown>>

const setReorderSettings: AgentTool = {
  ...contract,
  name: 'set-reorder-settings',
  title: 'Set reorder settings',
  input: z.object({
    action: z.preprocess(lower, z.enum(SETTING_ACTIONS)).describe('low-level (the low level only: minStock) or reorder (reorderPoint, reorderQuantity, supplierId)'),
    items: z.array(z.object({
      productId: idArg.describe('Nexus product id'),
      version: z.string().datetime().nullable().optional().describe('updatedAt as replenishment-setup showed it (null: no saved settings); the change is refused when they changed since'),
      minStock: units.optional().describe('low-level: the low level in units; null clears it'),
      reorderPoint: units.optional().describe('reorder: order when this many units are left; null: Nexus works it out'),
      reorderQuantity: units.optional().describe('reorder: the units to order; null: Nexus works it out'),
      supplierId: idArg.nullable().optional().describe('reorder: the supplier it is ordered from (it must supply the product); null: none'),
    }).strict()).min(1).max(MAX_PRODUCTS).describe(`the products, 1 to ${MAX_PRODUCTS}, each with only what changes`),
  }),
  reversibility: 'full',
  alwaysPersonFor: personLockOf('set-reorder-settings'),
  undo: {
    async current(change) {
      const after = (change.after ?? {}) as { products?: SettingState }
      if (!after.products) return null
      const rules = new Map((await listRules({ productIds: after.products.map((p) => p.productId) })).items.map((r) => [r.productId, r]))
      return {
        products: after.products.map(({ productId, ...fields }) => {
          const { preferredSupplierId, ...now } = rules.get(productId) ?? defaultRule(productId)
          const values: Record<string, unknown> = { ...now, supplierId: preferredSupplierId }
          return { productId, ...Object.fromEntries(Object.keys(fields).map((key) => [key, values[key] ?? null])) }
        }),
      }
    },
    request(change: ToolChange) {
      const before = (change.before ?? {}) as { action?: string; products?: SettingState }
      return before.action && before.products ? { tool: 'set-reorder-settings', args: { action: before.action, items: before.products } } : { refusal: 'This change does not say what to put back.' }
    },
  },
  description:
    'Change how products are reordered, as the Replenishment page does: the low level (action low-level), or the reorder point, '
    + 'the order units and the supplier (action reorder). Read replenishment-setup first. Nothing is ordered. A person always decides '
    + 'reorder, because automatic orders count with it. Whether Nexus orders by itself is never changed here: a person sets that in '
    + `Nexus. ${WAITS}`,
  handler: (args) => answer(async () => ({ ok: true, preview: (await planSettings(args as unknown as SettingArgs)).preview })),
  execute: (args, ctx) => answer(async () => {
    const a = args as unknown as SettingArgs
    const { rows, preview } = await planSettings(a)
    const stale = staleRefusal(ctx.approvedPreview, preview, SETTING_MATERIAL, 'a reorder setting')
    if (stale) throw new Wrong(stale)
    const { saved, notSaved } = await saveRules({
      actor: ctx.userId ?? null,
      rows: rows.map((r) => {
        const { supplierId, ...fields } = side(r.changes, 'to')
        const patch: RulePatch = { ...fields, ...('supplierId' in r.changes ? { preferredSupplierId: supplierId as string | null } : {}) }
        return { productId: r.productId, expectedUpdatedAt: r.version, ...patch }
      }),
    })
    const skuOf = new Map(rows.map((r) => [r.productId, r.sku]))
    const left = notSaved.map((n) => `${skuOf.get(n.productId)}: ${n.error}`)
    if (!saved.length) throw new Wrong(`Not changed: ${left.slice(0, 10).join('; ')}`)
    const done = new Set(saved.map((s) => s.productId))
    const state = (which: 'from' | 'to') => rows.filter((r) => done.has(r.productId)).map((r) => ({ productId: r.productId, ...side(r.changes, which) }))
    return { ok: true, data: { changed: saved.length, ...(left.length ? { notChanged: left } : {}) }, change: { before: { action: a.action, products: state('from') }, after: { products: state('to') } } }
  }),
}

/* ── set-retail-event ─────────────────────────────────────────────────────────────────────────── */

const EVENT_ACTIONS = ['create', 'change', 'delete'] as const
const EVENT_KEYS = ['name', 'startDate', 'endDate', 'channel', 'marketplace', 'productType', 'expectedLift', 'prepLeadTimeDays', 'isActive', 'description'] as const
interface EventArgs extends Record<string, unknown> { action: (typeof EVENT_ACTIONS)[number]; eventId?: string; version?: string }
const EVENT_FIELDS = { create: EVENT_KEYS, change: ['eventId', 'version', ...EVENT_KEYS], delete: ['eventId', 'version'] }
const EVENT_NEEDS = { create: ['name', 'startDate', 'endDate', 'expectedLift'], change: ['eventId'], delete: ['eventId'] }
const EVENT_MATERIAL = ['action', 'event', 'changes'] as const

async function eventNow(id: string) {
  const row = await prisma.retailEvent.findUnique({ where: { id }, include: { _count: { select: { priceActions: true } } } })
  return row ? { dto: toEventDto(row), readOnly: readOnlyReason({ source: row.source, priceActionCount: row._count.priceActions }) } : null
}
const eventFields = (event: Record<string, unknown>) => Object.fromEntries(EVENT_KEYS.map((key) => [key, event[key] ?? null]))

/** Stored fields as the arguments that write them: no channel is ALL. */
const askFields = (fields: Record<string, unknown>) => ({ ...fields, ...('channel' in fields ? { channel: fields.channel ?? 'ALL' } : {}) })

async function planEvent(a: EventArgs) {
  checkFields(a, EVENT_FIELDS, EVENT_NEEDS)
  const found = a.action === 'create' ? null : await eventNow(a.eventId!)
  if (a.action !== 'create' && !found) throw new Wrong('Event not found')
  if (found?.readOnly) throw new Wrong(`${found.dto.name} is not an own event: ${found.readOnly === 'PRICING' ? 'it sets sale prices' : found.readOnly === 'AUTOMATION' ? 'an ads rule made it' : 'it is a calendar event'}. A person changes it in Pricing.`)
  if (found && a.version !== undefined && new Date(a.version).getTime() !== new Date(found.dto.updatedAt).getTime()) throw new Wrong(`${found.dto.name} changed since you read it. Read it again with replenishment-setup (events).`)
  const body = Object.fromEntries(EVENT_KEYS.filter((key) => a[key] !== undefined).map((key) => [key, key === 'channel' && a[key] === 'ALL' ? null : a[key]]))
  const before = found ? eventFields(found.dto) : {}
  let after: Record<string, unknown> = { ...eventFields({ prepLeadTimeDays: 30, isActive: true }), ...before }
  if (a.action !== 'delete') {
    // The page's own checks, before a person is asked.
    const typed = parseEventFields(a.action === 'create' ? body : { ...body, expectedUpdatedAt: found!.dto.updatedAt }, a.action === 'create' ? 'create' : 'update') as Record<string, unknown>
    for (const key of EVENT_KEYS) if (key in typed) after[key] = typed[key] instanceof Date ? (typed[key] as Date).toISOString().slice(0, 10) : typed[key]
    if (String(after.endDate) < String(after.startDate)) throw new Wrong('endDate must be on or after startDate.')
  }
  const changes = a.action === 'change' ? changesOf(before, after) : {}
  if (a.action === 'change' && !Object.keys(changes).length) throw new Wrong('Nothing to change: the event says that already.')
  const lifted = Number(after.expectedLift) > 1 && after.isActive ? await prisma.product.count({ where: { isParent: false, status: 'ACTIVE', ...(after.productType ? { productType: String(after.productType) } : {}) } }) : 0
  const effect = !after.isActive ? 'It is switched off, so it changes no suggestion.'
    : lifted ? `From ${after.startDate} to ${after.endDate} Nexus expects ${after.expectedLift} times the normal sales of ${lifted} product${lifted === 1 ? '' : 's'}, and suggests to order more before it.`
      : 'It raises no forecast.'
  const summary = {
    create: `A new sales event, ${after.name}. ${effect}`,
    change: `The sales event ${found?.dto.name} changes. ${effect}`,
    delete: `The sales event ${found?.dto.name} is deleted for good. Nexus does not expect more sales for it any more. An undo makes it again as a new event.`,
  }[a.action]
  return {
    found, body, changes,
    preview: {
      action: a.action, summary,
      event: { ...(found ? { eventId: found.dto.id, version: found.dto.updatedAt } : {}), ...after },
      ...(a.action === 'change' ? { changes } : {}),
      note: `${NOT_YET} No price changes and nothing is ordered here. Where a person switched on automatic orders, they count with this forecast. channel and marketplace are shown only: the forecast goes up for every channel.`,
    },
  }
}

const setRetailEvent: AgentTool = {
  ...contract,
  name: 'set-retail-event',
  title: 'Set a sales event',
  input: z.object({
    action: z.preprocess(lower, z.enum(EVENT_ACTIONS)).describe('create, change or delete an own sales event'),
    eventId: idArg.optional().describe('change, delete: the event (replenishment-setup, view events, lists them)'),
    version: z.string().datetime().optional().describe('change, delete: updatedAt as you read it; the change is refused when the event changed since'),
    name: z.string().trim().min(1).max(200).optional().describe('its name'),
    startDate: dayArg.optional().describe('the first day, YYYY-MM-DD'),
    endDate: dayArg.optional().describe('the last day, YYYY-MM-DD'),
    expectedLift: z.number().gt(0).max(99.99).optional().describe('how many times the normal sales: 2 = twice, 1 = no change'),
    prepLeadTimeDays: z.number().int().min(0).max(365).optional().describe('days before the start that the goods must be ordered (30 when not given)'),
    productType: z.string().trim().max(200).nullable().optional().describe('only this product type; null: every product'),
    channel: z.preprocess(upper, z.enum(['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY', 'WOOCOMMERCE', 'ALL'])).optional().describe('a channel, shown on the event only'),
    marketplace: z.preprocess(upper, z.string().max(64).nullable()).optional().describe('a market, shown on the event only; null: all'),
    isActive: z.boolean().optional().describe('false switches the event off and keeps it'),
    description: z.string().trim().max(2000).nullable().optional().describe('a note; null clears it'),
  }),
  reversibility: 'partial',
  alwaysPersonFor: personLockOf('set-retail-event'),
  undo: {
    async current(change) {
      const after = (change.after ?? {}) as { eventId?: string; fields?: Record<string, unknown> }
      if (!after.eventId) return null
      const now = await eventNow(after.eventId)
      if (!now) return { eventId: after.eventId, deleted: true }
      const fields = eventFields(now.dto)
      return { eventId: after.eventId, fields: Object.fromEntries(Object.keys(after.fields ?? fields).map((key) => [key, fields[key]])) }
    },
    request(change: ToolChange) {
      const before = (change.before ?? {}) as { action?: string; fields?: Record<string, unknown> }
      const after = (change.after ?? {}) as { eventId?: string }
      if (before.action === 'create' && after.eventId) return { tool: 'set-retail-event', args: { action: 'delete', eventId: after.eventId } }
      if (before.action === 'change' && before.fields && after.eventId) return { tool: 'set-retail-event', args: { action: 'change', eventId: after.eventId, ...askFields(before.fields) } }
      if (before.action === 'delete' && before.fields) return { tool: 'set-retail-event', args: { action: 'create', ...askFields(before.fields) } }
      return { refusal: 'This change does not say what to put back.' }
    },
  },
  description:
    'Make, change or delete an own sales event: days when Nexus expects more sales, so that it suggests to order more before them. '
    + 'It sets no price and orders nothing. Events of the calendar, of Pricing and of an ads rule are refused. A person always decides, '
    + `because automatic orders count with the forecast. ${WAITS}`,
  handler: (args) => answer(async () => ({ ok: true, preview: (await planEvent(args as unknown as EventArgs)).preview })),
  execute: (args, ctx) => answer(async () => {
    const a = args as unknown as EventArgs
    const { found, body, changes, preview } = await planEvent(a)
    const stale = staleRefusal(ctx.approvedPreview, preview, EVENT_MATERIAL, found?.dto.name ?? 'the event')
    if (stale) throw new Wrong(stale)
    const actor = ctx.userId ?? undefined
    if (a.action === 'create') {
      const { event } = await createRetailEvent(body, actor)
      return { ok: true, data: { eventId: event.id, name: event.name }, change: { before: { action: a.action }, after: { eventId: event.id, fields: eventFields(event) } } }
    }
    if (a.action === 'delete') {
      await deleteRetailEvent(found!.dto.id, found!.dto.updatedAt, actor)
      return { ok: true, data: { eventId: found!.dto.id, deleted: true }, change: { before: { action: a.action, fields: eventFields(found!.dto) }, after: { eventId: found!.dto.id, deleted: true } } }
    }
    const { event } = await updateRetailEvent(found!.dto.id, { ...body, expectedUpdatedAt: found!.dto.updatedAt }, actor)
    return { ok: true, data: { eventId: event.id, changed: Object.keys(changes) }, change: { before: { action: a.action, fields: side(changes, 'from') }, after: { eventId: event.id, fields: side(changes, 'to') } } }
  }),
}

/* ── run-supply-scenario ──────────────────────────────────────────────────────────────────────── */

const SCENARIO_ACTIONS = ['create', 'change', 'run'] as const
const KINDS = Object.keys(PARAM_KEYS_BY_KIND) as [ScenarioKind, ...ScenarioKind[]]
interface ScenarioArgs extends Record<string, unknown> {
  action: (typeof SCENARIO_ACTIONS)[number]
  scenarioId?: string; version?: string; kind?: ScenarioKind; name?: string; description?: string | null; horizonDays?: number; params?: Record<string, unknown>
}
const SCENARIO_FIELDS = { create: ['kind', 'name', 'description', 'horizonDays', 'params'], change: ['scenarioId', 'version', 'name', 'description', 'horizonDays', 'params'], run: ['scenarioId', 'version'] }
const SCENARIO_NEEDS = { create: ['kind', 'name', 'params'], change: ['scenarioId'], run: ['scenarioId'] }
/** Without it a what-if of that kind asks nothing. */
const KIND_NEEDS: Record<ScenarioKind, string> = { PROMOTIONAL_UPLIFT: 'upliftPct', LEAD_TIME_DISRUPTION: 'extraDays', SUPPLIER_SWAP: 'targetSupplierId' }
const SCENARIO_MATERIAL = ['action', 'scenario', 'changes'] as const
const scenarioFields = (s: { name: string; description: string | null; horizonDays: number; params: unknown }) =>
  ({ name: s.name, description: s.description, horizonDays: s.horizonDays, ...((s.params ?? {}) as Record<string, unknown>) })
const TOP = ['name', 'description', 'horizonDays']

async function planScenarioCall(a: ScenarioArgs) {
  checkFields(a, SCENARIO_FIELDS, SCENARIO_NEEDS)
  const found = a.action === 'create' ? null : await readScenario(a.scenarioId!)
  if (a.action !== 'create' && !found) throw new Wrong('Scenario not found')
  if (found && a.version !== undefined && new Date(a.version).getTime() !== found.updatedAt.getTime()) throw new Wrong(`${found.name} changed since you read it. Read it again with replenishment-setup (scenarios).`)
  const kind = (found?.kind ?? a.kind) as ScenarioKind
  const { name, description, horizonDays, params } = a
  const patch = Object.fromEntries(Object.entries({ name, description, horizonDays, params }).filter(([, value]) => value !== undefined))
  const typed = parseScenarioPatch(patch)
  const merged = mergeScenarioParams(kind, found?.params ?? {}, typed.params ?? {}) as Record<string, unknown>
  const supplier = (merged.supplierId ?? merged.targetSupplierId) as string | undefined
  const supplierName = supplier ? (await prisma.supplier.findUnique({ where: { id: supplier }, select: { name: true } }))?.name : undefined
  if (a.action !== 'run') {
    if (merged[KIND_NEEDS[kind]] === undefined) throw new Wrong(`A ${kind} what-if needs params.${KIND_NEEDS[kind]}.`)
    if (supplier && !supplierName) throw new Wrong('Supplier not found')
  }
  const before = found ? scenarioFields(found) : {}
  const after = scenarioFields({ name: typed.name ?? found?.name ?? '', description: typed.description !== undefined ? typed.description : found?.description ?? null, horizonDays: typed.horizonDays ?? found?.horizonDays ?? 90, params: merged })
  // A param that was taken away is a change too: to nothing.
  const changes = a.action === 'change' ? changesOf(before, { ...Object.fromEntries(Object.keys(before).map((key) => [key, null])), ...after }) : {}
  if (a.action === 'change' && !Object.keys(changes).length) throw new Wrong('Nothing to change: the what-if says that already.')
  const summary = {
    create: `A new what-if, ${after.name}. It is saved, not run.`,
    change: `The what-if ${found?.name} changes. Its earlier results stay as they are.`,
    run: `Nexus counts the what-if ${found?.name} with today's reorder suggestions and keeps the result.`,
  }[a.action]
  return {
    found, kind, merged, typed, changes,
    preview: {
      action: a.action, summary,
      scenario: { ...(found ? { scenarioId: found.id, version: found.updatedAt.toISOString() } : {}), kind, ...after, ...(supplierName ? { supplierName } : {}) },
      ...(a.action === 'change' ? { changes } : {}),
      note: `${NOT_YET} A what-if changes no suggestion, no setting and no order.`,
    },
  }
}

const runSupplyScenario: AgentTool = {
  ...contract,
  name: 'run-supply-scenario',
  title: 'Make or run a what-if',
  input: z.object({
    action: z.preprocess(lower, z.enum(SCENARIO_ACTIONS)).describe('create (save a what-if), change, or run (count it with today\'s suggestions)'),
    scenarioId: idArg.optional().describe('change, run: the what-if (replenishment-setup, view scenarios, lists them)'),
    version: z.string().datetime().optional().describe('change, run: updatedAt as you read it; refused when the what-if changed since'),
    kind: z.preprocess(upper, z.enum(KINDS)).optional().describe('create: PROMOTIONAL_UPLIFT (sales go up or down), LEAD_TIME_DISRUPTION (goods come later) or SUPPLIER_SWAP (buy from another supplier)'),
    name: z.string().trim().min(1).max(200).optional().describe('its name'),
    description: z.string().trim().max(2000).nullable().optional().describe('a note; null clears it'),
    horizonDays: z.number().int().min(1).max(730).optional().describe('how many days it looks ahead (90 when not given)'),
    params: z.object({
      upliftPct: z.number().min(-100).max(10_000).nullable().optional().describe('PROMOTIONAL_UPLIFT: 50 = half more sales, -50 = half the sales'),
      extraDays: z.number().int().min(0).max(365).nullable().optional().describe('LEAD_TIME_DISRUPTION: days later'),
      supplierId: idArg.nullable().optional().describe('LEAD_TIME_DISRUPTION: only this supplier'),
      targetSupplierId: idArg.nullable().optional().describe('SUPPLIER_SWAP: the supplier to buy from'),
      skuFilter: z.array(z.string().trim().min(1).max(200)).max(250).nullable().optional().describe('only these SKUs; a * at the end matches a beginning'),
      brandFilter: z.array(z.string().trim().max(200)).max(100).nullable().optional().describe('only the SKUs of these brands; an empty text = the SKUs without a brand'),
      fromDate: dayArg.nullable().optional().describe('the first day it holds, YYYY-MM-DD'),
      toDate: dayArg.nullable().optional().describe('the last day it holds, YYYY-MM-DD'),
    }).strict().optional().describe('create, change: what if; null takes one away'),
  }),
  reversibility: 'partial',
  undo: {
    async current(change) {
      const after = (change.after ?? {}) as { scenarioId?: string; runId?: string; fields?: Record<string, unknown> }
      if (!after.scenarioId) return null
      const now = await prisma.scenario.findUnique({ where: { id: after.scenarioId } })
      if (!now) return null
      if (after.runId) return { scenarioId: now.id, runId: after.runId }
      const fields: Record<string, unknown> = scenarioFields(now)
      return { scenarioId: now.id, fields: Object.fromEntries(Object.keys(after.fields ?? {}).map((key) => [key, fields[key] ?? null])) }
    },
    request(change: ToolChange) {
      const before = (change.before ?? {}) as { action?: string; fields?: Record<string, unknown> }
      const after = (change.after ?? {}) as { scenarioId?: string }
      if (before.action !== 'change' || !before.fields || !after.scenarioId) return { refusal: 'A what-if or its result changes nothing real: it can stay. A new what-if is changed with run-supply-scenario.' }
      const params = Object.fromEntries(Object.entries(before.fields).filter(([key]) => !TOP.includes(key)))
      return { tool: 'run-supply-scenario', args: { action: 'change', scenarioId: after.scenarioId, ...Object.fromEntries(Object.entries(before.fields).filter(([key]) => TOP.includes(key))), ...(Object.keys(params).length ? { params } : {}) } }
    },
  },
  description:
    'Make, change or run a what-if of the Replenishment page: what to order if sales go up, goods come later, or another supplier is '
    + 'used. It changes no suggestion, no setting and no order. After a run, replenishment-setup with scenarioId and runId shows the '
    + `result per SKU. Nothing here deletes a what-if. ${WAITS}`,
  handler: (args) => answer(async () => ({ ok: true, preview: (await planScenarioCall(args as unknown as ScenarioArgs)).preview })),
  execute: (args, ctx) => answer(async () => {
    const a = args as unknown as ScenarioArgs
    const { found, kind, merged, typed, changes, preview } = await planScenarioCall(a)
    const stale = staleRefusal(ctx.approvedPreview, preview, SCENARIO_MATERIAL, found?.name ?? 'the what-if')
    if (stale) throw new Wrong(stale)
    if (a.action === 'create') {
      // Saved, as the page saves it: so it is in the page's list.
      const made = await createScenario({ name: typed.name, description: typed.description, kind, params: merged, horizonDays: typed.horizonDays, isSaved: true })
      return { ok: true, data: { scenarioId: made.id, next: 'Run it with action run.' }, change: { before: { action: a.action }, after: { scenarioId: made.id, fields: { name: made.name } } } }
    }
    if (a.action === 'run') {
      const run = await executeScenarioRun({ scenarioId: found!.id })
      if (run.status === 'FAILED') throw new Wrong(`The what-if did not run: ${(run.errorMessage ?? 'no reason given').slice(0, 300)}`)
      return { ok: true, data: { scenarioId: found!.id, runId: run.runId, summary: run.output?.summary, warnings: run.output?.warnings }, change: { before: { action: a.action }, after: { scenarioId: found!.id, runId: run.runId } } }
    }
    const { name, description, horizonDays, params } = typed
    const body = Object.fromEntries(Object.entries({ name, description, horizonDays, params, expectedUpdatedAt: found!.updatedAt.toISOString() }).filter(([, value]) => value !== undefined))
    await updateScenario(found!.id, body, ctx.userId ?? undefined)
    return { ok: true, data: { scenarioId: found!.id, changed: Object.keys(changes) }, change: { before: { action: a.action, fields: side(changes, 'from') }, after: { scenarioId: found!.id, fields: side(changes, 'to') } } }
  }),
}

export const REORDER_CHANGE_TOOLS: AgentTool[] = [setReorderSettings, setRetailEvent, runSupplyScenario]

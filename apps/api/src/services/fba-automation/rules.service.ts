/**
 * FBA automation (visual pass B5c) — rules (create / change / soft delete), the run log, a SKU's history and the home
 * read. Spec: visual/notes/P3-backend.md PR5c, P2-fba-spec.md §B4–B5.
 *
 * A rule: name, scope (BUSINESS › BRAND › SKU: the most specific wins), one market, 1–2 From warehouses (in order),
 * filters, trigger, day overrides, caps. A new rule starts OFF; delete is soft (runs keep pointing at it) and expires
 * its open cards.
 * FB-11: levels Off · Watch (stored OBSERVE; WATCH or OBSERVE accepted, WATCH answered) · Propose · Auto within limits
 * (the server switch NEXUS_ENABLE_FBA_AUTO_LEVEL=1 AND the Owner, else refused). A rule's own `limits` and its per-SKU cap
 * may only be lower than the business limits (auto-limits.service.ts).
 */
import { Prisma, type FbaAutomationRule } from '@prisma/client'
import { FBA_SETTING_MAX_DAYS, isFbaPackMode, isFbaRounding } from '@nexus/shared/fba-send-qty'
import prisma from '../../db.js'
import { engineEnv, engineMode } from '../automation/engine-switch.service.js'
import { fbaRuleLimitsOf, type FbaAutoLimits } from '@nexus/shared/fba-limits'
import {
  FBA_AUTO_RUN_AT_DEFAULT, FBA_AUTO_SCOPES, FbaAutoError, assertMayTurnOnAuto, fbaAutoLevelEnabled, fbaLevelIn, fbaLevelOut,
  isFbaAutoLevel, isRunAt, linesOf, nextRunAt, publishProposalChanged, romeDay, dayDate, addDays, assertNotChanged, changedError,
  expectedUpdatedAtOf, withoutExpect, type FbaAutoActor, type FbaAutoLevel,
} from './common.js'
import { checkedRuleLimits, checkedRuleSkuCap } from './auto-limits.service.js'
import { bookingWindowsFor, sendBookingView } from '../fba-inbound/booking.service.js'
import { overridesOf, triggerOf } from './rule-shape.js'
import { lineProducts, productOf } from '../supply/inbound-line-product.js'

/* ── rules ────────────────────────────────────────────────────────────────────────────────────── */

export interface RuleView {
  id: string; name: string; level: string; scope: string; market: string; fromLocationIds: string[]
  from: Array<{ id: string; code: string | null }>
  brands: string[]; productTypes: string[]; productIds: string[]
  trigger: ReturnType<typeof triggerOf>; overrides: ReturnType<typeof overridesOf>
  maxUnitsPerSku: number | null; minLineUnits: number | null; minDraftUnits: number | null; note: string | null
  /** FB-11: this rule's own limits (only ever lower than the business's). */
  limits: Partial<FbaAutoLimits>
  createdBy: string; updatedBy: string | null; createdAt: string; updatedAt: string
  lastRun: { id: string; status: string; kind: string; runDay: string; skipReason: string | null; counts: unknown; finishedAt: string | null } | null
}

const refused = (message: string) => new FbaAutoError('REFUSED', message)
const intOrNull = (v: unknown, field: string, min: number, max: number): number | null => {
  if (v === null || v === undefined || v === '') return null
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw refused(`${field} must be a whole number ${min}–${max}, or empty`)
  return v
}
const strings = (v: unknown, field: string, max = 200): string[] => {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v) || v.some((s) => typeof s !== 'string')) throw refused(`${field} must be a list of words`)
  const list = [...new Set((v as string[]).map((s) => s.trim()).filter(Boolean))]
  if (list.length > max) throw refused(`${field}: at most ${max}`)
  return list
}

function checkedTrigger(v: unknown): Prisma.InputJsonValue {
  if (v === undefined || v === null) return { reorderPoint: true, unitsAtOrBelow: null, coverAtOrBelowDays: null }
  if (typeof v !== 'object' || Array.isArray(v)) throw refused('trigger must be { reorderPoint, unitsAtOrBelow, coverAtOrBelowDays }')
  const t = v as Record<string, unknown>
  if (t.reorderPoint !== undefined && typeof t.reorderPoint !== 'boolean') throw refused('trigger.reorderPoint is true or false')
  const out = {
    reorderPoint: t.reorderPoint === true,
    unitsAtOrBelow: intOrNull(t.unitsAtOrBelow, 'trigger.unitsAtOrBelow', 0, 1_000_000),
    coverAtOrBelowDays: intOrNull(t.coverAtOrBelowDays, 'trigger.coverAtOrBelowDays', 0, FBA_SETTING_MAX_DAYS),
  }
  if (!out.reorderPoint && out.unitsAtOrBelow === null && out.coverAtOrBelowDays === null) throw refused('Set at least one trigger')
  return out
}

function checkedOverrides(v: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (v === undefined || v === null) return Prisma.DbNull
  if (typeof v !== 'object' || Array.isArray(v)) throw refused('overrides must be an object')
  const o = v as Record<string, unknown>
  const allowed = ['daysToAmazon', 'safetyDays', 'targetCoverDays', 'keepBackDays', 'packMode', 'rounding']
  const extra = Object.keys(o).filter((k) => !allowed.includes(k))
  if (extra.length) throw refused(`overrides: unknown ${extra.join(', ')}`)
  const out: Record<string, unknown> = {}
  for (const key of ['daysToAmazon', 'safetyDays', 'targetCoverDays', 'keepBackDays']) {
    const n = intOrNull(o[key], `overrides.${key}`, 0, FBA_SETTING_MAX_DAYS)
    if (n !== null) out[key] = n
  }
  if (o.packMode != null) { if (!isFbaPackMode(o.packMode)) throw refused('overrides.packMode: CASE_AND_LOOSE, CASE_ONLY or LOOSE_ONLY'); out.packMode = o.packMode }
  if (o.rounding != null) { if (!isFbaRounding(o.rounding)) throw refused('overrides.rounding: UP, DOWN or NEAREST'); out.rounding = o.rounding }
  return Object.keys(out).length ? (out as Prisma.InputJsonValue) : Prisma.DbNull
}

async function checkedFroms(v: unknown): Promise<string[]> {
  const ids = strings(v, 'fromLocationIds', 2)
  if (ids.length === 0) throw refused('Name 1 or 2 From warehouses (fromLocationIds)')
  const found = await prisma.stockLocation.findMany({ where: { id: { in: ids }, type: 'WAREHOUSE', isActive: true }, select: { id: true } })
  const missing = ids.filter((id) => !found.some((f) => f.id === id))
  if (missing.length) throw refused(`Not an active warehouse: ${missing.join(', ')}`)
  return ids
}

async function checkedMarket(v: unknown): Promise<string> {
  const code = typeof v === 'string' ? v.trim().toUpperCase() : ''
  if (!/^[A-Z]{2}$/.test(code)) throw refused('market must be a two-letter Amazon market, e.g. IT')
  const market = await prisma.marketplace.findFirst({ where: { channel: 'AMAZON', code, isActive: true }, select: { id: true } })
  if (!market) throw refused(`No active Amazon ${code} market in this business`)
  return code
}

async function checkedProducts(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return ids
  const found = await prisma.product.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true } })
  const missing = ids.filter((id) => !found.some((f) => f.id === id))
  if (missing.length) throw refused(`Product not found: ${missing.slice(0, 5).join(', ')}`)
  return ids
}

type RuleInput = Record<string, unknown>

/** A rule as sent, checked and shaped for its row (reads only; `current` = the rule it changes, null = a new one). */
export async function checkedRule(body: RuleInput, current: Prisma.FbaAutomationRuleGetPayload<{ select: { scope: true; brands: true; productIds: true } }> | null) {
  const data: Record<string, unknown> = {}
  if (!current || body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 80) throw refused('name: 1–80 characters')
    data.name = body.name.trim()
  }
  if (!current || body.scope !== undefined) {
    const scope = body.scope ?? 'BUSINESS'
    if (!(FBA_AUTO_SCOPES as readonly unknown[]).includes(scope)) throw refused(`scope: ${FBA_AUTO_SCOPES.join(', ')}`)
    data.scope = scope
  }
  if (!current || body.market !== undefined) data.market = await checkedMarket(body.market)
  if (!current || body.fromLocationIds !== undefined) data.fromLocationIds = await checkedFroms(body.fromLocationIds)
  if (!current || body.brands !== undefined) data.brands = strings(body.brands, 'brands')
  if (!current || body.productTypes !== undefined) data.productTypes = strings(body.productTypes, 'productTypes')
  if (!current || body.productIds !== undefined) data.productIds = await checkedProducts(strings(body.productIds, 'productIds', 2000))
  if (!current || body.trigger !== undefined) data.trigger = checkedTrigger(body.trigger)
  if (!current || body.overrides !== undefined) data.overrides = checkedOverrides(body.overrides)
  for (const key of ['maxUnitsPerSku', 'minLineUnits', 'minDraftUnits'] as const) {
    if (!current || body[key] !== undefined) data[key] = intOrNull(body[key], key, 1, 100_000)
  }
  if (body.maxUnitsPerSku !== undefined) await checkedRuleSkuCap(data.maxUnitsPerSku as number | null)
  if (!current || body.limits !== undefined) data.limits = await checkedRuleLimits(body.limits)
  if (body.note !== undefined) {
    if (body.note !== null && (typeof body.note !== 'string' || body.note.length > 300)) throw refused('note: up to 300 characters')
    data.note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null
  }
  const scope = (data.scope ?? current?.scope) as string
  const brands = (data.brands ?? current?.brands ?? []) as string[]
  const productIds = (data.productIds ?? current?.productIds ?? []) as string[]
  if (scope === 'BRAND' && brands.length === 0) throw refused('A brand rule names at least one brand')
  if (scope === 'SKU' && productIds.length === 0) throw refused('A SKU rule names at least one product')
  return data
}

function ruleView(rule: FbaAutomationRule, codes: Map<string, string>, lastRun: RuleView['lastRun']): RuleView {
  return {
    id: rule.id, name: rule.name, level: fbaLevelOut(rule.level), scope: rule.scope, market: rule.market, fromLocationIds: rule.fromLocationIds,
    from: rule.fromLocationIds.map((id) => ({ id, code: codes.get(id) ?? null })),
    brands: rule.brands, productTypes: rule.productTypes, productIds: rule.productIds,
    trigger: triggerOf(rule.trigger), overrides: overridesOf(rule.overrides),
    maxUnitsPerSku: rule.maxUnitsPerSku, minLineUnits: rule.minLineUnits, minDraftUnits: rule.minDraftUnits, note: rule.note,
    limits: fbaRuleLimitsOf(rule.limits),
    createdBy: rule.createdBy, updatedBy: rule.updatedBy, createdAt: rule.createdAt.toISOString(), updatedAt: rule.updatedAt.toISOString(), lastRun,
  }
}

export async function listRules(): Promise<RuleView[]> {
  const rules = await prisma.fbaAutomationRule.findMany({ where: { deletedAt: null }, orderBy: [{ scope: 'asc' }, { name: 'asc' }] })
  if (rules.length === 0) return []
  const [locations, runs] = await Promise.all([
    prisma.stockLocation.findMany({ where: { id: { in: [...new Set(rules.flatMap((r) => r.fromLocationIds))] } }, select: { id: true, code: true } }),
    prisma.fbaAutomationRun.findMany({
      where: { ruleId: { in: rules.map((r) => r.id) } }, orderBy: [{ startedAt: 'desc' }], distinct: ['ruleId'],
      select: { id: true, ruleId: true, status: true, kind: true, runDay: true, skipReason: true, counts: true, finishedAt: true },
    }),
  ])
  const codes = new Map(locations.map((l) => [l.id, l.code]))
  return rules.map((rule) => {
    const run = runs.find((r) => r.ruleId === rule.id)
    return ruleView(rule, codes, run ? { id: run.id, status: run.status, kind: run.kind, runDay: run.runDay.toISOString().slice(0, 10), skipReason: run.skipReason, counts: run.counts, finishedAt: run.finishedAt?.toISOString() ?? null } : null)
  })
}

async function oneRule(id: string): Promise<RuleView> {
  const rule = (await listRules()).find((r) => r.id === id)
  if (!rule) throw new FbaAutoError('NOT_FOUND', 'FBA automation rule not found')
  return rule
}

const nameTaken = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'

/** A new rule — always OFF until a person switches it on. */
export async function createRule(body: RuleInput, who: FbaAutoActor): Promise<RuleView> {
  if (!body || typeof body !== 'object') throw refused('Send the rule')
  const data = await checkedRule(body, null)
  try {
    const created = await prisma.fbaAutomationRule.create({ data: { ...(data as Prisma.FbaAutomationRuleUncheckedCreateInput), level: 'OFF', createdBy: who.actor }, select: { id: true } })
    return oneRule(created.id)
  } catch (error) {
    if (nameTaken(error)) throw new FbaAutoError('CONFLICT', `A rule named "${String(data.name)}" exists`)
    throw error
  }
}

/**
 * Change a rule; `level` OFF | WATCH (= OBSERVE) | PROPOSE | AUTO (the business level still caps it). AUTO: the server
 * switch and the Owner (assertMayTurnOnAuto), else REFUSED / FORBIDDEN.
 */
export async function updateRule(id: string, rawBody: RuleInput, who: FbaAutoActor): Promise<RuleView> {
  if (!rawBody || typeof rawBody !== 'object') throw refused('Send what changes')
  // FB-17d: `expectUpdatedAt` (the rule's updatedAt the editor read) refuses a save over a newer one — 409 CHANGED.
  const expected = expectedUpdatedAtOf(rawBody)
  const body = withoutExpect(rawBody)
  const current = await prisma.fbaAutomationRule.findFirst({ where: { id, deletedAt: null }, select: { scope: true, brands: true, productIds: true, updatedAt: true, updatedBy: true } })
  if (!current) throw new FbaAutoError('NOT_FOUND', 'FBA automation rule not found')
  assertNotChanged(expected, current.updatedAt, 'the rule', current.updatedBy)
  const data = await checkedRule(body, current)
  if (body.level !== undefined) {
    const level = fbaLevelIn(body.level)
    if (!level) throw refused('level: OFF, WATCH, PROPOSE or AUTO (Auto within limits)')
    if (level === 'AUTO') assertMayTurnOnAuto(who)
    data.level = level
  }
  try {
    const write = { ...(data as Prisma.FbaAutomationRuleUncheckedUpdateInput), updatedBy: who.actor }
    if (expected === undefined) await prisma.fbaAutomationRule.update({ where: { id }, data: write })
    else {
      // The rule as read, or nothing: a save in between loses here, never overwritten.
      const { count } = await prisma.fbaAutomationRule.updateMany({ where: { id, deletedAt: null, updatedAt: current.updatedAt }, data: write })
      if (count === 0) throw changedError('the rule', null)
    }
  } catch (error) {
    if (nameTaken(error)) throw new FbaAutoError('CONFLICT', `A rule named "${String(data.name)}" exists`)
    throw error
  }
  return oneRule(id)
}

/** Soft delete: the rule stops (OFF, deletedAt) and its open cards expire; runs and approved cards keep their history. */
export async function deleteRule(id: string, who: FbaAutoActor): Promise<{ id: string; deleted: true }> {
  await prisma.$transaction(async (tx) => {
    const rule = await tx.fbaAutomationRule.findFirst({ where: { id, deletedAt: null }, select: { id: true, name: true } })
    if (!rule) throw new FbaAutoError('NOT_FOUND', 'FBA automation rule not found')
    // The name is free again for a new rule.
    await tx.fbaAutomationRule.update({ where: { id }, data: { deletedAt: new Date(), level: 'OFF', updatedBy: who.actor, name: `${rule.name} (deleted ${id.slice(-6)})` } })
    const open = await tx.fbaAutomationProposal.findMany({ where: { ruleId: id, status: { in: ['PENDING', 'OBSERVED'] } }, select: { id: true, lines: true } })
    for (const card of open) {
      await tx.fbaAutomationProposal.update({ where: { id: card.id }, data: { status: 'EXPIRED' } })
      await publishProposalChanged(tx, { id: card.id, ruleId: id, status: 'EXPIRED', planId: null, lines: linesOf(card.lines) })
    }
  })
  return { id, deleted: true }
}

/* ── runs ─────────────────────────────────────────────────────────────────────────────────────── */

export async function listRuns(q: { ruleId?: string | null; cursor?: string | null; limit?: number | null; days?: number | null }) {
  const limit = Math.min(100, Math.max(1, Number.isInteger(q.limit) ? q.limit! : 30))
  const where: Prisma.FbaAutomationRunWhereInput = {
    ...(q.ruleId ? { ruleId: q.ruleId } : {}),
    ...(q.days ? { runDay: { gte: dayDate(addDays(romeDay(new Date()), -Math.min(90, Math.max(1, q.days)))) } } : {}),
  }
  const rows = await prisma.fbaAutomationRun.findMany({
    where, orderBy: [{ startedAt: 'desc' }, { id: 'desc' }], take: limit + 1, ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    include: { rule: { select: { name: true, market: true } }, proposals: { select: { id: true, status: true, units: true, fromLocationId: true, planId: true } } },
  })
  const page = rows.slice(0, limit)
  const [bookings, triggers] = await Promise.all([bookingsOfRuns(page), triggerSkus(page)])
  return {
    runs: page.map((run) => ({
      id: run.id, ruleId: run.ruleId, ruleName: run.rule.name, market: run.rule.market, kind: run.kind, level: fbaLevelOut(run.level),
      runDay: run.runDay.toISOString().slice(0, 10), status: run.status, skipReason: run.skipReason, counts: run.counts, dataAges: run.dataAges,
      startedBy: run.startedBy, startedAt: run.startedAt.toISOString(), finishedAt: run.finishedAt?.toISOString() ?? null,
      durationMs: run.finishedAt ? run.finishedAt.getTime() - run.startedAt.getTime() : null, error: run.error,
      proposals: run.proposals.map((p) => ({ ...p, booking: p.planId ? sendBookingView(p.planId, bookings.get(p.planId)) : null })),
      triggerSku: triggers.get(run.id) ?? null,
    })),
    next: rows.length > limit ? page[page.length - 1].id : null,
  }
}

/** FB-17d: the bookings of the runs' cards (FB-17's reader; open and closed void windows), by plan id. */
async function bookingsOfRuns(runs: ReadonlyArray<{ proposals: ReadonlyArray<{ planId: string | null }> }>) {
  return bookingWindowsFor(runs.flatMap((r) => r.proposals.map((p) => p.planId)).filter((id): id is string => !!id))
}

/**
 * FB-17d: the SKU that set an on-low-stock run off — settings.lowStock.sku, else the product in its dedupeKey
 * (`low:<rule>:<product>:<day>`) read once; null for other runs or when the product is gone.
 */
async function triggerSkus(runs: ReadonlyArray<{ id: string; kind: string; dedupeKey: string; settings: unknown }>): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const missing = new Map<string, string>()
  for (const run of runs) {
    if (run.kind !== 'LOW_STOCK') continue
    const low = (run.settings as { lowStock?: { sku?: unknown; productId?: unknown } } | null)?.lowStock
    if (typeof low?.sku === 'string' && low.sku) { out.set(run.id, low.sku); continue }
    const productId = typeof low?.productId === 'string' ? low.productId : run.dedupeKey.startsWith('low:') ? run.dedupeKey.split(':')[2] : null
    if (productId) missing.set(run.id, productId)
  }
  if (missing.size) {
    const products = await prisma.product.findMany({ where: { id: { in: [...new Set(missing.values())] } }, select: { id: true, sku: true } })
    const skuOf = new Map(products.map((p) => [p.id, p.sku]))
    for (const [runId, productId] of missing) { const sku = skuOf.get(productId); if (sku) out.set(runId, sku) }
  }
  return out
}

/** One run with a page of its SKU lines (worst band first) — "why 48 units on 14 Dec", as it was that day. */
export async function readRun(id: string, q: { cursor?: string | null; limit?: number | null; decision?: string | null }) {
  const run = await prisma.fbaAutomationRun.findFirst({ where: { id }, include: { rule: { select: { name: true, market: true } }, proposals: { select: { id: true, status: true, units: true, skus: true, fromLocationId: true, planId: true, lines: true } } } })
  if (!run) throw new FbaAutoError('NOT_FOUND', 'Run not found')
  const limit = Math.min(500, Math.max(1, Number.isInteger(q.limit) ? q.limit! : 200))
  const snapshots = await prisma.fbaAutomationSkuSnapshot.findMany({
    where: { runId: id, ...(q.decision ? { decision: q.decision } : {}) },
    orderBy: [{ cover: { sort: 'asc', nulls: 'last' } }, { sku: 'asc' }, { id: 'asc' }], take: limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
  })
  const page = snapshots.slice(0, limit)
  // A send's lines keep their own snapshot, so a send is whole even when its SKUs are on a later page of `skus`.
  const sendLines = run.proposals.flatMap((p) => linesOf(p.lines))
  const onPage = new Set(page.map((s) => s.id))
  const others = [...new Set(sendLines.map((l) => l.snapshotId).filter((x): x is string => !!x && !onPage.has(x)))]
  const [runBookings, shown, more] = await Promise.all([
    bookingsOfRuns([run]),
    lineProducts([...page, ...sendLines].map((l) => l.productId)),
    others.length ? prisma.fbaAutomationSkuSnapshot.findMany({ where: { runId: id, id: { in: others } } }) : [],
  ])
  const skuView = (s: (typeof page)[number]) => ({
    id: s.id, productId: s.productId, sku: s.sku, name: productOf(shown, s.productId).title, imageUrl: productOf(shown, s.productId).thumbnailUrl,
    fromLocationId: s.fromLocationId, band: s.band, cover: s.cover, need: s.need, ours: s.ours,
    decision: s.decision, reason: s.reason, inputs: s.inputs, result: s.result, steps: s.steps,
  })
  const snapshotOf = new Map([...page, ...more].map((s) => [s.id, s]))
  return {
    run: {
      id: run.id, ruleId: run.ruleId, ruleName: run.rule.name, market: run.rule.market, kind: run.kind, level: fbaLevelOut(run.level),
      runDay: run.runDay.toISOString().slice(0, 10), status: run.status, skipReason: run.skipReason, settings: run.settings, counts: run.counts,
      dataAges: run.dataAges, fbaSyncAt: run.fbaSyncAt?.toISOString() ?? null, startedBy: run.startedBy, startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null, error: run.error,
      proposals: run.proposals.map((p) => ({
        ...p, booking: p.planId ? sendBookingView(p.planId, runBookings.get(p.planId)) : null,
        lines: linesOf(p.lines).map((l) => {
          const snapshot = l.snapshotId ? snapshotOf.get(l.snapshotId) : undefined
          return {
            productId: l.productId, sku: l.sku, name: productOf(shown, l.productId).title, imageUrl: productOf(shown, l.productId).thumbnailUrl,
            units: l.units, skipped: l.skipped, skipReason: l.skipReason ?? null, snapshot: snapshot ? skuView(snapshot) : null,
          }
        }),
      })),
      triggerSku: (await triggerSkus([run])).get(run.id) ?? null,
    },
    skus: page.map(skuView),
    next: snapshots.length > limit ? page[page.length - 1].id : null,
  }
}

/** A SKU's decisions per run day (the SKU window's line: cover, need, ours). */
export async function skuHistory(productId: string, days: number | null) {
  const span = Math.min(90, Math.max(1, days ?? 60))
  const rows = await prisma.fbaAutomationSkuSnapshot.findMany({
    where: { productId, runDay: { gte: dayDate(addDays(romeDay(new Date()), -span)) } },
    orderBy: [{ runDay: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, runId: true, ruleId: true, runDay: true, market: true, fromLocationId: true, band: true, cover: true, need: true, ours: true, decision: true, reason: true },
  })
  return { productId, days: span, history: rows.map((r) => ({ ...r, runDay: r.runDay.toISOString().slice(0, 10) })) }
}

/* ── home ─────────────────────────────────────────────────────────────────────────────────────── */

export async function automationHome(now: Date = new Date()) {
  const [env, settings, rules, pending, lastRuns] = await Promise.all([
    engineEnv('fba-send'),
    prisma.brandSettings.findFirst({ select: { fbaAutoKill: true, fbaAutoRunAt: true } }),
    listRules(),
    prisma.fbaAutomationProposal.count({ where: { status: 'PENDING' } }),
    prisma.fbaAutomationRun.findMany({ where: { status: 'DONE' }, orderBy: [{ startedAt: 'desc' }], distinct: ['ruleId'], select: { id: true } }),
  ])
  const { mode, switched, note } = await engineMode('fba-send', env.ceiling)
  const bands = lastRuns.length
    ? await prisma.fbaAutomationSkuSnapshot.groupBy({ by: ['band'], where: { runId: { in: lastRuns.map((r) => r.id) } }, _count: { _all: true } })
    : []
  const runAt = isRunAt(settings?.fbaAutoRunAt) ? settings!.fbaAutoRunAt : FBA_AUTO_RUN_AT_DEFAULT
  const level: FbaAutoLevel = isFbaAutoLevel(mode) ? mode : 'OFF'
  return {
    level: fbaLevelOut(level), switched: switched ? { ...switched, mode: fbaLevelOut(switched.mode) } : null, note,
    env: { ceiling: fbaLevelOut(env.ceiling), reason: env.reason },
    // FB-11: the server switch for Auto within limits; off → a stored AUTO acts as Propose.
    autoSwitch: fbaAutoLevelEnabled(),
    kill: settings?.fbaAutoKill ?? false, runAt, nextRunAt: level === 'OFF' || settings?.fbaAutoKill ? null : nextRunAt(now, runAt),
    rules, pendingProposals: pending,
    bands: Object.fromEntries(['CRITICAL', 'HIGH', 'REORDER', 'OK'].map((b) => [b, bands.find((g) => g.band === b)?._count._all ?? 0])),
  }
}

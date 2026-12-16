/**
 * FBA v3 FB-10 — per-market FBA settings (`FbaMarketSetting`, migration 20261214g): what Nexus cannot read from Amazon
 * and a person types in FBA Settings (board design/fba-v3/F41FbaSettingsV3): the partnered-carrier terms tick, the
 * pallet path switch, the box content mode and the monthly capacity limits (m³ per storage type). Spec:
 * docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md FB-10; rulings O10 / O11; REVIEW-QUEUE lead picks.
 *
 * Nothing here calls Amazon or writes an FBA quantity; nothing switches Auto on. The facts are read later by the
 * exception engine (FB-13) through `marketReadiness`.
 *
 * Who may change what (F41 "Owner only for capacity and terms"; O11 "pallets always a person"):
 *   - tick the terms, type capacity, switch pallets ON → the Owner only (FORBIDDEN otherwise);
 *   - untick the terms, switch pallets OFF, box content mode → anyone the route lets in (`inbound.manage`): each moves
 *     Auto towards a person, never away from one.
 * The Owner is `request.authUser.roleKeys` holding 'OWNER' (OWNER_ROLE_KEY, lib/auth/guards.ts), read by the route
 * from the session — never from the body. Who ticked and when come from the session and the clock, never the body.
 */
import { Prisma } from '@prisma/client'
import { FBA_CAPACITY_TYPES, type FbaCapacityType } from '@nexus/shared/fba-capacity'
import prisma from '../../db.js'
import { withWorkspace, workspaceContext } from '../../lib/workspace-context.js'
import { auditLogService } from '../audit-log.service.js'
import { DAY_MS, FbaAutoError, assertNotChanged, changedError, expectedUpdatedAtOf, romeDay, withoutExpect, type FbaAutoActor } from './common.js'

export const FBA_BOX_CONTENT_MODES = ['API', 'BARCODE_2D'] as const
export type FbaBoxContentMode = (typeof FBA_BOX_CONTENT_MODES)[number]
/** Amazon's capacity storage types (Seller Central › Capacity); F41 draws the first three. */
export const FBA_STORAGE_TYPES = FBA_CAPACITY_TYPES
export type FbaStorageType = FbaCapacityType
/** Capacity typed longer ago than this is stale (F31 / FB-13 exception "capacity stale > 35 d"). */
export const FBA_CAPACITY_STALE_DAYS = 35
/** The largest m³ a person may type for one storage type in one month. */
export const FBA_CAPACITY_MAX_M3 = 100_000
/** Months kept: a save drops entries older than this many months before the current Rome month. */
const KEEP_PAST_MONTHS = 12
/** How far ahead a month may be typed. */
const MAX_AHEAD_MONTHS = 12

const isBoxContentMode = (v: unknown): v is FbaBoxContentMode => typeof v === 'string' && (FBA_BOX_CONTENT_MODES as readonly string[]).includes(v)
const isStorageType = (v: string): v is FbaStorageType => (FBA_STORAGE_TYPES as readonly string[]).includes(v)

/** One month of capacity as stored in `FbaMarketSetting.capacity["YYYY-MM"]`. */
export interface FbaCapacityMonth {
  m3ByType: Partial<Record<FbaStorageType, number>>
  enteredAt: string
  enteredBy: string | null
}
export type FbaCapacity = Record<string, FbaCapacityMonth>

export interface FbaMarketSettingView {
  marketplace: string
  /** MARKET = a row is stored; DEFAULTS = nothing saved for this market yet. */
  source: 'MARKET' | 'DEFAULTS'
  /** An active Amazon market of this business (a row may outlive a market switched off). */
  active: boolean
  termsAccepted: boolean
  partneredTermsAcceptedAt: string | null
  partneredTermsAcceptedBy: string | null
  palletPcpConfirmed: boolean
  palletPcpConfirmedAt: string | null
  palletPcpConfirmedBy: string | null
  boxContentMode: FbaBoxContentMode
  /** Months, oldest first. */
  capacity: FbaCapacity
  updatedAt: string | null
  updatedBy: string | null
}

/** What the exception engine reads for one market (FB-13). */
export interface FbaMarketReadiness {
  marketplace: string
  termsAccepted: boolean
  palletConfirmed: boolean
  boxContentMode: FbaBoxContentMode
  /** This Rome month's capacity; null = none typed for it. staleDays = whole days since it was typed. */
  capacity: { month: string; m3ByType: Partial<Record<FbaStorageType, number>>; enteredAt: string; staleDays: number; stale: boolean } | null
}

const SELECT = {
  id: true, marketplace: true, partneredTermsAcceptedAt: true, partneredTermsAcceptedBy: true, palletPcpConfirmed: true,
  palletPcpConfirmedAt: true, palletPcpConfirmedBy: true, boxContentMode: true, capacity: true, updatedAt: true, updatedBy: true,
} satisfies Prisma.FbaMarketSettingSelect
type Row = Prisma.FbaMarketSettingGetPayload<{ select: typeof SELECT }>

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

/** The stored JSON, kept to the shape this file writes (anything else is dropped, never trusted). */
function capacityOf(value: unknown): FbaCapacity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: FbaCapacity = {}
  for (const month of Object.keys(value as object).sort()) {
    const entry = (value as Record<string, unknown>)[month] as Partial<FbaCapacityMonth> | null
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !entry || typeof entry !== 'object' || typeof entry.enteredAt !== 'string') continue
    const m3ByType: Partial<Record<FbaStorageType, number>> = {}
    for (const [type, m3] of Object.entries(entry.m3ByType ?? {})) if (isStorageType(type) && typeof m3 === 'number' && Number.isFinite(m3)) m3ByType[type] = m3
    out[month] = { m3ByType, enteredAt: entry.enteredAt, enteredBy: typeof entry.enteredBy === 'string' ? entry.enteredBy : null }
  }
  return out
}

function viewOf(marketplace: string, row: Row | null, active: boolean): FbaMarketSettingView {
  if (!row) {
    return {
      marketplace, source: 'DEFAULTS', active, termsAccepted: false, partneredTermsAcceptedAt: null, partneredTermsAcceptedBy: null,
      palletPcpConfirmed: false, palletPcpConfirmedAt: null, palletPcpConfirmedBy: null, boxContentMode: 'API', capacity: {},
      updatedAt: null, updatedBy: null,
    }
  }
  return {
    marketplace, source: 'MARKET', active,
    termsAccepted: row.partneredTermsAcceptedAt !== null,
    partneredTermsAcceptedAt: iso(row.partneredTermsAcceptedAt), partneredTermsAcceptedBy: row.partneredTermsAcceptedBy,
    palletPcpConfirmed: row.palletPcpConfirmed, palletPcpConfirmedAt: iso(row.palletPcpConfirmedAt), palletPcpConfirmedBy: row.palletPcpConfirmedBy,
    boxContentMode: isBoxContentMode(row.boxContentMode) ? row.boxContentMode : 'API',
    capacity: capacityOf(row.capacity), updatedAt: iso(row.updatedAt), updatedBy: row.updatedBy,
  }
}

async function activeAmazonCodes(): Promise<string[]> {
  const rows = await prisma.marketplace.findMany({ where: { channel: 'AMAZON', isActive: true }, select: { code: true } })
  return [...new Set(rows.map((r) => r.code).filter((code) => /^[A-Z]{2}$/.test(code)))].sort()
}

/** Every active Amazon market of the business (defaults where nothing is saved) plus any market with a stored row. */
export async function listMarketSettings(): Promise<{
  markets: FbaMarketSettingView[]
  storageTypes: readonly FbaStorageType[]
  boxContentModes: readonly FbaBoxContentMode[]
  capacityStaleDays: number
}> {
  const [codes, rows] = await Promise.all([activeAmazonCodes(), prisma.fbaMarketSetting.findMany({ select: SELECT })])
  const byCode = new Map(rows.map((r) => [r.marketplace, r]))
  const all = [...new Set([...codes, ...byCode.keys()])].sort()
  return {
    markets: all.map((code) => viewOf(code, byCode.get(code) ?? null, codes.includes(code))),
    storageTypes: FBA_STORAGE_TYPES, boxContentModes: FBA_BOX_CONTENT_MODES, capacityStaleDays: FBA_CAPACITY_STALE_DAYS,
  }
}

const refused = (message: string) => new FbaAutoError('REFUSED', message)
const ownerOnly = (what: string) => new FbaAutoError('FORBIDDEN', `Only the Owner ${what}`)

const monthIndex = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1
const romeMonth = (now: Date) => romeDay(now).slice(0, 7)

function checkedMarketCode(value: unknown): string {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : ''
  if (!/^[A-Z]{2}$/.test(code)) throw refused('marketplace must be a two-letter Amazon market, e.g. IT')
  return code
}

/** `[{ month: 'YYYY-MM', m3ByType: { STANDARD: 18.4, … } | null }]` → the months to set (null = remove that month). */
function checkedCapacity(value: unknown, now: Date): Array<{ month: string; m3ByType: Partial<Record<FbaStorageType, number>> | null }> {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_AHEAD_MONTHS + 2) throw refused('capacity: a list of { month: "YYYY-MM", m3ByType }')
  const current = monthIndex(romeMonth(now))
  const seen = new Set<string>()
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw refused('capacity: a list of { month: "YYYY-MM", m3ByType }')
    const { month, m3ByType, ...rest } = item as Record<string, unknown>
    if (Object.keys(rest).length) throw refused(`capacity: unknown field ${Object.keys(rest).join(', ')}`)
    if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw refused('capacity month: YYYY-MM')
    const at = monthIndex(month)
    if (at < current - 1 || at > current + MAX_AHEAD_MONTHS) throw refused(`capacity month ${month}: from last month to ${MAX_AHEAD_MONTHS} months ahead`)
    if (seen.has(month)) throw refused(`capacity month ${month} is sent twice`)
    seen.add(month)
    if (m3ByType === null) return { month, m3ByType: null }
    if (!m3ByType || typeof m3ByType !== 'object' || Array.isArray(m3ByType)) throw refused(`capacity ${month}: m3ByType { ${FBA_STORAGE_TYPES.join(', ')} }`)
    const out: Partial<Record<FbaStorageType, number>> = {}
    for (const [type, m3] of Object.entries(m3ByType as Record<string, unknown>)) {
      if (!isStorageType(type)) throw refused(`capacity ${month}: unknown storage type ${type} (${FBA_STORAGE_TYPES.join(', ')})`)
      if (m3 === null) continue
      if (typeof m3 !== 'number' || !Number.isFinite(m3) || m3 < 0 || m3 > FBA_CAPACITY_MAX_M3) throw refused(`capacity ${month} ${type}: m³ from 0 to ${FBA_CAPACITY_MAX_M3}`)
      if (Math.abs(m3 * 100 - Math.round(m3 * 100)) > 1e-6) throw refused(`capacity ${month} ${type}: at most 2 decimals`)
      out[type] = Math.round(m3 * 100) / 100
    }
    if (Object.keys(out).length === 0) throw refused(`capacity ${month}: type at least one storage type, or send m3ByType: null to remove the month`)
    return { month, m3ByType: out }
  })
}

const KNOWN = new Set(['termsAccepted', 'palletPcpConfirmed', 'boxContentMode', 'capacity'])

/**
 * Save one market: only the fields sent (absent = keep). A field sent wrong is refused, never defaulted.
 *   termsAccepted       true → ticked now by the signed-in person (Owner); false → unticked (anyone). Re-ticking keeps the
 *                       first tick's who + when.
 *   palletPcpConfirmed  true → Owner only; false → anyone.
 *   boxContentMode      'API' | 'BARCODE_2D'.
 *   capacity            [{ month, m3ByType | null }] → Owner only; each month sent is replaced whole with enteredAt now.
 * Writes one audit row (before → after of the fields that changed). → the market as stored.
 */
export async function saveMarketSetting(marketplace: unknown, body: unknown, who: FbaAutoActor, now: Date = new Date()): Promise<FbaMarketSettingView> {
  const code = checkedMarketCode(marketplace)
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw refused('Send the settings to change')
  // FB-17d: `expectUpdatedAt` (the market's updatedAt the screen read; null = never saved) refuses a save over a newer one.
  const expected = expectedUpdatedAtOf(body)
  const b = withoutExpect(body) as Record<string, unknown>
  const unknown = Object.keys(b).filter((k) => !KNOWN.has(k))
  if (unknown.length) throw refused(`Unknown setting: ${unknown.join(', ')}`)
  if (Object.keys(b).length === 0) throw refused('Send the settings to change')

  if (b.termsAccepted !== undefined && typeof b.termsAccepted !== 'boolean') throw refused('termsAccepted is true or false')
  if (b.palletPcpConfirmed !== undefined && typeof b.palletPcpConfirmed !== 'boolean') throw refused('palletPcpConfirmed is true or false')
  if (b.boxContentMode !== undefined && !isBoxContentMode(b.boxContentMode)) throw refused(`boxContentMode: ${FBA_BOX_CONTENT_MODES.join(', ')}`)
  const capacityIn = b.capacity !== undefined ? checkedCapacity(b.capacity, now) : null

  if (b.termsAccepted === true && !who.isOwner) throw ownerOnly('ticks the partnered-carrier terms')
  if (b.palletPcpConfirmed === true && !who.isOwner) throw ownerOnly('confirms pallets for a market')
  if (capacityIn && !who.isOwner) throw ownerOnly('types capacity limits')
  if ((b.termsAccepted === true || b.palletPcpConfirmed === true || capacityIn) && !who.userId) throw new FbaAutoError('FORBIDDEN', 'A signed-in person is required')

  const active = (await activeAmazonCodes()).includes(code)
  if (!active) throw refused(`No active Amazon ${code} market in this business`)

  const current = await prisma.fbaMarketSetting.findUnique({ where: { marketplace: code } as never, select: SELECT }) as Row | null
  const before = viewOf(code, current, active)
  assertNotChanged(expected, current?.updatedAt ?? null, `the ${code} settings`, current?.updatedBy ?? null)
  const data: Prisma.FbaMarketSettingUncheckedUpdateInput = {}
  const changed = new Set<keyof FbaMarketSettingView>()

  if (b.termsAccepted === true && !before.termsAccepted) {
    data.partneredTermsAcceptedAt = now; data.partneredTermsAcceptedBy = who.userId; changed.add('termsAccepted')
  } else if (b.termsAccepted === false && before.termsAccepted) {
    data.partneredTermsAcceptedAt = null; data.partneredTermsAcceptedBy = null; changed.add('termsAccepted')
  }
  if (b.palletPcpConfirmed === true && !before.palletPcpConfirmed) {
    data.palletPcpConfirmed = true; data.palletPcpConfirmedAt = now; data.palletPcpConfirmedBy = who.userId; changed.add('palletPcpConfirmed')
  } else if (b.palletPcpConfirmed === false && before.palletPcpConfirmed) {
    data.palletPcpConfirmed = false; data.palletPcpConfirmedAt = null; data.palletPcpConfirmedBy = null; changed.add('palletPcpConfirmed')
  }
  if (b.boxContentMode !== undefined && b.boxContentMode !== before.boxContentMode) {
    data.boxContentMode = b.boxContentMode as FbaBoxContentMode; changed.add('boxContentMode')
  }
  if (capacityIn) {
    const keepFrom = monthIndex(romeMonth(now)) - KEEP_PAST_MONTHS
    const next: FbaCapacity = Object.fromEntries(Object.entries(before.capacity).filter(([month]) => monthIndex(month) >= keepFrom))
    for (const { month, m3ByType } of capacityIn) {
      if (m3ByType === null) delete next[month]
      else next[month] = { m3ByType, enteredAt: now.toISOString(), enteredBy: who.userId }
    }
    data.capacity = next as unknown as Prisma.InputJsonValue
    changed.add('capacity')
  }

  if (changed.size === 0) return before
  data.updatedBy = who.userId
  let saved: Row
  if (current && expected !== undefined) {
    // The row as read, or nothing: a save in between loses here, never overwritten.
    const { count } = await prisma.fbaMarketSetting.updateMany({ where: { id: current.id, updatedAt: current.updatedAt }, data })
    if (count === 0) throw changedError(`the ${code} settings`, null)
    saved = await prisma.fbaMarketSetting.findUniqueOrThrow({ where: { id: current.id }, select: SELECT }) as Row
  } else saved = current
    ? await prisma.fbaMarketSetting.update({ where: { id: current.id }, data, select: SELECT })
    : await prisma.fbaMarketSetting.upsert({
      where: { marketplace: code } as never,
      create: { ...(data as Prisma.FbaMarketSettingUncheckedCreateInput), marketplace: code },
      update: data,
      select: SELECT,
    }) as Row
  const after = viewOf(code, saved, active)
  const fields = (view: FbaMarketSettingView) => Object.fromEntries([...changed].flatMap((k): Array<[string, unknown]> => {
    if (k === 'termsAccepted') return [['termsAccepted', view.termsAccepted], ['partneredTermsAcceptedAt', view.partneredTermsAcceptedAt], ['partneredTermsAcceptedBy', view.partneredTermsAcceptedBy]]
    if (k === 'palletPcpConfirmed') return [['palletPcpConfirmed', view.palletPcpConfirmed], ['palletPcpConfirmedBy', view.palletPcpConfirmedBy]]
    return [[k, view[k]]]
  }))
  await auditLogService.write({
    userId: who.userId, entityType: 'FbaMarketSetting', entityId: saved.id, action: 'set_fba_market_setting',
    before: fields(before), after: fields(after), metadata: { marketplace: code },
  }).catch(() => undefined)
  return after
}

/**
 * The facts the exception engine reads for one market (FB-13): terms ticked, pallets confirmed, box content mode, and
 * this Rome month's capacity with its age (`stale` past FBA_CAPACITY_STALE_DAYS). No row = the defaults (terms not
 * ticked, pallets not confirmed, API, no capacity). Reads in `workspaceId`'s business: called outside a workspace
 * context it opens one for that business (a cron); called inside another business's context it refuses (WRONG_STATE)
 * rather than read across businesses. Row-level security holds the read to that business either way.
 */
export async function marketReadiness(workspaceId: string, marketplace: string, now: Date = new Date()): Promise<FbaMarketReadiness> {
  const current = workspaceContext()
  if (!current) return withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, () => marketReadiness(workspaceId, marketplace, now))
  if (current.workspaceId !== workspaceId) throw new FbaAutoError('WRONG_STATE', 'marketReadiness: workspaceId is not the business in context')
  const code = checkedMarketCode(marketplace)
  const row = await prisma.fbaMarketSetting.findFirst({ where: { marketplace: code }, select: SELECT })
  const view = viewOf(code, row, true)
  const month = romeMonth(now)
  const entry = view.capacity[month]
  let capacity: FbaMarketReadiness['capacity'] = null
  if (entry) {
    const staleDays = Math.max(0, Math.floor((now.getTime() - new Date(entry.enteredAt).getTime()) / DAY_MS))
    capacity = { month, m3ByType: entry.m3ByType, enteredAt: entry.enteredAt, staleDays, stale: staleDays > FBA_CAPACITY_STALE_DAYS }
  }
  return { marketplace: code, termsAccepted: view.termsAccepted, palletConfirmed: view.palletPcpConfirmed, boxContentMode: view.boxContentMode, capacity }
}

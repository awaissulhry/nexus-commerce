import type { Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { can, scopeWhere, type Permission } from '@nexus/factory-domain/core/permissions'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { BUSINESS_TIME_ZONE, businessDate, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { blockHolds, type StoredBlock } from '@nexus/factory-domain/inventory/locations-depth/blocks'
import { INVENTORY_LOCATIONS_VIEW } from '@nexus/factory-domain/inventory/permissions'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { readableZone } from '../../../core/zones'
import { mayAt, stockContextOf, type StockContext } from '../ledger/access'
import type { BlockView, PlaceView } from './contract'

/**
 * What the parts of locations in depth share (B-W2b-289): a place's columns and its short view (code, kind, label code,
 * block), the caller's check of one place, and "today" as the database's blocks read it.
 */

export const PLACE_SELECT = {
  id: true,
  companyId: true,
  siteId: true,
  parentId: true,
  code: true,
  name: true,
  kind: true,
  status: true,
  partyId: true,
  labelCode: true,
  blockedAt: true,
  blockedById: true,
  blockReason: true,
  blockNote: true,
  blockedUntil: true,
  version: true,
  site: { select: { code: true, timezone: true } },
} as const satisfies Prisma.LocationSelect
export type PlaceRow = Prisma.LocationGetPayload<{ select: typeof PLACE_SELECT }>

/** A stored date column as a business date (YYYY-MM-DD). */
export const dayOf = (value: Date | null): BusinessDate | null => (value ? (value.toISOString().slice(0, 10) as BusinessDate) : null)
/** A business date as a date column. */
export const toDay = (value: BusinessDate): Date => new Date(`${value}T00:00:00.000Z`)

/** What a place needs to be asked if its block still holds: the clock of its plant. */
export interface PlaceClock {
  readonly site: { readonly timezone: string }
}

/**
 * The day a block "until …" is asked on: at the place's plant or in Italy, whichever is later, as the database's own rule does
 * (`factory_day_latest`), so a block the API calls passed is one the database lets moves through, and the other way round.
 */
export const blockToday = (place: PlaceClock, now: Date = new Date()): BusinessDate => {
  const [there, italy] = [businessDate(now, readableZone(place.site.timezone)), businessDate(now, BUSINESS_TIME_ZONE)]
  return there > italy ? there : italy
}

/**
 * When a block is set: the command's time, never after the database's clock (its guard refuses a block "in the future";
 * a test's clock may run ahead of it).
 */
export const blockInstant = (commandNow: Date): Date => {
  const real = new Date()
  return commandNow.getTime() > real.getTime() ? real : commandNow
}

export const storedBlock = (row: Pick<PlaceRow, 'blockedAt' | 'blockReason' | 'blockNote' | 'blockedUntil'>): StoredBlock => ({
  blockedAt: row.blockedAt,
  blockReason: row.blockReason,
  blockNote: row.blockNote,
  blockedUntil: dayOf(row.blockedUntil),
})

const COUNT_MARK = /^Count (\S+) is running here\.$/

export function blockViewOf(row: Pick<PlaceRow, 'blockedAt' | 'blockedById' | 'blockReason' | 'blockNote' | 'blockedUntil'> & PlaceClock): BlockView | null {
  if (row.blockedAt === null || row.blockReason === null) return null
  const mark = row.blockReason === 'COUNT' ? COUNT_MARK.exec(row.blockNote ?? '') : null
  return {
    reason: row.blockReason,
    note: row.blockNote,
    until: dayOf(row.blockedUntil),
    at: toUtcIso(row.blockedAt),
    byId: row.blockedById,
    holds: blockHolds(storedBlock(row), blockToday(row)),
    countNumber: mark ? mark[1]! : null,
  }
}

export function placeViewOf(row: PlaceRow): PlaceView {
  return {
    id: row.id,
    companyId: row.companyId,
    siteId: row.siteId,
    siteCode: row.site.code,
    code: row.code,
    name: row.name,
    kind: row.kind,
    status: row.status,
    labelCode: row.labelCode,
    block: blockViewOf(row),
    version: row.version,
  }
}

// ── fix-pr-8 (the brand wall; the B-PR-10 sweep of every office route) ─────────────────────────────────────────────────────
/**
 * A place a party owns (a customer's place, an outside workshop) is that party's: an office person reaches it only when it
 * reaches that party, as its records (a floor device reaches every place of its own site, as every customer there).
 */
export function placeReached(context: StockContext, permission: Permission, row: { readonly companyId: string; readonly siteId: string; readonly partyId: string | null }): boolean {
  if (!mayAt(context, permission, row)) return false
  return context.audience !== 'office' || row.partyId === null || can(actorOf(context), permission, { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId })
}

/** The places `permission` reaches by their party, for a list (`{}` for a floor device and the production unit). */
export const placeWall = (context: StockContext, permission: Permission): Prisma.LocationWhereInput =>
  context.audience === 'office' ? (scopeWhere(actorOf(context), permission, { party: { field: 'partyId', nullable: true } }) as Prisma.LocationWhereInput) : {}
// ── end fix-pr-8 ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A place the caller may see with this permission (a floor device: of its own site), or not found. */
export async function visiblePlace(caller: CommandCaller, locationId: string, permission: Permission = INVENTORY_LOCATIONS_VIEW): Promise<PlaceRow> {
  const context = stockContextOf(caller)
  const row = isUuid(locationId) ? await caller.withClient((client) => client.location.findUnique({ where: { id: locationId }, select: PLACE_SELECT })) : null
  if (!row || !placeReached(context, INVENTORY_LOCATIONS_VIEW, row) || !placeReached(context, permission, row)) throw new NotFoundError('Location not found.') // fix-pr-8
  return row
}

/** The place inside a command (its row as it is now). */
export const placeIn = (tx: Pick<CommandTx, 'location'>, locationId: string): Promise<PlaceRow> => tx.location.findUniqueOrThrow({ where: { id: locationId }, select: PLACE_SELECT })

/** The codes from the top of the site's tree down to this place. */
export async function pathOf(client: Pick<CommandTx, 'location'>, row: { readonly id: string; readonly siteId: string; readonly code: string }): Promise<string[]> {
  const site = await client.location.findMany({ where: { siteId: row.siteId }, select: { id: true, parentId: true, code: true } })
  const byId = new Map(site.map((entry) => [entry.id, entry]))
  const path: string[] = []
  let current: { id: string; parentId: string | null; code: string } | undefined = byId.get(row.id)
  for (let depth = 0; current && depth < 64; depth++) {
    path.unshift(current.code)
    current = current.parentId ? byId.get(current.parentId) : undefined
  }
  return path.length > 0 ? path : [row.code]
}

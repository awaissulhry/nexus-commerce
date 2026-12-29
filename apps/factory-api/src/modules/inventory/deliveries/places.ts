import type { HeldItemKind } from '@nexus/factory-domain/inventory/locations-depth/kinds'
import type { CommandTools } from '../../../core/command'
import { defaultPlaceFor } from '../locations-depth/defaults'
import { usualPlacesInCommand } from '../locations/usual'
import type { Reader } from '../receipts/store'

/**
 * WHERE A MATERIAL BELONGS: the place it went to last time, so a delivery is put away in the press that takes it in and nobody types a
 * place twice. Read from the stock's own moves, nothing new is kept:
 *
 *   LAST    the storing place its last goods came to (its colour's first, else any colour's), while that place is in use
 *   USUAL   nothing came yet: the site's usual place for its kind (Locations › usual places)
 *   STORE   none named: the one storing place, or the first by its code
 *
 * Null: the site keeps nothing yet; the goods stay at the dock.
 */

export type PlaceWhy = 'LAST' | 'USUAL' | 'STORE'
export interface MaterialPlace {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly why: PlaceWhy
}
export interface PlaceAsk {
  readonly itemId: string
  readonly itemColourId: string | null
  readonly itemKind: string
}

/** The kinds of places material is kept in (not a dock, a hold shelf, a workshop, a table or the finished pieces). */
export const STORING_KINDS = ['WAREHOUSE', 'ZONE', 'BIN', 'PICK_FACE', 'BULK'] as const

export const placeKey = (ask: { readonly itemId: string; readonly itemColourId: string | null }): string => `${ask.itemId}|${ask.itemColourId ?? ''}`

interface LastRow {
  readonly itemId: string
  readonly itemColourId: string | null
  readonly id: string
  readonly code: string
  readonly name: string
}

/** Each material's place at a site, by `placeKey`. */
export async function materialPlaces(db: Reader, siteId: string, asks: readonly PlaceAsk[]): Promise<Map<string, MaterialPlace>> {
  const found = new Map<string, MaterialPlace>()
  if (asks.length === 0) return found
  const last = await db.$queryRaw<LastRow[]>`
    SELECT DISTINCT ON (m."itemId", m."itemColourId") m."itemId", m."itemColourId", l.id, l.code, l.name
      FROM "StockMove" m JOIN "Location" l ON l.id = m."toLocationId"
     WHERE m."siteId" = ${siteId}::uuid AND m."itemId" = ANY(${[...new Set(asks.map((ask) => ask.itemId))]}::uuid[]) AND m."reversalOfId" IS NULL
       AND l.status = 'ACTIVE' AND l."blockedAt" IS NULL AND l.kind::text = ANY(${[...STORING_KINDS]}::text[])
     ORDER BY m."itemId", m."itemColourId", m."occurredAt" DESC, m.id DESC`
  const kinds = await placesOfKinds(db, siteId, asks.map((ask) => ask.itemKind))
  for (const ask of asks) {
    const own = last.find((row) => row.itemId === ask.itemId && row.itemColourId === ask.itemColourId) ?? last.find((row) => row.itemId === ask.itemId)
    const place = own ? { id: own.id, code: own.code, name: own.name, why: 'LAST' as const } : kinds.get(ask.itemKind)
    if (place) found.set(placeKey(ask), place)
  }
  return found
}

/** Where a kind of material belongs while none of it ever came: its usual place, else the one storing place or the first by its code. */
export async function placesOfKinds(db: Reader, siteId: string, itemKinds: readonly string[]): Promise<Map<string, MaterialPlace>> {
  const store = await db.location.findFirst({ where: { siteId, status: 'ACTIVE', blockedAt: null, kind: { in: [...STORING_KINDS] } }, orderBy: [{ kind: 'asc' }, { code: 'asc' }], select: { id: true, code: true, name: true } })
  const found = new Map<string, MaterialPlace>()
  for (const kind of new Set(itemKinds)) {
    const named = await defaultPlaceFor(db, { siteId, purpose: 'PUT_AWAY', itemKinds: [kind as HeldItemKind] })
    const place = named ? await db.location.findUnique({ where: { id: named.id }, select: { id: true, code: true, name: true } }) : null
    if (place) found.set(kind, { ...place, why: 'USUAL' })
    else if (store) found.set(kind, { ...store, why: 'STORE' })
  }
  return found
}

/** The place of goods on hold: the site's usual one for quality, else its first hold shelf in use; null: it has none. */
export async function holdPlaceOf(db: Reader, siteId: string): Promise<{ id: string; code: string } | null> {
  const named = await defaultPlaceFor(db, { siteId, purpose: 'QUALITY' })
  if (named) return { id: named.id, code: named.code }
  return db.location.findFirst({ where: { siteId, kind: 'QUARANTINE', status: 'ACTIVE', blockedAt: null }, orderBy: { code: 'asc' }, select: { id: true, code: true } })
}

/** The same, made when the site has none: a plant always has a dock and a hold shelf (locations/usual), so a delivery never stops for it. */
export async function holdPlaceInCommand(tools: CommandTools, site: { readonly id: string; readonly companyId: string }): Promise<{ id: string; code: string }> {
  const found = await holdPlaceOf(tools.tx, site.id)
  if (found) return found
  await usualPlacesInCommand(tools, site)
  const made = await holdPlaceOf(tools.tx, site.id)
  if (!made) throw new Error('deliveries: the usual places hold no quarantine place')
  return made
}

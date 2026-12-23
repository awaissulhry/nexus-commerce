import type { LocationKind, Prisma } from '@nexus/factory-db'
import { areaOf, MAX_DEPTH, type PlaceArea, type TreePlace } from '@nexus/factory-domain/inventory/locations-depth/areas'
import type { CommandTx } from '../../../core/command'

/** What places are by where they stand (factory-domain inventory/locations-depth/areas), read from the database. */
type Reader = Pick<CommandTx, 'location'>
const TREE = { id: true, kind: true, parentId: true } as const satisfies Prisma.LocationSelect

/** The areas of these places: they and what they stand in, one read for each step up (a place stands two or three deep). `read`: places the caller has already. */
export async function areasOf(db: Reader, placeIds: Iterable<string | null | undefined>, read: readonly TreePlace[] = []): Promise<Map<string, PlaceArea>> {
  const asked = [...new Set([...placeIds].filter((id): id is string => typeof id === 'string'))]
  const known = new Map<string, TreePlace>(read.map((place) => [place.id, place]))
  const above = (places: readonly TreePlace[]): string[] => [...new Set(places.flatMap((place) => (place.parentId && !known.has(place.parentId) ? [place.parentId] : [])))]
  let wanted = [...new Set([...asked.filter((id) => !known.has(id)), ...above(read)])]
  for (let depth = 0; wanted.length > 0 && depth < MAX_DEPTH; depth++) {
    const rows = await db.location.findMany({ where: { id: { in: wanted } }, select: TREE })
    for (const row of rows) known.set(row.id, row)
    wanted = above(rows)
  }
  return new Map(asked.map((id) => [id, areaOf(id, known)]))
}

export interface AreaPlace {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly kind: LocationKind
  readonly parentId: string | null
  readonly status: string
  readonly companyId: string
  readonly siteId: string
  readonly area: PlaceArea
}

/** Every place of these sites with its area, in code order. */
export async function placesWithArea(db: Reader, sites: Prisma.LocationWhereInput): Promise<AreaPlace[]> {
  const rows = await db.location.findMany({ where: sites, select: { ...TREE, code: true, name: true, status: true, companyId: true, siteId: true }, orderBy: { code: 'asc' } })
  const known = new Map<string, TreePlace>(rows.map((row) => [row.id, row]))
  return rows.map((row) => ({ ...row, area: areaOf(row.id, known) }))
}

/** The hold places of a site, those inside them too. */
export const holdPlaceIds = async (db: Reader, siteId: string): Promise<string[]> => (await placesWithArea(db, { siteId })).flatMap((place) => (place.area.hold ? [place.id] : []))

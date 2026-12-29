import { InvalidStateError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { freePlaceCode, missingPlaces, type UsualPlace } from '@nexus/factory-domain/inventory/locations/usual'
import { INVENTORY_LOCATIONS_MANAGE } from '@nexus/factory-domain/inventory/permissions'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { assertWholeAnywhere, assertWholeWarehouse, officeContextOf, placeOf, siteFor } from '../ledger/access'
import { locationChanged } from './locations'

/**
 * The places a plant starts with (factory-domain locations/usual), made inside another command ("Fill in the usual things",
 * platform/admin/setup) whose caller has asked inventory.locations.manage at the site and shown the person the list: each only where the
 * site has none that does its work, with the same row, history and event as "Add a place". A new place is also the site's usual place for
 * what it is there for, unless the site named one: the receipt, the hold, the issue and the put-away then find it by themselves.
 */

/** The usual places each of these sites lacks (a site with all of them: an empty list). */
export async function missingPlacesOf(db: Pick<CommandTx, 'location'>, siteIds: readonly string[]): Promise<Map<string, readonly UsualPlace[]>> {
  const places = siteIds.length === 0 ? [] : await db.location.findMany({ where: { siteId: { in: [...siteIds] }, status: 'ACTIVE' }, select: { siteId: true, kind: true, status: true } })
  return new Map(siteIds.map((siteId) => [siteId, missingPlaces(places.filter((place) => place.siteId === siteId))]))
}

/** How many were made: none when nothing was missing. Names in the company's language. */
export const usualPlacesInCommand = async (tools: CommandTools, site: { readonly id: string; readonly companyId: string }): Promise<number> => (await usualPlacesMade(tools, site)).length

interface MadePlace {
  readonly id: string
  readonly code: string
  readonly name: string
}
/** The places this press made, not those of a second person who pressed before it. */
async function usualPlacesMade(tools: CommandTools, site: { readonly id: string; readonly companyId: string }): Promise<readonly MadePlace[]> {
  const { tx, now, context } = tools
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.usual-places', ${site.id}::text), 0))`
  const missing = (await missingPlacesOf(tx, [site.id])).get(site.id) ?? []
  if (missing.length === 0) return []
  const made: MadePlace[] = []
  const locale = (await tx.company.findUnique({ where: { id: site.companyId }, select: { locale: true } }))?.locale === 'en' ? 'en' : 'it'
  const taken = new Set((await tx.location.findMany({ where: { siteId: site.id }, select: { code: true } })).map((row) => row.code))
  const createdById = context.audience === 'office' ? context.actorId : null
  const own = { companyId: site.companyId, siteId: site.id }
  for (const place of missing) {
    const id = newId()
    const code = freePlaceCode(place.code, taken)
    taken.add(code)
    const row = await tx.location.create({
      data: { id, ...own, parentId: null, code, name: place.name[locale], kind: place.kind, partyId: null, createdAt: now, updatedAt: now, createdById },
      select: { id: true, companyId: true, siteId: true, parentId: true, code: true, name: true, kind: true, partyId: true, status: true },
    })
    tools.audit({ recordType: 'Location', recordId: id, ...own, after: { siteId: site.id, parentId: null, code, name: row.name, kind: row.kind, partyId: null, status: row.status } })
    locationChanged(tools.emit, row, 'CREATED')
    made.push({ id, code, name: row.name })

    for (const { purpose, itemKind } of place.defaults) {
      if (await tx.defaultLocation.findFirst({ where: { siteId: site.id, purpose, itemKind, active: true }, select: { id: true } })) continue
      const latest = await tx.defaultLocation.aggregate({ where: { siteId: site.id, purpose, itemKind }, _max: { version: true } })
      const defaultId = newId()
      await tx.defaultLocation.create({ data: { id: defaultId, ...own, itemKind, purpose, locationId: id, version: (latest._max.version ?? 0) + 1, createdAt: now, updatedAt: now, createdById, updatedById: createdById }, select: { id: true } })
      tools.audit({ recordType: 'DefaultLocation', recordId: defaultId, ...own, before: null, after: { itemKind, purpose, locationId: id } })
      tools.emit({ type: 'inventory.default_location_changed', subject: defaultId, ...own, payload: { siteId: site.id, itemKind, purpose, locationId: id, change: 'SET' } })
    }
  }
  return made
}

/** The places a site starts with, those it lacks, in one press (locations/usual). None missing: nothing is made, and it says so. */
export async function startPlaces(caller: CommandCaller, siteId: string, idempotencyKey?: string): Promise<{ made: { id: string; code: string; name: string }[] }> {
  const context = officeContextOf(caller)
  assertWholeAnywhere(context, INVENTORY_LOCATIONS_MANAGE)
  const site = await siteFor(caller, siteId, INVENTORY_LOCATIONS_MANAGE, 'body/siteId')
  assertWholeWarehouse(context, INVENTORY_LOCATIONS_MANAGE, placeOf(site))
  const { result } = await command(caller, { name: 'inventory.locations.start', idempotencyKey, input: { siteId } }, async (tools) => {
    // As in the list: a plant or a warehouse in use. An office keeps no goods.
    const open = await tools.tx.site.findFirst({ where: { id: site.id, status: 'ACTIVE', kind: { in: ['PLANT', 'WAREHOUSE'] } }, select: { id: true } })
    if (!open) throw new InvalidStateError(`Site ${site.code} is no plant or warehouse in use: it takes no places.`, `${site.code} non è uno stabilimento o un magazzino in uso: non prende ubicazioni.`)
    const made = await usualPlacesMade(tools, site)
    if (made.length === 0) tools.audit({ recordType: 'Site', recordId: site.id, companyId: site.companyId, siteId: site.id, after: { unchanged: true } })
    return { made: [...made] }
  })
  return result
}

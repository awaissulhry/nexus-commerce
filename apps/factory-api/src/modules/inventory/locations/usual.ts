import { newId } from '@nexus/factory-domain/core/ids'
import { freePlaceCode, missingPlaces, type UsualPlace } from '@nexus/factory-domain/inventory/locations/usual'
import type { CommandTools, CommandTx } from '../../../core/command'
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
export async function usualPlacesInCommand(tools: CommandTools, site: { readonly id: string; readonly companyId: string }): Promise<number> {
  const { tx, now, context } = tools
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.usual-places', ${site.id}::text), 0))`
  const missing = (await missingPlacesOf(tx, [site.id])).get(site.id) ?? []
  if (missing.length === 0) return 0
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

    for (const { purpose, itemKind } of place.defaults) {
      if (await tx.defaultLocation.findFirst({ where: { siteId: site.id, purpose, itemKind, active: true }, select: { id: true } })) continue
      const latest = await tx.defaultLocation.aggregate({ where: { siteId: site.id, purpose, itemKind }, _max: { version: true } })
      const defaultId = newId()
      await tx.defaultLocation.create({ data: { id: defaultId, ...own, itemKind, purpose, locationId: id, version: (latest._max.version ?? 0) + 1, createdAt: now, updatedAt: now, createdById, updatedById: createdById }, select: { id: true } })
      tools.audit({ recordType: 'DefaultLocation', recordId: defaultId, ...own, before: null, after: { itemKind, purpose, locationId: id } })
      tools.emit({ type: 'inventory.default_location_changed', subject: defaultId, ...own, payload: { siteId: site.id, itemKind, purpose, locationId: id, change: 'SET' } })
    }
  }
  return missing.length
}

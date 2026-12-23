import type { FactoryClient } from '@nexus/factory-db'
import { FLOOR_SESSION, normalizeShiftEnds } from '@nexus/factory-domain/auth/floor/session'
import { DEFAULT_PATTERN, latestDayEndsOf, type Segment } from '@nexus/factory-domain/calendars/patterns'
import type { CommandTools, CommandTx } from '../../../core/command'

/**
 * When the shifts of a site end (FloorSettings.shiftEnds): then everybody is signed out, also on their own phone; a site that names none keeps
 * an own phone signed in for twelve hours. "Get the factory ready" asks for them (platform/admin/setup), with the usual ones filled in: those
 * of the shifts in the site's own calendar, else in its company's, else the planning default (one shift, until 17:00); of the weekday that ends
 * latest, because after the end a phone rings for no call any more (for a person hurt two hours longer: calls/phone-ring).
 */
export interface SiteShiftEnds {
  readonly ends: readonly string[]
  readonly usual: readonly string[]
}

type Place = { readonly id: string; readonly companyId: string }

export async function siteShiftEnds(client: FactoryClient | CommandTx, sites: readonly Place[]): Promise<Map<string, SiteShiftEnds>> {
  if (sites.length === 0) return new Map()
  const settings = await client.floorSettings.findMany({ where: { id: { in: sites.map((site) => site.id) } }, select: { id: true, shiftEnds: true } })
  const calendars = await client.workCalendar.findMany({
    where: { status: 'ACTIVE', shiftPatternId: { not: null }, OR: [{ scope: 'SITE', siteId: { in: sites.map((site) => site.id) } }, { scope: 'COMPANY', companyId: { in: [...new Set(sites.map((site) => site.companyId))] } }] },
    select: { scope: true, siteId: true, companyId: true, shiftPattern: { select: { segments: { select: { weekday: true, kind: true, label: true, startMinute: true, endMinute: true } } } } },
  })
  const own = new Map(settings.map((row) => [row.id, row.shiftEnds]))
  return new Map(
    sites.map((site) => {
      const calendar = calendars.find((row) => row.scope === 'SITE' && row.siteId === site.id) ?? calendars.find((row) => row.scope === 'COMPANY' && row.companyId === site.companyId)
      const fromCalendar = latestDayEndsOf((calendar?.shiftPattern?.segments ?? []) as readonly Segment[])
      const usual = fromCalendar.length > 0 ? fromCalendar : latestDayEndsOf(DEFAULT_PATTERN.segments)
      return [site.id, { ends: own.get(site.id) ?? [], usual: usual.slice(0, FLOOR_SESSION.maxShiftEnds) }]
    }),
  )
}

/**
 * The shift ends of a site that has none, set inside another command (whose caller has asked devices.manage there and checked the times). The
 * same row and history as the site's own page. A site that names its own keeps them: false, nothing changed.
 */
export async function shiftEndsInCommand(tools: CommandTools, site: Place, ends: readonly string[]): Promise<boolean> {
  const { tx, now, context } = tools
  await tx.$queryRaw`SELECT "id" FROM "FloorSettings" WHERE "id" = ${site.id}::uuid FOR UPDATE`
  const row = await tx.floorSettings.findUnique({ where: { id: site.id }, select: { shiftEnds: true } })
  if (row && row.shiftEnds.length > 0) return false
  const shiftEnds = normalizeShiftEnds(ends)
  if (row) await tx.floorSettings.update({ where: { id: site.id }, data: { shiftEnds, version: { increment: 1 } }, select: { id: true } })
  else await tx.floorSettings.create({ data: { id: site.id, companyId: site.companyId, siteId: site.id, shiftEnds, createdAt: now, createdById: context.audience === 'office' ? context.actorId : null }, select: { id: true } })
  tools.audit({ recordType: 'FloorSettings', recordId: site.id, companyId: site.companyId, siteId: site.id, before: row ? { shiftEnds: row.shiftEnds } : null, after: { shiftEnds } })
  return true
}

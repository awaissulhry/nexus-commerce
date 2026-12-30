import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { PRODUCTION_SCAN_BEHALF } from '@nexus/factory-domain/production/onbehalf/permissions'
import { ON_BEHALF_REASONS } from '@nexus/factory-domain/production/onbehalf/rules'
import type { CommandCaller } from '../../../core/command'
import { countingAcks, workerNoticeRule } from '../../../platform/privacy/read'
import { floorOrOffice, maySite, systemView } from '../scans/access'
import { reportFromOffice, reportScan, type ReportInput } from '../scans/scans'
import type { Reader } from '../scans/store'
import { scanSubjectFor } from '../settings/subject'
import type { VerifiedOverride } from '../guards/override'
import { handEntry, type HandEntryInput } from './entry'

/**
 * The team leader records work for someone who could not scan (B-W2b-47; MES-099; design floor.supervisor "Scan on behalf":
 * "Pick the station (and the person when the site names workers) → scan the bundle → counts → reason; marked 'entered by
 * the team leader'"). The entry's own checks (./entry.ts, factory-domain onbehalf/rules: the station, the person, their notice, the
 * reason; S5 N25: the own team), then the scans' report in its own command with `onBehalf`: the same rules, locks, audit and events as any report,
 * keyed `<device>.<clientScanId>`, a resend answered with the scan recorded first; the row names the person and createdById
 * the team leader (B-W2b-12's rule), and pay reads the person from it. Online and from the offline queue.
 * S5 N25 + N26 (owner round 2026-12-17): the station may be left out (the device's own; a phone's has none), the office enters it too
 * (at the basket's site, with the right there and the brand wall: scans.ts reportFromOffice), and the entry is a DONE_FOR row of the
 * history (scans/hooks/onbehalf.ts). Its twin for a start is ./start.ts.
 */

export interface OnBehalfInput extends Omit<ReportInput, 'onBehalf' | 'override' | 'ownTeam' | 'handOverride' | 'workedAt'>, HandEntryInput {}

export async function reportOnBehalf(caller: CommandCaller, input: OnBehalfInput, options: { readonly override?: VerifiedOverride | undefined; /** From the offline queue (./entry.ts), and when it was pressed by the server's clock (../scans/worked-at). */ readonly queued?: boolean | undefined; readonly workedAt?: Date | null | undefined } = {}) {
  const entry = await handEntry(caller, input, { queued: options.queued })
  const { stationId: _station, workerId: _worker, reasonCode: _reason, note: _note, override: _kit, ...report } = input
  const ownTeam = entry.checks.length > 0 ? { checks: entry.checks, override: entry.override } : undefined
  if (entry.officeSiteId) return reportFromOffice(caller, entry.officeSiteId, { ...report, onBehalf: entry.onBehalf, handOverride: entry.override })
  return reportScan(caller, { ...report, onBehalf: entry.onBehalf, ownTeam, handOverride: entry.override, override: options.override, workedAt: options.workedAt })
}

/** GET /production/on-behalf/options: the stations, the people who may be named, the reason tiles (S5 N25: the office names the site). */
export async function onBehalfOptions(caller: CommandCaller, query: { readonly siteId?: string | undefined } = {}) {
  const context = floorOrOffice(caller)
  const siteId = context.audience === 'floor' ? context.siteId : query.siteId
  if (!siteId) throw new ValidationError('Name the site.', [{ path: 'querystring/siteId', ...inWords('Required in the office.', 'In ufficio serve.') }], 'Scegli lo stabilimento.')
  const reader = context.audience === 'office' ? systemView(caller) : caller
  const site = await reader.withClient((db: Reader) => db.site.findUnique({ where: { id: siteId }, select: { id: true, companyId: true } }))
  if (!site || !maySite(context, PRODUCTION_SCAN_BEHALF, { companyId: site.companyId, siteId })) throw new NotFoundError('Site not found.', 'Stabilimento non trovato.')
  return reader.withClient(async (db: Reader) => {
    const subject = await scanSubjectFor(db, siteId)
    const stations = await db.station.findMany({ where: { siteId, status: 'ACTIVE' }, select: { id: true, code: true, name: true, lineId: true }, orderBy: { code: 'asc' } })
    const self = context.audience === 'floor' ? context.actorId : ((await db.worker.findFirst({ where: { siteId, userId: context.actorId }, select: { id: true } }))?.id ?? null)
    const people = subject === 'WORKER' ? await peopleWhoMayBeNamed(db, siteId, self) : []
    return { subject, stations, people, reasons: ON_BEHALF_REASONS.map((reason) => ({ code: reason.code, label: reason.label, needsNote: reason.needsNote })) }
  })
}

/**
 * The people of a site a report entered on behalf may name (where the site names workers): its ACTIVE workers who acknowledged the
 * notice in force (none while it has none), by name, the one entering it left out. The floor's picker above and owb-fl-lm16's office
 * count on a chain (modules/production/chains) read this one list.
 */
export async function peopleWhoMayBeNamed(db: Reader, siteId: string, except: string | null): Promise<{ id: string; name: string }[]> {
  const counting = countingAcks(await workerNoticeRule(db, siteId))
  if (!counting) return []
  const named = new Set((await db.workerNoticeAck.findMany({ where: { ...counting, siteId }, select: { workerId: true } })).map((row) => row.workerId))
  const workers = await db.worker.findMany({ where: { siteId, status: 'ACTIVE', ...(except ? { id: { not: except } } : {}) }, select: { id: true, displayName: true }, orderBy: { displayName: 'asc' } })
  return workers.filter((worker) => named.has(worker.id)).map((worker) => ({ id: worker.id, name: worker.displayName }))
}

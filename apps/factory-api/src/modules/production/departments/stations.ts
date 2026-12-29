import { newId } from '@nexus/factory-domain/core/ids'
import { centreNameOf, freeStationCode, WORK_CENTRE_OF_KIND } from '@nexus/factory-domain/production/departments/ready'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { systemView } from '../scans/access'
import { ensureWorkCentres, officeActor, type MissingCentre } from './make'

/**
 * The stations a site needs so that its people can stand somewhere: a person picks their department on the phone, and the phone takes the
 * department's station; a call for help, a problem and a question hang on one. A new factory has departments and work centres and no
 * station at all.
 *
 *   missingStations      the kinds of work each active plant has a department for and no active station of (one station serves every
 *                        department of its kind: the pick takes the only one with one tap)
 *   ensureStations       makes them, each on the work centre of its kind (made too when it lacks), named as the department is: "Fill in the
 *                        usual things" (platform/admin/setup)
 *   stationForCall       the first station of a site, made by a call that would have none to hang on: a call for help and a question are
 *                        never refused for that. Written as the tenant's system, with its history row; one at a time for each site, so many
 *                        calls in one moment make one station
 */

type Kind = MissingCentre['kind']
const isKind = (kind: string): kind is Kind => Object.hasOwn(WORK_CENTRE_OF_KIND, kind)

export interface MissingStation {
  readonly companyId: string
  readonly siteId: string
  readonly siteCode: string
  readonly kind: Kind
  /** What it will be called: its department in the company's language, or the work when several departments do it. */
  readonly name: string
}

/** The longest name a station takes (platform/admin/org). */
const NAME_MAX = 200

type Reads = Pick<CommandTx, 'site' | 'department' | 'station'>

/**
 * The name of a station of this kind at a company that speaks this language. One table serves every department of its kind, so it carries the
 * names of all of them ("Pattern, Cutting"): who stands at Pattern finds their station, and a call from there names their place too.
 */
function nameOf(departments: readonly { readonly name: string; readonly nameI18n: unknown; readonly workCentreKind: string }[], kind: Kind, locale: string): string {
  const own = departments.filter((department) => department.workCentreKind === kind)
  if (own.length === 0) return centreNameOf(kind, locale)
  const names = own.map(({ name, nameI18n }) => {
    const words = nameI18n && typeof nameI18n === 'object' ? (nameI18n as Record<string, unknown>)[locale] : undefined
    return typeof words === 'string' && words.trim() !== '' ? words : name
  })
  const all = [...new Set(names)].join(', ')
  // Three sewing departments are "Stitching": a list of names is no name.
  return new Set(names).size <= 2 && all.length <= NAME_MAX ? all : centreNameOf(kind, locale)
}

const DEPARTMENTS = { where: { status: 'ACTIVE' as const }, orderBy: [{ seq: 'asc' as const }, { number: 'asc' as const }], select: { id: true, name: true, nameI18n: true, workCentreKind: true } }
const SITE = { id: true, companyId: true, code: true, company: { select: { locale: true } } } as const

/** `only`: these kinds of work and no other (the departments made in the same press). */
export async function missingStations(db: Reads, only?: readonly string[]): Promise<MissingStation[]> {
  const departments = await db.department.findMany(DEPARTMENTS)
  const kinds = [...new Set(departments.map((department) => department.workCentreKind as string))].filter(isKind).filter((kind) => only === undefined || only.includes(kind))
  if (kinds.length === 0) return []
  const sites = await db.site.findMany({ where: { kind: 'PLANT', status: 'ACTIVE' }, orderBy: [{ code: 'asc' }, { id: 'asc' }], select: SITE })
  if (sites.length === 0) return []
  const stations = await db.station.findMany({ where: { siteId: { in: sites.map((site) => site.id) }, status: 'ACTIVE' }, select: { siteId: true, workCentre: { select: { kind: true } } } })
  const there = new Set(stations.map((station) => `${station.siteId}|${station.workCentre.kind}`))
  return sites.flatMap((site) =>
    kinds.filter((kind) => !there.has(`${site.id}|${kind}`)).map((kind) => ({ companyId: site.companyId, siteId: site.id, siteCode: site.code, kind, name: nameOf(departments, kind, site.company.locale) })),
  )
}

/** One station on the site's work centre of the kind (the centre is made when there is none). Under lockStations. */
async function writeStation(tools: CommandTools, station: Omit<MissingStation, 'siteCode'>): Promise<string> {
  const { tx, now } = tools
  await ensureWorkCentres(tools, [station.kind], station.siteId)
  const centre = await tx.workCentre.findFirstOrThrow({ where: { siteId: station.siteId, kind: station.kind, status: 'ACTIVE' }, orderBy: [{ code: 'asc' }, { id: 'asc' }], select: { id: true } })
  const taken = new Set((await tx.station.findMany({ where: { siteId: station.siteId }, select: { code: true } })).map((row) => row.code))
  const id = newId()
  const code = freeStationCode(station.kind, taken)
  const scope = { companyId: station.companyId, siteId: station.siteId }
  await tx.station.create({ data: { id, ...scope, lineId: null, workCentreId: centre.id, code, name: station.name, createdAt: now, updatedAt: now, createdById: officeActor(tools) }, select: { id: true } })
  tools.audit({ action: 'org.createStation', recordType: 'Station', recordId: id, ...scope, after: { code, name: station.name, lineId: null, workCentreId: centre.id, status: 'ACTIVE' } })
  return id
}

const lockStations = (tx: CommandTx, siteId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.first-station', ${siteId}::text), 0))`

/** Makes the stations `missingStations` names; how many. */
export async function ensureStations(tools: CommandTools, only?: readonly string[]): Promise<number> {
  const asked = await missingStations(tools.tx, only)
  for (const siteId of [...new Set(asked.map((station) => station.siteId))].sort()) await lockStations(tools.tx, siteId)
  // Read again behind the locks: a call may have made one meanwhile.
  const missing = asked.length === 0 ? [] : await missingStations(tools.tx, only)
  for (const station of missing) await writeStation(tools, station)
  return missing.length
}

/** Another call made it in the same moment (seen behind the lock): nothing written. */
class ThereAlready extends Error {
  constructor(readonly stationId: string) {
    super('there already')
  }
}

/** An active station of the site on no team's line: a call of anybody may hang there, and no other team hears of it for that. */
export async function nobodysStation(tx: Pick<CommandTx, 'station' | 'team'>, siteId: string): Promise<string | null> {
  const lines = (await tx.team.findMany({ where: { siteId, status: 'ACTIVE', lineId: { not: null } }, select: { lineId: true } })).flatMap((team) => team.lineId ?? [])
  return (await tx.station.findFirst({ where: { siteId, status: 'ACTIVE', OR: [{ lineId: null }, { lineId: { notIn: lines } }] }, orderBy: [{ code: 'asc' }, { id: 'asc' }], select: { id: true } }))?.id ?? null
}

/**
 * A station at the site that a call from no station may hang on, made now: of the department its sender picked, else of the factory's first
 * department. It stands on no line.
 */
export async function stationForCall(caller: CommandCaller, siteId: string, departmentId: string | null): Promise<string> {
  const make = () => command(systemView(caller), { name: 'production.firstStation', idempotencyKey: `first-station:${newId()}`, input: { siteId, departmentId } }, async (tools) => {
    const { tx } = tools
    await lockStations(tx, siteId)
    const there = await nobodysStation(tx, siteId)
    if (there) throw new ThereAlready(there)
    const site = await tx.site.findUniqueOrThrow({ where: { id: siteId }, select: SITE })
    const departments = await tx.department.findMany(DEPARTMENTS)
    const kindOf = (department: { readonly workCentreKind: string } | undefined): Kind | null => (department && isKind(department.workCentreKind) ? department.workCentreKind : null)
    const kind = kindOf(departments.find((department) => department.id === departmentId)) ?? kindOf(departments.find((department) => isKind(department.workCentreKind))) ?? 'SEWING'
    return { stationId: await writeStation(tools, { companyId: site.companyId, siteId, kind, name: nameOf(departments, kind, site.company.locale) }) }
  })
  for (let again = false; ; again = true) {
    try {
      return (await make()).result.stationId
    } catch (error) {
      if (error instanceof ThereAlready) return error.stationId
      // The office made a work centre or a station with the same code in the same moment: once more, and what it made is seen.
      if (again || (error as { code?: unknown } | null)?.code !== 'P2002') throw error
    }
  }
}

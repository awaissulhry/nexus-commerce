import type { WorkCentreKind } from '@nexus/factory-domain/product/routing/operations'
import { newId } from '@nexus/factory-domain/core/ids'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { centreNameOf, freeCentreCode, missingReady, readyNames, readySeq, WORK_CENTRE_OF_KIND } from '@nexus/factory-domain/production/departments/ready'
import { defaultOperationCode, departmentRefusalWords, nextDepartmentNumber, type DepartmentRefusal } from '@nexus/factory-domain/production/departments/rules'
import type { CommandTools, CommandTx } from '../../../core/command'

/**
 * Making departments inside a command: used by "Add department" and "What happens here?" (./manage, ./work), by the ready ones
 * (./manage makeReady), by "Fill in the usual things" (platform/admin/setup) and by a new factory's first company
 * (platform/admin/first-company). Each caller has asked the right and opened the command; everything here writes its own audit rows
 * and events in the caller's transaction.
 *
 *   writeDepartment      a department of the whole factory and its ONE default library operation DEPT-<number>
 *   writeReady           the ready departments the factory lacks, with their own number (another one when an older department took
 *                        it), names, icon and tone
 *   ensureWorkCentres    ONE work centre of each kind at every plant of the factory (or at the one named: a new company's) that has no active one: without it a printed
 *                        work order has no place for the step. Part of making the department (its right is enough): a work centre
 *                        carries no machine, no station and no money.
 */

const NUMBER_LOCK = 'factory.department'

export function refused(code: DepartmentRefusal, facts: { readonly code?: string; readonly names?: string } = {}): DomainError {
  const message = departmentRefusalWords(code, 'en', facts)
  return new DomainError(code === 'NAME_EMPTY' || code.startsWith('ORDER_') ? 'validation_failed' : 'conflict', message, [
    { path: `refusal/${code}`, message },
    // What stands in the way, for a screen that says the refusal in its own language.
    ...(facts.names ? [{ path: 'refusal/names', message: facts.names }] : []),
  ])
}

export const officeActor = (tools: CommandTools): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

/** The tenant's departments, one keeper at a time (numbers and names are decided under this lock). */
export async function lockDepartments(tx: CommandTx) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', ${NUMBER_LOCK}::text, current_setting('factory.tenant_id', true)), 0))`
  return tx.department.findMany({ select: { id: true, number: true, name: true, shortName: true, tone: true, status: true, seq: true, version: true, companyId: true, workCentreKind: true } })
}

export interface NewDepartment {
  readonly number: number
  readonly name: string
  readonly shortName: string
  /** Names per language; the library operation keeps English and Italian only. */
  readonly names?: Readonly<Record<string, string>>
  readonly tone: string
  readonly icon: string
  readonly workCentreKind: WorkCentreKind
  readonly seq: number
  readonly floorReady: boolean
}

/** One department of the whole factory and its default library operation, written and audited; its id. Under lockDepartments. */
export async function writeDepartment(tools: CommandTools, entry: NewDepartment): Promise<string> {
  const { tx, now } = tools
  const { number, name, shortName, names, tone, icon, workCentreKind, seq, floorReady } = entry
  const code = defaultOperationCode(number)
  if (await tx.operation.findFirst({ where: { code }, select: { id: true } })) throw refused('CODE_TAKEN', { code })
  const id = newId()
  const operationId = newId()
  const stamp = { createdAt: now, updatedAt: now, createdById: officeActor(tools) }
  const operationNames = names ? Object.fromEntries(Object.entries(names).filter(([language]) => language === 'en' || language === 'it')) : undefined
  await tx.department.create({ data: { id, number, name, shortName, ...(names ? { nameI18n: { ...names } } : {}), tone, icon, workCentreKind, seq, floorReady, ...stamp }, select: { id: true } })
  await tx.operation.create({
    data: { id: operationId, code, name, ...(operationNames ? { nameI18n: operationNames } : {}), workCentreKind, standardMinutes: '0', departmentId: id, departmentDefault: true, ...stamp },
    select: { id: true },
  })
  tools.audit({ action: 'production.departments.create', recordType: 'Department', recordId: id, companyId: null, after: { number, name, shortName, ...(names ? { nameI18n: { ...names } } : {}), tone, icon, workCentreKind, floorReady, status: 'ACTIVE', defaultOperationId: operationId } })
  tools.audit({ action: 'product.operations.create', recordType: 'Operation', recordId: operationId, companyId: null, after: { companyId: null, code, name, workCentreKind, standardMinutes: '0', departmentId: id, departmentDefault: true, status: 'ACTIVE' } })
  tools.emit({ type: 'production.department_changed', subject: id, companyId: null, payload: { departmentId: id, number, change: 'CREATED' } })
  tools.emit({ type: 'operation.created', subject: operationId, companyId: null, payload: { operationId, code } })
  return id
}

/** The ready departments of `numbers` the factory lacks, made in the list's order; their ids by the list's number. */
export async function writeReady(tools: CommandTools, numbers: readonly number[]): Promise<Map<number, string>> {
  const departments = await lockDepartments(tools.tx)
  const taken = departments.map((department) => department.number)
  const made = new Map<number, string>()
  for (const entry of missingReady(numbers, departments)) {
    const number = taken.includes(entry.number) ? nextDepartmentNumber(taken) : entry.number
    taken.push(number)
    made.set(
      entry.number,
      await writeDepartment(tools, {
        number,
        name: entry.name,
        shortName: entry.shortName,
        names: readyNames(entry),
        tone: entry.tone,
        icon: entry.icon,
        workCentreKind: entry.kind,
        seq: readySeq(entry.number),
        floorReady: entry.floorReady,
      }),
    )
  }
  return made
}

export interface MissingCentre {
  readonly companyId: string
  readonly siteId: string
  readonly siteCode: string
  readonly kind: Exclude<WorkCentreKind, 'SUBCONTRACT'>
  /** What it will be called, in the company's language. */
  readonly name: string
}

/** The kinds each active plant (or this one site) has no active work centre of (an outside workshop's kind stands at no site). */
export async function missingCentres(db: Pick<CommandTx, 'site' | 'workCentre'>, kinds: readonly string[], siteId?: string): Promise<MissingCentre[]> {
  const wanted = [...new Set(kinds)].filter((kind): kind is MissingCentre['kind'] => Object.hasOwn(WORK_CENTRE_OF_KIND, kind))
  if (wanted.length === 0) return []
  const sites = await db.site.findMany({ where: siteId === undefined ? { kind: 'PLANT', status: 'ACTIVE' } : { id: siteId }, orderBy: [{ code: 'asc' }, { id: 'asc' }], select: { id: true, companyId: true, code: true, company: { select: { locale: true } } } })
  if (sites.length === 0) return []
  const centres = await db.workCentre.findMany({ where: { siteId: { in: sites.map((site) => site.id) }, status: 'ACTIVE', kind: { in: wanted } }, select: { siteId: true, kind: true } })
  const there = new Set(centres.map((centre) => `${centre.siteId}|${centre.kind}`))
  return sites.flatMap((site) => wanted.filter((kind) => !there.has(`${site.id}|${kind}`)).map((kind) => ({ companyId: site.companyId, siteId: site.id, siteCode: site.code, kind, name: centreNameOf(kind, site.company.locale) })))
}

/** Makes the work centres `missingCentres` names; how many. */
export async function ensureWorkCentres(tools: CommandTools, kinds: readonly string[], siteId?: string): Promise<number> {
  const { tx, now } = tools
  const missing = await missingCentres(tx, kinds, siteId)
  if (missing.length === 0) return 0
  const codes = new Map<string, Set<string>>()
  for (const row of await tx.workCentre.findMany({ where: { siteId: { in: missing.map((centre) => centre.siteId) } }, select: { siteId: true, code: true } })) codes.set(row.siteId, (codes.get(row.siteId) ?? new Set()).add(row.code))
  for (const centre of missing) {
    const taken = codes.get(centre.siteId) ?? new Set<string>()
    const code = freeCentreCode(centre.kind, taken)
    codes.set(centre.siteId, taken.add(code))
    const id = newId()
    const { name } = centre
    await tx.workCentre.create({ data: { id, companyId: centre.companyId, siteId: centre.siteId, code, name, kind: centre.kind, createdAt: now, updatedAt: now, createdById: officeActor(tools) }, select: { id: true } })
    tools.audit({ action: 'org.createWorkCentre', recordType: 'WorkCentre', recordId: id, companyId: centre.companyId, siteId: centre.siteId, after: { code, name, kind: centre.kind, status: 'ACTIVE' } })
  }
  return missing.length
}

import type { Prisma } from '@nexus/factory-db'
import { DomainError, ForbiddenError, NotFoundError, UnauthenticatedError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { LOCALES } from '@nexus/factory-domain/email/rules'
import type { CreateDepartmentBody, DepartmentMoveBody, DepartmentOrderBody, ReadyDepartmentsBody, UpdateDepartmentBody } from '@nexus/factory-domain/production/departments/contracts'
import { PRODUCTION_DEPARTMENTS_MANAGE } from '@nexus/factory-domain/production/departments/permissions'
import { READY_DEPARTMENTS, WORK_GIVES } from '@nexus/factory-domain/production/departments/ready'
import {
  cleanName,
  closeRefusal,
  departmentRefusalWords,
  nameTakenBy,
  nextDepartmentNumber,
  nextSeq,
  orderRefusal,
  renameRefusal,
  seqAt,
  turnOf,
} from '@nexus/factory-domain/production/departments/rules'
import { command, StaleVersionError, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { mayWrite } from '../../product/materials/store'
import type { DepartmentView } from './contract'
import { ensureWorkCentres, lockDepartments, refused, writeDepartment, writeReady } from './make'
import { DEPARTMENT_COLUMNS, departmentViewOf } from './read'

/**
 * Keeping the factory's departments (owb-pd1 1.3; design § 5x "Manage departments" inside the route builder; S4 settle 7):
 * add, rename, close and open again. production.departments.manage over the department's company (a department of the whole
 * factory — every seeded one, and every one added here — by a grant over every company, as the operation library's
 * tenant-wide rows). Each act is ONE command with its audit rows and `production.department_changed`.
 *
 *   POST  /production/departments            { name, shortName?, work? }            → 201 { department }
 *         the next number (the highest ever given + 1, under the tenant's department lock, never one used before, 10 or more),
 *         owr-s4-5 step 4: its icon and tone by turn (factory-domain turnOf); its kind and floor screens by what happens there
 *         (`work`, factory-domain WORK_GIVES; left out: OTHER = ASSEMBLY, not on the floor); AND its ONE default library operation
 *         (DEPT-<number>, the department's name and kind, 0 standard minutes, departmentDefault) — the step a route makes
 *         from the department (pd2); AND one work centre of its kind at every plant that has none (./make ensureWorkCentres).
 *   POST  /production/departments/ready      { numbers }                            → { made, workCentres, departments }
 *         the ready departments of the list the factory lacks, with their work centres.
 *   POST  /production/departments/:id/work   { version, work }                      → { department }   (./work)
 *   PATCH /production/departments/:id        { version, name?, shortName?, nameI18n? } → { department }
 *         renames the default operation with it (its name and names per language).
 *   POST  /production/departments/:id/close | /open  { version }                     → { department }
 *         a closed department leaves the builder's list; routes keep it; nothing is deleted. Its default operation is set
 *         ARCHIVED with it (no new step names it) and ACTIVE again on open.
 *
 *   PUT   /production/departments/order      { order: [{ id, version }] }              → { departments }
 *         owr-s4-5 step 4 (D4): the factory's order — every department once (closed ones too), seq = place × 10, ONE command,
 *         each moved row at its version (409 stale) with its audit row. No event yet: the "moved" change needs S5's yes on
 *         production.department_changed (LF2 shared-asks 2026-11-29 23:29; unanswered) — a screen reads the list again.
 *
 * Refusals (code at `refusal/<code>`, words of factory-domain production/departments/rules): NAME_EMPTY 400 · ORDER_TWICE,
 * ORDER_UNKNOWN, ORDER_MISSING 400 · NAME_TAKEN 409 ·
 * FLOOR_FIXED 409 (a floor department: its name stays, it never closes) · CLOSED 409 (rename a closed one) · CODE_TAKEN 409 (the
 * operation code DEPT-<n> is used by another operation) · a stale version 409 (command()'s record guard) · 404 for a department
 * of a company outside the person's grants.
 */

export function officeContextOf(caller: CommandCaller): RequestContext {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  return context
}

export function assertMayManage(context: RequestContext, companyId: string | null): void {
  if (!mayWrite(actorOf(context), PRODUCTION_DEPARTMENTS_MANAGE, companyId)) {
    throw new ForbiddenError(companyId === null ? 'A department of the whole factory is kept only by a role over every company.' : 'Keeping the departments needs the right to keep them (the production manager).', companyId === null ? 'Un reparto di tutta la fabbrica lo cambia solo chi ha un ruolo su tutte le aziende.' : 'Per cambiare i reparti serve il diritto di gestirli (il responsabile di produzione).')
  }
}

/** The department as the person may keep it; another company's (outside the person's grants) or another tenant's is not found. */
export async function readForKeeping(caller: CommandCaller, departmentId: string) {
  const context = officeContextOf(caller)
  if (!isUuid(departmentId)) throw new NotFoundError('Department not found.')
  const row = await caller.withClient((client) => client.department.findUnique({ where: { id: departmentId }, select: { ...DEPARTMENT_COLUMNS, companyId: true } }))
  if (!row || !can(actorOf(context), PRODUCTION_DEPARTMENTS_MANAGE, { companyId: row.companyId })) throw new NotFoundError('Department not found.')
  return row
}

export async function viewInTx(tx: CommandTx, departmentId: string): Promise<DepartmentView> {
  return departmentViewOf(await tx.department.findUniqueOrThrow({ where: { id: departmentId }, select: DEPARTMENT_COLUMNS }))
}

/** The department's ONE default library operation (owb-b1 G3: a partial unique), or null for one made before it had one. */
export const defaultOperationOf = (tx: CommandTx, departmentId: string) =>
  tx.operation.findFirst({ where: { departmentId, departmentDefault: true }, select: { id: true, code: true, name: true, status: true, version: true, workCentreKind: true } })

const isUniqueViolation = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'P2002'

// ---- add ---------------------------------------------------------------------------------------------------------------

/** production.departments.create: a new department of the whole factory, its default library operation, and a work centre of its kind where a plant has none. */
export async function createDepartment(caller: CommandCaller, body: CreateDepartmentBody, idempotencyKey?: string): Promise<DepartmentView> {
  const context = officeContextOf(caller)
  assertMayManage(context, null)
  const name = cleanName(body.name)
  if (name === '') throw refused('NAME_EMPTY')
  const shortName = cleanName(body.shortName) || name
  const gives = WORK_GIVES[body.work ?? 'OTHER']

  const { result } = await command(caller, { name: 'production.departments.create', idempotencyKey, input: body }, async (tools) => {
    const { tx } = tools
    const departments = await lockDepartments(tx)
    if (nameTakenBy(name, departments) || nameTakenBy(shortName, departments)) throw refused('NAME_TAKEN')
    const number = nextDepartmentNumber(departments.map((department) => department.number))
    // owr-s4-5 step 4 (C2): the icon and the tone by turn (the design's deptAdd), never "the first free tone".
    const { icon, tone } = turnOf(number)
    const id = await writeDepartment(tools, { number, name, shortName, icon, tone, workCentreKind: gives.workCentreKind, seq: nextSeq(departments.map((department) => department.seq)), floorReady: gives.floorReady })
    await ensureWorkCentres(tools, [gives.workCentreKind])
    return viewInTx(tx, id)
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw refused('NAME_TAKEN')
    throw error
  })
  return result
}

/**
 * production.departments.ready: the ready departments of `numbers` the factory lacks (names, kind, icon and tone of the list), and a
 * work centre of each asked kind where a plant has none. Those it has are left as they are; asked twice, the second makes nothing.
 */
export async function makeReady(caller: CommandCaller, body: ReadyDepartmentsBody, idempotencyKey?: string): Promise<{ made: number; workCentres: number; departments: DepartmentView[] }> {
  const context = officeContextOf(caller)
  assertMayManage(context, null)
  const { result } = await command(caller, { name: 'production.departments.ready', idempotencyKey, input: body }, async (tools) => {
    const { tx } = tools
    const made = await writeReady(tools, body.numbers)
    const workCentres = await ensureWorkCentres(tools, READY_DEPARTMENTS.filter((entry) => body.numbers.includes(entry.number)).map((entry) => entry.kind))
    const rows = await tx.department.findMany({ orderBy: [{ seq: 'asc' }, { number: 'asc' }], select: DEPARTMENT_COLUMNS })
    // All there already: one row says so (every command is audited).
    if (made.size === 0 && workCentres === 0) tools.audit({ recordType: 'Department', recordId: rows[0]!.id, companyId: null, after: { ready: 'unchanged', numbers: body.numbers } })
    return { made: made.size, workCentres, departments: rows.map(departmentViewOf) }
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw refused('NAME_TAKEN')
    throw error
  })
  return result
}

// ---- rename ------------------------------------------------------------------------------------------------------------

/** production.departments.update: its name, short name or names per language; its default operation is renamed with it. */
export async function updateDepartment(caller: CommandCaller, departmentId: string, body: UpdateDepartmentBody, idempotencyKey?: string): Promise<DepartmentView> {
  const context = officeContextOf(caller)
  const seen = await readForKeeping(caller, departmentId)
  assertMayManage(context, seen.companyId)
  const { version, ...patch } = body
  const early = renameRefusal(seen, patch)
  if (early) throw refused(early)
  const name = patch.name === undefined ? seen.name : cleanName(patch.name)
  const shortName = patch.shortName === undefined ? seen.shortName : cleanName(patch.shortName)
  const names: Prisma.InputJsonObject | null | undefined = patch.nameI18n === undefined ? undefined : patch.nameI18n === null ? null : { ...patch.nameI18n }
  const wordsBefore = departmentViewOf(seen).nameI18n
  const namesChange = names !== undefined && JSON.stringify(names ?? {}) !== JSON.stringify(wordsBefore)
  if (name === seen.name && shortName === seen.shortName && !namesChange) return departmentViewOf(seen)

  const { result } = await command(
    caller,
    { name: 'production.departments.update', idempotencyKey, input: { departmentId, ...body }, record: { type: 'Department', id: departmentId, expectedVersion: version } },
    async (tools) => {
      const { tx, now } = tools
      const departments = await lockDepartments(tx)
      const row = await tx.department.findUniqueOrThrow({ where: { id: departmentId }, select: { ...DEPARTMENT_COLUMNS, companyId: true } })
      const refusal = renameRefusal(row, { name, shortName })
      if (refusal) throw refused(refusal)
      if ((name !== row.name && nameTakenBy(name, departments, departmentId)) || (shortName !== row.shortName && nameTakenBy(shortName, departments, departmentId))) throw refused('NAME_TAKEN')
      await tx.department.update({ where: { id: departmentId }, data: { name, shortName, ...(names ? { nameI18n: names } : {}), updatedAt: now }, select: { id: true } })
      if (names === null) await tx.$executeRaw`UPDATE "Department" SET "nameI18n" = NULL WHERE "id" = ${departmentId}::uuid`
      tools.audit({
        recordType: 'Department',
        recordId: departmentId,
        companyId: row.companyId,
        before: { name: row.name, shortName: row.shortName, nameI18n: departmentViewOf(row).nameI18n },
        after: { name, shortName, nameI18n: names === undefined ? departmentViewOf(row).nameI18n : names },
      })
      tools.emit({ type: 'production.department_changed', subject: departmentId, companyId: row.companyId, payload: { departmentId, number: row.number, change: 'RENAMED' } })
      // Its default library operation takes the new name (a route shows the department's name; the library its operation's).
      // owb-pd-f1b: the library keeps names in its own languages only (LOCALES, it and en): the Urdu name stays on the department.
      const operation = await defaultOperationOf(tx, departmentId)
      const operationNames = names ? Object.fromEntries(Object.entries(names).filter(([language]) => (LOCALES as readonly string[]).includes(language))) : names
      if (operation && (operation.name !== name || names !== undefined)) {
        await tx.operation.update({ where: { id: operation.id }, data: { name, ...(operationNames ? { nameI18n: operationNames } : {}), version: { increment: 1 }, updatedAt: now }, select: { id: true } })
        if (names === null) await tx.$executeRaw`UPDATE "Operation" SET "nameI18n" = NULL WHERE "id" = ${operation.id}::uuid`
        tools.audit({ action: 'product.operations.update', recordType: 'Operation', recordId: operation.id, companyId: row.companyId, before: { name: operation.name }, after: { name, ...(operationNames !== undefined ? { nameI18n: operationNames } : {}) } })
        tools.emit({ type: 'operation.updated', subject: operation.id, companyId: row.companyId, payload: { operationId: operation.id, code: operation.code, fields: names !== undefined ? ['name', 'nameI18n'] : ['name'] } })
      }
      return viewInTx(tx, departmentId)
    },
  ).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw refused('NAME_TAKEN')
    throw error
  })
  return result
}

// ---- close, open -------------------------------------------------------------------------------------------------------

/** production.departments.close / open: out of the builder's list and back; routes keep it, nothing is deleted. */
export async function moveDepartment(caller: CommandCaller, departmentId: string, to: 'CLOSED' | 'ACTIVE', body: DepartmentMoveBody, idempotencyKey?: string): Promise<DepartmentView> {
  const context = officeContextOf(caller)
  const seen = await readForKeeping(caller, departmentId)
  assertMayManage(context, seen.companyId)
  if (to === 'CLOSED') {
    const refusal = closeRefusal(seen)
    if (refusal) throw refused(refusal)
  }
  // Already so: nothing changes (no command, no version bump), as a PATCH with no change.
  if (seen.status === to) return departmentViewOf(seen)

  const { result } = await command(
    caller,
    { name: to === 'CLOSED' ? 'production.departments.close' : 'production.departments.open', idempotencyKey, input: { departmentId, ...body }, record: { type: 'Department', id: departmentId, expectedVersion: body.version } },
    async (tools) => {
      const { tx, now } = tools
      const row = await tx.department.findUniqueOrThrow({ where: { id: departmentId }, select: { ...DEPARTMENT_COLUMNS, companyId: true } })
      if (to === 'CLOSED') {
        const refusal = closeRefusal(row)
        if (refusal) throw refused(refusal)
      }
      await tx.department.update({ where: { id: departmentId }, data: { status: to, updatedAt: now }, select: { id: true } })
      tools.audit({ recordType: 'Department', recordId: departmentId, companyId: row.companyId, before: { status: row.status }, after: { status: to } })
      tools.emit({ type: 'production.department_changed', subject: departmentId, companyId: row.companyId, payload: { departmentId, number: row.number, change: to === 'CLOSED' ? 'CLOSED' : 'OPENED' } })
      // Its default operation follows it: archived while the department is closed (no new step names it), active again on open.
      const operation = await defaultOperationOf(tx, departmentId)
      const operationTo = to === 'CLOSED' ? 'ARCHIVED' : 'ACTIVE'
      if (operation && operation.status !== operationTo) {
        await tx.operation.update({ where: { id: operation.id }, data: { status: operationTo, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
        tools.audit({ action: to === 'CLOSED' ? 'product.operations.archive' : 'product.operations.reactivate', recordType: 'Operation', recordId: operation.id, companyId: row.companyId, before: { status: operation.status }, after: { status: operationTo } })
        tools.emit({ type: 'operation.status_changed', subject: operation.id, companyId: row.companyId, payload: { operationId: operation.id, code: operation.code, status: operationTo } })
      }
      return viewInTx(tx, departmentId)
    },
  )
  return result
}

// ---- owr-s4-5 step 4 (D4): the factory's order ------------------------------------------------------------------------

/** production.departments.order: every department once, seq = place × 10; each moved row at its version, audited. */
export async function orderDepartments(caller: CommandCaller, body: DepartmentOrderBody, idempotencyKey?: string): Promise<{ departments: DepartmentView[] }> {
  const context = officeContextOf(caller)
  assertMayManage(context, null)
  const { result } = await command(caller, { name: 'production.departments.order', idempotencyKey, input: body }, async (tools) => {
    const { tx, now } = tools
    const departments = await lockDepartments(tx)
    const refusal = orderRefusal(
      body.order.map((entry) => entry.id),
      departments.map((department) => department.id),
    )
    if (refusal) {
      const message = departmentRefusalWords(refusal.code)
      throw new DomainError('validation_failed', message, [{ path: `refusal/${refusal.code}`, message }, ...refusal.ids.map((id) => ({ path: `body/order/${id}`, message }))])
    }
    const byId = new Map(departments.map((department) => [department.id, department]))
    let moved = 0
    for (const [place, entry] of body.order.entries()) {
      const row = byId.get(entry.id)!
      if (row.version !== entry.version) throw new StaleVersionError('Department', row.id, row.version, entry.version)
      const seq = seqAt(place + 1)
      if (row.seq === seq) continue
      const { count } = await tx.department.updateMany({ where: { id: row.id, version: row.version }, data: { seq, version: row.version + 1, updatedAt: now } })
      if (count !== 1) throw new StaleVersionError('Department', row.id, row.version + 1, row.version)
      tools.audit({ recordType: 'Department', recordId: row.id, companyId: row.companyId, before: { seq: row.seq }, after: { seq } })
      moved++
    }
    // Nothing moved: one row says so (every command is audited).
    if (moved === 0) tools.audit({ recordType: 'Department', recordId: departments[0]!.id, companyId: null, after: { order: 'unchanged' } })
    const rows = await tx.department.findMany({ orderBy: [{ seq: 'asc' }, { number: 'asc' }], select: DEPARTMENT_COLUMNS })
    return { departments: rows.map(departmentViewOf) }
  })
  return result
}

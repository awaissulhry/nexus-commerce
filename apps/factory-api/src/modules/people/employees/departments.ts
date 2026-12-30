import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { saidAlways, NotFoundError, said } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { PEOPLE_EMPLOYEES_MANAGE, PEOPLE_VIEW } from '@nexus/factory-domain/people/employees/permissions'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorIdOf, assertMay, assertMayWrite, may, officeOf, refuse } from './access'
import { lockEmployee, readEmployee, type EmployeeRow } from './store'

/**
 * owr-s3-fin3 (finish audit row 6, "Way B"; prototype org.js:176-177 "Can work in", :328 personSkill) — the departments a person can
 * work in, their own fact (EmployeeDepartment; NOT the skills: the qualification check, pay, efficiency and instructions stay on the
 * skills, untouched):
 *
 *   GET /people/employees/:employeeId/departments   the departments in force (open ones, in the factory's order); for a reader who may
 *                                                   change them (people.employees.manage) also every open department to offer
 *   PUT /people/employees/:employeeId/departments   { departmentIds }: the set in force from now — a department pressed on gets a row
 *                                                   (since now, by the person), one pressed off ends its row (until now); nothing is
 *                                                   deleted. people.employees.manage over the person; a person who left is refused;
 *                                                   a department not open, or of another company, is refused in words. One audit
 *                                                   row on the person ("Can work in: A → A, B" in their History).
 *
 * The floor reads none of this: the floor role has no grant on the table, and the Me page's "I can work in" is
 * production/floornotes/profile.ts reading the signed-in worker's own rows. A department is named or not: no level, no figure.
 */

type Client = FactoryClient | CommandTx

const MANAGE_WORDS = saidAlways('The departments a person can work in are kept by a role that keeps the HR register.', 'I reparti in cui una persona può lavorare li tiene chi gestisce il registro del personale.')
const DEPARTMENT = { id: true, number: true, name: true, shortName: true, nameI18n: true, tone: true, icon: true } as const
const ORDER = [{ seq: 'asc' as const }, { number: 'asc' as const }]

const wordsOf = (value: Prisma.JsonValue | null): Record<string, string> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).flatMap(([key, word]) => (typeof word === 'string' ? [[key, word]] : []))) : {}
const departmentOut = (row: Prisma.DepartmentGetPayload<{ select: typeof DEPARTMENT }>) => ({ ...row, nameI18n: wordsOf(row.nameI18n) })

/** The departments the person can work in now: their open rows' departments that are still open, in the factory's order. */
export async function departmentsOf(client: Client, employeeId: string) {
  const open = await client.employeeDepartment.findMany({ where: { employeeId, until: null }, select: { departmentId: true } })
  if (open.length === 0) return []
  const rows = await client.department.findMany({ where: { id: { in: open.map((row) => row.departmentId) }, status: 'ACTIVE' }, orderBy: ORDER, select: DEPARTMENT })
  return rows.map(departmentOut)
}

/** Every open department a person of this company may be pressed on for (the company's own and the whole factory's). */
const offeredOf = async (client: Client, companyId: string) =>
  (await client.department.findMany({ where: { status: 'ACTIVE', OR: [{ companyId: null }, { companyId }] }, orderBy: ORDER, select: DEPARTMENT })).map(departmentOut)

async function answerOf(client: Client, employee: Pick<EmployeeRow, 'id' | 'companyId' | 'siteId' | 'status'>, change: boolean) {
  const mayChange = change && employee.status !== 'LEFT'
  return { departments: await departmentsOf(client, employee.id), offered: mayChange ? await offeredOf(client, employee.companyId) : null, may: { change: mayChange } }
}

/** GET /people/employees/:employeeId/departments. */
export async function employeeDepartments(caller: CommandCaller, employeeId: string) {
  const context = officeOf(caller)
  return caller.withClient(async (client) => {
    const employee = isUuid(employeeId) ? await readEmployee(client, employeeId) : null
    if (!employee) throw new NotFoundError('Employee not found.')
    assertMay(context, PEOPLE_VIEW, employee, 'Employee')
    return answerOf(client, employee, may(context, PEOPLE_EMPLOYEES_MANAGE, employee))
  })
}

/** PUT /people/employees/:employeeId/departments. */
export async function setEmployeeDepartments(caller: CommandCaller, employeeId: string, body: { readonly departmentIds: readonly string[] }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const known = isUuid(employeeId) ? await caller.withClient((client) => readEmployee(client, employeeId)) : null
  if (!known) throw new NotFoundError('Employee not found.')
  assertMay(context, PEOPLE_VIEW, known, 'Employee')
  assertMayWrite(context, PEOPLE_EMPLOYEES_MANAGE, known, MANAGE_WORDS)
  const wanted = [...new Set(body.departmentIds)]
  const { result } = await command(caller, { name: 'people.setDepartments', idempotencyKey, input: { employeeId, departmentIds: wanted } }, async (tools) => {
    const { tx, now } = tools
    // The person's row locked: two presses on one person are decided one after the other (one row in force per department).
    const person = (await lockEmployee(tx, employeeId))!
    if (person.status === 'LEFT') refuse('LEFT', said('This person has left: the departments they can work in no longer change.', 'Questa persona non lavora più qui: i reparti in cui può lavorare non cambiano più.'))
    const offered = await offeredOf(tx, person.companyId)
    const unknown = wanted.filter((id) => !offered.some((dept) => dept.id === id))
    if (unknown.length > 0) refuse('DEPARTMENT_NOT_OPEN', said('A department chosen is closed, or not one of this company: read the departments again.', 'Un reparto scelto è chiuso, o non è di questa società: leggi di nuovo i reparti.'), 'departmentIds')
    const before = await departmentsOf(tx, person.id)
    const open = await tx.employeeDepartment.findMany({ where: { employeeId: person.id, until: null }, select: { id: true, departmentId: true } })
    const actorId = actorIdOf(tools.context)
    const ended = open.filter((row) => !wanted.includes(row.departmentId))
    const added = wanted.filter((id) => !open.some((row) => row.departmentId === id))
    if (ended.length > 0) await tx.employeeDepartment.updateMany({ where: { id: { in: ended.map((row) => row.id) } }, data: { until: now, endedById: actorId } })
    if (added.length > 0) await tx.employeeDepartment.createMany({ data: added.map((departmentId) => ({ id: newId(), employeeId: person.id, departmentId, since: now, createdById: actorId, createdAt: now })) })
    const after = await departmentsOf(tx, person.id)
    // Every command writes its audit row; a press that changes nothing says so (the History shows no line for it).
    tools.audit({
      action: 'people.setDepartments',
      recordType: 'Employee',
      recordId: person.id,
      companyId: person.companyId,
      siteId: person.siteId,
      before: { departments: before.map((dept) => dept.shortName) },
      after: { departments: after.map((dept) => dept.shortName), ...(ended.length === 0 && added.length === 0 ? { unchanged: true } : {}) },
    })
    return answerOf(tx, person, true)
  })
  return result
}

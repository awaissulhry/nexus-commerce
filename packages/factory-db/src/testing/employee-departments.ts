import { seedDepartmentId } from '../../seed/product'
import { seedUuid, type SeedContext } from '../seeding'

/**
 * owr-s3-fin3 (the departments a person can work in, …_people_employee_department_schema/_policies; no CLI seed change): the rows the
 * generated isolation test (isolation.pg.vitest.test.ts) needs of EmployeeDepartment, which no seed writes, in each tenant. Per tenant of
 * seed/_core.ts: Seed Employee One (E1, seed/people.ts) can work in 2 Cutting (since a fixed day, by the seed's actor), and was pressed
 * off 4 Stitching later (the row stays, with its end). Written as the app does (apps/factory-api modules/people/employees/departments.ts),
 * in the office scope by the seed's actor. The first row (an id that starts with eight zeros) is the plain one a generated copy may
 * repeat: its `since` moves a thousand years on (the unique key person + department + since). Every word is made up. Idempotent (rows
 * inserted once, skipped when they exist). Needs the people and product seeds of the same namespace first (the isolation test runs them
 * earlier).
 */

/** Fixed instants, before the day the table was built (history: they never move). */
const ON = new Date('2026-11-30T08:00:00.000Z')
const OFF = new Date('2026-12-01T08:00:00.000Z')

export interface EmployeeDepartmentsFixture {
  readonly tenantId: string
  readonly employeeId: string
  readonly ids: { readonly cutting: string; readonly stitching: string }
}

export async function seedEmployeeDepartments(context: SeedContext): Promise<EmployeeDepartmentsFixture> {
  const { db, namespace } = context
  const base = (key: string): string => seedUuid(namespace, key)
  const id = (key: string): string => seedUuid(namespace, `employee-departments:${key}`)
  const made: EmployeeDepartmentsFixture = {
    tenantId: base('tenant'),
    // seed/people.ts E1 (its id starts with eight zeros there too)
    employeeId: `00000000${base('people:employee:A1:1').slice(8)}`,
    ids: { cutting: `00000000${id('E1:cutting').slice(8)}`, stitching: id('E1:stitching') },
  }
  const actorId = base('actor')
  const office = { audience: 'office', tenantId: made.tenantId, actorId } as const
  await db.withScope(office, async (client) => {
    const employee = await client.employee.findUnique({ where: { id: made.employeeId }, select: { id: true } })
    if (!employee) throw new Error('employee-departments fixture: needs E1 (seed/people.ts) of the same namespace')
    await client.employeeDepartment.createMany({
      data: [
        { id: made.ids.cutting, employeeId: made.employeeId, departmentId: seedDepartmentId(namespace, 2), since: ON, createdById: actorId, createdAt: ON },
        { id: made.ids.stitching, employeeId: made.employeeId, departmentId: seedDepartmentId(namespace, 4), since: ON, createdById: actorId, until: OFF, endedById: actorId, createdAt: ON },
      ],
      skipDuplicates: true,
    })
  })
  return made
}

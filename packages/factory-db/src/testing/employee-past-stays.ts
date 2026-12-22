import { seedUuid, type SeedContext } from '../seeding'

/**
 * The row the generated isolation test (isolation.pg.vitest.test.ts) needs of EmployeePastStay, which no seed writes, in each tenant:
 * Seed Former Employee (E5, seed/people.ts), who left on 30 June 2026, came back on 1 September, and that was taken back at once — so the
 * person stands as the seed left them. Its id starts with eight zeros: the plain row a generated copy may repeat. Every word is made up.
 * Idempotent. Needs the people seed of the same namespace first.
 */
export async function seedEmployeePastStays(context: SeedContext): Promise<{ readonly id: string }> {
  const { db, namespace } = context
  const base = (key: string): string => seedUuid(namespace, key)
  const id = `00000000${base('employee-past-stay:E5').slice(8)}`
  const actorId = base('actor')
  const at = new Date('2026-09-01T08:00:00.000Z')
  const day = (text: string) => new Date(`${text}T00:00:00.000Z`)
  await db.withScope({ audience: 'office', tenantId: base('tenant'), actorId }, async (client) => {
    if (await client.employeePastStay.findUnique({ where: { id }, select: { id: true } })) return
    const employee = await client.employee.findUnique({ where: { id: base('people:employee:A1:5') }, select: { id: true, startDate: true } })
    if (!employee) throw new Error('employee-past-stays fixture: needs E5 (seed/people.ts) of the same namespace')
    await client.employeePastStay.create({ data: { id, employeeId: employee.id, startDate: employee.startDate, endDate: day('2026-06-30'), returnedOn: day('2026-09-01'), returnedById: actorId, createdAt: at }, select: { id: true } })
    await client.employeePastStay.update({ where: { id }, data: { takenBackAt: at, takenBackById: actorId }, select: { id: true } })
  })
  return { id }
}

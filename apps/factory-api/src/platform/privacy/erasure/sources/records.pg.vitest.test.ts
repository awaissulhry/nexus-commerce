import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds and fixtures are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../../packages/factory-db/seed/_core'
import { seed as seedPeople, type PeopleSeed } from '../../../../../../../packages/factory-db/seed/people'
import { seed as seedSkills } from '../../../../../../../packages/factory-db/seed/skills'
import { seedEmployeeDepartments } from '../../../../../../../packages/factory-db/src/testing/employee-departments'
import { seedUuid } from '../../../../../../../packages/factory-db/src/seeding'
import { startHarness, type Harness } from '../../../auth/sessions/testing/harness'
import { personFacts } from './person'
import { workRecords } from './records'

/**
 * owr-s3-fin4 — a person's data package (GDPR art. 15) lists the departments they can work in (EmployeeDepartment, owr-s3-fin3), as
 * it lists their skills: each row with its department, since and until (a department pressed off keeps its row and its end). On the
 * local stack: a throwaway PostgreSQL 17 from the migrations, the factory-db seeds of one tenant up to the skills (people E1–E5, the
 * departments), and the rows of packages/factory-db/src/testing/employee-departments.ts (E1: Cutting in force, Stitching ended). Every
 * person is made up. Run with `node scripts/factory/run-pg-tests.mjs platform/privacy/erasure`.
 */

let h: Harness
let people: PeopleSeed
const NS = 'owr-s3-fin4-export'
const T = seedUuid(NS, 'tenant')

beforeAll(async () => {
  h = await startHarness('privacy_departments')
  await seedCore({ db: h.database, namespace: NS })
  people = await seedPeople({ db: h.database, namespace: NS })
  await seedSkills({ db: h.database, namespace: NS }) // the plant and the product (its departments) come with it
  await seedEmployeeDepartments({ db: h.database, namespace: NS })
}, 600_000)

afterAll(async () => {
  await h?.close()
}, 60_000)

const departmentsOf = (employeeId: string) =>
  h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    const person = await personFacts(client, 'WORKER', 'Employee', employeeId)
    expect(person).not.toBeNull()
    return (await workRecords.collect(client, person!)).sections.find((section) => section.key === 'departments')
  })

describe('the data package lists the departments a person can work in (owr-s3-fin4)', () => {
  it('E1: Cutting in force and Stitching pressed off, each with its since and until, in the order they began', async () => {
    const section = await departmentsOf(people.employeeIds.e1)
    expect(section).toMatchObject({ title: 'Departments the person can work in', truncated: false })
    // Both began at the same instant: the order is since, then id (the fixture's Cutting row has the lower id).
    expect(section!.rows.map(({ id: _id, ...row }) => row)).toEqual([
      { since: '2026-11-30T08:00:00.000Z', until: null, department: { number: 2, name: expect.any(String) } },
      { since: '2026-11-30T08:00:00.000Z', until: '2026-12-01T08:00:00.000Z', department: { number: 4, name: expect.any(String) } },
    ])
  })

  it('another person: the section is there and empty (never another person’s rows)', async () => {
    const section = await departmentsOf(people.employeeIds.e2)
    expect(section).toMatchObject({ key: 'departments', rows: [], truncated: false })
  })

  it('the erasure plan lists them with the employment records and erases none of them (no personal words in the rows)', async () => {
    const planned = await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => workRecords.plan(client, (await personFacts(client, 'WORKER', 'Employee', people.employeeIds.e1))!, h.clock.now()))
    expect(planned.filter((record) => record.recordType === 'EmployeeDepartment')).toEqual([])
  })
})

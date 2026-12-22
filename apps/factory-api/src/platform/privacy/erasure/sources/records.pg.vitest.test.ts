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

  it('their calls for help, their accidents and what they told the office; the health in them is said to be with the safety office, never given here', async () => {
    const [e1, other] = [people.employeeIds.e1, people.employeeIds.e2]
    const [pain, machine, incident, told] = [newId(), newId(), newId(), newId()]
    const at = (await h.db.admin.query(`SELECT id, "siteId", "companyId" FROM "Station" WHERE "tenantId" = $1 ORDER BY id LIMIT 1`, [T])).rows[0] as { id: string; siteId: string; companyId: string }
    const type = newId()
    await h.db.admin.query(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      INSERT INTO "HelpCallType" (id, "tenantId", "companyId", "siteId", code, kind, "sortOrder", "updatedAt") VALUES ('${type}', '${T}', '${at.companyId}', '${at.siteId}', 'MADE_UP', 'OTHER', 1, now());
      INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "perPerson", "employeeId", note, "resolutionNote", status, "sentAt", "solvedAt", "updatedAt") SELECT id, '${T}', '${at.siteId}', '${type}', '${at.id}', hurt, '${e1}', note, 'Made-up answer', 'SOLVED', sent, sent, now()
        FROM (VALUES ('${pain}'::uuid, true, 'Made-up: a cut', now() - interval '2 days'), ('${machine}'::uuid, false, 'Made-up: the needle broke', now() - interval '1 day')) row(id, hurt, note, sent);
      INSERT INTO "Incident" (id, "tenantId", "companyId", "siteId", number, kind, status, "occurredAt", what, "reportedVia", "reportedAt", "updatedAt") VALUES ('${incident}', '${T}', '${at.companyId}', '${at.siteId}', 'MADE-UP-1', 'INJURY', 'OPEN', now() - interval '2 days', 'Made-up cut', 'OFFICE', now(), now());
      INSERT INTO "IncidentPerson" (id, "tenantId", "siteId", "incidentId", involvement, "employeeId", "bodyParts", "updatedAt") VALUES (gen_random_uuid(), '${T}', '${at.siteId}', '${incident}', 'INJURED', '${e1}', '{HAND}', now());
      INSERT INTO "FloorSuggestion" (id, "tenantId", "companyId", "siteId", kind, words, "employeeId", "clientEventId") VALUES ('${told}', '${T}', '${at.companyId}', '${at.siteId}', 'IDEA', 'Made-up: a lamp here', '${e1}', 'made-up-told');
      END $$`)
    const sections = (employeeId: string) =>
      h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
        const found = await workRecords.collect(client, (await personFacts(client, 'WORKER', 'Employee', employeeId))!)
        return { rows: Object.fromEntries(found.sections.map((section) => [section.key, section.rows as Record<string, unknown>[]])), files: found.fileRecords }
      })
    const mine = await sections(e1)
    expect(mine.rows.helpCalls).toEqual([
      expect.objectContaining({ id: pain, health: expect.stringContaining('safety office') }),
      expect.objectContaining({ id: machine, note: 'Made-up: the needle broke', resolutionNote: 'Made-up answer' }),
    ])
    expect(mine.rows.accidents).toEqual([expect.objectContaining({ involvement: 'INJURED', incident: expect.objectContaining({ number: 'MADE-UP-1' }), health: expect.stringContaining('safety office') })])
    expect(mine.rows.toldTheOffice).toEqual([expect.objectContaining({ id: told, words: 'Made-up: a lamp here', voiceNote: false })])
    expect(JSON.stringify(mine)).not.toMatch(/a cut|HAND/)
    // Its photos are handed over only of a call that is about no person.
    expect(mine.files).toContainEqual({ recordType: 'HelpCall', recordId: machine })
    expect(mine.files).not.toContainEqual({ recordType: 'HelpCall', recordId: pain })
    const theirs = await sections(other)
    for (const key of ['helpCalls', 'accidents', 'toldTheOffice']) expect(theirs.rows[key]).toEqual([])
  })

  it('the erasure plan lists them with the employment records and erases none of them (no personal words in the rows)', async () => {
    const planned = await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => workRecords.plan(client, (await personFacts(client, 'WORKER', 'Employee', people.employeeIds.e1))!, h.clock.now()))
    expect(planned.filter((record) => record.recordType === 'EmployeeDepartment')).toEqual([])
  })
})

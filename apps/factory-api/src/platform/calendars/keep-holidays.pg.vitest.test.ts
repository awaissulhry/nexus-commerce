import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import { fixedClock } from '@nexus/factory-domain/core/time'
import { keepHolidays, keepHolidaysCron } from './keep-holidays'
import { workingTimeFor } from './service'

/**
 * The holidays of the year by themselves (./keep-holidays.ts), on a throwaway PostgreSQL 17 database: once per calendar and year, for Italian
 * companies, never over what a person decided. Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs platform/calendars`.
 */
let db: MigratedDatabase
let database: FactoryDatabase
const tenant = newId()
const [fresh, kept, abroad, closed] = [newId(), newId(), newId(), newId()]
const log = { info() {}, warn() {}, error() {}, debug() {} } as never
const admin = async <T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const at = (instant: string) => keepHolidays({ database, log, clock: fixedClock(instant) })
const days = async (company: string, year: number) =>
  (await admin<{ day: string }>(`SELECT to_char(d.date, 'MM-DD') AS day FROM "CalendarDay" d JOIN "WorkCalendar" c ON c.id = d."calendarId" WHERE c."companyId" = $1 AND c.status = 'ACTIVE' AND extract(year FROM d.date) = $2 ORDER BY 1`, [company, year])).map((row) => row.day)

beforeAll(async () => {
  db = await migratedDatabase('keep_holidays')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  await admin('INSERT INTO "Tenant" (id, slug, name) VALUES ($1, $2, $2)', [tenant, 'keep-holidays'])
  for (const [id, code, country, zone] of [[fresh, 'NEW', 'IT', 'Europe/Rome'], [kept, 'KEPT', 'IT', 'Europe/Rome'], [abroad, 'ABR', 'NL', 'Europe/Amsterdam'], [closed, 'ARCH', 'IT', 'Europe/Rome']]) {
    await admin(`INSERT INTO "Company" (id, "tenantId", code, "legalName", country, timezone) VALUES ($1, $2, $3, $3, $4, $5)`, [id, tenant, code, country, zone])
  }
  for (const [company, status] of [[kept, 'ACTIVE'], [closed, 'ARCHIVED']] as const) {
    await admin(`INSERT INTO "WorkCalendar" (id, "tenantId", scope, "companyId", name, "workingWeekdays", status, "createdAt", "updatedAt") VALUES ($1, $2, 'COMPANY', $3, 'Ours', '{1,2,3,4,5,6}', $4, now(), now())`, [newId(), tenant, company, status])
  }
}, 180_000)
afterAll(async () => {
  await database?.close()
  await db?.close()
})

describe('the holidays of the year', () => {
  it('on 30 December: this year and the next, for each Italian company; one without a calendar gets one, Monday to Friday', async () => {
    expect(await at('2026-12-30T02:35:00Z')).toEqual({ companies: 2, days: 48, failed: 0 })
    expect(await days(fresh, 2027)).toEqual(['01-01', '01-06', '03-29', '04-25', '05-01', '06-02', '08-15', '10-04', '11-01', '12-08', '12-25', '12-26'])
    expect(await days(kept, 2026)).toHaveLength(12)
    expect(await days(abroad, 2027)).toEqual([])
    expect(await days(closed, 2027)).toEqual([])
    expect((await admin(`SELECT "workingWeekdays" FROM "WorkCalendar" WHERE "companyId" = $1`, [fresh]))[0]).toEqual({ workingWeekdays: [1, 2, 3, 4, 5] })
  })

  it('1 and 6 January are no working days any more', async () => {
    const time = await database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, (client) => workingTimeFor(client, { scope: 'COMPANY', id: fresh }, '2027-01-01', '2027-01-08'))
    expect(JSON.stringify(time)).toContain('Capodanno')
    expect(time.workingDays).toBe(4)
  })

  it('never twice, and never over what a person took out', async () => {
    await admin(`DELETE FROM "CalendarDay" d USING "WorkCalendar" c WHERE c.id = d."calendarId" AND c."companyId" = $1 AND d.date = '2027-01-06'`, [kept])
    expect(await at('2026-12-31T02:35:00Z')).toEqual({ companies: 0, days: 0, failed: 0 })
    // All of it taken out: the history still says that the year was loaded.
    await admin(`DELETE FROM "CalendarDay" d USING "WorkCalendar" c WHERE c.id = d."calendarId" AND c."companyId" = $1`, [kept])
    expect(await at('2027-01-01T02:35:00Z')).toEqual({ companies: 0, days: 0, failed: 0 })
    expect(await days(kept, 2027)).toEqual([])
  })

  it('the next year comes in October, on the company’s own day', async () => {
    expect((await at('2027-09-30T21:30:00Z')).days).toBe(0)
    expect((await at('2027-09-30T22:30:00Z')).days).toBe(24)
    expect(await days(fresh, 2028)).toContain('04-17')
    expect(keepHolidaysCron({ database, log }).name).toBe('calendars.keepHolidays')
  })
})

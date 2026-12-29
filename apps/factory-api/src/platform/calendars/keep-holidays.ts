import type { FactoryDatabase, Prisma } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor, COMMAND_SETTINGS, runCommand } from '../../core/command'
import { defineCron, type CronJob } from '../../core/cron'
import type { Log } from '../../core/queue'
import { serverClock, type Clock } from '../../core/time'
import { companyDay } from '../../core/zones'
import { activeTenants, asSystem, systemContext } from '../outbox/system'
import { companyCalendarInCommand, holidaysInCommand, LOADED } from './calendars'
import { CALENDAR } from './views'

/**
 * The holidays of the year stand in the calendar by themselves: without them 1 January is a working day for every promise, plan and target.
 * Each night, for every Italian company: the national days of this year and, from October, of the next one. A company that never had a calendar
 * gets one, Monday to Friday, as its days were read without any.
 *
 * Once per calendar and year, whoever loaded it (the history says so, or a day of the list is there): what a person took out or opened
 * afterwards is never put back. A company whose calendar somebody archived gets none.
 */
const NEXT_YEAR_FROM_MONTH = 10
const SET = 'IT'

interface Missing {
  readonly company: { readonly id: string; readonly legalName: string }
  readonly calendarId: string | null
  readonly years: readonly number[]
}

async function missingOf(client: Prisma.TransactionClient, now: Date): Promise<Missing[]> {
  const out: Missing[] = []
  for (const company of await client.company.findMany({ where: { country: 'IT' }, select: { id: true, legalName: true }, orderBy: { id: 'asc' } })) {
    const today = await companyDay(client, company.id, now)
    const year = Number(today.slice(0, 4))
    const asked = Number(today.slice(5, 7)) >= NEXT_YEAR_FROM_MONTH ? [year, year + 1] : [year]
    const calendars = await client.workCalendar.findMany({ where: { scope: 'COMPANY', companyId: company.id }, select: { id: true, status: true } })
    const active = calendars.find((row) => row.status === 'ACTIVE')
    if (!active) {
      if (calendars.length === 0) out.push({ company, calendarId: null, years: asked })
      continue
    }
    const years: number[] = []
    for (const one of asked) {
      const day = await client.calendarDay.findFirst({ where: { calendarId: active.id, holidaySet: SET, date: { gte: new Date(`${one}-01-01T00:00:00.000Z`), lte: new Date(`${one}-12-31T00:00:00.000Z`) } }, select: { id: true } })
      const loaded = day ?? (await client.auditLog.findFirst({ where: { recordType: 'WorkCalendar', recordId: active.id, action: LOADED, after: { path: ['year'], equals: one } }, select: { id: true } }))
      if (!loaded) years.push(one)
    }
    if (years.length > 0) out.push({ company, calendarId: active.id, years })
  }
  return out
}

export interface KeptHolidays {
  /** Companies that got a year, and how many days in all. */
  readonly companies: number
  readonly days: number
  readonly failed: number
}

export async function keepHolidays(options: { readonly database: FactoryDatabase; readonly log: Log; readonly clock?: Clock }): Promise<KeptHolidays> {
  const clock = options.clock ?? serverClock
  const requestId = `calendars-holidays-${newId()}`
  let companies = 0
  let days = 0
  let failed = 0
  for (const tenantId of await activeTenants(options.database)) {
    try {
      const now = clock.now()
      const missing = await asSystem(options.database, tenantId, requestId, (client) => missingOf(client, now))
      for (const { company } of missing) {
        const { result } = await runCommand(
          callerFor(options.database, systemContext(tenantId, requestId)),
          { name: 'calendars.keepHolidays', input: { companyId: company.id } },
          async (tools) => {
            // One at a time for a company, and read again: a person may have loaded the year in this moment.
            await tools.tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${company.id}::uuid FOR UPDATE`
            const still = (await missingOf(tools.tx, now)).find((row) => row.company.id === company.id)
            let count = 0
            if (still) {
              const row = still.calendarId ? await tools.tx.workCalendar.findUniqueOrThrow({ where: { id: still.calendarId }, select: CALENDAR }) : await companyCalendarInCommand(tools, company)
              for (const year of still.years) count += (await holidaysInCommand(tools, row, SET, year)).added.length
            } else tools.audit({ recordType: 'Company', recordId: company.id, companyId: company.id, after: { added: 0 } })
            return count
          },
          { ...COMMAND_SETTINGS, clock },
        )
        companies++
        days += result
      }
    } catch (error) {
      failed++
      options.log.error({ err: error, tenantId }, "a tenant's calendars could not be given the holidays of the year")
    }
  }
  const kept = { companies, days, failed }
  options.log.info(kept, 'holidays of the year kept in the calendars')
  return kept
}

export function keepHolidaysCron(options: { readonly database: FactoryDatabase; readonly log: Log; readonly clock?: Clock }): CronJob {
  return defineCron({
    name: 'calendars.keepHolidays',
    schedule: '35 3 * * *',
    async run() {
      await keepHolidays(options)
    },
  })
}

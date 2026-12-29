import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate, businessDayRange, fixedClock, type BusinessDate } from '@nexus/factory-domain/core/time'
import { todayOfCompanies } from '../../../core/today'
import type { OfficeViewer } from '../viewer'
import { MEASURE_SOURCES, measuresOfSource, type MeasureSource } from '@nexus/factory-domain/insights/kpis/measures'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandCaller } from '../../../core/command'
import { useServerClock } from '../../../core/time'
import { portalOrderRequest } from '../sources/portal-order-requests'
import { rebuildFacts } from './rebuild'
import type { CollectInput, FactCompany, Reader } from './rows'
import { SOURCES } from './sources'

/**
 * FR-13 (fix round 2026-12-21, R4 B and F4) — the proof, on a FIXED clock, that the facts and the attention list cut their days on the
 * company's business clock (Europe/Rome), never on UTC. At 23:05Z on 21 December it is 00:05 on 22 December in Rome: the UTC day is
 * still the 21st. Before this round the KPI end check failed in that hour and the attention list marked an order request sent after
 * midnight Rome as "sent yesterday" (HIGH at once). No database: a made-up reader answers each query (empty unless a case names rows),
 * the production report's read is replaced by one that records the days it is asked for, and the facts' ONE command runs with tools
 * whose database clock (`SELECT now()`) the test sets.
 *
 *   - every facts source: asked up to the 23rd, it builds the 20th, 21st and 22nd (the Rome day) — never the 23rd, which has not begun
 *   - a record at 23:02Z (00:02 Rome) counts on the 22nd: a receipt, a cost-ledger entry, a shipment; a source's query window ends where
 *     the Rome day ends (23:00Z on the 22nd), not at UTC midnight
 *   - the rebuild's write (writeFacts' begun filter): with the database clock at 23:05Z the 22nd is written; with it still at 22:59:30Z
 *     (23:59:30 Rome on the 21st) the 22nd waits for a later rebuild
 *   - the attention list (F4): an order request sent at 23:02Z is today's (MEDIUM); one sent at 22:50Z (23:50 Rome on the 21st) is
 *     yesterday's (HIGH); a company with its own clock (New York) is judged on that clock
 * Run with `cd apps/factory-api && ../../node_modules/.bin/vitest run --maxWorkers=1 src/modules/insights/facts/rebuild-midnight.vitest.test.ts`.
 */

const state = vi.hoisted(() => ({
  /** What `SELECT now()` answers inside the facts' command. */
  databaseNow: new Date(0),
  /** The daily facts the command wrote. */
  written: [] as { day: Date; measureKey: string }[],
  /** The days the production source asked the daily report for. */
  productionDays: [] as string[],
}))

// The facts' ONE command without a database: the advisory lock and the deletes do nothing, the writes are kept.
vi.mock('../../../core/command', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../core/command')>()
  const table = (kind: 'daily' | 'hourly') => ({
    deleteMany: async () => ({ count: 0 }),
    createMany: async ({ data }: { data: { day: Date; measureKey: string }[] }) => {
      if (kind === 'daily') state.written.push(...data.map((row) => ({ day: row.day, measureKey: row.measureKey })))
      return { count: data.length }
    },
  })
  return {
    ...original,
    command: async (_caller: unknown, _spec: unknown, run: (tools: unknown) => Promise<unknown>) => {
      const tx = { $queryRaw: async () => [{ now: new Date(state.databaseNow.getTime()) }], $executeRaw: async () => 0, factDaily: table('daily'), factHourly: table('hourly') }
      const tools = { tx, now: new Date(state.databaseNow.getTime()), context: { audience: 'system', tenantId: 'tenant-fr13' }, audit: () => undefined, emit: () => undefined }
      return { result: await run(tools) }
    },
  }
})

// The daily production report's read (scans, reworks, lanes …) is the production module's: here only the days it is asked for matter.
vi.mock('../../production/reports/daily', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../production/reports/daily')>()
  return {
    ...original,
    dailyFactsOf: async (_db: unknown, site: { readonly timezone: string }, day: string) => {
      state.productionDays.push(day)
      const facts = { day, timeZone: site.timezone, scans: [], bundles: new Map(), operations: new Map(), workOrders: new Map(), sizes: new Map(), stationLanes: new Map(), laneCentres: new Map(), extras: [], available: new Map() }
      return { facts, laneOrder: [], lanes: new Map(), styles: new Map(), people: new Map() }
    },
  }
})

const AT = '2026-12-21T23:05:00.000Z' // 00:05 on 22 December in Rome
const JUST_AFTER_MIDNIGHT_ROME = new Date('2026-12-21T23:02:00.000Z') // 00:02 on the 22nd in Rome, still the 21st in UTC
const ROME = 'Europe/Rome'

const company: FactCompany = {
  id: 'company-fr13',
  code: 'FR13',
  currency: 'EUR',
  timezone: ROME,
  fiscalYearStartMonth: 1,
  sites: [{ id: 'site-fr13', companyId: 'company-fr13', code: 'A1', name: 'Made-up plant', timezone: ROME }],
}

type Canned = Readonly<Record<string, Readonly<Record<string, unknown>>>>
interface Asked {
  readonly model: string
  readonly method: string
  readonly args: any
}

/** A made-up reader: every model answers what `canned` names, else nothing (no rows, no row, empty sums); every query is kept. */
function fakeDb(canned: Canned = {}, asked: Asked[] = []): Reader {
  const empty: Record<string, unknown> = { findMany: [], findFirst: null, findUnique: null, groupBy: [], count: 0, aggregate: { _sum: {}, _min: {}, _max: {}, _count: {} } }
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_target, method) => {
          if (typeof method !== 'string' || method === 'then') return undefined
          return async (args: unknown) => {
            asked.push({ model: name, method, args })
            const value = canned[name]?.[method] ?? empty[method] ?? []
            return Array.isArray(value) ? [...value] : value
          }
        },
      },
    )
  return new Proxy(
    {},
    {
      get: (_target, name) => {
        if (typeof name !== 'string' || name === 'then') return undefined
        if (name === '$queryRaw') return async () => []
        if (name === '$executeRaw') return async () => 0
        return model(name)
      },
    },
  ) as unknown as Reader
}

const input = (from: BusinessDate, to: BusinessDate): CollectInput => ({ company, from, to, now: new Date(AT), rates: { rate: () => null } })
const dayText = (value: Date): string => value.toISOString().slice(0, 10)
const sorted = (values: Iterable<string>): string[] => [...new Set(values)].sort()

beforeEach(() => {
  state.written.length = 0
  state.productionDays.length = 0
  state.databaseNow = new Date(AT)
  useServerClock(fixedClock(AT))
})

afterEach(() => {
  useServerClock(undefined)
})

describe('FR-13: at 23:05Z (00:05 in Rome) every facts source cuts its days on the Rome clock', () => {
  it('the clock this proof stands on: 23:05Z is the 22nd in Rome and still the 21st in UTC', () => {
    expect(businessDate(new Date(AT), ROME)).toBe('2026-12-22')
    expect(new Date(AT).toISOString().slice(0, 10)).toBe('2026-12-21')
    expect(businessDayRange('2026-12-22', ROME)).toEqual({ start: new Date('2026-12-21T23:00:00.000Z'), end: new Date('2026-12-22T23:00:00.000Z') })
  })

  it.each<MeasureSource>([...MEASURE_SOURCES])('%s: asked up to the 23rd, it builds the days up to the Rome day (the 22nd), never the 23rd', async (source) => {
    const answer = await SOURCES[source](fakeDb(), input('2026-12-20', '2026-12-23'))
    expect(sorted(answer.daily.map((fact) => fact.day))).toEqual(['2026-12-20', '2026-12-21', '2026-12-22'])
    // Every measure of the source has its row of the Rome day (zeros included): a UTC "today" stopped at the 21st.
    const ofToday = new Set(answer.daily.filter((fact) => fact.day === '2026-12-22').map((fact) => fact.measureKey))
    expect(ofToday.size).toBeGreaterThan(0)
    for (const key of ofToday) expect(measuresOfSource(source).map((measure) => measure.key)).toContain(key)
    for (const fact of answer.hourly) expect(fact.hourStart.getTime()).toBeLessThanOrEqual(new Date(AT).getTime())
    if (source === 'PRODUCTION') expect(state.productionDays).toEqual(['2026-12-20', '2026-12-21', '2026-12-22'])
  })

  it('RECEIPTS: a receipt posted at 00:02 Rome counts on the 22nd; the window ends at the end of the Rome day', async () => {
    const asked: Asked[] = []
    const db = fakeDb({ goodsReceipt: { findMany: [{ postedAt: JUST_AFTER_MIDNIGHT_ROME, _count: { lines: 3 } }] } }, asked)
    const answer = await SOURCES.RECEIPTS(db, input('2026-12-21', '2026-12-22'))
    expect(answer.daily.map((fact) => [fact.day, fact.number])).toEqual([
      ['2026-12-21', { value: '0' }],
      ['2026-12-22', { value: '3' }],
    ])
    const query = asked.find((entry) => entry.model === 'goodsReceipt' && entry.method === 'findMany')!
    expect(query.args.where.postedAt).toEqual({ gte: new Date('2026-12-20T23:00:00.000Z'), lt: new Date('2026-12-22T23:00:00.000Z') })
  })

  it('WIP: a cost-ledger entry at 00:02 Rome moves the balance of the 22nd, not of the 21st', async () => {
    const db = fakeDb({ workOrderCostEntry: { aggregate: { _sum: { amount: 1000 } }, findMany: [{ occurredAt: JUST_AFTER_MIDNIGHT_ROME, amount: 250 }] } })
    const answer = await SOURCES.WIP(db, input('2026-12-21', '2026-12-22'))
    expect(answer.daily.map((fact) => [fact.day, fact.number])).toEqual([
      ['2026-12-21', { costAmount: 1000 }],
      ['2026-12-22', { costAmount: 1250 }],
    ])
  })

  it('SHIPMENTS: a shipment that left at 00:02 Rome left on the 22nd (on time for a promise of the 22nd)', async () => {
    const asked: Asked[] = []
    const db = fakeDb({ shipment: { findMany: [{ id: 'shipment-fr13', salesOrderId: 'order-fr13', shippedAt: JUST_AFTER_MIDNIGHT_ROME, salesOrder: { promiseDate: new Date('2026-12-22T00:00:00.000Z') } }] } }, asked)
    const answer = await SOURCES.SHIPMENTS(db, input('2026-12-21', '2026-12-22'))
    const of = (day: string, key: string) => answer.daily.find((fact) => fact.day === day && fact.measureKey === key)?.number
    expect([of('2026-12-21', 'shipments.shipped'), of('2026-12-22', 'shipments.shipped'), of('2026-12-22', 'shipments.on_time')]).toEqual([{ value: '0' }, { value: '1' }, { value: '1' }])
    const query = asked.find((entry) => entry.model === 'shipment' && entry.method === 'findMany')!
    expect(query.args.where.AND[1].shippedAt).toEqual({ gte: new Date('2026-12-20T23:00:00.000Z'), lt: new Date('2026-12-22T23:00:00.000Z') })
  })
})

describe('FR-13: the rebuild writes the Rome day once the database clock has reached it (writeFacts\' begun filter)', () => {
  const caller = { withClient: async (run: (db: Reader) => Promise<unknown>) => run(fakeDb({ company: { findMany: [{ id: company.id, code: company.code, currency: company.currency, timezone: ROME, fiscalYearStartMonth: 1 }] }, site: { findMany: company.sites } })) } as unknown as CommandCaller

  it('the database at 23:05Z (00:05 Rome): every source writes the 22nd — a UTC filter would have left it out', async () => {
    const outcome = await rebuildFacts(caller, { from: '2026-12-21', to: '2026-12-22', trigger: 'PERSON' })
    expect(outcome.sources).toEqual([...MEASURE_SOURCES])
    expect(sorted(state.written.map((fact) => dayText(fact.day)))).toEqual(['2026-12-21', '2026-12-22'])
    for (const source of MEASURE_SOURCES) {
      const keys = new Set(measuresOfSource(source).map((measure) => measure.key))
      const days = state.written.filter((fact) => keys.has(fact.measureKey)).map((fact) => dayText(fact.day))
      expect(days, source).toContain('2026-12-22')
    }
  })

  it('the database still at 22:59:30Z (23:59:30 Rome on the 21st) while the app reads 00:05: the 22nd waits, the 21st is written', async () => {
    state.databaseNow = new Date('2026-12-21T22:59:30.000Z')
    await rebuildFacts(caller, { from: '2026-12-21', to: '2026-12-22', trigger: 'PERSON' })
    expect(sorted(state.written.map((fact) => dayText(fact.day)))).toEqual(['2026-12-21'])
  })
})

describe('FR-13 (R4 F4): the attention list judges "sent before today" on the company\'s own clock', () => {
  const grant: Grant = { permissions: [ORDERS_VIEW as Permission], companies: 'all', sites: 'all', parties: 'all' }
  const zones = [{ id: 'company-rome', timezone: ROME }, { id: 'company-ny', timezone: 'America/New_York' }]
  const viewerAt = (now: string): OfficeViewer => ({ days: todayOfCompanies(zones, new Date(now)), sites: todayOfCompanies([], new Date(now), 'siteId'), zone: ROME, actor: { audience: 'office', tenantId: 'tenant-fr13', grants: [grant] }, personId: 'person-fr13', today: businessDate(new Date(now)), now: new Date(now) })
  const request = (id: string, companyId: string, sentAt: string) => ({ id, number: `PR-${id}`, companyId, partyId: 'party-fr13', sentAt: new Date(sentAt), lines: [{ sizes: [{ quantity: 2 }] }] })
  const severities = async (now: string, rows: readonly ReturnType<typeof request>[]) => {
    const db = fakeDb({ portalOrderRequest: { findMany: rows }, company: { findMany: zones } })
    const caller = { withClient: async (run: (db: Reader) => Promise<unknown>) => run(db) } as unknown as CommandCaller
    const answer = await portalOrderRequest({ caller, viewer: viewerAt(now) })
    return Object.fromEntries(answer.candidates.map((candidate) => [candidate.record.id, candidate.severity]))
  }

  it('sent at 00:02 Rome (23:02Z) is today\'s: MEDIUM, not HIGH the moment it arrives; sent at 23:50 Rome the day before: HIGH', async () => {
    expect(await severities(AT, [request('after-midnight', 'company-rome', '2026-12-21T23:02:00.000Z'), request('before-midnight', 'company-rome', '2026-12-21T22:50:00.000Z')])).toEqual({
      'after-midnight': 'MEDIUM',
      'before-midnight': 'HIGH',
    })
  })

  it('in summer (UTC+2) the same: sent at 00:30 Rome (22:30Z) and read at 01:00 Rome is today\'s', async () => {
    expect(await severities('2026-07-01T23:00:00.000Z', [request('summer', 'company-rome', '2026-07-01T22:30:00.000Z')])).toEqual({ summer: 'MEDIUM' })
  })

  it('a company on another clock is judged on its own: 23:30 in New York, read at 00:30 there, is yesterday\'s (HIGH)', async () => {
    // 04:30Z and 05:30Z on the 22nd: both the 22nd in Rome (and in UTC), but the 21st and the 22nd in New York.
    expect(await severities('2026-12-22T05:30:00.000Z', [request('new-york', 'company-ny', '2026-12-22T04:30:00.000Z')])).toEqual({ 'new-york': 'HIGH' })
  })
})

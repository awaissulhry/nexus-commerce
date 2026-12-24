import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { BASE_NAMESPACE } from '../seed-proto/_proto'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'
import { seedPracticeWorld } from './testing/practice-world'

/**
 * The day a rule counts in (…_company_day_guards): the company's and Italy's, both. "Not after today" asks the later one, "not before the
 * day it came" the earlier one, "that month is closed" both. A company in Italy sees nothing of it.
 *   - the two days at chosen moments, for a company east and west of Italy, for a site on another clock, for a row that names no company;
 *   - every session may ask, and learns a day and nothing else; a session of another tenant gets Italy's;
 *   - the rules themselves at the hours where the days differ: at 01:30 in Karachi and 21:30 in Rome ten of them take the 24th for a company in
 *     Karachi and refuse it to one in Rome, and refuse both the 25th; at 20:00 in New York and 02:00 in Rome the same the other way round;
 *   - through the real roles, on the real clock: a customer's ask for a day gone by; a closed month;
 *   - no other rule of the database counts in Italy alone, but the ones listed here with the reason.
 */

const LAHORE = 'Asia/Karachi'
const NEW_YORK = 'America/New_York'

/** These name Italy on purpose: the helpers themselves, a value the server reads by its own day, and cut-offs both must count alike. */
const ITALY = [
  'factory_bank_today',
  'factory_day_of',
  'factory_digest_setting_guard',
  'factory_money_rome_day',
  'factory_people_today',
  'factory_privacy_ops_mail_swept_ok',
  'factory_privacy_ops_proof_swept_ok',
  'factory_quality_release_check',
  'factory_retention_sweep_guard',
  'factory_style_revision_effectivity',
  'factory_techfiles_today',
  'factory_time_site_day',
]

let db: MigratedDatabase
let factory: FactoryDatabase
const a = { tenantId: seedUuid(BASE_NAMESPACE, 'tenant'), actorId: '', companyId: '' }
let siteId = ''

const P1 = seedUuid(BASE_NAMESPACE, 'party:P1')
const buyer = seedUuid(BASE_NAMESPACE, 'portal:user:P1:buyer')
const office = (): FactoryScope => ({ audience: 'office', tenantId: a.tenantId, actorId: a.actorId })
const partner = (): FactoryScope => ({ audience: 'partner', tenantId: a.tenantId, actorId: buyer, partyId: P1 })
const floor = (): FactoryScope => ({ audience: 'floor', tenantId: a.tenantId, actorId: a.actorId, siteId })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
const companyClock = (zone: string) => admin(`UPDATE "Company" SET timezone = $1 WHERE id = $2::uuid`, [zone, a.companyId])
const siteClock = (zone: string) => admin(`UPDATE "Site" SET timezone = $1 WHERE id = $2::uuid`, [zone, siteId])

interface Row {
  readonly tenant?: string
  readonly company?: string | null
  readonly site?: string | null
}
/** [the earliest day, the latest day] of a moment, as `scope` is told. */
async function days(at: string, row: Row = {}, scope: FactoryScope = office()): Promise<string[]> {
  const { tenant = a.tenantId, company = a.companyId, site = null } = row
  const [read] = await as(scope, (client) =>
    client.$queryRawUnsafe<{ first: string; last: string }[]>(
      `SELECT "factory_day_earliest"($1::uuid, $2::uuid, $3::uuid, $4::timestamptz)::text AS first, "factory_day_latest"($1::uuid, $2::uuid, $3::uuid, $4::timestamptz)::text AS last`,
      tenant, company, site, at,
    ),
  )
  return [read!.first, read!.last]
}

beforeAll(async () => {
  db = await migratedDatabase('companyday')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  await seedPracticeWorld(db, factory, { lanes: [] })
  a.companyId = seedUuid(BASE_NAMESPACE, 'company:A')
  a.actorId = (await admin(`SELECT id::text AS id FROM "User" WHERE email = 'ot.owner@example.com'`))[0]!.id as string
  siteId = (await admin(`SELECT id::text AS id FROM "Site" WHERE "companyId" = $1::uuid ORDER BY code LIMIT 1`, [a.companyId]))[0]!.id as string
  // `now()` of the sessions that look in public first: the hour a test names, else the server's own.
  await admin(`CREATE FUNCTION public.now() RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.now', true), '')::timestamptz, pg_catalog.now()) $$`)
}, 1_500_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 120_000)

beforeEach(async () => {
  await admin(`UPDATE "Company" SET timezone = 'Europe/Rome'`)
  await admin(`UPDATE "Site" SET timezone = 'Europe/Rome'`)
})

describe('the two days of a moment', () => {
  /** 01:30 on the 24th in Lahore, 21:30 on the 23rd in Italy. */
  const NIGHT_EAST = '2026-12-23T20:30:00Z'
  /** 02:00 on the 24th in Italy, 20:00 on the 23rd in New York. */
  const NIGHT_WEST = '2026-12-24T01:00:00Z'

  it('are one and the same for a company in Italy', async () => {
    for (const at of [NIGHT_EAST, NIGHT_WEST, '2026-06-30T21:59:59Z', '2026-06-30T22:00:00Z']) {
      const [first, last] = await days(at)
      expect(first).toBe(last)
      expect(last).toBe((await admin(`SELECT "factory_money_rome_day"($1::timestamptz)::text AS day`, [at]))[0]!.day)
    }
  })

  it('are the company\'s and Italy\'s, the earlier one first, east and west of Italy', async () => {
    await companyClock(LAHORE)
    expect(await days(NIGHT_EAST)).toEqual(['2026-12-23', '2026-12-24'])
    expect(await days('2026-12-23T12:00:00Z')).toEqual(['2026-12-23', '2026-12-23'])
    await companyClock(NEW_YORK)
    expect(await days(NIGHT_WEST)).toEqual(['2026-12-23', '2026-12-24'])
  })

  it('count a site on another clock where the row names one, also without its company', async () => {
    await siteClock(LAHORE)
    expect(await days(NIGHT_EAST)).toEqual(['2026-12-23', '2026-12-23'])
    expect(await days(NIGHT_EAST, { site: siteId })).toEqual(['2026-12-23', '2026-12-24'])
    expect(await days(NIGHT_EAST, { company: null, site: siteId })).toEqual(['2026-12-23', '2026-12-24'])
    await siteClock('Europe/Rome')
    await companyClock(LAHORE)
    expect(await days(NIGHT_EAST, { company: null, site: siteId }), 'the company of the site').toEqual(['2026-12-23', '2026-12-24'])
  })

  it('are those of every company of the tenant for a row that names none', async () => {
    await companyClock(LAHORE)
    expect(await days(NIGHT_EAST, { company: null })).toEqual(['2026-12-23', '2026-12-24'])
  })

  it('are told to every session, and Italy\'s alone to one of another tenant; a clock nobody can read stops nobody', async () => {
    await companyClock(LAHORE)
    for (const scope of [office(), floor(), partner()]) expect(await days(NIGHT_EAST, {}, scope), scope.audience).toEqual(['2026-12-23', '2026-12-24'])
    const stranger: FactoryScope = { audience: 'office', tenantId: randomUUID(), actorId: randomUUID() }
    expect(await days(NIGHT_EAST, {}, stranger)).toEqual(['2026-12-23', '2026-12-23'])
    await companyClock('Moon/Crater')
    expect(await days(NIGHT_EAST)).toEqual(['2026-12-23', '2026-12-23'])
  })

  it('no moment, no day', async () => {
    const [read] = await admin(`SELECT "factory_day_latest"($1::uuid, $2::uuid, NULL, NULL) AS day`, [a.tenantId, a.companyId])
    expect(read!.day).toBeNull()
  })
})

/** Each rule at an hour of our choice, on a copy (or an update) of a made-up row that the rule takes for the plain day; nothing stays. */
describe('at an hour where the days differ', () => {
  type Change = (day: string) => Record<string, unknown>
  /** Tables whose row is dated by hand and "today at the latest", over the modules; what each says when it refuses. */
  const LATEST: readonly (readonly [string, Change, RegExp])[] = [
    ['BankStatement', (periodEnd) => ({ periodEnd }), /its last is not after today/],
    ['BrandCustomerPayment', (paidOn) => ({ paidOn }), /came in today or before/],
    ['CustomerStatementFigures', (asOf) => ({ asOf }), /as of a day not after today/],
    ['DeclarationOfIntent', (protocolDate) => ({ protocolDate }), /in the future/],
    ['ExchangeRate', (rateDate) => ({ rateDate, base: 'EUR', quote: 'CHF', source: 'ECB', overriddenById: null, key: `EUR:CHF:${rateDate}:ECB` }), /the day is in the future/],
    ['HealthVisit', (doneOn) => ({ status: 'DONE', doneOn }), /the day it took place, today at the latest/],
    ['InstructionRecord', (instructedOn) => ({ instructedOn }), /given today at the latest/],
    ['SafetyDataSheet', (revisedOn) => ({ revisedOn }), /its revision day \(today at the latest\)/],
    ['TrainingRecord', (completedOn) => ({ completedOn, validTo: null }), /was completed today at the latest/],
  ]
  let clock: pg.Client
  beforeAll(async () => {
    clock = new pg.Client({ connectionString: db.url('postgres') })
    await clock.connect()
    await clock.query('SET search_path = public, pg_catalog')
  })
  afterAll(() => clock.end())

  /** 'ok', or the words of the refusal; taken back in any case. */
  async function tried(text: string, values: readonly unknown[]): Promise<string> {
    await clock.query('BEGIN')
    try {
      await clock.query(text, [...values])
      return 'ok'
    } catch (error) {
      return (error as Error).message
    } finally {
      await clock.query('ROLLBACK')
    }
  }
  const at = (moment: string) => clock.query(`SELECT set_config('test.now', $1, false)`, [moment])
  async function copy(table: string, id: string, change: Record<string, unknown>): Promise<string> {
    const names = await admin(`SELECT string_agg(format('%I', column_name), ', ') AS list FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND is_generated = 'NEVER'`, [table])
    const columns = names[0]!.list as string
    return tried(`INSERT INTO "${table}" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"${table}", (SELECT to_jsonb(r) || $2::jsonb FROM "${table}" r WHERE r.id = $1::uuid))`, [id, JSON.stringify({ ...change, id: randomUUID() })])
  }
  /** A row whose copy the table takes on the plain day. */
  async function source(table: string, change: Record<string, unknown>): Promise<string> {
    for (const { id } of await admin(`SELECT id::text AS id FROM "${table}" ORDER BY id LIMIT 20`)) if ((await copy(table, id as string, change)) === 'ok') return id as string
    throw new Error(`no made-up row of ${table} can be copied`)
  }

  it.each(LATEST)('%s: at 01:30 on the 24th in Karachi, 21:30 on the 23rd in Rome', async (table, change, refusal) => {
    await at('2026-12-23T20:30:00Z')
    const id = await source(table, change('2026-12-23'))
    const said = async () => [await copy(table, id, change('2026-12-23')), await copy(table, id, change('2026-12-24')), await copy(table, id, change('2026-12-25'))]
    expect(await said(), 'Rome').toEqual(['ok', expect.stringMatching(refusal), expect.stringMatching(refusal)])
    // The row's company, whichever it is.
    await admin(`UPDATE "Company" SET timezone = $1`, [LAHORE])
    expect(await said(), 'Karachi').toEqual(['ok', 'ok', expect.stringMatching(refusal)])
  })

  it('a leaver: gone on the day it is where they worked', async () => {
    await at('2026-12-23T20:30:00Z')
    const [person] = await admin(`SELECT id::text AS id FROM "Employee" WHERE "companyId" = $1::uuid AND status::text = 'ACTIVE' ORDER BY id LIMIT 1`, [a.companyId])
    const gone = (day: string) => tried(`UPDATE "Employee" SET status = 'LEFT', "endDate" = $2::date, version = version + 1 WHERE id = $1::uuid`, [person!.id, day])
    const refused = expect.stringMatching(/only once their end date has come/)
    expect([await gone('2026-12-23'), await gone('2026-12-24')], 'Rome').toEqual(['ok', refused])
    await companyClock(LAHORE)
    expect([await gone('2026-12-24'), await gone('2026-12-25')], 'Karachi').toEqual(['ok', refused])
  })

  it('a place is blocked until a day that is not over: at 20:00 on the 23rd in New York, 02:00 on the 24th in Rome', async () => {
    await at('2026-12-24T01:00:00Z')
    const [place] = await admin(`SELECT id::text AS id FROM "Location" WHERE "companyId" = $1::uuid AND "siteId" = $2::uuid AND "blockedAt" IS NULL AND kind::text = 'RECEIVING' ORDER BY id LIMIT 1`, [a.companyId, siteId])
    const until = (day: string) => tried(`UPDATE "Location" SET "blockedAt" = '2026-12-24T01:00:00Z', "blockedById" = $3::uuid, "blockReason" = 'DAMAGE', "blockedUntil" = $2::date, version = version + 1 WHERE id = $1::uuid`, [place!.id, day, a.actorId])
    const refused = expect.stringMatching(/is blocked with when and why/)
    expect([await until('2026-12-23'), await until('2026-12-24')], 'Rome').toEqual([refused, 'ok'])
    await companyClock(NEW_YORK)
    expect([await until('2026-12-22'), await until('2026-12-23'), await until('2026-12-24')], 'New York').toEqual([refused, 'ok', 'ok'])
  })
})

describe('rules that ask for a day', () => {
  /** The day some days after another one; no clock in it. */
  const plus = (day: string, count: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10)
  const now = async (): Promise<string> => ((await admin(`SELECT clock_timestamp() AS at`))[0]!.at as Date).toISOString()

  it('take a customer\'s ask for the earliest day it is somewhere, never for the one before', async () => {
    await companyClock('Etc/GMT+12')
    const [source] = await admin(`SELECT to_jsonb(r) AS row FROM "OrderChangeRequest" r WHERE r.id = $1::uuid`, [(await admin(`SELECT id::text AS id FROM "OrderChangeRequest" WHERE "partyId" = $1::uuid AND kind::text = 'CHANGE' AND status::text = 'OPEN' ORDER BY id LIMIT 1`, [P1]))[0]!.id])
    const [order] = await admin(`SELECT id::text AS id FROM "SalesOrder" WHERE "partyId" = $1::uuid AND status::text = 'CONFIRMED' ORDER BY number LIMIT 1`, [P1])
    const names = await admin(`SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'OrderChangeRequest'`)
    const columns = names.map((row) => row.name as string).filter((name) => !['answeredById', 'counteredById'].includes(name)).map((name) => `"${name}"`).join(', ')
    const ask = async (day: string) => {
      const at = await now()
      return run(
        partner(),
        `INSERT INTO "OrderChangeRequest" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"OrderChangeRequest", $1::jsonb)`,
        JSON.stringify({ ...(source!.row as object), id: randomUUID(), orderId: order!.id, kind: 'RUSH', requestedDate: day, createdAt: at, updatedAt: at }),
      )
    }
    const earliest = (await days(await now()))[0]!
    expect(await ask(earliest)).toBe(1)
    await expect(ask(plus(earliest, -1))).rejects.toThrow()
  })

  it('keep a closed month closed on both clocks, and leave the next one open', async () => {
    await companyClock(LAHORE)
    await admin(`INSERT INTO "PeriodLock" (id, "tenantId", "companyId", "periodStart", "periodEnd", level, status, "lockedAt", "lockedById") VALUES ($1::uuid, $2::uuid, $3::uuid, '2025-03-01', '2025-03-31', 'HARD', 'LOCKED', now(), $4::uuid)`, [randomUUID(), a.tenantId, a.companyId, a.actorId])
    const book = (at: string) => run(office(), `SELECT "factory_period_refuse_locked_at"($1::uuid, $2::uuid, $3::timestamptz, 'a made-up entry')`, a.tenantId, a.companyId, at)
    // 1 March in Lahore, still 28 February in Italy; 31 March in Italy, already 1 April in Lahore.
    await expect(book('2025-02-28T20:00:00Z')).rejects.toThrow()
    await expect(book('2025-03-31T20:00:00Z')).rejects.toThrow()
    await expect(book('2025-03-15T12:00:00Z')).rejects.toThrow()
    await book('2025-02-28T12:00:00Z')
    await book('2025-04-01T00:00:00Z')
  })
})

describe('the rules themselves', () => {
  it('count in Italy alone nowhere but where it is meant', async () => {
    const found = await admin(
      `SELECT p.proname AS name, p.prosrc AS body FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'factory%' ORDER BY 1`,
    )
    const italy = found.filter((row) => /"factory_(money_rome_day|people_today|bank_today|techfiles_today)"|Europe\/Rome/.test((row.body as string).replace(/--.*/g, '')))
    // A rule that counts a day asks "factory_day_latest" or "factory_day_earliest" (tenant, company, site, at): a new name here needs its reason above.
    expect(italy.map((row) => row.name)).toEqual(ITALY)
  })

  it('the owner\'s question is asked by the factory\'s own roles alone', async () => {
    const [read] = await admin(`SELECT p.prosecdef AS lent, p.proconfig::text AS config, has_function_privilege('public', p.oid, 'EXECUTE') AS anybody FROM pg_proc p WHERE p.proname = 'factory_day_of'`)
    expect(read).toEqual({ lent: true, config: '{"search_path=pg_catalog, public, pg_temp"}', anybody: false })
  })
})

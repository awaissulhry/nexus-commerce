import { describe, expect, it, vi } from 'vitest'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { JOB_STATES, jobChipOf, jobStateOf } from '@nexus/factory-domain/purchasing/portal-jobs/jobs'
import { SUPPLIER_STATES } from '@nexus/factory-domain/purchasing/portal-orders/views'
import { SUBCONTRACT_ORDER_STATUSES } from '@nexus/factory-domain/purchasing/subcontracting/rules'
import { PORTAL_ACCOUNTING_FILTERS, PORTAL_JOBS_FILTERS, PORTAL_PURCHASE_ORDERS_FILTERS, PORTAL_SHIP_NOTICES_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal-supplier'
import { guestPeriodContract } from '../../modules/accounting/guest/contract'
import { guestInvoiceKeeps, guestInvoicesAsks } from '../../modules/accounting/guest/portal'
import { jobStatesWhere, OPEN_JOB, openingChipOf, portalJobKeeps, portalJobsAsks, portalJobsWhere, type JobBarRow } from '../../modules/purchasing/portal-jobs/bar'
import { portalJobsContract } from '../../modules/purchasing/portal-jobs/contract'
import { listPortalJobs, portalJobProducts } from '../../modules/purchasing/portal-jobs/read'
import { portalOrderKeeps, portalOrdersAsks, portalOrdersWhere, statusesOfStates, type OrderBarRow } from '../../modules/purchasing/portal-orders/bar'
import { portalOrdersContract } from '../../modules/purchasing/portal-orders/contract'
import { listPortalOrders, portalOrderMaterials } from '../../modules/purchasing/portal-orders/read'
import { portalNoticeKeeps, portalNoticesAsks, portalNoticesWhere, statusesOfNoticeStates, type NoticeBarRow } from '../../modules/purchasing/ship-notices/bar'
import { listNoticesContract } from '../../modules/purchasing/ship-notices/contract'
import { listNotices, portalNoticeOrders } from '../../modules/purchasing/ship-notices/portal'
import { listedChoices, portalFilterSourceOf } from './portal'
import { portalSupplierSources } from './portal-supplier'
import { askOnlyClient, everyAsk } from './testing/ask-only'

// End check 2 (next round 2026-12-18): the async cases ask the ask-only client once per term; on a loaded GitHub runner the file's
// first reads (module import ~290 s for the whole suite) passed the default 5 s. Same checks, more time (as n33-portal.vitest:340).
vi.setConfig({ testTimeout: 30_000 })

/**
 * N33 F3 + F4 — the filter bars of the supplier's purchase orders, the workshop's jobs, the supplier's ship notices and the accountant's
 * e-invoices, without a database: the brand wall of their fields (never a customer, a brand or a price), what each bar keeps of a row,
 * that every where is a question the database knows, and that every read of a list and of its choices is the session's own (its party
 * is never asked; the system scope only names what the party's own rows hold). What the reads find, a second supplier and the routes:
 * the *.pg tests (portal-orders/po-bar.pg, ship-notices/notices-bar.pg, portal-jobs/no-brand-names.pg, accounting/guest/guest.pg).
 */

const ID = '0190f0e2-7777-7000-8000-000000000001'
const [M1, M2, S1, S2, P1, P2] = ['a1', 'a2', 'b1', 'b2', 'c1', 'c2'].map((end) => `0190f0e2-7777-7000-8000-0000000000${end}`) as [string, string, string, string, string, string]
const today = '2026-12-15' as never
const now = new Date('2026-12-15T10:00:00.000Z')

// The session of every read below: the supplier's own party at its company (the portal's authenticator, as a route has it).
const { SESSION } = vi.hoisted(() => ({
  SESSION: { id: 's1', tenantId: '0190f0e2-7777-7000-8000-000000000001', userId: '0190f0e2-7777-7000-8000-000000000001', partyId: '0190f0e2-7777-7000-8000-000000000001', company: { id: '0190f0e2-7777-7000-8000-000000000001' }, preview: false, person: { locale: 'en', partnerKind: 'SUPPLIER' } },
}))
vi.mock('../auth/portal/authenticator', async (original) => ({ ...(await original<typeof import('../auth/portal/authenticator')>()), portalSessionOf: () => SESSION }))

const RIGHTS = ['portal.purchaseOrders.view', 'portal.jobs.view', 'portal.shipNotices.view', 'portal.accounting.view']
const partner = { audience: 'partner', tenantId: ID, actorId: ID, partyId: ID, grants: [{ permissions: RIGHTS, companies: [ID], sites: 'all', parties: [ID] }] } as unknown as Actor

/** A portal request whose own scope and system scope each read an ask-only client (the SQL each was asked, in order). */
function portalRequest() {
  const own = askOnlyClient()
  const system = askOnlyClient()
  const request = {
    id: 'req-1',
    factoryContext: { ...partner, requestId: 'req-1' },
    withClient(this: { factoryContext?: { audience?: string } }, work: (client: unknown) => unknown) {
      return work(this.factoryContext?.audience === 'system' ? system.client : own.client)
    },
  }
  return { request: request as never, own: own.asked, system: system.asked, client: own.client }
}

const LISTS = {
  'portal.purchase-orders': { spec: PORTAL_PURCHASE_ORDERS_FILTERS, permission: 'portal.purchaseOrders.view', choices: ['material'], asks: portalOrdersAsks },
  'portal.jobs': { spec: PORTAL_JOBS_FILTERS, permission: 'portal.jobs.view', choices: ['product'], asks: portalJobsAsks },
  'portal.ship-notices': { spec: PORTAL_SHIP_NOTICES_FILTERS, permission: 'portal.shipNotices.view', choices: ['order'], asks: portalNoticesAsks },
  'portal.accounting': { spec: PORTAL_ACCOUNTING_FILTERS, permission: 'portal.accounting.view', choices: [], asks: guestInvoicesAsks },
} as const

describe('N33 F3 + F4 — the partner bars and the brand wall', () => {
  it('one source per list, the page’s own right, and only the choices read from the party’s own rows', () => {
    const sources = portalSupplierSources(listedChoices)
    expect(sources.map((source) => source.spec.list)).toEqual(Object.keys(LISTS))
    for (const source of sources) {
      const list = LISTS[source.spec.list as keyof typeof LISTS]
      expect(source.spec).toBe(list.spec)
      expect(source.permission, source.spec.list).toBe(list.permission)
      expect(Object.keys(source.choices), source.spec.list).toEqual(list.choices)
      // The portal's door reads these same sources.
      expect(portalFilterSourceOf(source.spec.list)?.spec).toBe(list.spec)
      expect(portalFilterSourceOf(source.spec.list)?.permission).toBe(list.permission)
    }
  })

  it('never a customer, a brand, a price or an amount: no such field, no amount to try, nothing beyond the page’s right', () => {
    for (const { spec } of Object.values(LISTS)) {
      for (const field of spec.fields) {
        expect(field.key, spec.list).not.toMatch(/customer|brand|party|owner|person|price|amount|value|cost|fee|currency|margin|site|team|department/i)
        expect(field.kind, `${spec.list} › ${field.key}`).not.toMatch(/^(amount|number)$/)
        expect((field as { needs?: unknown }).needs, `${spec.list} › ${field.key}`).toBeUndefined()
      }
    }
  })

  for (const [list, { spec, asks }] of Object.entries(LISTS)) {
    it(`${list} reads every field and refuses a customer, a brand or a price in words`, () => {
      for (const term of everyAsk(spec)) expect(asks(partner, term).size, term).toBeGreaterThan(0)
      for (const term of ['customer:X', `brand:${ID}`, 'price:eq', 'amount>=1', `party:${ID}`]) expect(() => asks(partner, term), term).toThrow(/does not know one of these filters/)
    })
  }

  it('each list takes the term beside its own address (chips, search, the period)', () => {
    expect(portalOrdersContract.querystring.safeParse({ chip: 'ALL', q: 'PO', f: 'state:TO_CONFIRM' }).success).toBe(true)
    expect(portalJobsContract.querystring.safeParse({ chip: 'DONE', f: 'dueBack:late' }).success).toBe(true)
    expect(listNoticesContract.querystring.safeParse({ state: 'DRAFT', f: `order:${ID}` }).success).toBe(true)
    expect(guestPeriodContract.querystring.safeParse({ f: 'kind:CREDIT_NOTE' }).success).toBe(true)
    expect(portalOrdersContract.querystring.safeParse({ f: 'x'.repeat(5000) }).success).toBe(false)
  })
})

describe('N33 F3 — the supplier’s purchase orders', () => {
  const row = (id: string, values: Partial<OrderBarRow>): OrderBarRow & { id: string } => ({ id, status: 'CONFIRMED', nextExpected: null, late: false, itemIds: [], sentAt: null, ...values })
  const rows = [
    row('late', { status: 'SENT', nextExpected: '2026-12-10', late: true, itemIds: [M1], sentAt: new Date('2026-12-15T09:00:00.000Z') }),
    row('next', { nextExpected: '2026-12-20', itemIds: [M2], sentAt: new Date('2026-11-02T09:00:00.000Z') }),
    row('done', { status: 'RECEIVED', itemIds: [M1, M2], sentAt: new Date('2026-10-01T09:00:00.000Z') }),
    // A past day that is not late (nothing of it waits any more): Late is the row's own.
    row('past', { nextExpected: '2026-12-01', sentAt: new Date('2026-11-30T09:00:00.000Z') }),
  ]
  const keeps = (term: string) => rows.filter(portalOrderKeeps(portalOrdersAsks(partner, term), today, 'Europe/Rome')).map((entry) => entry.id)

  it('a state is the statuses the supplier reads as it, every one of them', () => {
    expect(statusesOfStates(['TO_CONFIRM'])).toEqual(['SENT'])
    expect(statusesOfStates(['BEING_CHANGED'])).toEqual(['DRAFT', 'PENDING_APPROVAL'])
    expect(statusesOfStates(['DELIVERED', 'PARTLY_DELIVERED'])).toEqual(['PARTLY_RECEIVED', 'RECEIVED'])
    for (const state of SUPPLIER_STATES) expect(statusesOfStates([state]).length, state).toBeGreaterThan(0)
  })

  it('keeps what every ask keeps', () => {
    expect(keeps('')).toEqual(['late', 'next', 'done', 'past'])
    expect(keeps('state:TO_CONFIRM,DELIVERED')).toEqual(['late', 'done'])
    expect(keeps('delivery:late')).toEqual(['late'])
    expect(keeps('delivery:none')).toEqual(['done'])
    expect(keeps('delivery>=2026-12-16;delivery<=2026-12-31')).toEqual(['next'])
    expect(keeps(`material:${M2}`)).toEqual(['next', 'done'])
    expect(keeps('sent:today')).toEqual(['late'])
    expect(keeps(`state:CONFIRMED;material:${M1}`)).toEqual([])
  })

  it('every where is a question the database knows, and the articles narrow the read before its cut', async () => {
    const { client, own } = portalRequest()
    for (const term of everyAsk(PORTAL_PURCHASE_ORDERS_FILTERS)) await expect(client.purchaseOrder.findMany({ where: portalOrdersWhere(portalOrdersAsks(partner, term), today, 'Europe/Rome'), select: { id: true } }), term).resolves.toEqual([])
    const asked = own.length
    const { request, own: listed } = portalRequest()
    await listPortalOrders(request, { f: `material:${M1};sent:this-month` }, now)
    expect(asked).toBeGreaterThan(0)
    const read = listed.find((sql) => sql.includes('FROM "public"."PurchaseOrder"') || /FROM "[^"]*"\."PurchaseOrder" /.test(sql))!
    expect(read).toMatch(/"companyId"/)
    expect(read).toMatch(/"itemId"/)
    expect(read).toMatch(/"sentAt"/)
    expect(read).toMatch(/LIMIT/)
  })
})

describe('N33 F3 — the workshop’s jobs', () => {
  const row = (id: string, values: Partial<JobBarRow>): JobBarRow & { id: string } => ({ id, state: 'IN_WORK', chip: 'WORK', dueBack: null, styleId: S1, ...values })
  const rows = [row('late', { dueBack: '2026-12-10' }), row('done', { state: 'BACK', chip: 'DONE', dueBack: '2026-12-01', styleId: S2 }), row('new', { state: 'TO_ANSWER', chip: 'NEW', dueBack: '2026-12-22' })]
  const keeps = (term: string) => rows.filter(portalJobKeeps(portalJobsAsks(partner, term), today)).map((entry) => entry.id)

  it('keeps what every ask keeps; a job done is never late', () => {
    expect(keeps('state:TO_ANSWER,BACK')).toEqual(['done', 'new'])
    expect(keeps('dueBack:late')).toEqual(['late'])
    expect(keeps('dueBack:next-week')).toEqual(['new'])
    expect(keeps(`product:${S2}`)).toEqual(['done'])
  })

  it('opens on the first chip with something to do; under a filter, else on the first chip with a job', () => {
    const counts = (done: number) => new Map([['NEW', 0], ['KIT', 0], ['WORK', 0], ['BACK', 0], ['DONE', done]] as const)
    expect(openingChipOf(counts(2), false)).toBe('WORK')
    expect(openingChipOf(counts(2), true)).toBe('DONE')
    expect(openingChipOf(counts(0), true)).toBe('WORK')
    expect(openingChipOf(new Map([['NEW', 0], ['KIT', 1], ['WORK', 3], ['BACK', 0], ['DONE', 2]] as const), true)).toBe('KIT')
  })

  // The term goes into the read BEFORE the newest jobs are taken: each where says exactly what the card says.
  type Where = { status: { in: string[] }; acceptedAt?: unknown; declinedAt?: unknown }
  const set = (column: unknown, value: boolean): boolean => (column === null ? !value : column !== undefined ? value : true)
  const meets = (where: Where, row: { status: string; accepted: boolean; declined: boolean }): boolean => where.status.in.includes(row.status) && set(where.acceptedAt, row.accepted) && set(where.declinedAt, row.declined)

  it('a state is the order’s status and answer that `jobStateOf` reads as it: every status, answered or not, declined or not', () => {
    for (const status of SUBCONTRACT_ORDER_STATUSES)
      for (const accepted of [false, true])
        for (const declined of [false, true])
          for (const state of JOB_STATES) {
            const where = jobStatesWhere([state]) as { OR: Where[] }
            expect(where.OR.some((one) => meets(one, { status, accepted, declined })), `${state} ${status} ${accepted} ${declined}`).toBe(jobStateOf({ status, accepted, declined }) === state)
          }
  })

  it('a job is open (late can be said of it) exactly when its card is not done', () => {
    for (const status of SUBCONTRACT_ORDER_STATUSES)
      for (const accepted of [false, true])
        for (const declined of [false, true]) expect(meets(OPEN_JOB as Where, { status, accepted, declined }), `${status} ${declined}`).toBe(jobChipOf({ status, accepted, declined, kitLines: [], operations: [] }) !== 'DONE')
  })

  it('every where is a question the database knows', async () => {
    const { client } = portalRequest()
    for (const term of everyAsk(PORTAL_JOBS_FILTERS)) await expect(client.subcontractOrder.findMany({ where: portalJobsWhere(portalJobsAsks(partner, term), today, [S1]), select: { id: true } }), term).resolves.toEqual([])
  })
})

describe('N33 F3 — the supplier’s ship notices', () => {
  const row = (id: string, values: Partial<NoticeBarRow>): NoticeBarRow & { id: string } => ({ id, status: 'SENT', state: 'ANNOUNCED', purchaseOrder: { id: P1 }, expectedDate: null, ...values })
  const rows = [
    row('late', { expectedDate: '2026-12-10' }),
    row('received', { status: 'RECEIVED', state: 'RECEIVED_WITH_DIFFERENCES', expectedDate: '2026-12-01', purchaseOrder: { id: P2 } }),
    row('draft', { status: 'DRAFT', state: 'DRAFT' }),
  ]
  const keeps = (term: string) => rows.filter(portalNoticeKeeps(portalNoticesAsks(partner, term), today)).map((entry) => entry.id)

  it('a state is read from its status; the exact state is the row’s', () => {
    expect(statusesOfNoticeStates(['ANNOUNCED', 'IN_TRANSIT'])).toEqual(['SENT'])
    expect(statusesOfNoticeStates(['RECEIVED_WITH_DIFFERENCES', 'DRAFT'])).toEqual(['DRAFT', 'RECEIVED'])
    expect(keeps('state:RECEIVED_WITH_DIFFERENCES')).toEqual(['received'])
    expect(keeps('state:RECEIVED')).toEqual([])
  })

  it('keeps what every ask keeps; a received notice is never late', () => {
    expect(keeps('expectedOn:late')).toEqual(['late'])
    expect(keeps('expectedOn:none')).toEqual(['draft'])
    expect(keeps(`order:${P2}`)).toEqual(['received'])
  })

  it('every where is a question the database knows, before the cut', async () => {
    const { client } = portalRequest()
    for (const term of everyAsk(PORTAL_SHIP_NOTICES_FILTERS)) await expect(client.shipNotice.findMany({ where: portalNoticesWhere(portalNoticesAsks(partner, term), today), select: { id: true } }), term).resolves.toEqual([])
    const { request, own } = portalRequest()
    await expect(listNotices(request, { f: `order:${P1};expectedOn:late` }, now)).resolves.toMatchObject({ items: [], counts: { DRAFT: 0 } })
    const read = own[0]!
    expect(read).toMatch(/"ShipNotice"/)
    expect(read).toMatch(/"companyId"/)
    expect(read).toMatch(/"purchaseOrderId"/)
    expect(read).toMatch(/"expectedDate"/)
    expect(read).toMatch(/LIMIT/)
  })
})

describe('N33 F4 — the accountant’s e-invoices', () => {
  const rows = [
    { id: 'sale', kind: 'INVOICE', state: 'DELIVERED', date: '2026-11-03' },
    { id: 'credit', kind: 'CREDIT_NOTE', state: 'SENT', date: '2026-11-20' },
    { id: 'bought', kind: 'INVOICE', state: 'EMAIL', date: '2026-10-28' },
  ] as const
  const keeps = (term: string) => rows.filter(guestInvoiceKeeps(guestInvoicesAsks(partner, term), today)).map((entry) => entry.id)

  it('keeps by kind, by SDI state or way in, and by day', () => {
    expect(keeps('kind:CREDIT_NOTE')).toEqual(['credit'])
    expect(keeps('state:EMAIL,MANUAL')).toEqual(['bought'])
    expect(keeps('issued>=2026-11-01;issued<=2026-11-30')).toEqual(['sale', 'credit'])
  })
})

describe('N33 F3 — every read is the session’s own party', () => {
  it('the choices ask the session’s own scope, at its company, and name nothing in the system scope the party does not hold', async () => {
    for (const [read, table] of [
      [portalOrderMaterials, 'PurchaseOrderLine'],
      [portalJobProducts, 'SubcontractOrder'],
      [portalNoticeOrders, 'ShipNotice'],
    ] as const) {
      const { request, own, system } = portalRequest()
      await expect(read(request), table).resolves.toEqual([])
      expect(own.some((sql) => sql.includes(`"${table}"`) && sql.includes('"companyId"')), table).toBe(true)
      expect(system, table).toEqual([])
    }
  })

  it('a list refuses a field it does not know before it reads anything', async () => {
    for (const read of [
      (request: never) => listPortalOrders(request, { f: `customer:${ID}` }, now),
      (request: never) => listPortalJobs(request, { f: 'brand:X' }, now),
      (request: never) => listNotices(request, { f: 'price:eq' }, now),
    ]) {
      const { request, own, system } = portalRequest()
      await expect(read(request)).rejects.toThrow(/does not know one of these filters/)
      expect([...own, ...system]).toEqual([])
    }
  })

  it('the jobs list asks the term of its read BEFORE the newest jobs are taken, and reads only the workshop’s own jobs', async () => {
    const { request, own, system } = portalRequest()
    await expect(listPortalJobs(request, { f: `product:${S1};dueBack:late;state:IN_WORK` }, now)).resolves.toMatchObject({ items: [], chip: 'WORK', complete: true })
    // The style asked: the ids of its work orders, from the system scope (ids only), first.
    expect(system[0]).toMatch(/"WorkOrder"/)
    expect(system[0]).toMatch(/"styleId"/)
    const read = own[0]!
    expect(read).toMatch(/"SubcontractOrder"/)
    expect(read).toMatch(/"companyId"/)
    expect(read).toMatch(/"acceptedAt"/)
    expect(read).toMatch(/"declinedAt"/)
    expect(read).toMatch(/"expectedBackDate"/)
    expect(read).toMatch(/"proposedDateDecision"/)
    expect(read.split(' WHERE ')[1]).toMatch(/LIMIT/)
  })
})

import { createHash } from 'node:crypto'
import { depositFiscalOf } from '@nexus/factory-domain/sales/deposits/deposits'
import type { FactoryClient } from '../src/client'
import type { Prisma } from '../src/generated/prisma/client'
import type { ProtoContext } from './_proto'

/**
 * The data pack's ORDERS (lane S2, plan step 5; design/data-like-prototype-2026-12-02 BUILD-BRIEF.md, the table
 * build/notes/owr-s2-pack-table.md, the lead's answers of 2026-12-02): the prototype's 10 orders 0100–0109 (P core.js:217-237) — 9
 * orders in their states with their lines (made to measure: one rider each; leather), their design and measurement pages, their money
 * plan (deposits WAIVED "for the test" on the printed ones, 0107's OPEN), the order's picture on the floor as the print stamps it, the design waiting for Bianca's yes (0107), 0103 restricted on
 * the floor, 0104's own columns, the chain route of 0105 — and the SENT request 0108 "with the designer". Each order comes from an
 * ACCEPTED request carrying P's subject, as Confirm makes it (an order has no subject of its own).
 *
 * Reads (never writes): the Owner's Seed Racing (SEED-C1), its addresses and tax identity, his people by e-mail (ot.sales = Sam,
 * ot.brand = Bianca, ot.owner = Olivia; P's Otto lines are Olivia's), the departments by number, the Owner's leather group
 * SEED-OG-LEATHER. From the lanes before it: 10-people (person:dina|sara|dev|dario), 20-products (party:apex|volta|northline with their
 * terms, addresses, tax identity; the styles, colourways, revisions; terms:P-DEP30-INV30). After it: 40-floor (work orders, baskets),
 * 50-shipping (S2: releases, shipments, invoices; it moves 0101 / 0102 on).
 *
 * Numbers: P's 0101 / 0102 are SEED-SO-0111 / SEED-SO-0112 (the lead's A: the Owner's base seed has SEED-SO-0101 / 0102); the keys stay
 * order:0101 / order:0102. Named, left out (the walk list): P's "minimum 5 / 48 a model" (no such field), P's customer's own price ≠
 * (no such field), P draws 0101 as one line × 2 (an MTM line is one piece: two lines here), euros with VAT (P shows net), 0101 delivered
 * in mid-November (P: March — SCA's DDT series is dated from 30 October on).
 *
 * Rule 2: every row is found by its pack id and kept, or created (`ctx.put`) — never an UPDATE on a second run; a state moves
 * by `updateMany` from the state before it.
 *
 * FR-14 (fix round 2026-12-21, R4 row I c): 0107 carries ONE fee line — the development of the new race suit design, €500, a FEE line
 * (no sizes, no leather, no page; 40-floor never makes work for it) counted in the order's totals and money plan. Written only with
 * its order: where 0107 was written by an earlier run, its stored totals hold no fee, so no fee line is added there.
 *
 * Round 2 (design/data-like-prototype-2026-12-02/GAPS-1.md, S2's rows): #1 the order HISTORY (`history`, AuditLog rows as the app's
 * commands write them), #4 the customer's portal people on 0107 / 0104 (OrderPortalPerson), #11 0108 sent from the portal by Volta's
 * buyer 20 minutes ago (Volta's portal on), #12 no people on 0100 0101 0102 0106 0109, #14b 0104's "Standard size". A second apply on
 * a database round 1 already filled adds only the new rows: the followers round 1 wrote on those 5 orders, 0108's sender and time,
 * Volta's portal and the column's word stay as they are there (rule 2: never an UPDATE).
 */

// ---------------------------------------------------------------------------------------------------------------------------------
// The prototype's orders (P core.js:217-237), as the pack writes them.
type PartyRef = 'C1' | 'apex' | 'volta' | 'northline'
type Leather = 'KANGAROO' | 'COW' | null
type Person = 'sam' | 'bianca' | 'olivia' | 'dina' | 'sara' | 'dev' | 'dario' | 'vera'

interface LineSpec {
  /** S4's style key without `style:` (e.g. 'suit-redBlack'); its colourway is `cw:<style>:<palette>`, its revision `rev:<style>:1`. */
  readonly style: string
  readonly palette: string
  /** MTM: one piece for one rider (measurement profile); GRID: the sizes (none: "sizes come later"). */
  readonly mtm?: { readonly rider: string }
  readonly sizes?: Readonly<Record<string, number>>
  readonly leather: Leather
  /** The factory's price a piece (€); null: none yet. */
  readonly price: number | null
  /** AGREED: the customer's agreed price (the same number); HAND: typed by hand, `agreed` the agreed one if there is one. */
  readonly source: 'AGREED' | 'HAND' | null
  readonly agreed?: number
}

export interface OrderSpec {
  readonly id: string
  readonly number: string
  readonly party: PartyRef
  readonly subject: string
  /** The state 30-orders leaves it in (no DB guard ties IN_PRODUCTION / READY to work orders; 50-shipping moves 0101 / 0102 on). */
  readonly status: 'CONFIRMED' | 'IN_PRODUCTION' | 'READY'
  /** Confirmed this many days before the run. */
  readonly confirmedDaysAgo: number
  /** Promised this many days from the run (negative: in the past — 0104 is late). */
  readonly promiseIn: number
  /** Printed ("Print and start the work"): its design pages carry the FLOOR mark; its deposit was WAIVED. */
  readonly printed: boolean
  /** Sent from the portal by Bianca or entered by the office. */
  readonly sentBy: Person
  readonly lines: readonly LineSpec[]
  /** The people on the order (P core.js:279; none: P shows "Add people" — round 2, GAPS-1 #12). */
  readonly people: readonly Person[]
  /** Whose list names its pages (`files/manifest-<lane>.json`); none: this lane's. */
  readonly pagesOf?: string
  /** FR-14: a FEE line after the goods (one charge: no sizes, no leather, no page, no work), for one of the order's styles. */
  readonly fee?: { readonly kind: 'DEVELOPMENT'; readonly style: string; readonly palette: string; readonly price: number; readonly description: string }
}

const ORDERS: readonly OrderSpec[] = [
  {
    id: '0100', number: 'SEED-SO-0100', party: 'C1', subject: 'Knee sliders 2027', status: 'IN_PRODUCTION', confirmedDaysAgo: 16, promiseIn: 13, printed: true, sentBy: 'bianca', people: [],
    lines: [
      { style: 'slider', palette: 'slider', sizes: { 'One size': 40 }, leather: null, price: 18, source: 'HAND' },
      { style: 'slider', palette: 'slider', sizes: { 'One size': 20 }, leather: null, price: 18, source: 'HAND' },
    ],
  },
  {
    id: '0101', number: 'SEED-SO-0111', party: 'C1', subject: 'Spring kit 2026', status: 'READY', confirmedDaysAgo: 60, promiseIn: -22, printed: true, sentBy: 'bianca', people: [],
    lines: [
      { style: 'suit-blueWhite', palette: 'blueWhite', mtm: { rider: 'Rider 8 A (made-up)' }, leather: 'COW', price: 520, source: 'AGREED' },
      { style: 'suit-blueWhite', palette: 'blueWhite', mtm: { rider: 'Rider 8 B (made-up)' }, leather: 'COW', price: 520, source: 'AGREED' },
    ],
  },
  {
    id: '0102', number: 'SEED-SO-0112', party: 'volta', subject: 'Club jackets', status: 'READY', confirmedDaysAgo: 40, promiseIn: -6, printed: true, sentBy: 'sara', people: [],
    lines: [{ style: 'jacket-jacketBlue', palette: 'jacketBlue', sizes: { M: 1, L: 2, XL: 1 }, leather: 'COW', price: 210, source: 'AGREED' }],
  },
  {
    id: '0103', number: 'SEED-SO-0103', party: 'apex', subject: 'Track day suits', status: 'IN_PRODUCTION', confirmedDaysAgo: 20, promiseIn: 8, printed: true, sentBy: 'sam', people: ['sam'],
    lines: [
      { style: 'suit-neon', palette: 'neon', mtm: { rider: 'Rider 46 (made-up)' }, leather: 'KANGAROO', price: 580, source: 'AGREED' },
      { style: 'suit-orange', palette: 'orange', mtm: { rider: 'Rider 5 (made-up)' }, leather: 'COW', price: 545, source: 'HAND', agreed: 520 },
    ],
  },
  {
    id: '0104', number: 'SEED-SO-0104', party: 'C1', subject: 'Team suit — rider 19', status: 'IN_PRODUCTION', confirmedDaysAgo: 25, promiseIn: -2, printed: true, sentBy: 'bianca', people: ['bianca', 'sam'],
    lines: [{ style: 'suit-teal', palette: 'teal', mtm: { rider: 'Rider 19 (made-up)' }, leather: 'KANGAROO', price: 560, source: 'AGREED' }],
  },
  {
    id: '0105', number: 'SEED-SO-0105', party: 'northline', subject: 'Team wear — hoodies and T-shirts', status: 'IN_PRODUCTION', confirmedDaysAgo: 18, promiseIn: 14, printed: true, sentBy: 'sam', people: ['sam'],
    lines: [
      { style: 'hoodie', palette: 'hoodie', sizes: { S: 12, M: 24, L: 12 }, leather: null, price: 28, source: 'AGREED' },
      { style: 'tee', palette: 'tee', sizes: { M: 24, L: 24 }, leather: null, price: 14, source: 'AGREED' },
    ],
  },
  {
    id: '0106', number: 'SEED-SO-0106', party: 'apex', subject: 'Gloves reorder', status: 'READY', confirmedDaysAgo: 15, promiseIn: 4, printed: true, sentBy: 'sam', people: [],
    lines: [{ style: 'gloves', palette: 'gloves', sizes: { '8': 4, '9': 4, '10': 4 }, leather: 'KANGAROO', price: 45, source: 'AGREED' }],
  },
  {
    id: '0107', number: 'SEED-SO-0107', party: 'C1', subject: 'Race suits 2027', status: 'CONFIRMED', confirmedDaysAgo: 3, promiseIn: 22, printed: false, sentBy: 'bianca', people: ['bianca', 'dario', 'sam', 'dina'],
    lines: [
      { style: 'suit-redBlack', palette: 'redBlack', mtm: { rider: 'Rider 27 (made-up)' }, leather: 'KANGAROO', price: 560, source: 'AGREED' },
      { style: 'suit-gold', palette: 'gold', mtm: { rider: 'Rider 3 (made-up)' }, leather: 'COW', price: 520, source: 'AGREED' },
      { style: 'suit-blueWhite', palette: 'blueWhite', sizes: {}, leather: null, price: null, source: null },
    ],
    fee: { kind: 'DEVELOPMENT', style: 'suit-blueWhite', palette: 'blueWhite', price: 500, description: 'Development of the new race suit design (made-up)' },
  },
  {
    id: '0109', number: 'SEED-SO-0109', party: 'apex', subject: 'Club jackets — riders 4 and 7', status: 'READY', confirmedDaysAgo: 12, promiseIn: 6, printed: true, sentBy: 'sam', people: [],
    lines: [{ style: 'jacket-jacketBlue', palette: 'jacketBlue', sizes: { M: 1, L: 1 }, leather: 'COW', price: 190, source: 'HAND' }],
  },
]

/** The made-up measurements of every suit (P ui.js:217: the same numbers on every suit). */
const MEASUREMENTS = {
  chest: { value: '104.0', unit: 'cm' },
  waist: { value: '88.0', unit: 'cm' },
  hips: { value: '100.0', unit: 'cm' },
  inseam: { value: '82.0', unit: 'cm' },
  sleeve: { value: '64.0', unit: 'cm' },
  height: { value: '178.0', unit: 'cm' },
  shoulder: { value: '46.0', unit: 'cm' },
  thigh: { value: '58.0', unit: 'cm' },
}
const WAIVED = 'Waived for the test (made-up)'
const LANE = 's2'
const DAY_MS = 24 * 60 * 60 * 1000
const OWNER_EMAIL: Readonly<Record<'sam' | 'bianca' | 'olivia', string>> = { sam: 'ot.sales@example.com', bianca: 'ot.brand@example.com', olivia: 'ot.owner@example.com' }
/** The terms on each customer's orders (20-products writes them; Seed Racing keeps its own DEP30, its ORDERS carry P's). */
const TERMS_OF: Readonly<Record<PartyRef, string>> = { C1: 'terms:P-DEP30-INV30', apex: 'terms:P-DEP50-BS', volta: 'terms:P-DEP30-INV14', northline: 'terms:P-INV30' }
/** P rec.js:156-161: the deposit %, and whether the rest is paid before shipping (Apex) or with the invoice. */
const MONEY_OF: Readonly<Record<PartyRef, { readonly depositPct: number; readonly rest: 'ON_INVOICE' | 'BEFORE_SHIPPING' | null }>> = {
  C1: { depositPct: 30, rest: 'ON_INVOICE' },
  apex: { depositPct: 50, rest: 'BEFORE_SHIPPING' },
  volta: { depositPct: 30, rest: 'ON_INVOICE' },
  northline: { depositPct: 0, rest: null }, // invoice-only terms: the app makes no steps at all
}

// ---------------------------------------------------------------------------------------------------------------------------------
export interface Facts {
  readonly people: Readonly<Record<Person, string>>
  readonly parties: Readonly<Record<PartyRef, { readonly id: string; readonly taxMode: 'IT_B2B' | 'EU_B2B'; readonly billTo: Prisma.InputJsonValue; readonly shipTo: Prisma.InputJsonValue; readonly shipToAddressId: string | null }>>
  readonly leather: { readonly groupId: string; readonly values: Readonly<Record<'KANGAROO' | 'COW', string>> }
  readonly departments: ReadonlyMap<number, string>
}

const must = <T>(value: T | null | undefined, what: string): T => {
  if (value === null || value === undefined) throw new Error(`seed-proto 30-orders: ${what} not found (does the lane before it run first?)`)
  return value
}
const cents = (euros: number): number => Math.round(euros * 100)
const decimal = (euros: number, places = 6): string => euros.toFixed(places)
const sha = (text: string): string => createHash('sha256').update(text).digest('hex')
const ID = { id: true } as const
const MINUTE_MS = 60 * 1000
/** The customer's portal people among an order's people: OrderPortalPerson rows, never followers. */
const PORTAL_PEOPLE: ReadonlySet<Person> = new Set(['bianca', 'dario'])
/** The system's actor (apps/factory-api core/context.ts SYSTEM_ACTOR_ID): the writer of the order's own moves. */
const SYSTEM_ACTOR_ID = '00000000-0000-7000-8000-000000000000'

export async function readFacts(ctx: ProtoContext, client: FactoryClient): Promise<Facts> {
  const byEmail = async (email: string) => must((await client.user.findFirst({ where: { email }, select: ID }))?.id, `the person ${email}`)
  const people: Record<Person, string> = {
    sam: await byEmail(OWNER_EMAIL.sam),
    bianca: await byEmail(OWNER_EMAIL.bianca),
    olivia: await byEmail(OWNER_EMAIL.olivia),
    dina: ctx.key('person:dina'),
    sara: ctx.key('person:sara'),
    dev: ctx.key('person:dev'),
    dario: ctx.key('person:dario'),
    // Round 2 (GAPS-1 #11, the lead's A): Volta's buyer Vera de Vries (20-products: one buyer per new customer; P names no Volta person).
    vera: ctx.key('person:volta-buyer'),
  }
  for (const first of ['dina', 'sara', 'dev', 'dario'] as const) must(await client.user.findUnique({ where: { id: people[first] }, select: ID }), `person:${first} (10-people)`)
  must(await client.user.findUnique({ where: { id: people.vera }, select: ID }), 'person:volta-buyer (20-products)')

  const snapshot = async (partyId: string) => {
    const party = must(await client.party.findUnique({ where: { id: partyId }, select: { legalName: true, kind: true, country: true } }), `the party ${partyId}`)
    const tax = await client.partyTaxIdentity.findFirst({ where: { partyId }, orderBy: { validFrom: 'desc' }, select: { taxMode: true, vatNumber: true, fiscalCode: true, sdiRecipientCode: true } })
    const addresses = await client.partyAddress.findMany({ where: { partyId, status: 'ACTIVE' }, orderBy: { createdAt: 'asc' } })
    const bill = must(addresses.find((row) => row.kinds.includes('BILL_TO')), `a BILL_TO address of ${partyId}`)
    const ship = addresses.find((row) => row.kinds.includes('SHIP_TO')) ?? bill
    const taxMode = must(tax?.taxMode, `the tax identity of ${partyId}`)
    if (taxMode !== 'IT_B2B' && taxMode !== 'EU_B2B') throw new Error(`seed-proto 30-orders: ${partyId} is ${taxMode}; the pack's customers are IT_B2B or EU_B2B`)
    return {
      id: partyId,
      taxMode: taxMode as 'IT_B2B' | 'EU_B2B',
      billTo: { legalName: party.legalName, kind: party.kind, country: party.country, taxMode, vatNumber: tax?.vatNumber ?? null, fiscalCode: tax?.fiscalCode ?? null, sdiRecipientCode: tax?.sdiRecipientCode ?? null, address: { line1: bill.line1, postalCode: bill.postalCode, city: bill.city, province: bill.province, country: bill.country } },
      shipTo: { name: ship.name, line1: ship.line1, postalCode: ship.postalCode, city: ship.city, province: ship.province, country: ship.country, contactName: ship.contactName, phone: ship.phone },
      shipToAddressId: ship.kinds.includes('SHIP_TO') ? ship.id : null,
    }
  }
  const c1 = must(await client.party.findFirst({ where: { code: 'SEED-C1' }, select: ID }), "the Owner's SEED-C1")
  const parties = { C1: await snapshot(c1.id), apex: await snapshot(ctx.key('party:apex')), volta: await snapshot(ctx.key('party:volta')), northline: await snapshot(ctx.key('party:northline')) }

  const group = must(await client.optionGroup.findFirst({ where: { code: 'SEED-OG-LEATHER' }, select: ID }), "the Owner's leather group SEED-OG-LEATHER")
  const values = await client.optionValue.findMany({ where: { groupId: group.id, code: { in: ['KANGAROO', 'COW'] } }, select: { id: true, code: true } })
  const leather = { groupId: group.id, values: { KANGAROO: must(values.find((row) => row.code === 'KANGAROO')?.id, 'the leather KANGAROO'), COW: must(values.find((row) => row.code === 'COW')?.id, 'the leather COW') } }

  const departments = new Map((await client.department.findMany({ select: { id: true, number: true } })).map((row) => [row.number, row.id] as const))
  return { people, parties, leather, departments }
}

// ---------------------------------------------------------------------------------------------------------------------------------
export async function run(ctx: ProtoContext): Promise<void> {
  const facts = await ctx.inTenant((client) => readFacts(ctx, client))
  const sam = facts.people.sam
  await portalSettings(ctx, facts)
  for (const order of ORDERS) await ctx.inTenant((client) => writeOrder(ctx, client, facts, order), sam)
  await ctx.inTenant((client) => sentRequest0108(ctx, client, facts), sam)
  await ctx.inTenant((client) => structuresAndRules(ctx, client, facts), facts.people.olivia)
}

/**
 * The 3 new customers' portal settings (id = the party's) and their factory designer. The portal: Volta's is ON (round 2, GAPS-1 #11, the
 * lead's A: 0108 was sent from the portal by Volta's buyer — P core.js:293 — a SENT request only the portal makes); Apex's and
 * Northline's OFF (P: no portal people). A first apply only: a settings row already there stays as it is (rule 2).
 */
async function portalSettings(ctx: ProtoContext, facts: Facts): Promise<void> {
  const designerOf: Readonly<Record<'apex' | 'volta' | 'northline', Person | null>> = { apex: 'dev', volta: 'dina', northline: null }
  await ctx.inTenant(async (client) => {
    for (const first of ['apex', 'volta', 'northline'] as const) {
      const designer = designerOf[first]
      const at = ctx.ago({ days: 120 })
      await ctx.put(client, 'PortalSettings', `party:${first}`, (id) =>
        client.portalSettings.create({ data: { id, partyId: id, portalOn: first === 'volta', ...(designer ? { factoryDesignerId: facts.people[designer], factoryDesignerSetAt: at } : {}), createdAt: at, updatedAt: at, createdById: facts.people.olivia }, select: ID }),
      )
    }
  }, facts.people.olivia)
}

export async function writeOrder(ctx: ProtoContext, client: FactoryClient, facts: Facts, spec: OrderSpec): Promise<void> {
  const party = facts.parties[spec.party]
  const people = facts.people
  const confirmedAt = ctx.ago({ days: spec.confirmedDaysAgo, hours: 2 })
  const sentAt = ctx.ago({ days: spec.confirmedDaysAgo + 1 })
  const startedAt = ctx.ago({ days: spec.confirmedDaysAgo + 1, hours: 3 })
  const dayOf = (moment: Date) => new Date(Date.UTC(moment.getUTCFullYear(), moment.getUTCMonth(), moment.getUTCDate()))
  const promiseDay = dayOf(new Date(ctx.now.getTime() + spec.promiseIn * DAY_MS))
  const it = party.taxMode === 'IT_B2B'
  const vatPct = it ? 22 : 0
  const orderId = ctx.key(`order:${spec.id}`)

  // The lines' money first (the order is written with its totals).
  const lineMoney = spec.lines.map((line) => {
    const pieces = line.mtm ? 1 : Object.values(line.sizes ?? {}).reduce((sum, quantity) => sum + quantity, 0) || 1
    const net = cents((line.price ?? 0) * pieces)
    return { pieces, net, vat: Math.round((net * vatPct) / 100) }
  })
  // FR-14: the fee line's money (one charge), in the order's totals with the goods'.
  const feeMoney = spec.fee ? { net: cents(spec.fee.price), vat: Math.round((cents(spec.fee.price) * vatPct) / 100) } : null
  const net = lineMoney.reduce((sum, line) => sum + line.net, 0) + (feeMoney?.net ?? 0)
  const vat = lineMoney.reduce((sum, line) => sum + line.vat, 0) + (feeMoney?.vat ?? 0)
  const gross = net + vat
  const money = MONEY_OF[spec.party]
  const deposit = money.depositPct > 0 ? Math.round((gross * money.depositPct) / 100) : 0
  const terms = must(await client.paymentTerms.findUnique({ where: { id: ctx.key(TERMS_OF[spec.party]) }, select: { id: true, name: true } }), `${TERMS_OF[spec.party]} (20-products)`)

  // 1. The request the order came from (DRAFT → SENT; ACCEPTED once the order exists): P's subject lives here.
  const { id: requestId } = await ctx.put(client, 'PortalOrderRequest', `request:${spec.id}`, (id) =>
    client.portalOrderRequest.create({ data: { id, companyId: ctx.companyA, partyId: party.id, source: 'PICKER', subject: spec.subject, requestedDate: promiseDay, currency: 'EUR', shipToAddressId: party.shipToAddressId, createdAt: startedAt, updatedAt: startedAt, createdById: people[spec.sentBy] }, select: ID }),
  )
  await client.portalOrderRequest.updateMany({ where: { id: requestId, status: 'DRAFT' }, data: { status: 'SENT', number: `SEED-RQ-${spec.id}`, sentAt, sentById: people[spec.sentBy], version: 2, updatedAt: sentAt } })
  // The customer's own number ("Your order N"): the database gave it at Send; Confirm hands it to the order (the SalesOrder trigger
  // keeps a number asked for while its SENT request names no order yet — 202611301051).
  const { customerSeq } = must(await client.portalOrderRequest.findUnique({ where: { id: requestId }, select: { customerSeq: true } }), `request:${spec.id}`)

  // 2. The order, CONFIRMED (its lines are written while it is; then it moves on).
  const order = await ctx.put(client, 'SalesOrder', `order:${spec.id}`, (id) =>
    client.salesOrder.create({
          data: {
            id,
            companyId: ctx.companyA,
            partyId: party.id,
            number: spec.number,
            ...(customerSeq !== null ? { customerSeq } : {}),
            status: 'CONFIRMED',
            orderDate: dayOf(confirmedAt),
            currency: 'EUR',
            language: it ? 'it' : 'en',
            taxMode: party.taxMode,
            billTo: party.billTo,
            shipTo: party.shipTo,
            ...(spec.party === 'C1' ? { incoterm: 'DAP', incotermPlace: 'Seed Racing workshop, Seedville' } : spec.party === 'apex' ? { incoterm: 'EXW', incotermPlace: 'Seed Factory A, Seedville' } : {}),
            paymentTerms: terms.name,
            paymentTermsId: terms.id,
            requestedDate: promiseDay,
            promiseDate: promiseDay,
            originalPromiseDate: promiseDay,
            depositRequired: deposit > 0,
            netAmount: net,
            vatAmount: vat,
            grossAmount: gross,
            // P core.js:221 restricted — set as Confirm carries a request's restriction (before any basket).
            ...(spec.id === '0103' ? { floorRestricted: true, floorRestrictedAt: ctx.ago({ days: spec.confirmedDaysAgo, hours: 1 }), floorRestrictedById: people.sam } : {}),
            createdAt: confirmedAt,
            updatedAt: confirmedAt,
            createdById: people.sam,
          },
          select: ID,
        }),
  )

  // 3. The lines: a made-to-measure line is one piece for one rider (its measurement profile); the leather is an option of the
  //    Owner's MATERIAL group the style offers (20-products links it).
  const lineIds: string[] = []
  for (const [index, line] of spec.lines.entries()) {
    const seq = index + 1
    const style = must(await client.style.findUnique({ where: { id: ctx.key(`style:${line.style}`) }, select: ID }), `style:${line.style} (20-products)`)
    const colourwayId = ctx.key(`cw:${line.style}:${line.palette}`)
    const revision = await client.styleRevision.findUnique({ where: { id: ctx.key(`rev:${line.style}:1`) }, select: { id: true, status: true } })
    let profileId: string | null = null
    if (line.mtm) {
      const rider = line.mtm.rider
      const takenAt = ctx.ago({ days: spec.confirmedDaysAgo + 3 })
      const { id: madeId } = await ctx.put(client, 'MeasurementProfile', `profile:${spec.id}:${seq}`, (id) =>
        client.measurementProfile.create({ data: { id, partyId: party.id, riderName: rider, garmentType: 'SUIT', revision: 1, measurements: MEASUREMENTS, baseSize: '52', fitNotes: 'Made-up test data.', takenAt, takenBy: 'A made-up fitter', measuredByUserId: people.sam, measuredPlace: 'Seed Factory A showroom (made-up)', privacyNoticeRef: 'proto-privacy-notice-v1', privacyNoticeAt: takenAt, createdAt: takenAt, createdById: people.sam }, select: ID }),
      )
      profileId = madeId
      // The factory's review (it starts WAITING): confirmed before the order was confirmed — by Olivia (four eyes: Sam measured it,
      // and nobody confirms their own measures).
      await client.measurementProfile.updateMany({ where: { id: madeId, reviewStatus: 'WAITING' }, data: { reviewStatus: 'CONFIRMED', reviewedAt: ctx.ago({ days: spec.confirmedDaysAgo + 2 }), reviewedById: people.olivia } })
    }
    const amounts = lineMoney[index]!
    const { id: lineId } = await ctx.put(client, 'SalesOrderLine', `line:${spec.id}:${seq}`, (id) =>
      client.salesOrderLine.create({
            data: {
              id,
              companyId: ctx.companyA,
              orderId,
              partyId: party.id,
              seq,
              kind: line.mtm ? 'MADE_TO_MEASURE' : 'SIZE_GRID',
              styleId: style.id,
              ...(revision?.status === 'RELEASED' ? { styleRevisionId: revision.id } : {}),
              colourwayId,
              ...(profileId ? { measurementProfileId: profileId, baseSize: '52' } : {}),
              quantity: amounts.pieces,
              unitPrice: decimal(line.price ?? 0),
              ...(line.source === 'AGREED' ? { priceSource: 'AGREED' as const, agreedUnitPrice: decimal(line.price ?? 0) } : line.source === 'HAND' ? { priceSource: 'HAND' as const, ...(line.agreed ? { agreedUnitPrice: decimal(line.agreed) } : {}) } : {}),
              netAmount: amounts.net,
              vatRatePct: vatPct.toFixed(2),
              vatNature: vatPct === 0 ? 'N3.2' : null,
              vatAmount: amounts.vat,
              requestedDate: promiseDay,
              promiseDate: promiseDay,
              siteId: ctx.siteA1,
              createdAt: confirmedAt,
              updatedAt: confirmedAt,
              createdById: people.sam,
            },
            select: ID,
          }),
    )
    lineIds.push(lineId)
    for (const [size, quantity] of Object.entries(line.sizes ?? {}))
      await ctx.put(client, 'SalesOrderLineSize', `line:${spec.id}:${seq}:size:${size}`, (id) =>
        client.salesOrderLineSize.create({ data: { id, lineId, partyId: party.id, size, quantity, createdAt: confirmedAt, updatedAt: confirmedAt, createdById: people.sam }, select: ID }),
      )
    const leather = line.leather
    if (leather)
      await ctx.put(client, 'SalesOrderLineOption', `line:${spec.id}:${seq}:leather`, (id) =>
        client.salesOrderLineOption.create({ data: { id, lineId, partyId: party.id, groupId: facts.leather.groupId, valueId: facts.leather.values[leather], createdAt: confirmedAt, updatedAt: confirmedAt, createdById: people.sam }, select: ID }),
      )
  }

  // 3b. FR-14: the fee line, after the goods (seq after the last), the order's own charge: kind FEE with its fee kind, one charge, no
  //     sizes, options, schedule or revision (a fee has no cost sheet). Only with its order (its totals above hold it): on a database
  //     where the order was written before without it, nothing is added; found there by its id, it is kept (rule 2).
  const fee = spec.fee
  if (fee && feeMoney && (order.created || (await client.salesOrderLine.findUnique({ where: { id: ctx.key(`line:${spec.id}:fee`) }, select: ID })))) {
    const style = must(await client.style.findUnique({ where: { id: ctx.key(`style:${fee.style}`) }, select: ID }), `style:${fee.style} (20-products)`)
    await ctx.put(client, 'SalesOrderLine', `line:${spec.id}:fee`, (id) =>
      client.salesOrderLine.create({
        data: {
          id,
          companyId: ctx.companyA,
          orderId,
          partyId: party.id,
          seq: spec.lines.length + 1,
          kind: 'FEE',
          feeKind: fee.kind,
          styleId: style.id,
          colourwayId: ctx.key(`cw:${fee.style}:${fee.palette}`),
          description: fee.description,
          quantity: 1,
          unitPrice: decimal(fee.price),
          netAmount: feeMoney.net,
          vatRatePct: vatPct.toFixed(2),
          vatNature: vatPct === 0 ? 'N3.2' : null,
          vatAmount: feeMoney.vat,
          requestedDate: promiseDay,
          promiseDate: promiseDay,
          createdAt: confirmedAt,
          updatedAt: confirmedAt,
          createdById: people.sam,
        },
        select: ID,
      }),
    )
  }

  // 4. Confirm decided the request: ACCEPTED, the order it became.
  await client.portalOrderRequest.updateMany({ where: { id: requestId, status: 'SENT' }, data: { status: 'ACCEPTED', decidedAt: confirmedAt, decidedById: people.sam, salesOrderId: orderId, version: 3, updatedAt: confirmedAt } })

  // 5. The design page of each line (shared with the customer, P's see:'customer') and the measurement page of each made-to-measure
  //    line (never FLOOR); the order's picture = line 1's page. The FLOOR mark exactly as the app's print gives it (print-start/start.ts
  //    step 6, sales/orders/floor-designs.ts shareDesignsWithFloor): the design of EVERY line of a printed order, for the site the work
  //    released on (A1) — a restricted one too (0103: the floor's basket read applies the need-to-know, production/baskets/design.ts).
  const filesAt = ctx.ago({ days: spec.confirmedDaysAgo, hours: 1 })
  for (const [index, line] of spec.lines.entries()) {
    const seq = index + 1
    const page = await ctx.putFile(client, {
      lane: spec.pagesOf ?? LANE,
      key: `page:${spec.id}:${seq}`,
      companyId: ctx.companyA,
      recordType: 'SalesOrderLine',
      recordId: lineIds[index]!,
      kind: spec.id === '0107' && seq === 3 ? 'PHOTO' : 'DOCUMENT',
      visibility: spec.printed ? ['OFFICE', 'PARTNER', 'FLOOR'] : ['OFFICE', 'PARTNER'],
      partyId: party.id,
      floorSiteId: spec.printed ? ctx.siteA1 : null,
      at: filesAt,
      createdById: spec.party === 'C1' ? people.dina : people.sam,
      more: { category: 'ARTWORK' },
    })
    if (seq === 1) await client.salesOrder.updateMany({ where: { id: orderId, pictureFileId: null }, data: { pictureFileId: page.id, pictureSetAt: filesAt, pictureSetById: people.sam, version: { increment: 1 } } })
    if (line.mtm)
      await ctx.putFile(client, {
        lane: LANE,
        key: `meas:${spec.id}:${seq}`,
        companyId: ctx.companyA,
        recordType: 'SalesOrderLine',
        recordId: lineIds[index]!,
        kind: 'DOCUMENT',
        visibility: ['OFFICE', 'PARTNER'],
        partyId: party.id,
        at: filesAt,
        createdById: people.sam,
        more: { category: 'MEASUREMENTS' },
      })
  }

  // 6. The money plan as Confirm makes it (P rec.js:620-630): the deposit (its request + step), then the rest — with the invoice, or
  //    before shipping (Apex: its own request when it has a day). Steps are born OPEN; the printed orders' deposits are WAIVED (the
  //    lead's ASK 1: P records no payment; print-start needs a deposit PAID or WAIVED).
  if (deposit > 0) {
    const fiscal = depositFiscalOf('ACCONTO', { taxMode: party.taxMode })
    const depositDue = dayOf(new Date(confirmedAt.getTime() + 7 * DAY_MS))
    const { id: depositId } = await ctx.put(client, 'DepositRequest', `deposit:${spec.id}`, (id) =>
      client.depositRequest.create({ data: { id, companyId: ctx.companyA, partyId: party.id, orderId, kind: 'ACCONTO', depositPct: decimal(money.depositPct, 4), currency: 'EUR', amount: deposit, dueDate: depositDue, fiscalDocument: fiscal.fiscalDocument, fiscalRule: fiscal.fiscalRule, createdAt: confirmedAt, updatedAt: confirmedAt, createdById: people.sam }, select: ID }),
    )
    const { id: depositStep } = await ctx.put(client, 'SalesOrderMilestone', `milestone:${spec.id}:10`, (id) =>
      client.salesOrderMilestone.create({ data: { id, companyId: ctx.companyA, orderId, partyId: party.id, seq: 10, kind: 'DEPOSIT', sharePct: decimal(money.depositPct, 4), amount: deposit, dueDate: depositDue, depositRequestId: depositId, createdAt: confirmedAt, updatedAt: confirmedAt, createdById: people.sam }, select: ID }),
    )
    const rest = gross - deposit
    const restKind = money.rest
    let restRequestId: string | null = null
    if (restKind === 'BEFORE_SHIPPING')
      ({ id: restRequestId } = await ctx.put(client, 'DepositRequest', `deposit:${spec.id}:before-shipping`, (id) =>
        client.depositRequest.create({ data: { id, companyId: ctx.companyA, partyId: party.id, orderId, kind: 'ACCONTO', depositPct: decimal(100 - money.depositPct, 4), currency: 'EUR', amount: rest, dueDate: promiseDay, fiscalDocument: fiscal.fiscalDocument, fiscalRule: fiscal.fiscalRule, createdAt: confirmedAt, updatedAt: confirmedAt, createdById: people.sam }, select: ID }),
      ))
    if (restKind)
      await ctx.put(client, 'SalesOrderMilestone', `milestone:${spec.id}:20`, (id) =>
        client.salesOrderMilestone.create({ data: { id, companyId: ctx.companyA, orderId, partyId: party.id, seq: 20, kind: restKind, sharePct: decimal(100 - money.depositPct, 4), amount: rest, dueDate: restKind === 'BEFORE_SHIPPING' ? promiseDay : null, depositRequestId: restRequestId, createdAt: confirmedAt, updatedAt: confirmedAt, createdById: people.sam }, select: ID }),
      )
    if (spec.printed) {
      const waivedAt = ctx.ago({ days: Math.max(spec.confirmedDaysAgo - 1, 0), hours: 1 })
      await client.depositRequest.updateMany({ where: { id: depositId, status: 'OPEN' }, data: { status: 'WAIVED', statusNote: WAIVED, version: { increment: 1 }, updatedAt: waivedAt } })
      await client.salesOrderMilestone.updateMany({ where: { id: depositStep, status: 'OPEN' }, data: { status: 'WAIVED', statusNote: WAIVED, version: { increment: 1 }, updatedAt: waivedAt } })
    }
  }

  // 7. The people on the order (P core.js:279; an order P gives none shows "Add people"). The office people are RecordFollower rows:
  //    Sam made it (CREATOR), the others were ADDED by him (the follower guard, 202611170601: ADDED names someone else). The customer's
  //    portal people (P's Bianca, Dario) are OrderPortalPerson rows (owr-b-1 a.1: never followers — a portal person follows only a
  //    project of their own company), added by Bianca, the buyer, once the order exists (D11 "a portal buyer adds people to an order").
  for (const person of spec.people.filter((who) => !PORTAL_PEOPLE.has(who)))
    await ctx.put(client, 'RecordFollower', `follow:${spec.id}:${person}`, (id) =>
      client.recordFollower.create({ data: { id, recordType: 'SalesOrder', recordId: orderId, userId: people[person], reason: person === 'sam' ? 'CREATOR' : 'ADDED', createdAt: confirmedAt, updatedAt: confirmedAt, createdById: people.sam }, select: ID }),
    )
  const portalAddedAt = new Date(confirmedAt.getTime() + 30 * MINUTE_MS)
  for (const person of spec.people.filter((who) => PORTAL_PEOPLE.has(who)))
    await ctx.put(client, 'OrderPortalPerson', `portal-person:${spec.id}:${person}`, (id) =>
      client.orderPortalPerson.create({ data: { id, recordType: 'SalesOrder', recordId: orderId, partyId: party.id, userId: people[person], addedById: people.bianca, addedAt: portalAddedAt }, select: ID }),
    )

  // 8. Each order's own facts.
  if (spec.id === '0104') await ownColumns0104(ctx, client, facts, orderId, lineIds[0]!)
  if (spec.id === '0105') await chain0105(ctx, client, facts, orderId, party.id)
  if (spec.id === '0107') await design0107(ctx, client, facts, orderId, party.id, spec)

  // 9. The state it is in now (P core.js: life); 50-shipping moves 0101 / 0102 on.
  if (spec.status !== 'CONFIRMED') await client.salesOrder.updateMany({ where: { id: orderId, status: 'CONFIRMED' }, data: { status: spec.status, version: { increment: 1 }, updatedAt: ctx.ago({ days: Math.max(spec.confirmedDaysAgo - 2, 0) }) } })

  // 10. The order's history (round 2, GAPS-1 #1).
  await history(ctx, client, facts, spec, orderId, requestId)
}

/**
 * Round 2 (GAPS-1 #1): the order's HISTORY. The app's order log reads AuditLog only (apps/factory-api sales/orders/log.ts: the rows
 * of the order, its lines, its request and that request's lines, shipments, files). The rows P shows (core.js:283-286), each as the
 * app's own command writes it — its action, record, audience and before / after (never a price):
 *
 *   0107 Draft → Sent (Bianca, portal)  portalOrdering.send on the request (requests.ts:1286: the portal's command runs in the office
 *                                       scope after the partner read — audience OFFICE, as :3300's own row RQ-0001)
 *   every order Sent → Confirmed (Sam)  the office Confirm (office.ts:839): portalOrdering.confirm on the request (SENT → ACCEPTED,
 *                                       acceptInCommand office.ts:746) + orders.makeManual on the order it made (manual.ts:486)
 *   0104 Confirmed → In production      orders.follow, the system (sales.ordersFollowWorkOrders, moves.ts:394; the print itself is
 *                                       40-floor's)
 *
 * Their times are read from the rows the pack wrote (the request's sentAt and decidedAt), never from this run's clock: a second
 * apply on another day writes the history of the records as they are. AuditLog takes INSERT only: createMany (memory
 * reference_factory_portal_post_mine_audit). Not made (no row of the app's order log): P's basket moves (core.js:287-292: the floor's
 * scans are FloorSyncEvent rows, not the order's) and 0104's "Given to" (40-floor's DispatchAssignment).
 */
async function history(ctx: ProtoContext, client: FactoryClient, facts: Facts, spec: OrderSpec, orderId: string, requestId: string): Promise<void> {
  const request = must(await client.portalOrderRequest.findUnique({ where: { id: requestId }, select: { number: true, sentAt: true, sentById: true, decidedAt: true } }), `request:${spec.id}`)
  const order = must(await client.salesOrder.findUnique({ where: { id: orderId }, select: { number: true, partyId: true, taxMode: true, currency: true, paymentTermsId: true, promiseDate: true, depositRequired: true } }), `order:${spec.id}`)
  const lines = await client.salesOrderLine.findMany({ where: { orderId }, select: { quantity: true, kind: true } })
  const sentAt = must(request.sentAt, `request:${spec.id} sentAt`)
  const decidedAt = must(request.decidedAt, `request:${spec.id} decidedAt`)
  const pieces = lines.reduce((sum, line) => sum + line.quantity, 0)
  const sam = facts.people.sam
  const rows: AuditRow[] = []
  // FR-14: what the customer sent is the goods; a fee line is the office's own, added with the order.
  const sent = lines.filter((line) => line.kind !== 'FEE')
  if (spec.id === '0107' && request.sentById === facts.people.bianca)
    rows.push({ key: 'send', at: sentAt, actorId: request.sentById, action: 'portalOrdering.send', recordType: 'PortalOrderRequest', recordId: requestId, before: { status: 'DRAFT' }, after: { status: 'SENT', number: request.number, lines: sent.length, pieces: sent.reduce((sum, line) => sum + line.quantity, 0), byPartner: true } })
  rows.push({ key: 'confirm', at: decidedAt, actorId: sam, action: 'portalOrdering.confirm', recordType: 'PortalOrderRequest', recordId: requestId, before: { status: 'SENT' }, after: { status: 'ACCEPTED', as: 'ORDER', salesOrderId: orderId, quoteId: null, number: order.number } })
  rows.push({
    key: 'make',
    at: decidedAt,
    actorId: sam,
    action: 'orders.makeManual',
    recordType: 'SalesOrder',
    recordId: orderId,
    after: { number: order.number, partyId: order.partyId, status: 'CONFIRMED', quoteVersionId: null, taxMode: order.taxMode, currency: order.currency, paymentTermsId: order.paymentTermsId, promiseDate: order.promiseDate?.toISOString().slice(0, 10) ?? null, depositRequired: order.depositRequired, lines: lines.length, pieces },
  })
  // 0104 went into production 2 days after its Confirm (step 9: confirmedDaysAgo − 2 days, Confirm at confirmedDaysAgo + 2 hours).
  if (spec.id === '0104')
    rows.push({ key: 'in-production', at: new Date(decidedAt.getTime() + (2 * 24 + 2) * 60 * MINUTE_MS), actorId: SYSTEM_ACTOR_ID, audience: 'SYSTEM', action: 'orders.follow', recordType: 'SalesOrder', recordId: orderId, before: { status: 'CONFIRMED' }, after: { status: 'IN_PRODUCTION' }, reason: 'Followed: a work order released.' })
  for (const row of rows) await writeAudit(ctx, client, `audit:${spec.id}:${row.key}`, row)
}

/** One AuditLog row as the app's command writes it (core/command.ts auditRow): the office scope; no site, party or device. */
interface AuditRow {
  readonly key: string
  readonly at: Date
  readonly actorId: string
  readonly audience?: 'OFFICE' | 'SYSTEM'
  readonly action: string
  readonly recordType: string
  readonly recordId: string
  readonly before?: Prisma.InputJsonValue
  readonly after?: Prisma.InputJsonValue
  readonly reason?: string
}

async function writeAudit(ctx: ProtoContext, client: FactoryClient, key: string, row: AuditRow): Promise<void> {
  await ctx.put(client, 'AuditLog', key, (id) =>
    client.auditLog.createMany({
      data: [{ id, companyId: ctx.companyA, siteId: null, partyId: null, at: row.at, audience: row.audience ?? 'OFFICE', actorId: row.actorId, action: row.action, recordType: row.recordType, recordId: row.recordId, ...(row.before === undefined ? {} : { before: row.before }), ...(row.after === undefined ? {} : { after: row.after }), reason: row.reason ?? null, requestId: `proto-${key}` }],
      skipDuplicates: true,
    }),
  )
}

/** 0104: Seed Racing's own columns (P oplus.js:21): Sizing · Remake · Comment, switched on for the order, its values on the line. */
async function ownColumns0104(ctx: ProtoContext, client: FactoryClient, facts: Facts, orderId: string, lineId: string): Promise<void> {
  const party = facts.parties.C1.id
  const at = ctx.ago({ days: 24 })
  const by = facts.people.bianca
  const columns = [
    { key: 'sizing', name: 'Sizing', kind: 'CHOICE' as const, choices: ['Standard size', 'Made to measure'], value: { valueText: 'Made to measure' } }, // P oplus.js:20 (round 2, GAPS-1 #14b)
    { key: 'remake', name: 'Remake', kind: 'YES_NO' as const, choices: [], value: { valueBool: true } },
    { key: 'comment', name: 'Comment', kind: 'TEXT' as const, choices: [], value: { valueText: 'Rider 19 wants the collar 1 cm lower.' } },
  ]
  const ours = columns.map((column) => ctx.key(`column:C1:${column.key}`))
  const taken = (await client.partyLineColumn.aggregate({ where: { partyId: party, id: { notIn: ours } }, _max: { seq: true } }))._max.seq ?? 0
  for (const [index, column] of columns.entries()) {
    const { id: columnId } = await ctx.put(client, 'PartyLineColumn', `column:C1:${column.key}`, (id) =>
      client.partyLineColumn.create({ data: { id, partyId: party, name: column.name, kind: column.kind, choices: column.choices, seq: taken + index + 1, createdAt: at, updatedAt: at, createdById: by }, select: ID }),
    )
    await ctx.put(client, 'OrderLineColumnUse', `column-use:0104:${column.key}`, (id) =>
      client.orderLineColumnUse.create({ data: { id, companyId: ctx.companyA, partyId: party, salesOrderId: orderId, columnId, seq: index + 1, createdAt: at, updatedAt: at, createdById: by }, select: ID }),
    )
    await ctx.put(client, 'OrderLineOwnValue', `column-value:0104:1:${column.key}`, (id) =>
      client.orderLineOwnValue.create({ data: { id, partyId: party, columnId, salesOrderLineId: lineId, ...column.value, createdAt: at, updatedAt: at, createdById: by }, select: ID }),
    )
  }
}

/** 0105: the chain (P core.js:239-251 S.chain ops) — an order structure with its OWN route, given to the order by hand. */
async function chain0105(ctx: ProtoContext, client: FactoryClient, facts: Facts, orderId: string, partyId: string): Promise<void> {
  const at = ctx.ago({ days: 19 })
  const { id: structureId } = await ctx.put(client, 'OrderStructure', 'structure:0105', (id) =>
    client.orderStructure.create({ data: { id, companyId: ctx.companyA, name: 'Team wear chain', routeKind: 'OWN', note: "Made-up test data: hoodies and T-shirts made in lots, one model in one size a lot (the prototype's chain).", createdAt: at, updatedAt: at, createdById: facts.people.olivia }, select: ID }),
  )
  // cut · print · body · sleeves and finish · check · pack → Cutting 2 · Patchwork & printing 3 · Stitching 4 · Stitching 4 · Quality check 5 · Packing 6
  for (const [index, number] of [2, 3, 4, 4, 5, 6].entries()) {
    const departmentId = must(facts.departments.get(number), `the department ${number}`)
    await ctx.put(client, 'OrderStructureStep', `structure:0105:step:${index + 1}`, (id) =>
      client.orderStructureStep.create({ data: { id, companyId: ctx.companyA, structureId, seq: index + 1, departmentId, createdAt: at, updatedAt: at, createdById: facts.people.olivia }, select: ID }),
    )
  }
  await ctx.put(client, 'OrderStructureOverride', 'structure:0105:order', (id) =>
    client.orderStructureOverride.create({ data: { id, companyId: ctx.companyA, partyId, salesOrderId: orderId, structureId, normalWay: false, why: 'A chain order: the lots go step by step (made-up test data).', createdAt: ctx.ago({ days: 18 }), createdById: facts.people.sam }, select: ID }),
  )
}

/** 0107: Dina sent the design of suit 3 and waits for Bianca's yes (P core.js:235 design waiting); line 3's sizes are asked for. */
async function design0107(ctx: ProtoContext, client: FactoryClient, facts: Facts, orderId: string, partyId: string, spec: OrderSpec): Promise<void> {
  const askedAt = ctx.ago({ days: 1, hours: 4 })
  const dueAt = new Date(askedAt.getTime() + 7 * DAY_MS)
  const { id: approvalId } = await ctx.put(client, 'ApprovalRequest', 'approval:0107', (id) =>
    client.approvalRequest.create({ data: { id, companyId: ctx.companyA, recordType: 'SalesOrder', recordId: orderId, partyId, kind: 'ARTWORK', question: `The design of Race suit 3 for ${spec.number}: is it right?`, dueAt, createdAt: askedAt, updatedAt: askedAt, createdById: facts.people.dina }, select: ID }),
  )
  // The copy the app keeps on the approval (files.ts:711-738): the same bytes, shared with the customer and its link.
  await ctx.putFile(client, {
    lane: LANE,
    key: 'page:0107:3:approval',
    companyId: ctx.companyA,
    recordType: 'ApprovalRequest',
    recordId: approvalId,
    kind: 'PHOTO',
    visibility: ['OFFICE', 'PARTNER', 'LINK'],
    partyId,
    at: askedAt,
    createdById: facts.people.dina,
    more: { sourceFileId: ctx.key('page:0107:3') },
  })
  await ctx.put(client, 'OneOffLink', 'link:approval:0107', (id) =>
    // A made-up token nobody holds (only its hash is kept): the link never opens.
      client.oneOffLink.create({ data: { id, companyId: ctx.companyA, partyId, purpose: 'APPROVAL', recordType: 'ApprovalRequest', recordId: approvalId, tokenHash: sha(`proto made-up link ${id}`), email: OWNER_EMAIL.bianca, expiresAt: dueAt, maxUses: 1, createdAt: askedAt, updatedAt: askedAt, createdById: facts.people.dina }, select: ID }),
  )
  await ctx.put(client, 'PartnerTask', 'task:approval:0107', (id) =>
    client.partnerTask.create({ data: { id, companyId: ctx.companyA, partyId, kind: 'APPROVE', recordType: 'ApprovalRequest', recordId: approvalId, recordLabel: spec.number, sourceKey: `ApprovalRequest:${approvalId}`, dueAt, askedById: facts.people.dina, askedByName: 'Dina Designer', createdAt: askedAt, updatedAt: askedAt }, select: ID }),
  )
  // Line 3: "Sizes come later" (P) — no ask row: the line has no sizes, and the app shows that as the customer's turn. (Neither ask
  // table fits: CustomerFileAsk is the CUSTOMER asking the factory, FileAsk the office asking its own people or the floor.)
}

/**
 * 0108: Volta's new design — a SENT request (no order), with the designer (Volta's factory designer Dina follows it). Round 2 (GAPS-1 #11,
 * the lead's A; P core.js:293): sent from the PORTAL by the customer 20 minutes ago — Volta's buyer Vera de Vries (20-products) started
 * it, put the design page on its line and sent it (portalOrdering.send, requests.ts:1263: the only way a request becomes SENT without a
 * Confirm). Sam then added Sara and Dina; the office named S4's style draft for it.
 */
async function sentRequest0108(ctx: ProtoContext, client: FactoryClient, facts: Facts): Promise<void> {
  const party = facts.parties.volta
  const vera = facts.people.vera
  const startedAt = ctx.ago({ minutes: 80 })
  const sentAt = ctx.ago({ minutes: 20 })
  const { id: requestId } = await ctx.put(client, 'PortalOrderRequest', 'request:0108', (id) =>
    client.portalOrderRequest.create({ data: { id, companyId: ctx.companyA, partyId: party.id, source: 'PICKER', subject: 'Custom suit — new design', currency: 'EUR', shipToAddressId: party.shipToAddressId, createdAt: startedAt, updatedAt: startedAt, createdById: vera }, select: ID }),
  )
  const { id: lineId } = await ctx.put(client, 'PortalOrderRequestLine', 'request:0108:line:1', (id) =>
    client.portalOrderRequestLine.create({ data: { id, partyId: party.id, requestId, seq: 1, kind: 'DESCRIBED', description: 'Race suit, orange — a new design. Leather and sizes not decided yet.', colourText: 'Orange', garmentType: 'SUIT', quantity: 1, createdAt: startedAt, updatedAt: startedAt, createdById: vera }, select: ID }),
  )
  await ctx.putFile(client, {
    lane: LANE,
    key: 'page:0108:1',
    companyId: ctx.companyA,
    recordType: 'PortalOrderRequestLine',
    recordId: lineId,
    kind: 'DOCUMENT',
    visibility: ['OFFICE', 'PARTNER'],
    partyId: party.id,
    at: startedAt,
    createdById: vera,
    more: { category: 'ARTWORK' },
  })
  // P core.js:237: the office number SEED-SO-0108 (the customer's own number is the database's, at Send).
  await client.portalOrderRequest.updateMany({ where: { id: requestId, status: 'DRAFT' }, data: { status: 'SENT', number: 'SEED-SO-0108', sentAt, sentById: vera, version: 2, updatedAt: sentAt } })
  // Its history (round 2, GAPS-1 #1): the Send as the portal's command writes it (the office scope after the partner read: OFFICE,
  // as :3300's own RQ-0001 row); its time is the request's own sentAt.
  // On a database round 1 filled first, 0108 was sent by Sara (the office): the app writes no Send row for the office, so none here.
  const sent = must(await client.portalOrderRequest.findUnique({ where: { id: requestId }, select: { number: true, sentAt: true, sentById: true } }), 'request:0108')
  if (sent.sentById === vera)
    await writeAudit(ctx, client, 'audit:0108:send', { key: 'send', at: must(sent.sentAt, 'request:0108 sentAt'), actorId: vera, action: 'portalOrdering.send', recordType: 'PortalOrderRequest', recordId: requestId, before: { status: 'DRAFT' }, after: { status: 'SENT', number: sent.number, lines: 1, pieces: 1, byPartner: true } })
  // The office's style draft for it (S4's style:suit-orange-volta, a DRAFT product), as a SENT request may name.
  await client.portalOrderRequest.updateMany({ where: { id: requestId, status: 'SENT', styleIds: { isEmpty: true } }, data: { styleIds: [ctx.key('style:suit-orange-volta')], version: { increment: 1 }, updatedAt: ctx.ago({ minutes: 10 }) } })
  const addedAt = ctx.ago({ minutes: 15 })
  for (const person of ['sara', 'dina'] as const)
    await ctx.put(client, 'RecordFollower', `follow:0108:${person}`, (id) =>
      client.recordFollower.create({ data: { id, recordType: 'PortalOrderRequest', recordId: requestId, userId: facts.people[person], reason: 'ADDED', createdAt: addedAt, updatedAt: addedAt, createdById: facts.people.sam }, select: ID }),
    )
}

/**
 * P's order structures and their rules (P rules.js:21-25, the lead's "last"): PL1 "Seed Racing · race team" (Team Tilde, Sam + Dina),
 * PL2 "Gloves · short way" (its own route: no pattern, no patchwork; Team Lena), PL3 "Molded parts" (P's team T3 does not exist: none);
 * RU1 Seed Racing's gloves → PL2, RU2 molded parts → PL3, RU3 Seed Racing → PL1. Named: the app has no "molded part" product type, so
 * RU2 is the type OTHER — it also fits hoodies and T-shirts (0105 keeps its own structure by hand).
 */
async function structuresAndRules(ctx: ProtoContext, client: FactoryClient, facts: Facts): Promise<void> {
  const at = ctx.ago({ days: 30 })
  const olivia = facts.people.olivia
  const team = async (key: string) => must(await client.team.findUnique({ where: { id: ctx.key(key) }, select: ID }), `${key} (10-people)`).id
  const plans = [
    { key: 'structure:PL1', name: 'Seed Racing · race team', teams: [await team('team:tilde')], people: [facts.people.sam, facts.people.dina], note: 'One team knows the suits of this customer.', steps: null },
    { key: 'structure:PL2', name: 'Gloves · short way', teams: [await team('team:lena')], people: [facts.people.sam], note: 'Gloves need no pattern step and no patchwork.', steps: [2, 4, 5, 6] },
    { key: 'structure:PL3', name: 'Molded parts', teams: [], people: [], note: 'Parts go to the molding team. The route comes from the product.', steps: null },
  ] as const
  const ids: Record<string, string> = {}
  for (const plan of plans) {
    const { id: structureId } = await ctx.put(client, 'OrderStructure', plan.key, (id) =>
      client.orderStructure.create({ data: { id, companyId: ctx.companyA, name: plan.name, teamIds: [...plan.teams], peopleUserIds: [...plan.people], note: plan.note, routeKind: plan.steps ? 'OWN' : 'PRODUCT', createdAt: at, updatedAt: at, createdById: olivia }, select: ID }),
    )
    ids[plan.key] = structureId
    for (const [index, number] of (plan.steps ?? []).entries()) {
      const departmentId = must(facts.departments.get(number), `the department ${number}`)
      await ctx.put(client, 'OrderStructureStep', `${plan.key}:step:${index + 1}`, (id) =>
        client.orderStructureStep.create({ data: { id, companyId: ctx.companyA, structureId, seq: index + 1, departmentId, createdAt: at, updatedAt: at, createdById: olivia }, select: ID }),
      )
    }
  }
  const rules = [
    { key: 'rule:RU1', sortOrder: 1, partyId: facts.parties.C1.id, category: 'GLOVES' as const, structure: 'structure:PL2' },
    { key: 'rule:RU2', sortOrder: 2, partyId: null, category: 'OTHER' as const, structure: 'structure:PL3' },
    { key: 'rule:RU3', sortOrder: 3, partyId: facts.parties.C1.id, category: null, structure: 'structure:PL1' },
  ]
  for (const rule of rules)
    await ctx.put(client, 'OrderStructureRule', rule.key, (id) =>
      client.orderStructureRule.create({ data: { id, companyId: ctx.companyA, sortOrder: rule.sortOrder, partyId: rule.partyId, category: rule.category, structureId: ids[rule.structure]!, active: true, createdAt: at, updatedAt: at, createdById: olivia }, select: ID }),
    )
}

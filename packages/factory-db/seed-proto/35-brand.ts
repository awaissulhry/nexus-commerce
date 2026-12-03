import { BrandCustomerKind, BrandPaymentMethod, OrderBrandPriceSource } from '../src/generated/prisma/enums'
import type { FactoryClient } from '../src/client'
import type { ProtoContext } from './_proto'

/**
 * 35-brand — the data pack's CUSTOMER'S OWN PRICES and Seed Racing's OWN CUSTOMER BOOK (design/data-like-prototype-2026-12-02,
 * GAPS-1 #5 and #6, round 2; lane S4, owr-s4-pack2). After 30-orders: it names that file's orders and lines by their keys
 * (`order:<id>`, `line:<id>:<seq>`). The prototype P = design/order-workflow-2026-11-25/prototype/js. Rules 1–9 (BUILD-BRIEF § 2):
 * every row through `ctx.put` (found by its proto id: skipped, else created), times relative to the run, the Owner's rows only read.
 *
 *   your prices  P core.js:212-237: every line has the customer's own price (`yourPrice`), equal to ours unless P says no — 0103 line 2
 *                520 (ours 545), 0107 line 2 480 (ours 520), 0107 line 3 500 (ours not set yet). Seed Racing's are its own, typed in
 *                its portal (PORTAL, in Bianca's portal scope); the other customers have no portal: the office typed theirs from the
 *                customer's PO (CUSTOMER_PO, by the order's office person). 0108 is a portal request, not an order: no row.
 *   the book     P core.js:269-273 `S.ccust.C1`: Marco Milano (0104, sells it for 1450, a 500 deposit), Team Alfa Racing (0107, 4200,
 *                paid in two halves — Bianca 2000, Fiona 2200), Torino Moto Shop (0101, 1300), Rita Roma — their contacts, addresses
 *                and links as P. The brand's own data (the partner role only): written in Bianca's portal scope. P's history of the
 *                book is empty (`S.cclog = []`): no BrandCustomerChange row.
 *
 * NOT written (named): the audit rows of the customer's prices (their history; P shows none); Seed Racing's acceptance of the book's
 * processing agreement (the brand's own legal act: the Owner's base seed holds an older text version, so Bianca's portal asks her
 * once before it opens the book).
 */

/** The customer's own unit price per pack order line (P's `yourPrice`), and who typed it. */
const YOUR_PRICES: readonly { order: string; seq: number; price: string }[] = [
  { order: '0100', seq: 1, price: '18' },
  { order: '0100', seq: 2, price: '18' },
  { order: '0101', seq: 1, price: '520' },
  { order: '0101', seq: 2, price: '520' },
  { order: '0102', seq: 1, price: '210' },
  { order: '0103', seq: 1, price: '580' },
  { order: '0103', seq: 2, price: '520' },
  { order: '0104', seq: 1, price: '560' },
  { order: '0105', seq: 1, price: '28' },
  { order: '0105', seq: 2, price: '14' },
  { order: '0106', seq: 1, price: '45' },
  { order: '0107', seq: 1, price: '560' },
  { order: '0107', seq: 2, price: '480' },
  { order: '0107', seq: 3, price: '500' },
  { order: '0109', seq: 1, price: '190' },
]
/** Who in the office typed a price from the customer's PO: the order's office person (30-orders' `people`); Volta's orders are Sara's. */
const TYPED_BY: Readonly<Record<string, 'sam' | 'sara'>> = { '0102': 'sara', '0103': 'sam', '0105': 'sam', '0106': 'sam', '0109': 'sam' }

interface BookCustomer {
  readonly key: string
  readonly name: string
  readonly kind: BrandCustomerKind
  readonly contacts: readonly { name: string; role: string; phone: string | null; email: string | null }[]
  readonly addresses: readonly { label: string; lines: string; postcode: string; city: string; country: string; delivery: boolean }[]
  readonly links: readonly { label: string; url: string }[]
  /** Its order at the factory and what the brand sells it for (euros). */
  readonly sale: { readonly order: string; readonly amount: number } | null
  /** Paid to the brand: days ago, euros, how, the note, who recorded it. */
  readonly payments: readonly { daysAgo: number; amount: number; note: string; by: 'bianca' | 'fiona' }[]
}

/** P core.js:269-273, word for word (made-up people; phone numbers that do not exist; e-mails on example.com). */
const BOOK: readonly BookCustomer[] = [
  {
    key: 'book:marco',
    name: 'Marco Milano',
    kind: BrandCustomerKind.RIDER,
    contacts: [{ name: 'Marco Milano', role: 'Rider', phone: '+39 000 555 0101', email: 'marco@example.com' }],
    addresses: [{ label: 'Home', lines: 'Via Esempio 12', postcode: '20100', city: 'Milano', country: 'Italy', delivery: true }],
    links: [{ label: 'Instagram', url: 'https://example.com/marco' }],
    sale: { order: '0104', amount: 1450 },
    payments: [{ daysAgo: 6, amount: 500, note: 'Deposit', by: 'bianca' }],
  },
  {
    key: 'book:alfa',
    name: 'Team Alfa Racing',
    kind: BrandCustomerKind.TEAM,
    contacts: [
      { name: 'Anna Alfa', role: 'Team manager', phone: '+39 000 555 0102', email: 'anna@example.com' },
      { name: 'Aldo Accounts', role: 'Accounts', phone: null, email: 'accounts@example.com' },
    ],
    addresses: [
      { label: 'Workshop', lines: 'Strada Prova 5', postcode: '41100', city: 'Modena', country: 'Italy', delivery: true },
      { label: 'Invoice', lines: 'Piazza Modello 1', postcode: '41100', city: 'Modena', country: 'Italy', delivery: false },
    ],
    links: [],
    sale: { order: '0107', amount: 4200 },
    payments: [
      { daysAgo: 3, amount: 2000, note: 'First half', by: 'bianca' },
      { daysAgo: 1, amount: 2200, note: 'Second half', by: 'fiona' },
    ],
  },
  {
    key: 'book:torino',
    name: 'Torino Moto Shop',
    kind: BrandCustomerKind.SHOP,
    contacts: [{ name: 'Tino Torino', role: 'Owner', phone: '+39 000 555 0103', email: 'tino@example.com' }],
    addresses: [{ label: 'Shop', lines: 'Corso Campione 88', postcode: '10100', city: 'Torino', country: 'Italy', delivery: true }],
    links: [],
    sale: { order: '0101', amount: 1300 },
    payments: [],
  },
  {
    key: 'book:rita',
    name: 'Rita Roma',
    kind: BrandCustomerKind.RIDER,
    contacts: [{ name: 'Rita Roma', role: 'Rider', phone: '+39 000 555 0104', email: null }],
    addresses: [],
    links: [],
    sale: null,
    payments: [],
  },
]

/** A @db.Date value: the UTC day of `at`. */
const dateOnly = (at: Date): Date => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))
const must = <T>(row: T | null, what: string): T => {
  if (!row) throw new Error(`35-brand: ${what} is not there (the base seed, 10-people and 30-orders first).`)
  return row
}

export async function run(ctx: ProtoContext): Promise<void> {
  const facts = await ctx.inTenant(async (db) => ({
    c1: must(await db.party.findFirst({ where: { code: 'SEED-C1' }, select: { id: true } }), "the Owner's SEED-C1"),
    bianca: must(await db.user.findFirst({ where: { email: 'ot.brand@example.com' }, select: { id: true } }), "the Owner's ot.brand (Bianca)"),
    sam: must(await db.user.findFirst({ where: { email: 'ot.sales@example.com' }, select: { id: true } }), "the Owner's ot.sales (Sam)"),
  }))
  const office: Readonly<Record<'sam' | 'sara', string>> = { sam: facts.sam.id, sara: ctx.key('person:sara') }
  const portal: Readonly<Record<'bianca' | 'fiona', string>> = { bianca: facts.bianca.id, fiona: ctx.key('person:fiona') }

  // ---- 1. the customer's own prices: the office's rows (the customers without a portal) ------------------------------------------
  await ctx.inTenant(async (db) => {
    for (const row of YOUR_PRICES) {
      const typedBy = TYPED_BY[row.order]
      if (!typedBy) continue
      await putYourPrice(ctx, db, row, OrderBrandPriceSource.CUSTOMER_PO, office[typedBy])
    }
  })

  // ---- 2. Seed Racing's: its own prices (PORTAL) and its own customer book, in Bianca's portal scope ----------------------------
  await ctx.db.withScope({ audience: 'partner', tenantId: ctx.tenantId, actorId: facts.bianca.id, partyId: facts.c1.id }, async (db) => {
    for (const row of YOUR_PRICES) {
      if (TYPED_BY[row.order]) continue
      await putYourPrice(ctx, db, row, OrderBrandPriceSource.PORTAL, null)
    }

    const partyId = facts.c1.id
    const added = ctx.ago({ days: 30 })
    for (const customer of BOOK) {
      const customerId = ctx.key(customer.key)
      await ctx.put(db, 'BrandCustomer', customer.key, (id) =>
        db.brandCustomer.create({ data: { id, partyId, name: customer.name, kind: customer.kind, createdAt: added, updatedAt: added, createdById: portal.bianca }, select: { id: true } }),
      )
      for (const [seq, contact] of customer.contacts.entries()) {
        await ctx.put(db, 'BrandCustomerContact', `${customer.key}:contact:${seq + 1}`, (id) =>
          db.brandCustomerContact.create({ data: { id, partyId, customerId, ...contact, seq, createdAt: added, updatedAt: added }, select: { id: true } }),
        )
      }
      for (const [seq, address] of customer.addresses.entries()) {
        const { delivery, ...words } = address
        await ctx.put(db, 'BrandCustomerAddress', `${customer.key}:address:${seq + 1}`, (id) =>
          db.brandCustomerAddress.create({ data: { id, partyId, customerId, ...words, isDelivery: delivery, seq, createdAt: added, updatedAt: added }, select: { id: true } }),
        )
      }
      for (const [seq, link] of customer.links.entries()) {
        await ctx.put(db, 'BrandCustomerLink', `${customer.key}:link:${seq + 1}`, (id) =>
          db.brandCustomerLink.create({ data: { id, partyId, customerId, ...link, seq, createdAt: added, updatedAt: added }, select: { id: true } }),
        )
      }
      if (customer.sale) {
        const { order, amount } = customer.sale
        await ctx.put(db, 'BrandCustomerOrder', `${customer.key}:order:${order}`, (id) =>
          db.brandCustomerOrder.create({ data: { id, partyId, customerId, recordType: 'SalesOrder', recordId: ctx.key(`order:${order}`), saleAmount: amount * 100, currency: 'EUR', createdAt: added, updatedAt: added, createdById: portal.bianca }, select: { id: true } }),
        )
      }
      for (const [index, payment] of customer.payments.entries()) {
        const at = ctx.ago({ days: payment.daysAgo })
        await ctx.put(db, 'BrandCustomerPayment', `${customer.key}:pay:${index + 1}`, (id) =>
          db.brandCustomerPayment.create({
            data: { id, partyId, customerId, amount: payment.amount * 100, currency: 'EUR', paidOn: dateOnly(at), method: BrandPaymentMethod.BANK_TRANSFER, note: payment.note, byId: portal[payment.by], createdAt: at, updatedAt: at },
            select: { id: true },
          }),
        )
      }
    }
  })
}

/** One line's customer price (`your:<order>:<seq>`): the line and its order from 30-orders, the order's company, customer and currency. */
async function putYourPrice(ctx: ProtoContext, db: FactoryClient, row: (typeof YOUR_PRICES)[number], source: OrderBrandPriceSource, enteredById: string | null): Promise<void> {
  const order = must(await db.salesOrder.findUnique({ where: { id: ctx.key(`order:${row.order}`) }, select: { id: true, companyId: true, partyId: true, currency: true, createdAt: true } }), `order:${row.order} (30-orders)`)
  const lineId = ctx.key(`line:${row.order}:${row.seq}`)
  must(await db.salesOrderLine.findUnique({ where: { id: lineId }, select: { id: true } }), `line:${row.order}:${row.seq} (30-orders)`)
  // Typed when the order came in (the customer's PO, or its own portal order): the order's own creation.
  // A PORTAL row leaves `enteredById` out entirely: the portal role has no grant on that column (hiddenColumns), even for a null.
  const at = order.createdAt
  await ctx.put(db, 'OrderBrandPrice', `your:${row.order}:${row.seq}`, (id) =>
    db.orderBrandPrice.create({
      data: { id, companyId: order.companyId, partyId: order.partyId, salesOrderId: order.id, salesOrderLineId: lineId, unitPrice: row.price, currency: order.currency, source, ...(enteredById ? { enteredById } : {}), enteredAt: at, createdAt: at, updatedAt: at },
      select: { id: true },
    }),
  )
}

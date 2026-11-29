import type { Prisma } from '../src/generated/prisma/client'
import { BrandCustomerKind, BrandPaymentMethod } from '../src/generated/prisma/enums'
import { seedUuid, type SeedContext } from '../src/seeding'
import { seed as seedPortalAuth } from './portal-auth'
import { seed as seedPortalSales } from './portal-sales'

/**
 * owr-b-1 (lane owr- "the order workflow, the rest", BASE wave 1; D10; brand-book.prisma): the demo customer P1's OWN customer book
 * (SEED-C1 of seed/parties.ts, company A "SCA"), per tenant of seed/_core.ts. Demo data only, never a migration.
 *
 *   agreement    P1 accepted the processing agreement text "demo-2026-11" (demo seed; a real brand accepts the art. 28 text in
 *                the portal).
 *   customers    three made-up customers of P1: Rossi Moto Club (a team: a contact, a main address and a delivery address, its
 *                Instagram link), Seed Rider Marco (a rider) and Officina Seed Moto (a shop), each with one contact and one delivery
 *                address.
 *   orders       SEED-SO-0001 is for Rossi Moto Club (P1 sells it for 12 500.00), SEED-SO-0002 for Seed Rider Marco (980.00).
 *   payments     Rossi Moto Club paid 5 000.00 by bank transfer for SEED-SO-0001 (part paid); Seed Rider Marco paid 980.00 by card
 *                (paid in full).
 *   history      the brand's own lines: each customer added, each order linked, each payment received.
 *   deliver to   "Deliver directly" on SEED-SO-0001 to Rossi Moto Club's delivery address (on P1's SENT request SEED-RQ-0001 when
 *                SEED-SO-0001 is already shipping), the one thing of the book the office reads.
 *
 * Written as the app does: everything in P1's partner scope, as its portal buyer (the book has no office grant: D10). The generated
 * isolation tests (src/isolation.pg.vitest.test.ts) copy the FIRST row of each table by id, so the agreement, Rossi Moto Club, its
 * contact, its MAIN address (not the delivery one: one delivery per customer), its link, its order link, its payment, its first
 * history line and the delivery copy get ids that start with eight zeros. Idempotent: every row is inserted once (skipped when it
 * exists). Every name, address, phone and amount is made up (example.com, +39 000 numbers).
 */

/** Fixed instants of the story (history: they never move). */
const T = {
  accepted: new Date('2026-11-05T08:30:00.000Z'),
  added: new Date('2026-11-05T09:00:00.000Z'),
  linked: new Date('2026-11-06T10:00:00.000Z'),
  paidRossi: new Date('2026-11-10T00:00:00.000Z'),
  paidMarco: new Date('2026-11-12T00:00:00.000Z'),
  recorded: new Date('2026-11-12T15:00:00.000Z'),
  deliver: new Date('2026-11-13T09:00:00.000Z'),
} as const

export interface BrandBookSeed {
  readonly tenantId: string
  readonly partyId: string
  /** P1's portal buyer: every row's person. */
  readonly buyerId: string
  readonly agreementId: string
  readonly customers: { readonly rossi: string; readonly marco: string; readonly officina: string }
  readonly contacts: { readonly rossi: string; readonly marco: string; readonly officina: string }
  readonly addresses: { readonly rossiMain: string; readonly rossiDelivery: string; readonly marcoDelivery: string; readonly officinaDelivery: string }
  readonly linkId: string
  readonly orders: { readonly so1: string; readonly so2: string }
  readonly orderLinks: { readonly rossiSo1: string; readonly marcoSo2: string }
  readonly payments: { readonly rossi: string; readonly marco: string }
  readonly changeIds: readonly string[]
  readonly deliverTo: { readonly id: string; readonly recordType: 'SalesOrder' | 'PortalOrderRequest'; readonly recordId: string }
}

export async function seed(context: SeedContext): Promise<BrandBookSeed> {
  const { db, namespace } = context
  const portalSales = await seedPortalSales(context)
  const portalAuth = await seedPortalAuth(context)
  const id = (key: string): string => seedUuid(namespace, `brand-book:${key}`)
  const firstId = (key: string): string => `00000000${id(key).slice(8)}`
  const tenantId = seedUuid(namespace, 'tenant')
  const actorId = seedUuid(namespace, 'actor')
  const companyA = seedUuid(namespace, 'company:A')
  const partyId = seedUuid(namespace, 'party:P1')
  const buyerId = portalAuth.userIds.p1Buyer
  const office = { audience: 'office', tenantId, actorId } as const
  const asBuyer = { audience: 'partner', tenantId, actorId: buyerId, partyId } as const

  const agreementId = firstId('agreement:demo-2026-11')
  const customers = { rossi: firstId('customer:rossi'), marco: id('customer:marco'), officina: id('customer:officina') }
  const contacts = { rossi: firstId('contact:rossi:1'), marco: id('contact:marco:1'), officina: id('contact:officina:1') }
  const addresses = { rossiMain: firstId('address:rossi:main'), rossiDelivery: id('address:rossi:delivery'), marcoDelivery: id('address:marco:delivery'), officinaDelivery: id('address:officina:delivery') }
  const linkId = firstId('link:rossi:instagram')
  const orderLinks = { rossiSo1: firstId('order:rossi:SO-0001'), marcoSo2: id('order:marco:SO-0002') }
  const payments = { rossi: firstId('payment:rossi:1'), marco: id('payment:marco:1') }
  const deliverToId = firstId('deliver-to:rossi')

  // The orders the other seeds made, read by number (their keys are theirs); SEED-SO-0001's state picks where "Deliver directly" goes.
  const known = await db.withScope(office, async (client) => {
    const order = (number: string) => client.salesOrder.findFirstOrThrow({ where: { companyId: companyA, number }, select: { id: true, status: true, currency: true } })
    return { so1: await order('SEED-SO-0001'), so2: await order('SEED-SO-0002') }
  })
  const so1Open = ['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY'].includes(known.so1.status)
  const deliverTo = so1Open
    ? ({ id: deliverToId, recordType: 'SalesOrder', recordId: known.so1.id } as const)
    : ({ id: deliverToId, recordType: 'PortalOrderRequest', recordId: portalSales.requests.sent } as const)

  const changeIds = [
    firstId('change:rossi:added'),
    id('change:marco:added'),
    id('change:officina:added'),
    id('change:rossi:linked'),
    id('change:marco:linked'),
    id('change:rossi:paid'),
    id('change:marco:paid'),
  ] as const

  await db.withScope(asBuyer, (client) =>
    client.$transaction(async (tx) => {
      // The processing agreement first: the book's routes open only after it (S3).
      await tx.brandBookAgreement.createMany({
        // demo seed; a real brand accepts the art. 28 text in the portal
        data: [{ id: agreementId, partyId, textVersion: 'demo-2026-11', acceptedById: buyerId, acceptedAt: T.accepted }],
        skipDuplicates: true,
      })
      const customer = (customerId: string, name: string, kind: BrandCustomerKind, note: string | null): Prisma.BrandCustomerCreateManyInput => ({
        id: customerId,
        partyId,
        name,
        kind,
        note,
        createdAt: T.added,
        updatedAt: T.added,
        createdById: buyerId,
      })
      await tx.brandCustomer.createMany({
        data: [
          customer(customers.rossi, 'Rossi Moto Club', BrandCustomerKind.TEAM, 'Race team; pays half at the order, half at delivery.'),
          customer(customers.marco, 'Seed Rider Marco', BrandCustomerKind.RIDER, null),
          customer(customers.officina, 'Officina Seed Moto', BrandCustomerKind.SHOP, null),
        ],
        skipDuplicates: true,
      })
      const at = { createdAt: T.added, updatedAt: T.added }
      await tx.brandCustomerContact.createMany({
        data: [
          { id: contacts.rossi, partyId, customerId: customers.rossi, name: 'Seed Team Manager', role: 'Team manager', phone: '+39 000 000 0001', email: 'club@example.com', seq: 0, ...at },
          { id: contacts.marco, partyId, customerId: customers.marco, name: 'Seed Rider Marco', role: null, phone: '+39 000 000 0002', email: 'marco.rider@example.com', seq: 0, ...at },
          { id: contacts.officina, partyId, customerId: customers.officina, name: 'Seed Shop Owner', role: 'Owner', phone: '+39 000 000 0003', email: 'shop@example.com', seq: 0, ...at },
        ],
        skipDuplicates: true,
      })
      await tx.brandCustomerAddress.createMany({
        data: [
          { id: addresses.rossiMain, partyId, customerId: customers.rossi, label: 'Main', lines: 'Via Esempio 1', postcode: '00100', city: 'Roma', country: 'Italia', isDelivery: false, seq: 0, ...at },
          { id: addresses.rossiDelivery, partyId, customerId: customers.rossi, label: 'Delivery', lines: 'Via Esempio 12, box 3', postcode: '00100', city: 'Roma', country: 'Italia', isDelivery: true, seq: 1, ...at },
          { id: addresses.marcoDelivery, partyId, customerId: customers.marco, label: 'Home', lines: 'Corso Seed 7', postcode: '20100', city: 'Milano', country: 'Italia', isDelivery: true, seq: 0, ...at },
          { id: addresses.officinaDelivery, partyId, customerId: customers.officina, label: 'Shop', lines: 'Viale Prova 21', postcode: '40100', city: 'Bologna', country: 'Italia', isDelivery: true, seq: 0, ...at },
        ],
        skipDuplicates: true,
      })
      await tx.brandCustomerLink.createMany({
        data: [{ id: linkId, partyId, customerId: customers.rossi, label: 'Instagram', url: 'https://example.com/rossi-moto-club', seq: 0, ...at }],
        skipDuplicates: true,
      })
      const linked = { createdAt: T.linked, updatedAt: T.linked, createdById: buyerId }
      await tx.brandCustomerOrder.createMany({
        data: [
          { id: orderLinks.rossiSo1, partyId, customerId: customers.rossi, recordType: 'SalesOrder', recordId: known.so1.id, saleAmount: 1_250_000, currency: known.so1.currency, ...linked },
          { id: orderLinks.marcoSo2, partyId, customerId: customers.marco, recordType: 'SalesOrder', recordId: known.so2.id, saleAmount: 98_000, currency: known.so2.currency, ...linked },
        ],
        skipDuplicates: true,
      })
      await tx.brandCustomerPayment.createMany({
        data: [
          { id: payments.rossi, partyId, customerId: customers.rossi, customerOrderId: orderLinks.rossiSo1, amount: 500_000, currency: known.so1.currency, paidOn: T.paidRossi, method: BrandPaymentMethod.BANK_TRANSFER, note: 'First half, as agreed.', byId: buyerId, createdAt: T.recorded, updatedAt: T.recorded },
          { id: payments.marco, partyId, customerId: customers.marco, customerOrderId: orderLinks.marcoSo2, amount: 98_000, currency: known.so2.currency, paidOn: T.paidMarco, method: BrandPaymentMethod.CARD, note: null, byId: buyerId, createdAt: T.recorded, updatedAt: T.recorded },
        ],
        skipDuplicates: true,
      })
      const change = (changeId: string, customerId: string, what: string, before: string, after: string, isMoney: boolean, when: Date): Prisma.BrandCustomerChangeCreateManyInput => ({
        id: changeId,
        partyId,
        customerId,
        what,
        before,
        after,
        isMoney,
        byId: buyerId,
        at: when,
      })
      await tx.brandCustomerChange.createMany({
        data: [
          change(changeIds[0], customers.rossi, 'New customer', '—', 'Rossi Moto Club', false, T.added),
          change(changeIds[1], customers.marco, 'New customer', '—', 'Seed Rider Marco', false, T.added),
          change(changeIds[2], customers.officina, 'New customer', '—', 'Officina Seed Moto', false, T.added),
          change(changeIds[3], customers.rossi, 'Order linked', '—', 'SEED-SO-0001', false, T.linked),
          change(changeIds[4], customers.marco, 'Order linked', '—', 'SEED-SO-0002', false, T.linked),
          change(changeIds[5], customers.rossi, 'Part payment received', 'Not paid', '€ 5,000.00 · Part paid', true, T.recorded),
          change(changeIds[6], customers.marco, 'Full payment received', 'Not paid', '€ 980.00 · Paid in full', true, T.recorded),
        ],
        skipDuplicates: true,
      })
      // "Deliver directly": the delivery name, address and phone COPIED from the book onto ONE order; the office reads only this.
      await tx.orderDeliverTo.createMany({
        data: [
          {
            id: deliverTo.id,
            partyId,
            recordType: deliverTo.recordType,
            recordId: deliverTo.recordId,
            brandCustomerId: customers.rossi,
            name: 'Rossi Moto Club',
            lines: 'Via Esempio 12, box 3',
            postcode: '00100',
            city: 'Roma',
            country: 'Italia',
            phone: '+39 000 000 0001',
            createdAt: T.deliver,
            updatedAt: T.deliver,
            createdById: buyerId,
          },
        ],
        skipDuplicates: true,
      })
    }),
  )

  return {
    tenantId,
    partyId,
    buyerId,
    agreementId,
    customers,
    contacts,
    addresses,
    linkId,
    orders: { so1: known.so1.id, so2: known.so2.id },
    orderLinks,
    payments,
    changeIds,
    deliverTo,
  }
}

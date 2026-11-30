import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import {
  BOOK_CHANGES_SHOWN,
  BOOK_WORDS,
  BRAND_CUSTOMER_KINDS,
  CHANGE_KEYS,
  addressLineOf,
  changedKey,
  deliveryAddressOf,
  matchesSearch,
  textOrNull,
  type BrandCustomerKind,
} from '@nexus/factory-domain/brand-book/rules'
import { DomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { assertChangeable, bookWrite, customerOf, openBook, refuse, type BookReader, type BookTx, type ChangeValue } from './access'
import {
  deliveryRecordsOf,
  indexOrders,
  moneyOfCustomer,
  namesOfPeople,
  openDeliveriesOf,
  orderView,
  paymentView,
  readCustomer,
  readCustomers,
  rowView,
  type OrderView,
  type RecordType,
} from './views'

/**
 * Your customers (owr-s3-1, steps 1 and 3; prototype crm.js custPage, ccNew, ccSet, ccBin, ccBack, ccBulkKind; rec.js ccBody):
 *
 *   GET    /portal/brand-customers                       the grid: customers in use (or the archive), kind chips with counts, search
 *   POST   /portal/brand-customers                       "Type a name to add a customer": a new customer (its first contact carries
 *                                                        the name, as the prototype)
 *   GET    /portal/brand-customers/:customerId           one customer: band, Overview, Work, Money (price grain), People & addresses
 *   PATCH  /portal/brand-customers/:customerId           typed cells: name, kind, note, the main contact (name, phone, e-mail)
 *   POST   /portal/brand-customers/kind                  bulk "Set the kind"
 *   DELETE /portal/brand-customers/:customerId           no order and no payment: deleted; else to the archive (R30 a)
 *   POST   /portal/brand-customers/delete                bulk Delete (the same rule per customer)
 *   POST   /portal/brand-customers/:customerId/back      "Bring back from the archive"
 *   POST   /portal/brand-customers/:customerId/erase     erase one customer (GDPR art. 17, asked by the brand): name "—", contacts,
 *                                                        addresses, links and payment notes gone, its history's values blanked; an
 *                                                        order delivered directly keeps the delivery name + address (the DDT): the
 *                                                        answer says so
 *   GET    /portal/brand-customers/for-order             "For your customer" of one order (S2's doors)
 *
 * Every write is bookWrite (./access.ts): the partner scope, the brand's own history line, no AuditLog, no outbox, no receipt.
 */

type Client = FactoryClient | Prisma.TransactionClient

const jsonValue = (value: Prisma.JsonValue | null): ChangeValue => (typeof value === 'string' || typeof value === 'number' ? value : null)

/** One customer as its page reads it (the contract's customerRecord), in the given client (a write's own transaction too). */
export async function customerAnswer(reader: BookReader, client: Client, customerId: string) {
  const row = isUuid(customerId) ? await readCustomer(client, customerId) : null
  if (!row) throw new NotFoundError(reader.say(BOOK_WORDS.notFound))
  const orders = await indexOrders(client, row.orders)
  const records = row.orders.flatMap((link) => {
    const order = orders.of(link.recordType as RecordType, link.recordId)
    return order ? deliveryRecordsOf(order) : []
  })
  const deliveries = await openDeliveriesOf(client, records)
  const changes = await client.brandCustomerChange.findMany({
    where: { customerId: row.id, ...(reader.seesPrices ? {} : { isMoney: false }) },
    select: { id: true, at: true, what: true, before: true, after: true, isMoney: true, byId: true },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    take: BOOK_CHANGES_SHOWN,
  })
  const names = await namesOfPeople(client, [...changes.map((change) => change.byId), ...row.payments.map((payment) => payment.byId)])
  const delivery = deliveryAddressOf(row.addresses)
  const money = moneyOfCustomer(row)
  return {
    id: row.id,
    name: row.name,
    kind: row.kind as BrandCustomerKind,
    note: row.note,
    archived: row.archivedAt !== null,
    erased: row.erasedAt !== null,
    version: row.version,
    createdAt: toUtcIso(row.createdAt),
    contacts: row.contacts,
    addresses: row.addresses.map((address) => ({ ...address, line: addressLineOf(address) })),
    links: row.links,
    orders: row.orders.map((link) => linkOut(orderView(link, row.id, orders, deliveries, reader.seesPrices))),
    delivery: delivery ? { id: delivery.id, line: addressLineOf(delivery), city: delivery.city, isDelivery: delivery.isDelivery } : null,
    money: reader.seesPrices ? asMoney('price', { sold: asMoney('price', money.sold), received: asMoney('price', money.received), open: asMoney('price', money.open), over: asMoney('price', money.over), state: money.state }) : undefined,
    payments: reader.seesPrices ? asMoney('price', row.payments.map((payment) => { const view = paymentView(payment, names); return { ...view, amount: asMoney('price', view.amount) } })) : undefined,
    changes: changes.map((change) => ({
      id: change.id,
      at: toUtcIso(change.at),
      what: change.what,
      before: jsonValue(change.before),
      after: jsonValue(change.after),
      isMoney: change.isMoney,
      by: { id: change.byId, name: names.get(change.byId) ?? null },
    })),
    may: { manage: reader.mayManage, money: reader.seesPrices },
  }
}

/** An order link with its amount marked (the contract's orderLink). */
export const linkOut = (view: OrderView) => ({ ...view, saleAmount: asMoney('price', view.saleAmount) })

// ---- reads ------------------------------------------------------------------------------------------------------------------

export interface ListQuery {
  readonly kind: 'ALL' | BrandCustomerKind
  readonly q?: string | undefined
  readonly archived: 'true' | 'false'
}

/** GET /portal/brand-customers (see the module's head). */
export async function listCustomers(app: FastifyInstance, request: FastifyRequest, query: ListQuery) {
  const reader = await openBook(app, request)
  return reader.scoped(async (client) => {
    const all = await readCustomers(client)
    const inUse = all.filter((row) => row.archivedAt === null)
    const archive = all.filter((row) => row.archivedAt !== null)
    const shown = (query.archived === 'true' ? archive : inUse).filter((row) => (query.kind === 'ALL' || row.kind === query.kind) && matchesSearch({ ...row, kind: row.kind as BrandCustomerKind }, query.q))
    // Only each row's first order is drawn (its chip); the others are counted.
    const firsts = shown.flatMap((row) => (row.orders[0] ? [row.orders[0]] : []))
    const orders = await indexOrders(client, firsts)
    const deliveries = await openDeliveriesOf(
      client,
      firsts.flatMap((link) => {
        const order = orders.of(link.recordType as RecordType, link.recordId)
        return order ? deliveryRecordsOf(order) : []
      }),
    )
    const counts = Object.fromEntries(BRAND_CUSTOMER_KINDS.map((kind) => [kind, inUse.filter((row) => row.kind === kind).length])) as Record<BrandCustomerKind, number>
    return {
      customers: shown.map((row) => {
        const view = rowView(row, orders, deliveries, reader.seesPrices)
        return { ...view, orders: { count: view.orders.count, first: view.orders.first ? linkOut(view.orders.first) : null } }
      }),
      counts: { ALL: inUse.length, ...counts, archived: archive.length },
      linkedOrders: inUse.reduce((sum, row) => sum + row.orders.length, 0),
      may: { manage: reader.mayManage, money: reader.seesPrices },
    }
  })
}

/** GET /portal/brand-customers/:customerId. */
export async function readOneCustomer(app: FastifyInstance, request: FastifyRequest, customerId: string) {
  const reader = await openBook(app, request)
  return reader.scoped((client) => customerAnswer(reader, client, customerId))
}

/** GET /portal/brand-customers/for-order?salesOrderId|requestId: the customer an order is for (S2's "For your customer"). */
export async function customerForOrder(app: FastifyInstance, request: FastifyRequest, query: { readonly salesOrderId?: string | undefined; readonly requestId?: string | undefined }) {
  const reader = await openBook(app, request)
  return reader.scoped(async (client) => {
    const none = { customer: null, link: null, may: { manage: reader.mayManage, money: reader.seesPrices } }
    // The records that stand for this order: the order and the Draft or Sent order it came from (a link may name either).
    const records: { recordType: RecordType; recordId: string }[] = []
    if (query.salesOrderId) {
      records.push({ recordType: 'SalesOrder', recordId: query.salesOrderId })
      const from = await client.portalOrderRequest.findMany({ where: { salesOrderId: query.salesOrderId }, select: { id: true } })
      records.push(...from.map((row) => ({ recordType: 'PortalOrderRequest' as const, recordId: row.id })))
    }
    if (query.requestId) {
      records.push({ recordType: 'PortalOrderRequest', recordId: query.requestId })
      const request = await client.portalOrderRequest.findUnique({ where: { id: query.requestId }, select: { salesOrderId: true } })
      if (request?.salesOrderId) records.push({ recordType: 'SalesOrder', recordId: request.salesOrderId })
    }
    if (records.length === 0) return none
    const link = await client.brandCustomerOrder.findFirst({ where: { OR: records }, select: { customerId: true }, orderBy: { createdAt: 'desc' } })
    if (!link) return none
    const customer = await customerAnswer(reader, client, link.customerId)
    const found = customer.orders.find((entry) => records.some((record) => record.recordType === entry.recordType && record.recordId === entry.recordId)) ?? null
    const main = customer.contacts[0] ?? null
    return {
      customer: { id: customer.id, name: customer.name, kind: customer.kind, archived: customer.archived, contact: main ? { name: main.name, phone: main.phone, email: main.email } : null },
      link: found,
      may: customer.may,
    }
  })
}

// ---- writes -----------------------------------------------------------------------------------------------------------------

/** POST /portal/brand-customers: a typed name is a new customer (crm.js ccNew: its first contact carries the name). */
export async function createCustomer(app: FastifyInstance, request: FastifyRequest, body: { readonly name: string; readonly kind?: BrandCustomerKind | undefined }) {
  const reader = await openBook(app, request)
  const name = textOrNull(body.name)
  if (!name) throw refuse(reader, 'body/name', BOOK_WORDS.nameNeeded)
  return bookWrite(reader, async (book) => {
    const id = newId()
    await book.tx.brandCustomer.create({ data: { id, partyId: reader.partyId, name, kind: body.kind ?? 'RIDER', createdById: reader.userId }, select: { id: true } })
    await book.tx.brandCustomerContact.create({ data: { id: newId(), partyId: reader.partyId, customerId: id, name, seq: 0 }, select: { id: true } })
    await book.change({ customerId: id, what: CHANGE_KEYS.created, before: null, after: name })
    return customerAnswer(reader, book.tx, id)
  })
}

export interface PatchCustomerBody {
  readonly version: number
  readonly name?: string | undefined
  readonly kind?: BrandCustomerKind | undefined
  readonly note?: string | null | undefined
  readonly mainContact?: { readonly name?: string | null | undefined; readonly phone?: string | null | undefined; readonly email?: string | null | undefined } | undefined
}

/** PATCH /portal/brand-customers/:customerId: the typed cells save themselves (crm.js ccSet), each with its history line. */
export async function patchCustomer(app: FastifyInstance, request: FastifyRequest, customerId: string, body: PatchCustomerBody) {
  const reader = await openBook(app, request)
  if (body.name !== undefined && !textOrNull(body.name)) throw refuse(reader, 'body/name', BOOK_WORDS.nameNeeded)
  return bookWrite(reader, async (book) => {
    const customer = await customerOf(reader, book.tx, customerId)
    assertChangeable(reader, customer)
    const data: Record<string, unknown> = {}
    const lines: { what: (typeof CHANGE_KEYS)[keyof typeof CHANGE_KEYS]; before: ChangeValue; after: ChangeValue }[] = []
    if (body.name !== undefined && textOrNull(body.name) !== customer.name) {
      data.name = textOrNull(body.name)
      lines.push({ what: CHANGE_KEYS.name, before: customer.name, after: textOrNull(body.name) })
    }
    if (body.kind !== undefined && body.kind !== customer.kind) {
      data.kind = body.kind
      lines.push({ what: CHANGE_KEYS.kind, before: customer.kind, after: body.kind })
    }
    if (body.note !== undefined) {
      const now = await book.tx.brandCustomer.findUnique({ where: { id: customer.id }, select: { note: true } })
      if (textOrNull(body.note) !== (now?.note ?? null)) {
        data.note = textOrNull(body.note)
        lines.push({ what: CHANGE_KEYS.note, before: now?.note ?? null, after: textOrNull(body.note) })
      }
    }
    const contactChanged = body.mainContact ? await saveMainContact(book, customer.id, body.mainContact) : false
    if (lines.length === 0 && !contactChanged) return customerAnswer(reader, book.tx, customer.id)
    // The row's version moves for every typed cell of it (a grid row read before is stale: 409).
    await book.bump('BrandCustomer', customer.id, body.version, data)
    for (const line of lines) await book.change({ customerId: customer.id, ...line })
    return customerAnswer(reader, book.tx, customer.id)
  })
}

/** The grid's contact cells: the customer's first contact, made when there is none and something is typed. True: it changed. */
async function saveMainContact(book: BookTx, customerId: string, cells: NonNullable<PatchCustomerBody['mainContact']>): Promise<boolean> {
  const main = await book.tx.brandCustomerContact.findFirst({ where: { customerId }, select: { id: true, name: true, phone: true, email: true, version: true }, orderBy: [{ seq: 'asc' }, { createdAt: 'asc' }] })
  const fields = (['name', 'phone', 'email'] as const).filter((field) => cells[field] !== undefined && textOrNull(cells[field]) !== (main?.[field] ?? null))
  if (fields.length === 0) return false
  const data = Object.fromEntries(fields.map((field) => [field, textOrNull(cells[field])]))
  if (!main) {
    await book.tx.brandCustomerContact.create({ data: { id: newId(), partyId: book.reader.partyId, customerId, seq: 0, ...data }, select: { id: true } })
    await book.change({ customerId, what: CHANGE_KEYS.contactAdded, before: null, after: fields.map((field) => textOrNull(cells[field])).filter(Boolean).join(' · ') || null })
    return true
  }
  await book.bump('BrandCustomerContact', main.id, main.version, data)
  // "Contact · phone" (crm.js ccLog): the key names the field.
  for (const field of fields) await book.change({ customerId, what: changedKey(CHANGE_KEYS.contactChanged, field), before: main[field], after: textOrNull(cells[field]) })
  return true
}

/** POST /portal/brand-customers/kind: bulk "Set the kind" of the selected customers in use (crm.js ccBulkKind). */
export async function setKindOfMany(app: FastifyInstance, request: FastifyRequest, body: { readonly ids: readonly string[]; readonly kind: BrandCustomerKind }) {
  const reader = await openBook(app, request)
  return bookWrite(reader, async (book) => {
    const rows = await book.tx.brandCustomer.findMany({ where: { id: { in: [...new Set(body.ids)] }, archivedAt: null, erasedAt: null }, select: { id: true, kind: true, version: true } })
    let changed = 0
    for (const row of rows) {
      if (row.kind === body.kind) continue
      await book.bump('BrandCustomer', row.id, row.version, { kind: body.kind })
      await book.change({ customerId: row.id, what: CHANGE_KEYS.kind, before: row.kind, after: body.kind })
      changed++
    }
    return { changed }
  })
}

/** Deleted (no order, no payment) or archived (R30 a: the money book stays right). The history's values of a deleted one go. */
async function deleteOrArchive(book: BookTx, customerId: string, version: number): Promise<'DELETED' | 'ARCHIVED'> {
  const { tx, reader } = book
  const head = await customerOf(reader, tx, customerId)
  const used = (await tx.brandCustomerOrder.count({ where: { customerId } })) + (await tx.brandCustomerPayment.count({ where: { customerId } }))
  if (used > 0) {
    if (head.archivedAt) return 'ARCHIVED'
    await book.bump('BrandCustomer', customerId, version, { archivedAt: book.now })
    await book.change({ customerId, what: CHANGE_KEYS.archived, before: 'IN_USE', after: 'ARCHIVE' })
    return 'ARCHIVED'
  }
  // The line first: it needs its customer. Its contacts, addresses and links go with it (ON DELETE CASCADE).
  await book.change({ customerId, what: CHANGE_KEYS.deleted })
  const { count } = await tx.brandCustomer.deleteMany({ where: { id: customerId, version } })
  if (count !== 1) await book.bump('BrandCustomer', customerId, version, {}) // says 409 (stale) or 404 in words
  // Nobody reads a deleted customer's history again: its values (names, phones, addresses typed before) are blanked; what, who
  // and when stay (the guard allows it once the customer is deleted).
  await tx.$executeRaw`UPDATE "BrandCustomerChange" SET "before" = NULL, "after" = NULL WHERE "customerId" = ${customerId}::uuid AND ("before" IS NOT NULL OR "after" IS NOT NULL)`
  return 'DELETED'
}

/** DELETE /portal/brand-customers/:customerId?version (crm.js ccBin). */
export async function deleteCustomer(app: FastifyInstance, request: FastifyRequest, customerId: string, version: number) {
  const reader = await openBook(app, request)
  return bookWrite(reader, async (book) => ({ outcome: await deleteOrArchive(book, customerId, version) }))
}

/** POST /portal/brand-customers/delete: the selected customers, each deleted or archived (crm.js ccBulkBin). */
export async function deleteMany(app: FastifyInstance, request: FastifyRequest, body: { readonly ids: readonly string[] }) {
  const reader = await openBook(app, request)
  return bookWrite(reader, async (book) => {
    const rows = await book.tx.brandCustomer.findMany({ where: { id: { in: [...new Set(body.ids)] } }, select: { id: true, version: true } })
    let deleted = 0
    let archived = 0
    for (const row of rows) {
      if ((await deleteOrArchive(book, row.id, row.version)) === 'DELETED') deleted++
      else archived++
    }
    return { deleted, archived }
  })
}

/** POST /portal/brand-customers/:customerId/back: back from the archive (crm.js ccBack). */
export async function bringBack(app: FastifyInstance, request: FastifyRequest, customerId: string, body: { readonly version: number }) {
  const reader = await openBook(app, request)
  return bookWrite(reader, async (book) => {
    const head = await customerOf(reader, book.tx, customerId)
    assertChangeable(reader, head, true)
    if (!head.archivedAt) throw new DomainError('invalid_state', reader.say(BOOK_WORDS.notArchived))
    await book.bump('BrandCustomer', customerId, body.version, { archivedAt: null })
    await book.change({ customerId, what: CHANGE_KEYS.back, before: 'ARCHIVE', after: 'IN_USE' })
    return customerAnswer(reader, book.tx, customerId)
  })
}

/**
 * POST /portal/brand-customers/:customerId/erase (GDPR art. 17, the brand asks it for one of its customers; R3 § 3A "export and
 * erasure per brand customer"). In ONE write, in the order the database's guards want: its contacts, addresses and links removed,
 * its payment notes blanked, the customer erased (name "—", no note, archived, erasedAt), its history's values blanked, then the
 * line "erased". Its orders and amounts stay (no person in them). A "Deliver directly" copy stays on its order: the factory keeps
 * the delivery name and address of a shipped order on the delivery note (DDT) — the answer says how many orders keep one.
 */
export async function eraseCustomer(app: FastifyInstance, request: FastifyRequest, customerId: string, body: { readonly version: number }) {
  const reader = await openBook(app, request)
  return bookWrite(reader, async (book) => {
    const { tx } = book
    const head = await customerOf(reader, tx, customerId)
    if (head.erasedAt) throw new DomainError('invalid_state', reader.say(BOOK_WORDS.erased))
    if (head.version !== body.version) await book.bump('BrandCustomer', customerId, body.version, {}) // 409 in words
    await tx.brandCustomerContact.deleteMany({ where: { customerId } })
    await tx.brandCustomerAddress.deleteMany({ where: { customerId } })
    await tx.brandCustomerLink.deleteMany({ where: { customerId } })
    // A payment taken out is frozen (its guard); the take-out blanks its note already (./payments.ts), so only live ones hold one.
    await tx.brandCustomerPayment.updateMany({ where: { customerId, note: { not: null }, takenOutAt: null }, data: { note: null, version: { increment: 1 } } })
    await book.bump('BrandCustomer', customerId, body.version, { name: '—', note: null, archivedAt: head.archivedAt ?? book.now, erasedAt: book.now })
    await tx.$executeRaw`UPDATE "BrandCustomerChange" SET "before" = NULL, "after" = NULL WHERE "customerId" = ${customerId}::uuid AND ("before" IS NOT NULL OR "after" IS NOT NULL)`
    await book.change({ customerId, what: CHANGE_KEYS.erased })
    const kept = await tx.orderDeliverTo.count({ where: { brandCustomerId: customerId } })
    const words = kept > 0 ? BOOK_WORDS.erasedKept(kept) : BOOK_WORDS.erasedDone
    return { erased: true as const, keptOnDeliveries: kept, words: { it: words.it, en: words.en } }
  })
}

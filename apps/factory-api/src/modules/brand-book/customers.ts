import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { BOOK_WORDS, CHANGE_KEYS, isContactDetail, textOrNull, type BrandCustomerKind } from '@nexus/factory-domain/brand-book/rules'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { appClock } from '../../platform/portal/tasks/clock'
import { agreementAccepted, assertChangeable, bookReader, bookWrite, customerOf, openBook, refusal, withShares, type BookReader, type BookTx, type ChangeValue } from './access'
import { customerViewOf, factsOf, freeOrdersOf, namesOfPeople, readCustomer, readCustomers, type CustomerRow, type RecordType } from './views'
import { bookShown, bookTerms, cityIndex } from './bar' // N33 F2
import { portalDay } from '../../platform/portal/clock'

/**
 * Your customers (owr-s3-1, steps 1 and 3; plan/S3-book-contract.md § 2–4, § 6; prototype crm.js custPage, payPage, ccNew, ccSet,
 * ccBin, ccBack, ccBulkKind; rec.js ccBody):
 *
 *   GET  /portal/brand-book?archive=0|1&f=&f2=        the book: the customers in use (or the archive) with their contacts, addresses,
 *                                                     links, orders and (price grain) payments and money; the archive's count; the
 *                                                     orders no customer has yet ("Link an order…") — ONE read for both grids. N33 F2:
 *                                                     only the customers Your customers' bar (`f`) and Payments' (`f2`) keep, and what
 *                                                     their chips, tiles and Totals row count (./bar.ts)
 *   GET  /portal/brand-book/customers/:id             one customer (its page), the free orders, its own history (newest first, ≤ 50)
 *   GET  /portal/brand-book/for-order                 "For your customer" of one order (S2's doors)
 *   POST /portal/brand-book/customers                 "Type a name to add a customer" (its first contact carries the name, as ccNew)
 *   PATCH /portal/brand-book/customers/:id            typed cells: name, kind, note
 *   POST /portal/brand-book/customers/kind            bulk "Set the kind…"
 *   POST /portal/brand-book/customers/delete          Delete (one or many): no order and no payment = deleted; else archived (R30 a)
 *   POST /portal/brand-book/customers/:id/back        "Bring back from the archive"
 *   POST /portal/brand-book/customers/:id/erase       erase one customer (GDPR art. 17, asked by the brand): name "—", contacts,
 *                                                     addresses, links and payment notes gone, its history's values blanked; its
 *                                                     orders stay; an order delivered directly keeps the delivery name + address
 *                                                     (its DDT, fiscal retention): the answer counts them. owr-s3-1b (lead 68):
 *                                                     the server half of "Erase the personal data — the orders stay" inside
 *                                                     "Delete the customer…" (look row "kept, why: law, GDPR art. 17").
 *
 * Every write is bookWrite (./access.ts): the partner scope, the brand's own history line, no AuditLog, no outbox, no receipt.
 */

type Client = FactoryClient | Prisma.TransactionClient

const HISTORY_SHOWN = 50

const jsonValue = (value: Prisma.JsonValue | null): ChangeValue => (typeof value === 'string' || typeof value === 'number' ? value : null)

/** A history line's values; N22: a line about a contact, an address or a delivery says what changed, not the details, to who does not see them. */
const valuesShown = (reader: BookReader, change: { readonly what: string; readonly before: Prisma.JsonValue | null; readonly after: Prisma.JsonValue | null }) =>
  !reader.seesEndCustomers && isContactDetail(change.what) ? { before: null, after: null } : { before: jsonValue(change.before), after: jsonValue(change.after) }

/** The currency of the book's amounts: its orders' (the first link's), else euro. */
const currencyOf = (rows: readonly CustomerRow[]): string => rows.flatMap((row) => row.orders)[0]?.currency ?? 'EUR'

/** One customer as every screen reads it (the contract's Customer), in the given client (a write's own transaction too); else 404. */
export async function customerOut(reader: BookReader, client: Client, customerId: string) {
  const row = isUuid(customerId) ? await readCustomer(client, customerId) : null
  if (!row) throw new NotFoundError(reader.say(BOOK_WORDS.notFound))
  return customerViewOf(row, await factsOf(client, [row]), reader)
}

/** `{ customer }`: the answer of most writes. */
export const customerAnswer = async (reader: BookReader, client: Client, customerId: string) => ({ customer: await customerOut(reader, client, customerId) })

const mayOf = (reader: BookReader) => ({ manage: reader.mayManage, money: reader.seesPrices })

// ---- reads ------------------------------------------------------------------------------------------------------------------

/** GET /portal/brand-book?archive=0|1&f=&f2= (see the module's head). */
export async function readBook(app: FastifyInstance, request: FastifyRequest, query: { readonly archive: '0' | '1'; readonly f?: string | undefined; readonly f2?: string | undefined }) {
  const reader = await openBook(app, request)
  // N33 F2: the bars' terms first (400 a field the list does not know; 403 a money field without the price grain), before any row is read.
  const terms = bookTerms(reader.actor, query)
  const today = await portalDay(request, appClock(app).now())
  return reader.scoped(async (client) => {
    const all = await readCustomers(client)
    const shown = all.filter((row) => (query.archive === '1' ? row.archivedAt !== null : row.archivedAt === null))
    const facts = await factsOf(client, shown)
    // The bars keep the VIEWS: every wall (money, contact details) is applied before a row is tested.
    const bar = bookShown(
      shown.map((row) => customerViewOf(row, facts, reader)),
      terms,
      today,
      cityIndex(all, reader.seesEndCustomers),
      reader.seesPrices,
    )
    return {
      currency: currencyOf(all),
      archived: all.filter((row) => row.archivedAt !== null).length,
      customers: bar.rows,
      counts: { kinds: bar.counts.kinds, pay: bar.counts.pay ? asMoney('price', bar.counts.pay) : undefined },
      free: await freeOrdersOf(client, reader.companyId),
      may: mayOf(reader),
    }
  })
}

/** GET /portal/brand-book/customers/:id: one customer, the free orders and its own history ("What changed"). */
export async function readOneCustomer(app: FastifyInstance, request: FastifyRequest, customerId: string) {
  const reader = await openBook(app, request)
  return reader.scoped(async (client) => {
    const row = isUuid(customerId) ? await readCustomer(client, customerId) : null
    if (!row) throw new NotFoundError(reader.say(BOOK_WORDS.notFound))
    const changes = await client.brandCustomerChange.findMany({
      where: { customerId: row.id, ...(reader.seesPrices ? {} : { isMoney: false }) },
      select: { id: true, at: true, what: true, before: true, after: true, isMoney: true, byId: true },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: HISTORY_SHOWN,
    })
    const names = await namesOfPeople(client, changes.map((change) => change.byId))
    return {
      currency: currencyOf([row]),
      customer: customerViewOf(row, await factsOf(client, [row]), reader),
      free: await freeOrdersOf(client, reader.companyId),
      history: changes.map((change) => ({ id: change.id, what: change.what, ...valuesShown(reader, change), isMoney: change.isMoney, byName: names.get(change.byId) ?? null, at: toUtcIso(change.at) })),
      may: mayOf(reader),
    }
  })
}

/**
 * GET /portal/brand-book/for-order?salesOrderId|requestId: the customer an order is for (S2's "For your customer"), or nulls.
 * owr-b-84 (the lead, 12-05): the order page reads it on every load, so a brand that has not accepted the agreement in force gets the
 * STATE — `open: false`, no customer, no link — not a 409 each time. The art. 28 gate stays: nothing of the book is read before the
 * acceptance (the answer is built before any book row is touched); the book's own routes still answer 409 refusal/BOOK_NOT_ACCEPTED
 * (the book page shows the acceptance screen). The right, the partner scope and the office preview's refusal are bookReader's, as before.
 */
export async function customerForOrder(app: FastifyInstance, request: FastifyRequest, query: { readonly salesOrderId?: string | undefined; readonly requestId?: string | undefined }) {
  // N22 (session 6): a designer's card names the customer; its contact details when the Admin shares them always or with this order.
  const reader = await withShares(bookReader(app, request), query)
  if (!(await agreementAccepted(reader))) return { open: false, customer: null, linkId: null, may: mayOf(reader) }
  return reader.scoped(async (client) => {
    // The records that stand for this order: the order and the Draft or Sent order it came from (a link may name either).
    const records: { recordType: RecordType; recordId: string }[] = []
    if (query.salesOrderId) {
      records.push({ recordType: 'SalesOrder', recordId: query.salesOrderId })
      const from = await client.portalOrderRequest.findMany({ where: { salesOrderId: query.salesOrderId }, select: { id: true } })
      records.push(...from.map((row) => ({ recordType: 'PortalOrderRequest' as const, recordId: row.id })))
    }
    if (query.requestId) {
      records.push({ recordType: 'PortalOrderRequest', recordId: query.requestId })
      const one = await client.portalOrderRequest.findUnique({ where: { id: query.requestId }, select: { salesOrderId: true } })
      if (one?.salesOrderId) records.push({ recordType: 'SalesOrder', recordId: one.salesOrderId })
    }
    const link = records.length > 0 ? await client.brandCustomerOrder.findFirst({ where: { OR: records }, select: { id: true, customerId: true }, orderBy: { createdAt: 'desc' } }) : null
    if (!link) return { open: true, customer: null, linkId: null, may: mayOf(reader) }
    return { open: true, customer: await customerOut(reader, client, link.customerId), linkId: link.id, may: mayOf(reader) }
  })
}

// ---- writes -----------------------------------------------------------------------------------------------------------------

/** POST /portal/brand-book/customers: a typed name is a new customer (crm.js ccNew: its first contact carries the name). */
export async function createCustomer(app: FastifyInstance, request: FastifyRequest, body: { readonly name: string; readonly kind?: BrandCustomerKind | undefined }) {
  const reader = await openBook(app, request)
  const name = textOrNull(body.name)
  if (!name) throw refusal(reader, 'NAME_NEEDED', BOOK_WORDS.nameNeeded)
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
}

/** PATCH /portal/brand-book/customers/:id: the typed cells save themselves (crm.js ccSet), each with its history line. */
export async function patchCustomer(app: FastifyInstance, request: FastifyRequest, customerId: string, body: PatchCustomerBody) {
  const reader = await openBook(app, request)
  if (body.name !== undefined && !textOrNull(body.name)) throw refusal(reader, 'NAME_NEEDED', BOOK_WORDS.nameNeeded)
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
    if (lines.length === 0) return customerAnswer(reader, book.tx, customer.id)
    await book.bump('BrandCustomer', customer.id, body.version, data)
    for (const line of lines) await book.change({ customerId: customer.id, ...line })
    return customerAnswer(reader, book.tx, customer.id)
  })
}

/** POST /portal/brand-book/customers/kind: bulk "Set the kind…" of the selected customers in use (crm.js ccBulkKind). */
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

/** POST /portal/brand-book/customers/delete: the selected customers (one: the page's "Delete the customer…"), each deleted or archived. */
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

/** POST /portal/brand-book/customers/:id/back: back from the archive (crm.js ccBack). */
export async function bringBack(app: FastifyInstance, request: FastifyRequest, customerId: string, body: { readonly version: number }) {
  const reader = await openBook(app, request)
  return bookWrite(reader, async (book) => {
    const head = await customerOf(reader, book.tx, customerId)
    assertChangeable(reader, head, true)
    if (!head.archivedAt) throw refusal(reader, 'NOT_ARCHIVED', BOOK_WORDS.notArchived, 409)
    await book.bump('BrandCustomer', customerId, body.version, { archivedAt: null })
    await book.change({ customerId, what: CHANGE_KEYS.back, before: 'ARCHIVE', after: 'IN_USE' })
    return customerAnswer(reader, book.tx, customerId)
  })
}

/**
 * POST /portal/brand-book/customers/:id/erase (GDPR art. 17, the brand asks it for one of its customers; R3 § 3A "export and erasure
 * per brand customer"). In ONE write, in the order the database's guards want: its contacts, addresses and links removed, its live
 * payments' notes blanked (a taken-out payment's note went with the take-out), the customer erased (name "—", no note, archived,
 * erasedAt), its history's values blanked, then the line "erased". Its orders and amounts stay (no person in them). A "Deliver
 * directly" copy stays on its order: the factory keeps the delivery name and address of a shipped order on its delivery note (DDT) —
 * the answer counts the orders that keep one. `version`: the one read (none: as it is now).
 */
export async function eraseCustomer(app: FastifyInstance, request: FastifyRequest, customerId: string, body: { readonly version?: number | undefined }) {
  const reader = await openBook(app, request)
  return bookWrite(reader, async (book) => {
    const { tx } = book
    const head = await customerOf(reader, tx, customerId)
    if (head.erasedAt) throw refusal(reader, 'ERASED', BOOK_WORDS.erased, 409)
    const version = body.version ?? head.version
    if (head.version !== version) await book.bump('BrandCustomer', customerId, version, {}) // 409 in words
    await tx.brandCustomerContact.deleteMany({ where: { customerId } })
    await tx.brandCustomerAddress.deleteMany({ where: { customerId } })
    await tx.brandCustomerLink.deleteMany({ where: { customerId } })
    await tx.brandCustomerPayment.updateMany({ where: { customerId, note: { not: null }, takenOutAt: null }, data: { note: null, version: { increment: 1 } } })
    await book.bump('BrandCustomer', customerId, version, { name: '—', note: null, archivedAt: head.archivedAt ?? book.now, erasedAt: book.now })
    await tx.$executeRaw`UPDATE "BrandCustomerChange" SET "before" = NULL, "after" = NULL WHERE "customerId" = ${customerId}::uuid AND ("before" IS NOT NULL OR "after" IS NOT NULL)`
    await book.change({ customerId, what: CHANGE_KEYS.erased })
    // The copies still on an order (open): its delivery note carries the name and address (fiscal retention); a switched-off one is on
    // none (it can only end before the order ships).
    const kept = await tx.orderDeliverTo.count({ where: { brandCustomerId: customerId, endedAt: null } })
    const words = kept > 0 ? BOOK_WORDS.erasedKept(kept) : BOOK_WORDS.erasedDone
    return { erased: true as const, keptOnDeliveryNotes: kept, words: { it: words.it, en: words.en } }
  })
}

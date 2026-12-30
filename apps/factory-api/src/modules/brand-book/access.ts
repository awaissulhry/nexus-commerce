import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { BOOK_AGREEMENT, BOOK_WORDS, type BookLocale, type BookRefusal, type BookWords, type ChangeKey } from '@nexus/factory-domain/brand-book/rules'
import { PORTAL_BRAND_CUSTOMERS_MANAGE } from '@nexus/factory-domain/brand-book/permissions'
import { DomainError, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId, isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { partnerLocaleOf } from '@nexus/factory-domain/threads/partner/rules'
import { StaleVersionError, type CommandTools } from '../../core/command'
import { actorOf, requireContext } from '../../core/context'
import { mayAct } from '../../core/only-tell'
import { portalSessionOf, type PortalSession } from '../../platform/auth/portal/authenticator'
import { appClock, commandOn } from '../../platform/portal/tasks/clock'
import { PRIVACY_WORDS } from '@nexus/factory-domain/brand-privacy/rules' // N22 (session 6)
import { portalSees, portalSeesPrivate, type PrivacyRecord } from '../brand-privacy/facts' // N22

/**
 * Who reads and keeps the brand's own book (owr-s3-1; plan.md D10, D11 line 5; R3 § 3A; base settles 4 and 5).
 *
 *   the reader      a portal session of the brand (the manifest checked portal.brandCustomers.view over its party). Every read and
 *                   write runs in the partner scope (factory_partner_runtime, row-level security by party): the book's tables grant
 *                   nothing to the office, the floor or the platform (ownership/brand-book.json), so brand B never reads brand A and
 *                   the factory reads nothing. An office preview of a portal never opens the book (NEVER_PREVIEWED took the right;
 *                   refused here too, in words).
 *   the gate        the brand accepted the processing agreement in force (BrandBookAgreement, BOOK_AGREEMENT.textVersion): every
 *                   book route but the agreement's own two answers 409 with the issue `refusal/BOOK_NOT_ACCEPTED` until then
 *                   (plan/S3-book-contract.md § 0) — owr-b-84: but the order page's read GET /portal/brand-book/for-order, which
 *                   answers the state (`open: false`, nothing of the book read) on every load.
 *   money           only with the price grain of the person's role (Buyer, Finance, Admin; never the customer's Designer): the
 *                   contracts mark every amount `money.price` (the API drops it), and the money routes refuse in words.
 *   end customers   N22 (session 6): a person who reads as a designer (no portal.privateDetails.view) reads the customers by NAME: no phone,
 *                   no e-mail, no address, no delivery, until the brand's Admin shares its customers' contact details (always, or with
 *                   one order: that order's card). Their contact and address cells are not written by them either (403 in words).
 *   bookWrite       ONE transaction in the partner scope for a write of the book: the change, then its line in the brand's OWN
 *                   history (BrandCustomerChange). Deliberately NOT command(): command() writes an AuditLog row (the office reads
 *                   it), may write OutboxEvent rows and keeps an IdempotencyReceipt with the answer — all three would carry the
 *                   book to the factory (base settle 5: no audit row, no outbox event, no search entry, no notification, no
 *                   export the office reads). The edit-conflict guard is kept here: a row changes only at the version read (409).
 *                   The writes that touch what the office DOES read (the agreement, "Deliver directly") go through command().
 */

export interface BookReader {
  readonly app: FastifyInstance
  readonly request: FastifyRequest
  readonly session: PortalSession
  readonly actor: Actor
  readonly tenantId: string
  readonly partyId: string
  readonly companyId: string
  /** The portal person (a PARTNER user of the party): every row's author. */
  readonly userId: string
  readonly locale: BookLocale
  /** The person's price grain: amounts, Payments, the money lines of the history. */
  readonly seesPrices: boolean
  /** N22: the contact details of the brand's customers (phone, e-mail, address, delivery). */
  readonly seesEndCustomers: boolean
  /** portal.brandCustomers.manage over the party. */
  readonly mayManage: boolean
  /** A read in the partner scope (the party's rows only). */
  scoped<T>(work: (client: FactoryClient) => Promise<T>): Promise<T>
  /** The words of the person's language. */
  say(words: BookWords): string
}

export function bookReader(app: FastifyInstance, request: FastifyRequest): BookReader {
  const session = portalSessionOf(request)
  const locale = partnerLocaleOf(session.person.locale)
  // Base settle 5: an office person previewing the portal never sees the brand's customers (the right is not previewed either).
  if (session.preview) throw new ForbiddenError(BOOK_WORDS.preview[locale])
  const actor = actorOf(requireContext(request))
  const scope = { companyId: session.company.id, partyId: session.partyId }
  return {
    app,
    request,
    session,
    actor,
    tenantId: session.tenantId,
    partyId: session.partyId,
    companyId: session.company.id,
    userId: session.userId,
    locale,
    seesPrices: heldGrains(actor).has('price'),
    seesEndCustomers: portalSeesPrivate(actor, scope), // a designer: what the Admin shares (`withShares`)
    mayManage: can(actor, PORTAL_BRAND_CUSTOMERS_MANAGE, scope),
    scoped: (work) => request.withClient(work),
    say: (words) => words[locale],
  }
}

/** A refusal in the book's words with its code (issue `refusal/<CODE>`, plan/S3-book-contract.md § 0): 400 by default, 409 for a state. */
export function refusal(reader: Pick<BookReader, 'say'>, code: BookRefusal, words: BookWords, status: 400 | 409 = 400): DomainError {
  const message = reader.say(words)
  return new DomainError(status === 409 ? 'conflict' : 'validation_failed', message, [{ path: `refusal/${code}`, message }])
}

/** Whether the brand accepted the agreement text in force. */
export async function agreementAccepted(reader: BookReader): Promise<boolean> {
  const row = await reader.scoped((client) => client.brandBookAgreement.findFirst({ where: { partyId: reader.partyId, textVersion: BOOK_AGREEMENT.textVersion }, select: { id: true } }))
  return row !== null
}

/** N22: the reader with what the brand's Admin shares with its designers (always, and with this one order); anyone else: as it is. */
export async function withShares(reader: BookReader, record?: PrivacyRecord): Promise<BookReader> {
  if (reader.seesEndCustomers) return reader
  const sees = await reader.scoped((client) => portalSees(client, reader, record))
  return { ...reader, seesEndCustomers: sees.endCustomer }
}

/** N22: who does not see the contact details writes none (403 in words). */
export function assertSeesEndCustomers(reader: BookReader): void {
  if (!reader.seesEndCustomers) throw new ForbiddenError(reader.say(PRIVACY_WORDS.endCustomerHidden))
}

/** The book reader once the brand accepted the agreement in force (else 403 with the issue `agreement`). */
export async function openBook(app: FastifyInstance, request: FastifyRequest): Promise<BookReader> {
  const reader = bookReader(app, request)
  if (!(await agreementAccepted(reader))) throw refusal(reader, 'BOOK_NOT_ACCEPTED', BOOK_WORDS.agreementNeeded, 409)
  return withShares(reader)
}

/** The reader who may keep the book (portal.brandCustomers.manage; the manifest checked it for a write route too). */
export function assertManages(reader: BookReader): void {
  if (!reader.mayManage) throw new ForbiddenError(reader.say(BOOK_WORDS.readsOnly))
}

/** The reader who sees prices (else 403 in words): Payments, amounts. */
export function assertSeesPrices(reader: BookReader): void {
  if (!reader.seesPrices) throw new ForbiddenError(reader.say(BOOK_WORDS.noPrices))
}


/** A customer of the brand, read in the partner scope (another brand's, or an unknown id, is not found). */
export interface CustomerHead {
  readonly id: string
  readonly name: string
  readonly kind: 'RIDER' | 'TEAM' | 'SHOP' | 'COMPANY'
  readonly archivedAt: Date | null
  readonly erasedAt: Date | null
  readonly version: number
}

export const CUSTOMER_HEAD = { id: true, name: true, kind: true, archivedAt: true, erasedAt: true, version: true } as const satisfies Prisma.BrandCustomerSelect

export async function customerOf(reader: BookReader, client: FactoryClient | Prisma.TransactionClient, customerId: string): Promise<CustomerHead> {
  const row = isUuid(customerId) ? await client.brandCustomer.findUnique({ where: { id: customerId }, select: CUSTOMER_HEAD }) : null
  if (!row) throw new NotFoundError(reader.say(BOOK_WORDS.notFound))
  return row
}

/** A customer that may still change: not erased (and, unless `archivedToo`, not in the archive). */
export function assertChangeable(reader: BookReader, customer: CustomerHead, archivedToo = false): void {
  if (customer.erasedAt) throw refusal(reader, 'ERASED', BOOK_WORDS.erased, 409)
  if (!archivedToo && customer.archivedAt) throw refusal(reader, 'ARCHIVED', BOOK_WORDS.archived, 409)
}

// ---- the write of the book ------------------------------------------------------------------------------------------------

/** A value of a history line, as the screen showed it. */
export type ChangeValue = string | number | null

export interface ChangeLine {
  /** The customer it is about (it must still exist when the line is written); null: the book as a whole. */
  readonly customerId: string | null
  readonly what: ChangeKey
  readonly before?: ChangeValue | undefined
  readonly after?: ChangeValue | undefined
  /** A line about money: shown only to the brand's people who see prices. */
  readonly money?: boolean | undefined
}

export interface BookTx {
  readonly tx: Prisma.TransactionClient
  /** The write's one instant (the app's clock). */
  readonly now: Date
  readonly reader: BookReader
  /** Writes one line of the brand's own history now, in this transaction (before a delete: the line needs its customer). */
  change(line: ChangeLine): Promise<void>
  /** Updates a versioned row only at the version read (else 409 with the version now, or 404 when it is gone). */
  bump(model: VersionedBookModel, id: string, expectedVersion: number, data: Record<string, unknown>): Promise<number>
}

/** The book's rows that carry a version (the edit-conflict guard). */
export type VersionedBookModel = 'BrandCustomer' | 'BrandCustomerContact' | 'BrandCustomerAddress' | 'BrandCustomerLink' | 'BrandCustomerOrder' | 'BrandCustomerPayment'

interface VersionedDelegate {
  findUnique(args: { where: { id: string }; select: { version: true } }): Promise<{ version: number } | null>
  updateMany(args: { where: { id: string; version: number }; data: Record<string, unknown> }): Promise<{ count: number }>
}

const delegateOf = (tx: Prisma.TransactionClient, model: VersionedBookModel): VersionedDelegate =>
  (tx as unknown as Record<string, VersionedDelegate>)[model.charAt(0).toLowerCase() + model.slice(1)]!

const json = (value: ChangeValue | undefined): Prisma.InputJsonValue | undefined => (value === undefined || value === null ? undefined : value)

/** The book's helpers on a transaction (a book write's own, or the transaction of a command() that also touches the office's rows). */
export function bookTools(tx: Prisma.TransactionClient, now: Date, reader: BookReader): BookTx {
  return {
    tx,
    now,
    reader,
    async change(line) {
      const before = json(line.before)
      const after = json(line.after)
      await tx.brandCustomerChange.create({
        data: {
          id: newId(),
          partyId: reader.partyId,
          customerId: line.customerId,
          what: line.what,
          ...(before === undefined ? {} : { before }),
          ...(after === undefined ? {} : { after }),
          isMoney: line.money === true,
          byId: reader.userId,
          at: now,
        },
        select: { id: true },
      })
    },
    async bump(model, id, expectedVersion, data) {
      const delegate = delegateOf(tx, model)
      const { count } = await delegate.updateMany({ where: { id, version: expectedVersion }, data: { ...data, version: expectedVersion + 1 } })
      if (count === 1) return expectedVersion + 1
      const current = await delegate.findUnique({ where: { id }, select: { version: true } })
      if (!current) throw new NotFoundError(reader.say(model === 'BrandCustomer' ? BOOK_WORDS.notFound : BOOK_WORDS.partNotFound))
      throw new StaleVersionError(model, id, current.version, expectedVersion)
    },
  }
}

/**
 * ONE write of the book in the partner scope (see the module's head): no AuditLog row, no OutboxEvent, no IdempotencyReceipt. The
 * database's guards (…_owr_book_prices_guards) have the last word; their refusal is a 409 (core/errors databaseRuleRefusal).
 */
export async function bookWrite<T>(reader: BookReader, work: (book: BookTx) => Promise<T>): Promise<T> {
  assertManages(reader)
  // It leaves no receipt: a request that only asks what was done never writes here (core/only-tell.ts).
  mayAct()
  const now = appClock(reader.app).now()
  return reader.scoped((client) => client.$transaction(async (tx) => work(bookTools(tx, now, reader)), { maxWait: 10_000, timeout: 15_000 }))
}

/**
 * A write of the book that also changes what the OFFICE reads — "Deliver directly" (OrderDeliverTo): through command() in the
 * partner scope, so the office's own row is audited like every factory write. Its audit row names ONLY the delivery copy (the
 * name and address the office reads anyway), never the book; the book's own line goes to the brand's history as always. No event.
 */
export async function deliveryWrite<T>(reader: BookReader, input: unknown, idempotencyKey: string | undefined, work: (book: BookTx, tools: CommandTools) => Promise<T>): Promise<T> {
  assertManages(reader)
  const { result } = await commandOn(reader.app, reader.request, { name: 'brandBook.deliverTo', idempotencyKey, input }, (tools) => work(bookTools(tools.tx, tools.now, reader), tools))
  return result
}

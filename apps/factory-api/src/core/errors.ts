import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod'
import { databaseHardLockWords, PERIOD_LOCK_ISSUES } from '@nexus/factory-domain/accounting/periods'
import { asSaid, saidAlways, said, inWords, BUSY_WORDS, DomainError, issuesInBoth, SAID_BY_CODE, wordsOfRefusal, type BothWords, type ErrorCode, type Issue } from '@nexus/factory-domain/core/errors'
import { saidToOutside } from '@nexus/factory-domain/core/said-to-outside'
// B-W2b-220 (PRD-167): a write that reached the database's lock of a released revision is a 409 in words.
import { databaseLockWords, LOCKED_ISSUE } from '@nexus/factory-domain/product/versions/lock'
// B-W2b-277 (W2b-5 schema wave 36/44): a move that reached the database's warehouse rules is a 409 in words.
import { databaseWarehouseRefusal } from '@nexus/factory-domain/inventory/warehouse/refusals'
// B-W2b-279 (W2b-5 schema wave 37/44): a contact or party write that reached the database's party rules is a 409 in words.
import { databasePartyRefusal } from '@nexus/factory-domain/parties/refusals'
// B-W2b-332: a draft line that a request to buy was converted into is not removed (the database keeps it): a 409 in words.
// B-W2b-367 (W2b-6 schema wave 48/57): a shipment write that reached the database's carrier rules is a 409 in words.
import { databaseLineRefusal } from '@nexus/factory-domain/sales/orders/line-refusals'
import { databaseCarrierRefusal } from '@nexus/factory-domain/shipping/carrier-refusals'
// B-W2b-370 (W2b-6 schema wave 50/57): a payment, refund, reminder or export write that reached the database's write-off, stop or
// handed-over rules is a 409 in words.
import { databaseBankRefusal } from '@nexus/factory-domain/payments/bank-refusals'
// B-W2b-373 (W2b-6 schema wave 52/57): a role write or a new holder that reached the database's archived-role rules is a 409 in
// words.
import { databaseRoleRefusal } from '@nexus/factory-domain/auth/roles/refusals'
// B-W2b-384 (W2b-6 schema wave 46/57's packing rules): a packing, shipment or carton write that reached them is a 409 in words.
import { databasePackingRefusal } from '@nexus/factory-domain/shipping/cartons/refusals'
import { askedLineRefusal } from '@nexus/factory-domain/purchasing/ask-to-buy/ask-to-buy'
// B-W2b-385: a notification preference, push device or view follow write that reached the database's rules is a 409 in words.
import { databaseNotificationRefusal } from '@nexus/factory-domain/notifications/preferences/refusals'
// B-W2b-388: the database's own refusal of a reminder (…_notify_depth_w2b_guards).
import { databaseReminderRefusal } from '@nexus/factory-domain/reminders/rules'
// B-W2b-376 (W2b-6 schema wave 54/57): a cost entry of a closed (or settled) work order, or a reversal of a close's entry, that
// reached the database's actual-cost rules is a 409 in words.
import { databaseActualCostRefusal } from '@nexus/factory-domain/costing/actuals-refusals'
// B-W2b-428: a KPI version or a fact that reached the metric layer's rules (…_insights_depth_w2b_guards) is a 409 in words.
import { databaseKpiRefusal } from '@nexus/factory-domain/insights/kpis/refusals'
// B-W2b-435: the owner digest's, the morning e-mail switch's and the alert routes' database rules.
import { databaseDigestRefusal } from '@nexus/factory-domain/insights-digest/refusals'
import type { ErrorBody } from '@nexus/factory-domain/core/contracts'
import { reportError } from '../observability/tracker'

/**
 * Error mapping (plan A1 §3.2): every failure leaves the API as `{ error: { code, message, requestId, issues? } }`
 * with a stable code (`@nexus/factory-domain/core/errors` ERROR_CODES) and the status below. A domain error keeps its
 * own message; anything else gets the fixed message of its code. A stack trace, SQL, a driver message or a Prisma
 * message never reaches the caller: an unexpected error is logged with its request id and answered `internal_error`.
 * A busy database (B-W2b-F2, `isBusyDatabaseError` below) is answered 503 `not_ready` "busy, try again" with Retry-After.
 */

export const STATUS_OF: Readonly<Record<ErrorCode, number>> = {
  bad_request: 400,
  validation_failed: 400,
  unauthenticated: 401,
  forbidden: 403,
  origin_not_allowed: 403,
  not_found: 404,
  route_not_found: 404,
  conflict: 409,
  invalid_state: 409,
  payload_too_large: 413,
  unsupported_media_type: 415,
  rate_limited: 429,
  not_ready: 503,
  internal_error: 500,
}

const MESSAGE_OF = Object.fromEntries(Object.entries(SAID_BY_CODE).map(([code, words]) => [code, words.en])) as Readonly<Record<ErrorCode, string>>

/** An error the API itself raises (as opposed to a rule in the domain), with a stable code. */
export class ApiError extends Error {
  override name = 'ApiError'
  constructor(
    readonly code: ErrorCode,
    message: string = MESSAGE_OF[code],
    /** What the page words itself: a path that names the case. */
    readonly issues?: readonly Issue[],
  ) {
    super(message)
  }
}

/** Fastify's own client errors, by code (body parsing, content type). Any other 4xx falls back to its status. */
const FASTIFY_CODES: Readonly<Record<string, ErrorCode>> = {
  FST_ERR_CTP_BODY_TOO_LARGE: 'payload_too_large',
  FST_ERR_CTP_INVALID_MEDIA_TYPE: 'unsupported_media_type',
  FST_ERR_CTP_INVALID_CONTENT_LENGTH: 'bad_request',
  FST_ERR_CTP_EMPTY_JSON_BODY: 'bad_request',
  FST_ERR_CTP_INVALID_JSON_BODY: 'bad_request',
}
const BY_STATUS: Readonly<Record<number, ErrorCode>> = {
  400: 'bad_request',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
  429: 'rate_limited',
}

export interface MappedError {
  readonly status: number
  readonly code: ErrorCode
  readonly message: string
  /** The message in both languages, where the refusal has it in both. */
  readonly words?: BothWords
  readonly issues?: readonly Issue[]
  /** True when the error was not expected: it is logged at error level. */
  readonly unexpected: boolean
  /** Seconds the caller waits before trying again (the Retry-After header). Only a busy database sets it. */
  readonly retryAfterSeconds?: number
  /** TH-0A Open 3: the database rule's own text, for the log only (never on the wire). Only a refusal by a rule sets it. */
  readonly guard?: string
}

/** B-W2b-F2: the answer to a busy database, in words, and how long the caller waits before trying again. */
export const BUSY_MESSAGE = BUSY_WORDS.en
export const BUSY_RETRY_AFTER_SECONDS = 3

/**
 * B-W2b-F2: Prisma's codes for a database that is busy right now, not for a wrong request. Under load a command's
 * interactive transaction waits for a pool connection longer than its maxWait, or outlives its timeout (P2028
 * "Transaction API error": unable to start in the given time, expired, already closed, not found); Prisma's own pool
 * times out (P2024); PostgreSQL ends a transaction in a deadlock or a serialization failure, which Prisma says to retry
 * (P2034); the server has no connection slot left (P2037, SQLSTATE 53300). Each is answered 503 `not_ready` with
 * Retry-After, never 500: nothing was written (the transaction rolled back), and the same request can be sent again.
 *
 * Two more ways the same thing reaches us. The time limit fires while one Prisma call is between two of its statements: the scoped
 * adapter refuses the next one (db-kit's TenantScopeError `rolled_back`), and Prisma passes it on as a request error of its own class
 * with that code (command.pg.vitest.test.ts forces it). And a raw statement (a row lock) that loses a deadlock or finds no connection
 * slot is a P2010 with PostgreSQL's own code, not a P2034 or P2037. The small inner lane (factory-db) has a time limit of its own: no
 * place in time is the adapter's `no_connection`, and a statement that took too long PostgreSQL's 57014 (P2010 raw, P2039 else).
 */
const BUSY_SCOPE_CODES: readonly string[] = ['rolled_back', 'no_connection']
const BUSY_PRISMA_CODES: ReadonlySet<string> = new Set(['P2024', 'P2028', 'P2034', 'P2037', ...BUSY_SCOPE_CODES])
/** The codes under which Prisma passes on PostgreSQL's own. */
const WITH_SQLSTATE: ReadonlySet<string> = new Set(['P2010', 'P2039'])
/** serialization_failure, deadlock_detected, too_many_connections, query_canceled (a time limit). */
const BUSY_SQLSTATES: ReadonlySet<string> = new Set(['40001', '40P01', '53300', '57014'])

/** A busy database: a Prisma request error (PrismaClientKnownRequestError, by name: the class is not exported here), or the adapter's own. */
export function isBusyDatabaseError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const { code, meta } = error as { code?: unknown; meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } } }
  if (error.name === 'TenantScopeError') return typeof code === 'string' && BUSY_SCOPE_CODES.includes(code)
  if (error.name !== 'PrismaClientKnownRequestError' || typeof code !== 'string') return false
  if (!WITH_SQLSTATE.has(code)) return BUSY_PRISMA_CODES.has(code)
  const sqlState = meta?.driverAdapterError?.cause?.originalCode
  return typeof sqlState === 'string' && BUSY_SQLSTATES.has(sqlState)
}

function validationIssues(error: unknown): Issue[] {
  if (!hasZodFastifySchemaValidationErrors(error)) return []
  const where = (error as { validationContext?: string }).validationContext
  return error.validation.map((issue) => ({
    path: [where, ...issue.instancePath.split('/').filter(Boolean)].filter(Boolean).join('/'),
    // A sentence of the house has both languages. What the checker wrote itself has one: the page says it in small words (factory-web lib/api/shape-sentence).
    ...asSaid(issue.message ?? 'Invalid value.'),
  }))
}

/**
 * B-W2a-F8: the database's own refusal of a write dated inside a HARD period lock (…_money_w2a_guards
 * factory_period_refuse_locked: check_violation 'period lock: …'), when a write reached it without its command's check:
 * a 409 in the words of the commands' check (issue `period/HARD_LOCKED`), never a 500. The last line of defence.
 */
function hardPeriodLockRefusal(error: unknown): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (cause?.originalCode !== '23514' || typeof cause.originalMessage !== 'string') return null
  const message = databaseHardLockWords(cause.originalMessage)
  return message ? { status: STATUS_OF.conflict, code: 'conflict', message, issues: [{ path: PERIOD_LOCK_ISSUES.hard, ...inWords('Dated inside a month closed for good.', 'Il giorno è in un mese chiuso per sempre.') }], unexpected: false } : null
}

/**
 * B-W2b-220 (PRD-167): the database's own refusal of a write to a released or obsolete revision (W1's …_product_guards
 * part guard and revision guard: restrict_violation 'product: revision … is RELEASED; …'), when a write reached it without
 * its command's check (a race, or a later path that forgot it): a 409 in the words of modules/product/versions (issue
 * `refusal/REVISION_LOCKED`), never a 500.
 */
function lockedRevisionRefusal(error: unknown): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if ((cause?.originalCode !== '23001' && cause?.originalCode !== '23514') || typeof cause.originalMessage !== 'string') return null
  const words = databaseLockWords(cause.originalMessage)
  return words ? { status: STATUS_OF.conflict, code: 'conflict', message: words.message, issues: [{ path: LOCKED_ISSUE, message: words.message }], unexpected: false } : null
}

/** An order line that the database keeps as it is (sales/orders/line-refusals): a 409 in both languages, never a 500. */
function orderLineRefusal(error: unknown): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (cause?.originalCode !== '23514' || typeof cause.originalMessage !== 'string') return null
  const refusal = databaseLineRefusal(cause.originalMessage)
  return refusal ? { status: STATUS_OF.conflict, code: 'conflict', ...inWords(refusal.words.en, refusal.words.it), issues: [{ path: refusal.path, message: refusal.words.en, words: refusal.words }], unexpected: false } : null
}

/**
 * B-W2b-277 (W2b-5 schema wave 36/44): the database's own refusal of a stock move by the warehouse rules (…_warehouse_depth_w2b_guards
 * StockMove_warehouse_check: check_violation 'inventory: location … is blocked', 'inventory: count … is counting this material',
 * 'inventory: stock move … enters or leaves a transit location without its transfer'), when a move reached it without its command's
 * check (W1's move routes): a 409 in words (factory-domain inventory/warehouse/refusals), never a 500.
 */
function warehouseRefusal(error: unknown): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (cause?.originalCode !== '23514' || typeof cause.originalMessage !== 'string') return null
  const words = databaseWarehouseRefusal(cause.originalMessage)
  return words ? { status: STATUS_OF.conflict, code: 'conflict', message: words.message, issues: [{ path: words.path, message: words.message }], unexpected: false } : null
}

/**
 * B-W2b-279 (W2b-5 schema wave 37/44): the database's own refusal of a contact or party write by the party rules
 * (…_sales_intake_w2b_guards: check_violation 'parties: contact … was erased', 'parties: party … rides for a team, so it is a
 * person', 'parties: party … has riders, so it stays an organisation'), when a write reached it without its command's check
 * (W1's contact and party routes, the importer, a supplier's profile change): a 409 in words (factory-domain
 * parties/refusals), never a 500.
 */
function partyRefusal(error: unknown): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (cause?.originalCode !== '23514' || typeof cause.originalMessage !== 'string') return null
  const words = databasePartyRefusal(cause.originalMessage)
  return words ? { status: STATUS_OF.conflict, code: 'conflict', message: words.message, issues: [{ path: words.path, message: words.message }], unexpected: false } : null
}

/**
 * B-W2b-367 (W2b-6 schema wave 48/57): the database's own refusal of a shipment write by the carrier rules (…_carriers_w2b_guards
 * Shipment_carriers_check: a carrier booked by hand, the customer's collection, the day's sheet), when a write reached it without
 * its command's check (W1's shipment, packing and label routes): a 409 in words (factory-domain shipping/carrier-refusals),
 * never a 500.
 */
function carrierRefusal(error: unknown): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (cause?.originalCode !== '23514' || typeof cause.originalMessage !== 'string') return null
  const words = databaseCarrierRefusal(cause.originalMessage)
  return words ? { status: STATUS_OF.conflict, code: 'conflict', message: words.message, issues: [{ path: words.path, message: words.message }], unexpected: false } : null
}

/**
 * B-W2b-370 (W2b-6 schema wave 50/57): the database's own refusal by the bank and bridge rules (…_bank_bridge_w2b_guards: a
 * small difference written off counts in a payment and an invoice, an allocation or payment with a standing write-off, a reminder
 * stopped, a document handed over twice), when a write reached it without its command's check (W1's payments, W2a's refunds,
 * reminders and exports): a 409 in words (factory-domain payments/bank-refusals), never a 500.
 */
function bankRefusal(error: unknown): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (cause?.originalCode !== '23514' || typeof cause.originalMessage !== 'string') return null
  const words = databaseBankRefusal(cause.originalMessage)
  return words ? { status: STATUS_OF.conflict, code: 'conflict', message: words.message, issues: [{ path: words.path, message: words.message }], unexpected: false } : null
}

/**
 * B-W2b-385 (W2b-6 schema wave 47/57's rules, …_notify_depth_w2b_guards): the database's own refusal of a notification
 * preference, a role default, a push device or a view follow (check_violation 'notifications: …' / 'views: …'), when a write
 * reached it without its command's check (a race: a device turned off from another tab): a 409 in words (factory-domain
 * notifications/preferences/refusals), never a 500.
 */
function notificationRefusal(error: unknown): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (cause?.originalCode !== '23514' || typeof cause.originalMessage !== 'string') return null
  const words = databaseNotificationRefusal(cause.originalMessage)
  return words ? { status: STATUS_OF.conflict, code: 'conflict', message: words.message, issues: [{ path: words.path, message: words.message }], unexpected: false } : null
}

/**
 * B-W2b-388 (W2b-6 schema wave 47/57's Reminder guard, …_notify_depth_w2b_guards): the database's own refusal of a reminder
 * (check_violation 'tasks: … reminder …'), when a write reached it without its command's check (a race: done from another
 * tab): a 409 in words (factory-domain reminders/rules), never a 500.
 */
function reminderRefusal(error: unknown): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (cause?.originalCode !== '23514' || typeof cause.originalMessage !== 'string') return null
  const words = databaseReminderRefusal(cause.originalMessage)
  return words ? { status: STATUS_OF.conflict, code: 'conflict', message: words.message, issues: [{ path: words.path, message: words.message }], unexpected: false } : null
}

/**
 * B-W2b-373 (W2b-6 schema wave 52/57): the database's own refusal by the archived-role rules (…_security_audit_w2b_guards: an
 * archived custom role changes no more until restored, and is given to nobody), when a write reached it without its command's
 * check (W0's role edit, role assignment and invitation routes, a worker's floor role): a 409 in words (factory-domain
 * auth/roles/refusals), never a 500.
 */
function roleRefusal(error: unknown): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (cause?.originalCode !== '23514' || typeof cause.originalMessage !== 'string') return null
  const words = databaseRoleRefusal(cause.originalMessage)
  return words ? { status: STATUS_OF.conflict, code: 'conflict', message: words.message, issues: [{ path: words.path, message: words.message }], unexpected: false } : null
}

/**
 * B-W2b-384 (W2b-6 schema wave 46/57, B-W2b-364's …_packing_w2b_guards): the database's own refusal by the packing rules (a
 * held shipment, carton contents that do not add up at PACKED, a serial of a line with contents in no carton, cartons whose
 * "n of N" is out of date, a parcel or line removed with its contents), when a write reached it without its command's check
 * (W1's packing and shipment routes, a race): a 409 in words (factory-domain shipping/cartons/refusals), never a 500.
 */
function packingRefusal(error: unknown): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (cause?.originalCode !== '23514' || typeof cause.originalMessage !== 'string') return null
  const words = databasePackingRefusal(cause.originalMessage)
  return words ? { status: STATUS_OF.conflict, code: 'conflict', message: words.message, issues: [{ path: words.path, message: words.message }], unexpected: false } : null
}

/**
 * B-W2b-376 (W2b-6 schema wave 54/57): the database's own refusal by the actual-cost rules (…_cost_actuals_w2b_guards: a CLOSED or
 * settled work order takes no cost entry but a reversal; a close's entry is reversed only by undoing the close), when a write
 * reached it without its command's check (the cost ledger's catch-up and reversal routes, the standard's freeze): a 409 in words
 * (factory-domain costing/actuals-refusals), never a 500.
 */
function actualCostRefusal(error: unknown): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (cause?.originalCode !== '23514' || typeof cause.originalMessage !== 'string') return null
  const words = databaseActualCostRefusal(cause.originalMessage)
  return words ? { status: STATUS_OF.conflict, code: 'conflict', message: words.message, issues: [{ path: words.path, message: words.message }], unexpected: false } : null
}

/**
 * B-W2b-428 (B-W2b-381's …_insights_depth_w2b_guards): the database's own refusal by the metric layer's rules (a version in force
 * edited, a past version changed or deleted, a state skipped, a use of a KPI not in force, an owner role archived, a fact of a
 * day that has not begun), when a write reached it without its command's check (two people at once): a 409 in words
 * (factory-domain insights/kpis/refusals), never a 500.
 */
function kpiRefusal(error: unknown): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (cause?.originalCode !== '23514' || typeof cause.originalMessage !== 'string') return null
  const words = databaseKpiRefusal(cause.originalMessage)
  return words ? { status: STATUS_OF.conflict, code: 'conflict', message: words.message, issues: [{ path: words.path, message: words.message }], unexpected: false } : null
}

// B-W2b-309 (SAL-306) ----------------------------------------------------------------------------------------------------
/**
 * The database's own refusal to issue or hold a customer's own lot for another customer's work (…_sales_orders_depth_w2b_guards
 * StockMove_customer_owned, Reservation_customer_owned: check_violation 'inventory: lot … is a customer's own material; it is
 * issued only … / held only …'), when an issue or a reservation reached it (W1's routes, the floor): a 409 in words, never a 500.
 */
function customerOwnedRefusal(error: unknown): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (cause?.originalCode !== '23514' || typeof cause.originalMessage !== 'string') return null
  const issued = /customer's own material; it is issued only/.test(cause.originalMessage)
  const held = /customer's own material; it is held only/.test(cause.originalMessage)
  if (!issued && !held) return null
  const message = issued
    ? said("This lot is a customer's own material: it is issued only to a work order whose every cell makes that customer's orders.", 'Questo lotto è materiale di un cliente: si preleva solo per un ordine di lavoro che fa solo i suoi ordini.')
    : said("This lot is a customer's own material: it is held only for that customer's order lines, or for a work order made only for them.", 'Questo lotto è materiale di un cliente: si tiene solo per le righe dei suoi ordini, o per un ordine di lavoro fatto solo per loro.')
  return { status: STATUS_OF.conflict, code: 'conflict', message, issues: [{ path: 'body/lotId', message }], unexpected: false }
}

// B-W2b-409 (LOG-088, LOG-089, LOG-095, LOG-097) ----------------------------------------------------------------------------
/**
 * The database's own refusal of an export declaration, a company's EORI or a broker's pack link (…_delivery_customs_w2b_guards:
 * check_violation 'customs: …', and 'links: …' for a BROKER_PACK link), when a write reached it past its command's checks (a
 * race: two people on one declaration, the switch turned off meanwhile): a 409 in the database's words (issue
 * `refusal/CUSTOMS`), never a 500.
 */
function customsRefusal(error: unknown): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (cause?.originalCode !== '23514' || typeof cause.originalMessage !== 'string') return null
  const text = cause.originalMessage
  const customs = /^customs: /.test(text)
  const brokerLink = /^links: (?:the broker pack is switched off|BROKER_PACK link|customs declaration .* broker's pack|a BROKER_PACK link)/.test(text)
  if (!customs && !brokerLink) return null
  const words = text.replace(/^(?:customs|links): /, '')
  const message = `${words.charAt(0).toUpperCase()}${words.slice(1)}.`
  const both = { message, words: { en: message, it: DATABASE_RULE_IT } }
  return { status: STATUS_OF.conflict, code: 'conflict', ...both, issues: [{ path: 'refusal/CUSTOMS', ...both }], unexpected: false }
}

// B-W2b-435 ------------------------------------------------------------------------------------------------------------------
/**
 * The database's own refusal of a morning e-mail, a company's switch or an alert route (…_insights_depth_w2b_guards: check_violation
 * 'digest: …', 'insights: …', 'alerts: route …'), when a write reached it without its command's check (the switch turned off
 * between the read and the send, a role archived meanwhile): a 409 in words (factory-domain insights-digest/refusals), never a 500.
 */
function digestRefusal(error: unknown): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (cause?.originalCode !== '23514' || typeof cause.originalMessage !== 'string') return null
  const words = databaseDigestRefusal(cause.originalMessage)
  return words ? { status: STATUS_OF.conflict, code: 'conflict', message: words.message, issues: [{ path: words.path, message: words.message }], unexpected: false } : null
}

// TH-0A Open 3 (threads plan, follow-up of #1527) ---------------------------------------------------------------------------
/**
 * Every rule the database keeps (a guard trigger) refuses in one form: `RAISE EXCEPTION '<area>: <what is true>' USING ERRCODE =
 * 'check_violation'` (or `restrict_violation`), e.g. `threads: message <id> has neither text nor attachments`. The refusals above
 * turn some of them into chosen words; any other one, when a write reached it past its command's own check (a race, a path that
 * forgot it, a clock ahead of the database's), was a 500 for every audience (TH-0A found it through a portal command). It is a
 * 409 `conflict` in the rule's own words (issue `refusal/DATABASE_RULE`), for every audience: the area taken off, every record id
 * taken out (an id is no word a person can use, and it could name another customer's record), the first letter a capital.
 * Toward a customer (a portal or link session) every rule's refusal is one neutral sentence (§0 the brand wall, lead 11-17: a
 * rule's text can carry another record's number or code, e.g. 'transfer %', 'lot %', so no rule text ever reaches a customer); the
 * office keeps the words, and the log keeps the rule's own text. A PostgreSQL CHECK constraint's own
 * message ('new row for relation … violates check constraint …'), any other SQLSTATE and an unknown error stay a logged 500.
 */
export const DATABASE_RULE_ISSUE = 'refusal/DATABASE_RULE'
const DATABASE_RULE_IT = 'Una regola dei dati non lo permette: ricarica la pagina, controlla e riprova.'
export const DATABASE_RULE_NEUTRAL = saidAlways('This cannot be saved as it is.', 'Così non si può salvare.')
const RULE_FORM = /^([a-z][a-z0-9 -]{0,59}): (\S[\s\S]*)$/
const RULE_CODES: ReadonlySet<string> = new Set(['23514', '23001'])
const RECORD_ID = /:?\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi
const CUSTOMER_AUDIENCES: ReadonlySet<string> = new Set(['partner', 'link'])

/** A rule's text in words (null: not a rule's refusal): the area off, every record id out, tidy spaces, a capital and a full stop. */
export function databaseRuleWords(original: string): string | null {
  const form = RULE_FORM.exec(original.trim())
  if (!form) return null
  const words = form[2]!
    .replace(RECORD_ID, '')
    .replace(/\(\s*[,;]?\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:)])/g, '$1')
    .replace(/\(\s+/g, '(')
    .replace(/[,;:\s]+$/, '')
    .replace(/\.+$/, '')
    .trim()
  if (words === '') return null
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}.`
}

function databaseRuleRefusal(error: unknown, audience: string | undefined): MappedError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (typeof cause?.originalCode !== 'string' || !RULE_CODES.has(cause.originalCode) || typeof cause.originalMessage !== 'string') return null
  const words = databaseRuleWords(cause.originalMessage)
  if (!words) return null
  if (audience !== undefined && CUSTOMER_AUDIENCES.has(audience)) return { status: STATUS_OF.conflict, code: 'conflict', message: DATABASE_RULE_NEUTRAL, issues: [{ path: DATABASE_RULE_ISSUE, message: DATABASE_RULE_NEUTRAL }], unexpected: false, guard: cause.originalMessage }
  // The database speaks English only: an Italian reader hears that a rule says no, and what to do.
  const both = { message: words, words: { en: words, it: DATABASE_RULE_IT } }
  return { status: STATUS_OF.conflict, code: 'conflict', ...both, issues: [{ path: DATABASE_RULE_ISSUE, ...both }], unexpected: false, guard: cause.originalMessage }
}
// ---- end TH-0A Open 3

/**
 * What an error becomes on the wire. Pure, so the mapping is tested without a server. `audience` (the request's, when it had a
 * context) only chooses the words of a database rule's refusal toward a customer (TH-0A Open 3).
 */
export function mapError(error: unknown, audience?: string): MappedError {
  if (error instanceof DomainError) {
    const issues = error.issues && error.issues.length > 0 ? { issues: error.issues } : {}
    return { status: STATUS_OF[error.code], code: error.code, message: error.message, ...(error.words ? { words: error.words } : {}), ...issues, unexpected: false }
  }
  if (error instanceof ApiError) {
    return { status: STATUS_OF[error.code], code: error.code, message: error.message, ...(error.issues ? { issues: error.issues } : {}), unexpected: error.code === 'internal_error' }
  }
  const closedMonth = hardPeriodLockRefusal(error)
  if (closedMonth) return closedMonth
  const party = partyRefusal(error)
  if (party) return party
  const lockedRevision = lockedRevisionRefusal(error)
  if (lockedRevision) return lockedRevision
  const warehouse = warehouseRefusal(error)
  if (warehouse) return warehouse
  // B-W2b-367
  const orderLine = orderLineRefusal(error)
  if (orderLine) return orderLine
  const carrier = carrierRefusal(error)
  if (carrier) return carrier
  // B-W2b-370
  const bank = bankRefusal(error)
  if (bank) return bank
  // B-W2b-373
  const role = roleRefusal(error)
  if (role) return role
  // B-W2b-384
  const packing = packingRefusal(error)
  if (packing) return packing
  // B-W2b-309
  const owned = customerOwnedRefusal(error)
  if (owned) return owned
  // B-W2b-385
  const notification = notificationRefusal(error)
  if (notification) return notification
  // B-W2b-388
  const reminder = reminderRefusal(error)
  if (reminder) return reminder
  // B-W2b-376
  const actualCost = actualCostRefusal(error)
  if (actualCost) return actualCost
  // B-W2b-428
  const kpi = kpiRefusal(error)
  if (kpi) return kpi
  // B-W2b-409
  const customs = customsRefusal(error)
  if (customs) return customs
  // B-W2b-435
  const digest = digestRefusal(error)
  if (digest) return digest
  // B-W2b-332
  const askedLine = askedLineRefusal(error)
  if (askedLine) return { status: STATUS_OF.conflict, code: 'conflict', message: askedLine.message, issues: [askedLine], unexpected: false }
  // TH-0A Open 3: any other rule of the database, after every chosen refusal above.
  const rule = databaseRuleRefusal(error, audience)
  if (rule) return rule
  if (isBusyDatabaseError(error)) {
    return { status: STATUS_OF.not_ready, code: 'not_ready', message: BUSY_MESSAGE, unexpected: false, retryAfterSeconds: BUSY_RETRY_AFTER_SECONDS }
  }
  if (hasZodFastifySchemaValidationErrors(error)) {
    const code: ErrorCode = 'validation_failed'
    return { status: STATUS_OF[code], code, message: MESSAGE_OF[code], issues: validationIssues(error), unexpected: false }
  }
  const fastify = error as Partial<FastifyError> | null
  const status = typeof fastify?.statusCode === 'number' ? fastify.statusCode : 500
  if (status >= 400 && status < 500) {
    const code = (fastify?.code && FASTIFY_CODES[fastify.code]) || BY_STATUS[status] || 'bad_request'
    return { status: STATUS_OF[code], code, message: MESSAGE_OF[code], unexpected: false }
  }
  return { status: 500, code: 'internal_error', message: MESSAGE_OF.internal_error, unexpected: true }
}

export function errorBodyFor(code: ErrorCode, requestId: string, message: string = MESSAGE_OF[code], issues?: readonly Issue[], words?: BothWords): ErrorBody {
  const both = wordsOfRefusal(message, words, issues)
  return { error: { code, message, ...(both ? { words: both } : {}), requestId, ...(issues && issues.length > 0 ? { issues: issuesInBoth(issues) } : {}) } }
}

/** Is it a customer, a supplier or the holder of a link who reads this answer? Before a sign-in the route says it. */
export function readOutside(request: FastifyRequest): boolean {
  const { audience } = contextFields(request)
  if (audience !== undefined) return CUSTOMER_AUDIENCES.has(audience)
  const audiences = request.routeOptions?.config?.manifest?.audiences
  if (Array.isArray(audiences)) return audiences.length > 0 && audiences.every((one: string) => CUSTOMER_AUDIENCES.has(one))
  return /^\/(portal|l|link|public|privacy\/public|shipping\/link|tracking)\//.test(request.routeOptions?.url ?? '')
}

/** The answer with "voi" where a sentence of the common ground says "tu" (factory-domain core/said-to-outside). */
export function answerToOutside(body: ErrorBody): ErrorBody {
  const voi = <T extends { readonly words?: BothWords | undefined }>(one: T): T => (one.words ? { ...one, words: { ...one.words, it: saidToOutside(one.words.it) } } : one)
  return { error: { ...voi(body.error), ...(body.error.issues ? { issues: body.error.issues.map(voi) } : {}) } }
}

const answerFor = (request: FastifyRequest, body: ErrorBody): ErrorBody => (readOutside(request) ? answerToOutside(body) : body)

/** Sends an error answer for a code (used by hooks that answer before a route runs). */
export function sendError(reply: FastifyReply, code: ErrorCode, message: string = MESSAGE_OF[code]): FastifyReply {
  return reply.code(STATUS_OF[code]).type('application/json; charset=utf-8').send(answerFor(reply.request, errorBodyFor(code, String(reply.request.id), message)))
}

/** The audience and tenant of a request that had a context (an error report keeps no person). */
function contextFields(request: FastifyRequest): { audience?: string; tenantId?: string } {
  const context = (request as { factoryContext?: { audience: string; tenantId?: string } }).factoryContext
  if (!context) return {}
  return { audience: context.audience, ...(context.tenantId ? { tenantId: context.tenantId } : {}) }
}

/** Installs the error handler and the not-found handler on the root instance. */
export function installErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((error: unknown, request: FastifyRequest, reply: FastifyReply) => {
    const mapped = mapError(error, contextFields(request).audience)
    if (mapped.unexpected) {
      request.log.error({ err: error }, 'request failed')
      // B-W2a-42 (PLT-218): the redacted report; route pattern, never the URL.
      reportError(error, { route: request.routeOptions?.url ?? null, method: request.method, statusCode: mapped.status, requestId: String(request.id), ...contextFields(request) })
    } else if (mapped.retryAfterSeconds !== undefined) {
      // B-W2b-F2: a busy database is not a bug, but the operator must see it (with the error, never on the wire).
      request.log.warn({ err: error, code: mapped.code, status: mapped.status }, 'database busy')
      void reply.header('retry-after', String(mapped.retryAfterSeconds))
    } else if (mapped.guard !== undefined) {
      // TH-0A Open 3: a write reached a rule of the database past its command's check; the operator sees the rule's own text.
      request.log.warn({ code: mapped.code, status: mapped.status, guard: mapped.guard }, 'database rule refused a write')
    } else {
      request.log.info({ code: mapped.code, status: mapped.status }, 'request refused')
    }
    void reply
      .code(mapped.status)
      .type('application/json; charset=utf-8')
      .send(answerFor(request, errorBodyFor(mapped.code, String(request.id), mapped.message, mapped.issues, mapped.words)))
  })
  app.setNotFoundHandler((_request, reply) => {
    void sendError(reply, 'route_not_found')
  })
}

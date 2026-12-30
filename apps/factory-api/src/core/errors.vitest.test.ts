import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import { TenantScopeError } from '@nexus/db-kit'
import { BUSY_WORDS, ConflictError, DomainError, ERROR_CODES, ForbiddenError, InvalidStateError, NotFoundError, said, SAID_BY_CODE, UnauthenticatedError, ValidationError } from '@nexus/factory-domain/core/errors'
import { ApiError, BUSY_MESSAGE, BUSY_RETRY_AFTER_SECONDS, DATABASE_RULE_ISSUE, DATABASE_RULE_NEUTRAL, databaseRuleWords, errorBodyFor, installErrorHandling, mapError, STATUS_OF } from './errors'

const fastifyError = (code: string, statusCode: number, message = 'fastify said something') =>
  Object.assign(new Error(message), { code, statusCode })

/** A PrismaClientKnownRequestError as Prisma 7's client throws it (name, code, meta; the class is not exported here). */
const prismaError = (code: string, message: string, meta: Record<string, unknown> = {}) =>
  Object.assign(new Error(message), { name: 'PrismaClientKnownRequestError', code, meta, clientVersion: '7.10.0' })

/** B-W2b-F2: what Prisma 7 says when the database is busy (messages as its runtime writes them). */
const BUSY_ERRORS = {
  'P2028 unable to start (no pool connection within maxWait)': prismaError('P2028', 'Transaction API error: Unable to start a transaction in the given time.'),
  'P2028 expired (the transaction outlived its timeout)': prismaError(
    'P2028',
    'Transaction API error: A query cannot be executed on an expired transaction. The timeout for this transaction was 10000 ms, however 10050 ms passed since the start of the transaction.',
    { operation: 'query', timeout: 10_000, timeTaken: 10_050 },
  ),
  'P2028 already closed': prismaError('P2028', 'Transaction API error: Transaction already closed: A commit cannot be executed on a transaction that was rolled back.'),
  'P2028 not found': prismaError('P2028', 'Transaction API error: Transaction not found. Transaction ID is invalid, refers to an old closed transaction.'),
  'P2024 pool timeout': prismaError('P2024', 'Timed out fetching a new connection from the connection pool.'),
  'P2034 deadlock or serialization failure': prismaError('P2034', 'Transaction failed due to a write conflict or a deadlock. Please retry your transaction'),
  'P2037 no connection slot left on the server': prismaError('P2037', 'Too many database connections opened: sorry, too many clients already'),
  'P2010 a raw row lock that lost a deadlock': prismaError('P2010', 'Raw query failed. Code: `40P01`. Message: `deadlock detected`', { driverAdapterError: { cause: { originalCode: '40P01' } } }),
  'the time limit fired between two statements of one call, as Prisma passes it on': prismaError('rolled_back', 'This transaction already ended (it was rolled back); no statement may run on it.'),
  'the same, from the adapter itself': new TenantScopeError('rolled_back', 'This transaction already ended (it was rolled back); no statement may run on it.'),
} as const

/**
 * TH-0A Open 3: a rule of the database that no chosen refusal claims is no longer a 500: it is the generic 409 in the rule's own
 * words (refusal/DATABASE_RULE), never the chosen refusal's issue.
 */
function expectOtherRule(error: unknown): void {
  const mapped = mapError(error)
  expect(mapped).toMatchObject({ status: 409, code: 'conflict', unexpected: false })
  expect(mapped.issues?.map((issue) => issue.path)).toEqual([DATABASE_RULE_ISSUE])
}

describe('mapError()', () => {
  it('has a status for every stable code', () => {
    for (const code of ERROR_CODES) expect(STATUS_OF[code], code).toBeGreaterThanOrEqual(400)
  })

  it('keeps a domain error code, status and message', () => {
    expect(mapError(new NotFoundError('Quote Q-7 does not exist.'))).toEqual({
      status: 404,
      code: 'not_found',
      message: 'Quote Q-7 does not exist.',
      unexpected: false,
    })
    expect(mapError(new ForbiddenError()).status).toBe(403)
    expect(mapError(new UnauthenticatedError()).status).toBe(401)
    expect(mapError(new ValidationError('Bad lines.', [{ path: 'body/lines/0/qty', message: 'Must be above zero.' }]))).toEqual({
      status: 400,
      code: 'validation_failed',
      message: 'Bad lines.',
      issues: [{ path: 'body/lines/0/qty', message: 'Must be above zero.' }],
      unexpected: false,
    })
  })

  it('maps Fastify client errors to fixed messages, never theirs', () => {
    expect(mapError(fastifyError('FST_ERR_CTP_BODY_TOO_LARGE', 413))).toMatchObject({ status: 413, code: 'payload_too_large' })
    expect(mapError(fastifyError('FST_ERR_CTP_INVALID_MEDIA_TYPE', 415))).toMatchObject({ status: 415, code: 'unsupported_media_type' })
    expect(mapError(fastifyError('FST_ERR_CTP_EMPTY_JSON_BODY', 400))).toMatchObject({ code: 'bad_request' })
    expect(mapError(fastifyError('SOMETHING_ELSE', 429)).code).toBe('rate_limited')
    expect(mapError(fastifyError('SOMETHING_ELSE', 418)).code).toBe('bad_request')
    expect(mapError(fastifyError('FST_ERR_CTP_BODY_TOO_LARGE', 413)).message).not.toContain('fastify said')
  })

  it('turns anything else into internal_error, flagged unexpected', () => {
    const sql = new Error('duplicate key value violates unique constraint "Company_pkey" DETAIL: Key (id)=(…)')
    expect(mapError(sql)).toEqual({
      status: 500,
      code: 'internal_error',
      message: 'Something went wrong. The error was logged.',
      unexpected: true,
    })
    expect(mapError('a thrown string').code).toBe('internal_error')
    expect(mapError(null).code).toBe('internal_error')
    expect(mapError(fastifyError('FST_ERR_RESPONSE_SERIALIZATION', 500)).unexpected).toBe(true)
    expect(mapError(new ApiError('internal_error', 'The database is not configured.')).unexpected).toBe(true)
  })

  it.each(Object.entries(BUSY_ERRORS))('answers a busy database (%s) 503 "busy, try again", never 500', (_, error) => {
    expect(mapError(error)).toEqual({
      status: 503,
      code: 'not_ready',
      message: 'The factory is busy. Try again in a moment.',
      unexpected: false,
      retryAfterSeconds: BUSY_RETRY_AFTER_SECONDS,
    })
  })

  it('keeps every other Prisma error, and a busy code on anything but a Prisma error, a logged 500', () => {
    for (const error of [
      prismaError('P2002', 'Unique constraint failed on the fields: (`code`)'),
      prismaError('P2025', 'An operation failed because it depends on one or more records that were required but not found.'),
      prismaError('P2010', 'Raw query failed. Code: `42601`.'),
      prismaError('scope_closed', 'This transaction already ended; no statement may run on it.'),
      new TenantScopeError('scope_closed', 'This transaction already ended; no statement may run on it.'),
      Object.assign(new Error('not Prisma'), { code: 'rolled_back' }),
      Object.assign(new Error('not Prisma'), { code: 'P2028' }),
      { name: 'PrismaClientKnownRequestError', code: 'P2028', message: 'not an Error' },
      new Error('Transaction API error: Unable to start a transaction in the given time.'),
    ]) {
      expect(mapError(error), String((error as { code?: string }).code)).toEqual({ status: 500, code: 'internal_error', message: 'Something went wrong. The error was logged.', unexpected: true })
    }
  })

  it("B-W2b-277: answers the database's warehouse refusal of a move as a 409 in words, never a 500", () => {
    const refusal = prismaError('P2010', 'Raw query failed.', {
      driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'inventory: location A1-DMG-01 is blocked (DAMAGE); it takes no move in or out until it is unblocked (stock move x)' } },
    })
    expect(mapError(refusal)).toEqual({
      status: 409,
      code: 'conflict',
      message: 'Location A1-DMG-01 is blocked (damage): nothing moves in or out of it until it is unblocked.',
      issues: [{ path: 'warehouse/LOCATION_BLOCKED', message: 'Location A1-DMG-01 is blocked (damage): nothing moves in or out of it until it is unblocked.' }],
      unexpected: false,
    })
    const other = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'inventory: stock move x takes 2 from location y, which holds 1 of it' } } })
    expectOtherRule(other)
  })

  it("B-W2b-367: answers the database's carrier refusal of a shipment write as a 409 in words, never a 500", () => {
    const refusal = prismaError('P2010', 'Raw query failed.', {
      driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'carriers: shipment x records who collected it, the plate and the signature only when the customer collects (RECIPIENT)' } },
    })
    const words = "This shipment records the customer's collection (who collected it, the plate, the signature): it stays a collection by the customer."
    expect(mapError(refusal)).toEqual({ status: 409, code: 'conflict', message: words, issues: [{ path: 'shipping/CUSTOMER_COLLECTED', message: words }], unexpected: false })
    const other = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'carriers: pickup request x cannot move from FAILED to CONFIRMED' } } })
    expectOtherRule(other)
  })

  it("B-W2b-409: answers the database's customs refusals (a declaration, an EORI, a broker's pack link) as a 409 in words, never a 500", () => {
    const refusal = prismaError('P2010', 'Raw query failed.', {
      driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'customs: the MRN and the invoice of customs declaration x are set once' } },
    })
    const words = 'The MRN and the invoice of customs declaration x are set once.'
    const both = { en: words, it: 'Una regola dei dati non lo permette: ricarica la pagina, controlla e riprova.' }
    expect(mapError(refusal)).toEqual({ status: 409, code: 'conflict', message: words, words: both, issues: [{ path: 'refusal/CUSTOMS', message: words, words: both }], unexpected: false })
    const link = prismaError('P2010', 'Raw query failed.', {
      driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'links: the broker pack is switched off at the site of customs declaration x (shipping settings); no BROKER_PACK link is made' } },
    })
    expect(mapError(link)).toMatchObject({ status: 409, issues: [{ path: 'refusal/CUSTOMS' }] })
    const other = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'links: the files of link x never change' } } })
    expectOtherRule(other)
  })

  it("B-W2b-385: answers the database's notification refusals (a device turned off meanwhile, a view only its owner sees) as a 409 in words, never a 500", () => {
    const refusal = prismaError('P2010', 'Raw query failed.', {
      driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'notifications: push subscription x was turned off at 2026-11-13 09:00:00+00; it changes no more (only its sealed keys go)' } },
    })
    const words = 'This device’s push was turned off meanwhile: turn push on again on the device.'
    expect(mapError(refusal)).toEqual({ status: 409, code: 'conflict', message: words, issues: [{ path: 'push/TURNED_OFF', message: words }], unexpected: false })
    const view = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: "views: view x is its owner's alone; only its owner follows it" } } })
    expect(mapError(view)).toMatchObject({ status: 409, code: 'conflict', issues: [{ path: 'views/ONLY_ME' }] })
    const other = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'notifications: TRUNCATE on "PushSubscription" is refused' } } })
    expectOtherRule(other)
  })

  it("B-W2b-435: answers the database's morning e-mail and alert route refusals (a switch turned off meanwhile, a route wider than its rule) as a 409 in words, never a 500", () => {
    const off = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: "digest: digest x goes out only while its company's morning e-mail is switched on" } } })
    const words = "The morning e-mail goes out only while it is on and its company's morning e-mail is switched on."
    expect(mapError(off)).toEqual({ status: 409, code: 'conflict', message: words, issues: [{ path: 'digest/MAIL_OFF', message: words }], unexpected: false })
    const wider = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: "alerts: route x never widens its rule's place: the rule looks at company y, the site is of another" } } })
    expect(mapError(wider)).toMatchObject({ status: 409, code: 'conflict', issues: [{ path: 'route/WIDER' }] })
    const truncate = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'insights: TRUNCATE on "InsightsSettings" is refused' } } })
    expectOtherRule(truncate)
  })

  it("B-W2b-388: answers the database's reminder refusals (done from another tab, a message of another record) as a 409 in words, never a 500", () => {
    const done = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'tasks: reminder x is done; it changes no more (Undo clears done first)' } } })
    expect(mapError(done)).toEqual({ status: 409, code: 'conflict', message: 'This reminder is done: undo it first.', issues: [{ path: 'reminder/DONE', message: 'This reminder is done: undo it first.' }], unexpected: false })
    const message = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'tasks: the message of reminder x is of the thread of its record (PO-1), not of Quote' } } })
    expect(mapError(message)).toMatchObject({ status: 409, issues: [{ path: 'body/messageId' }] })
    const truncate = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'tasks: TRUNCATE on "Reminder" is refused' } } })
    expectOtherRule(truncate)
  })

  it("B-W2b-370: answers the database's write-off, reminder stop and handed-over refusals as a 409 in words, never a 500", () => {
    const refusal = prismaError('P2010', 'Raw query failed.', {
      driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'payments: payment x has a write-off still standing; reverse the write-off before the payment is voided' } },
    })
    const words = 'A small difference of this payment was written off: reverse the write-off first, then void the payment.'
    expect(mapError(refusal)).toEqual({ status: 409, code: 'conflict', message: words, issues: [{ path: 'payments/WRITE_OFF_STANDING', message: words }], unexpected: false })
    const stopped = prismaError('P2010', 'Raw query failed.', {
      driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'receivables: reminder x covers invoice y, whose reminders are stopped (DISPUTE); it is not approved or sent while the stop holds' } },
    })
    expect(mapError(stopped)).toMatchObject({ status: 409, code: 'conflict', issues: [{ path: 'receivables/REMINDER_STOPPED' }] })
    const other = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'bank: statement x is what the bank said; it never changes' } } })
    expectOtherRule(other)
  })

  it("B-W2b-376: answers the database's closed-work-order refusals as a 409 in words, never a 500", () => {
    const closed = prismaError('P2010', 'Raw query failed.', {
      driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'cost: work order w is CLOSED; it takes no cost entry but a reversal (entry e, LABOUR): reopen it first' } },
    })
    const words = 'This work order is closed: it takes no cost entry but a reversal. Reopen it first.'
    expect(mapError(closed)).toEqual({ status: 409, code: 'conflict', message: words, issues: [{ path: 'costing/WORK_ORDER_CLOSED', message: words }], unexpected: false })
    const stands = prismaError('P2010', 'Raw query failed.', {
      driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'cost: VARIANCE entry e belongs to close c, which stands; it is reversed only once the close is undone (MES-013)' } },
    })
    expect(mapError(stands)).toMatchObject({ status: 409, code: 'conflict', issues: [{ path: 'costing/CLOSE_STANDS' }] })
    const other = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'cost: close c is judged against the company close tolerance in force (5 %), not 10 %' } } })
    expectOtherRule(other)
  })

  it("B-W2b-373: answers the database's archived-role refusals as a 409 in words, never a 500", () => {
    const refusal = prismaError('P2010', 'Raw query failed.', {
      driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'roles: role x is archived: it is given to nobody (assignment y)' } },
    })
    const words = 'This role is archived: it is given to nobody. Pick another role, or restore it first.'
    expect(mapError(refusal)).toEqual({ status: 409, code: 'conflict', message: words, issues: [{ path: 'roles/ROLE_ARCHIVED', message: words }], unexpected: false })
    const frozen = prismaError('P2010', 'Raw query failed.', {
      driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'roles: role x is archived: it changes no more (restore it first)' } },
    })
    expect(mapError(frozen)).toMatchObject({ status: 409, code: 'conflict', issues: [{ path: 'roles/ROLE_ARCHIVED' }] })
    const other = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'roles: role x is still held: end its assignments first, then archive it' } } })
    expectOtherRule(other)
  })

  it("B-W2b-384: answers the database's packing refusals as a 409 in words, never a 500 (W1's pack route with a serial in no carton)", () => {
    const loose = prismaError('P2010', 'Raw query failed.', {
      driverAdapterError: {
        cause: { originalCode: '23514', originalMessage: "packing: shipment x is PACKED with each serial in a carton that holds its line (1 serial(s) of a line with carton contents in no carton, 0 carton(s) holding more serials of a line than its contents, 0 serial(s) outside their line's parcel)" },
      },
    })
    const words = "Each serial lies in the carton of its line: 1 serial(s) are in no carton, 0 carton(s) hold more serials of a line than its garments there, 0 serial(s) lie outside their line's parcel. Scan those serials into their carton."
    expect(mapError(loose)).toEqual({ status: 409, code: 'conflict', message: words, issues: [{ path: 'packing/SERIALS_NOT_IN_CARTONS', message: words }], unexpected: false })
    const held = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'packing: shipment x is on hold (BALANCE_UNPAID); it is not packed until the hold is released' } } })
    expect(mapError(held)).toMatchObject({ status: 409, message: 'This shipment is on hold (the balance is not paid): it is not packed until the hold is released.', issues: [{ path: 'packing/ON_HOLD' }] })
    // Any other packing rule is a 409 in fixed words: the database's own text never reaches the caller.
    const other = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'packing: cut-off x is a time of day HH:MM (24 hours), not 25:00' } } })
    expect(mapError(other)).toMatchObject({ status: 409, message: 'The packing rules refuse this change.', issues: [{ path: 'packing/REFUSED' }] })
  })

  it("B-W2b-279: answers the database's refusal of an erased contact's new data as a 409 in words, never a 500", () => {
    const refusal = prismaError('P2010', 'Raw query failed.', {
      driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'parties: contact x was erased; its name, e-mail and phone stay blank and it stays archived (a new contact is made for new data)' } },
    })
    const words = 'This contact was erased on request: its name, e-mail and phone stay blank and it stays archived. Add a new contact for new details.'
    expect(mapError(refusal)).toEqual({ status: 409, code: 'conflict', message: words, issues: [{ path: 'privacy/CONTACT_ERASED', message: words }], unexpected: false })
    const other = prismaError('P2010', 'Raw query failed.', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'parties: the erasure of contact x has when and by whom, both or neither' } } })
    expectOtherRule(other)
  })

  // TH-0A Open 3 ----------------------------------------------------------------------------------------------------------
  it("TH-0A Open 3: answers any other rule of the database as a 409 in the rule's words, ids taken out, for every office-side audience", () => {
    const id = '0190f1f2-0000-7000-8000-00000000abcd'
    const rule = prismaError('P2039', 'Database error. Code: `23514`.', {
      driverAdapterError: { cause: { kind: 'postgres', originalCode: '23514', originalMessage: `service: safety report ${id} reached us at a time not in the future, and what it tells happened by then` } },
    })
    const words = 'Safety report reached us at a time not in the future, and what it tells happened by then.'
    const expected = { status: 409, code: 'conflict', unexpected: false, guard: expect.stringContaining(id) }
    // The database speaks English only: beside its words one Italian sentence, the same for every rule.
    const both = { message: words, words: { en: words, it: 'Una regola dei dati non lo permette: ricarica la pagina, controlla e riprova.' } }
    for (const audience of [undefined, 'office', 'floor', 'platform', 'system']) expect(mapError(rule, audience), String(audience)).toEqual({ ...expected, ...both, issues: [{ path: DATABASE_RULE_ISSUE, ...both }] })
    // Toward a customer: never the rule's text (it can carry another record's number or code), one neutral sentence.
    for (const audience of ['partner', 'link']) expect(mapError(rule, audience), audience).toEqual({ ...expected, message: DATABASE_RULE_NEUTRAL, issues: [{ path: DATABASE_RULE_ISSUE, message: DATABASE_RULE_NEUTRAL }] })
    // A restrict_violation rule ("never deleted", "never changes") too, with a record type and id in brackets.
    const restrict = prismaError('P2014', 'x', { driverAdapterError: { cause: { originalCode: '23001', originalMessage: `threads: thread ${id} is never deleted; it is the record's history (SalesOrder:${id})` } } })
    expect(mapError(restrict, 'office')).toMatchObject({ status: 409, message: "Thread is never deleted; it is the record's history (SalesOrder)." })
    expect(JSON.stringify(mapError(restrict, 'office').issues)).not.toContain(id)
  })

  it('TH-0A Open 3: toward a customer every rule is one neutral sentence, also one that names another record; the office keeps the words', () => {
    const rule = prismaError('P2039', 'x', {
      driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'portal follow-ups: supplier upload 0190f1f2-0000-7000-8000-00000000abcd names a record of another party' } },
    })
    expect(mapError(rule, 'office').message).toBe('Supplier upload names a record of another party.')
    for (const audience of ['partner', 'link']) {
      expect(mapError(rule, audience)).toMatchObject({ status: 409, code: 'conflict', message: DATABASE_RULE_NEUTRAL, issues: [{ path: DATABASE_RULE_ISSUE, message: DATABASE_RULE_NEUTRAL }] })
    }
  })

  it('TH-0A Open 3: a CHECK constraint, another SQLSTATE, a raise without the rule form and an unknown error stay a logged 500', () => {
    const internal = { status: 500, code: 'internal_error', message: 'Something went wrong. The error was logged.', unexpected: true }
    const cases = [
      prismaError('P2039', 'x', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'new row for relation "Message" violates check constraint "Message_body_check"' } } }),
      prismaError('P2014', 'x', { driverAdapterError: { cause: { originalCode: '23001', originalMessage: 'update or delete on table "Thread" violates RESTRICT setting of foreign key constraint "Message_thread_fkey" on table "Message"' } } }),
      prismaError('P2002', 'x', { driverAdapterError: { cause: { originalCode: '23505', originalMessage: 'threads: the reply token is taken' } } }),
      prismaError('P2010', 'x', { driverAdapterError: { cause: { originalCode: 'P0001', originalMessage: 'made-up failure at the issue' } } }),
      prismaError('P2010', 'x', { driverAdapterError: { cause: { originalCode: '22012', originalMessage: 'division by zero' } } }),
      prismaError('P2039', 'x', { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'threads: ' } } }),
      new Error('threads: message x has neither text nor attachments'),
    ]
    for (const error of cases) expect(mapError(error, 'partner'), (error as Error).message).toEqual(internal)
  })

  it('TH-0A Open 3: the words of a rule are tidy', () => {
    const id = '0190f1f2-0000-7000-8000-00000000abcd'
    expect(databaseRuleWords(`threads: message ${id} has neither text nor attachments`)).toBe('Message has neither text nor attachments.')
    expect(databaseRuleWords(`portal follow-ups: the file of supplier upload ${id} is a file of the record it is for (PurchaseOrder:${id}), not of ${id}`)).toBe(
      'The file of supplier upload is a file of the record it is for (PurchaseOrder), not of.',
    )
    expect(databaseRuleWords(`sales: return ${id} came from the customer (${id}): it starts REQUESTED.`)).toBe('Return came from the customer: it starts REQUESTED.')
    expect(databaseRuleWords('Runtime role factory_runtime must be NOLOGIN')).toBeNull()
    expect(databaseRuleWords('new row for relation "X" violates check constraint "Y"')).toBeNull()
  })
  // ---- end TH-0A Open 3

  it('writes the error body', () => {
    expect(errorBodyFor('not_found', 'req-1')).toEqual({ error: { code: 'not_found', message: 'Not found.', requestId: 'req-1' } })
    expect(errorBodyFor('validation_failed', 'req-2', 'Bad.', [{ path: 'body', message: 'x' }]).error.issues).toHaveLength(1)
    expect(errorBodyFor('validation_failed', 'req-3', 'Bad.', []).error).not.toHaveProperty('issues')
  })

  it('finds the Italian of a sentence that a module handed on by the English one, for the error and for its issue', () => {
    const refusal = { code: 'SEAT_TAKEN', message: said('Seat 7 is taken.', 'Il posto 7 è occupato.') }
    class SeatError extends ConflictError {
      override readonly issues = [{ path: `refusal/${refusal.code}`, message: refusal.message }]
    }
    const mapped = mapError(new SeatError(refusal.message))
    const words = { en: 'Seat 7 is taken.', it: 'Il posto 7 è occupato.' }
    expect(errorBodyFor(mapped.code, 'req-4', mapped.message, mapped.issues, mapped.words).error).toEqual({ code: 'conflict', message: words.en, words, requestId: 'req-4', issues: [{ path: 'refusal/SEAT_TAKEN', message: words.en, words }] })
  })
})

describe('installErrorHandling() and a busy database (B-W2b-F2)', () => {
  async function appThrowing(error: unknown) {
    const app = Fastify({ logger: false })
    installErrorHandling(app)
    app.post('/write', async () => {
      throw error
    })
    await app.ready()
    return app
  }

  it('answers 503 with Retry-After and the words, never Prisma\'s message', async () => {
    const app = await appThrowing(BUSY_ERRORS['P2028 unable to start (no pool connection within maxWait)'])
    const response = await app.inject({ method: 'POST', url: '/write' })
    expect(response.statusCode).toBe(503)
    expect(response.headers['retry-after']).toBe(String(BUSY_RETRY_AFTER_SECONDS))
    expect(response.json()).toEqual({ error: { code: 'not_ready', message: BUSY_MESSAGE, requestId: expect.any(String) } })
    expect(response.body).not.toContain('Transaction API error')
    await app.close()
  })

  it('keeps an unexpected error a 500 without Retry-After', async () => {
    const app = await appThrowing(new Error('a bug'))
    const response = await app.inject({ method: 'POST', url: '/write' })
    expect(response.statusCode).toBe(500)
    expect(response.headers['retry-after']).toBeUndefined()
    expect(response.json().error.code).toBe('internal_error')
    await app.close()
  })
})

describe('a refusal in both languages', () => {
  const EN = 'The order is with the factory already.'
  const IT = 'L’ordine è già in fabbrica.'
  const answer = async (error: Error) => {
    const app = Fastify({ logger: false })
    installErrorHandling(app)
    app.get('/no', async () => {
      throw error
    })
    const body = (await app.inject({ url: '/no' })).json() as { error: Record<string, unknown> }
    await app.close()
    return body.error
  }

  it('carries the Italian sentence beside the English one, whatever kind it is', async () => {
    for (const error of [new ConflictError(EN, IT), new ForbiddenError(EN, IT), new NotFoundError(EN, IT), new InvalidStateError(EN, IT), new UnauthenticatedError(EN, IT), new ValidationError(EN, [], IT), new DomainError('conflict', EN, undefined, { en: EN, it: IT })])
      expect(await answer(error)).toMatchObject({ message: EN, words: { en: EN, it: IT } })
  })
  it('takes it from the issue that says the same; a sentence that nobody gave in Italian stays as it was', async () => {
    const words = { en: EN, it: IT }
    const ONLY = 'This one has no Italian.'
    expect(await answer(new DomainError('conflict', EN, [{ path: 'refusal/OTHER', message: 'Other.' }, { path: 'refusal/WITH_US', message: EN, words }]))).toMatchObject({ message: EN, words })
    expect(await answer(new ConflictError(ONLY))).not.toHaveProperty('words')
    expect(await answer(new DomainError('conflict', ONLY, [{ path: 'refusal/OTHER', message: 'Other.', words: { en: 'Other.', it: 'Altro.' } }]))).not.toHaveProperty('words')
  })
  it('every code has its own sentence in both', () => {
    expect(Object.keys(SAID_BY_CODE).sort()).toEqual([...ERROR_CODES].sort())
    for (const words of [...Object.values(SAID_BY_CODE), BUSY_WORDS]) expect(words.it).not.toBe(words.en)
  })
})

import type { FastifyInstance, FastifyRequest } from 'fastify'
import { agreementAcceptable, BOOK_AGREEMENT, BOOK_WORDS } from '@nexus/factory-domain/brand-book/rules'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { loadFactoryEnv } from '../../env'
import { commandOn } from '../../platform/portal/tasks/clock'
import { assertManages, bookReader, refusal, type BookReader } from './access'
import { namesOfPeople } from './views'

/**
 * The processing agreement (GDPR art. 28) of the brand's book (owr-s3-1, step 4; R3 decision 6 a; plan.md § 4 item 2): the brand
 * is the controller of its customers' personal data, the factory only runs the software. The book opens once a person of the brand
 * who keeps it (portal.brandCustomers.manage) accepts the text in force for the brand, once; the acceptance is logged (who, when,
 * which text version: BrandBookAgreement, append-only, which the office reads — the processor's contract record — plus its audit
 * row). The text itself is a PLACEHOLDER key until the Owner's adviser gives it (BOOK_AGREEMENT.final false): this file holds no
 * legal words. A new text is a new version, so every brand accepts again before its book opens again.
 *
 *   GET  /portal/brand-book/agreement    the text in force (version, key), whether the brand accepted it, who and when
 *   POST /portal/brand-book/agreement    accept the text in force {textVersion} (another version: 409 refusal/TEXT_CHANGED); 201
 *
 * Shapes: plan/S3-book-contract.md § 1. `mayAccept` = the person keeps the book (portal.brandCustomers.manage) AND the text may be
 * accepted here: owr-s3-1b (lead 68, shared-asks 03:13) — the PLACEHOLDER only where FACTORY_ENV is local (the test server, the look
 * copy; and the automated test runs), anywhere else refused (409 refusal/TEXT_NOT_READY) until the Owner's real text replaces it.
 * `ready` says whether acceptance is possible here at all (the web words "the text is not ready yet").
 *
 * These two routes are the only ones of the book the gate does not close.
 */

/** This server's FACTORY_ENV (the process's, else the env file's); null when it cannot be read (then the placeholder is refused). */
function environmentNow(): string | null {
  const set = process.env.FACTORY_ENV
  if (set) return set
  try {
    return loadFactoryEnv().FACTORY_ENV
  } catch {
    return null
  }
}

/** Whether the agreement in force may be accepted on this server (the real text: always; the placeholder: a local server only). */
const acceptableHere = (): boolean => agreementAcceptable(BOOK_AGREEMENT, environmentNow())

async function agreementView(reader: BookReader) {
  return reader.scoped(async (client) => {
    const row = await client.brandBookAgreement.findFirst({ where: { partyId: reader.partyId, textVersion: BOOK_AGREEMENT.textVersion }, select: { acceptedById: true, acceptedAt: true } })
    const names = row ? await namesOfPeople(client, [row.acceptedById]) : new Map<string, string>()
    return {
      textVersion: BOOK_AGREEMENT.textVersion,
      textKey: BOOK_AGREEMENT.textKey,
      final: BOOK_AGREEMENT.final,
      accepted: row !== null,
      acceptedAt: row ? toUtcIso(row.acceptedAt) : null,
      acceptedByName: row ? (names.get(row.acceptedById) ?? null) : null,
      /** owr-s3-1b: the text may be accepted on this server (false: the placeholder outside a local server). */
      ready: acceptableHere(),
      mayAccept: reader.mayManage && acceptableHere(),
    }
  })
}

/** GET /portal/brand-book/agreement. */
export async function readAgreement(app: FastifyInstance, request: FastifyRequest) {
  return agreementView(bookReader(app, request))
}

/** POST /portal/brand-book/agreement {textVersion}: accepted once per brand and text version (a repeat changes nothing). */
export async function acceptAgreement(app: FastifyInstance, request: FastifyRequest, body: { readonly textVersion: string }, idempotencyKey: string | undefined) {
  const reader = bookReader(app, request)
  assertManages(reader)
  if (body.textVersion !== BOOK_AGREEMENT.textVersion) throw refusal(reader, 'TEXT_CHANGED', BOOK_WORDS.agreementVersion, 409)
  // owr-s3-1b: the placeholder is never accepted outside a local server (staging, production): the Owner's real text first.
  if (!acceptableHere()) throw refusal(reader, 'TEXT_NOT_READY', BOOK_WORDS.agreementNotReady, 409)
  const now = await agreementView(reader)
  if (now.accepted) return now
  await commandOn(app, request, { name: 'brandBook.agreement.accept', idempotencyKey, input: body }, async ({ tx, now: at, audit }) => {
    const id = newId()
    await tx.brandBookAgreement.create({ data: { id, partyId: reader.partyId, textVersion: BOOK_AGREEMENT.textVersion, acceptedById: reader.userId, acceptedAt: at }, select: { id: true } })
    // The processor's contract record: which text, by whom (the audit row's actor), when. Nothing of the book.
    audit({ recordType: 'BrandBookAgreement', recordId: id, companyId: null, after: { textVersion: BOOK_AGREEMENT.textVersion } })
    return { id }
  })
  return agreementView(reader)
}

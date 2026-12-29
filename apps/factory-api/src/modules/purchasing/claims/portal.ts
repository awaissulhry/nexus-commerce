import type { FastifyInstance, FastifyRequest } from 'fastify'
import { PORTAL_APPROVE } from '@nexus/factory-domain/auth/partners/permissions'
import { inWords, DomainError, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { markMoney } from '@nexus/factory-domain/money/marked'
import type { DocumentLanguage } from '@nexus/factory-domain/documents/model'
import { ANSWER_FILES, outcomeOf, PORTAL_CLAIM_STATUSES, portalAnswerProblems, portalClaimHeld, portalClaimStateOf, readsPortalClaims, saidOf, SHOW_STATUSES, type PortalClaimAnswer, type PortalClaimShow } from '@nexus/factory-domain/purchasing/claims/portal'
import { CLAIM_REASON_LIST, claimReasonOf, expectedCredit, type ClaimStatus } from '@nexus/factory-domain/purchasing/claims/rules'
import { actorOf, requireContext } from '../../../core/context'
import { portalSessionOf, type PortalSession } from '../../../platform/auth/portal/authenticator'
import { contentWalledFor } from '../../../platform/files/content-wall'
import { systemCallerOf } from '../../../platform/files/files'
import { asPerson } from '../../../platform/portal/tasks/as-person'
import { appClock, commandOn } from '../../../platform/portal/tasks/clock'
import { dayOf, quantityText, type Reader } from '../store'
import { followDiscrepancies } from './follow'
import { CLAIM_RECORD, readLines, type ClaimRow } from './store'
import { closeClaimTasks } from './tasks'
import { companyDay } from '../../../core/zones'

/**
 * A claim in the supplier's portal: what we say is wrong, with its photos and the letter, and the supplier's answer in one press (yes with a
 * credit note, yes with new goods, no and why). factory-domain purchasing/claims/portal says what it sees and may answer.
 *
 * THE WALL. The partner's database role reads no claim, so every read here is the tenant's own and names the SESSION's party and company
 * itself (`own`): another supplier's claim, one of another company, a draft and a cancelled one are as unknown as a wrong id. No price, no
 * expected credit, no note of ours, no customer and no other supplier is selected for these answers. A photo is there only once a person
 * shared it with this supplier. Who opens it: PORTAL_CLAIM_READS (checked here, one of two rights); the answer also portal.approve, never in
 * a preview.
 */

const LIST_MAX = 200
const COLUMNS = { id: true, companyId: true, siteId: true, partyId: true, number: true, kind: true, status: true, remedy: true, reason: true, reasonCode: true, sentAt: true, answeredAt: true, supplierAnswer: true, purchaseOrderId: true, goodsReceiptId: true, version: true } as const
type OwnClaim = Pick<ClaimRow, keyof typeof COLUMNS>
/** What reaches the page while it is open (portal/notifications/live): the request opens with a send and closes with an answer; we closed the claim; the goods went back. */
export const PORTAL_CLAIM_EVENTS = ['partner_task.opened', 'partner_task.closed', 'supplier_claim.closed', 'supplier_claim.reopened', 'supplier_claim.goods_returned'] as const

const languageOf = (session: PortalSession): DocumentLanguage => (session.person.locale === 'en' ? 'en' : 'it')
const own = (session: PortalSession, statuses: readonly ClaimStatus[] = PORTAL_CLAIM_STATUSES) => ({ partyId: session.partyId, companyId: session.company.id, status: { in: [...statuses] } })
const tenant = (request: FastifyRequest, session: PortalSession) => systemCallerOf(request)(session.tenantId)
const byId = <Row extends { id: string }>(rows: readonly Row[]): Map<string, Row> => new Map(rows.map((row) => [row.id, row]))
const unique = (values: readonly (string | null)[]): string[] => [...new Set(values.filter((value): value is string => value !== null))]
const notFound = () => new NotFoundError('Claim not found.', 'La contestazione non si trova.')

/** The session of a person who may open our claims (403 otherwise). */
function readerOf(request: FastifyRequest): PortalSession {
  const session = portalSessionOf(request)
  if (!readsPortalClaims(actorOf(requireContext(request)), { companyId: session.company.id, partyId: session.partyId })) throw new ForbiddenError()
  return session
}
const mayAnswer = (request: FastifyRequest, session: PortalSession): boolean => !session.preview && can(actorOf(requireContext(request)), PORTAL_APPROVE, { companyId: session.company.id, partyId: session.partyId })

async function ownClaim(db: Reader, session: PortalSession, claimId: string): Promise<OwnClaim> {
  const claim = isUuid(claimId) ? await db.supplierClaim.findFirst({ where: { id: claimId, ...own(session) }, select: COLUMNS }) : null
  if (!claim) throw notFound()
  return claim
}

const nameIn = (item: { readonly name: string; readonly nameI18n: unknown }, language: DocumentLanguage): string => {
  const said = item.nameI18n !== null && typeof item.nameI18n === 'object' ? (item.nameI18n as Record<string, unknown>)[language] : null
  return typeof said === 'string' && said.trim() !== '' ? said.trim() : item.name
}

/** The rows of the list, and the head of one claim. */
async function cardsOf(db: Reader, claims: readonly OwnClaim[], language: DocumentLanguage, answers: boolean) {
  const lines = await db.supplierClaimLine.findMany({ where: { claimId: { in: claims.map((claim) => claim.id) } }, select: { claimId: true, itemId: true, itemColourId: true, quantity: true, uom: true }, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })
  const items = byId(await db.item.findMany({ where: { id: { in: unique(lines.map((line) => line.itemId)) } }, select: { id: true, name: true, nameI18n: true } }))
  const colours = byId(await db.itemColour.findMany({ where: { id: { in: unique(lines.map((line) => line.itemColourId)) } }, select: { id: true, name: true } }))
  const orders = byId(await db.purchaseOrder.findMany({ where: { id: { in: unique(claims.map((claim) => claim.purchaseOrderId)) } }, select: { id: true, number: true } }))
  const codes = unique(claims.map((claim) => claimReasonOf(claim).code))
  const reasons = new Map((codes.length === 0 ? [] : await db.reasonCode.findMany({ where: { list: CLAIM_REASON_LIST, code: { in: codes } }, select: { code: true, labelIt: true, labelEn: true } })).map((row) => [row.code, { it: row.labelIt, en: row.labelEn }]))
  return claims.map((claim) => {
    const mine = lines.filter((line) => line.claimId === claim.id)
    const first = mine[0]
    const item = first ? items.get(first.itemId) : undefined
    const { code } = claimReasonOf(claim)
    return {
      id: claim.id,
      number: claim.number,
      state: portalClaimStateOf(claim.status as ClaimStatus)!,
      sentAt: claim.sentAt ? toUtcIso(claim.sentAt) : null,
      what: code ? (reasons.get(code) ?? null) : null,
      order: claim.purchaseOrderId ? (orders.get(claim.purchaseOrderId) ?? null) : null,
      things: mine.length,
      first: first && item ? { name: nameIn(item, language), colour: first.itemColourId ? (colours.get(first.itemColourId)?.name ?? null) : null, quantity: quantityText(first.quantity), uom: first.uom } : null,
      asked: (claim.remedy ?? 'CREDIT') as 'CREDIT' | 'REPLACEMENT',
      goodsBack: claim.kind === 'RETURN',
      canAnswer: answers && claim.status === 'SENT',
      version: claim.version,
    }
  })
}

export async function listPortalClaims(request: FastifyRequest, show: PortalClaimShow, now: Date) {
  const session = readerOf(request)
  return tenant(request, session).withClient(async (client) => {
    const count = (of: PortalClaimShow) => client.supplierClaim.count({ where: own(session, SHOW_STATUSES[of]) })
    const rows = await client.supplierClaim.findMany({ where: own(session, SHOW_STATUSES[show]), orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], take: LIST_MAX + 1, select: COLUMNS })
    return {
      asOf: toUtcIso(now),
      counts: { waiting: await count('waiting'), open: await count('open'), all: await count('all') },
      items: await cardsOf(client, rows.slice(0, LIST_MAX), languageOf(session), mayAnswer(request, session)),
      more: rows.length > LIST_MAX,
      live: { events: [...PORTAL_CLAIM_EVENTS] },
    }
  })
}

/** The last answer to a claim as the history keeps it: which of the three, by when new goods come, and whether the supplier's own person gave it. */
export async function lastAnswerOf(db: Reader, claimId: string): Promise<{ readonly status: string | null; readonly remedy: string | null; readonly by: BusinessDate | null; readonly inPortal: boolean } | null> {
  const row = await db.auditLog.findFirst({ where: { recordType: CLAIM_RECORD, recordId: claimId, action: { in: ['purchasing.claims.answer', 'purchasing.claims.portalAnswer'] } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { after: true } })
  const after = (row?.after ?? null) as { status?: string; remedy?: string | null; via?: string; by?: BusinessDate | null } | null
  return after ? { status: after.status ?? null, remedy: after.remedy ?? null, by: after.by ?? null, inPortal: after.via === 'PORTAL' } : null
}

/** What the supplier answered last. */
async function answerOf(db: Reader, claim: OwnClaim) {
  if (!claim.answeredAt) return null
  const last = await lastAnswerOf(db, claim.id)
  const said = saidOf(last?.status ?? claim.status, last?.remedy ?? claim.remedy)
  // Told by phone or mail: the words on the claim are what the office wrote down, not the supplier's own.
  return said ? { said, by: last?.by ?? null, words: last?.inPortal ? claim.supplierAnswer : null, at: toUtcIso(claim.answeredAt) } : null
}

/**
 * What the supplier SENT us of the files it put on a claim: named in an answer, or in a message of the conversation. A file it chose and never sent (it
 * closed the page, or took the press back) is nobody's yet: not the office's, not a colleague's.
 */
export async function sentOf(db: Reader, claimId: string, fileIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (fileIds.length === 0) return new Set()
  const answers = await db.auditLog.findMany({ where: { recordType: CLAIM_RECORD, recordId: claimId, action: 'purchasing.claims.portalAnswer' }, select: { after: true } })
  const messages = await db.message.findMany({ where: { thread: { is: { recordType: CLAIM_RECORD, recordId: claimId } }, attachmentFileIds: { hasSome: [...fileIds] } }, select: { attachmentFileIds: true } })
  const named = [...answers.flatMap((row) => (row.after as { fileIds?: string[] } | null)?.fileIds ?? []), ...messages.flatMap((row) => row.attachmentFileIds)]
  return new Set(fileIds.filter((id) => named.includes(id)))
}

/** The files of the claim that this supplier has: our letter of today, the photos a person shared with it, what it sent itself. */
async function filesOf(db: Reader, claim: OwnClaim) {
  const letter = await db.generatedDocument.findFirst({ where: { recordType: CLAIM_RECORD, recordId: claim.id, kind: 'CLAIM_LETTER' }, orderBy: { version: 'desc' }, select: { fileId: true } })
  const letters = new Set((await db.generatedDocument.findMany({ where: { recordType: CLAIM_RECORD, recordId: claim.id, kind: 'CLAIM_LETTER' }, select: { fileId: true } })).map((row) => row.fileId))
  const files = await db.storedFile.findMany({
    where: { recordType: CLAIM_RECORD, recordId: claim.id, partyId: claim.partyId, visibility: { has: 'PARTNER' }, status: { in: ['AVAILABLE', 'QUARANTINED'] } },
    select: { id: true, originalName: true, kind: true, contentType: true, sizeBytes: true, status: true, createdById: true, sha256: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const theirs = (file: (typeof files)[number]): boolean => !letters.has(file.id) && file.kind !== 'PHOTO' && file.createdById === null
  const sent = await sentOf(db, claim.id, files.filter(theirs).map((file) => file.id))
  // A copy whose content is a customer's stays out, as at the download (platform/files/content-wall).
  const walled = await contentWalledFor(db, claim.partyId, files.map((file) => file.id))
  const seen = new Set<string>()
  return files.flatMap((file) => {
    if (walled.has(file.id) || (theirs(file) && !sent.has(file.id))) return []
    if (letters.has(file.id) && file.id !== letter?.fileId) return []
    // What the supplier sends is kept as an attachment nobody of the office made (platform/threads/partner).
    const kind = letters.has(file.id) ? ('LETTER' as const) : theirs(file) ? ('YOURS' as const) : file.contentType.startsWith('image/') ? ('PHOTO' as const) : ('OURS' as const)
    // The same picture goes again when we ask again: it stands here once.
    if (kind === 'PHOTO' && seen.has(file.sha256)) return []
    if (kind === 'PHOTO') seen.add(file.sha256)
    if (kind !== 'YOURS' && file.status !== 'AVAILABLE') return []
    return [{ id: file.id, name: file.originalName, kind, contentType: file.contentType, sizeBytes: file.sizeBytes, ready: file.status === 'AVAILABLE' }]
  })
}

async function detailOf(db: Reader, claim: OwnClaim, session: PortalSession, answers: boolean) {
  const language = languageOf(session)
  const [card] = await cardsOf(db, [claim], language, answers)
  const lines = await readLines(db, claim.id)
  const items = byId(await db.item.findMany({ where: { id: { in: unique(lines.map((line) => line.itemId)) } }, select: { id: true, code: true, name: true, nameI18n: true, defaultSupplierId: true, supplierArticleCode: true } }))
  const colours = byId(await db.itemColour.findMany({ where: { id: { in: unique(lines.map((line) => line.itemColourId)) } }, select: { id: true, name: true } }))
  const lots = byId(await db.lot.findMany({ where: { id: { in: unique(lines.map((line) => line.lotId)) } }, select: { id: true, supplierLotRef: true } }))
  const hides = byId(await db.hide.findMany({ where: { id: { in: unique(lines.map((line) => line.hideId)) } }, select: { id: true, supplierCode: true } }))
  const ordered = claim.purchaseOrderId ? await db.purchaseOrderLine.findMany({ where: { purchaseOrderId: claim.purchaseOrderId, itemId: { in: [...items.keys()] } }, select: { itemId: true, supplierArticleCode: true } }) : []
  const receipt = claim.goodsReceiptId ? await db.goodsReceipt.findUnique({ where: { id: claim.goodsReceiptId }, select: { supplierDdtNumber: true, supplierDdtDate: true } }) : null
  const back = await db.ddt.findFirst({ where: { sourceType: CLAIM_RECORD, sourceId: claim.id, cancellations: { none: {} } }, orderBy: { id: 'desc' }, select: { number: true, documentDate: true } })
  return {
    ...card!,
    company: session.company.name,
    words: claimReasonOf(claim).note,
    delivery: receipt?.supplierDdtNumber ? { number: receipt.supplierDdtNumber, day: dayOf(receipt.supplierDdtDate) } : null,
    /** The delivery note the goods went back with; null: nothing went back yet. */
    returnNote: back ? { number: back.number, day: dayOf(back.documentDate) } : null,
    lines: lines.map((line) => {
      const item = items.get(line.itemId)
      return {
        id: line.id,
        name: item ? nameIn(item, language) : '',
        code: item?.code ?? '',
        // Their own code: on the order's line, else the material's when they are its usual supplier. Never another supplier's.
        yourCode: ordered.find((row) => row.itemId === line.itemId && row.supplierArticleCode)?.supplierArticleCode ?? (item?.defaultSupplierId === claim.partyId ? item.supplierArticleCode : null) ?? null,
        colour: line.itemColourId ? (colours.get(line.itemColourId)?.name ?? null) : null,
        quantity: quantityText(line.quantity),
        uom: line.uom,
        yourLot: line.lotId ? (lots.get(line.lotId)?.supplierLotRef ?? null) : null,
        yourHide: line.hideId ? (hides.get(line.hideId)?.supplierCode ?? null) : null,
        words: line.reason,
      }
    }),
    files: await filesOf(db, claim),
    answer: await answerOf(db, claim),
    askedAgain: claim.status === 'SENT' && claim.answeredAt !== null,
  }
}

export async function portalClaim(request: FastifyRequest, claimId: string) {
  const session = readerOf(request)
  return tenant(request, session).withClient(async (client) => ({ claim: await detailOf(client, await ownClaim(client, session, claimId), session, mayAnswer(request, session)) }))
}

export interface PortalAnswerBody {
  readonly version: number
  readonly answer: PortalClaimAnswer
  readonly words?: string | null | undefined
  readonly by?: BusinessDate | null | undefined
  readonly fileIds?: readonly string[] | undefined
}

/** The answer: ONE command of the tenant on the claim, written down as the supplier's person's own act. */
export async function answerPortalClaim(app: FastifyInstance, request: FastifyRequest, claimId: string, body: PortalAnswerBody, idempotencyKey?: string) {
  const session = readerOf(request)
  const read = tenant(request, session)
  const seen = await read.withClient((client) => ownClaim(client, session, claimId))
  if (session.preview) throw new ForbiddenError('A preview reads the portal; it never answers for the supplier.', 'Un’anteprima legge il portale, non risponde per il fornitore.')
  if (!mayAnswer(request, session)) throw new ForbiddenError('Your access lets you read our claims, not answer them: ask your admin for the right to approve.', 'Il vostro accesso legge i reclami e non risponde: chiedete al vostro amministratore il diritto di approvare.')
  const problems = portalAnswerProblems(body, await read.withClient((client) => companyDay(client, seen.companyId, appClock(app).now())))
  if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
  const fileIds = [...new Set(body.fileIds ?? [])]
  const { caller, as } = asPerson(request, { tenantId: session.tenantId, companyId: session.company.id, partyId: session.partyId, userId: session.userId })
  await commandOn(app, caller, { name: 'purchasing.claims.portalAnswer', idempotencyKey, input: { claimId, ...body, fileIds }, record: { type: CLAIM_RECORD, id: seen.id, expectedVersion: body.version } }, async (tools) => {
    const claim = await ownClaim(tools.tx, session, claimId)
    const [held, heldIt] = [portalClaimHeld(claim.status as ClaimStatus, 'en'), portalClaimHeld(claim.status as ClaimStatus, 'it')]
    if (held && heldIt) throw new DomainError('conflict', held, [{ path: 'refusal/ANSWERED', ...inWords(held, heldIt) }])
    const files = fileIds.length === 0 ? 0 : await tools.tx.storedFile.count({ where: { id: { in: fileIds }, recordType: CLAIM_RECORD, recordId: claim.id, partyId: session.partyId, createdById: null, kind: { not: 'PHOTO' }, status: { in: ['AVAILABLE', 'QUARANTINED'] } } })
    if (files !== fileIds.length || files > ANSWER_FILES) throw new ValidationError('A file is not one you sent for this claim.', [{ path: 'body/fileIds', ...inWords('A file did not arrive: send it again.', 'Un file non è arrivato: caricatelo di nuovo.') }], 'Uno di questi file non l’avete mandato per questa contestazione.')
    const { outcome, remedy } = outcomeOf(body.answer)
    // Something else than we asked for: the credit we expect follows it (none for new goods); the office may agree on another (claims PATCH).
    const before = (await tools.tx.supplierClaim.findUniqueOrThrow({ where: { id: claim.id }, select: { expectedCreditAmount: true } })).expectedCreditAmount
    const expected = remedy === null || remedy === claim.remedy ? before : expectedCredit(remedy, await readLines(tools.tx, claim.id))
    const words = body.words?.trim() || null
    await tools.tx.supplierClaim.update({
      where: { id: claim.id },
      data: { status: outcome, supplierAnswer: words, answeredAt: tools.now, ...(remedy === null ? {} : { remedy }), expectedCreditAmount: expected },
      select: { id: true },
    })
    const agreed = outcome === 'ACCEPTED' ? await followDiscrepancies(tools, claim, 'AGREED') : 0
    await closeClaimTasks(tools, claim.id, 'DONE', session.userId)
    tools.audit({
      as,
      action: 'purchasing.claims.portalAnswer',
      recordType: CLAIM_RECORD,
      recordId: claim.id,
      companyId: claim.companyId,
      siteId: claim.siteId,
      // The office's history only; the amount for who sees costs.
      before: { status: claim.status, remedy: claim.remedy, expectedCreditAmount: markMoney('cost', before) },
      after: { expectedCreditAmount: markMoney('cost', expected), status: outcome, remedy: remedy ?? claim.remedy, supplierAnswer: words, by: body.answer === 'REPLACEMENT' ? (body.by ?? null) : null, via: 'PORTAL', byName: session.person.displayName, fileIds, discrepanciesAgreed: agreed },
    })
    tools.emit({ type: 'supplier_claim.answered', subject: claim.id, companyId: claim.companyId, siteId: claim.siteId, payload: { supplierClaimId: claim.id, number: claim.number, status: outcome, remedy: (remedy ?? claim.remedy) as 'CREDIT' | 'REPLACEMENT' | null, by: 'PORTAL' } })
    return { id: claim.id }
  })
  return portalClaim(request, claimId)
}

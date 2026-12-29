import type { FastifyRequest } from 'fastify'
import { questionIn } from '@nexus/factory-domain/approvals-out/own-questions'
import { APPROVAL_MAIL_TEMPLATES, requestMail } from '@nexus/factory-domain/approvals-out/mail'
import { KIND_RULES, type ApprovalKind, type ApprovalLocale, type ApprovalStatus } from '@nexus/factory-domain/approvals-out/kinds'
import { COUNTER_OFFER_RECORD } from '@nexus/factory-domain/approvals-out/kinds' // gh-s1-walk2-order (E16)
import { ORDER_REQUEST_RECORD } from '@nexus/factory-domain/approvals-out/kinds' // owr-s1-r5-1
import { PARTNERS_APPROVALS_ASK, PARTNERS_APPROVALS_VIEW } from '@nexus/factory-domain/approvals-out/permissions'
import { answeredLate, approvalLinkExpiresAt, askProblems, decideForRefusal, dueAtFor, reasonProblems, replacesWaitingCheck, reverseRefusal, withdrawProblem, type HeardHow } from '@nexus/factory-domain/approvals-out/rules'
import { parsePreview } from '@nexus/factory-domain/approvals/rules'
import { OVERRIDE_TASK_KIND, overrideOrderOf } from '@nexus/factory-domain/production-brand/override'
import { PRODUCTION_BRAND_OVERRIDE } from '@nexus/factory-domain/production-brand/permissions'
import { inWords, DomainError, ForbiddenError, InvalidStateError, type Issue, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { OverrideNeededError, overrideOutcome, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, holds, type Actor } from '@nexus/factory-domain/core/permissions'
import { BUSINESS_TIME_ZONE, parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import { linkTokenHash, mintLinkToken } from '@nexus/factory-domain/links/token'
import { mayOpenPriced, seesPrices } from '@nexus/factory-domain/files/priced' // B-CP-023
import { whoAnswersMoney, wordsHeldFrom } from './money'
import { isMeasurementSheet } from '@nexus/factory-domain/files/measurements' // owb-b8
import { ORDERS_VIEW_OWN } from '@nexus/factory-domain/sales/orders/permissions' // owb-b8
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { command, requestHash, type CommandSpec, type CommandTools, type CommandTx } from '../../core/command'
import { actorOf, requireContext, type OfficeContext } from '../../core/context'
import { officeAuthOf } from '../auth/sessions/office-auth'
import { emailOrThrow } from '../auth/users/email'
import { checkRecipientRule, suppressedAmong } from '../email-out/outbound'
import { passKnownContent } from '../files/known-content'
import { takeQuestionFilesBack } from '../files/question-files'
import { opensMeasurementSheets, prepareFileCopy, recordGeneratedFile, systemCallerOf, type PreparedGeneratedFile } from '../files/files'
import { processFiles } from '../files/service'
import { assertNoPayByLink, LinkRefusedError } from '../links/pay'
import { openTaskInCommand, closeTasksInCommand } from '../portal/tasks/store'
import { partnerMailWords, partnerRefsOf } from '../portal/tasks/partner-label' // gh-s1-walk2-order (E16)
import { assertReadPrices } from '../portal/tasks/price-sight'
import { assertTellsCustomer } from '../threads/designer-wall' // the designer's wall
import { readsCustomerWords, wallScopeOf, type WallScope } from '../threads/records'
import { seesDesignAnswer } from '@nexus/factory-domain/threads/designer/contact'
import { designIsThePicture } from '../../modules/sales/orders/picture-set'
import { currentPictures } from '../../modules/sales/orders/floor-picture'
import { designGone, designSent, designsGoneWith, designWithdrawn, handedOverDesign, passedChanges } from '../threads/designer/passes'
import type { OrderType } from '../threads/designer/office-contacts'
// owb-b8: the ONE "on the order" rule (it imports no platform file: no import loop).
import { maySeeOrder } from '../../modules/sales/orders/on-the-order'
// owr-s1-r5-2: an order's design approvals include the artwork asked on the Draft / Sent order it was confirmed from (read through).
import { carriedRequestsOf, carriedWhere } from '../../modules/sales/orders/design-records'
import type { ApprovalRecord, RecordAdapter } from './adapter'
import { deliverMail, mailReadyFor, queueMail } from './mail'
import { sameWords } from './adapter'
import { fourEyesOf, lastWordsOf, undoRefusalOf, type AboutProducts } from './design-back'
import { askedAboutBefore } from './picture-before'
import { adapterFor, adapterOf } from './records'
import { localeOf, lockRequest, OFFICE_COLUMNS, RECORD, readOfficeRow, REQUEST_GONE, revokeLinksInCommand, sourceKeyOf, type OfficeRow, type PartnerRow } from './store'
import { aloneSays } from '../approvals/alone'

/**
 * The office's side of approval requests (B-W2b-184; COL-064; design links.approve conn "Office: sales.orders › Changes,
 * sales.mtm › Proofs, quality.ncr, products.samples › Approval"; the "Ask a partner to approve" of the record panels,
 * B-W2b-188's screens):
 *
 *   POST /approvals-out  {kind, recordType, recordId, partyId?, contactId? | email?, question, dueAt?, fileIds?, send,
 *                        language?}   partners.approvals.ask + the record's own write permission (its adapter's), over the
 *                        record's company, site and party. The record read in the person's scope (./records.ts), then the
 *                        files of the record copied outside the command (each a StoredFile of the request, shared with the
 *                        party's portal and links), the link's token minted outside; ONE command: the request (OPEN, v1),
 *                        the record names it (a concession), its files, its APPROVAL link (expires at the due time, one use),
 *                        the partner's task (APPROVE, or RECONFIRM_ORDER for a revised order) and, with `send`, the QUEUED
 *                        mail; after the commit the mail (FAKE locally) or, without `send`, the link ONCE.
 *   POST /approvals-out/:requestId/withdraw {version, reason?}   an OPEN request: WITHDRAWN, its live links revoked, its
 *                        task cancelled, in one command.
 *   GET  /approvals-out?recordType&recordId · GET /approvals-out/:requestId   partners.approvals.view + the record's view.
 *   owb-b8: the office designer's order-scoped path (DESIGN_KINDS below): POST /approvals-out of an ARTWORK or a PROOF on an
 *                        order it is on, and GET /approvals-out?recordType&recordId of that order (or line): its ARTWORK / PROOF
 *                        requests only.
 *   B-PR-30a/30b: POST /approvals-out/:requestId/decide-for-party and …/reverse (production.brand.override, step-up) are
 *                        ./override.ts; the views here say who decided for the customer, the reversal, an override waiting
 *                        for a second person, and whether the reader may do either (`may`).
 */

type Client = FactoryClient | CommandTx

function officeOf(request: FastifyRequest): { context: OfficeContext; actor: Actor } {
  const context = requireContext(request)
  if (context.audience !== 'office') throw new ForbiddenError()
  return { context, actor: actorOf(context) }
}

const scopeOf = (record: { readonly companyId: string; readonly siteId: string | null; readonly partyId: string | null }) => ({ companyId: record.companyId, ...(record.siteId ? { siteId: record.siteId } : {}), ...(record.partyId ? { partyId: record.partyId } : {}) })

function needs(actor: Actor, adapter: RecordAdapter, scope: ReturnType<typeof scopeOf>, mode: 'view' | 'ask', gone = 'Record not found.'): void {
  const platform = mode === 'ask' ? PARTNERS_APPROVALS_ASK : PARTNERS_APPROVALS_VIEW
  if (!can(actor, platform, scope)) throw new NotFoundError(gone)
  if (!can(actor, mode === 'ask' ? adapter.ask : adapter.view, scope)) throw new ForbiddenError(mode === 'ask' ? 'Asking a partner to approve this record needs a right your role does not hold over records of this kind.' : 'Seeing the approvals of this record needs the right to see records of this kind.', mode === 'ask' ? 'Per chiedere un sì qui serve un permesso che il tuo ruolo non ha.' : 'Per vedere le approvazioni di questa pagina serve il permesso di vederla.')
}

// ── owb-b8 (the Owner's pick (b) of 2026-11-28; S2 ask 09:26; design § 5f "the designer sends the design for approval") ──
/**
 * The office designer holds orders.view.own and partners.approvals.ask — never partners.approvals.view (that opens the live feed of
 * every approval event: factory-domain approvals-out/events.ts). It asks for and reads the DESIGN approvals of an order it is on:
 * kinds ARTWORK and PROOF, on the order (SalesOrder) or, a proof, on one of its lines (SalesOrderLine) — owr-s1-r5-1: or an artwork on
 * a Draft or Sent order (PortalOrderRequest). A caller without the
 * record's own right passes when it holds orders.view.own over the order's scope AND sees the order (modules/sales/orders/
 * on-the-order.ts maySeeOrder, the ONE rule); a caller with orders.view.own who does not see the order: not found. Every other
 * kind and record type keeps the record's own right (`needs`). Its only read is GET /approvals-out?recordType&recordId of that one
 * record, its ARTWORK / PROOF requests only — never GET /approvals-out/:requestId, never a withdraw (the record's write right).
 * The designer's wall: asking the customer is the office's. A factory designer asks only on an order whose customer the office lets them
 * write to, in the portal alone: never by mail, never to an address or a contact, and no link is ever answered to them. Below that step
 * the ask is refused (the finished design goes to the office with the same press: ./design-to-office.ts), and what they read is that a design
 * waits or is approved, not the customer's words (`forDesigner`); a change the customer asks is left out: it is the office's to pass on.
 */
export const DESIGN_KINDS: readonly ApprovalKind[] = Object.freeze(['ARTWORK', 'PROOF'])
// owr-s1-r5-1: + a Draft or Sent order (its PortalOrderRequest: an ARTWORK), on the same "on the order" rule (a request's follow counts).
export const DESIGN_RECORDS: readonly string[] = Object.freeze(['SalesOrder', 'SalesOrderLine', ORDER_REQUEST_RECORD])

/** The order of a design record: the order itself, a line's order, or the Draft / Sent order's request (null: none). */
async function orderOfDesignRecord(client: Client, recordType: string, recordId: string): Promise<{ readonly salesOrderId: string } | { readonly requestId: string } | null> {
  if (recordType === 'SalesOrder') return { salesOrderId: recordId }
  if (recordType === ORDER_REQUEST_RECORD) return { requestId: recordId } // owr-s1-r5-1
  const orderId = (await client.salesOrderLine.findUnique({ where: { id: recordId }, select: { orderId: true } }))?.orderId
  return orderId ? { salesOrderId: orderId } : null
}

/**
 * The designer's path on a record: 'none' (not a design record, a record of no customer, or no orders.view.own over it — the
 * record's own right decides), 'off' (orders.view.own, but the caller does not see the order: not found), 'on'.
 */
export async function designerPath(client: Client, context: OfficeContext, recordType: string, recordId: string, record: { readonly companyId: string; readonly partyId: string | null }): Promise<'none' | 'off' | 'on'> {
  if (!DESIGN_RECORDS.includes(recordType) || !record.partyId) return 'none'
  const scope = { companyId: record.companyId, partyId: record.partyId }
  if (!can(actorOf(context), ORDERS_VIEW_OWN, scope)) return 'none'
  const order = await orderOfDesignRecord(client, recordType, recordId)
  if (!order) return 'off'
  return (await maySeeOrder(client, context, { scope, ...order })) ? 'on' : 'off'
}

/**
 * owr-s1-r5-2 (no-stops row 5 r5-2): the requests that are this record's own — itself and, for an order, the artwork asked on the Draft /
 * Sent order it was confirmed from (modules/sales/orders/design-records.ts: read through, never rewritten). `kind`: one kind only (an
 * ask's "one of the same kind waits": the order's ARTWORK replaces the request's waiting one, so the customer is never asked twice).
 */
async function ownRequestsWhere(client: Client, recordType: string, recordId: string, kind?: ApprovalKind): Promise<Prisma.ApprovalRequestWhereInput[]> {
  const own: Prisma.ApprovalRequestWhereInput = { recordType, recordId }
  if (recordType !== 'SalesOrder' || (kind !== undefined && kind !== 'ARTWORK')) return [own]
  const carried = carriedWhere(await carriedRequestsOf(client, [recordId]))
  return carried ? [own, carried] : [own]
}

type OfficeView = Awaited<ReturnType<typeof officeView>>

/** The conversation the wall asks about: a line's design is its order's. */
export async function wordsOfDesign(client: Client, recordType: string, recordId: string, record: { readonly companyId: string; readonly partyId: string | null }): Promise<{ readonly type: string; readonly id: string; readonly scope: WallScope }> {
  const order = DESIGN_RECORDS.includes(recordType) ? await orderOfDesignRecord(client, recordType, recordId) : null
  const at = { companyId: record.companyId, siteId: null, partyId: record.partyId }
  const place = order === null ? { type: recordType, id: recordId } : 'salesOrderId' in order ? { type: 'SalesOrder', id: order.salesOrderId } : { type: ORDER_REQUEST_RECORD as string, id: order.requestId }
  return { ...place, scope: await wallScopeOf(client, { recordType: place.type, recordId: place.id, ...at }) }
}

/**
 * A view read on the designer's path: it never withdraws (that stays the record's write right), and it holds no way to a person of the
 * customer (no link, no address, no contact). `words`: the designer reads the customer's words here; else the answer is its yes or no.
 */
function forDesigner(view: OfficeView, words: boolean, passed = false): OfficeView {
  const may = { ...view.may, withdraw: false, takeFilesBack: false }
  if (words) return { ...view, contactId: null, links: [], may }
  return {
    ...view,
    answer: view.answer ? { ...view.answer, typedName: '', words: passed ? view.answer.words : null, personName: null, markup: passed ? view.answer.markup : null } : null,
    decidedForParty: view.decidedForParty ? { ...view.decidedForParty, evidence: null } : null,
    contactId: null,
    links: [],
    may,
  }
}
// ── end owb-b8 ──

// ---- what the office reads ----------------------------------------------------------------------------------------------

/** The reader of an office view: their rights decide what `may` says (B-PR-30a/30b). */
export interface OfficeViewer {
  readonly actor: Actor
  readonly actorId: string
  readonly context: OfficeContext
}

/** B-PR-30a/30b: the override of this request that waits for a second person (a BRAND_OVERRIDE task), if any. */
export async function pendingOverrideOf(client: Client, requestId: string): Promise<{ readonly taskId: string; readonly act: 'DECIDE_FOR' | 'REVERSE' } | null> {
  const task = await client.approvalTask.findFirst({ where: { kind: OVERRIDE_TASK_KIND, recordType: RECORD, recordId: requestId, status: 'PENDING' }, orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }], select: { id: true, preview: true } })
  if (!task) return null
  const order = overrideOrderOf(parsePreview(task.preview).changes)
  return { taskId: task.id, act: order?.act ?? 'DECIDE_FOR' }
}

// B-W2b-F16: codes (kind, status, dueAt) and the record's label in both languages (`words`); the screens say the rest in
// their own words. No kindName, stateWords or dueWords any more (they were English only).
const LINK_COLUMNS = { id: true, recordId: true, email: true, expiresAt: true, uses: true, maxUses: true, revokedAt: true, lastUsedAt: true } as const
const peopleOf = (row: OfficeRow): string[] => [row.createdById, row.withdrawnById, row.answeredByUserId, row.decidedForPartyById, row.reversedById].filter((id): id is string => id !== null)

/**
 * gh-s1-reads (glitch hunt 12-07, E14): what the office views of several requests read, read ONCE for all of them — the record's label
 * (one adapter read per kind and party), the parties, the links, the people's names, the markups, the waiting overrides and the files.
 * Before, a record's list (up to 100 rows) ran each view in its own connection with about 7 queries (the order page's design read).
 */
async function officeReads(client: Client, rows: readonly OfficeRow[]) {
  const ids = rows.map((row) => row.id)
  const labels = new Map<string, Awaited<ReturnType<NonNullable<ReturnType<typeof adapterOf>>['read']>> | null>()
  for (const row of rows) {
    const key = `${row.kind}:${row.recordType}:${row.recordId}:${row.partyId}`
    if (labels.has(key)) continue
    const adapter = adapterOf(row.kind as ApprovalKind, row.recordType)
    labels.set(key, adapter ? await adapter.read(client, row.recordId, row.kind as ApprovalKind, { partyId: row.partyId, now: new Date() }) : null)
  }
  const parties = new Map((await client.party.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.partyId))] } }, select: { id: true, legalName: true } })).map((party) => [party.id, party.legalName]))
  const links = await client.oneOffLink.findMany({ where: { purpose: 'APPROVAL', recordType: RECORD, recordId: { in: ids } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: LINK_COLUMNS })
  const names = new Map((await client.user.findMany({ where: { id: { in: [...new Set(rows.flatMap(peopleOf))] } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
  const marked = rows.filter((row) => row.markupFileId !== null)
  const markups = marked.length > 0 ? await client.fileMarkup.findMany({ where: { OR: marked.map((row) => ({ fileId: row.markupFileId!, partyId: row.partyId })) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { fileId: true, partyId: true, page: true, shapes: true, note: true, createdAt: true } }) : []
  const tasks = await client.approvalTask.findMany({ where: { kind: OVERRIDE_TASK_KIND, recordType: RECORD, recordId: { in: ids }, status: 'PENDING' }, orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }], select: { id: true, recordId: true, preview: true } })
  const files = await client.storedFile.findMany({ where: { recordType: RECORD, recordId: { in: ids }, status: 'AVAILABLE', supersededAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, recordId: true, visibility: true, originalName: true, contentType: true, sizeBytes: true, kind: true } })
  const before = await askedAboutBefore(client, rows)
  const undoable = new Set<string>()
  for (const row of rows) if (row.reversedAt !== null && (await undoRefusalOf(client, row)) === null) undoable.add(row.id)
  // owr-buildc-ns9f (no-stops § 3): the customer's mail or PDF each decided-for answer was recorded from, read once for the list.
  const evidenceIds = [...new Set(rows.flatMap((row) => (row.evidenceFileId ? [row.evidenceFileId] : [])))]
  const evidences = evidenceIds.length > 0 ? await client.storedFile.findMany({ where: { id: { in: evidenceIds } }, select: { id: true, originalName: true, priced: true } }) : []
  return (row: OfficeRow) => {
    const task = tasks.find((entry) => entry.recordId === row.id) ?? null
    const order = task ? overrideOrderOf(parsePreview(task.preview).changes) : null
    return {
      record: labels.get(`${row.kind}:${row.recordType}:${row.recordId}:${row.partyId}`) ?? null,
      party: parties.has(row.partyId) ? { legalName: parties.get(row.partyId)! } : null,
      links: links.filter((link) => link.recordId === row.id),
      names,
      markup: row.markupFileId ? (markups.find((entry) => entry.fileId === row.markupFileId && entry.partyId === row.partyId) ?? null) : null,
      pending: task ? { taskId: task.id, act: order?.act ?? ('DECIDE_FOR' as const) } : null,
      files: files.filter((file) => file.recordId === row.id),
      pictureBefore: before.has(row.id),
      undoable: undoable.has(row.id),
      evidence: row.evidenceFileId ? (evidences.find((file) => file.id === row.evidenceFileId) ?? null) : null, // owr-buildc-ns9f
    }
  }
}

async function officeView(client: Client, row: OfficeRow, viewer: OfficeViewer | null = null, read?: Awaited<ReturnType<typeof officeReads>>, about: AboutProducts | null = null) {
  const kind = row.kind as ApprovalKind
  // gh-s1-reads (E14): one request reads its own; a list hands every view what it read once for all (officeReads).
  const reads = (read ?? (await officeReads(client, [row])))(row)
  const { record, party, links, names, markup } = reads
  const status = row.status as ApprovalStatus
  // B-PR-30a/30b: what the reader may do for the party (production.brand.override over its company and customer; never the
  // person who asked; not while an override waits for a second person). The record's own hold is said by the route, in words.
  const pending = reads.pending
  const overrides = viewer !== null && can(viewer.actor, PRODUCTION_BRAND_OVERRIDE, { companyId: row.companyId, partyId: row.partyId }) && pending === null
  const reversedReason = row.reversedAt ? row.reverseReason : null
  // Their own ask, that a colleague writes down: alone, they do it themselves (platform/approvals/alone, door CUSTOMERS_YES).
  const own = overrides && row.createdById === viewer!.actorId && decideForRefusal({ kind, status, askedById: null }, viewer!.actorId) === null && !(await fourEyesOf(client, row.partyId))
  const alone = own ? await aloneSays(client, viewer!.context, { companyId: row.companyId, permission: PRODUCTION_BRAND_OVERRIDE, door: 'CUSTOMERS_YES' }) : null
  const askedById = alone === 'MAY' ? null : row.createdById
  /** They could answer it in the customer's name but for its money: then the page says who does. */
  const answersIt = overrides && (decideForRefusal({ kind, status, askedById }, viewer!.actorId) === null || reverseRefusal({ kind, status, reversedAt: row.reversedAt }) === null)
  // owr-buildc-ns9f (no-stops § 3): the customer's mail or PDF a decided-for answer was recorded from — its name (the office's read only).
  // B-CP-014 (the money wall): a priced one opens only for someone who sees prices; anyone else reads it LOCKED, without its name.
  const evidenceFile = reads.evidence
  const evidenceLocked = evidenceFile !== null && !mayOpenPriced(evidenceFile, viewer !== null && seesPrices(viewer.actor))
  const evidence = evidenceFile ? { fileId: evidenceFile.id, name: evidenceLocked ? '' : evidenceFile.originalName, locked: evidenceLocked } : null
  // The words of a question that can hold an amount, whoever wrote them, are for who reads such words of the order; that it was asked and what became of it is not held.
  const held = wordsHeldFrom(viewer?.actor ?? null, row)
  /** Our own words, by who typed them: they read them back. */
  const ours = (words: string | null, byId: string | null): string | null => (held && (byId === null || byId !== viewer?.actorId) ? null : words)
  return {
    id: row.id,
    companyId: row.companyId,
    kind,
    record: { type: row.recordType, id: row.recordId, words: record?.label ?? sameWords(row.recordId) },
    party: { id: row.partyId, name: party?.legalName ?? '' },
    contactId: row.contactId,
    question: ours(row.question, row.createdById),
    dueAt: toUtcIso(row.dueAt),
    status,
    answer:
      row.answeredAt === null
        ? null
        : {
            at: toUtcIso(row.answeredAt),
            typedName: row.typedName ?? '',
            // Why a price is too high may name an amount: only for who sees prices.
            words: held || (kind === 'ORDER_PRICE' && !(viewer !== null && seesPrices(viewer.actor))) ? null : row.answer,
            via: row.decidedForPartyById ? ('OFFICE' as const) : row.answeredViaLinkId ? ('LINK' as const) : ('PORTAL' as const),
            personName: row.decidedForPartyById ? (names.get(row.decidedForPartyById) ?? null) : row.answeredByUserId ? (names.get(row.answeredByUserId) ?? null) : null,
            markup: row.markupFileId ? { fileId: row.markupFileId, page: markup?.page ?? null, shapes: held ? [] : ((markup?.shapes ?? []) as unknown[]), note: held ? null : (markup?.note ?? null) } : null,
            // owr-ov-a7 (BLOCKS A50): answered after the due day (the due day is a reminder; the answer is taken).
            late: answeredLate({ dueAt: row.dueAt, answeredAt: row.answeredAt }),
          },
    withdrawn: row.withdrawnAt ? { at: toUtcIso(row.withdrawnAt), byName: row.withdrawnById ? (names.get(row.withdrawnById) ?? null) : null, reason: ours(row.withdrawReason, row.withdrawnById) } : null,
    decidedForParty: row.decidedForPartyReason !== null ? { byName: row.decidedForPartyById ? (names.get(row.decidedForPartyById) ?? null) : null, reason: ours(row.decidedForPartyReason, row.decidedForPartyById), evidence, heard: row.heardFrom !== null && row.heardOn !== null ? { from: row.heardFrom, on: row.heardOn.toISOString().slice(0, 10), how: row.heardHow as HeardHow } : null } : null,
    reversed: row.reversedAt && reversedReason !== null ? { at: toUtcIso(row.reversedAt), byName: row.reversedById ? (names.get(row.reversedById) ?? null) : null, reason: ours(reversedReason, row.reversedById) } : null,
    override: pending,
    moneyHeld: held ? { answers: answersIt ? (await whoAnswersMoney(client, viewer!.actor.tenantId!, row, new Date())).map((person) => person.name) : null } : null,
    askedBy: row.createdById ? (names.get(row.createdById) ?? null) : null,
    createdAt: toUtcIso(row.createdAt),
    pictureBefore: reads.pictureBefore,
    products: about && (kind === 'ARTWORK' || kind === 'PROOF') ? (about.productsOf(row.id)?.map((product) => ({ ...product })) ?? null) : null,
    files: reads.files.map((file) => ({ id: file.id, originalName: file.originalName, contentType: file.contentType, sizeBytes: file.sizeBytes })),
    links: links.map((link) => ({ id: link.id, email: link.email, expiresAt: toUtcIso(link.expiresAt), used: link.uses >= link.maxUses, revoked: link.revokedAt !== null, lastUsedAt: link.lastUsedAt ? toUtcIso(link.lastUsedAt) : null })),
    alone,
    may: {
      withdraw: status === 'OPEN',
      takeFilesBack: status !== 'OPEN' && reads.files.some((file) => file.visibility.includes('PARTNER')),
      decideForParty: overrides && !held && decideForRefusal({ kind, status, askedById }, viewer!.actorId) === null,
      reverse: overrides && !held && reverseRefusal({ kind, status, reversedAt: row.reversedAt }) === null,
      undoReverse: overrides && reads.undoable,
    },
    version: row.version,
  }
}

/** GET /approvals-out/:requestId. */
export async function officeRequest(request: FastifyRequest, requestId: string) {
  const { context, actor } = officeOf(request)
  const row = isUuid(requestId) ? await request.withClient((client) => readOfficeRow(client, requestId)) : null
  const adapter = row ? adapterOf(row.kind as ApprovalKind, row.recordType) : undefined
  if (!row || !adapter) throw new NotFoundError(REQUEST_GONE)
  needs(actor, adapter, { companyId: row.companyId, partyId: row.partyId }, 'view', REQUEST_GONE)
  return { request: await request.withClient((client) => officeView(client, row, { actor, actorId: context.actorId, context })) }
}

/**
 * B-PR-30a/30b: the request as the office person who decided it for the customer (or put its answer back, or asked a second
 * person to) reads it afterwards — their override right over the request's company and customer was checked first
 * (./override.ts), which is all it takes to read what they did.
 */
export async function viewAfterOverride(request: FastifyRequest, requestId: string) {
  const { context, actor } = officeOf(request)
  const row = await request.withClient((client) => readOfficeRow(client, requestId))
  if (!row) throw new NotFoundError(REQUEST_GONE)
  return { request: await request.withClient((client) => officeView(client, row, { actor, actorId: context.actorId, context })) }
}

/**
 * GET /approvals-out?recordType&recordId: the requests of one record, newest first. owb-b8: the manifest says `signed-in` — a caller
 * with partners.approvals.view reads as before (and the record's view); the office designer (partners.approvals.ask and
 * orders.view.own, no .view) reads only an order it is on, or one of its lines: its ARTWORK / PROOF requests and those kinds only.
 * A caller with neither: 403, as the manifest refused before.
 */
export async function recordRequests(request: FastifyRequest, recordType: string, recordId: string) {
  const { context, actor } = officeOf(request)
  if (!holds(actor, PARTNERS_APPROVALS_VIEW) && !(holds(actor, PARTNERS_APPROVALS_ASK) && holds(actor, ORDERS_VIEW_OWN))) throw new ForbiddenError()
  const adapter = adapterFor(recordType)
  if (!adapter) throw new ValidationError('No approval is asked on this record type.', [{ path: 'query/recordType', ...inWords('Not a record an approval names.', 'Qui non si può chiedere un’approvazione.') }], 'Qui non si chiede nessuna approvazione.')
  const record = isUuid(recordId) ? await request.withClient((client) => adapter.read(client, recordId, adapter.kinds[0]!, { partyId: null, now: new Date() })) : null
  if (!record) throw new NotFoundError('Record not found.', 'Non si trova.')
  const scope = scopeOf(record)
  // owb-b8: today's reader (partners.approvals.view + the record's view), else the designer's path on a design record.
  let designOnly = false
  let words = true // the designer's wall
  if (!can(actor, PARTNERS_APPROVALS_VIEW, scope) || !can(actor, adapter.view, scope)) {
    const path = can(actor, PARTNERS_APPROVALS_ASK, scope) ? await request.withClient((client) => designerPath(client, context, recordType, recordId, record)) : 'none'
    if (path === 'off') throw new NotFoundError('Record not found.', 'Non si trova.')
    if (path === 'on') {
      designOnly = true
      const place = await request.withClient((client) => wordsOfDesign(client, recordType, recordId, record))
      words = readsCustomerWords(actor, place.type, place.scope)
    }
    else needs(actor, adapter, scope, 'view')
  }
  const rows = await request.withClient((client) =>
    // owr-s1-r5-2: an order's list carries the artwork asked on its Draft / Sent order (its band and agreement read "approved" from it).
    ownRequestsWhere(client, recordType, recordId).then((own) => client.approvalRequest.findMany({ where: { OR: own, ...(designOnly ? { kind: { in: [...DESIGN_KINDS] } } : {}) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100, select: OFFICE_COLUMNS })),
  )
  const viewer = { actor, actorId: context.actorId, context }
  // gh-s1-reads (E14): one connection, one batch of reads for the whole list (was one connection and ≈ 7 queries per row).
  const views = await request.withClient(async (client) => {
    const read = await officeReads(client, rows)
    // Each product keeps its own answer: which of them each question is the last word about.
    const about = recordType === 'SalesOrder' ? await lastWordsOf(client, recordId, rows) : null
    const passed = designOnly && !words ? await passedChanges(client, context.actorId, rows.map((row) => row.id)) : new Set<string>()
    const out = []
    for (const row of rows) {
      if (!seesDesignAnswer(row.status, { words, passed: passed.has(row.id) })) continue // the designer's wall: a change the customer asks is the office's to pass on
      const view = await officeView(client, row, viewer, read, about)
      out.push(designOnly ? forDesigner(view, words, passed.has(row.id)) : view)
    }
    return out
  })
  const kinds = designOnly ? adapter.kinds.filter((kind) => DESIGN_KINDS.includes(kind)) : [...adapter.kinds]
  // The office's own read only: a designer's page sends what it shows, to the office.
  const at = recordType === 'SalesOrder' || recordType === 'PortalOrderRequest' ? ({ type: recordType, id: recordId } as const) : null
  const handedOver = at && !designOnly ? await request.withClient((client) => handedOverDesign(client, at)) : null
  return { record: { type: recordType, id: recordId, words: record.label }, kinds, held: record.held, requests: views, ...(designOnly ? { toOffice: !words } : {}), ...(handedOver ? { handedOver } : {}) }
}

// ---- ask ---------------------------------------------------------------------------------------------------------------------

export interface AskBody {
  readonly kind: ApprovalKind
  readonly recordType: string
  readonly recordId: string
  readonly partyId?: string | undefined
  readonly contactId?: string | undefined
  readonly email?: string | undefined
  readonly question: string
  readonly dueAt?: string | undefined
  readonly fileIds?: readonly string[] | undefined
  /** A factory designer's word to the office (./design-to-office.ts); never the customer's to read. */
  readonly officeNote?: string | undefined
  readonly send: boolean
  readonly language?: ApprovalLocale | undefined
  /** B-TH-004: "Send outside this customer" ticked: the address may be another party's contact (recorded). */
  readonly sendOutside?: boolean | undefined
  /** owr-ov-a7 (BLOCKS A47): sent while one of the same kind waits (REPLACES_WAITING), with the reason: the waiting one is withdrawn. */
  readonly override?: OverrideInput | undefined
}

const fail = (issues: Issue[], what: string, it: string): ValidationError => new ValidationError(issues.length === 1 ? issues[0]!.message : what, issues, issues.length === 1 ? undefined : it)

/**
 * gh-s1-rest (glitch hunt 12-07, S1-B2): a caller's own write that goes in the ask's ONE command, first — "Ask <customer> to accept"
 * (modules/sales/orders/ask-acceptance.ts) marks the order waiting there, so an ask refused on the way (the buyer's address bounced,
 * the recipient rule, the record moved) leaves no order waiting without its request. With it, the record's held words are the command's
 * own re-read (after this write), never the read before it (which the write is there to lift).
 */
export type AskFirst = (tools: CommandTools) => Promise<void>

/** The ask's command and audit action, whoever asks. */
const ASK_ACTION = 'partners.approvals.ask'

/**
 * owr-s3-asks: what one ask writes, its ids, token and files made before the command (askApproval; modules/sales/orders/ask-revised.ts:
 * the accept of a customer's change that still needs the yes of who sees prices).
 */
export interface AskToWrite {
  readonly requestId: string
  readonly linkId: string
  readonly tokenHash: string
  readonly kind: ApprovalKind
  readonly recordType: string
  readonly recordId: string
  readonly record: Pick<ApprovalRecord, 'companyId' | 'siteId' | 'label'>
  readonly partyId: string
  readonly contactId: string | null
  /** The address the link goes to (null: none), and whether the mail is sent. */
  readonly to: string | null
  readonly send: boolean
  readonly question: string
  readonly dueAt: Date
  readonly locale: ApprovalLocale
  readonly actorId: string
  readonly sender: { readonly userId: string; readonly name: string; readonly email: string } | null
  readonly mailFacts: Parameters<typeof requestMail>[1]
  readonly copies: readonly PreparedGeneratedFile[]
  /** A file of it shows prices (its kind may too: KIND_RULES). */
  readonly pricedFiles?: boolean | undefined
  readonly sentOutside: Awaited<ReturnType<typeof checkRecipientRule>>
  /**
   * A quiet ask (factory-domain approvals-out/quiet): the request and its task now, its link, its mail and its notice in ten minutes
   * (./quiet-mail.ts), only while it still waits. `linkId` and `tokenHash` are not used: the link is made when its mail goes.
   */
  readonly quiet?: boolean
  /** The version of the record this same command put back (its own audit row is not written yet): the ask is not about it any more. */
  readonly putBack?: number | undefined
}

/** A request's APPROVAL link and its audit row, inside an open command (the ask's; a quiet ask's when its mail goes: ./quiet-mail.ts). */
export async function makeLinkInCommand(tools: Pick<CommandTools, 'tx' | 'now' | 'audit'>, link: { readonly id: string; readonly tokenHash: string; readonly companyId: string; readonly partyId: string; readonly requestId: string; readonly email: string | null; readonly contactId: string | null; readonly createdById: string }): Promise<void> {
  const { now } = tools
  // owr-ov-a7 (BLOCKS A50): the link outlives the due day (a late answer is taken); answered or withdrawn, it is revoked.
  const expiresAt = approvalLinkExpiresAt(now)
  await tools.tx.oneOffLink.createMany({
    data: [{ id: link.id, companyId: link.companyId, partyId: link.partyId, purpose: 'APPROVAL', recordType: RECORD, recordId: link.requestId, tokenHash: link.tokenHash, email: link.email, expiresAt, maxUses: 1, contactId: link.contactId, createdAt: now, updatedAt: now, createdById: link.createdById }],
  })
  tools.audit({ action: 'links.create', recordType: 'OneOffLink', recordId: link.id, companyId: link.companyId, after: { purpose: 'APPROVAL', recordType: RECORD, recordId: link.requestId, partyId: link.partyId, email: link.email, expiresAt: toUtcIso(expiresAt), maxUses: 1 } })
}

/** The ask's writes inside an open command, its checks done: the request, its files, its link, its task, its mail queued (its id, or null). */
export async function writeAskInCommand(tools: CommandTools, ask: AskToWrite): Promise<string | null> {
  const { tx, now: at } = tools
  const { requestId, linkId, record, partyId, to, dueAt, locale, sender } = ask
  // The page behind the link shows sums: the mail goes only to who sees prices.
  if (ask.send && to && (KIND_RULES[ask.kind].price || ask.pricedFiles)) await assertReadPrices(tx, { companyId: record.companyId, partyId }, [to])
  await tx.approvalRequest.create({
    data: { id: requestId, companyId: record.companyId, recordType: ask.recordType, recordId: ask.recordId, partyId, contactId: ask.contactId, kind: ask.kind, question: ask.question, dueAt, createdAt: at, updatedAt: at, createdById: ask.actorId },
    select: { id: true },
  })
  for (const copy of ask.copies) await recordGeneratedFile(tools, copy, { details: { approvalRequestId: requestId } })
  const ref = { id: requestId, companyId: record.companyId, kind: ask.kind, recordType: ask.recordType, recordId: ask.recordId, partyId, status: 'OPEN', answer: null, typedName: null, answeredAt: null }
  const adapter = adapterOf(ask.kind, ask.recordType)
  if (adapter?.onAsked) await adapter.onAsked(tools, ref, ask.putBack)
  if (!ask.quiet) await makeLinkInCommand(tools, { id: linkId, tokenHash: ask.tokenHash, companyId: record.companyId, partyId, requestId, email: to, contactId: ask.contactId, createdById: ask.actorId })
  const { task } = await openTaskInCommand(tools, {
    companyId: record.companyId,
    partyId,
    kind: KIND_RULES[ask.kind].task,
    record: { type: RECORD, id: requestId, label: `${KIND_RULES[ask.kind].name[locale]} · ${record.label[locale]}` },
    sourceKey: sourceKeyOf(requestId),
    dueAt,
    askedBy: sender ? { id: sender.userId, name: sender.name } : null,
    ...(ask.quiet ? { quiet: true } : {}),
  })
  // gh-s1-ask-links (glitch hunt T1): no sending address (mail off) → the ask is made all the same, no mail; the link is answered once.
  const outboundId = !ask.quiet && ask.send && to && (await mailReadyFor(tools, record.companyId, sender === null)) ? await queueMail(tools, { companyId: record.companyId, record: { type: 'OneOffLink', id: linkId }, template: APPROVAL_MAIL_TEMPLATES.request, to, locale, subject: requestMail(locale, ask.mailFacts, '').subject, sender }) : null
  tools.audit({
    action: ASK_ACTION,
    recordType: RECORD,
    recordId: requestId,
    companyId: record.companyId,
    siteId: record.siteId,
    after: {
      kind: ask.kind,
      recordType: ask.recordType,
      recordId: ask.recordId,
      partyId,
      dueAt: toUtcIso(dueAt),
      files: ask.copies.length,
      linkId: ask.quiet ? null : linkId,
      taskId: task.id,
      mailed: outboundId !== null,
      ...(ask.quiet ? { quiet: true } : {}),
      // B-TH-004: what "Send outside this customer" let through.
      ...(ask.sentOutside.length > 0 ? { sentOutside: ask.sentOutside.map((address) => ({ address: address.address, parties: address.parties })) } : {}),
    },
  })
  tools.emit({ type: 'approval_request.asked', subject: requestId, companyId: record.companyId, payload: { requestId, kind: ask.kind, recordType: ask.recordType, recordId: ask.recordId, partyId, dueAt: toUtcIso(dueAt), linkId: ask.quiet ? null : linkId, taskId: task.id, files: ask.copies.length, ...(ask.quiet ? { quiet: true } : {}) } })
  return outboundId
}

/** POST /approvals-out. */
export async function askApproval(request: FastifyRequest, given: AskBody, idempotencyKey?: string, first?: AskFirst) {
  let body = given
  const { context, actor } = officeOf(request)
  const auth = officeAuthOf(request.server)
  const now = auth.clock.now()
  const adapter = adapterOf(body.kind, body.recordType)
  if (!adapter) throw fail([{ path: 'body/recordType', ...inWords(`A ${KIND_RULES[body.kind].name.en.toLowerCase()} is asked on ${KIND_RULES[body.kind].recordTypes.join(', ')}.`, 'Questo tipo di approvazione non si chiede qui.') }], 'Not a record this kind is asked on.', 'Questo tipo di approvazione non si chiede qui.')
  const record = await request.withClient((client) => adapter.read(client, body.recordId, body.kind, { partyId: body.partyId ?? null, now }))
  if (!record) throw new NotFoundError('Record not found.', 'Non si trova.')
  // owb-b8: an ARTWORK or a PROOF on an order the office designer is on (or one of its lines) needs no record write right:
  // partners.approvals.ask, orders.view.own over the order's scope and maySeeOrder (DESIGN_KINDS above). Every other ask: `needs`.
  const scope = scopeOf(record)
  const path = DESIGN_KINDS.includes(body.kind) && can(actor, PARTNERS_APPROVALS_ASK, scope) && !can(actor, adapter.ask, scope) ? await request.withClient((client) => designerPath(client, context, body.recordType, body.recordId, record)) : 'none'
  if (path === 'off') throw new NotFoundError('Record not found.', 'Non si trova.')
  if (path === 'none') needs(actor, adapter, scope, 'ask')
  // The designer's wall: the office asks the customer; a designer only where the office lets them write to it, and only in the portal.
  const place = await request.withClient((client) => wordsOfDesign(client, body.recordType, body.recordId, record))
  assertTellsCustomer(context, place.type, place.scope, 'ONLY_OFFICE_ASKS')
  if (path === 'on') body = { ...body, send: false, email: undefined, contactId: undefined, sendOutside: undefined }
  if (record.held && !first) throw new InvalidStateError(record.held) // gh-s1-rest (S1-B2): with `first`, the command's re-read decides
  const partyId = record.partyId!
  if (body.partyId && body.partyId !== partyId) throw fail([{ path: 'body/partyId', ...inWords('Not the partner of this record.', 'Questa azienda non c’entra con questa pagina.') }], 'Not the partner of this record.', 'Questa azienda non c’entra con questa pagina.')
  // owr-ov-a7 (BLOCKS A47): one of the same kind waits — the warning comes before anything is prepared (the files' copies, the link).
  // owr-s2-mounts (end run 10, reacceptance.pg B-OC-001 4): a REPEAT of an ask already made is no new ask — the command below answers
  // it from its receipt (oc-fx3) — so the request it made, OPEN now, never warns it here. A repeat = the receipt of this key holds the
  // SAME request hash (core/command.ts requestHash: the command, the caller, the input); the key reused by another person or for
  // another ask still meets the warning (and then the command's own "key reused" refusal).
  const askSpec: CommandSpec = { name: ASK_ACTION, idempotencyKey, input: { ...body } }
  const receipt = idempotencyKey === undefined ? null : await request.withClient((client) => client.idempotencyReceipt.findFirst({ where: { scope: askSpec.name, key: idempotencyKey }, select: { requestHash: true } }))
  const repeat = receipt !== null && receipt.requestHash === requestHash(askSpec, context)
  // owr-s1-r5-2: an ARTWORK on an order also meets the one still waiting on the Draft / Sent order it came from (ownRequestsWhere).
  const waitingNow = repeat ? 0 : await request.withClient(async (client) => client.approvalRequest.count({ where: { kind: body.kind, partyId, status: 'OPEN', OR: await ownRequestsWhere(client, body.recordType, body.recordId, body.kind) } }))
  const warned = overrideOutcome(waitingNow > 0 ? [replacesWaitingCheck(body.kind, waitingNow)] : [], body.override)
  if (warned.refused.length > 0) throw new OverrideNeededError(warned.refused)

  const dueAt = body.dueAt === undefined ? dueAtFor(body.kind, null, now) : parseInstant(body.dueAt)
  const picked = [...new Set(body.fileIds ?? [])]
  const auto = adapter.autoFiles ? await request.withClient((client) => adapter.autoFiles!(client, body.recordId)) : []
  const fileIds = [...new Set([...auto, ...picked])]
  const problems = dueAt ? askProblems({ kind: body.kind, recordType: body.recordType, question: body.question, dueAt, fileCount: fileIds.length }, now) : [{ path: 'body/dueAt', ...inWords('When the answer is due: an instant.', 'Serve il giorno e l’ora in cui aspetti la risposta.') }]

  const facts = await request.withClient(async (client) => {
    const allowed = await adapter.fileRecords(client, body.recordId)
    const files = await client.storedFile.findMany({ where: { id: { in: fileIds } }, select: { id: true, companyId: true, recordType: true, recordId: true, status: true, supersededAt: true, sha256: true, priced: true /* B-CP-023 */, category: true /* owb-b8 */ } })
    const contact = body.contactId ? await client.partyContact.findFirst({ where: { id: body.contactId, partyId, status: 'ACTIVE' }, select: { email: true, language: true } }) : null
    const party = await client.party.findUnique({ where: { id: partyId }, select: { language: true } })
    const company = await client.company.findUnique({ where: { id: record.companyId }, select: { legalName: true, tradeName: true, timezone: true } })
    const user = await client.user.findUnique({ where: { id: context.actorId }, select: { displayName: true, email: true } })
    // gh-s1-walk2-order (E16; B-TH-303, fix-pr-10's rule): the request mail names the party's OWN references — this party's rows only.
    const refs = await partnerRefsOf(client, partyId, [{ type: body.recordType, id: body.recordId }], body.recordType === COUNTER_OFFER_RECORD ? [body.recordId] : [])
    const newest = await currentPictures(client, files.flatMap((file) => (file.supersededAt === null ? [] : [file.id])))
    return { allowed, files, newest, contact, party, company, user, refs }
  })
  // B-CP-023 (the money wall D6; review B1): a priced file goes to a partner only from someone who sees prices (else as unknown).
  // owb-b8 (B-TH-083 "every attach path refuses the id it still carries"): nor a measurement sheet from someone who may not open
  // it — the request's copy carries no category, so it would open for them (the designer holds no sales.measurements.view).
  const sees = seesPrices(actor)
  for (const [index, fileId] of fileIds.entries()) {
    const file = facts.files.find((row) => row.id === fileId)
    const locked = !!file && isMeasurementSheet(file) && !(await opensMeasurementSheets(request, { recordType: file.recordType, recordId: file.recordId, companyId: file.companyId }))
    if (!file || !facts.allowed.some((own) => own.type === file.recordType && own.id === file.recordId) || !mayOpenPriced(file, sees) || locked) problems.push({ path: `body/fileIds/${index}`, ...inWords('Not a file of this record (or of the records that go with it).', 'Questo file non è di questa pagina.') })
    // The version before, where the newer one was deleted, is the one there is.
    else if (file.status !== 'AVAILABLE' || (file.supersededAt !== null && facts.newest.get(file.id) !== file.id)) problems.push({ path: `body/fileIds/${index}`, ...inWords('Only the current, available version of a file goes with a request.', 'Con una richiesta va solo la versione attuale di un file.') })
  }
  if (body.contactId && !facts.contact?.email) problems.push({ path: 'body/contactId', ...inWords('Not an active contact of this partner with an e-mail.', 'Questa azienda non ha un contatto attivo con questa e-mail.') })
  if (problems.length > 0) throw fail(problems, 'The request is not complete.', 'La richiesta non è completa.')
  const typed = body.email === undefined ? null : emailOrThrow(body.email, 'body/email')
  const to = facts.contact?.email?.trim().toLowerCase() ?? typed
  if (body.send && !to) throw fail([{ path: 'body/email', ...inWords('An address to send the link to.', 'Un indirizzo a cui mandare il link.') }], 'Give the address the request goes to, or take the link to pass it on yourself.', 'Scrivi l’indirizzo a cui mandare la richiesta, oppure prendi il link e mandalo tu.')
  const locale: ApprovalLocale = body.language ?? localeOf(facts.contact?.language ?? facts.party?.language)

  // Outside the command: the copies of the files (store calls) and the link's token.
  const requestId = newId()
  const linkId = newId()
  const files = processFiles()
  const copies: PreparedGeneratedFile[] = []
  for (const fileId of fileIds) {
    copies.push(await prepareFileCopy(files, request, fileId, { companyId: record.companyId, recordType: RECORD, recordId: requestId, visibility: ['OFFICE', 'PARTNER', 'LINK'], partyId }))
  }
  const token = mintLinkToken({ tenantId: context.tenantId, partyId, linkId })
  const companyName = facts.company?.tradeName ?? facts.company?.legalName ?? ''
  // gh-s1-walk2-order (E16, S5's walk 2): the customer read "#16" on its approval page and receipt but the office's "SO-2026-0001" in
  // the request mail's subject and question — the mail now says the party's own references too (its page's and receipt's rule: the
  // record's label and the question's numbers through partnerMailWords / own); the request keeps the question as the office typed it.
  const theirs = partnerMailWords(facts.refs, { type: body.recordType, id: body.recordId }, record.label)
  const mailFacts = { companyName, kind: body.kind, label: theirs[locale], question: facts.refs.own(questionIn(body.question.trim(), locale)), dueAt: dueAt!, timeZone: facts.company?.timezone ?? BUSINESS_TIME_ZONE }
  const sender = facts.user ? { userId: context.actorId, name: facts.user.displayName, email: facts.user.email } : null

  const { result, replayed } = await command(
    request,
    // oc-fx3 (order changes end check 1): the input is what makes a repeat "the same request" — the body as sent, never the ids
    // minted above for this call (a fresh request id each time made every retry with the same Idempotency-Key a 409); a repeat
    // answers from its receipt, with the first ask's request id (`result.requestId`) and no link.
    askSpec,
    async (tools) => {
      const { tx, now: at } = tools
      if (first) await first(tools) // gh-s1-rest (S1-B2): the caller's own write, in this same step (one outcome)
      const again = await adapter.read(tx, body.recordId, body.kind, { partyId, now: at })
      if (!again || again.partyId !== partyId) throw new NotFoundError('Record not found.', 'Non si trova.')
      if (again.held) throw new InvalidStateError(again.held)
      // owr-ov-a7 (BLOCKS A47, the override kit): one of the same kind waits — passed with the reason (ONE passChecks), it is
      // withdrawn in this same step (its link revoked, its task cancelled, approval_request.withdrawn), then the new one is asked.
      const waiting = await tx.approvalRequest.findMany({ where: { kind: body.kind, partyId, status: 'OPEN', OR: await ownRequestsWhere(tx, body.recordType, body.recordId, body.kind) }, select: { id: true } }) // owr-s1-r5-2
      // The same picture may lie on another customer's record: a copy names its source, a second upload does not (../files/known-content.ts).
      await passKnownContent(tools, facts.files, partyId, body.override, waiting.length > 0 ? [replacesWaitingCheck(body.kind, waiting.length)] : [])
      const takenBack = await designsGoneWith(tx, waiting.map((row) => row.id))
      for (const { id } of waiting) await withdrawInCommand(tools, await lockRequest(tx, id), context.actorId, body.override!.reason.trim())
      // The customer said no to a design, and now its next one is asked: what they did not want is the office's again (it may never have been theirs). Their
      // no stays. Only a design takes the place of the one before; a colour or a sample can be about something else of the same order.
      const refused = DESIGN_KINDS.includes(body.kind) ? await tx.approvalRequest.findMany({ where: { kind: body.kind, partyId, status: 'REFUSED', OR: await ownRequestsWhere(tx, body.recordType, body.recordId, body.kind) }, select: { id: true } }) : []
      for (const { id } of refused) await takeQuestionFilesBack(tools, id)
      await assertNoPayByLink(tx, { recordType: body.recordType, recordId: body.recordId })
      if (body.send && to && (await suppressedAmong(tx, [to])).size > 0) throw new LinkRefusedError('SUPPRESSED', 'This address bounced or complained: correct it first.', [], 'Le e-mail a questo indirizzo non arrivano: prima correggilo.')
      // B-TH-004 (WALL-G05, the brand wall): the address the request goes to follows the one recipient rule on the party's record.
      const sentOutside = to ? await checkRecipientRule(tx, { recordParty: partyId, to: [to], sendOutside: body.sendOutside, pathOf: () => (body.contactId ? 'body/contactId' : 'body/email') }) : []
      // owr-s3-asks: the request, its link, its task, its mail: writeAskInCommand (an accepted customer change asks with the same).
      const outboundId = await writeAskInCommand(tools, { requestId, linkId, tokenHash: linkTokenHash(token.value), kind: body.kind, recordType: body.recordType, recordId: body.recordId, record, partyId, contactId: body.contactId ?? null, to, send: body.send, question: body.question.trim(), dueAt: dueAt!, locale, actorId: context.actorId, sender, mailFacts, copies, pricedFiles: facts.files.some((file) => file.priced === true), sentOutside })
      // The designer's wall: a design a designer handed over goes out with the office's ask; the chat says that it went, and by whom.
      if (DESIGN_KINDS.includes(body.kind) && (place.type === 'SalesOrder' || place.type === ORDER_REQUEST_RECORD)) {
        const at = { type: place.type as OrderType, id: place.id }
        const { files, designers } = await designSent(tools, at, requestId, context.actorId, fileIds, takenBack)
        // The customer reads it now: a designer's design is the picture of its order from here on (never before: nothing of it is the customer's to see).
        const shown = body.kind === 'ARTWORK' ? picked.find((fileId) => files.includes(fileId) || path === 'on') : undefined
        if (shown) await designIsThePicture(tools, { type: place.type, id: place.id }, shown, context.actorId)
        if (path === 'on' || designers.length > 0) await designGone(tools, at, context.actorId, designers)
      }
      return { requestId, outboundId }
    },
  )
  const row = (await request.withClient((client) => readOfficeRow(client, result.requestId)))!
  const read = await request.withClient((client) => officeView(client, row, { actor, actorId: context.actorId, context }))
  const view = path === 'on' ? forDesigner(read, true) : read // owb-b8
  if (replayed) return { request: view, url: null, delivery: null }
  if (path === 'on') return { request: view, url: null, delivery: null } // the designer's wall: no link is theirs to pass on
  const url = auth.link('/l', token.value)
  if (!result.outboundId) return { request: view, url, delivery: null }
  const delivery = await deliverMail(systemCallerOf(request)(context.tenantId), result.outboundId, { body: requestMail(locale, mailFacts, url).body, link: url }, sender?.name ?? null, auth.clock)
  return { request: view, url: null, delivery }
}

// ---- withdraw ----------------------------------------------------------------------------------------------------------------

/** POST /approvals-out/:requestId/withdraw. */
export async function withdrawApproval(request: FastifyRequest, requestId: string, body: { readonly version: number; readonly reason?: string | null | undefined }, idempotencyKey?: string) {
  const { context, actor } = officeOf(request)
  const row = isUuid(requestId) ? await request.withClient((client) => readOfficeRow(client, requestId)) : null
  const adapter = row ? adapterOf(row.kind as ApprovalKind, row.recordType) : undefined
  if (!row || !adapter) throw new NotFoundError(REQUEST_GONE)
  needs(actor, adapter, { companyId: row.companyId, partyId: row.partyId }, 'ask', REQUEST_GONE)
  const problems = reasonProblems(body.reason)
  if (problems.length > 0) throw fail(problems, 'The reason is too long.', 'Il motivo è troppo lungo.')
  const reason = body.reason?.trim() || null
  await command(request, { name: 'partners.approvals.withdraw', idempotencyKey, input: { requestId, ...body } }, async (tools) => {
    await withdrawInCommand(tools, await lockRequest(tools.tx, requestId, body.version), context.actorId, reason)
    return null
  })
  return officeRequest(request, requestId)
}

/**
 * POST /approvals-out/:requestId/take-files-back: the files of a question that is over are the office's again. The customer said "this is not ours", or a
 * wrong picture was seen late: they open it no more; what they answered, when and by whom stays. A question that still waits is withdrawn instead.
 */
export async function takeFilesBack(request: FastifyRequest, requestId: string, body: { readonly version: number }, idempotencyKey?: string) {
  const { actor } = officeOf(request)
  const row = isUuid(requestId) ? await request.withClient((client) => readOfficeRow(client, requestId)) : null
  const adapter = row ? adapterOf(row.kind as ApprovalKind, row.recordType) : undefined
  if (!row || !adapter) throw new NotFoundError(REQUEST_GONE)
  needs(actor, adapter, { companyId: row.companyId, partyId: row.partyId }, 'ask', REQUEST_GONE)
  await command(request, { name: 'partners.approvals.takeFilesBack', idempotencyKey, input: { requestId, ...body } }, async (tools) => {
    const current = await lockRequest(tools.tx, requestId, body.version)
    if (current.status === 'OPEN') throw new InvalidStateError('This question still waits: take the question back.', 'Questa domanda aspetta ancora: riprendi la domanda.')
    const taken = await takeQuestionFilesBack(tools, requestId)
    if (taken === 0) throw new DomainError('conflict', 'They are back already.', [{ path: 'refusal/BACK_ALREADY', ...inWords('They are back already.', 'Sono già tornate.') }])
    tools.audit({ recordType: RECORD, recordId: requestId, companyId: current.companyId, after: { filesTakenBack: taken } })
    return null
  })
  return officeRequest(request, requestId)
}

/**
 * An OPEN request withdrawn inside the calling command (the office's Withdraw; owr-ov-a7 BLOCKS A47: the request a new one
 * replaces): WITHDRAWN with when, by whom and why, its live links revoked, its partner task cancelled, audit and event.
 */
/**
 * gh-s1-cancel-requests (glitch hunt 12-07, F8): a cancelled order's counter-offer that still waits for the customer is taken back in
 * the cancel's own command (locked, the same writes as Withdraw: WITHDRAWN, its links revoked, its task closed, the audit, the event).
 * An answered one (the customer's yes or no) is left as it is. Returns whether it was withdrawn.
 */
export async function withdrawOpenInCancel(tools: CommandTools, approvalId: string, byId: string | null, reason: string | null): Promise<boolean> {
  const current = await lockRequest(tools.tx, approvalId)
  if (current.status !== 'OPEN') return false
  await withdrawInCommand(tools, current, byId, reason)
  return true
}

async function withdrawInCommand(tools: CommandTools, current: PartnerRow, byId: string | null, reason: string | null): Promise<void> {
  const problem = withdrawProblem(current.status as ApprovalStatus)
  if (problem) throw new InvalidStateError(problem)
  await tools.tx.approvalRequest.update({ where: { id: current.id }, data: { status: 'WITHDRAWN', withdrawnAt: tools.now, withdrawnById: byId, withdrawReason: reason, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
  const revoked = await revokeLinksInCommand(tools, current, byId)
  await takeQuestionFilesBack(tools, current.id) // a wall: what was sent by mistake opens for the customer no more
  await closeTasksInCommand(tools, { recordType: RECORD, recordId: current.id, sourceKey: sourceKeyOf(current.id), status: 'CANCELLED', doneById: null })
  tools.audit({ recordType: RECORD, recordId: current.id, companyId: current.companyId, ...(reason ? { reason } : {}), before: { status: 'OPEN' }, after: { status: 'WITHDRAWN', linksRevoked: revoked.length } })
  await designWithdrawn(tools, current.id, byId) // the designer's wall: the design that went with it waits again
  tools.emit({ type: 'approval_request.withdrawn', subject: current.id, companyId: current.companyId, payload: { requestId: current.id, kind: current.kind as ApprovalKind, recordType: current.recordType, recordId: current.recordId, partyId: current.partyId } })
}

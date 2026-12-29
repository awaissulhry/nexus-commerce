import { createHash } from 'node:crypto' // B-PR-46b
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { APPROVAL_KINDS, KIND_RULES, ORDER_REQUEST_RECORD, type ApprovalDecision, type ApprovalKind, type ApprovalLocale, type ApprovalStatus } from '@nexus/factory-domain/approvals-out/kinds'
import { PORTAL_APPROVALS_VIEW } from '@nexus/factory-domain/approvals-out/permissions'
import { answeredLate, answerHeld, answerProblems, answerWords, markupDraftProblems, markupShapesOf, typedNameOf, type MarkupDraft } from '@nexus/factory-domain/approvals-out/rules'
import { PORTAL_APPROVE } from '@nexus/factory-domain/auth/partners/permissions'
import { inWords, ConflictError, ForbiddenError, InvalidStateError, isDomainError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { cleanNote, markupTargetOf } from '@nexus/factory-domain/files/markup/rules'
import { userAgentOf } from '@nexus/factory-domain/links/evidence'
import { PORTAL_SALES_ORDERS_VIEW } from '@nexus/factory-domain/sales/portal-orders/permissions'
import { COMMAND_SETTINGS, idempotencyKeyFrom, runCommand, type CommandCaller, type CommandTools } from '../../core/command'
import { actorOf, requireContext } from '../../core/context'
import { saidTo } from '../../core/said-to'
import type { Clock } from '../../core/time'
import { portalSessionOf } from '../auth/portal/authenticator'
import { officeAuthOf } from '../auth/sessions/office-auth'
import { walledForOutside } from '../files/content-wall'
import { systemCallerOf } from '../files/files'
import { recordMarkupInCommand } from '../files/markup/markup'
import { linkSessionOf, linkUnavailable } from '../links/authenticator'
import { registerLinkAskedAgainCheck } from '../links/records' // s2-lines-tabs
import { linkCommand, useLink } from '../links/use'
import { commandOn } from '../portal/tasks/clock'
import { closeTasksInCommand } from '../portal/tasks/store'
// B-PR-29: the customer's named approver answers its production approvals.
import { approverVerdict } from './approver'
import { colleaguesWhoMay, somebodySeesPrices } from './ask-colleague'
import { HOLD_REFUSALS } from '@nexus/factory-domain/approvals-out/hold'
import { refuseWhileHeld, waitingHoldOf } from './hold'
import { partnerPage, recordHeldOf } from './page'
import { adapterOf } from './records'
import { settleRequest } from './settle'
import { namesOfApprovals } from './shown'
import { filesOf, localeOf, lockRequest, readOpenOfCompany, readPartner, RECORD, refOf, REQUEST_GONE, sharedWithParty, sourceKeyOf, type PartnerRow } from './store' // owr-buildc-ns9f: + sharedWithParty
import { clientAddressOf } from '../../core/client-address'
// B-PR-26: a priced counter-offer is answered only by a customer role with prices, in the portal.
import { grainPermission, heldGrains } from '@nexus/factory-domain/auth/grains/grains'

/**
 * The partner's answer (B-W2b-184; design links.approve "Your decision: approve · approve with comments (where the kind
 * allows) · reject (reason required) · comment · markup on a photo · SignBlock (typed name)", "Decided"): by its APPROVAL link
 * or in its portal, ONE answer per request.
 *
 *   link     GET /link/approval?language= (links.open; the open uses nothing, a mail scanner cannot burn it) ·
 *            POST /link/approval/approve {decision APPROVED | APPROVED_WITH_CHANGES, answer?, typedName, markup?}
 *            (links.approve) · POST /link/approval/refuse {answer, typedName, markup?} (links.refuse)
 *   portal   GET /portal/approvals?state= · GET /portal/approvals/:requestId (portal.approvals.view; a revised order also
 *            portal.salesOrders.view) · POST /portal/approvals/:requestId/answer {decision, answer?, typedName, markup?,
 *            version} (+ portal.approve over the request's company and party; a preview never answers)
 *
 * The answer: the request read in the session's scope, the record's own hold read in the system scope (a newer revision, an
 * answer recorded by hand), the words checked (factory-domain approvals-out/rules); a photo markup first, as the tenant's
 * system with the session's party (files/markup recordMarkupInCommand: an overlay on the request's own file, the party's
 * marks; its own command, its key derived from the answer's); then ONE command in the session's OWN scope
 * (factory_partner_runtime): the request locked and checked again, the link used (evidence APPROVED or REFUSED, typed name,
 * address hash, user agent) for a link, the request answered (time, typed name, words, markup file, who: the link or the
 * portal person, evidence: the request id, the address hash, the user agent), the record's own answer (a concession,
 * recordedById null), the partner's task done, the audit row and approval_request.answered. Then the office's side in the
 * system scope (./settle.ts): the consequence, the thread, the receipt mail. The page comes back with the decided words.
 *
 * B-PR-29 (production plan §3, §C S-LIM-approver; review fix R-25): a customer's production approvals (PP, size set and
 * top-of-production rounds, fabric, trims) wait for its named approver when one is set (./approver.ts): anyone else of the
 * customer reads them ("Waiting for <name>", 403 on an answer), a link is held (409); the top of production is also answered
 * by the customer's Quality people. The portal list says who it waits for (`waitingFor`).
 */

export interface AnswerBody {
  readonly decision: ApprovalDecision
  readonly answer?: string | null | undefined
  readonly typedName: string
  readonly markup?: MarkupDraft | null | undefined
  readonly version?: number | undefined
  /** The request's files that were on the screen when the person answered: another picture by now, and nobody said yes to it (left out: not asked). */
  readonly files?: readonly string[] | undefined
}

export interface Answerer {
  readonly via: 'LINK' | 'PORTAL'
  readonly tenantId: string
  readonly partyId: string
  /** The portal person; null for a link. */
  readonly userId: string | null
  readonly locale: ApprovalLocale
}

const clockOf = (app: FastifyInstance) => officeAuthOf(app).clock

/**
 * What an answer runs on: the answerer's own scope, the tenant's system scope, the clock, whether the answerer sees prices, and the answer's
 * evidence. From the request that answers, or, for an answer that waited its seconds (./hold.ts), from what was kept with it.
 */
export interface AnswerGround {
  readonly caller: CommandCaller
  readonly system: CommandCaller
  readonly clock: Clock
  readonly seesPrices: boolean
  readonly ipHash: string | null
  readonly userAgent: string | null
  /** The request of a link's answer: its use is written with it. */
  readonly link: FastifyRequest | null
}

export const groundOf = (app: FastifyInstance, request: FastifyRequest, who: Pick<Answerer, 'via' | 'tenantId'>): AnswerGround => ({
  caller: request,
  system: systemCallerOf(request)(who.tenantId),
  clock: clockOf(app),
  seesPrices: seesPricesOf(request, who),
  ipHash: officeAuthOf(app).secrets.ipHash(clientAddressOf(request)),
  userAgent: userAgentOf(request.headers['user-agent']),
  link: who.via === 'LINK' ? request : null,
})

const sameFiles = (seen: readonly string[], now: readonly string[]): boolean => new Set(seen).size === now.length && now.every((id) => seen.includes(id))

/**
 * The files of a question that may not reach this reader: one whose content is another customer's (files/content-wall: nothing says that it is there),
 * and a priced one without the price right (`priced`: the reader learns that there is one, and who sees it). A link holds the price right by its purpose
 * (links/purposes): the file opens there, so its page names it.
 */
async function leftOut(caller: CommandCaller, system: CommandCaller, who: Pick<Answerer, 'via'>, seesPrices: boolean, fileIds: readonly string[]): Promise<{ readonly walled: ReadonlySet<string>; readonly priced: ReadonlySet<string> }> {
  const walled = await walledForOutside(caller, fileIds)
  if (seesPrices || who.via !== 'PORTAL' || fileIds.length === 0) return { walled, priced: new Set() }
  const priced = await system.withClient((client) => client.storedFile.findMany({ where: { id: { in: [...fileIds] }, priced: true }, select: { id: true } }))
  return { walled, priced: new Set(priced.map((file) => file.id).filter((id) => !walled.has(id))) }
}

/** The page of a question as this reader may read it. */
type ReaderPage = Awaited<ReturnType<typeof partnerPage>> & { readonly moreFiles: number; readonly moreFilesSeen: boolean }

/**
 * The pages of these questions for whoever reads them outside the factory: the ONE way to them (the list, the page, the chat's card, a link, the
 * answer to an answer), so that no door can forget a wall.
 */
async function pagesFor(request: FastifyRequest, system: CommandCaller, who: Pick<Answerer, 'via' | 'locale' | 'tenantId'>, rows: readonly PartnerRow[], now: Date): Promise<ReaderPage[]> {
  const pages = []
  const readsPrices = who.via === 'LINK' || seesPricesOf(request, who)
  for (const row of rows) pages.push(await partnerPage(system, row, who.locale, now, readsPrices))
  const { walled, priced } = await leftOut(request, system, who, seesPricesOf(request, who), pages.flatMap((page) => page.files.map((file) => file.id)))
  // All of them are the reader's own customer's: who of theirs sees what they do not. Read only when a file is left out.
  const [first] = rows
  const moreFilesSeen = priced.size > 0 && first !== undefined && (await system.withClient((client) => somebodySeesPrices(client, who.tenantId, first, now)))
  return pages.map((page) => ({ ...page, files: page.files.filter((file) => !walled.has(file.id) && !priced.has(file.id)), moreFiles: page.files.filter((file) => priced.has(file.id)).length, moreFilesSeen }))
}
const pageFor = async (request: FastifyRequest, system: CommandCaller, who: Pick<Answerer, 'via' | 'locale' | 'tenantId'>, row: PartnerRow, now: Date): Promise<ReaderPage> => (await pagesFor(request, system, who, [row], now))[0]!

/** Reads the request as the session sees it, and the record's own hold as the system does. */
export async function prepare(ground: AnswerGround, who: Answerer, requestId: string, body: AnswerBody) {
  const row = await ground.caller.withClient((client) => readPartner(client, requestId))
  if (!row || row.partyId !== who.partyId) throw who.via === 'LINK' ? linkUnavailable() : new NotFoundError(REQUEST_GONE)
  const kind = row.kind as ApprovalKind
  const { system } = ground
  const now = ground.clock.now()
  const held = answerHeld({ status: row.status as ApprovalStatus, dueAt: row.dueAt, answeredAt: row.answeredAt, withdrawnAt: row.withdrawnAt }, who.locale) ?? (await system.withClient((client) => recordHeldOf(client, row, who.locale))).words
  if (held) throw new InvalidStateError(held)
  // B-PR-29: a production approval of a customer with a named approver is that person's (the top of production also its
  // Quality people's); a link answers for nobody. Read as the system (the settings are office-only); the words name only the
  // customer's own colleague.
  const named = await system.withClient((client) => approverVerdict(client, row, who, who.locale, now))
  if (named && !named.may) throw who.via === 'LINK' ? new InvalidStateError(named.held!) : new ForbiddenError(named.held!)
  // B-PR-26: who of the party answers it (a priced counter-offer: only a role with prices, in the portal), in their words.
  const answerer = await answererHeldOf(system, row, who, ground.seesPrices, who.locale)
  if (answerer) throw who.via === 'LINK' ? new InvalidStateError(answerer) : new ForbiddenError(answerer)
  const problems = answerProblems({ kind, decision: body.decision, answer: body.answer, typedName: body.typedName })
  let markupFile: { id: string; companyId: string | null; recordType: string; recordId: string } | null = null
  if (body.markup) {
    const file = isUuid(body.markup.fileId)
      ? await system.withClient((client) => client.storedFile.findUnique({ where: { id: body.markup!.fileId }, select: { id: true, companyId: true, recordType: true, recordId: true, contentType: true, status: true, supersededAt: true, visibility: true } }))
      : null
    // owr-buildc-ns9f: only a file the party reads on the page (shared with it), never an office-only one of the request.
    if (!file || file.recordType !== RECORD || file.recordId !== row.id || file.status !== 'AVAILABLE' || file.supersededAt !== null || !sharedWithParty(file.visibility)) problems.push({ path: 'body/markup/fileId', ...inWords('Mark one of the photos or files of this request.', 'Segnate una delle foto o dei file di questa richiesta.') })
    else {
      problems.push(...markupDraftProblems(body.markup, markupTargetOf(file.contentType)))
      markupFile = file
    }
  }
  if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'The answer is not complete.', problems, problems.length === 1 ? undefined : 'La risposta non è completa.')
  const files = (await system.withClient((client) => filesOf(client, row.id))).map((file) => file.id)
  if (body.files !== undefined && !sameFiles(body.files, files)) {
    // A page never shows a file that may not reach them: it is not asked for either.
    const { walled, priced } = await leftOut(ground.caller, system, who, ground.seesPrices, files)
    if (!sameFiles(body.files, files.filter((id) => !walled.has(id) && !priced.has(id)))) throw new ConflictError(HOLD_REFUSALS.FILES_CHANGED[who.locale])
  }
  return { row, kind, system, markupFile, files }
}

/** The answer that waited: which one, and when the person pressed (that is the time of the answer, whenever the worker comes). */
export interface HeldAnswer {
  readonly holdId: string
  readonly pressedAt: Date
}

/** The answer itself, in the session's own command (the link's, or the portal person's). */
async function answerInCommand(tools: CommandTools, ground: AnswerGround, who: Answerer, prepared: Awaited<ReturnType<typeof prepare>>, body: AnswerBody, held: HeldAnswer | null = null) {
  const { row, kind } = prepared
  const current = await lockRequest(tools.tx, row.id, who.via === 'PORTAL' ? body.version : undefined)
  const again = answerHeld({ status: current.status as ApprovalStatus, dueAt: current.dueAt, answeredAt: current.answeredAt, withdrawnAt: current.withdrawnAt }, who.locale)
  if (again) throw new InvalidStateError(again)
  // Behind the request's lock, at every door: an answer that waits its seconds is alone (./hold.ts).
  await refuseWhileHeld(tools.tx, row.id, who.locale, held?.holdId ?? null)
  // The time of the press; never before the question itself (two machines' clocks may differ by a moment).
  const answeredAt = held ? new Date(Math.max(held.pressedAt.getTime(), current.createdAt.getTime())) : tools.now
  const link = ground.link ? linkSessionOf(ground.link) : null
  if (link && ground.link) await useLink(tools, ground.link, { action: body.decision === 'REFUSED' ? 'refuse' : 'approve', typedName: body.typedName })
  const typedName = typedNameOf(body)
  const words = answerWords(body)
  const { count } = await tools.tx.approvalRequest.updateMany({
    where: { id: row.id, status: 'OPEN', version: current.version },
    data: {
      status: body.decision,
      answer: words,
      typedName,
      markupFileId: prepared.markupFile?.id ?? null,
      answeredAt,
      answeredByUserId: who.userId,
      answeredViaLinkId: link?.id ?? null,
      answerRequestId: tools.context.requestId,
      answerIpHash: ground.ipHash,
      answerUserAgent: ground.userAgent,
      version: current.version + 1,
      updatedAt: tools.now,
    },
  })
  if (count !== 1) throw new InvalidStateError('This request is answered already.', 'Questa richiesta ha già una risposta.')
  const answered = { ...refOf(current), status: body.decision, answer: words, typedName, answeredAt }
  const adapter = adapterOf(kind, row.recordType)
  if (adapter?.onAnswered) await adapter.onAnswered(tools, answered)
  await closeTasksInCommand(tools, { recordType: RECORD, recordId: row.id, sourceKey: sourceKeyOf(row.id), status: 'DONE', doneById: who.userId })
  tools.audit({
    action: 'approvalsOut.answer',
    recordType: RECORD,
    recordId: row.id,
    companyId: row.companyId,
    before: { status: 'OPEN' },
    // owr-ov-a7 (BLOCKS A50): an answer after the due day is taken, and said late here (the office reads it as `late`).
    after: { status: body.decision, via: who.via, typedName, answered: words !== null, markupFileId: prepared.markupFile?.id ?? null, files: prepared.files, personId: who.userId, linkId: link?.id ?? null, ...(answeredLate({ dueAt: current.dueAt, answeredAt }) ? { late: true } : {}) },
  })
  tools.emit({ type: 'approval_request.answered', subject: row.id, companyId: row.companyId, payload: { requestId: row.id, kind, recordType: row.recordType, recordId: row.recordId, partyId: row.partyId, status: body.decision, via: who.via, markedUp: prepared.markupFile !== null } })
  return null
}

/** The marks on the photo, before the answer: the party's overlay on the request's own file (the tenant's system writes it). */
async function markupFirst(app: FastifyInstance, who: Answerer, prepared: Awaited<ReturnType<typeof prepare>>, markup: MarkupDraft, idempotencyKey: string | undefined) {
  const file = prepared.markupFile!
  await commandOn(app, prepared.system, { name: 'approvalsOut.markup', idempotencyKey: idempotencyKey ? `${idempotencyKey}:markup` : undefined, input: { requestId: prepared.row.id, markup } }, async (tools) => {
    await recordMarkupInCommand(tools, file, { page: markup.page, shapes: markupShapesOf(markup), note: cleanNote(markup.note), resultFileId: null, partyId: who.partyId, createdById: who.userId })
    return null
  })
}

/**
 * An answer that waited its seconds (./hold-give.ts), given as the portal person who pressed: the same checks, the same command and the same
 * answer as one that goes at once, with the time of the press. `still` runs first inside the answer's own transaction: it stops an answer that
 * was taken back.
 */
export async function giveWaited(ground: AnswerGround, person: { readonly tenantId: string; readonly partyId: string; readonly userId: string }, requestId: string, body: AnswerBody, idempotencyKey: string, held: HeldAnswer, still: (tools: CommandTools) => Promise<void>): Promise<void> {
  const who: Answerer = { via: 'PORTAL', ...person, locale: 'it' }
  const prepared = await prepare(ground, who, requestId, body)
  await runCommand(ground.caller, { name: 'approvalsOut.answer', idempotencyKey, input: { requestId, ...body } }, async (tools) => {
    await still(tools)
    return answerInCommand(tools, ground, who, prepared, body, held)
  }, { ...COMMAND_SETTINGS, clock: ground.clock })
}

async function answer(app: FastifyInstance, request: FastifyRequest, who: Answerer, requestId: string, body: AnswerBody, run: (work: (tools: CommandTools) => Promise<null>) => Promise<unknown>) {
  const ground = groundOf(app, request, who)
  const prepared = await prepare(ground, who, requestId, body)
  const idempotencyKey = idempotencyKeyFrom(request)
  // Before the marks are written; the answer asks again behind the lock.
  await request.withClient((client) => refuseWhileHeld(client, requestId, who.locale))
  if (body.markup && prepared.markupFile) await markupFirst(app, who, prepared, body.markup, idempotencyKey)
  await run((tools) => answerInCommand(tools, ground, who, prepared, body))
  const settled = await settleRequest(prepared.system, requestId, clockOf(app), who.locale)
  const row = (await request.withClient((client) => readPartner(client, requestId)))!
  return { ...(await pageFor(request, prepared.system, who, row, clockOf(app).now())), receipt: settled.receipt }
}

// ---- the questions of a chat (platform/threads/chat/cards.ts): what waits for the customer there, and who of theirs answers it ---------------

/** What a question is to this reader now: may they answer it, and if not, who of theirs does. Never an amount. */
export interface Answerable {
  readonly mine: boolean
  /** Held for everybody (answered, withdrawn, the record moved on): in words. */
  readonly held: string | null
  /** The customer's named approver answers it. */
  readonly named: string | null
  /** An amount goes with it … */
  readonly priced: boolean
  /** … and this reader sees none. */
  readonly needsPrice: boolean
}
async function answerableBy(request: FastifyRequest, row: PartnerRow, who: Answerer & { readonly preview: boolean }, now: Date): Promise<Answerable> {
  const system = systemCallerOf(request)(who.tenantId)
  const sees = seesPricesOf(request, who)
  const held = answerHeld({ status: row.status as ApprovalStatus, dueAt: row.dueAt, answeredAt: row.answeredAt, withdrawnAt: row.withdrawnAt }, who.locale) ?? (await system.withClient((client) => recordHeldOf(client, row, who.locale))).words
  const named = await system.withClient((client) => approverVerdict(client, row, who, who.locale, now))
  const priced = KIND_RULES[row.kind as ApprovalKind].price || (await answererHeldOf(system, row, who, false, who.locale)) !== null
  const needsPrice = priced && !sees
  const right = can(actorOf(requireContext(request)), PORTAL_APPROVE, { companyId: row.companyId, partyId: row.partyId })
  return { mine: right && !who.preview && held === null && (named === null || named.may) && !needsPrice, held, named: named && !named.may ? named.name : null, priced, needsPrice }
}

/** One question that waits for the customer in a chat, as its reader may see it (`page`: null when an amount goes with it and they see none). */
export interface ChatQuestion {
  readonly row: PartnerRow
  readonly may: Answerable
  readonly page: ReaderPage | null
}

/** An answer of this reader that waits its seconds (./hold.ts): its question is in this chat. */
export interface ChatAnswer {
  readonly holdId: string
  readonly decision: ApprovalDecision
  readonly finalAt: Date
}

/** The open requests of a customer that are looked through for one chat. */
const OPEN_MAX = 500

/**
 * The open questions whose answer belongs into this record's chat, the first due first, and the reader's own answers to them that can still be taken
 * back. One with an answer that waits is not asked again. The reader's own walls: the customer's (row-level security), the page's rights.
 */
export async function questionsOfChat(request: FastifyRequest, chat: { readonly type: string; readonly id: string }, now: Date): Promise<{ questions: ChatQuestion[]; answered: ChatAnswer[] }> {
  const who = portalWho(request)
  const system = systemCallerOf(request)(who.tenantId)
  const { rows, holds } = await request.withClient(async (client) => ({
    rows: await readOpenOfCompany(client, who.companyId, OPEN_MAX),
    holds: await client.approvalAnswerHold.findMany({ where: { companyId: who.companyId, state: 'WAITING' }, select: { id: true, requestId: true, decision: true, heldById: true, finalAt: true } }),
  }))
  const held = new Map(holds.map((hold) => [hold.requestId, hold] as const))
  // Which of them stand in this chat: one scope for all of them (a customer can have hundreds open; most are of other chats).
  const here = await system.withClient(async (client) => {
    const out: PartnerRow[] = []
    for (const row of rows) {
      // A question about an order itself stands in that order's chat and no other: said without reading it.
      if (row.recordType === 'SalesOrder' && (chat.type !== 'SalesOrder' || chat.id !== row.recordId)) continue
      const kind = row.kind as ApprovalKind
      const record = await adapterOf(kind, row.recordType)?.read(client, row.recordId, kind, { partyId: row.partyId, now })
      if (record?.thread && record.partyId === row.partyId && record.thread.type === chat.type && record.thread.id === chat.id) out.push(row)
    }
    return out
  })
  const questions: ChatQuestion[] = []
  const answered: ChatAnswer[] = []
  for (const row of here) {
    const hold = held.get(row.id)
    if (hold && hold.heldById !== who.userId) continue // a colleague's: only they take it back
    if (hold) {
      answered.push({ holdId: hold.id, decision: hold.decision as ApprovalDecision, finalAt: hold.finalAt })
      continue
    }
    const may = await answerableBy(request, row, who, now)
    if (may.held !== null) continue
    if (may.needsPrice) questions.push({ row, may, page: null })
    else if (sees(request, row)) questions.push({ row, may, page: await pageFor(request, system, who, row, now) })
  }
  return { questions, answered }
}

/** Whether this portal person reads the page of a question of their own customer (its pictures too): the page's rights; one with an amount: who sees prices. */
export async function readsQuestion(request: FastifyRequest, requestId: string): Promise<boolean> {
  const row = isUuid(requestId) ? await request.withClient((client) => readPartner(client, requestId)) : null
  return row !== null && row.companyId === portalWho(request).companyId && sees(request, row) && (!KIND_RULES[row.kind as ApprovalKind].price || heldGrains(actorOf(requireContext(request))).has('price'))
}
// ---- end the questions of a chat

// ---- B-PR-26: the answerer's own hold (an adapter's `answererHeld`: a priced counter-offer) ------------------------------------

/** Whether the answerer sees prices: the portal person's role holds the price grain; a link answers for no role. */
const seesPricesOf = (request: FastifyRequest, who: Pick<Answerer, 'via'>): boolean => who.via === 'PORTAL' && heldGrains(actorOf(requireContext(request))).has('price')

/** Why this answerer may not answer the request (null: they may), read as the tenant's system (the adapter's record). */
async function answererHeldOf(system: CommandCaller, row: PartnerRow, who: Pick<Answerer, 'via'>, seesPrices: boolean, locale: ApprovalLocale): Promise<string | null> {
  const adapter = adapterOf(row.kind as ApprovalKind, row.recordType)
  if (!adapter?.answererHeld) return null
  return system.withClient((client) => adapter.answererHeld!(client, refOf(row), { via: who.via, seesPrices }, locale))
}
// ---- end B-PR-26

// ---- the link -----------------------------------------------------------------------------------------------------------

// s2-lines-tabs: the link of a request we took back, when its party is asked again about the same thing (the record's module knows).
registerLinkAskedAgainCheck('APPROVAL', async (client, link) => {
  const row = link.recordType === RECORD ? await readPartner(client, link.recordId) : null
  if (!row || row.status !== 'WITHDRAWN' || row.partyId !== link.partyId) return false
  return (await adapterOf(row.kind as ApprovalKind, row.recordType)?.askedAgain?.(client, refOf(row))) ?? false
})

function approvalLink(request: FastifyRequest) {
  const link = linkSessionOf(request)
  if (link.purpose !== 'APPROVAL' || link.record.type !== RECORD) throw linkUnavailable()
  return link
}

async function linkLocale(request: FastifyRequest, tenantId: string, row: PartnerRow | null, language: ApprovalLocale | undefined): Promise<ApprovalLocale> {
  if (language) return language
  if (!row) return 'it'
  const system = systemCallerOf(request)(tenantId)
  const language2 = await system.withClient(async (client) => (row.contactId ? (await client.partyContact.findFirst({ where: { id: row.contactId }, select: { language: true } }))?.language : null) ?? (await client.party.findUnique({ where: { id: row.partyId }, select: { language: true } }))?.language)
  return localeOf(language2)
}

/** GET /link/approval. */
export async function linkApproval(app: FastifyInstance, request: FastifyRequest, language?: ApprovalLocale) {
  const link = approvalLink(request)
  const row = await request.withClient((client) => readPartner(client, link.record.id))
  if (!row) throw linkUnavailable()
  const locale = await linkLocale(request, link.tenantId, row, language)
  const system = systemCallerOf(request)(link.tenantId)
  const now = clockOf(app).now()
  const page = await pageFor(request, system, { via: 'LINK', locale, tenantId: link.tenantId }, row, now)
  // B-PR-29: a request of the customer's named approver is answered in the portal, by that person.
  const named = await system.withClient((client) => approverVerdict(client, row, { via: 'LINK', userId: null }, locale, now))
  // B-PR-26: a counter-offer is answered in the portal, never by a link.
  const answerer = row.status === 'OPEN' ? await answererHeldOf(system, row, { via: 'LINK' }, false, locale) : null
  const may = named && !named.may ? { answer: false, withChanges: false, held: page.may.held ?? named.held } : answerer ? { answer: false, withChanges: false, held: page.may.held ?? answerer } : page.may
  return { ...page, may, link: { expiresAt: toUtcIso(link.expiresAt), usesLeft: Math.max(0, link.maxUses - link.uses) } }
}

/** POST /link/approval/approve and /link/approval/refuse. */
export async function answerByLink(app: FastifyInstance, request: FastifyRequest, body: AnswerBody, language?: ApprovalLocale) {
  const link = approvalLink(request)
  const row = await request.withClient((client) => readPartner(client, link.record.id))
  const locale = await linkLocale(request, link.tenantId, row, language)
  const who: Answerer = { via: 'LINK', tenantId: link.tenantId, partyId: link.partyId, userId: null, locale }
  const page = await answer(app, request, who, link.record.id, body, (work) =>
    linkCommand(request, { name: 'approvalsOut.answer', idempotencyKey: idempotencyKeyFrom(request), input: { requestId: link.record.id, ...body } }, work),
  )
  return { ...page, link: { expiresAt: toUtcIso(link.expiresAt), usesLeft: 0 } }
}

// ---- the portal ---------------------------------------------------------------------------------------------------------

/** The page permission of a kind beside portal.approvals.view: a revised order shows the order's lines. */
const pageNeeds = (kind: ApprovalKind): readonly Permission[] =>
  // A price is asked of who sees prices: anyone else of the customer never reads that it waits.
  kind === 'ORDER_PRICE' ? [PORTAL_APPROVALS_VIEW, PORTAL_SALES_ORDERS_VIEW, grainPermission('price') as Permission] : KIND_RULES[kind].task === 'RECONFIRM_ORDER' ? [PORTAL_APPROVALS_VIEW, PORTAL_SALES_ORDERS_VIEW] : [PORTAL_APPROVALS_VIEW]

export function portalWho(request: FastifyRequest): Answerer & { readonly companyId: string; readonly preview: boolean; readonly caller: CommandCaller } {
  const session = portalSessionOf(request)
  return { via: 'PORTAL', tenantId: session.tenantId, partyId: session.partyId, userId: session.userId, locale: localeOf(session.person.locale), companyId: session.company.id, preview: session.preview, caller: request }
}

export const sees = (request: FastifyRequest, row: { readonly kind: string; readonly companyId: string; readonly partyId: string }): boolean => {
  const actor = actorOf(requireContext(request))
  return pageNeeds(row.kind as ApprovalKind).every((permission) => can(actor, permission, { companyId: row.companyId, partyId: row.partyId }))
}

/**
 * N14 (owner round 2026-12-17, Session 3 PR 2; contract § 4 "`/waiting` rows open their order"): the order a request is about — the record
 * whose thread keeps its answer (an order, its line, its revision, a new date, a counter-offer: the order; a design asked before Confirm: the
 * Draft / Sent order). Null: another record (a concession, a sample, a project), another party's, or a reader who sees no orders.
 */
async function orderOfApproval(request: FastifyRequest, system: CommandCaller, row: PartnerRow, now: Date): Promise<{ readonly kind: 'order' | 'request'; readonly id: string } | null> {
  if (!can(actorOf(requireContext(request)), PORTAL_SALES_ORDERS_VIEW, { companyId: row.companyId, partyId: row.partyId })) return null
  const kind = row.kind as ApprovalKind
  const adapter = adapterOf(kind, row.recordType)
  const record = adapter ? await system.withClient((client) => adapter.read(client, row.recordId, kind, { partyId: row.partyId, now })) : null
  const order = record?.order ?? record?.thread ?? null
  if (!record || !order || record.partyId !== row.partyId) return null
  return order.type === 'SalesOrder' ? { kind: 'order', id: order.id } : order.type === 'PortalOrderRequest' ? { kind: 'request', id: order.id } : null
}

/** The most questions one answer of the list holds; `next` says that there are more. */
const LIST_PAGE = 100
/** So many hundreds are looked through for ONE answer (an order's own questions among many others); `next` goes on where it stopped. */
const MOST_ROUNDS = 3

/** The records whose question is about ONE order by their own id. A question on any other record (a sample, a colour) says its order itself. */
const ORDER_RECORDS = ['SalesOrder', 'SalesOrderLine', 'SalesOrderAmendment', 'OrderChangeRequest', ORDER_REQUEST_RECORD]

/** What can be about this order: its own records, and every question that is not on another order's (orderOfApproval says which one it is). */
async function maybeAbout(client: FactoryClient, orderId: string): Promise<Prisma.ApprovalRequestWhereInput> {
  const idsOf = (rows: readonly { readonly id: string }[]) => ({ in: rows.map((row) => row.id) })
  const id = { id: true } as const
  return {
    OR: [
      { recordType: { notIn: ORDER_RECORDS } },
      { recordType: 'SalesOrder', recordId: orderId },
      { recordType: 'SalesOrderLine', recordId: idsOf(await client.salesOrderLine.findMany({ where: { orderId }, select: id })) },
      { recordType: 'SalesOrderAmendment', recordId: idsOf(await client.salesOrderAmendment.findMany({ where: { orderId }, select: id })) },
      { recordType: 'OrderChangeRequest', recordId: idsOf(await client.orderChangeRequest.findMany({ where: { orderId }, select: id })) },
      { recordType: ORDER_REQUEST_RECORD, recordId: idsOf([{ id: orderId }, ...(await client.portalOrderRequest.findMany({ where: { salesOrderId: orderId }, select: id }))]) },
    ],
  }
}

export interface PortalListQuery {
  readonly state?: 'OPEN' | 'DONE' | undefined
  readonly order?: string | undefined
  readonly after?: string | undefined
}

/**
 * GET /portal/approvals?state=OPEN|DONE: what we ask the organisation (OPEN), or what it answered or no longer waits (DONE). `order`: only what is
 * asked about that order. A hundred at most: `next` says that there may be more (also after a short answer), and `after` reads on.
 */
export async function portalApprovals(app: FastifyInstance, request: FastifyRequest, query: PortalListQuery = {}) {
  const who = portalWho(request)
  const state = query.state ?? 'OPEN'
  const system = systemCallerOf(request)(who.tenantId)
  const now = clockOf(app).now()
  // Only the kinds this person may read: one they may not read is neither listed nor counted as "more".
  const kinds = APPROVAL_KINDS.filter((kind) => sees(request, { kind, companyId: who.companyId, partyId: who.partyId }))
  const about = query.order === undefined ? null : await system.withClient((client) => maybeAbout(client, query.order!))
  const from: { readonly id: string; readonly dueAt: Date; readonly updatedAt: Date } | null | undefined =
    query.after === undefined ? undefined : await request.withClient((client) => client.approvalRequest.findUnique({ where: { id: query.after! }, select: { id: true, dueAt: true, updatedAt: true } }))
  const found: { readonly row: PartnerRow; readonly order: Awaited<ReturnType<typeof orderOfApproval>> }[] = []
  let last = from
  let stopped: string | null = null
  // `null`: the question to read on from is none of theirs.
  for (let round = 0; last !== null && found.length <= LIST_PAGE; round++) {
    if (round === MOST_ROUNDS && last !== undefined) {
      stopped = last.id
      break
    }
    const past: Prisma.ApprovalRequestWhereInput =
      last === undefined ? {} : state === 'OPEN' ? { OR: [{ dueAt: { gt: last.dueAt } }, { dueAt: last.dueAt, id: { gt: last.id } }] } : { OR: [{ updatedAt: { lt: last.updatedAt } }, { updatedAt: last.updatedAt, id: { lt: last.id } }] }
    const rows = await request.withClient((client) =>
      client.approvalRequest.findMany({
        where: { AND: [{ companyId: who.companyId, status: state === 'OPEN' ? 'OPEN' : { not: 'OPEN' }, kind: { in: kinds } }, about ?? {}, past] },
        orderBy: state === 'OPEN' ? [{ dueAt: 'asc' }, { id: 'asc' }] : [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: LIST_PAGE + 1,
        select: { id: true, dueAt: true, updatedAt: true },
      }),
    )
    for (const { id } of rows) {
      const row = (await request.withClient((client) => readPartner(client, id)))!
      if (!sees(request, row)) continue
      const order = await orderOfApproval(request, system, row, now)
      if (query.order === undefined || order?.id === query.order) found.push({ row, order })
    }
    if (rows.length <= LIST_PAGE) break
    last = rows.at(-1)!
  }
  const orderOf = new Map(found.map(({ row, order }) => [row.id, order]))
  const shown = found.slice(0, LIST_PAGE).map(({ row }) => row)
  const next = found.length > LIST_PAGE ? shown.at(-1)!.id : stopped
  const items = []
  const names = await namesOfApprovals(system, shown, who.locale)
  // An answer that still waits its seconds (./hold.ts): the page says so, and offers its Undo.
  const holds = new Map(state === 'OPEN' ? (await request.withClient((client) => client.approvalAnswerHold.findMany({ where: { companyId: who.companyId, state: 'WAITING' }, select: { id: true, requestId: true, decision: true } }))).map((hold) => [hold.requestId, { holdId: hold.id, decision: hold.decision as ApprovalDecision }] as const) : [])
  const mayApprove = !who.preview && can(actorOf(requireContext(request)), PORTAL_APPROVE, { companyId: who.companyId, partyId: who.partyId })
  // The names of who may answer a question with an amount, read once when one is listed.
  let colleagues: string[] | undefined
  const pages = await pagesFor(request, system, who, shown, now)
  for (const [at, row] of shown.entries()) {
    const page = pages[at]!
    // B-PR-29: an open production approval another colleague answers reads "Waiting for <name>" (F-PR-14).
    const named = row.status === 'OPEN' ? await system.withClient((client) => approverVerdict(client, row, who, who.locale, now)) : null
    // ---- F-PR-14: a priced counter-offer the reader may not answer (no prices) reads "Waiting for your buyer" in Waiting for you;
    // the same rule as the page's and the answer's (B-PR-26 answererHeldOf). Never the amount: yes or no only.
    const waitingForBuyer = row.status === 'OPEN' && (named === null || named.may) ? (await answererHeldOf(system, row, who, seesPricesOf(request, who), who.locale)) !== null : false
    // ---- end F-PR-14
    const mine = mayApprove && page.may.answer && (named === null || named.may) && !waitingForBuyer && !holds.has(row.id)
    items.push({ version: row.version, name: names.get(row.id) ?? null, files: page.files.map((file) => ({ id: file.id, originalName: file.originalName, contentType: file.contentType, sizeBytes: file.sizeBytes })), moreFiles: page.moreFiles, moreFilesSeen: page.moreFilesSeen, may: { answer: mine, withChanges: mine && page.may.withChanges }, changed: page.changed, held: holds.get(row.id) ?? null, id: row.id, kind: page.request.kind, words: page.request.words, question: page.request.question /* gh-s1-walk2-order (E16): the page's own words */, dueAt: page.request.dueAt, status: page.request.status, decided: page.request.decided, waitingFor: named && !named.may ? named.name : null, waitingForBuyer, colleagues: waitingForBuyer ? (colleagues ??= await system.withClient((client) => colleaguesWhoMay(client, who.tenantId, who, who.userId, now))) : [], order: orderOf.get(row.id) ?? null })
  }
  return { state, next, items }
}

async function portalRow(request: FastifyRequest, requestId: string): Promise<PartnerRow> {
  const who = portalWho(request)
  const row = isUuid(requestId) ? await request.withClient((client) => readPartner(client, requestId)) : null
  if (!row || row.companyId !== who.companyId || !sees(request, row)) throw new NotFoundError(REQUEST_GONE)
  return row
}

const READS_ONLY = { en: 'Your access lets you read this request, not answer it: ask your admin for the right to approve.', it: 'Il vostro accesso vi permette di leggere questa richiesta, non di rispondere: chiedete al vostro amministratore il permesso di approvare.' } as const

/** GET /portal/approvals/:requestId. */
export async function portalApproval(app: FastifyInstance, request: FastifyRequest, requestId: string) {
  const who = portalWho(request)
  const row = await portalRow(request, requestId)
  const system = systemCallerOf(request)(who.tenantId)
  const now = clockOf(app).now()
  const page = await pageFor(request, system, who, row, now)
  const mayApprove = !who.preview && can(actorOf(requireContext(request)), PORTAL_APPROVE, { companyId: row.companyId, partyId: row.partyId })
  // B-PR-29: with a named approver, the customer's other people read its production approvals ("Waiting for <name>").
  const named = row.status === 'OPEN' ? await system.withClient((client) => approverVerdict(client, row, who, who.locale, now)) : null
  // B-PR-26: a priced counter-offer waits for a role with prices (the Buyer, the Admin): the others read it, "your buyer answers".
  const answerer = row.status === 'OPEN' ? await answererHeldOf(system, row, who, seesPricesOf(request, who), who.locale) : null
  // An answer of the party that still waits its seconds: nobody answers beside it.
  const held = row.status === 'OPEN' && (await request.withClient((client) => waitingHoldOf(client, row.id))) !== null
  const mine = mayApprove && (named === null || named.may) && answerer === null && !held
  return {
    ...page,
    may: {
      ...page.may,
      answer: page.may.answer && mine,
      withChanges: page.may.withChanges && mine,
      held: page.may.held ?? (!mayApprove ? READS_ONLY[who.locale] : (named?.held ?? answerer ?? (held ? HOLD_REFUSALS.WAITS_ALREADY[who.locale] : null))),
    },
  }
}

/** POST /portal/approvals/:requestId/answer. */
export async function answerInPortal(app: FastifyInstance, request: FastifyRequest, requestId: string, body: AnswerBody) {
  const who = portalWho(request)
  const row = await portalRow(request, requestId)
  if (who.preview) throw new ForbiddenError('A preview reads the portal; it never answers for the partner.', 'Questa è solo un’anteprima del portale: non risponde per il cliente o il fornitore.')
  if (!can(actorOf(requireContext(request)), PORTAL_APPROVE, { companyId: row.companyId, partyId: row.partyId })) throw new ForbiddenError(READS_ONLY.en, READS_ONLY.it)
  return answer(app, request, who, requestId, body, (work) => commandOn(app, request, { name: 'approvalsOut.answer', idempotencyKey: idempotencyKeyFrom(request), input: { requestId, ...body } }, work))
}

// ---- B-PR-46b: Approve N on My production (modules/production/brand-portal/approve.ts) ---------------------------------------
// Production plan §1 "Bulk", §3 "Bulk 'Approve' cannot be undone"; lead pick L26; wall test PW-12. Each request of the batch is
// answered as ONE answer of its own through this file's answer path — prepare (the request in the session's scope, its holds, the
// named approver B-PR-29, the answerer's money rule B-PR-26, the words), the answer's own command (the session's scope, the
// request locked at the version the list read), then its own settle — with its own Idempotency-Key derived from the batch's and the
// request. One refusal never stops the others; each approval still settles alone.

/** One request of a batch, at the version the review list read. */
export interface ManyItem {
  readonly requestId: string
  readonly version: number
  readonly files?: readonly string[] | undefined
}

/** What became of one request of the batch. */
export interface AnsweredRow {
  readonly requestId: string
  readonly kind: ApprovalKind
  /** Answered now, or by an earlier try of the same batch (`replayed`). */
  readonly done: boolean
  readonly replayed: boolean
  /** The request's state after the batch. */
  readonly status: ApprovalStatus
  /** Why it was not answered: the answer path's error code and words (the reader's language where the rule has it); `OWN_ANSWER`: a kind this batch does not answer. */
  readonly refusal: { readonly code: string; readonly message: string } | null
}

/** One request's own Idempotency-Key, derived from the batch's, the person and the request (the same batch answers each once). */
const manyKeyOf = (key: string | undefined, userId: string, requestId: string): string | undefined =>
  key ? `approve-many-${createHash('sha256').update(`${key}|${userId}|${requestId}`).digest('hex').slice(0, 48)}` : undefined

/** This person's answer of that key already ran (a retry of the same batch): its receipt, in the session's own scope. */
const answeredBefore = (request: FastifyRequest, key: string, userId: string): Promise<boolean> =>
  request.withClient(async (client) => (await client.idempotencyReceipt.findFirst({ where: { scope: 'approvalsOut.answer', key, actorId: userId }, select: { id: true } })) !== null)

/**
 * Approve N: each request APPROVED with one typed name, one after the other. The person needs portal.approve over the portal's
 * company and its own party (a preview never answers). A request that is not the session's party's own, at the portal's company,
 * with the page's permissions, is neither answered nor named: only counted (`notFound`). A kind outside `kinds` is not answered
 * (`OWN_ANSWER`). Returns one row per answered-or-refused request, in the body's order.
 */
export async function answerManyInPortal(
  app: FastifyInstance,
  request: FastifyRequest,
  input: { readonly items: readonly ManyItem[]; readonly typedName: string; readonly kinds: readonly ApprovalKind[] },
  idempotencyKey: string | undefined,
): Promise<{ readonly rows: readonly AnsweredRow[]; readonly notFound: number; readonly locale: ApprovalLocale }> {
  const who = portalWho(request)
  if (who.preview) throw new ForbiddenError('A preview reads the portal; it never answers for the partner.', 'Questa è solo un’anteprima del portale: non risponde per il cliente o il fornitore.')
  const actor = actorOf(requireContext(request))
  // Every request answered here is of the portal's company and the session's party (checked per row below): one check for all.
  const userId = who.userId
  if (!userId || !can(actor, PORTAL_APPROVE, { companyId: who.companyId, partyId: who.partyId })) throw new ForbiddenError('Your access lets you read these requests, not answer them: ask your admin for the right to approve.', 'Il vostro accesso vi permette di leggere queste richieste, non di rispondere: chiedete al vostro amministratore il permesso di approvare.')
  const rows: AnsweredRow[] = []
  let notFound = 0
  for (const item of input.items) {
    const row = isUuid(item.requestId) ? await request.withClient((client) => readPartner(client, item.requestId)) : null
    // The wall: only the session's party's own request at the portal's company, with the page's permissions; else only counted.
    if (!row || row.partyId !== who.partyId || row.companyId !== who.companyId || !sees(request, row)) {
      notFound++
      continue
    }
    const kind = row.kind as ApprovalKind
    const base = { requestId: row.id, kind }
    if (!input.kinds.includes(kind)) {
      rows.push({ ...base, done: false, replayed: false, status: row.status as ApprovalStatus, refusal: { code: 'OWN_ANSWER', message: '' } })
      continue
    }
    const key = manyKeyOf(idempotencyKey, userId, row.id)
    const body: AnswerBody = { decision: 'APPROVED', typedName: input.typedName, version: item.version, files: item.files }
    // A retry of the same batch: this request's answer ran already (its receipt); nothing runs twice.
    const replayed = key !== undefined && (await answeredBefore(request, key, userId))
    if (!replayed) {
      try {
        const ground = groundOf(app, request, who)
        const prepared = await prepare(ground, who, row.id, body)
        await commandOn(app, request, { name: 'approvalsOut.answer', idempotencyKey: key, input: { requestId: row.id, ...body } }, (tools) => answerInCommand(tools, ground, who, prepared, body))
      } catch (error) {
        if (!isDomainError(error)) throw error
        const now = await request.withClient((client) => readPartner(client, row.id))
        rows.push({ ...base, done: false, replayed: false, status: (now?.status ?? row.status) as ApprovalStatus, refusal: { code: error.code, message: saidTo(error, who.locale) } })
        continue
      }
    }
    // The answer stands: the office's side settles it alone (keyed `settle:<request>`: once; what does not settle here, the sweep
    // settles — ./sweep.ts), so a refusal of the settle never turns a recorded answer into a row "not done".
    try {
      await settleRequest(systemCallerOf(request)(who.tenantId), row.id, clockOf(app), who.locale)
    } catch (error) {
      if (!isDomainError(error)) throw error
    }
    const now = (await request.withClient((client) => readPartner(client, row.id)))!
    rows.push({ ...base, done: true, replayed, status: now.status as ApprovalStatus, refusal: null })
  }
  return { rows, notFound, locale: who.locale }
}
// ---- end B-PR-46b

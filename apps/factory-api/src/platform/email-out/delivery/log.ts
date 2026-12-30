import type { Prisma } from '@nexus/factory-db'
import { EMAIL_MANAGE, EMAIL_SEND, THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, DomainError, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, EVERY_PARTY_WORDS, holds, scopeWhere, type Actor, type ScopeColumns } from '@nexus/factory-domain/core/permissions'
import { BUSINESS_TIME_ZONE, businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { EMAIL_DELIVERY_UNBLOCK, EMAIL_DELIVERY_VIEW } from '@nexus/factory-domain/email-delivery/permissions'
import { events as deliveryEvents } from '@nexus/factory-domain/email-delivery/events'
import {
  addressOfSuppression,
  deliveryStateOf,
  deliveryTimeOf,
  isUnblocked,
  maskAddress,
  STATUSES_OF,
  unblockedAddress,
  unblockProblems,
  UNBLOCKED_PREFIX,
  DELIVERY_STATES,
  type DeliveryState,
} from '@nexus/factory-domain/email-delivery/rules'
import { failureCodeOf, isNotTrueAnyMore, MAX_AGAIN_AGE_MS } from '@nexus/factory-domain/email/mailbox'
import { returnedWhyOf } from '@nexus/factory-domain/email/returned'
import type { OutboundStatus, SuppressionReason } from '@nexus/factory-domain/email/rules'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf, SYSTEM_ACTOR_ID, type OfficeContext, type RequestContext } from '../../../core/context'
import { ApiError } from '../../../core/errors'
import { eventFor } from '@nexus/factory-domain/events/define'
import { BLOCKED_ADDRESS_FILTERS, MAIL_LOG_FILTERS } from '@nexus/factory-domain/views/filters/lists/admin' // N33
import { asksOf, choiceOf, dayWhere, filterWhere } from '../../list-filters/where'
import { recordLabelOf } from '../../threads/labels'
import { suppressedAmong } from '../outbound'
import { canGoAgain, movedAfterReturn, toBlock } from './again'
import { movedOf, sentAnew, withMoved } from '../mailbox/still-true'
import type { BlockedView, DeliveryView } from './contract'

/**
 * The mail delivery log and the blocked addresses (B-W2a-41; PLT-149; design admin.connections "Delivery log and
 * blocked addresses"):
 *
 *   GET  /email/delivery                       every mail the reader's companies sent, newest state first: what it is
 *                                              about (a link to its record), to whom (masked unless the reader manages
 *                                              that company's mail), where it is, when, and why it failed or bounced; a
 *                                              mail that carried a one-off link says so (PLT-149: bounced invoices and
 *                                              links must be visible). Counts per state over 30 days, blocked now.
 *   GET  /email/blocked                        the addresses no mail goes to (Suppression, tenant-wide), why, and the
 *                                              mail that blocked them; or the unblocked ones (kept as the record).
 *   POST /email/blocked/:suppressionId/unblock  one command: the row stays (never deleted), lifted in its columns (B-W2b-24:
 *                                              liftedAt, liftedById, liftReason; it keeps its address and never changes
 *                                              again), audited from → to with the reason, event email.address_unblocked.
 *                                              Every send looks for a block IN FORCE, so mail goes to it again; a later
 *                                              bounce blocks it again in a new row.
 *
 * Reads the outbox rows (EmailOutbound) and, for digests, NotificationDelivery (how many notifications a mail carried).
 */

type Client = Prisma.TransactionClient
const SCOPE: ScopeColumns = { company: 'companyId' }
const DAY_MS = 24 * 3_600_000

function contextOf(caller: CommandCaller): RequestContext {
  if (!caller.factoryContext) throw new ApiError('unauthenticated')
  return caller.factoryContext
}
const actorOfCaller = (caller: CommandCaller): Actor => actorOf(contextOf(caller))

// ── fix-pr-7 (B-PR-10: the brand wall) ─────────────────────────────────────────────────────────────────────────────────────
/**
 * The mail log and the blocked addresses are every customer's mail (production plan §2: "a view that mixes brands needs access
 * to every brand"; the Owner rule 2026-11-16): a row names its record (a customer's order, its portal people's sign-in mails)
 * and its addresses. A person reads them, and unblocks, only through the grants that reach every customer: a company it reaches
 * only for some customers shows nothing here, and a person with no such grant of email.delivery.view is refused in words that
 * name none of them (EVERY_PARTY_WORDS, as the warehouse and the planning views).
 */
export function everyCustomerActor(caller: CommandCaller): Actor {
  const actor = actorOfCaller(caller)
  const wide: Actor = { ...actor, grants: actor.grants.filter((grant) => grant.parties === 'all') }
  if (holds(actor, EMAIL_DELIVERY_VIEW) && !holds(wide, EMAIL_DELIVERY_VIEW)) throw new ForbiddenError(EVERY_PARTY_WORDS.en, EVERY_PARTY_WORDS.it)
  return wide
}
// ── end fix-pr-7 ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const OUTBOUND = {
  id: true,
  companyId: true,
  templateKey: true,
  recordType: true,
  recordId: true,
  to: true,
  cc: true,
  bcc: true,
  textKept: true,
  threadId: true,
  subject: true,
  status: true,
  attempts: true,
  lastError: true,
  queuedAt: true,
  sentAt: true,
  deliveredAt: true,
  bouncedAt: true,
  complainedAt: true,
  failedAt: true,
  failureCode: true,
  bounceKind: true,
  waitingFor: true,
  messageId: true,
  sesMessageId: true,
  withdrawnAt: true, // B-TH-048: a mail taken back is at the time it was
} as const satisfies Prisma.EmailOutboundSelect
type OutboundRow = Prisma.EmailOutboundGetPayload<{ select: typeof OUTBOUND }>

/** The time column of each status (the log's order and its from/to filter). */
const kindOf = (templateKey: string): DeliveryView['kind'] => (templateKey.startsWith('auth.') ? 'SIGN_IN' : templateKey === 'notifications.digest' ? 'DIGEST' : 'RECORD')

/** A record's chip: a person's record (sign-in mail, the digest) is never labelled by name here. */
async function recordRefOf(client: Client, cache: Map<string, string | null>, recordType: string | null, recordId: string | null): Promise<DeliveryView['record']> {
  if (!recordType || !recordId) return null
  if (recordType === 'User') return { type: recordType, id: recordId, label: null }
  const key = `${recordType}:${recordId}`
  if (!cache.has(key)) cache.set(key, await recordLabelOf(client, recordType, recordId))
  return { type: recordType, id: recordId, label: cache.get(key) ?? null }
}

/** The mail's state time filter: a mail counts at the time of its latest state, read from the status's own column. */
function atBetween(from: Date | undefined, to: Date | undefined): Prisma.EmailOutboundWhereInput {
  if (!from && !to) return {}
  return atRange({ ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) })
}
function atRange(range: { gte?: Date; lte?: Date; lt?: Date }): Prisma.EmailOutboundWhereInput {
  return {
    OR: [
      { status: { in: ['QUEUED', 'SENDING'] }, queuedAt: range },
      { status: 'SENT', sentAt: range },
      { status: 'DELIVERED', deliveredAt: range },
      { status: 'BOUNCED', bouncedAt: range },
      { status: 'COMPLAINED', complainedAt: range },
      { status: 'FAILED', failedAt: range },
      { status: 'WITHDRAWN', withdrawnAt: range }, // B-TH-048
    ],
  }
}

// ── N33: the filter bar of the log ──
/** The door of the log and of the blocked addresses, for the choices of their bars too: only the grants that reach every customer. */
export const deliveryDoor = (caller: CommandCaller): OfficeContext => {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const wide = { ...context, grants: everyCustomerActor(caller).grants }
  if (!holds(actorOf(wide), EMAIL_DELIVERY_VIEW)) throw new ForbiddenError()
  return wide
}
/** The mails the reader may see, and the companies that sent them. */
export const deliveryWall = (actor: Actor): Prisma.EmailOutboundWhereInput => scopeWhere(actor, EMAIL_DELIVERY_VIEW, SCOPE) as Prisma.EmailOutboundWhereInput
export const deliveryCompanies = (actor: Actor): Prisma.CompanyWhereInput => scopeWhere(actor, EMAIL_DELIVERY_VIEW, { company: 'id' }) as Prisma.CompanyWhereInput

const DIGEST = 'notifications.digest'
const KIND_WHERE: Readonly<Record<string, Prisma.EmailOutboundWhereInput>> = {
  SIGN_IN: { templateKey: { startsWith: 'auth.' } },
  DIGEST: { templateKey: DIGEST },
  RECORD: { NOT: { OR: [{ templateKey: { startsWith: 'auth.' } }, { templateKey: DIGEST }] } },
}

/** The mails that carried a one-off link, as the list's own mark says it: a link on the mail's record, to one of its addresses. */
async function carriedALink(client: Client): Promise<Prisma.EmailOutboundWhereInput> {
  const links = await client.oneOffLink.findMany({ where: { email: { not: null }, recordType: { not: 'User' } }, select: { recordType: true, recordId: true, email: true }, distinct: ['recordType', 'recordId', 'email'], orderBy: { createdAt: 'desc' }, take: 5000 })
  const byRecord = new Map<string, { recordType: string; recordId: string; emails: string[] }>()
  for (const link of links) {
    const key = `${link.recordType}:${link.recordId}`
    const entry = byRecord.get(key) ?? { recordType: link.recordType, recordId: link.recordId, emails: [] }
    entry.emails.push(link.email!.toLowerCase())
    byRecord.set(key, entry)
  }
  if (byRecord.size === 0) return { id: { in: [] } }
  return { recordId: { not: null }, recordType: { not: null }, OR: [...byRecord.values()].map(({ recordType, recordId, emails }) => ({ recordType, recordId, OR: [{ to: { hasSome: emails } }, { cc: { hasSome: emails } }] })) }
}

/** The bar's where, beside the scope; `but`: a field the tiles leave out (their own). */
async function logBarWhere(client: Client, actor: Actor, f: string | undefined, now: Date, but?: 'state'): Promise<Prisma.EmailOutboundWhereInput> {
  const asks = new Map(asksOf(actor, MAIL_LOG_FILTERS, f))
  if (but) asks.delete(but)
  const link = choiceOf(asks, 'link')
  const carried = link?.length === 1 ? await carriedALink(client) : null
  return filterWhere<typeof MAIL_LOG_FILTERS, Prisma.EmailOutboundWhereInput>(MAIL_LOG_FILTERS, asks, {
    state: (ask) => ({ status: { in: ask.values.flatMap((state) => STATUSES_OF[state as DeliveryState]) } }),
    kind: (ask) => ({ OR: ask.values.map((kind) => KIND_WHERE[kind]!) }),
    recordType: (ask) => ({ recordType: { in: [...ask.values] } }),
    // A mail without a record carried none: asked by its own name, since "not this record" leaves out a row that has no record at all.
    link: () => (carried === null ? {} : link![0] === 'yes' ? carried : { OR: [{ recordId: null }, { NOT: carried }] }),
    company: (ask) => ({ companyId: { in: [...ask.values] } }),
    when: (ask) => dayWhere<Prisma.EmailOutboundWhereInput>(ask, { today: businessDate(now), column: (range) => atRange(range ?? {}), zone: BUSINESS_TIME_ZONE }),
  })
}

/** The bar's where of the blocked addresses. */
const blockedBarWhere = (actor: Actor, f: string | undefined): Prisma.SuppressionWhereInput =>
  filterWhere<typeof BLOCKED_ADDRESS_FILTERS, Prisma.SuppressionWhereInput>(BLOCKED_ADDRESS_FILTERS, asksOf(actor, BLOCKED_ADDRESS_FILTERS, f), {
    reason: (ask) => ({ reason: { in: [...ask.values] as SuppressionReason[] } }),
    since: (ask) => dayWhere<Prisma.SuppressionWhereInput>(ask, { today: businessDate(new Date()), column: (at) => ({ at: at as never }), zone: BUSINESS_TIME_ZONE }),
  })
// ── end N33 ──

export interface DeliveryQuery {
  /** N33: the filter bar's term. */
  readonly f?: string | undefined
  readonly state?: DeliveryState | undefined
  readonly recordType?: string | undefined
  readonly recordId?: string | undefined
  readonly about?: 'INVOICES' | 'LINKS' | undefined
  readonly notGone?: 'true' | undefined
  readonly companyId?: string | undefined
  readonly from?: string | undefined
  readonly to?: string | undefined
  readonly before?: string | undefined
  readonly limit?: number | undefined
}

/** One-off links to these mails' recipients on their records: (record, address) → the link's purpose. */
async function linksOf(client: Client, rows: readonly OutboundRow[]): Promise<Map<string, string>> {
  const records = rows.filter((row) => row.recordType && row.recordId && row.recordType !== 'User')
  const out = new Map<string, string>()
  if (records.length === 0) return out
  const links = await client.oneOffLink.findMany({
    where: { OR: [...new Map(records.map((row) => [`${row.recordType}:${row.recordId}`, { recordType: row.recordType!, recordId: row.recordId! }])).values()] },
    select: { recordType: true, recordId: true, email: true, purpose: true },
  })
  for (const link of links) if (link.email) out.set(`${link.recordType}:${link.recordId}:${link.email.toLowerCase()}`, link.purpose)
  return out
}

/** Mails that reached nobody: failed, came back (also from a full mailbox), or wait for the factory's own mailbox. */
const NOT_GONE: Prisma.EmailOutboundWhereInput = { OR: [{ status: 'SENT', bounceKind: { not: null } }, { status: { in: ['FAILED', 'BOUNCED', 'COMPLAINED'] } }, { status: 'QUEUED', waitingFor: { not: null } }] }

/** An invitation that did not go: did a later one to the same person go? */
const linkWentLater = async (client: Client, { id, recordType, recordId, templateKey, queuedAt }: OutboundRow): Promise<boolean> =>
  (await client.emailOutbound.count({ where: { id: { not: id }, recordType, recordId, templateKey, queuedAt: { gte: queuedAt }, status: { in: ['SENT', 'DELIVERED'] } } })) > 0

const recipientsOf = (row: OutboundRow): string[] => [...row.to, ...row.cc, ...row.bcc]

/** What a person can do about it (again.ts): a mail on a record is kept with its text; a sign-in mail is not, so its person gets a new link. */
function againOf(actor: Actor, row: OutboundRow, goesTo: readonly string[], blocked: ReadonlySet<string>, now: Date): DeliveryView['again'] {
  if (row.status !== 'FAILED') return null
  // What it says is not true any more, or it is too old: a person writes a new one from the record. (Another address: they see both.)
  if (row.messageId !== null && ((isNotTrueAnyMore(row.failureCode) && row.failureCode !== 'ADDRESS_CHANGED') || now.getTime() - row.queuedAt.getTime() > MAX_AGAIN_AGE_MS)) return null
  const act = canGoAgain(row) ? (can(actor, EMAIL_SEND, { companyId: row.companyId }) ? 'SEND' : null) : row.templateKey === 'auth.invitation' ? 'NEW_LINK' : null
  // It would fail again while one of the addresses it goes to now is blocked: that comes first.
  return act && goesTo.some((address) => blocked.has(address.toLowerCase())) ? 'UNBLOCK' : act
}

/** GET /email/delivery. */
export async function listDelivery(caller: CommandCaller, query: DeliveryQuery, now: Date = new Date()): Promise<{ mails: DeliveryView[]; nextBefore: string | null; counts: Record<DeliveryState, number>; notGone: number; blocked: number }> {
  const actor = everyCustomerActor(caller) // fix-pr-7
  if (query.companyId && !can(actor, EMAIL_DELIVERY_VIEW, { companyId: query.companyId })) throw new ForbiddenError()
  const scope = scopeWhere(actor, EMAIL_DELIVERY_VIEW, SCOPE) as Prisma.EmailOutboundWhereInput
  const limit = query.limit ?? 50
  return caller.withClient(async (client) => {
    let linkWhere: Prisma.EmailOutboundWhereInput = {}
    if (query.about === 'LINKS') {
      const links = await client.oneOffLink.findMany({ where: { email: { not: null } }, select: { recordType: true, recordId: true }, distinct: ['recordType', 'recordId'], take: 5000 })
      linkWhere = links.length === 0 ? { id: { in: [] } } : { OR: links.map((link) => ({ recordType: link.recordType, recordId: link.recordId })) }
    }
    const filters: Prisma.EmailOutboundWhereInput[] = [
      scope,
      query.companyId ? { companyId: query.companyId } : {},
      query.state ? { status: { in: [...STATUSES_OF[query.state]] } } : {},
      query.recordType ? { recordType: query.recordType } : {},
      query.recordId ? { recordId: query.recordId } : {},
      query.about === 'INVOICES' ? { recordType: 'Invoice' } : {},
      linkWhere,
      query.notGone ? NOT_GONE : {},
      await logBarWhere(client, actor, query.f, now), // N33
      atBetween(query.from ? new Date(query.from) : undefined, query.to ? new Date(query.to) : undefined),
    ]
    if (query.before) {
      const anchor = await client.emailOutbound.findFirst({ where: { AND: [scope, { id: query.before }] }, select: { id: true, queuedAt: true } })
      if (!anchor) throw new ValidationError('No such mail to page from.', [{ path: 'querystring/before', ...inWords('Not a mail of this log.', 'Ricarica l’elenco.') }], 'Questa e-mail non c’è più: ricarica l’elenco.')
      filters.push({ OR: [{ queuedAt: { lt: anchor.queuedAt } }, { queuedAt: anchor.queuedAt, id: { lt: anchor.id } }] })
    }
    const rows = await client.emailOutbound.findMany({ where: { AND: filters }, select: OUTBOUND, orderBy: [{ queuedAt: 'desc' }, { id: 'desc' }], take: limit + 1 })
    const more = rows.length > limit
    const shown = more ? rows.slice(0, limit) : rows
    const labels = new Map<string, string | null>()
    const links = await linksOf(client, shown)
    const digests = shown.filter((row) => row.templateKey === 'notifications.digest').map((row) => row.id)
    const carried = digests.length === 0 ? [] : await client.notificationDelivery.groupBy({ by: ['emailOutboundId'], where: { emailOutboundId: { in: digests } }, _count: { _all: true } })
    const carriedBy = new Map(carried.map((row) => [row.emailOutboundId, row._count._all]))
    // Somebody of these has another address now: a person sends it there, so the old one is not asked about any more.
    const movedIn = new Map<string, Awaited<ReturnType<typeof movedOf>>>()
    for (const row of shown) if (canGoAgain(row) && can(actor, EMAIL_SEND, { companyId: row.companyId })) movedIn.set(row.id, await movedOf(client, row))
    // It came back, and the person's address was corrected since: the same words can go there.
    for (const row of shown) if (row.status === 'BOUNCED' && can(actor, EMAIL_SEND, { companyId: row.companyId })) movedIn.set(row.id, await movedAfterReturn(client, row))
    // Another mail server called its address wrong: a person decides.
    const blockable = new Set<string>()
    for (const row of shown) if (row.status === 'BOUNCED' && can(actor, EMAIL_SEND, { companyId: row.companyId }) && (await toBlock(client, row)).length > 0) blockable.add(row.id)
    const blockedNow = await suppressedAmong(client, shown.filter((row) => row.status === 'BOUNCED' || row.status === 'FAILED').flatMap((row) => recipientsOf(row).map((address) => address.toLowerCase())))
    const goesTo = (row: OutboundRow) => recipientsOf(withMoved(row, movedIn.get(row.id) ?? [])).map((address) => address.toLowerCase())
    const blockedOf = await suppressedAmong(client, shown.filter((row) => row.status === 'FAILED').flatMap(goesTo))
    const mails: DeliveryView[] = []
    for (const row of shown) {
      const full = can(actor, EMAIL_MANAGE, { companyId: row.companyId })
      const offered = row.status === 'BOUNCED' ? ((movedIn.get(row.id)?.length ?? 0) > 0 && now.getTime() - row.queuedAt.getTime() <= MAX_AGAIN_AGE_MS ? 'SEND' : blockable.has(row.id) ? 'BLOCK' : null) : againOf(actor, row, goesTo(row), blockedOf, now)
      // Somebody sent the same anew: this one would arrive a second time. (A new link went to this person: no other one is asked for.)
      const anew = row.status === 'BOUNCED' ? false : offered === 'SEND' ? await sentAnew(client, row) : offered === 'NEW_LINK' && (await linkWentLater(client, row))
      const again = anew ? null : offered
      const mayStop = row.status === 'QUEUED' && row.waitingFor !== null && can(actor, EMAIL_SEND, { companyId: row.companyId })
      const visible = [...row.to, ...row.cc]
      const link = visible.map((address) => links.get(`${row.recordType}:${row.recordId}:${address}`)).find((purpose) => purpose !== undefined) ?? null
      mails.push({
        id: row.id,
        companyId: row.companyId,
        kind: kindOf(row.templateKey),
        templateKey: row.templateKey,
        record: await recordRefOf(client, labels, row.recordType, row.recordId),
        to: visible.map((address) => (full ? address : maskAddress(address))),
        recipients: visible.length + row.bcc.length,
        fullAddresses: full,
        state: deliveryStateOf(row.status as OutboundStatus),
        status: row.status as OutboundStatus,
        at: toUtcIso(deliveryTimeOf({ ...row, status: row.status as OutboundStatus })),
        queuedAt: toUtcIso(row.queuedAt),
        attempts: row.attempts,
        problem: row.status === 'FAILED' || row.status === 'BOUNCED' || row.status === 'COMPLAINED' || row.lastError ? row.lastError : null,
        code: row.status === 'FAILED' ? failureCodeOf(row) : null,
        back: returnedWhyOf(row),
        blocked: recipientsOf(row).some((address) => blockedNow.has(address.toLowerCase())),
        waitingFor: row.waitingFor,
        again,
        mayStop,
        anew: anew || row.failureCode === 'SENT_ANEW',
        moved: again === 'SEND' && can(actor, THREADS_READ, { companyId: row.companyId }) ? (movedIn.get(row.id) ?? []).map(({ from, to }) => ({ from, to })) : [],
        subject: (mayStop || again === 'SEND') && can(actor, THREADS_READ, { companyId: row.companyId }) ? row.subject : null,
        link,
        notifications: row.templateKey === 'notifications.digest' ? (carriedBy.get(row.id) ?? 0) : null,
      })
    }
    const since = new Date(now.getTime() - 30 * DAY_MS)
    // N33: the tiles count under the bar but their own state; the last 30 days, unless the bar asks other days.
    const days = asksOf(actor, MAIL_LOG_FILTERS, query.f).has('when') ? {} : { queuedAt: { gte: since } }
    const grouped = await client.emailOutbound.groupBy({ by: ['status'], where: { AND: [scope, query.companyId ? { companyId: query.companyId } : {}, await logBarWhere(client, actor, query.f, now, 'state'), days] }, _count: { _all: true } })
    const counts = Object.fromEntries(DELIVERY_STATES.map((state) => [state, 0])) as Record<DeliveryState, number>
    for (const row of grouped) counts[deliveryStateOf(row.status as OutboundStatus)] += row._count._all
    const blocked = await client.suppression.count({ where: IN_FORCE })
    const notGone = await client.emailOutbound.count({ where: { AND: [scope, query.companyId ? { companyId: query.companyId } : {}, NOT_GONE, { queuedAt: { gte: since } }] } })
    return { mails, nextBefore: more ? shown[shown.length - 1]!.id : null, counts, notGone, blocked }
  })
}

// ---- blocked addresses ----------------------------------------------------------------------------------------------

const SUPPRESSION = { id: true, address: true, reason: true, detail: true, at: true, outboundId: true, liftedAt: true, liftedById: true, liftReason: true, version: true, updatedAt: true } as const satisfies Prisma.SuppressionSelect

/**
 * B-W2b-24: a block is lifted by its columns (liftedAt, liftedById, liftReason; B-W2b-03). A row B-W2a-41 lifted by moving
 * its address aside (`~unblocked:<id>:<address>`) counts as lifted too until the catch-up (./lift-catch-up.ts) moves it to
 * the columns: these two filters are every reader's.
 */
export const IN_FORCE: Prisma.SuppressionWhereInput = { liftedAt: null, NOT: { address: { startsWith: UNBLOCKED_PREFIX } } }
export const LIFTED: Prisma.SuppressionWhereInput = { OR: [{ liftedAt: { not: null } }, { address: { startsWith: UNBLOCKED_PREFIX } }] }
const isLifted = (row: Pick<SuppressionRow, 'liftedAt' | 'address'>): boolean => row.liftedAt !== null || isUnblocked(row.address)
type SuppressionRow = Prisma.SuppressionGetPayload<{ select: typeof SUPPRESSION }>

/** The blocked list is tenant-wide: any grant of email.delivery.view reads it. */
function mayReadBlocked(actor: Actor): void {
  if (!holds(actor, EMAIL_DELIVERY_VIEW)) throw new ForbiddenError()
}

/** Unblocking reaches every company's mail: email.delivery.unblock over every active company. */
async function mayUnblock(actor: Actor, client: Client): Promise<boolean> {
  if (!can(actor, EMAIL_DELIVERY_UNBLOCK, {})) return false
  const companies = await client.company.findMany({ where: { status: 'ACTIVE' }, select: { id: true } })
  return companies.every((company) => can(actor, EMAIL_DELIVERY_UNBLOCK, { companyId: company.id }))
}

async function blockedViews(client: Client, actor: Actor, rows: readonly SuppressionRow[]): Promise<BlockedView[]> {
  const mailIds = rows.flatMap((row) => (row.outboundId ? [row.outboundId] : []))
  const mails = mailIds.length === 0 ? [] : await client.emailOutbound.findMany({ where: { id: { in: mailIds } }, select: { id: true, companyId: true, recordType: true, recordId: true } })
  const mailOf = new Map(mails.map((mail) => [mail.id, mail]))
  // Rows lifted before B-W2b-24 (address moved aside) say who and why from their audit row until the catch-up moves them.
  const unblockedIds = rows.filter((row) => row.liftedAt === null && isUnblocked(row.address)).map((row) => row.id)
  const audits = unblockedIds.length === 0
    ? []
    : await client.auditLog.findMany({ where: { recordType: 'Suppression', recordId: { in: unblockedIds }, action: 'email.unblockAddress' }, select: { recordId: true, at: true, actorId: true, audience: true, reason: true }, orderBy: { at: 'desc' } })
  const auditOf = new Map<string, (typeof audits)[number]>()
  for (const audit of audits) if (!auditOf.has(audit.recordId)) auditOf.set(audit.recordId, audit)
  const full = holds(actor, EMAIL_MANAGE)
  const labels = new Map<string, string | null>()
  const out: BlockedView[] = []
  for (const row of rows) {
    const address = addressOfSuppression(row.address)
    const mail = row.outboundId ? mailOf.get(row.outboundId) : undefined
    const mayMail = mail !== undefined && can(actor, EMAIL_DELIVERY_VIEW, { companyId: mail.companyId })
    const audit = auditOf.get(row.id)
    out.push({
      id: row.id,
      address: full ? address : maskAddress(address),
      fullAddress: full,
      reason: row.reason as SuppressionReason,
      detail: row.detail,
      at: toUtcIso(row.at),
      mail: mail && mayMail ? { id: mail.id, companyId: mail.companyId, record: await recordRefOf(client, labels, mail.recordType, mail.recordId) } : null,
      unblocked: row.liftedAt
        ? { at: toUtcIso(row.liftedAt), byId: row.liftedById === SYSTEM_ACTOR_ID ? null : row.liftedById, reason: row.liftReason }
        : isUnblocked(row.address)
          ? { at: toUtcIso(audit?.at ?? row.updatedAt), byId: audit && audit.audience === 'OFFICE' ? audit.actorId : null, reason: audit?.reason ?? null }
          : null,
      version: row.version,
    })
  }
  return out
}

/** GET /email/blocked. */
export async function listBlocked(
  caller: CommandCaller,
  query: { state?: 'BLOCKED' | 'UNBLOCKED' | undefined; reason?: SuppressionReason | undefined; f?: string | undefined; before?: string | undefined; limit?: number | undefined },
): Promise<{ addresses: BlockedView[]; nextBefore: string | null; canUnblock: boolean }> {
  const actor = everyCustomerActor(caller) // fix-pr-7
  mayReadBlocked(actor)
  const limit = query.limit ?? 50
  return caller.withClient(async (client) => {
    const filters: Prisma.SuppressionWhereInput[] = [
      query.state === 'UNBLOCKED' ? LIFTED : IN_FORCE,
      query.reason ? { reason: query.reason } : {},
      blockedBarWhere(actor, query.f), // N33
    ]
    if (query.before) {
      const anchor = await client.suppression.findFirst({ where: { id: query.before }, select: { id: true, at: true } })
      if (!anchor) throw new ValidationError('No such address to page from.', [{ path: 'querystring/before', ...inWords('Not a row of this list.', 'Ricarica l’elenco.') }], 'Questo indirizzo non c’è più: ricarica l’elenco.')
      filters.push({ OR: [{ at: { lt: anchor.at } }, { at: anchor.at, id: { lt: anchor.id } }] })
    }
    const rows = await client.suppression.findMany({ where: { AND: filters }, select: SUPPRESSION, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: limit + 1 })
    const more = rows.length > limit
    const shown = more ? rows.slice(0, limit) : rows
    return { addresses: await blockedViews(client, actor, shown), nextBefore: more ? shown[shown.length - 1]!.id : null, canUnblock: await mayUnblock(actor, client) }
  })
}

const [unblocked] = deliveryEvents

/** email.unblockAddress: the row stays, its address moved aside; audited with the reason; email.address_unblocked. */
export async function unblockAddress(caller: CommandCaller, suppressionId: string, input: { version: number; reason: string }, idempotencyKey?: string): Promise<BlockedView> {
  const actor = everyCustomerActor(caller) // fix-pr-7
  mayReadBlocked(actor)
  const row = await caller.withClient(async (client) => {
    const found = isUuid(suppressionId) ? await client.suppression.findUnique({ where: { id: suppressionId }, select: SUPPRESSION }) : null
    if (!found) throw new NotFoundError('Blocked address not found.')
    if (!(await mayUnblock(actor, client))) throw new ForbiddenError()
    return found
  })
  const problems = unblockProblems({ address: isLifted(row) ? unblockedAddress(row.id, addressOfSuppression(row.address)) : row.address, reason: input.reason })
  if (problems.length > 0) throw new DomainError('conflict', problems[0]!.message, problems)
  const { result } = await command(
    caller,
    { name: 'email.unblockAddress', idempotencyKey, input: { suppressionId, ...input }, record: { type: 'Suppression', id: row.id, expectedVersion: input.version } },
    async ({ tx, audit, emit, now }) => {
      const current = await tx.suppression.findUniqueOrThrow({ where: { id: row.id }, select: SUPPRESSION })
      if (isLifted(current)) throw new DomainError('conflict', 'This address was unblocked already: mail may go to it.', [{ path: 'suppression/unblocked', message: 'unblocked' }], { en: 'This address was unblocked already: mail may go to it.', it: 'Questo indirizzo è già sbloccato: ora può ricevere e-mail.' })
      // B-W2b-24: the block is lifted in its columns (when, who, why); the row keeps its address and never changes again.
      const context = contextOf(caller)
      const liftedById = context.audience === 'office' ? context.actorId : SYSTEM_ACTOR_ID
      await tx.suppression.update({ where: { id: row.id }, data: { liftedAt: now, liftedById, liftReason: input.reason.trim() }, select: { id: true } })
      audit({ recordType: 'Suppression', recordId: row.id, companyId: null, before: { blocked: true, reason: current.reason }, after: { blocked: false }, reason: input.reason.trim() })
      emit(eventFor(unblocked, { subject: row.id, companyId: null, payload: { suppressionId: row.id, reason: current.reason as SuppressionReason } }))
      const saved = await tx.suppression.findUniqueOrThrow({ where: { id: row.id }, select: SUPPRESSION })
      const [view] = await blockedViews(tx, actor, [saved])
      return view!
    },
  )
  return result
}

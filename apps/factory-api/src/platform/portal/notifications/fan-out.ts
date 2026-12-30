import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
import { z } from 'zod'
import { batchGroupKey, GROUP_WINDOW_MS, groupKeyFor } from '@nexus/factory-domain/notifications/rules'
import { portalRecordUrl } from '@nexus/factory-domain/portal/home/links'
import { noticeFrequencyOf, PARTNER_MESSAGE_TEMPLATES, partnerSentence, saidByNoOtherMail } from '@nexus/factory-domain/portal/notifications/messages'
import { type PartnerEmailFrequency, type PartnerEmailTopic } from '@nexus/factory-domain/portal/notifications/topics'
import { isPartnerTaskKind, KIND_RULES } from '@nexus/factory-domain/portal/tasks/kinds'
import { command, type CommandCaller } from '../../../core/command'
import { serverClock, type Clock } from '../../../core/time'
import { defineHandler, type EventHandler } from '../../outbox/dispatch'
import { processEmail, type EmailRuntime } from '../../email-out/service'
import { latestOfGroup } from '../../notifications/store'
import { partyReaders } from '../tasks/people'
import { OWN_PAPER, logPartnerDeliveries, sendPartnerMail, unsubscribeKeyFor } from './mail'
// B-TH-080 (threads plan TH-6, thread-G11): the mail quotes the message we shared with the customer (never a note).
// th-backend-g step 2: with who wrote it, for the new-message mail's template.
import { partnerMessages } from '../../email-out/digest/message-text'
import { yoursOf } from '@nexus/factory-domain/portal/notifications/messages'
import { companyValues, fillMail, MAIL_EVENT_DEFINITIONS, type MailWords } from '@nexus/factory-domain/templates/mail'
import { mailTemplateOf } from '../../templates/active'
import { sendBackMailWords } from '../../../modules/sales/portal-returns/send-facts'
import { ownMailGoesTo } from '../../../modules/invoicing/presses/customer-hears'
import { settleNotifications } from '../../notifications/store'
import { PARTNER_RULES } from './rules'
import { hereNoticeWaitMs } from './rules/returns'
import { stageNoticeWaitMs } from '@nexus/factory-domain/production-brand/events' // B-MS-008
import { quietAskWaitMs } from '@nexus/factory-domain/approvals-out/quiet'
import { undoNoticeWaitMs } from '@nexus/factory-domain/portal/notifications/undo-wait'
import { preferencesOf } from './settings'
import { stillTheirs } from './still-theirs'
import { BUSINESS_TIME_ZONE } from '@nexus/factory-domain/core/time'

/**
 * The partner fan-out (B-W2b-167, PLT-148: "Partner notifications from outbox events, by e-mail as it happens or in a daily
 * or weekly digest"): the worker's handler `portalNotifications.fanOut` turns one outbox event into the notifications of the
 * partner people it concerns, by the rules of ./rules, in ONE system command keyed by the event (`portal-notify-<event id>`;
 * a replay answers from its receipt, and the rows insert with skipDuplicates on (person, event type, event id)).
 *
 * The readers are the party's people who could use the portal now (../tasks/people.ts partyReaders: portal ON, active, before
 * their end of access, roles reaching the record's company); each draft keeps those its rule says the record is for. A row
 * names the person's party (the database checks it), the record, the message key and params (never an amount, never an office
 * person), and joins its group (same person, record and category within 15 minutes; B-TH-045: same person, batch and category
 * when the draft names a batch). One `partner_notification.created` per
 * party tells its sessions to read their bell again.
 *
 * After it, in the mails' own queue (`partnerInstantMailHandler`, from that event: a bell never waits behind a mail): every row whose topic
 * the person gets AS IT HAPPENS (a transactional topic always) is mailed at once,
 * one mail per notification (./mail.ts), unless a mail about the same record already went to the same address in the last 10
 * minutes (the record's own mail: a sent PO, an invoice's courtesy copy, the link's mail of an ask for approval, a parcel's page and papers, which are
 * given a minute to go first); its delivery is
 * logged (EMAIL: SENT, SKIPPED or FAILED). Rows of a DAILY or WEEKLY topic wait for the summary (./digest.ts); OFF stays in the bell only.
 */

export const PARTNER_FAN_OUT_HANDLER = 'portalNotifications.fanOut'
const ALREADY_MAILED_MS = 10 * 60_000
/** The papers of a parcel are attached and mailed in some seconds after it left. */
const PARCEL_MAIL_FIRST_MS = 60_000

export const partnerFanOutEvents = (): string[] => [...new Set(PARTNER_RULES.flatMap((rule) => rule.events))].sort()

/** The e-mail topic of a kind's request (portal.task.opened takes its kind's). */
export const kindTopic = (kind: string): PartnerEmailTopic | null => (isPartnerTaskKind(kind) ? KIND_RULES[kind].topic : null)

interface Made {
  readonly id: string
  readonly userId: string
  readonly email: string
  readonly displayName: string
  readonly locale: 'it' | 'en'
  readonly guest: boolean
  readonly partyId: string
  readonly companyId: string
  readonly record: { readonly type: string; readonly id: string; readonly label: string }
  readonly messageKey: string
  readonly params: Prisma.InputJsonValue
  readonly anchor: string | null
  readonly frequency: PartnerEmailFrequency
}

export interface PartnerFanOutOptions {
  /** The key of the unsubscribe links (mail.ts unsubscribeKeyOf / unsubscribeKeyFor): the caller's, never read from the env here. */
  readonly unsubscribeKey: Buffer
  readonly runtime?: () => EmailRuntime
  readonly clock?: Clock
  /** The bell only: its mails follow in their own queue. Default: both, here. */
  readonly bellOnly?: boolean
}

/** One event's partner notifications and instant mails (the handler's work; tests call it). How many notifications were made. */
export async function partnerFanOut(caller: CommandCaller, event: Pick<EventEnvelope, 'eventId' | 'type'> & Partial<EventEnvelope>, options: PartnerFanOutOptions): Promise<number> {
  const rules = PARTNER_RULES.filter((rule) => rule.events.includes(event.type))
  if (rules.length === 0) return 0
  const envelope = event as EventEnvelope
  const { result, replayed } = await command(
    caller,
    { name: 'portalNotifications.fanOut', idempotencyKey: `portal-notify-${event.eventId}`, input: { eventId: event.eventId, type: event.type }, causationId: event.eventId },
    async (tools) => {
      const { tx, now } = tools
      const tenantId = 'tenantId' in tools.context ? tools.context.tenantId : null
      if (!tenantId) return [] as Made[]
      const made: Made[] = []
      const parties = new Map<string, number>()
      for (const rule of rules) {
        for (const draft of await rule.drafts({ tx, tenantId, now, event: envelope }, envelope.payload)) {
          const template = PARTNER_MESSAGE_TEMPLATES[draft.messageKey]
          const notice = { messageKey: draft.messageKey, recordLabel: draft.record.label, params: draft.params }
          for (const reader of await partyReaders(tx, tenantId, draft.partyId, draft.companyId, now)) {
            if (!draft.forReader(reader) || made.some((row) => row.userId === reader.personId)) continue
            const id = newId()
            // owr-s3-21: a label whose words differ by language: this reader's notice keeps the one of their own language (the bell,
            // their mail and their summary say it), never the language the office asked in.
            const record = draft.labels ? { ...draft.record, label: draft.labels[reader.locale] } : draft.record
            // B-TH-045: a batch of ours (one answer to several records) is one group per person and kind; else the record's group.
            const groupKey = draft.batchId ? batchGroupKey(draft.batchId, template.category) : groupKeyFor(await latestOfGroup(tx, reader.personId, draft.record.type, draft.record.id, template.category, new Date(now.getTime() - GROUP_WINDOW_MS)), id, now)
            const inserted = await tx.notification.createMany({
              data: [
                {
                  id,
                  userId: reader.personId,
                  partyId: reader.partyId,
                  companyId: draft.companyId,
                  category: template.category,
                  eventType: event.type,
                  eventId: event.eventId,
                  recordType: draft.record.type,
                  recordId: draft.record.id,
                  recordLabel: record.label,
                  anchor: draft.anchor,
                  messageKey: draft.messageKey,
                  params: draft.params as Prisma.InputJsonValue,
                  actorId: null,
                  groupKey,
                  createdAt: now,
                  updatedAt: now,
                },
              ],
              skipDuplicates: true,
            })
            if (inserted.count === 0) continue
            const stored = noticeFrequencyOf(notice, kindTopic, await preferencesOf(tx, reader.personId), reader.guest)
            made.push({ id, userId: reader.personId, email: reader.email, displayName: reader.displayName, locale: reader.locale, guest: reader.guest, partyId: reader.partyId, companyId: draft.companyId, record, messageKey: draft.messageKey, params: draft.params as Prisma.InputJsonValue, anchor: draft.anchor, frequency: stored })
            parties.set(reader.partyId, (parties.get(reader.partyId) ?? 0) + 1)
          }
        }
      }
      // What this event ends for good waits for nobody any more, in the bell and in the next summary.
      for (const rule of rules) if (rule.settles) await settleNotifications(tx, await rule.settles({ tx, tenantId, now, event: envelope }, envelope.payload), now)
      // The audit row names the event and how many were made per party: never the people or the words.
      tools.audit({ action: 'portalNotifications.fanOut', recordType: 'OutboxEvent', recordId: event.eventId, companyId: envelope.companyId ?? null, after: { eventType: event.type, rules: rules.map((rule) => rule.name), made: made.length, parties: Object.fromEntries(parties) } })
      for (const [partyId, count] of parties) {
        tools.emit({ type: 'partner_notification.created', subject: event.eventId, companyId: envelope.companyId ?? null, payload: { partyId, sourceEventId: event.eventId, sourceType: event.type, count } })
      }
      return made
    },
  )
  if (replayed) return 0
  if (options.bellOnly !== true) await mailInstant(caller, result, options)
  return result.length
}

export const PARTNER_INSTANT_MAIL_HANDLER = 'portalNotifications.instantMail'
const noticesMade = z.looseObject({ partyId: z.uuid(), sourceEventId: z.uuid() })

/** The instant mails of one party's notices of an event, made a moment ago: only of those no mail was tried for yet (a summary counts too), and only to people who may still come in and read it. */
export async function mailPartnerNotices(caller: CommandCaller, source: { readonly partyId: string; readonly eventId: string }, options: PartnerFanOutOptions): Promise<number> {
  const tenantId = caller.factoryContext && 'tenantId' in caller.factoryContext ? caller.factoryContext.tenantId : null
  if (!tenantId) return 0
  const made = await noticesToMail(caller, tenantId, { eventId: source.eventId, partyId: source.partyId, deliveries: { none: {} } }, options)
  await mailInstant(caller, made, options)
  return made.length
}

/**
 * The mail with the paper did not go after all (no mailbox, a refused or returned mail): who was to have it in place of our news gets the news by
 * mail now, unless they read it in the bell already. How many.
 */
export async function mailPaperNewsAfterAll(caller: CommandCaller, invoiceId: string, options: PartnerFanOutOptions): Promise<number> {
  const tenantId = caller.factoryContext && 'tenantId' in caller.factoryContext ? caller.factoryContext.tenantId : null
  if (!tenantId || (await caller.withClient((client) => ownMailGoesTo(client, invoiceId))) !== null) return 0
  const skipped = { channel: 'EMAIL', outcome: 'SKIPPED', detail: OWN_PAPER } as const
  const where: Prisma.NotificationWhereInput = { recordType: 'Invoice', recordId: invoiceId, messageKey: { in: [...PAPER_KEYS] }, partyId: { not: null }, readAt: null, doneAt: null, deliveries: { some: skipped, none: { OR: [{ channel: 'EMAIL', outcome: { not: 'SKIPPED' } }, { channel: 'EMAIL_DIGEST', outcome: 'SENT' }] } } }
  const made = await noticesToMail(caller, tenantId, where, options)
  await mailInstant(caller, made, options, true)
  return made.length
}

/**
 * The one mail of a parcel (its page and its papers) failed or came back after the news stood back for it: who was to have that mail gets the news by
 * mail now, unless they read it in the bell, another mail about the parcel reached them, or the goods are here again. How many.
 */
export async function mailParcelNewsAfterAll(caller: CommandCaller, outboundId: string, options: PartnerFanOutOptions): Promise<number> {
  const tenantId = caller.factoryContext && 'tenantId' in caller.factoryContext ? caller.factoryContext.tenantId : null
  if (!tenantId) return 0
  const lost = await caller.withClient(async (client) => {
    const mail = await client.emailOutbound.findUnique({ where: { id: outboundId }, select: { recordType: true, recordId: true, to: true, status: true, createdAt: true } })
    if (mail?.recordType !== 'Shipment' || !mail.recordId || !TOLD_NOTHING.some((status) => status === mail.status)) return null
    const shipment = await client.shipment.findUnique({ where: { id: mail.recordId }, select: { id: true, status: true, packageId: true } })
    if (!shipment || shipment.status === 'DRAFT' || shipment.status === 'PACKED') return null
    // The page and the papers may go in two mails, seconds apart: one that arrived told them.
    const from = new Date(mail.createdAt.getTime() - ALREADY_MAILED_MS)
    const others = await client.emailOutbound.findMany({ where: { recordId: shipment.id, status: { notIn: [...TOLD_NOTHING] }, to: { hasSome: mail.to }, createdAt: { gte: from } }, select: { to: true } })
    return { shipment, from, until: new Date(mail.createdAt.getTime() + ALREADY_MAILED_MS), to: mail.to.filter((address) => !others.some((other) => other.to.includes(address))) }
  })
  if (!lost || lost.to.length === 0) return 0
  const { shipment } = lost
  const made = await noticesToMail(
    caller,
    tenantId,
    {
      OR: [{ recordType: 'Shipment', recordId: shipment.id, messageKey: 'portal.shipment.shipped' }, ...(shipment.packageId ? [{ recordType: 'Package', recordId: shipment.packageId, messageKey: { in: [...LEAVING_PACKAGE_KEYS] } }] : [])],
      // Only the news that stood back for THIS mail: a message about the same parcel that fails days later brings no old news.
      createdAt: { gte: lost.from, lte: lost.until },
      partyId: { not: null },
      readAt: null,
      doneAt: null,
      deliveries: { some: { channel: 'EMAIL', outcome: 'SKIPPED', detail: OWN_MAIL }, none: { OR: [{ channel: 'EMAIL', outcome: { not: 'SKIPPED' } }, { channel: 'EMAIL_DIGEST', outcome: 'SENT' }] } },
    },
    options,
  )
  const theirs = made.filter((row) => lost.to.includes(row.email.toLowerCase()))
  await mailInstant(caller, theirs, options, true)
  return theirs.length
}

/** Notices that still want a mail, each with its reader as they are now (one who may not come in any more gets none). */
async function noticesToMail(caller: CommandCaller, tenantId: string, where: Prisma.NotificationWhereInput, options: PartnerFanOutOptions): Promise<Made[]> {
  const now = (options.clock ?? serverClock).now()
  return caller.withClient(async (client) => {
    const rows = await client.notification.findMany({
      where,
      orderBy: { id: 'asc' },
      select: { id: true, userId: true, partyId: true, companyId: true, recordType: true, recordId: true, recordLabel: true, messageKey: true, params: true, anchor: true },
    })
    const readers = new Map<string, Awaited<ReturnType<typeof partyReaders>>>()
    const found: Made[] = []
    for (const row of rows) {
      if (!row.partyId || !row.companyId) continue
      const known = readers.get(row.companyId) ?? (await partyReaders(client, tenantId, row.partyId, row.companyId, now))
      readers.set(row.companyId, known)
      const reader = known.find((entry) => entry.personId === row.userId)
      if (!reader || (await stillTheirs(client, reader, row.companyId, [row])).length === 0) continue
      const frequency = noticeFrequencyOf({ messageKey: row.messageKey, recordLabel: row.recordLabel, params: row.params as Record<string, unknown> }, kindTopic, await preferencesOf(client, row.userId), reader.guest)
      found.push({ id: row.id, userId: row.userId, email: reader.email, displayName: reader.displayName, locale: reader.locale, guest: reader.guest, partyId: row.partyId, companyId: row.companyId, record: { type: row.recordType, id: row.recordId, label: row.recordLabel }, messageKey: row.messageKey, params: row.params as Prisma.InputJsonValue, anchor: row.anchor, frequency })
    }
    return found
  })
}

/** The worker's handler of those mails (background.ts). */
export function partnerInstantMailHandler(options: Omit<PartnerFanOutOptions, 'unsubscribeKey' | 'bellOnly'> & { readonly cookieSecret: () => string }): EventHandler {
  const { cookieSecret, ...rest } = options
  return defineHandler({
    name: PARTNER_INSTANT_MAIL_HANDLER,
    queue: 'mail-sends', // it visits the mail service itself
    events: ['partner_notification.created'],
    // Goods that left: the one mail with the parcel's page and the papers goes first, to who is to have it. They get no second mail about the same parcel.
    delayMs: (event) => ((event.payload as { readonly sourceType?: string }).sourceType === 'shipment.status_changed' ? PARCEL_MAIL_FIRST_MS : 0),
    async handle(event, tools) {
      const { partyId, sourceEventId } = noticesMade.parse(event.payload)
      await mailPartnerNotices(tools.caller, { partyId, eventId: sourceEventId }, { ...rest, unsubscribeKey: unsubscribeKeyFor(cookieSecret()) })
    },
  })
}

const PAPER_KEYS: readonly string[] = ['portal.invoice.issued', 'portal.credit_note.issued']

/** The worker's handler of a mail with papers that did not go (background.ts): an invoice's, a parcel's; in the mails' own queue. */
export function paperMailNotGoneHandler(options: Omit<PartnerFanOutOptions, 'unsubscribeKey' | 'bellOnly'> & { readonly cookieSecret: () => string }): EventHandler {
  const { cookieSecret, ...rest } = options
  return defineHandler({
    name: 'portalNotifications.paperMailNotGone',
    queue: 'mail-sends',
    events: ['money_press.moved', 'email.status_changed'],
    async handle(event, tools) {
      const { recordId, recordType, kind, status, outboundId } = event.payload as { recordId?: string | null; recordType?: string | null; kind?: string; status?: string; outboundId?: string }
      const mailOptions = { ...rest, unsubscribeKey: unsubscribeKeyFor(cookieSecret()) }
      const over = event.type === 'money_press.moved' ? kind === 'INVOICE_SEND' && status === 'DONE' : recordType === 'Invoice' && (status === 'FAILED' || status === 'BOUNCED')
      if (over && recordId) await mailPaperNewsAfterAll(tools.caller, recordId, mailOptions)
      if (recordType === 'Shipment' && outboundId && (status === 'FAILED' || status === 'BOUNCED')) await mailParcelNewsAfterAll(tools.caller, outboundId, mailOptions)
    },
  })
}
/** A mail that failed, came back or was taken back told nobody anything. */
const TOLD_NOTHING = ['FAILED', 'BOUNCED', 'WITHDRAWN'] as const
const OWN_MAIL = "the record's own mail reached this address a moment ago"
const LEAVING_PACKAGE_KEYS: readonly string[] = ['portal.package.left', 'portal.package.box_left']
const SEND_BACK_KEYS: readonly string[] = ['portal.return.authorised', 'portal.return.now_send', 'portal.return.new_day']

/** The shipment whose leaving made this notice of a package. */
async function shipmentToldBy(client: FactoryClient, noticeId: string): Promise<string[]> {
  const notice = await client.notification.findUnique({ where: { id: noticeId }, select: { eventId: true } })
  const event = notice ? await client.outboxEvent.findUnique({ where: { id: notice.eventId }, select: { payload: true } }) : null
  const shipmentId = (event?.payload as { readonly shipmentId?: unknown } | null | undefined)?.shipmentId
  return typeof shipmentId === 'string' ? [shipmentId] : []
}

/** The instant mails of what the fan-out made (see the module comment). A failure is logged as FAILED, never thrown. */
async function mailInstant(caller: CommandCaller, made: readonly Made[], options: PartnerFanOutOptions, afterAll = false): Promise<void> {
  const instant = made.filter((row) => row.frequency === 'INSTANT')
  if (instant.length === 0) return
  const runtime = (options.runtime ?? processEmail)()
  const tenantId = caller.factoryContext && 'tenantId' in caller.factoryContext ? caller.factoryContext.tenantId : ''
  for (const row of instant) {
    // EmailOutbound rows carry their command's time (the server's, the record's own send included).
    const since = new Date(Date.now() - ALREADY_MAILED_MS)
    const already = !afterAll && !saidByNoOtherMail({ messageKey: row.messageKey, recordLabel: row.record.label, params: row.params }) && (await caller.withClient(async (client) => {
      // The mail of an ask for approval is about the link it carries: it is the request's own mail all the same (see the status below).
      const links = row.record.type === 'ApprovalRequest' ? await client.oneOffLink.findMany({ where: { recordType: row.record.type, recordId: row.record.id, purpose: 'APPROVAL' }, select: { id: true } }) : []
      // A box of a package leaves as its own shipment: the mail with the page and the papers of that one, never of a box that left before.
      const parcels = LEAVING_PACKAGE_KEYS.includes(row.messageKey) ? await shipmentToldBy(client, row.id) : []
      return client.emailOutbound.findFirst({ where: { recordId: { in: [row.record.id, ...links.map((link) => link.id), ...parcels] }, status: { notIn: [...TOLD_NOTHING] }, to: { has: row.email.toLowerCase() }, createdAt: { gte: since } }, select: { id: true } })
    }))
    // "Invoice and send": the paper's own mail, with its PDF, is on its way to this very address.
    const ownPaper = !afterAll && PAPER_KEYS.includes(row.messageKey) && (await caller.withClient((client) => ownMailGoesTo(client, row.record.id))) === row.email.toLowerCase()
    let outcome: { outcome: 'SENT' | 'SKIPPED' | 'FAILED'; outboundId: string | null; detail: string | null }
    // fix-pg-2 (th-backend-g step 2): the sender's own reason first — their receipt mail is also "the record's own mail" a moment
    // ago, and the delivery log says which skip it was.
    if (row.messageKey === 'portal.request.received' && (await sentTheRequest(caller, row.record.id, row.userId))) {
      // th-backend-g step 2: the person who sent the request gets its receipt mail (modules/sales/inquiries/receipt.ts), not this notice.
      outcome = { outcome: 'SKIPPED', outboundId: null, detail: 'the person who sent the request gets its receipt mail' }
    } else if (ownPaper) {
      outcome = { outcome: 'SKIPPED', outboundId: null, detail: OWN_PAPER }
    } else if (already) {
      outcome = { outcome: 'SKIPPED', outboundId: null, detail: OWN_MAIL }
    } else {
      const company = await caller.withClient((client) => client.party.findUnique({ where: { id: row.partyId }, select: { code: true } }))
      const companyName = await caller.withClient((client) => client.company.findUnique({ where: { id: row.companyId }, select: { legalName: true, tradeName: true, timezone: true } }))
      const sentence = partnerSentence({ messageKey: row.messageKey, recordLabel: row.record.label, params: row.params }, row.locale, companyName ? (companyName.tradeName ?? companyName.legalName) : '', companyName?.timezone ?? BUSINESS_TIME_ZONE)
      const link = portalRecordUrl(runtime.webOrigin, company?.code ?? row.partyId, row.record.type, row.record.id, row.anchor)
      // B-TH-080: only a message shared with this person's own customer.
      const shared = (await caller.withClient((client) => partnerMessages(client, row.partyId, [{ id: row.id, anchor: row.anchor }]))).get(row.id) ?? null
      const quote = shared?.quote ?? null
      // Our yes to a return: what goes in the parcel, and where to.
      const facts = SEND_BACK_KEYS.includes(row.messageKey) ? await caller.withClient((client) => sendBackMailWords(client, row.record.id, row.locale)) : null
      // th-backend-g step 2 (B-TH-279): a new message reads the e-mail template thread.message_posted (the company's version in use in
      // the person's language, else every company's, else the code's words), filled with what the portal shows them.
      const words = row.messageKey === 'portal.message.posted' && companyName ? await messageWords(caller, row, { link, quote, authorName: shared?.authorName ?? null, company: companyName }) : null
      try {
        outcome = await sendPartnerMail(caller, { tenantId, companyId: row.companyId, person: { id: row.userId, email: row.email, displayName: row.displayName, locale: row.locale, partyId: row.partyId, guest: row.guest }, body: words ? { kind: 'templated', notificationId: row.id, words, link } : { kind: 'notification', item: { notificationId: row.id, sentence, link, quote, facts } }, runtime, unsubscribeKey: options.unsubscribeKey, ...(options.clock ? { clock: options.clock } : {}) })
      } catch (error) {
        outcome = { outcome: 'FAILED', outboundId: null, detail: (error as Error).name === 'NoSenderError' ? 'the tenant has no verified sending identity' : 'the mail could not be made' }
      }
    }
    await logPartnerDeliveries(caller, {
      key: `portal-instant-${row.id}${afterAll ? '-after-all' : ''}`,
      channel: 'EMAIL',
      rows: [{ notificationId: row.id, outcome: outcome.outcome, emailOutboundId: outcome.outboundId, detail: outcome.detail }],
      audit: { recordType: 'Notification', recordId: row.id, after: { outcome: outcome.outcome, ...(outcome.outboundId ? { emailOutboundId: outcome.outboundId } : {}) } },
    })
  }
}

// ---- th-backend-g step 2 (B-TH-279: the new mail templates are read; the receipt goes to the person who sent the request) -----------
/** Whether this person sent the request from the portal (its making's audit row names them: the receipt mail is theirs). */
async function sentTheRequest(caller: CommandCaller, inquiryId: string, userId: string): Promise<boolean> {
  const made = await caller.withClient((client) => client.auditLog.findFirst({ where: { recordType: 'Inquiry', recordId: inquiryId, action: 'sales.inquiries.fromPortal' }, select: { actorId: true } }))
  return made?.actorId === userId
}

/**
 * The words of a new message's mail for one portal person: the template thread.message_posted in use in their language (the company's
 * own, else every company's), else the code's, filled with what their portal shows — the record by its customer's own words ("your
 * order 12", never the office's series), who wrote (the name the portal shows, else the company's), the shared message (its quote),
 * the portal link, the person's name, the company's names. Never an office note: `quote` is cut per reader (B-TH-080).
 */
async function messageWords(caller: CommandCaller, row: Made, facts: { readonly link: string; readonly quote: string | null; readonly authorName: string | null; readonly company: { readonly legalName: string; readonly tradeName: string | null } }): Promise<MailWords> {
  const template = await caller.withClient((client) => mailTemplateOf(client, caller.factoryContext, { companyId: row.companyId, event: 'thread.message_posted', language: row.locale }))
  const company = companyValues(facts.company)
  const { yours } = yoursOf({ messageKey: row.messageKey, recordLabel: row.record.label, params: row.params }, row.locale)
  return fillMail(template ?? MAIL_EVENT_DEFINITIONS['thread.message_posted'].words[row.locale], {
    ...company,
    'record.label': yours,
    'author.name': facts.authorName ?? company['company.name'] ?? null,
    message: facts.quote,
    link: facts.link,
    'contact.name': row.displayName,
  })
}
// ---- end th-backend-g step 2

/**
 * The worker's handler. `cookieSecret` is read when an event is handled (background.ts loads its env after the lists). B-MS-008
 * (Owner D4): a stage set by hand (`brand_production.stage_reached` with `byHand`) waits its 10-minute undo window before its notice
 * is made — the rule's own check then tells the stage only while the customer still reads it, so a Clear or a Change inside the window
 * is never told; a quiet ask's task (`partner_task.opened` with `quiet`: factory-domain approvals-out/quiet) waits the same ten minutes,
 * and one closed by then tells nobody; an act with an Undo (an order confirmed, a shipment that left …: factory-domain
 * portal/notifications/undo-wait) waits 12 seconds, and one taken back by then is never told; every other event is handled at once.
 */
export function partnerNotificationsHandler(options: Omit<PartnerFanOutOptions, 'unsubscribeKey' | 'bellOnly'> & { readonly cookieSecret: () => string }): EventHandler {
  const { cookieSecret, ...rest } = options
  return defineHandler({
    name: PARTNER_FAN_OUT_HANDLER,
    events: partnerFanOutEvents(),
    delayMs: (event, now) => Math.max(stageNoticeWaitMs(event, now), quietAskWaitMs(event, now), undoNoticeWaitMs(event, now), hereNoticeWaitMs(event, now)), // B-MS-008; a quiet ask's notice; the Undo's seconds; the warehouse's Undo of a parcel
    async handle(event, tools) {
      await partnerFanOut(tools.caller, event, { ...rest, bellOnly: true, unsubscribeKey: unsubscribeKeyFor(cookieSecret()) })
    },
  })
}


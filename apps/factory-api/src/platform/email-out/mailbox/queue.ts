import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { events as emailEvents } from '@nexus/factory-domain/email/events'
import { DAY_WINDOW_MS, fitsToday, isNoAnswerProblem, isNotTakenProblem, isPublicMail, isSignInProblem, mailTurnOf, MAX_PUBLIC_A_DAY, MAX_WAIT_MS, nextTurnAt, NO_ANSWER_REST_MS, NO_ANSWER_SAID_MS, NOT_NOW_REST_MS, NOT_TAKEN_SAID, turnLimit, type EmailFailureCode, type EmailWaitReason, type MailboxProblem, type MailTurn } from '@nexus/factory-domain/email/mailbox'
import type { OutboundStatus } from '@nexus/factory-domain/email/rules'
import { eventFor } from '@nexus/factory-domain/events/define'
import type { FactoryDatabase } from '@nexus/factory-db'
import { callerFor, COMMAND_SETTINGS, runCommand, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import type { Log } from '../../../core/queue'
import type { Clock } from '../../../core/time'
import { processEmail } from '../service'
import { problemOf } from './said'
import { activeTenants, asSystem, systemContext } from '../../outbox/system'
import { mailboxOf, makeSenders, markSenders, restsUntil, senderStateOf, sendersMissing, stopOf, writeSettings, type Mailbox } from './account'

/**
 * The queue of the factory's own mailbox. A mailbox sends some hundred mails a day, and it can be paused or stop letting us in:
 *
 *   hold      asked for each mail before it is claimed (outbound.ts): may it go now? Every person a mail goes to in the last 24
 *             hours counts. The day's last mails are kept for invitations and links, and the codes have a number of their own (factory-domain
 *             email/mailbox).
 *   wait      a mail on a record's thread waits in the queue (its text is kept: waitingFor, waitingSince); a mail whose text is
 *             never kept (a sign-in link, a notice) cannot, so it did not go, and says why.
 *   go on     the scheduler (every 5 minutes), and at once "Go on" and "Connect", let the oldest go while the day has room.
 *   slower    it closes the line in the middle of a mail: that mail rests a quarter of an hour, all the others some minutes.
 *   silence   nobody answers at the mail service: the mails wait, one sign-in is tried again every five minutes, and after ten minutes
 *             it is said (the bell, and no window says "sent" any more). An answer ends it and everything goes on.
 *   too long  after three days a mail did not go: a person decides (Send again).
 *
 * SES accounts are untouched: nothing here looks at a mail of theirs.
 */

type Db = FactoryClient | CommandTx | Prisma.TransactionClient
const [queued, statusChanged, , mailboxChanged] = emailEvents

export interface SentLately {
  readonly at: Date
  readonly recipients: number
  /** Asked for by somebody without a login (a code, a forgotten password). */
  readonly isPublic: boolean
}

/** The mails that left from the mailbox's address in the last 24 hours (and those leaving now), oldest first. */
export async function sentLately(db: Db, address: string, now: Date): Promise<SentLately[]> {
  const since = new Date(now.getTime() - DAY_WINDOW_MS)
  const rows = await db.$queryRaw<{ at: Date; recipients: number; templateKey: string; createdById: string | null }[]>`
    SELECT coalesce("sentAt", ${now}::timestamptz) AS at, cardinality("to") + cardinality("cc") + cardinality("bcc") AS recipients, "templateKey", "createdById"
      FROM "EmailOutbound"
     WHERE "fromAddress" = ${address} AND ("sentAt" > ${since} OR ("status" = 'SENDING' AND "claimedUntil" > ${now}))
     ORDER BY 1`
  return rows.map((row) => ({ at: row.at, recipients: row.recipients, isPublic: isPublicMail({ templateKey: row.templateKey, byOffice: row.createdById !== null }) }))
}
const usedBy = (sent: readonly SentLately[]): number => sent.reduce((sum, mail) => sum + mail.recipients, 0)
const usedByPublic = (sent: readonly SentLately[]): number => usedBy(sent.filter((mail) => mail.isPublic))

export interface HeldMail {
  readonly id: string
  readonly templateKey: string
  readonly messageId: string | null
  readonly to: readonly string[]
  readonly cc: readonly string[]
  readonly bcc: readonly string[]
  /** The person of the office who sent it; null: the app itself, or somebody without a login. */
  readonly createdById: string | null
  /** Its whole text is kept, so it can go later (outbound.ts isKept). */
  readonly kept: boolean
}

type Turned = Pick<HeldMail, 'templateKey' | 'messageId' | 'createdById' | 'kept'>
const turnOf = (mail: Turned): MailTurn => mailTurnOf({ templateKey: mail.templateKey, onThread: mail.messageId !== null, canWait: mail.kept, byOffice: mail.createdById !== null })

/** Why this mail may not go now from the mailbox, or null. */
export async function holdOf(db: Db, mailbox: Mailbox, mail: HeldMail, now: Date): Promise<EmailWaitReason | null> {
  const stop = stopOf(mailbox, now)
  const turn = turnOf(mail)
  // Nobody answered a moment ago: papers rest a little; what cannot wait is tried all the same.
  const tries = stop === 'NO_ANSWER' && !mailbox.settings.silence?.saidAt && turn !== 'NORMAL' && turn !== 'LAST'
  if (stop && !tries) return stop
  const sent = await sentLately(db, mailbox.settings.address, now)
  return fitsToday({ used: usedBy(sent), usedPublic: usedByPublic(sent), dailyLimit: mailbox.settings.dailyLimit, recipients: mail.to.length + mail.cc.length + mail.bcc.length, turn }) ? null : 'DAILY_LIMIT'
}

/** Why a mail that cannot wait did not go, as its code and in words for the record. */
export function heldWords(hold: EmailWaitReason, mailbox: Pick<Mailbox, 'settings'>): { readonly code: EmailFailureCode; readonly words: string } {
  if (hold === 'PAUSED') return { code: 'PAUSED', words: 'the mailbox is paused' }
  if (hold === 'DAILY_LIMIT') return { code: 'DAILY_LIMIT', words: "the mailbox's mails of the last 24 hours are used up" }
  if (hold === 'NO_ANSWER') return { code: mailbox.settings.silence?.problem ?? 'NOT_REACHED', words: 'the mail service does not answer' }
  return { code: mailbox.settings.problem ?? 'OTHER', words: 'the mail service does not let the factory in' }
}

/** Has somebody without a login asked for this person's mails too often today (a sign-in code again and again)? What the office sent never counts. */
export async function tooManyAsked(db: Db, mail: Pick<HeldMail, 'templateKey' | 'to' | 'createdById'> & { readonly id: string | null }, now: Date): Promise<boolean> {
  if (!isPublicMail({ templateKey: mail.templateKey, byOffice: mail.createdById !== null })) return false
  const since = new Date(now.getTime() - DAY_WINDOW_MS)
  const rows = await db.emailOutbound.findMany({ where: { ...(mail.id ? { id: { not: mail.id } } : {}), to: { hasSome: [...mail.to] }, sentAt: { gt: since }, createdById: null }, select: { templateKey: true } })
  return rows.filter((row) => isPublicMail({ templateKey: row.templateKey, byOffice: false })).length >= MAX_PUBLIC_A_DAY
}

/**
 * What the mail service said when it did not take a mail (or a test): kept on the account, and every company's sender follows, so
 * nothing says "sent" meanwhile. A sign-in answer stops the mailbox until a person connects it again; "enough for today" rests it; no
 * answer at all is a silence, said once it has lasted. `keyId`: the key the try was made with — an answer to an older key says nothing
 * about the mailbox a person has just connected again. `mailId`: the mail it did not take.
 */
export async function recordStop(tools: CommandTools, accountId: string, problem: MailboxProblem, keyId: string | null, mailId?: string): Promise<void> {
  const { tx, now } = tools
  const mailbox = await mailboxOf(tx)
  const said = mailbox && mailbox.id === accountId && mailbox.credentialsSecretId === keyId ? newsOf(mailbox, problem, now, mailId) : null
  if (!mailbox || !said) {
    tools.audit({ action: 'email.mailboxSaid', recordType: 'IntegrationAccount', recordId: accountId, after: { problem, unchanged: true } })
    return
  }
  const settings = await writeSettings(tx, mailbox, said.settings)
  if (said.change === 'STOPPED' || said.change === 'NO_ANSWER') await markSenders(tx, accountId, senderStateOf({ ...mailbox, settings }, now), now)
  tools.audit({ action: 'email.mailboxSaid', recordType: 'IntegrationAccount', recordId: accountId, before: { problem: mailbox.settings.problem }, after: { problem, ...(said.change ? { change: said.change } : {}) } })
  if (said.change) tools.emit(eventFor(mailboxChanged, { subject: accountId, companyId: null, payload: { accountId, change: said.change, problem } }))
}

/** What changes on the account for this answer, and what is told; null: known already, or nothing about the mailbox itself. */
function newsOf(mailbox: Mailbox, problem: MailboxProblem, now: Date, mailId: string | undefined): { readonly settings: Partial<Mailbox['settings']>; readonly change: 'STOPPED' | 'NO_ANSWER' | 'LIMIT' | 'REFUSES' | null } | null {
  const { settings } = mailbox
  const at = toUtcIso(now)
  if (isSignInProblem(problem)) return isSignInProblem(settings.problem) ? null : { settings: { problem, problemAt: at, silence: null }, change: 'STOPPED' }
  if (problem === 'DAILY_LIMIT') return restsUntil(settings, now) ? null : { settings: { limitHitAt: at, fullSaidAt: at }, change: 'LIMIT' }
  if (isNotTakenProblem(problem)) {
    // Different mails: one that is tried again and again is about itself.
    const known = settings.notTaken
    // "Too fast" is about all of them: the mailbox rests as after a try without an answer, and nobody is told of so short a rest.
    const slow = problem === 'TOO_FAST' ? { slowUntil: toUtcIso(new Date(now.getTime() + NO_ANSWER_REST_MS)) } : null
    if (!mailId || known?.saidAt || known?.mails.includes(mailId)) return slow && { settings: slow, change: null }
    const mails = [...(known?.mails ?? []), mailId]
    const says = mails.length >= NOT_TAKEN_SAID
    return { settings: { ...slow, notTaken: { mails, since: known?.since ?? at, saidAt: says ? at : null } }, change: says ? 'REFUSES' : null }
  }
  if (!isNoAnswerProblem(problem) || isSignInProblem(settings.problem)) return null
  const since = settings.silence?.since ?? at
  const lasts = now.getTime() - Date.parse(since) >= NO_ANSWER_SAID_MS
  const saidAt = settings.silence?.saidAt ?? (lasts ? at : null)
  return { settings: { silence: { since, triedAt: at, problem, saidAt } }, change: saidAt === at && settings.silence?.saidAt !== at ? 'NO_ANSWER' : null }
}

/**
 * It took a mail, or let us in after a silence: what was wrong is over. After a silence what waited goes; what was said is said to be over.
 * `took`: a mail was really taken (a sign-in alone says nothing about mails that were not). Inside a command.
 */
export async function answersAgain(tools: CommandTools, accountId: string, took: boolean): Promise<number> {
  const mailbox = await mailboxOf(tools.tx)
  const known = mailbox && mailbox.id === accountId ? mailbox.settings : null
  const notTaken = took ? (known?.notTaken ?? null) : null
  if (!mailbox || !known || (!known.silence && !notTaken)) {
    tools.audit({ action: 'email.mailboxAnswers', recordType: 'IntegrationAccount', recordId: accountId, after: { unchanged: true } })
    return 0
  }
  const settings = await writeSettings(tools.tx, mailbox, { silence: null, ...(notTaken ? { notTaken: null } : {}) })
  if (known.silence) await markSenders(tools.tx, accountId, senderStateOf({ ...mailbox, settings }, tools.now), tools.now)
  const gone = known.silence ? await letWaitingGo(tools, { ...mailbox, settings }) : 0
  tools.audit({ action: 'email.mailboxAnswers', recordType: 'IntegrationAccount', recordId: accountId, before: { silentSince: known.silence?.since ?? null, problem: known.silence?.problem ?? null, notTaken: notTaken?.mails.length ?? 0 }, after: { silentSince: null, gone } })
  if (known.silence?.saidAt || notTaken?.saidAt) tools.emit(eventFor(mailboxChanged, { subject: accountId, companyId: null, payload: { accountId, change: 'RESUMED', problem: null } }))
  return gone
}

/** How long nobody is told again that the day is full. */
const FULL_SAID_MS = 20 * 60 * 60_000

/**
 * The first mail of a day that found no room any more: said once (a bell, a row on Today), so somebody can raise the limit. Papers wait and
 * go by themselves; a code did not go, nor did a mail with a link: two other sentences. A notice also stands on the screen: nothing is said.
 */
export async function sayFull(tools: Pick<CommandTools, 'tx' | 'now' | 'emit'>, { id }: Pick<Mailbox, 'id'>, mail: Turned): Promise<void> {
  const turn = turnOf(mail)
  const mailbox = turn === 'LAST' ? null : await mailboxOf(tools.tx)
  if (!mailbox || mailbox.id !== id) return
  const [change, key] = turn === 'PUBLIC' ? (['CODES', 'codesSaidAt'] as const) : turn === 'NORMAL' ? (['LIMIT', 'fullSaidAt'] as const) : (['LINKS', 'linksSaidAt'] as const)
  const saidAt = mailbox.settings[key]
  if (saidAt && tools.now.getTime() - Date.parse(saidAt) < FULL_SAID_MS) return
  await writeSettings(tools.tx, mailbox, { [key]: toUtcIso(tools.now) })
  tools.emit(eventFor(mailboxChanged, { subject: mailbox.id, companyId: null, payload: { accountId: mailbox.id, change, problem: 'DAILY_LIMIT' } }))
}

/** The waiting mails that may go now, oldest first, while the day has room: back to the worker. Inside a command. */
export async function letWaitingGo(tools: Pick<CommandTools, 'tx' | 'now' | 'emit'>, mailbox: Mailbox): Promise<number> {
  const { tx, now } = tools
  if (stopOf(mailbox, now)) return 0
  const waiting = await tx.emailOutbound.findMany({
    // One its service would not take now rests a quarter of an hour, alone.
    where: { status: 'QUEUED', identity: { accountId: mailbox.id }, OR: [{ waitingFor: { not: null, notIn: ['NOT_NOW'] } }, { waitingFor: 'NOT_NOW', updatedAt: { lt: new Date(now.getTime() - NOT_NOW_REST_MS) } }] },
    orderBy: [{ queuedAt: 'asc' }, { id: 'asc' }],
    take: 200,
    select: { id: true, companyId: true, threadId: true, messageId: true, to: true, cc: true, bcc: true },
  })
  const sent = await sentLately(tx, mailbox.settings.address, now)
  let used = usedBy(sent)
  let gone = 0
  for (const mail of waiting) {
    const recipients = mail.to.length + mail.cc.length + mail.bcc.length
    // One that does not fit now (to many people) waits on, and never holds up those behind it.
    if (!mail.threadId || !mail.messageId || !fitsToday({ used, usedPublic: usedByPublic(sent), dailyLimit: mailbox.settings.dailyLimit, recipients, turn: 'NORMAL' })) continue
    used += recipients
    await tx.emailOutbound.update({ where: { id: mail.id }, data: { waitingFor: null }, select: { id: true } }) // since when it waited stays: three days in all
    tools.emit(eventFor(queued, { subject: mail.id, companyId: mail.companyId, payload: { outboundId: mail.id, threadId: mail.threadId, messageId: mail.messageId } }))
    gone++
  }
  return gone
}

/** Mails that waited too long, or whose mailbox is gone: they did not go. Inside a command. */
export async function endWaiting(tools: Pick<CommandTools, 'tx' | 'now' | 'emit' | 'audit'>, where: Prisma.EmailOutboundWhereInput, code: EmailFailureCode, words: string): Promise<number> {
  const { tx, now } = tools
  let ended = 0
  // All of them, however many: a mail left waiting for a mailbox that is gone would never be looked at again.
  for (;;) {
    const rows = await tx.emailOutbound.findMany({ where: { AND: [{ status: 'QUEUED', waitingFor: { not: null } }, where] }, select: { id: true, companyId: true, threadId: true, recordType: true, recordId: true, waitingFor: true }, orderBy: [{ queuedAt: 'asc' }, { id: 'asc' }], take: 500 })
    if (rows.length === 0) return ended
    // Only those that still wait once they are ours: one the worker has just taken goes its own way, and nothing is written of it here.
    const ours = new Set((await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "EmailOutbound" WHERE id = ANY(${rows.map((row) => row.id)}::uuid[]) AND "status" = 'QUEUED' AND "waitingFor" IS NOT NULL FOR UPDATE`).map((row) => row.id))
    await tx.emailOutbound.updateMany({ where: { id: { in: [...ours] } }, data: { status: 'FAILED', failedAt: now, failureCode: code, lastError: words, waitingFor: null, waitingSince: null, textKept: true } })
    for (const row of rows.filter((entry) => ours.has(entry.id))) {
      tools.audit({ action: 'email.failed', recordType: 'EmailOutbound', recordId: row.id, companyId: row.companyId, before: { status: 'QUEUED', waitingFor: row.waitingFor }, after: { status: 'FAILED', failureCode: code } })
      tools.emit(eventFor(statusChanged, { subject: row.id, companyId: row.companyId, payload: { outboundId: row.id, threadId: row.threadId, recordType: row.recordType, recordId: row.recordId, status: 'FAILED' satisfies OutboundStatus } }))
    }
    ended += ours.size
  }
}

/** What stands on a mail whose sending never ended: its process died while the mail service may have had the mail. */
export const LAPSED_WORDS = 'the sending of this mail never ended: it may have gone'
/** After a claim ended: this much longer, so a try that is just finishing is not called lost. */
const LAPSED_GRACE_MS = 60_000
const lapsedWhere = (now: Date) => ({ status: 'SENDING', claimedUntil: { lt: new Date(now.getTime() - LAPSED_GRACE_MS) } }) as const satisfies Prisma.EmailOutboundWhereInput

/**
 * Mails somebody began to send and never finished (the process died, or was stopped in the middle): nobody knows if they went, so they
 * are written down as "not sure" and a person decides. Whatever sends them (the mailbox or SES). Inside a command.
 */
async function endLapsed(tools: Pick<CommandTools, 'tx' | 'now' | 'emit' | 'audit'>): Promise<number> {
  const { tx, now } = tools
  const rows = await tx.emailOutbound.findMany({ where: lapsedWhere(now), select: { id: true, companyId: true, threadId: true, recordType: true, recordId: true, messageId: true }, orderBy: [{ queuedAt: 'asc' }, { id: 'asc' }], take: 200 })
  // The worker makes a mail from its thread's message; one that was made in memory (it carried a link) never had this event.
  const byWorker = new Set((await tx.outboxEvent.findMany({ where: { type: queued.type, subject: { in: rows.map((row) => row.id) } }, select: { subject: true } })).map((event) => event.subject))
  let ended = 0
  for (const row of rows) {
    const { count } = await tx.emailOutbound.updateMany({ where: { id: row.id, ...lapsedWhere(now) }, data: { status: 'FAILED', failedAt: now, claimedUntil: null, waitingSince: null, failureCode: 'NOT_SURE' satisfies EmailFailureCode, lastError: LAPSED_WORDS, textKept: row.messageId !== null && byWorker.has(row.id) } })
    if (count === 0) continue
    ended++
    tools.audit({ action: 'email.failed', recordType: 'EmailOutbound', recordId: row.id, companyId: row.companyId, before: { status: 'SENDING' }, after: { status: 'FAILED', failureCode: 'NOT_SURE' } })
    tools.emit(eventFor(statusChanged, { subject: row.id, companyId: row.companyId, payload: { outboundId: row.id, threadId: row.threadId, recordType: row.recordType, recordId: row.recordId, status: 'FAILED' satisfies OutboundStatus } }))
  }
  return ended
}

export interface QueueView {
  /** The people mails went to in the last 24 hours. */
  readonly used: number
  /** Without the codes, which have a number of their own. */
  readonly papers: number
  readonly dailyLimit: number
  /** From so many `papers` on normal mails wait; the rest of the day is for links, invitations and codes. */
  readonly keptFrom: number
  readonly waiting: { readonly count: number; readonly for: EmailWaitReason; readonly oldestAt: Date; readonly nextAt: Date | null } | null
}

/** What the page says of the day and of what waits. */
export async function queueView(db: Db, mailbox: Mailbox, now: Date): Promise<QueueView> {
  const sent = await sentLately(db, mailbox.settings.address, now)
  const where = { status: 'QUEUED', waitingFor: { not: null }, identity: { accountId: mailbox.id } } as const satisfies Prisma.EmailOutboundWhereInput
  const [count, oldest] = await Promise.all([db.emailOutbound.count({ where }), db.emailOutbound.findFirst({ where, orderBy: [{ queuedAt: 'asc' }, { id: 'asc' }], select: { queuedAt: true, waitingFor: true } })])
  const stop = stopOf(mailbox, now)
  const reason = stop ?? oldest?.waitingFor ?? null
  return {
    used: usedBy(sent),
    papers: usedBy(sent) - usedByPublic(sent),
    dailyLimit: mailbox.settings.dailyLimit,
    keptFrom: turnLimit(mailbox.settings.dailyLimit, 'NORMAL'),
    waiting: oldest && reason ? { count, for: reason, oldestAt: oldest.queuedAt, nextAt: reason === 'DAILY_LIMIT' ? (restsUntil(mailbox.settings, now) ?? nextTurnAt(sent, mailbox.settings.dailyLimit, now)) : null } : null,
  }
}

// ---- the scheduler ---------------------------------------------------------------------------------------------------------------

export interface MailboxCronOptions {
  readonly database: FactoryDatabase
  readonly log: Log
  readonly clock?: Clock
  /** Signs in at the mail service and leaves (nothing is sent). Default: the process's mail. */
  readonly check?: (caller: CommandCaller, accountId: string) => Promise<void>
}

/** After a silence: does somebody answer again? Asked by a sign-in, so it is known also while no mail waits. */
async function askAgain(options: MailboxCronOptions, tenantId: string, requestId: string, settings: typeof COMMAND_SETTINGS): Promise<number> {
  const now = settings.clock.now()
  const mailbox = await asSystem(options.database, tenantId, requestId, (client) => mailboxOf(client))
  if (!mailbox || mailbox.status !== 'ACTIVE' || mailbox.settings.connectedAt === null || !mailbox.settings.silence) return 0
  if (now.getTime() - Date.parse(mailbox.settings.silence.triedAt) < NO_ANSWER_REST_MS) return 0
  const caller = callerFor(options.database, systemContext(tenantId, requestId))
  const problem = await problemOf(() => (options.check ?? ((asked, id) => processEmail().mail.checkMailbox(asked, id)))(caller, mailbox.id))
  const { result } = await runCommand(caller, { name: 'email.askMailbox', input: { accountId: mailbox.id, problem } }, async (tools) => {
    if (problem === null) return { gone: await answersAgain(tools, mailbox.id, false) }
    await recordStop(tools, mailbox.id, problem, mailbox.credentialsSecretId)
    return { gone: 0 }
  }, settings)
  return result.gone
}

/** One pass over every tenant: a sending that never ended is said to be not sure, what waited too long ends, what may go goes, and a new company gets its sender. An idle pass writes nothing. */
export async function runMailboxQueue(options: MailboxCronOptions): Promise<{ readonly gone: number; readonly ended: number; readonly made: number; readonly lapsed: number; readonly failed: number }> {
  const settings = { ...COMMAND_SETTINGS, ...(options.clock ? { clock: options.clock } : {}) }
  const requestId = `email-mailbox-queue-${newId()}`
  const total = { gone: 0, ended: 0, made: 0, lapsed: 0, failed: 0 }
  for (const tenantId of await activeTenants(options.database)) {
    try {
      const now = settings.clock.now()
      if (await asSystem(options.database, tenantId, requestId, async (client) => (await client.emailOutbound.count({ where: lapsedWhere(now) })) > 0)) {
        const { result } = await runCommand(callerFor(options.database, systemContext(tenantId, requestId)), { name: 'email.endLapsed', input: null }, async (tools) => {
          const lapsed = await endLapsed(tools)
          tools.audit({ action: 'email.endLapsed', recordType: 'Tenant', recordId: tenantId, after: { lapsed } })
          return { lapsed }
        }, settings)
        total.lapsed += result.lapsed
      }
      total.gone += await askAgain(options, tenantId, requestId, settings)
      const old = { waitingSince: { lt: new Date(now.getTime() - MAX_WAIT_MS) } }
      const due = await asSystem(options.database, tenantId, requestId, async (client) => {
        const mailbox = await mailboxOf(client)
        if (!mailbox || mailbox.status === 'DISABLED' || mailbox.settings.connectedAt === null) return false
        const waiting = await client.emailOutbound.count({ where: { status: 'QUEUED', waitingFor: { not: null }, ...(stopOf(mailbox, now) ? old : {}) } })
        return waiting > 0 || (await sendersMissing(client, mailbox))
      })
      if (!due) continue
      const { result } = await runCommand(callerFor(options.database, systemContext(tenantId, requestId)), { name: 'email.mailboxQueue', input: null }, async (tools) => {
        const mailbox = (await mailboxOf(tools.tx))!
        const ended = await endWaiting(tools, old, 'WAITED_TOO_LONG', 'the mail waited three days for the mailbox')
        const made = await makeSenders(tools, mailbox, senderStateOf(mailbox, tools.now), false)
        const gone = await letWaitingGo(tools, mailbox)
        tools.audit({ action: 'email.mailboxQueue', recordType: 'IntegrationAccount', recordId: mailbox.id, after: { gone, ended, made } })
        return { gone, ended, made }
      }, settings)
      total.gone += result.gone
      total.ended += result.ended
      total.made += result.made
    } catch (error) {
      total.failed++
      options.log.error({ err: error, tenantId }, "a mailbox's waiting mails could not be looked at")
    }
  }
  if (total.gone + total.ended + total.made + total.lapsed + total.failed > 0) options.log.info(total, "the mailboxes' waiting mails")
  return total
}

export function mailboxQueueCron(options: MailboxCronOptions): CronJob {
  return defineCron({
    name: 'email.mailboxQueue',
    schedule: '*/5 * * * *',
    async run() {
      await runMailboxQueue(options)
    },
  })
}

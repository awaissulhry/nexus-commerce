import type { Prisma } from '@nexus/factory-db'
import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
import { putAwayDue, REMINDER_DAYS_BEFORE, reminderMail, validityOf } from '@nexus/factory-domain/sales/quote-terms/rules'
import { callerFor, COMMAND_SETTINGS, runCommand, type CommandCaller, type CommandSettings } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import type { Log } from '../../../core/queue'
import { serverClock, type Clock } from '../../../core/time'
import { processEmail, type EmailRuntime } from '../../../platform/email-out/service'
import { whoMayReadPrices } from '../../../platform/portal/tasks/price-sight'
// B-W2b-385 (NT1:05): the reminder carries a new accept link, made as the send makes one, delivered in this process.
import { acceptLinkTerms, insertAcceptLink, mintAcceptLink } from '../quotes/accept-links'
import { deliverLinkMail, queueLinkMail } from '../quotes/mail'
import { activeTenants, asSystem, systemContext } from '../../../platform/outbox/system'
import { followOffer } from '../quotes/offer-task'
import { day } from '../quotes/store'
// B-W2b-F38: the quote reminder goes only for a company whose switch is on (off by default).
import { reminderOnFor, reminderSwitchBook, ReminderSwitchedOff } from '../quotes/reminder-switches'
import { companyZone } from '../../../core/zones'
import { groupToday, onTheirDay } from '../../../core/today'

/**
 * A sent quote's validity, run daily (B-W2b-294; SAL-145 "Quote validity and expiry: reminders and auto-expiry"): the
 * scheduler's clustered cron `sales.quoteValidity` (06:15 Europe/Rome; one replica per tick). For every ACTIVE tenant, in its
 * system context:
 *
 *   ended      the morning after its last day (validUntil) the customer's own task "say yes or no" goes (quotes/offer-task). Its accept link, its
 *              page and the portal say already that it ended (they compute it)
 *   expiry     some days later (PUT_AWAY_DAYS: a yes of the last day may still be written down) the SENT version becomes EXPIRED with
 *              closedAt (W1's machine: SENT → EXPIRED; the quote follows when it is its current version); quote.expired. A new version
 *              (W1's revise) revives the quote
 *   reminder   each SENT current version whose reminder is due (factory-domain quote-terms validityOf: REMINDER_DAYS_BEFORE
 *              days before its last day, sent at least two days before, never reminded) gets ONE mail to the customer on the
 *              quote's thread, from the person who sent it, to the address its link went to (else its contact): the offer's
 *              number, its last day and no amount. B-W2b-385 (NT1:05): it carries a NEW accept link to the same address (a
 *              QUOTE_ACCEPT OneOffLink as the send makes one, until the same grace after the last day; the first one keeps
 *              working): the thread keeps the text without the link, the mail is queued without its event and delivered in
 *              this process right after the command with the link composed in memory (quotes/mail.ts, as the send). A mail
 *              that could not go stays FAILED with why, not retried. reminderSentAt is set in the same command;
 *              quote.reminder_sent. The mail goes on the company's mail account (FAKE locally and in tests)
 *   B-W2b-F38  the reminder goes only for a company whose quote reminder switch is on (Sales settings; off by default): a
 *              company with it off is skipped before any command (counted in `switchedOff`), and a switch turned off while
 *              the run goes rolls the command back. Nothing is written for it — no mail, no reminderSentAt, no receipt — so
 *              switching it on later still reminds a quote whose reminder is due then. Expiry does not depend on the switch
 *
 * Each version in its own command with a fixed Idempotency-Key (`quote-expire-<id>`, `quote-reminder-<id>`), so a race or a
 * rerun acts once; a version or a tenant that fails is logged and the others go on. Idle runs write nothing.
 */

export const EXPIRE_COMMAND = 'quotes.expire'
export const REMIND_COMMAND = 'quotes.remind'

export interface ValidityOptions {
  readonly database: FactoryDatabase
  readonly log: Log
  readonly clock?: Clock
  /** B-W2b-385: the mail runtime the reminder is delivered through (default the process's). */
  readonly runtime?: () => EmailRuntime
}

export interface ValidityRun {
  readonly tenants: number
  readonly expired: number
  readonly reminded: number
  readonly skipped: number
  /** B-W2b-F38: reminders due but not sent because the company's switch is off. */
  readonly switchedOff: number
  readonly failed: number
}

const VERSION_FACTS = { id: true, quoteId: true, revision: true, status: true, validUntil: true, firmOffer: true, language: true, sentAt: true, sentById: true, reminderSentAt: true } as const

/** One version's expiry, in its own command. */
async function expireVersion(caller: CommandCaller, settings: CommandSettings, versionId: string, quoteId: string, today: BusinessDate): Promise<boolean> {
  const { result } = await runCommand(
    caller,
    { name: EXPIRE_COMMAND, idempotencyKey: `quote-expire-${versionId}`, input: { versionId }, record: { type: 'Quote', id: quoteId } },
    async ({ tx, now, audit, emit }) => {
      await tx.$queryRaw`SELECT id FROM "QuoteVersion" WHERE id = ${versionId}::uuid FOR UPDATE`
      const version = await tx.quoteVersion.findUniqueOrThrow({ where: { id: versionId }, select: VERSION_FACTS })
      const until = day(version.validUntil)
      if (version.status !== 'SENT' || until === null || !putAwayDue(until, today)) return { expired: false }
      const quote = await tx.quote.findUniqueOrThrow({ where: { id: version.quoteId }, select: { id: true, companyId: true, number: true, currentRevision: true, status: true, partyId: true /* B-SA-004b */ } })
      await tx.quoteVersion.update({ where: { id: version.id }, data: { status: 'EXPIRED', closedAt: now, version: { increment: 1 } }, select: { id: true } })
      const current = quote.currentRevision === version.revision
      if (current) await tx.quote.update({ where: { id: quote.id }, data: { status: 'EXPIRED' }, select: { id: true } })
      audit({ action: EXPIRE_COMMAND, recordType: 'Quote', recordId: quote.id, companyId: quote.companyId, before: { versionId: version.id, revision: version.revision, status: 'SENT', quoteStatus: quote.status }, after: { versionId: version.id, revision: version.revision, status: 'EXPIRED', quoteStatus: current ? 'EXPIRED' : quote.status, validUntil: until, closedAt: toUtcIso(now) } })
      emit({ type: 'quote.expired', subject: quote.id, companyId: quote.companyId, payload: { quoteId: quote.id, versionId: version.id, number: quote.number, revision: version.revision, validUntil: until, partyId: quote.partyId /* B-SA-004b */ } })
      return { expired: true }
    },
    settings,
  )
  return result.expired
}

/** One version's reminder, in its own command: 'sent', or why not ('not due', 'no address', 'no sender'; B-W2b-F38: 'switched off'). */
async function remindVersion(caller: CommandCaller, settings: CommandSettings, versionId: string, today: BusinessDate, runtime: () => EmailRuntime): Promise<'sent' | 'not due' | 'no address' | 'no sender' | 'switched off'> {
  // B-W2b-385: the link's token and the text with it live here, in memory, never in the command's rows or its receipt.
  const pending: { delivery: { readonly outboundId: string; readonly text: string; readonly link: string } | null } = { delivery: null }
  // B-W2b-F38: a switch turned off after the listing rolls the command back (ReminderSwitchedOff): nothing written.
  const remind = () => runCommand(
    caller,
    { name: REMIND_COMMAND, idempotencyKey: `quote-reminder-${versionId}`, input: { versionId } },
    async (tools) => {
      const { tx, now } = tools
      await tx.$queryRaw`SELECT id FROM "QuoteVersion" WHERE id = ${versionId}::uuid FOR UPDATE`
      const version = await tx.quoteVersion.findUniqueOrThrow({ where: { id: versionId }, select: VERSION_FACTS })
      const quote = await tx.quote.findUniqueOrThrow({ where: { id: version.quoteId }, select: { id: true, companyId: true, partyId: true, number: true, customerSeq: true, contactId: true, currentRevision: true } })
      const validUntil = day(version.validUntil)
      const zone = await companyZone(tx, quote.companyId)
      const state = validityOf({ status: version.status, validUntil, sentOn: version.sentAt ? businessDate(version.sentAt, zone) : null, reminderSentAt: version.reminderSentAt, current: version.revision === quote.currentRevision }, today)
      if (!state.reminderDue || validUntil === null || version.sentAt === null) return { outcome: 'not due' as const }
      // B-W2b-F38: the company's switch, read again in the command (the job listed it a moment before).
      if (!(await reminderOnFor(tx, quote.companyId, 'QUOTE'))) throw new ReminderSwitchedOff('QUOTE')
      // The address its accept link went to (the newest link of the version's quote), else its contact's.
      const link = await tx.oneOffLink.findFirst({ where: { recordType: 'Quote', recordId: quote.id, purpose: 'QUOTE_ACCEPT', createdAt: { gte: version.sentAt } }, select: { email: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
      const contact = quote.contactId ? await tx.partyContact.findUnique({ where: { id: quote.contactId }, select: { email: true, status: true } }) : null
      const [reader = null] = await whoMayReadPrices(tx, quote, [link?.email, contact && contact.status === 'ACTIVE' ? contact.email : null].flatMap((email) => (email ? [{ email }] : [])))
      const to = reader?.email ?? null
      const sender = version.sentById ? await tx.user.findUnique({ where: { id: version.sentById }, select: { id: true, displayName: true, email: true } }) : null
      if (!to || !sender) {
        tools.audit({ action: REMIND_COMMAND, recordType: 'Quote', recordId: quote.id, companyId: quote.companyId, after: { versionId: version.id, revision: version.revision, mailed: false, why: !to ? 'no address' : 'no sender' } })
        return { outcome: !to ? ('no address' as const) : ('no sender' as const) }
      }
      const language = version.language === 'en' ? 'en' : 'it'
      // B-W2b-385 (NT1:05): a new accept link to the same address, until the same grace after the last day as the send's.
      const terms = acceptLinkTerms(today, validUntil, now)
      const tenantId = tools.context.audience === 'system' || tools.context.audience === 'office' ? tools.context.tenantId : ''
      const minted = mintAcceptLink(tenantId, quote.partyId)
      await insertAcceptLink(tools, minted, quote, { email: to, terms, actorId: sender.id })
      // Q2 = A (next round PR-12, D6): the reminder names the customer's own number ("#3 v2"), never the office's QT-….
      const mail = reminderMail({ language, customerSeq: quote.customerSeq, revision: version.revision, validUntil, sentOn: businessDate(version.sentAt, zone), firmOffer: version.firmOffer, linkUntil: businessDate(terms.expiresAt, zone) })
      const sent = await queueLinkMail(tools, { quoteId: quote.id, sender: { userId: sender.id, name: sender.displayName, email: sender.email }, to, cc: [], subject: mail.subject, storedText: mail.stored, attachments: [], locale: language })
      const url = `${runtime().webOrigin}/l#token=${encodeURIComponent(minted.token)}`
      pending.delivery = { outboundId: sent.outbound.id, text: mail.withLink(url), link: url }
      await tx.quoteVersion.update({ where: { id: version.id }, data: { reminderSentAt: now }, select: { id: true } })
      tools.audit({ action: REMIND_COMMAND, recordType: 'Quote', recordId: quote.id, companyId: quote.companyId, after: { versionId: version.id, revision: version.revision, mailed: true, outboundId: sent.outbound.id, validUntil, reminderSentAt: toUtcIso(now) } })
      tools.emit({ type: 'quote.reminder_sent', subject: quote.id, companyId: quote.companyId, payload: { quoteId: quote.id, versionId: version.id, number: quote.number, revision: version.revision, validUntil, outboundId: sent.outbound.id, partyId: quote.partyId /* B-SA-004b */ } })
      return { outcome: 'sent' as const }
    },
    settings,
  )
  try {
    const { result, replayed } = await remind()
    // B-W2b-385: the queued reminder leaves now, with its link (a repeat of the command has no link to send: nothing goes).
    if (!replayed && pending.delivery) await deliverLinkMail(runtime(), caller, pending.delivery.outboundId, { text: pending.delivery.text, link: pending.delivery.link, attachment: null })
    return result.outcome
  } catch (error) {
    if (error instanceof ReminderSwitchedOff) return 'switched off'
    throw error
  }
}

/** One run over every active tenant (the cron's tick; tests call it directly). */
export async function runQuoteValidity(options: ValidityOptions): Promise<ValidityRun> {
  const clock = options.clock ?? serverClock
  const settings: CommandSettings = { ...COMMAND_SETTINGS, clock }
  const requestId = `quote-validity-${newId()}`
  let expired = 0
  let reminded = 0
  let skipped = 0
  let switchedOff = 0
  let failed = 0
  const tenants = await activeTenants(options.database)
  for (const tenantId of tenants) {
    try {
      const caller = callerFor(options.database, systemContext(tenantId, requestId))
      const due = await asSystem(options.database, tenantId, requestId, async (client) => {
        // An offer ends when its last day ends at its company.
        const today = await groupToday(client, clock.now())
        const ofCompanies = (ids: string[]): Prisma.QuoteVersionWhereInput => ({ quote: { companyId: { in: ids } } })
        return {
          today,
          ended: await client.quoteVersion.findMany({ where: { status: 'SENT', ...onTheirDay(today, ofCompanies, (day) => ({ validUntil: { lt: new Date(`${day}T00:00:00.000Z`) } })) }, select: { id: true, quoteId: true, validUntil: true, quote: { select: { companyId: true } } }, orderBy: [{ validUntil: 'asc' }, { id: 'asc' }] }),
          ending: await client.quoteVersion.findMany({
            where: { status: 'SENT', reminderSentAt: null, ...onTheirDay(today, ofCompanies, (day) => ({ validUntil: { gte: new Date(`${day}T00:00:00.000Z`), lte: new Date(`${addDays(day, REMINDER_DAYS_BEFORE)}T00:00:00.000Z`) } })) },
            // B-W2b-F38: the quote's company, for its reminder switch.
            select: { id: true, quote: { select: { companyId: true } } },
            orderBy: [{ validUntil: 'asc' }, { id: 'asc' }],
          }),
          // B-W2b-F38: every company's quote reminder switch, read once for the tenant.
          quoteReminderOn: await reminderSwitchBook(client, 'QUOTE'),
        }
      })
      for (const version of due.ended) {
        try {
          await followOffer(caller, version.quoteId)
          if (!putAwayDue(day(version.validUntil)!, due.today.of(version.quote.companyId))) continue
          if (await expireVersion(caller, settings, version.id, version.quoteId, due.today.of(version.quote.companyId))) expired++
        } catch (error) {
          failed++
          options.log.error({ err: error, tenantId, versionId: version.id }, 'a quote past its validity could not be marked expired')
        }
      }
      for (const version of due.ending) {
        // B-W2b-F38: switched off for its company: no command, nothing written.
        if (!due.quoteReminderOn(version.quote.companyId)) {
          switchedOff++
          continue
        }
        try {
          const outcome = await remindVersion(caller, settings, version.id, due.today.of(version.quote.companyId), options.runtime ?? processEmail)
          if (outcome === 'sent') reminded++
          else if (outcome === 'switched off') switchedOff++
          else if (outcome !== 'not due') skipped++
        } catch (error) {
          failed++
          options.log.error({ err: error, tenantId, versionId: version.id }, 'the reminder of a quote that ends soon could not be sent')
        }
      }
    } catch (error) {
      failed++
      options.log.error({ err: error, tenantId }, 'the quotes of a tenant could not be checked for their validity')
    }
  }
  const result = { tenants: tenants.length, expired, reminded, skipped, switchedOff, failed }
  options.log.info({ ...result }, 'quote validity checked')
  return result
}

/** The scheduler's daily cron (06:15 Europe/Rome). */
export function quoteValidityCron(options: ValidityOptions): CronJob {
  return defineCron({
    name: 'sales.quoteValidity',
    schedule: '15 6 * * *',
    async run() {
      await runQuoteValidity(options)
    },
  })
}

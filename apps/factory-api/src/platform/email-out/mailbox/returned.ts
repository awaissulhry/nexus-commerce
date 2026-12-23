import type { FactoryClient, FactoryDatabase, Prisma } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { events as emailEvents } from '@nexus/factory-domain/email/events'
import { canLookForReturned, LOOK_SELDOM_MS, LOOK_SOON_MS, RETURNED_DAYS, RETURNED_MAIL_DAYS, returnedNote, returnReasonOf, type ReturnedAddress } from '@nexus/factory-domain/email/returned'
import { mailRefused, type MailboxProblem } from '@nexus/factory-domain/email/mailbox'
import { normalizeAddress } from '@nexus/factory-domain/email/rules'
import { eventFor } from '@nexus/factory-domain/events/define'
import { events as mailDepthEvents } from '@nexus/factory-domain/mail-depth/events'
import { callerFor, COMMAND_SETTINGS, runCommand, type CommandCaller, type CommandTools } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import type { Log } from '../../../core/queue'
import type { Clock } from '../../../core/time'
import { GatewayCallFailed, GatewayRefusal } from '../../gateway/gateway'
import { activeTenants, asSystem, systemContext } from '../../outbox/system'
import { suppress } from '../notifications'
import type { ReturnedAsk, ReturnedLetters } from '../port'
import { processEmail } from '../service'
import { RETURNED_OPERATION } from '../store'
import { mailboxOf, statusOf, writeSettings, type Mailbox, type MailboxSettings } from './account'
import { placesOf, RETURNED_AT } from './still-true'
import { saidOf } from './said'

/**
 * Mails that came back to the factory's own mailbox. The mail service takes every mail first and writes back later; the app looks for these
 * letters and for nothing else, with the key it sends with. What it may ask is held by adapters/mailbox/imap.ts; here is when it looks and
 * what follows.
 *
 *   on or off   a person's switch (settings.returned), chosen when they connect the mailbox and on the page Connections: on asks for a fresh
 *               code, off is one press. A mailbox that nobody asked it for is never looked into.
 *   when        only while a mail of ours went in the last three days: every five minutes in the hour after a mail, else every half hour.
 *               Nothing was sent, or it is paused or stopped: nobody looks.
 *   ours        a letter counts only when it names a mail that THIS mailbox sent (its Message-ID, asked in this tenant alone) and an
 *               address that this very mail went to. Anything else changes nothing.
 *   then        a wrong address: the mail came back (BOUNCED); a full mailbox or a refusal is noted on the mail. Who sent it gets the task by the
 *               handlers of delivery-status/tasks.ts.
 *   blocked     by itself only on the word of the mail service whose mailbox it is, and never an address of our own office people. Another mail
 *               server says so (or somebody who received our mail and calls himself one): a person presses "Block this address" (delivery/again.ts).
 *   kept        on the mail: the state and the code. In the ledger, the log and the audit: how many, never which letter, never a word.
 *   no entry    the reading door does not open (mails still go): it is said once, and nobody tries the key there again until a person does.
 */

type Db = FactoryClient | Prisma.TransactionClient
const [, statusChanged, , mailboxChanged] = emailEvents
const bounceNoted = mailDepthEvents[3]
const DAY_MS = 24 * 60 * 60_000

export type ReturnedSettings = NonNullable<MailboxSettings['returned']>
export const returnedOn = (now: ReturnedSettings | null): ReturnedSettings => ({ on: true, validity: now?.validity ?? null, uid: now?.uid ?? 0, noes: 0, stuck: now?.stuck ?? null, problem: null, problemAt: null })

/** May this mailbox be asked at all? (The practice one always: it makes its letters itself.) */
export const canLook = (mailbox: Pick<Mailbox, 'mode' | 'settings'>): boolean => mailbox.mode === 'FAKE' || canLookForReturned(mailbox.settings.service)

const lastLook = async (db: Db, accountId: string): Promise<Date | null> => (await db.integrationCall.findFirst({ where: { accountId, operation: RETURNED_OPERATION }, orderBy: { startedAt: 'desc' }, select: { startedAt: true } }))?.startedAt ?? null

/** Is it time for a look? */
async function isTime(db: Db, mailbox: Mailbox | null, now: Date): Promise<boolean> {
  if (!mailbox?.settings.returned?.on || mailbox.settings.returned.problem !== null || !canLook(mailbox)) return false
  const status = statusOf(mailbox, now)
  if (status !== 'WORKS' && status !== 'RESTS') return false
  const newest = await db.emailOutbound.findFirst({ where: { identity: { accountId: mailbox.id }, status: { in: ['SENT', 'BOUNCED'] }, sentAt: { gt: new Date(now.getTime() - RETURNED_DAYS * DAY_MS) } }, orderBy: { sentAt: 'desc' }, select: { sentAt: true } })
  // (One that came back from one address may still come back from another.)
  if (!newest?.sentAt) return false
  const last = await lastLook(db, mailbox.id)
  return last === null || now.getTime() - newest.sentAt.getTime() < LOOK_SOON_MS || now.getTime() - last.getTime() >= LOOK_SELDOM_MS
}

const mailsOf = (accountId: string, now: Date) => ({ identity: { accountId }, sentAt: { gt: new Date(now.getTime() - RETURNED_MAIL_DAYS * DAY_MS) } }) as const satisfies Prisma.EmailOutboundWhereInput

/** The addresses of our own office people among these. */
export async function officeAmong(db: Db, addresses: readonly string[]): Promise<ReadonlySet<string>> {
  const people = await db.user.findMany({ where: { audience: 'OFFICE', status: { not: 'DEACTIVATED' }, email: { in: [...addresses], mode: 'insensitive' } }, select: { email: true } })
  return new Set(people.map((person) => normalizeAddress(person.email)))
}

/** Writes down what the letters say about our mails. Inside a command; answers how many of each. */
async function apply(tools: CommandTools, mailbox: Mailbox, letters: ReturnedLetters): Promise<{ wrong: number; blocked: number; full: number; refused: number; later: number; notOurs: number }> {
  const { tx, now } = tools
  const counts = { wrong: 0, blocked: 0, full: 0, refused: 0, later: 0, notOurs: 0 }
  for (const { mailId, own, report } of letters.reports) {
    counts.later += report.later
    if (report.failed.length === 0) continue
    const named = await tx.emailOutbound.findFirst({ where: { emailMessageId: mailId, ...mailsOf(mailbox.id, now) }, select: { id: true } })
    if (named) await tx.$queryRaw`SELECT id FROM "EmailOutbound" WHERE id = ${named.id}::uuid FOR UPDATE`
    const mail = named ? await tx.emailOutbound.findUnique({ where: { id: named.id }, select: { id: true, companyId: true, threadId: true, recordType: true, recordId: true, status: true, bounceKind: true, to: true, cc: true, bcc: true } }) : null
    const sentTo = new Set([...(mail?.to ?? []), ...(mail?.cc ?? []), ...(mail?.bcc ?? [])].map(normalizeAddress))
    const failed: readonly ReturnedAddress[] = report.failed.filter((entry) => sentTo.has(entry.address))
    if (!mail || failed.length === 0 || !['SENT', 'DELIVERED', 'BOUNCED'].includes(mail.status)) {
      counts.notOurs++
      continue
    }
    const about = { outboundId: mail.id, threadId: mail.threadId, recordType: mail.recordType, recordId: mail.recordId }
    const wrong = failed.filter((entry) => returnReasonOf(entry.code) === 'WRONG_ADDRESS')
    if (wrong.length > 0) {
      counts.wrong++
      const ourPeople = own ? await officeAmong(tx, wrong.map((entry) => entry.address)) : null
      const blocked = wrong.filter((entry) => ourPeople !== null && !ourPeople.has(entry.address))
      for (const { address, code } of blocked) await suppress(tools, address, 'BOUNCE', code, now, mail.id)
      counts.blocked += blocked.length
      // Where the wrong addresses stand in the mail (never the addresses): for "Send to the new address" and "Block this address".
      tools.audit({ action: RETURNED_AT, recordType: 'EmailOutbound', recordId: mail.id, companyId: mail.companyId, after: { at: placesOf(mail).filter((place) => wrong.some((entry) => entry.address === place.address)).map((place) => place.at), blocked: blocked.length, byTheMailService: own } })
      if (mail.status === 'BOUNCED') continue
      await tx.emailOutbound.update({ where: { id: mail.id }, data: { status: 'BOUNCED', bouncedAt: now, lastError: returnedNote(wrong[0]!.code) }, select: { id: true } })
      tools.audit({ action: 'email.cameBack', recordType: 'EmailOutbound', recordId: mail.id, companyId: mail.companyId, before: { status: mail.status }, after: { status: 'BOUNCED', code: wrong[0]!.code, addresses: wrong.length } })
      tools.emit(eventFor(statusChanged, { subject: mail.id, companyId: mail.companyId, payload: { ...about, status: 'BOUNCED' } }))
      continue
    }
    const { code } = failed[0]!
    const bounceKind = returnReasonOf(code) === 'FULL' ? ('TRANSIENT' as const) : ('UNDETERMINED' as const)
    counts[bounceKind === 'TRANSIENT' ? 'full' : 'refused']++
    if (mail.bounceKind !== null) continue
    await tx.emailOutbound.update({ where: { id: mail.id }, data: { bounceKind, lastError: returnedNote(code) }, select: { id: true } })
    tools.audit({ action: 'email.cameBack', recordType: 'EmailOutbound', recordId: mail.id, companyId: mail.companyId, before: { bounceKind: null }, after: { bounceKind, code, addresses: failed.length } })
    tools.emit(eventFor(bounceNoted, { subject: mail.id, companyId: mail.companyId, payload: { ...about, bounceKind } }))
  }
  return counts
}

export interface ReturnedOptions {
  readonly database: FactoryDatabase
  readonly log: Log
  readonly clock?: Clock
  /** Default: the process's mail. */
  readonly look?: (caller: CommandCaller, accountId: string, ask: ReturnedAsk) => Promise<ReturnedLetters>
}

/** One factory's look, when it is time. True: somebody looked. */
async function lookIn(options: ReturnedOptions, tenantId: string, requestId: string): Promise<boolean> {
  const settings = { ...COMMAND_SETTINGS, ...(options.clock ? { clock: options.clock } : {}) }
  const now = settings.clock.now()
  const inTenant = <T>(work: (client: FactoryClient) => Promise<T>): Promise<T> => asSystem(options.database, tenantId, requestId, work)
  const mailbox = await inTenant(async (client) => {
    const found = await mailboxOf(client)
    return (await isTime(client, found, now)) ? found : null
  })
  if (!mailbox) return false
  const kept = mailbox.settings.returned!
  const caller = callerFor(options.database, systemContext(tenantId, requestId))
  const ask: ReturnedAsk = {
    since: new Date(now.getTime() - RETURNED_DAYS * DAY_MS),
    after: kept.validity === null ? null : { validity: kept.validity, uid: kept.uid },
    stuck: kept.stuck,
    ours: (mailId) => inTenant(async (client) => (await client.emailOutbound.count({ where: { emailMessageId: mailId, ...mailsOf(mailbox.id, now) } })) > 0),
    sentLately: () => inTenant(async (client) => (await client.emailOutbound.findMany({ where: { ...mailsOf(mailbox.id, now), status: 'SENT', bounceKind: null }, orderBy: { sentAt: 'desc' }, take: 200, select: { emailMessageId: true, to: true, cc: true, bcc: true } })).map((row) => ({ mailId: row.emailMessageId, addresses: [...row.to, ...row.cc, ...row.bcc].map(normalizeAddress) }))),
  }
  const look = options.look ?? ((asked, accountId, what) => processEmail().mail.lookForReturned(asked, accountId, what))
  let letters: ReturnedLetters
  try {
    letters = await look(caller, mailbox.id, ask)
  } catch (error) {
    if (!(error instanceof GatewayRefusal || error instanceof GatewayCallFailed)) throw error
    const problem = saidOf(error)
    options.log.info({ tenantId, problem }, 'nobody could look for mails that came back')
    // The key is wrong: at once. Any other no may be gone in a moment: at the third one, one after the other. Silence is no answer.
    const wrongKey = problem === 'WRONG_PASSWORD' || problem === 'KEY_LOST'
    if (wrongKey || (error instanceof GatewayCallFailed && problem === 'NOT_NOW')) await saidNo(caller, settings, mailbox, problem, wrongKey)
    return true
  }
  // It let us in and then refused one letter after the other: a no like any other.
  if (letters.mailboxRefuses) {
    options.log.info({ tenantId, problem: 'NOT_NOW' }, 'nobody could look for mails that came back')
    await saidNo(caller, settings, mailbox, 'NOT_NOW', false, { ...letters.at, stuck: letters.stuck })
    return true
  }
  // Nothing came: nothing is written but the ledger's row of the look.
  let counts: Awaited<ReturnType<typeof apply>> | null = null
  if (letters.letters > 0 || letters.stuck || kept.stuck || kept.noes > 0) {
    ;({ result: counts } = await runCommand(caller, { name: 'email.returned', input: { accountId: mailbox.id, letters: letters.letters } }, async (tools) => {
      const done = await apply(tools, mailbox, letters)
      const current = await mailboxOf(tools.tx)
      // Switched off, or another mailbox meanwhile: what came back is true all the same, and the place in the old one is not kept.
      if (current?.settings.returned?.on && current.settings.address === mailbox.settings.address) await writeSettings(tools.tx, current, { returned: { ...current.settings.returned, ...letters.at, stuck: letters.stuck, noes: 0 } })
      tools.audit({ action: 'email.returned', recordType: 'IntegrationAccount', recordId: mailbox.id, after: { letters: letters.letters, strangers: letters.strangers, others: letters.others, skipped: letters.skipped, ...done } })
      return done
    }, settings))
  }
  options.log.info({ tenantId, letters: letters.letters, ours: letters.reports.length, strangers: letters.strangers, others: letters.others, skipped: letters.skipped, ...counts }, 'looked for mails that came back')
  return true
}

/** So many times no, one after the other, and nobody asks any more. */
const NOES = 3
/** The reading door does not open. Is it the key, or the third no: nobody tries it again until a person does, and who keeps the connections hears it. */
async function saidNo(caller: CommandCaller, settings: typeof COMMAND_SETTINGS, mailbox: Mailbox, problem: MailboxProblem, wrongKey: boolean, place: Partial<ReturnedSettings> = {}): Promise<void> {
  await runCommand(caller, { name: 'email.returnedStopped', input: { accountId: mailbox.id, problem } }, async (tools) => {
    const current = await mailboxOf(tools.tx)
    // Another key meanwhile: this answer was not about it.
    const same = current?.settings.returned?.on && current.credentialsSecretId === mailbox.credentialsSecretId
    const noes = same ? current.settings.returned!.noes + 1 : 0
    const stops = same && (wrongKey || noes >= NOES)
    if (same && !stops) await writeSettings(tools.tx, current, { returned: { ...current.settings.returned!, ...place, noes } })
    if (stops) {
      await writeSettings(tools.tx, current, { returned: { ...current.settings.returned!, ...place, noes: 0, problem, problemAt: toUtcIso(tools.now) } })
      tools.emit(eventFor(mailboxChanged, { subject: mailbox.id, companyId: null, payload: { accountId: mailbox.id, change: 'RETURNS_STOPPED', problem } }))
    }
    tools.audit({ recordType: 'IntegrationAccount', recordId: mailbox.id, after: { looksForReturned: stops ? 'stopped' : same ? 'tries again' : 'unchanged', problem, ...(same ? { noes } : {}) } })
    return null
  }, settings)
}

/** One pass over every tenant. A mailbox that cannot be looked at never holds the others up. */
export async function lookForReturnedMails(options: ReturnedOptions): Promise<{ readonly looked: number; readonly failed: number }> {
  const requestId = `email-returned-${newId()}`
  const total = { looked: 0, failed: 0 }
  for (const tenantId of await activeTenants(options.database)) {
    try {
      if (await lookIn(options, tenantId, requestId)) total.looked++
    } catch (error) {
      total.failed++
      // Never the error's own fields: a letter's words must not come into the log, whatever failed.
      options.log.error({ tenantId, error: error instanceof Error ? error.name : 'Error' }, 'mails that came back could not be looked for')
    }
  }
  return total
}

export function returnedMailsCron(options: ReturnedOptions): CronJob {
  return defineCron({
    name: 'email.returnedMails',
    schedule: '*/5 * * * *',
    async run() {
      await lookForReturnedMails(options)
    },
  })
}

/** The switch, inside the command that turns it (connect.ts). */
export async function turnReturned(tools: CommandTools, mailbox: Mailbox, on: boolean): Promise<void> {
  if (on && !canLook(mailbox)) throw mailRefused('CANNOT_LOOK')
  await writeSettings(tools.tx, mailbox, { returned: on ? returnedOn(mailbox.settings.returned) : null })
}

/** What the page says of it. `found`: mails that came back in the last 30 days. */
export async function returnedView(db: Db, mailbox: Mailbox, now: Date): Promise<{ possible: boolean; on: boolean; problem: MailboxProblem | null; lookedAt: string | null; found: number }> {
  const { returned } = mailbox.settings
  const found = await db.emailOutbound.count({ where: { identity: { accountId: mailbox.id }, bounceKind: { not: null }, sentAt: { gt: new Date(now.getTime() - 30 * DAY_MS) } } })
  const last = returned?.on ? await lastLook(db, mailbox.id) : null
  return { possible: canLook(mailbox), on: returned?.on === true, problem: returned?.problem ?? null, lookedAt: last ? toUtcIso(last) : null, found }
}

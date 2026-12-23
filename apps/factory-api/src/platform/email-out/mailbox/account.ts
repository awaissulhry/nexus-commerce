import { z } from 'zod'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import {
  DEFAULT_DAILY_LIMIT,
  isMailboxIdentity,
  isSignInProblem,
  LIMIT_REST_MS,
  MAILBOX_PORTS,
  MAILBOX_PROBLEMS,
  MAILBOX_SERVICES,
  mailboxDomainOf,
  MAX_DAILY_LIMIT,
  MIN_DAILY_LIMIT,
  NO_ANSWER_REST_MS,
  OWN_MAILBOX_REPLY_DOMAIN,
  type EmailWaitReason,
} from '@nexus/factory-domain/email/mailbox'
import type { CommandTools, CommandTx } from '../../../core/command'

/**
 * The factory's own mailbox as it is kept: ONE IntegrationAccount of provider MAILBOX in a tenant (the database holds it), its key
 * sealed (platform/secrets), and one sending identity for each active company at the mailbox's address.
 *
 * An identity of the mailbox says in its verificationStatus and dkimStatus whether mail can go NOW: SUCCESS once its test mail went,
 * PENDING while it is paused, FAILED while the mail service does not let us in or does not answer. Every module that asks "can mail go from this
 * company?" reads exactly that (email/rules identityReady), so none of them ever says "sent" while nothing goes.
 */

type Db = FactoryClient | CommandTx | Prisma.TransactionClient

const settingsSchema = z.object({
  /** How we reach the mailbox. Another way (the mail service's own API) is another value and another adapter. */
  way: z.literal('SMTP'),
  service: z.enum(MAILBOX_SERVICES),
  address: z.string(),
  host: z.string(),
  port: z.union(MAILBOX_PORTS.map((port) => z.literal(port))),
  dailyLimit: z.number().int().min(MIN_DAILY_LIMIT).max(MAX_DAILY_LIMIT).catch(DEFAULT_DAILY_LIMIT),
  /** Null: never connected (its first test mail did not go). */
  connectedAt: z.string().nullable(),
  /** The last test mail that went. */
  testedAt: z.string().nullable(),
  /** The mail service no longer lets us in: why, and since when. */
  problem: z.enum(MAILBOX_PROBLEMS).nullable(),
  problemAt: z.string().nullable(),
  /** The mail service said "enough for today". */
  limitHitAt: z.string().nullable(),
  /** When somebody was last told that the day is full (once a day: queue.ts sayFull). */
  fullSaidAt: z.string().nullable().default(null),
  /** The same for the codes and links people without a login ask for (they have a number of their own). */
  codesSaidAt: z.string().nullable().default(null),
  /** The same for the mails that cannot wait (a link stands in them): they did not go. */
  linksSaidAt: z.string().nullable().default(null),
  /** The service lets us in and takes no mail: the first different ones it did not take, none taken between; when that was said. */
  notTaken: z.object({ mails: z.array(z.string()), since: z.string(), saidAt: z.string().nullable() }).nullable().default(null),
  /** It closed the line in the middle of a mail: too many at once. Nothing that can wait is tried before this. */
  slowUntil: z.string().nullable().default(null),
  /** Does the app look for mails that came back (returned.ts)? The last letter it looked at, and why the reading door does not open. Null: no. */
  returned: z.object({ on: z.boolean(), validity: z.number().nullable(), uid: z.number(), /** How often it said no, one after the other. */ noes: z.number().default(0), /** The letter it refused at the last look. */ stuck: z.object({ uid: z.number(), times: z.number() }).nullable().default(null), problem: z.enum(MAILBOX_PROBLEMS).nullable(), problemAt: z.string().nullable() }).nullable().default(null),
  /** Nobody answers there: since when, the last try, what it was, and when it was said (it lasted: NO_ANSWER_SAID_MS). */
  silence: z.object({ since: z.string(), triedAt: z.string(), problem: z.enum(MAILBOX_PROBLEMS), saidAt: z.string().nullable() }).nullable().default(null),
})
export type MailboxSettings = z.infer<typeof settingsSchema>

export const MAILBOX_ROW = { id: true, tenantId: true, provider: true, mode: true, status: true, settings: true, credentialsSecretId: true, version: true, lastOkAt: true } as const satisfies Prisma.IntegrationAccountSelect
type Row = Prisma.IntegrationAccountGetPayload<{ select: typeof MAILBOX_ROW }>

export interface Mailbox extends Omit<Row, 'settings'> {
  readonly settings: MailboxSettings
}

export const settingsOf = (value: unknown): MailboxSettings | null => settingsSchema.safeParse(value).data ?? null

/** The tenant's mailbox account, connected or not (row-level security: only its own); null: never tried. */
export async function mailboxOf(db: Db): Promise<Mailbox | null> {
  const row = await db.integrationAccount.findFirst({ where: { provider: 'MAILBOX' }, select: MAILBOX_ROW })
  const settings = row ? settingsOf(row.settings) : null
  return row && settings ? { ...row, settings } : null
}

/**
 *   NOT_CONNECTED   no mailbox, or it was disconnected
 *   WORKS           its test mail went, and mails go
 *   RESTS           the day's mails are used up, as the mail service said: mails go again by themselves
 *   PAUSED          a person paused it
 *   STOPPED         the mail service no longer lets us in: a person connects it again
 *   NO_ANSWER       nobody has answered there for ten minutes: tried again by itself every few minutes, mails wait
 */
export type MailboxStatus = 'NOT_CONNECTED' | 'WORKS' | 'RESTS' | 'PAUSED' | 'STOPPED' | 'NO_ANSWER'

export function statusOf(mailbox: Pick<Mailbox, 'status' | 'settings'> | null, now: Date): MailboxStatus {
  if (!mailbox || mailbox.status === 'DISABLED' || mailbox.settings.connectedAt === null) return 'NOT_CONNECTED'
  if (mailbox.status === 'PAUSED') return 'PAUSED'
  if (isSignInProblem(mailbox.settings.problem)) return 'STOPPED'
  if (mailbox.settings.silence?.saidAt) return 'NO_ANSWER'
  return restsUntil(mailbox.settings, now) ? 'RESTS' : 'WORKS'
}

/** Until when nothing is tried after the mail service said "enough for today"; null: it may be tried. */
export function restsUntil(settings: Pick<MailboxSettings, 'limitHitAt'>, now: Date): Date | null {
  if (settings.limitHitAt === null) return null
  const until = new Date(Date.parse(settings.limitHitAt) + LIMIT_REST_MS)
  return until.getTime() > now.getTime() ? until : null
}

/** What a stopped mailbox makes a mail wait for; null while mails may go. */
export function stopOf(mailbox: Pick<Mailbox, 'status' | 'settings'> | null, now: Date): EmailWaitReason | null {
  const status = statusOf(mailbox, now)
  if (status === 'PAUSED') return 'PAUSED'
  if (status === 'STOPPED') return 'SIGN_IN'
  if (status === 'NO_ANSWER') return 'NO_ANSWER'
  if (status === 'RESTS') return 'DAILY_LIMIT'
  // It asked us to go slower a moment ago.
  if (status === 'WORKS' && mailbox?.settings.slowUntil && Date.parse(mailbox.settings.slowUntil) > now.getTime()) return 'NO_ANSWER'
  // Nobody answered a moment ago: the next mail would only wait for the same silence.
  const silence = mailbox?.settings.silence
  return status === 'WORKS' && silence && now.getTime() - Date.parse(silence.triedAt) < NO_ANSWER_REST_MS ? 'NO_ANSWER' : null
}

/** What the companies' senders say while mails wait for this (null: mail goes). A short rest or silence changes nothing. */
export function senderStateOf(mailbox: Pick<Mailbox, 'status' | 'settings'>, now: Date): SenderState {
  const status = statusOf(mailbox, now)
  return status === 'PAUSED' ? 'PENDING' : status === 'STOPPED' || status === 'NO_ANSWER' ? 'FAILED' : 'SUCCESS'
}

/** Its account's settings changed in place (inside a command). */
export async function writeSettings(tx: CommandTx, mailbox: Pick<Mailbox, 'id' | 'settings'>, change: Partial<MailboxSettings>): Promise<MailboxSettings> {
  const settings = { ...mailbox.settings, ...change }
  await tx.integrationAccount.update({ where: { id: mailbox.id }, data: { settings }, select: { id: true } })
  return settings
}

// ---- the companies' sending identities at the mailbox ---------------------------------------------------------------------------

export type SenderState = 'SUCCESS' | 'PENDING' | 'FAILED'

/** Whether mail can go from the mailbox now, on every company's identity of it. */
export async function markSenders(tx: CommandTx, accountId: string, state: SenderState, now: Date): Promise<number> {
  const { count } = await tx.emailIdentity.updateMany({ where: { accountId, status: 'ACTIVE' }, data: { verificationStatus: state, dkimStatus: state, lastCheckedAt: now } })
  return count
}

const companiesWithout = (db: Db, accountId: string, address: string) =>
  db.company.findMany({ where: { status: 'ACTIVE', NOT: { emailIdentities: { some: { accountId, fromAddress: address, status: 'ACTIVE' } } } }, select: { id: true, legalName: true, tradeName: true }, orderBy: { code: 'asc' } })

/** Has every active company its sender at the mailbox? (A company made after the mailbox was connected has none yet.) */
export async function sendersMissing(db: Db, mailbox: Pick<Mailbox, 'id' | 'settings'>): Promise<boolean> {
  return (await companiesWithout(db, mailbox.id, mailbox.settings.address)).length > 0
}

/**
 * One sender for each active company that has none at the mailbox: the company's name, the mailbox's address, answers to the
 * mailbox. `lead`: they become the companies' senders in place of what was there before (Connect); without it (a company made
 * later) only where the company has no other default. Returns how many were made.
 */
export async function makeSenders(tools: Pick<CommandTools, 'tx' | 'now' | 'context'>, mailbox: Pick<Mailbox, 'id' | 'settings'>, state: SenderState, lead: boolean): Promise<number> {
  const { tx, now, context } = tools
  const { address } = mailbox.settings
  const companies = await companiesWithout(tx, mailbox.id, address)
  for (const company of companies) {
    const others = await tx.emailIdentity.count({ where: { companyId: company.id, kind: 'CONVERSATION', isDefault: true, status: 'ACTIVE' } })
    const sender = {
      kind: 'CONVERSATION',
      domain: mailboxDomainOf(address),
      displayName: company.tradeName ?? company.legalName,
      displayNamePolicy: 'COMPANY',
      replyDomain: OWN_MAILBOX_REPLY_DOMAIN,
      accountId: mailbox.id,
      verificationStatus: state,
      dkimStatus: state,
      dkimTokens: [],
      sesIdentityArn: null,
      lastCheckedAt: now,
      isDefault: lead || others === 0,
      status: 'ACTIVE',
    } as const
    // A sender this company had at the address before (the mailbox connected again, or its domain once verified) is taken up again.
    await tx.emailIdentity.upsert({
      where: { tenantId_companyId_fromAddress: { tenantId: tenantOf(context), companyId: company.id, fromAddress: address } },
      update: { ...sender, dkimTokens: [] },
      create: { id: newId(), companyId: company.id, fromAddress: address, ...sender, dkimTokens: [], createdAt: now, updatedAt: now, createdById: context.audience === 'office' ? context.actorId : null },
      select: { id: true },
    })
  }
  return companies.length
}

function tenantOf(context: CommandTools['context']): string {
  if (context.audience === 'office' || context.audience === 'system') return context.tenantId
  throw new Error('Only the office and the system keep the mailbox.')
}

/** The mailbox's senders lead: every other default of its companies steps back, and senders at another address of it end. */
export async function leadSenders(tx: CommandTx, mailbox: Pick<Mailbox, 'id' | 'settings'>): Promise<void> {
  await tx.emailIdentity.updateMany({ where: { accountId: mailbox.id, fromAddress: { not: mailbox.settings.address }, status: 'ACTIVE' }, data: { status: 'DISABLED', isDefault: false } })
  await tx.emailIdentity.updateMany({ where: { accountId: { not: mailbox.id }, isDefault: true, company: { status: 'ACTIVE' } }, data: { isDefault: false } })
  await tx.emailIdentity.updateMany({ where: { accountId: mailbox.id, fromAddress: mailbox.settings.address, status: 'ACTIVE' }, data: { isDefault: true } })
}

/**
 * The mailbox goes: its senders end, and in each company the sender that led before it (a verified domain, the newest changed)
 * leads again, for each kind that has no default now.
 */
export async function endSenders(tx: CommandTx, accountId: string): Promise<{ readonly ended: number; readonly back: number }> {
  const { count: ended } = await tx.emailIdentity.updateMany({ where: { accountId, status: 'ACTIVE' }, data: { status: 'DISABLED', isDefault: false } })
  const rest = await tx.emailIdentity.findMany({ where: { status: 'ACTIVE' }, select: { id: true, companyId: true, kind: true, isDefault: true, replyDomain: true }, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }] })
  const led = new Set(rest.filter((row) => row.isDefault).map((row) => `${row.companyId}:${row.kind}`))
  let back = 0
  for (const row of rest) {
    const key = `${row.companyId}:${row.kind}`
    if (led.has(key) || isMailboxIdentity(row)) continue
    led.add(key)
    await tx.emailIdentity.update({ where: { id: row.id }, data: { isDefault: true }, select: { id: true } })
    back++
  }
  return { ended, back }
}

/** A company was just made: it sends from the connected mailbox too (when there is one). Inside the command that made it. */
export async function senderForCompany(tools: Pick<CommandTools, 'tx' | 'now' | 'context'>): Promise<void> {
  const mailbox = await mailboxOf(tools.tx)
  if (!mailbox || statusOf(mailbox, tools.now) === 'NOT_CONNECTED') return
  await makeSenders(tools, mailbox, senderStateOf(mailbox, tools.now), false)
}

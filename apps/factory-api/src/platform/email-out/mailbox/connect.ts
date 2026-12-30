import { INTEGRATIONS_MANAGE, INTEGRATIONS_VIEW } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, ForbiddenError, InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, holds, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { compose } from '@nexus/factory-domain/email/compose'
import { events as emailEvents } from '@nexus/factory-domain/email/events'
import { privacyNoticeUrl } from '@nexus/factory-domain/email/footer'
import { messageIdFor } from '@nexus/factory-domain/email/headers'
import {
  isSignInProblem,
  MAILBOX_CODE,
  mailboxAddressOf,
  mailboxDomainOf,
  mailboxPasswordOf,
  mailboxServerOf,
  mailRefused,
  mostLimitOf,
  portsToTry,
  startLimitOf,
  type MailboxProblem,
  type MailboxService,
} from '@nexus/factory-domain/email/mailbox'
import { testMailOf } from '@nexus/factory-domain/email/mailbox-words'
import { buildMime } from '@nexus/factory-domain/email/mime'
import { localeOf } from '@nexus/factory-domain/email/rules'
import { eventFor } from '@nexus/factory-domain/events/define'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { ApiError } from '../../../core/errors'
import { serverClock } from '../../../core/time'
import { companyLegalIn } from '../../documents/documents'
import { GatewayCallFailed, GatewayRefusal } from '../../gateway/gateway'
import type { SecretsService } from '../../secrets/envelope'
import { SECRET_PURPOSES, storeSecret } from '../../secrets/store'
import type { MailboxKey, OutgoingMail } from '../port'
import type { EmailRuntime } from '../service'
import { endSenders, leadSenders, mailboxOf, makeSenders, markSenders, senderStateOf, statusOf, writeSettings, type Mailbox, type MailboxSettings } from './account'
import type { MailboxView } from './contract'
import { endWaiting, letWaitingGo, queueView, recordStop } from './queue'
import { canLook, returnedOn, returnedView, turnReturned } from './returned'
import { saidOf } from './said'

/**
 * Connecting the factory's own mailbox from the page Connections:
 *
 *   connect      the address and the key are TRIED first: one test mail to the person who pressed the button. Only when the mail
 *                service took it is the key sealed and kept, and every company gets its sender. Refused: nothing is kept, what was
 *                connected before stays as it was, and the answer says in a code what the service said.
 *   test         the same test mail with the key that is kept; a stopped mailbox goes on when it works.
 *   pause, go on the account's kill switch (admin/connections); here only what follows from it for the senders and the queue.
 *   disconnect   the key is deleted for good, mails stop, and what still waited did not go.
 *   day's limit  how many people the mailbox writes to in 24 hours at most: careful at first, raised by a person up to what the mail
 *                service itself lets go.
 *   came back    "look for mails that came back" (returned.ts): chosen at connect, turned on (a fresh code) and off here.
 *
 * Who may: integrations.manage over every active company, since the mailbox sends for all of them (the same people who pause any
 * other connection of the whole factory); connect and disconnect with a fresh code (the routes). The key is in no answer, log,
 * audit row, receipt or ledger row; the command's receipt keeps only that it was given.
 */

type Db = FactoryClient | Prisma.TransactionClient
const [, , , changed] = emailEvents

/** The person who does it, for the bell of the others. */
const byOf = ({ context }: Pick<CommandTools, 'context'>): { byId?: string } => (context.audience === 'office' ? { byId: context.actorId } : {})

function officeOf(caller: CommandCaller): { readonly context: OfficeContext; readonly actor: Actor } {
  const context = caller.factoryContext
  if (!context) throw new ApiError('unauthenticated')
  if (context.audience !== 'office') throw new ForbiddenError()
  return { context, actor: actorOf(context) }
}

async function mayManage(db: Db, actor: Actor): Promise<boolean> {
  if (!can(actor, INTEGRATIONS_MANAGE, {})) return false
  const companies = await db.company.findMany({ where: { status: 'ACTIVE' }, select: { id: true } })
  return companies.every((company) => can(actor, INTEGRATIONS_MANAGE, { companyId: company.id }))
}

/** Refused before anything is asked of the mail service. */
async function manager(caller: CommandCaller): Promise<{ readonly context: OfficeContext; readonly mailbox: Mailbox | null }> {
  const { context, actor } = officeOf(caller)
  return caller.withClient(async (client) => {
    if (!(await mayManage(client, actor))) throw new ForbiddenError()
    return { context, mailbox: await mailboxOf(client) }
  })
}

/** GET /integrations/mailbox: what the page says of the mailbox. Never the key. */
export async function readMailbox(runtime: Pick<EmailRuntime, 'mailboxMode'>, caller: CommandCaller, now: Date = serverClock.now()): Promise<MailboxView> {
  const { actor } = officeOf(caller)
  if (!holds(actor, INTEGRATIONS_VIEW)) throw new ForbiddenError()
  return caller.withClient(async (client) => viewIn(client, runtime, actor, now))
}

async function viewIn(client: Db, runtime: Pick<EmailRuntime, 'mailboxMode'>, actor: Actor, now: Date): Promise<MailboxView> {
  const mailbox = await mailboxOf(client)
  const status = statusOf(mailbox, now)
  const canManage = await mayManage(client, actor)
  // Another way of mail (a verified domain) that sends for some company: the page says so instead of "no mail leaves".
  const other = await client.emailIdentity.count({ where: { status: 'ACTIVE', isDefault: true, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', account: { provider: { not: 'MAILBOX' }, status: 'ACTIVE' } } })
  const base = { status, canManage, mode: runtime.mailboxMode, otherSender: other > 0 }
  if (!mailbox || status === 'NOT_CONNECTED') return { ...base, mailbox: null, queue: null }
  const { settings } = mailbox
  const returned = await returnedView(client, mailbox, now)
  const [queue, last] = await Promise.all([queueView(client, mailbox, now), client.emailOutbound.findFirst({ where: { identity: { accountId: mailbox.id }, sentAt: { not: null } }, orderBy: { sentAt: 'desc' }, select: { sentAt: true } })])
  return {
    ...base,
    mailbox: {
      accountId: mailbox.id,
      version: mailbox.version,
      service: settings.service,
      address: settings.address,
      host: settings.host,
      port: settings.port,
      mode: mailbox.mode,
      connectedAt: settings.connectedAt!,
      testedAt: settings.testedAt,
      lastSentAt: last?.sentAt ? toUtcIso(last.sentAt) : null,
      problem: isSignInProblem(settings.problem) ? { code: settings.problem!, since: settings.problemAt ?? settings.connectedAt! } : settings.silence ? { code: settings.silence.problem, since: settings.silence.since } : settings.notTaken?.saidAt ? { code: 'MAIL_REFUSED', since: settings.notTaken.since } : null,
      returned,
    },
    queue: {
      used: queue.used,
      papers: queue.papers,
      dailyLimit: queue.dailyLimit,
      dailyMost: mostLimitOf(settings.service, settings.address),
      keptFrom: queue.keptFrom,
      waiting: queue.waiting && { count: queue.waiting.count, for: queue.waiting.for, oldestAt: toUtcIso(queue.waiting.oldestAt), nextAt: queue.waiting.nextAt ? toUtcIso(queue.waiting.nextAt) : null },
    },
  }
}

export interface ConnectBody {
  readonly service: MailboxService
  readonly address: string
  readonly password: string
  /** The mailbox the window stood on when it was opened (null: none): another one meanwhile is said, not replaced. */
  readonly was?: string | null | undefined
  readonly host?: string | undefined
  readonly port?: number | undefined
  /** "Look for mails that came back" (absent: as it was for this mailbox; another one: no). */
  readonly returned?: boolean | undefined
}

export interface TriedMailbox {
  /** The test mail went: to whom and when. */
  readonly test: { readonly to: string; readonly at: string } | null
  /** It did not go: what the mail service said. */
  readonly problem: MailboxProblem | null
  /** Mails that waited for the mailbox and go now. */
  readonly gone: number
  readonly state: MailboxView
}

/** The person who pressed, and the test mail to them, from the address that is tried. */
async function testMail(runtime: EmailRuntime, caller: CommandCaller, userId: string, address: string): Promise<OutgoingMail> {
  const facts = await caller.withClient(async (client) => {
    const user = await client.user.findUnique({ where: { id: userId }, select: { email: true, locale: true } })
    const company = await client.company.findFirst({ where: { status: 'ACTIVE' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, legalName: true, tradeName: true } })
    if (!user?.email) throw mailRefused('NO_LOGIN_ADDRESS')
    if (!company) throw mailRefused('NO_COMPANY')
    return { user, company, legal: (await companyLegalIn(client, company.id))! }
  })
  const factory = facts.company.tradeName ?? facts.company.legalName
  const words = testMailOf(localeOf(facts.user.locale), { factory, address })
  const text = compose(
    { template: 'thread.message', body: words.body, link: null, senderName: null, companyName: factory, attachmentNames: [] },
    { locale: localeOf(facts.user.locale), company: facts.legal, privacyUrl: privacyNoticeUrl(runtime.webOrigin, facts.company.id) },
  )
  const id = newId()
  // A test server writes only to the mailbox itself (adapters/mailbox: SANDBOX).
  const to = runtime.mailboxMode === 'SANDBOX' ? address : facts.user.email.toLowerCase()
  const raw = buildMime({
    id,
    from: { name: factory, address },
    to: [to],
    cc: [],
    replyTo: null,
    subject: words.subject,
    messageId: messageIdFor(id, mailboxDomainOf(address)),
    inReplyTo: null,
    references: [],
    date: serverClock.now(),
    text: text.text,
    html: text.html,
    automatic: true,
  })
  return { outboundId: id, templateKey: 'mailbox.test', from: address, to: [to], cc: [], bcc: [], raw }
}

/** Sends the test mail; what the service said when it did not go. A gateway that refuses (paused, Redis) is said in its own words. */
async function tryMailbox(runtime: EmailRuntime, caller: CommandCaller, accountId: string, mail: OutgoingMail, key: MailboxKey | null): Promise<MailboxProblem | null> {
  try {
    await runtime.mail.testMailbox(caller, accountId, mail, key)
    return null
  } catch (error) {
    if (error instanceof GatewayRefusal) {
      if (error.reason === 'circuit_open' || error.reason === 'rate_limited') return 'TOO_MANY_TRIES'
      throw new InvalidStateError(error.message)
    }
    if (!(error instanceof GatewayCallFailed)) throw error
    return saidOf(error)
  }
}

const EMPTY: Pick<MailboxSettings, 'connectedAt' | 'testedAt' | 'problem' | 'problemAt' | 'limitHitAt' | 'fullSaidAt' | 'codesSaidAt' | 'linksSaidAt' | 'silence' | 'slowUntil' | 'notTaken' | 'returned'> = { connectedAt: null, testedAt: null, problem: null, problemAt: null, limitHitAt: null, fullSaidAt: null, codesSaidAt: null, linksSaidAt: null, silence: null, slowUntil: null, notTaken: null, returned: null }

/** POST /integrations/mailbox/connect. */
export async function connectMailbox(runtime: EmailRuntime, secrets: SecretsService, caller: CommandCaller, body: ConnectBody, idempotencyKey?: string): Promise<TriedMailbox> {
  const { context, mailbox: before } = await manager(caller)
  const address = mailboxAddressOf(body.address)
  const server = mailboxServerOf(body.service, body)
  const password = mailboxPasswordOf(body.service, body.password)
  const issues: Issue[] = [
    ...(address ? [] : [{ path: 'body/address', ...inWords('Not a mail address.', 'Non è un indirizzo e-mail.') }]),
    ...(server ? [] : [{ path: 'body/host', ...inWords('Not the public name of a mail server (or not port 465 or 587).', 'Non è il nome pubblico di un server di posta (o la porta non è 465 o 587).') }]),
    ...(password ? [] : [{ path: 'body/password', ...inWords('Type the app password.', 'Scrivi la password per app.') }]),
  ]
  if (!address || !server || !password) throw new ValidationError('The mailbox is not valid.', issues, 'La casella non va bene.')
  if (before?.status === 'PAUSED') throw mailRefused('PAUSED')
  const seen = (mailbox: Mailbox | null): boolean => body.was === undefined || connectedAddressOf(mailbox) === (body.was === null ? null : mailboxAddressOf(body.was))
  if (!seen(before)) throw mailRefused('CHANGED')

  const mail = await testMail(runtime, caller, context.actorId, address)
  const place = { way: 'SMTP' as const, service: body.service, address, host: server.host }
  // The same mailbox again keeps the limit a person gave it; another one starts careful.
  const dailyLimit = before && before.settings.address === address ? Math.min(before.settings.dailyLimit, mostLimitOf(body.service, address)) : startLimitOf(body.service, address)
  // The account the call is made for: made now when there is none, without a key and without a sender, so nothing can go through it.
  // The same for one of another mode (connected while this factory was a practice one): it cannot send from here as it is.
  const accountId = before && before.status === 'ACTIVE' && before.mode === runtime.mailboxMode ? before.id : await prepare(runtime, caller, before, { ...place, port: server.port, dailyLimit, ...EMPTY })
  // A port that is closed on the way: the other one may be open (an internet provider often closes one of them).
  let { port } = server
  let problem: MailboxProblem | null = null
  for (port of portsToTry(body.service, server.port)) {
    problem = await tryMailbox(runtime, caller, accountId, mail, { address, host: server.host, port, password })
    if (problem !== 'NOT_REACHED') break
  }
  const fresh = { ...place, port }

  if (problem) {
    if (before?.status !== 'ACTIVE') await putAway(caller, accountId, problem)
    return { test: null, problem, gone: 0, state: await readMailbox(runtime, caller) }
  }

  const { result } = await command(caller, { name: 'email.connectMailbox', idempotencyKey, input: { service: body.service, address, host: server.host, port: server.port, key: 'given' }, record: { type: 'IntegrationAccount', id: accountId } }, async (tools) => {
    const { tx, now } = tools
    const current = await mailboxOf(tx)
    if (!current || current.id !== accountId || current.status !== 'ACTIVE' || !seen(current)) throw mailRefused('CHANGED')
    const stored = await storeSecret(tools, secrets, { purpose: SECRET_PURPOSES.credentials, plaintext: JSON.stringify({ password }) })
    const settings: MailboxSettings = { ...fresh, dailyLimit, ...EMPTY, connectedAt: toUtcIso(now), testedAt: toUtcIso(now), limitHitAt: current.settings.address === address ? current.settings.limitHitAt : null }
    // The person's own word; the same mailbox with a new key keeps its place, and its reading door is tried again.
    const looked = current.settings.address === address ? current.settings.returned : null
    settings.returned = (body.returned ?? looked?.on === true) && canLook({ mode: runtime.mailboxMode, settings }) ? returnedOn(looked) : null
    await tx.integrationAccount.update({ where: { id: accountId }, data: { mode: runtime.mailboxMode, label: address, settings, credentialsSecretId: stored.id, lastErrorAt: null, lastError: null }, select: { id: true } })
    if (current.credentialsSecretId) await tx.secretValue.delete({ where: { id: current.credentialsSecretId }, select: { id: true } })
    const connected: Mailbox = { ...current, settings, credentialsSecretId: stored.id }
    const senders = await makeSenders(tools, connected, 'SUCCESS', true)
    await leadSenders(tx, connected)
    await markSenders(tx, accountId, 'SUCCESS', now)
    // What waited for this mailbox: at the same address it goes now; another address never sends a mail that names the old one.
    if (current.settings.address !== address) await endWaiting(tools, { identity: { accountId } , fromAddress: { not: address } }, 'DISCONNECTED', 'another mailbox was connected')
    const gone = await letWaitingGo(tools, connected)
    tools.audit({
      recordType: 'IntegrationAccount',
      recordId: accountId,
      before: { address: current.settings.connectedAt ? current.settings.address : null, key: current.credentialsSecretId ? 'sealed' : null },
      after: { service: body.service, address, host: server.host, port, mode: runtime.mailboxMode, key: current.credentialsSecretId ? 'replaced' : 'sealed', senders, gone, looksForReturned: settings.returned !== null },
    })
    tools.emit(eventFor(changed, { subject: accountId, companyId: null, payload: { accountId, change: 'CONNECTED', problem: null, ...(settings.returned ? { looks: true } : {}), ...byOf(tools) } }))
    return { at: toUtcIso(now), gone }
  })
  return { test: { to: mail.to[0]!, at: result.at }, problem: null, gone: result.gone, state: await readMailbox(runtime, caller) }
}

/** The account made (or taken up again) for the first try. */
async function prepare(runtime: EmailRuntime, caller: CommandCaller, before: Mailbox | null, settings: MailboxSettings): Promise<string> {
  const { result } = await command(caller, { name: 'email.prepareMailbox', input: { accountId: before?.id ?? null } }, async (tools) => {
    const { tx, now, context } = tools
    const id = before?.id ?? newId()
    // A slow mail service is not a broken one, and some links may go in one press: its own waits and rate.
    const data = { mode: runtime.mailboxMode, status: 'ACTIVE', settings, label: settings.address, callTimeoutMs: 30_000, rateLimitPerMinute: 60, rateLimitBurst: 20, circuitFailureThreshold: 10 } as const
    // One that was on (of another mode) sends nothing until its new test mail went.
    if (before?.status === 'ACTIVE') await markSenders(tx, id, 'FAILED', now)
    if (before) await tx.integrationAccount.update({ where: { id }, data, select: { id: true } })
    else {
      // Two people at the same moment: the database lets one mailbox be made, the other is told.
      await tx.integrationAccount.create({ data: { id, provider: 'MAILBOX', code: MAILBOX_CODE, ...data, createdAt: now, updatedAt: now, createdById: context.audience === 'office' ? context.actorId : null }, select: { id: true } }).catch((error: unknown) => {
        if ((error as { code?: string }).code === 'P2002') throw mailRefused('SOMEBODY_ELSE')
        throw error
      })
    }
    tools.audit({ recordType: 'IntegrationAccount', recordId: id, before: { status: before?.status ?? null }, after: { status: 'ACTIVE', trying: true } })
    return { id }
  })
  return result.id
}

/** The first try did not work: the account is put away again, with no key. */
async function putAway(caller: CommandCaller, accountId: string, problem: MailboxProblem): Promise<void> {
  await command(caller, { name: 'email.mailboxNotConnected', input: { accountId, problem } }, async (tools) => {
    await tools.tx.integrationAccount.updateMany({ where: { id: accountId, credentialsSecretId: null }, data: { status: 'DISABLED' } })
    tools.audit({ recordType: 'IntegrationAccount', recordId: accountId, before: { status: 'ACTIVE' }, after: { status: 'DISABLED', problem } })
    return null
  })
}

/** The address mails leave from now; null while none is connected. */
const connectedAddressOf = (mailbox: Mailbox | null): string | null => (mailbox && mailbox.status !== 'DISABLED' && mailbox.settings.connectedAt !== null ? mailbox.settings.address : null)

function connected(mailbox: Mailbox | null): Mailbox {
  if (!mailbox || mailbox.status === 'DISABLED' || mailbox.settings.connectedAt === null) throw mailRefused('NOT_CONNECTED')
  return mailbox
}

/** POST /integrations/mailbox/test: the test mail again, with the key that is kept. */
export async function testMailboxAgain(runtime: EmailRuntime, caller: CommandCaller): Promise<TriedMailbox> {
  const { context, mailbox: found } = await manager(caller)
  const mailbox = connected(found)
  if (mailbox.status === 'PAUSED') throw mailRefused('PAUSED')
  const mail = await testMail(runtime, caller, context.actorId, mailbox.settings.address)
  const problem = await tryMailbox(runtime, caller, mailbox.id, mail, null)
  const { result } = await command(caller, { name: 'email.testMailbox', input: { accountId: mailbox.id } }, async (tools) => {
    if (problem) {
      await recordStop(tools, mailbox.id, problem, mailbox.credentialsSecretId)
      return { at: toUtcIso(tools.now), gone: 0 }
    }
    const current = connected(await mailboxOf(tools.tx))
    const settings = await writeSettings(tools.tx, current, { testedAt: toUtcIso(tools.now), problem: null, problemAt: null, limitHitAt: null, silence: null, notTaken: null })
    if (current.status === 'ACTIVE') await markSenders(tools.tx, current.id, 'SUCCESS', tools.now)
    const gone = await letWaitingGo(tools, { ...current, settings })
    tools.audit({ recordType: 'IntegrationAccount', recordId: current.id, before: { problem: current.settings.problem }, after: { tested: true, problem: null, gone } })
    if (current.settings.problem || current.settings.silence?.saidAt || current.settings.notTaken?.saidAt) tools.emit(eventFor(changed, { subject: current.id, companyId: null, payload: { accountId: current.id, change: 'RESUMED', problem: null } }))
    return { at: toUtcIso(tools.now), gone }
  })
  return { test: problem ? null : { to: mail.to[0]!, at: result.at }, problem, gone: result.gone, state: await readMailbox(runtime, caller) }
}

/** POST /integrations/mailbox/disconnect: the key is deleted; mails stop. */
export async function disconnectMailbox(runtime: EmailRuntime, caller: CommandCaller, body: { readonly version: number }, idempotencyKey?: string): Promise<{ readonly notSent: number; readonly state: MailboxView }> {
  const { mailbox: found } = await manager(caller)
  const mailbox = connected(found)
  const { result } = await command(caller, { name: 'email.disconnectMailbox', idempotencyKey, input: { accountId: mailbox.id, version: body.version }, record: { type: 'IntegrationAccount', id: mailbox.id, expectedVersion: body.version } }, async (tools) => {
    const current = connected(await mailboxOf(tools.tx))
    const notSent = await endWaiting(tools, { identity: { accountId: current.id } }, 'DISCONNECTED', 'the mailbox was disconnected')
    const { ended, back } = await endSenders(tools.tx, current.id)
    await tools.tx.integrationAccount.update({ where: { id: current.id }, data: { status: 'DISABLED', credentialsSecretId: null, settings: { ...current.settings, ...EMPTY } }, select: { id: true } })
    if (current.credentialsSecretId) await tools.tx.secretValue.delete({ where: { id: current.credentialsSecretId }, select: { id: true } })
    tools.audit({ recordType: 'IntegrationAccount', recordId: current.id, before: { status: current.status, address: current.settings.address, key: 'sealed' }, after: { status: 'DISABLED', key: 'deleted', sendersEnded: ended, sendersBack: back, notSent } })
    tools.emit(eventFor(changed, { subject: current.id, companyId: null, payload: { accountId: current.id, change: 'DISCONNECTED', problem: null, ...byOf(tools) } }))
    return { notSent }
  })
  return { notSent: result.notSent, state: await readMailbox(runtime, caller) }
}

/** PUT /integrations/mailbox/limit: the most people the mailbox writes to in 24 hours. */
export async function setDailyLimit(runtime: EmailRuntime, caller: CommandCaller, body: { readonly version: number; readonly dailyLimit: number }, idempotencyKey?: string): Promise<{ readonly state: MailboxView }> {
  const { mailbox: found } = await manager(caller)
  const mailbox = connected(found)
  const most = mostLimitOf(mailbox.settings.service, mailbox.settings.address)
  if (body.dailyLimit > most) throw new ValidationError(`The mail service lets at most ${most} mails go in 24 hours.`, [{ path: 'body/dailyLimit', ...inWords(`At most ${most}.`, `Al massimo ${most}.`) }], `Il servizio di posta fa partire al massimo ${most} e-mail in 24 ore.`)
  await command(caller, { name: 'email.setMailboxLimit', idempotencyKey, input: { accountId: mailbox.id, ...body }, record: { type: 'IntegrationAccount', id: mailbox.id, expectedVersion: body.version } }, async (tools) => {
    const current = connected(await mailboxOf(tools.tx))
    const settings = await writeSettings(tools.tx, current, { dailyLimit: body.dailyLimit, fullSaidAt: null, codesSaidAt: null, linksSaidAt: null })
    const gone = await letWaitingGo(tools, { ...current, settings })
    tools.audit({ recordType: 'IntegrationAccount', recordId: current.id, before: { dailyLimit: current.settings.dailyLimit }, after: { dailyLimit: body.dailyLimit, gone } })
    if (body.dailyLimit !== current.settings.dailyLimit) tools.emit(eventFor(changed, { subject: current.id, companyId: null, payload: { accountId: current.id, change: 'LIMIT_SET', problem: null, dailyLimit: body.dailyLimit, ...byOf(tools) } }))
    return null
  })
  return { state: await readMailbox(runtime, caller) }
}

/** PUT /integrations/mailbox/returned: look for mails that came back, or not. */
export async function setReturned(runtime: EmailRuntime, caller: CommandCaller, body: { readonly version: number; readonly on: boolean }, idempotencyKey?: string): Promise<{ readonly state: MailboxView }> {
  const { mailbox: found } = await manager(caller)
  const mailbox = connected(found)
  await command(caller, { name: 'email.setMailboxReturned', idempotencyKey, input: { accountId: mailbox.id, ...body }, record: { type: 'IntegrationAccount', id: mailbox.id, expectedVersion: body.version } }, async (tools) => {
    const current = connected(await mailboxOf(tools.tx))
    await turnReturned(tools, current, body.on)
    tools.audit({ recordType: 'IntegrationAccount', recordId: current.id, before: { looksForReturned: current.settings.returned?.on === true, problem: current.settings.returned?.problem ?? null }, after: { looksForReturned: body.on } })
    if (body.on !== (current.settings.returned?.on === true) || current.settings.returned?.problem) tools.emit(eventFor(changed, { subject: current.id, companyId: null, payload: { accountId: current.id, change: body.on ? 'RETURNS_ON' : 'RETURNS_OFF', problem: null, ...byOf(tools) } }))
    return null
  })
  return { state: await readMailbox(runtime, caller) }
}

/** What follows for the senders and the queue when the account was paused or goes on (admin/connections, inside its command). */
export async function mailboxPaused(tools: CommandTools, accountId: string, paused: boolean): Promise<void> {
  const mailbox = await mailboxOf(tools.tx)
  if (!mailbox || mailbox.id !== accountId) return
  await markSenders(tools.tx, accountId, senderStateOf(mailbox, tools.now), tools.now)
  if (!paused) await letWaitingGo(tools, mailbox)
  tools.emit(eventFor(changed, { subject: accountId, companyId: null, payload: { accountId, change: paused ? 'PAUSED' : 'RESUMED', problem: null, ...byOf(tools) } }))
}


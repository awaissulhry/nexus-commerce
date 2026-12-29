/**
 * Settings › Mail — the mail service of this business, set up by one person with one press at a time and no terminal:
 *
 *   KEY     the key of the mail service (Resend) is pasted. Nexus asks the service first: is it right, may it do everything
 *   DOMAIN  the domain mails come from: found there, or made there
 *   LINES   the lines (DNS) to copy to the company that holds the domain. Nexus looks again by itself (jobs/mail-setup.job.ts)
 *   TEST    "Send a test to me". When the service takes that mail, and only then, the business sends with its own mail service
 *   ON      it sends. Mails to buyers that nobody pressed for have a switch of their own, born off
 *
 * The key is kept as the channel secrets are (`encryptCredentials`), it is never in an answer, a log, an error or the change history.
 * What the terminal way checked (cloud mail-key script) is checked here too: how the key begins, its signs, its length, that it is right,
 * that it is one with full access, that the domain stands there and is verified, and one test mail before anything counts.
 *
 * Until TEST nothing changes for anybody: the lines of the server count, as before.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { encryptCredentials } from '../../../lib/crypto.js'
import { logger } from '../../../utils/logger.js'
import { AccountError, checkDomain, listDomains, makeOrFindDomain, readDomain, type MailDomain } from '../../email/resend-account.js'
import { buyerMailsByThemselves, mailRefusedWords, sendBy } from '../../email/transport.js'
import { keyLooksReal, lineStops, mailService, mailsStopped, openKey, serverFrom, serverSends, type MailService } from '../../email/mail-service.js'
import { organisationOf } from '../../messages/sources/mail/sender-check.js'
import { asSaid, ensureRow, FAILED, keyOf, linesOf, linkOf, LOOKS_FOR_MS, MailSetupError, note, stop, theRow, type Actor, type LineView, type Row } from './mail-row.js'
import { carryBoxOver, lookAtBox, readBox, type BoxView } from './mailbox.service.js'

const MINUTE = 60_000

// ── What the page shows ─────────────────────────────────────────────

export type MailStep = 'KEY' | 'DOMAIN' | 'LINES' | 'TEST' | 'ON'
export interface MailView {
  step: MailStep
  /** The line of the server that stops every mail. */
  stopped: boolean
  /** Do the lines of the server send today for this business? With what address? */
  server: { sends: boolean; from: string | null }
  key: { set: boolean; refused: boolean }
  domain: string | null
  address: string | null
  status: string | null
  /** The service found nothing for 72 hours, or lost what it knew. */
  failed: boolean
  lines: LineView[]
  connect: { name: string; url: string } | null
  lookedAt: string | null
  lookError: string | null
  /** Until then Nexus looks by itself; null = it does not. */
  looksUntil: string | null
  /** A name for the domain, made of the address of the company. */
  suggestion: string | null
  testTo: string | null
  startedAt: string | null
  buyers: { on: boolean; since: string | null; /** Why it cannot be switched on now. */ held: string | null; /** The line of the server decides, not this page. */ byLine: boolean }
  box: BoxView
}

/** Mailboxes at a free provider: nobody can put lines into their domain. */
const FREE = /^(?:gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|gmx|web|libero|virgilio|alice|tin|tiscali|t-online|freenet|orange|wanadoo|free|laposte|sfr|proton|protonmail|pm|mail|zoho|yandex|pec|legalmail|aruba|arubapec)\.[a-z.]{2,6}$/
const DOMAIN = /^(?=.{4,190}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/
const ownDomain = (value: string | null | undefined): string | null => {
  const host = (value ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/^www\./, '')
  return DOMAIN.test(host) && !FREE.test(host) && !/(?:^|\.)(?:myshopify\.com|resend\.dev|etsy\.com|ebay\.[a-z.]+|amazon\.[a-z.]+)$/.test(host) ? organisationOf(host) : null
}
/** "post.example.com": a part of their own domain, so that the mailboxes they have stay as they are. */
export async function suggestedDomain(): Promise<string | null> {
  const company = await prisma.brandSettings.findFirst({ orderBy: { createdAt: 'asc' }, select: { contactEmail: true, websiteUrl: true } })
  const own = ownDomain(company?.contactEmail?.split('@')[1]) ?? ownDomain(company?.websiteUrl)
  return own ? `post.${own}` : null
}

const stepOf = (row: Row | null): MailStep => (!row?.credentials || row.keyRefusedAt ? 'KEY' : !row.domainId ? 'DOMAIN' : row.startedAt ? 'ON' : !row.sendingOk ? 'LINES' : 'TEST')

export async function readMailSetup(actor: Actor): Promise<MailView> {
  const [row, by] = await Promise.all([theRow(), buyerMailsByThemselves()])
  const step = stepOf(row)
  const [suggestion, box] = await Promise.all([step === 'DOMAIN' ? suggestedDomain() : null, readBox(row)])
  return {
    step, stopped: mailsStopped(), server: { sends: serverSends() && keyLooksReal(), from: serverFrom() || null }, key: { set: !!row?.credentials, refused: !!row?.keyRefusedAt },
    domain: row?.domain ?? null, address: row?.domain ? `${row.senderName}@${row.domain}` : null, status: row?.domainStatus ?? null, failed: FAILED.includes(row?.domainStatus ?? ''),
    lines: linesOf(row?.records, row?.domain ?? null).filter((line) => line.kind === 'SEND'), connect: (row?.connect as MailView['connect'] | null) ?? null,
    lookedAt: row?.lookedAt?.toISOString() ?? null, lookError: row?.lookError ?? null, looksUntil: row?.lookUntil && row.lookUntil > new Date() && !row.sendingOk ? row.lookUntil.toISOString() : null,
    suggestion, testTo: actor.email, startedAt: row?.startedAt?.toISOString() ?? null,
    buyers: { on: by.on, since: by.since?.toISOString() ?? null, held: lineStops('NEXUS_ENABLE_AUTO_BUYER_MAILS') ? 'The server does not allow it.' : !row?.startedAt ? 'First your own mails must work.' : null, byLine: by.on && row?.buyerMails == null },
    box,
  }
}

// ── 1. The key ──────────────────────────────────────────────────────

/** Why this cannot be a key of Resend; null = it can be one. The same tests as the terminal way had. */
export function keyFault(key: string): string | null {
  if (!key.startsWith('re_')) return 'The key must start with re_. Copy it again.'
  if (!/^[A-Za-z0-9_-]+$/.test(key)) return 'The key has a sign that does not belong there. Is it cut short? Copy it again.'
  return key.length < 20 ? 'The key is too short. Copy it again.' : null
}

export async function saveKey(input: unknown, actor: Actor): Promise<void> {
  const key = typeof input === 'string' ? input.replace(/\s+/g, '') : ''
  const fault = key ? keyFault(key) : 'Paste the key first.'
  if (fault) stop('KEY_FORM', `${fault} Nothing was saved.`, 400)
  // Asked before anything is written: is it right, and may it do more than send (only then does the list come).
  const there = await listDomains(key).catch((error) => asSaid<MailDomain[]>(error))
  const { blob, keyId } = await encryptCredentials({ apiKey: key })
  const row = await ensureRow(actor)
  // Another account may not know our domain: then its lines, and the yes to send, count no more.
  const same = row.domainId ? there.find((domain) => domain.name === row.domain) : undefined
  await prisma.businessMail.update({
    where: { id: row.id },
    data: {
      credentials: blob, credentialsKeyId: keyId, keyRefusedAt: null, lookError: null, updatedBy: actor.id,
      ...(same ? { domainId: same.id } : row.domainId ? { domain: null, domainId: null, domainStatus: null, sendingOk: false, records: Prisma.DbNull, connect: Prisma.DbNull, startedAt: null, ...noYes(row) } : {}),
    },
  })
  await note({ mailKey: row.credentials ? 'saved' : 'none' }, { mailKey: row.credentials ? 'a new one is saved' : 'saved', ...(same || !row.domainId ? {} : { mailDomain: null }) })
  if (row.boxHookId) await carryBoxOver(key, there, actor)
}

/** The key goes away, and with it everything that was sent by it. The domain stays at Resend. */
export async function forgetKey(actor: Actor): Promise<void> {
  const row = await theRow()
  if (!row?.credentials) return
  await prisma.businessMail.update({
    where: { id: row.id },
    data: { credentials: null, credentialsKeyId: null, keyRefusedAt: null, domain: null, domainId: null, domainStatus: null, sendingOk: false, records: Prisma.DbNull, connect: Prisma.DbNull, startedAt: null, ...noYes(row), boxDomain: null, boxDomainId: null, boxStatus: null, boxOk: false, boxRecords: Prisma.DbNull, boxConnect: Prisma.DbNull, boxHookId: null, boxHookSecret: null, boxHookKeyId: null, lookUntil: null, lookError: null, updatedBy: actor.id },
  })
  await note({ mailKey: 'saved', mailDomain: row.domain }, { mailKey: 'none', mailDomain: null })
}

/** The yes to mails that go to buyers by themselves was for the domain before. A person's OFF stays: without a word the line of the server would count again. */
const noYes = (row: Pick<Row, 'buyerMails'>) => (row.buyerMails === false ? {} : { buyerMails: null, buyerMailsAt: null })

// ── 2. The domain ───────────────────────────────────────────────────

/** What stands at the mail service already, so a person does not have to type it. */
export async function domainsThere(): Promise<Array<{ name: string; ready: boolean }>> {
  const all = await keyOf(await theRow()).then(listDomains).catch((error) => asSaid<MailDomain[]>(error))
  return all.map(({ name, sendingOk }) => ({ name, ready: sendingOk })).sort((a, b) => Number(b.ready) - Number(a.ready) || a.name.localeCompare(b.name))
}

const looked = (domain: MailDomain) => ({ domainId: domain.id, domain: domain.name, domainStatus: domain.status, sendingOk: domain.sendingOk, records: domain.lines as unknown as Prisma.InputJsonValue, lookedAt: new Date(), lookError: null })
export async function chooseDomain(input: unknown, actor: Actor): Promise<void> {
  const name = (typeof input === 'string' ? input : '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^.*@/, '').replace(/[/?#].*$/, '').replace(/^www\./, '').replace(/\.$/, '')
  if (!DOMAIN.test(name)) stop('BAD_DOMAIN', 'This is not a domain. It looks like post.your-shop.com.', 400)
  if (FREE.test(name) || /(?:^|\.)resend\.(?:dev|com)$/.test(name)) stop('NOT_YOURS', 'This domain is not yours, so nobody can put lines into it. Take the domain of your shop.', 400)
  const row = await theRow(), key = await keyOf(row)
  const domain = await makeOrFindDomain(key, name).catch((error) => asSaid<MailDomain>(error))
  if (!domain.sendingOk) await checkDomain(key, domain.id).catch(() => undefined)
  const connect = domain.sendingOk ? Prisma.DbNull : await linkOf(key, domain.id)
  // Another domain than the one that sends: the yes was for the old one.
  const other = row!.domain !== domain.name
  await prisma.businessMail.update({ where: { id: row!.id }, data: { ...looked(domain), connect, lookUntil: new Date(Date.now() + LOOKS_FOR_MS), updatedBy: actor.id, ...(other ? { startedAt: null, ...noYes(row!) } : {}) } })
  if (other) await note({ mailDomain: row!.domain }, { mailDomain: domain.name })
}

export async function changeSender(input: unknown, actor: Actor): Promise<void> {
  const name = (typeof input === 'string' ? input : '').trim().toLowerCase()
  if (!/^[a-z0-9](?:[a-z0-9._-]{0,38}[a-z0-9])?$/.test(name) || name.includes('..')) stop('BAD_NAME', 'Use letters, numbers, a dot or a dash. For example: mail', 400)
  const row = (await theRow()) ?? stop('NO_KEY', 'Paste the key of Resend first.')
  if (row.senderName === name) return
  await prisma.businessMail.update({ where: { id: row.id }, data: { senderName: name, updatedBy: actor.id } })
  await note({ mailSender: row.senderName }, { mailSender: name })
}

// ── 3. The lines ────────────────────────────────────────────────────

/** Asks the mail service again. It checks by itself for 72 hours; what it gave up on is started again here. Answers if sending became ready now. */
export async function look(options: { pressed?: boolean } = {}): Promise<{ ready: boolean; boxReady: boolean }> {
  const row = await theRow()
  if (!row?.credentials || (!row.domainId && !row.boxDomainId)) return { ready: false, boxReady: false }
  try {
    const key = await keyOf(row)
    let ready = false
    if (row.domainId) {
      const again = options.pressed ? !row.sendingOk : false
      if (again) await checkDomain(key, row.domainId)
      const domain = (await readDomain(key, row.domainId)) ?? stop('GONE', 'Resend does not know this domain any more. Choose it again.')
      if (!again && !domain.sendingOk && ['not_started', ...FAILED].includes(domain.status)) await checkDomain(key, row.domainId)
      // Once it was good, a moment without an answer from the internet takes nothing back: the mail service itself decides at each mail.
      await prisma.businessMail.updateMany({ where: { id: row.id, domainId: row.domainId }, data: { ...looked(domain), keyRefusedAt: null, ...(options.pressed ? { lookUntil: new Date(Date.now() + LOOKS_FOR_MS) } : {}) } })
      ready = domain.sendingOk && !row.sendingOk
    }
    return { ready, boxReady: await lookAtBox(key, row, options) }
  } catch (error) {
    const words = error instanceof MailSetupError || error instanceof AccountError ? error.message : 'Nexus could not ask Resend now.'
    if (!(error instanceof MailSetupError || error instanceof AccountError)) logger.warn('[mail-setup] a look broke', { kind: error instanceof Error ? error.name : 'unknown' })
    await prisma.businessMail.updateMany({ where: { id: row.id }, data: { lookedAt: new Date(), lookError: words, ...(error instanceof AccountError && error.problem === 'key' ? { keyRefusedAt: new Date() } : {}) } })
    return { ready: false, boxReady: false }
  }
}

// ── 4. The test, and the yes ────────────────────────────────────────

/** One mail to the person who presses. When the service takes it, this business sends with its own mail service from now on. */
export async function sendTest(actor: Actor): Promise<{ to: string; started: boolean }> {
  const to = actor.email ?? stop('NO_ADDRESS', 'Your account has no e-mail address.')
  if (mailsStopped()) stop('STOPPED', 'The server does not let any mail out. The person who looks after the server must allow it.')
  const row = await theRow()
  if (!row?.credentials) return stop('NO_KEY', 'Paste the key of Resend first.')
  if (!row.domain || !row.sendingOk) stop('NOT_READY', 'The internet has not seen the lines yet. The test comes after that.')
  const mine: MailService = { owner: 'BUSINESS', real: true, leaves: true, held: null, from: `Nexus <${row.senderName}@${row.domain}>`, domains: [row.domain!], key: () => openKey(row.credentials) }
  const sent = await sendBy(mine, {
    to, subject: 'Nexus: your mails work', tag: 'mail-setup-test', idempotencyKey: `mail-test-${row.id}-${Math.floor(Date.now() / MINUTE)}`,
    text: `This is the test of Nexus.\n\nYour mails work. They come from ${row.senderName}@${row.domain}.\n\nYou have nothing to do with this mail.`,
  })
  if (!sent.ok) {
    logger.warn('[mail-setup] the test was not taken', { error: sent.error })
    if (sent.noAnswer) stop('NO_ANSWER', 'Resend gave no answer. Try again in some minutes.', 502)
    const verify = /verif/i.test(sent.error ?? '')
    stop('REFUSED', verify ? `Resend does not send for “${row.domain}” yet. Wait a little, then press again.` : (await mailRefusedWords(sent)).replace(/ An owner puts it right in Settings › Mail\./, ' Paste the key again.'), 502)
  }
  const { count } = await prisma.businessMail.updateMany({ where: { id: row.id, startedAt: null, domainId: row.domainId, credentials: row.credentials }, data: { startedAt: new Date(), updatedBy: actor.id } })
  if (count) { await note({ mailsOn: false }, { mailsOn: true }); await tellAmazonAddress() }
  return { to, started: count === 1 }
}

/** Amazon takes an answer only from an address it knows. The address changed with the mail service, so that step is open again. */
async function tellAmazonAddress(): Promise<void> {
  const { senderOfTheBusiness } = await import('../../messages/source-read.js')
  const now = await senderOfTheBusiness()
  if (!now) return
  const rows = await prisma.messageSource.findMany({ where: { kind: 'AMAZON_MAIL', OR: [{ sendingAddress: null }, { sendingAddress: { not: now } }] }, select: { id: true, stepsDone: true } })
  for (const { id, stepsDone } of rows) {
    const steps = { ...(stepsDone && typeof stepsDone === 'object' && !Array.isArray(stepsDone) ? (stepsDone as Record<string, unknown>) : {}) }
    delete steps.sending
    await prisma.messageSource.update({ where: { id }, data: { sendingAddress: now, stepsDone: steps as Prisma.InputJsonValue } })
  }
}

/** "Stop": the lines of the server count again. Everything that was set up stays, so one press starts it again. */
export async function stopSending(actor: Actor): Promise<void> {
  const row = await theRow()
  if (!row?.startedAt) return
  await prisma.businessMail.update({ where: { id: row.id }, data: { startedAt: null, buyerMails: row.buyerMails === null ? null : false, updatedBy: actor.id } })
  await note({ mailsOn: true }, { mailsOn: false })
}

// ── 5. Mails to buyers that nobody pressed for ──────────────────────

export async function switchBuyerMails(on: unknown, actor: Actor): Promise<void> {
  if (typeof on !== 'boolean') return stop('BAD_INPUT', 'On or off.', 400)
  const row = await theRow()
  if (on) {
    if (lineStops('NEXUS_ENABLE_AUTO_BUYER_MAILS')) stop('STOPPED', 'The server does not allow it.')
    if (!row?.startedAt || !(await mailService()).leaves) stop('NOT_READY', 'First your own mails must work.')
  }
  const kept = row ?? await ensureRow(actor)
  if (kept.buyerMails === on) return
  // From now on: what waited from before is not sent (transport.ts, `since`).
  await prisma.businessMail.update({ where: { id: kept.id }, data: { buyerMails: on, buyerMailsAt: new Date(), updatedBy: actor.id } })
  await note({ buyerMails: !!kept.buyerMails }, { buyerMails: on })
}

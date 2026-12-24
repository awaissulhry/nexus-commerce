/**
 * Messages — the accounts Nexus reads (MessageSource): one row per account and way of reading. The key says it once:
 * "<kind>:<connection or ->:<markets sorted, or ->", so the same account is never set up twice.
 *
 *   ensureEbaySources    every connected eBay account gets its row by itself: there is nothing to set up but the sign-in
 *   missingMailSources   connected accounts that need a reading address and have none yet
 *   setUpMailSource      makes one: a new address nobody can guess, on the receiving domain
 *   changeSource         on and off, name, our sending address, "I did this step"
 *   waitForMail          the test of a mail account: the next mail answers it (`mailCame`). All tests: source-test.ts
 */
import { randomBytes } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import type { SourceKind } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { isOwnConnection, listActiveConnections, type ConnectionRow } from '../../connection-resolver.service.js'
import { refuse } from '../refusal.js'
import { usableEmail } from '../thread-store.js'

export const sourceKeyOf = (kind: SourceKind, connectionId: string | null, markets: readonly string[] = []): string =>
  `${kind}:${connectionId ?? '-'}:${[...new Set(markets.map((m) => m.trim().toUpperCase()).filter(Boolean))].sort().join(',') || '-'}`

export const accountName = (row: Pick<ConnectionRow, 'accountLabel' | 'displayName'>, fallback: string): string => row.accountLabel?.trim() || row.displayName?.trim() || fallback
/** The id of a row that does not stand in the database yet. */
export const newSourceId = (kind: SourceKind, connectionId: string, markets: readonly string[]) => `new:${sourceKeyOf(kind, connectionId, markets)}`

/** Every connected eBay account of this business gets its row: nothing has to be set up for eBay but the sign-in. */
export async function ensureEbaySources(): Promise<{ id: string; connectionId: string; isOn: boolean; cursorAt: Date | null }[]> {
  const accounts = (await listActiveConnections('EBAY')).filter(isOwnConnection)
  if (!accounts.length) return []
  const where = { kind: 'EBAY_API', connectionId: { in: accounts.map((a) => a.id) } }
  const known = new Set((await prisma.messageSource.findMany({ where, select: { connectionId: true } })).map((row) => row.connectionId))
  const missing = accounts.filter((account) => !known.has(account.id))
  if (missing.length) await prisma.messageSource.createMany({ skipDuplicates: true, data: missing.map((account) => ({ kind: 'EBAY_API', connectionId: account.id, sourceKey: sourceKeyOf('EBAY_API', account.id), label: accountName(account, 'eBay') })) })
  const rows = await prisma.messageSource.findMany({ where, orderBy: { createdAt: 'asc' }, select: { id: true, connectionId: true, isOn: true, cursorAt: true } })
  return rows.map((row) => ({ ...row, connectionId: row.connectionId! }))
}

// ── Mail ────────────────────────────────────────────────────────────

const MAIL_KIND: Record<string, SourceKind> = { AMAZON: 'AMAZON_MAIL', SHOPIFY: 'SHOP_MAIL', ETSY: 'ETSY_MAIL' }
export interface MissingSource { kind: SourceKind; account: ConnectionRow; markets: string[] }

/** Amazon: one row for the EU countries of an account and one for the United Kingdom, as Seller Central has them. */
export async function missingMailSources(accounts: readonly ConnectionRow[], rows: readonly { kind: string; connectionId: string | null; markets: string[] }[]): Promise<MissingSource[]> {
  const wanted = accounts.filter((account) => MAIL_KIND[account.channelType])
  if (!wanted.length) return []
  const markets = wanted.some((a) => a.channelType === 'AMAZON') ? (await prisma.marketplace.findMany({ where: { channel: 'AMAZON', isActive: true }, orderBy: { code: 'asc' }, select: { code: true } })).map((m) => (m.code === 'GB' ? 'UK' : m.code)) : []
  return wanted.flatMap((account): MissingSource[] => {
    const kind = MAIL_KIND[account.channelType]
    // A source nobody tied to an account (typed in by hand) reads for all of them.
    const have = rows.filter((row) => row.kind === kind && (row.connectionId === account.id || row.connectionId === null))
    if (kind !== 'AMAZON_MAIL') return have.length ? [] : [{ kind, account, markets: [] }]
    if (have.some((row) => !row.markets.length)) return []
    const covered = new Set(have.flatMap((row) => row.markets))
    const left = markets.filter((code) => !covered.has(code))
    const groups = [left.filter((code) => code !== 'UK'), left.filter((code) => code === 'UK')].filter((group) => group.length)
    return groups.map((group) => ({ kind, account, markets: group }))
  })
}

const MAIL_DOMAIN = 'NEXUS_MESSAGES_MAIL_DOMAIN'
/** The domain whose mails the provider hands to Nexus; null = not set up on this server. */
export function mailDomain(): string | null {
  const value = (process.env[MAIL_DOMAIN] ?? '').trim().toLowerCase().replace(/^@/, '')
  return /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(value) ? value : null
}
/** "uk-7f3a9c2e41@in.example.com": the front says which account to a person, the rest nobody can guess. */
const newAddress = (kind: SourceKind, markets: readonly string[], domain: string) =>
  `${kind === 'AMAZON_MAIL' ? (markets.length === 1 ? markets[0].toLowerCase() : 'amazon') : kind === 'ETSY_MAIL' ? 'etsy' : 'shop'}-${randomBytes(5).toString('hex')}@${domain}`

const audit = (tx: Prisma.TransactionClient, actor: string, id: string, action: string, after: Record<string, unknown>) =>
  tx.auditLog.create({ data: { userId: actor, entityType: 'MessageSource', entityId: id, action, after: after as Prisma.InputJsonValue } })

/** Gives a connected account its reading address. Pressed twice, it is the same row. Answers the row's id. */
export async function setUpMailSource(input: Record<string, unknown>, sendingAddress: string | null, actor: string): Promise<string> {
  const kind = input.kind as SourceKind
  const markets = Array.isArray(input.markets) ? input.markets.filter((m): m is string => typeof m === 'string' && /^[A-Z]{2}$/.test(m)) : []
  if (typeof input.connectionId !== 'string' || !Object.values(MAIL_KIND).includes(kind)) return refuse('BAD_INPUT')
  const account = (await listActiveConnections()).filter(isOwnConnection).find((row) => row.id === input.connectionId && MAIL_KIND[row.channelType] === kind)
  if (!account) return refuse('NOT_FOUND', 'This account is not connected here.')
  const domain = mailDomain() ?? refuse('SWITCH_OFF', 'Nexus has no receiving domain for mails yet. Set it up at the mail service first (one DNS line), then press again.')
  const sourceKey = sourceKeyOf(kind, account.id, markets)
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.messageSource.createMany({ skipDuplicates: true, data: [{ kind, connectionId: account.id, sourceKey, label: accountName(account, 'Main'), markets: [...markets].sort(), address: newAddress(kind, markets, domain), sendingAddress: kind === 'AMAZON_MAIL' ? sendingAddress : null }] })
    const row = await tx.messageSource.findFirstOrThrow({ where: { sourceKey }, select: { id: true } })
    if (count) await audit(tx, actor, row.id, 'message-source.set-up', { kind, connectionId: account.id, markets })
    return row.id
  })
}

const STEPS = ['sending', 'reading']
export async function changeSource(id: string, input: Record<string, unknown>, actor: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const row = await tx.messageSource.findFirst({ where: { id } })
    if (!row) return refuse('NOT_FOUND', 'This account is not here.')
    const data: Prisma.MessageSourceUncheckedUpdateInput = {}
    if ('isOn' in input) data.isOn = typeof input.isOn === 'boolean' ? input.isOn : refuse('BAD_INPUT')
    if ('label' in input) data.label = typeof input.label === 'string' && input.label.trim() && input.label.trim().length <= 60 ? input.label.trim() : refuse('BAD_INPUT', 'A name has 1 to 60 signs.')
    if ('silentAfterHours' in input) data.silentAfterHours = Number.isInteger(input.silentAfterHours) && (input.silentAfterHours as number) >= 1 && (input.silentAfterHours as number) <= 720 ? input.silentAfterHours as number : refuse('BAD_INPUT', 'Between 1 and 720 hours.')
    const steps = { ...(row.stepsDone && typeof row.stepsDone === 'object' && !Array.isArray(row.stepsDone) ? row.stepsDone as Record<string, unknown> : {}) }
    if ('sendingAddress' in input) {
      if (row.kind !== 'AMAZON_MAIL') refuse('BAD_INPUT', 'Only Amazon needs a sending address.')
      const address = input.sendingAddress === null ? null : usableEmail(String(input.sendingAddress))?.toLowerCase() ?? refuse('BAD_INPUT', 'This is not a whole e-mail address.')
      data.sendingAddress = address
      // Amazon knows the old address, not this one: the step is open again.
      if (address !== row.sendingAddress) delete steps.sending
    }
    if ('step' in input) {
      const step = input.step as { id?: unknown; done?: unknown } | null
      if (!step || !STEPS.includes(step.id as string) || typeof step.done !== 'boolean') return refuse('BAD_INPUT')
      if (step.done) steps[step.id as string] = new Date().toISOString()
      else delete steps[step.id as string]
    }
    data.stepsDone = steps as Prisma.InputJsonValue
    await tx.messageSource.update({ where: { id }, data })
    await audit(tx, actor, id, 'message-source.change', Object.fromEntries(['isOn', 'label', 'silentAfterHours', 'sendingAddress', 'step'].filter((key) => key in input).map((key) => [key, input[key]])))
  })
}

/** Mail: from now on Nexus waits for the next mail of this account. */
export async function waitForMail(id: string, actor: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.messageSource.updateMany({ where: { id, address: { not: null } }, data: { testAskedAt: new Date(), testOkAt: null } })
    if (!count) refuse('NOT_FOUND', 'This account has no reading address yet.')
    await audit(tx, actor, id, 'message-source.test', {})
  })
}
/** A mail of this account was read: that answers a test that waits, and says the forward works. */
export async function mailCame(id: string, at: Date, now = new Date()): Promise<void> {
  const row = await prisma.messageSource.findFirst({ where: { id }, select: { lastInAt: true, testAskedAt: true, testOkAt: true } })
  if (!row) return
  await prisma.messageSource.update({ where: { id }, data: { lastReadAt: now, lastReadError: null, ...(!row.lastInAt || at > row.lastInAt ? { lastInAt: at } : {}), ...(row.testAskedAt && !row.testOkAt ? { testOkAt: now } : {}) } })
}

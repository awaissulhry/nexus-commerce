/**
 * Messages › Settings — the accounts Nexus reads and answers, with their health, what they read and send, and the steps
 * still to do. READ ONLY: a connected account that nobody set up yet shows as a row whose id starts with "new:"; nothing
 * is written before somebody presses (source-store.ts).
 */
import type { HealthView, SourceKind, SourceView } from '@nexus/shared/messages'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { envEnabled } from '../../utils/env-flag.js'
import { resolveBusinessIdentity } from '../business-identity.service.js'
import { isOwnConnection, listActiveConnections, type ConnectionRow } from '../connection-resolver.service.js'
import { EBAY_MESSAGE_SCOPE } from '../cx/connectors/ebay/scopes.js'
import { EBAY_MESSAGE_TOPIC } from '../cx/ingress/ebay-message-notice.js'
import { ebayMessageNoticesEnabled } from '../cx/ingress/ebay-processing-policy.js'
import { sendsAs } from '../email/transport.js'
import { routeIsLive } from './message-route.js'
import { bandHealth, isMailSource, sourceView, type SourceFacts } from './source-health.js'
import { ebayReadOn } from './sources/ebay-read.js'
import { INBOUND_MAIL_SWITCH, MAIL_EVENT } from './sources/mail/mail-event.js'
import { accountName, mailDomain, missingMailSources, newSourceId } from './sources/source-store.js'

const DAY = 86_400_000
const SEND_ROUTE = { AMAZON_MAIL: 'AMAZON_MAIL', EBAY_API: 'EBAY', SHOP_MAIL: 'EMAIL', ETSY_MAIL: 'ETSY', META_API: 'INSTAGRAM' } as const satisfies Record<SourceKind, string>
/** "Shop <hello@example.com>" → "hello@example.com". */
const bare = (from: string | null | undefined): string | null => /<([^<>\s]+@[^<>\s]+)>/.exec(from ?? '')?.[1] ?? (from?.includes('@') ? from.trim() : null)

/** Mails that came in and are not read yet, by account: the ledger knows them, whatever the switches say. */
async function openMails(now: Date): Promise<Map<string, { waiting: number; lost: number }>> {
  const rows = await prisma.webhookEvent.findMany({
    where: { channel: MAIL_EVENT.channel, eventType: MAIL_EVENT.type, archivedAt: null, OR: [{ status: { in: ['pending', 'failed'] }, createdAt: { lt: new Date(now.getTime() - 5 * 60_000) } }, { status: 'dlq', createdAt: { gte: new Date(now.getTime() - 30 * DAY) } }] },
    select: { status: true, payload: true }, take: 1000,
  })
  const open = new Map<string, { waiting: number; lost: number }>()
  for (const row of rows) {
    const id = (row.payload as { sourceId?: unknown } | null)?.sourceId
    if (typeof id !== 'string') continue
    const at = open.get(id) ?? { waiting: 0, lost: 0 }
    at[row.status === 'dlq' ? 'lost' : 'waiting']++
    open.set(id, at)
  }
  return open
}

/** eBay accounts whose push notice was used in the last 7 days: only that proves "Live". */
async function pushedAccounts(now: Date): Promise<Set<string>> {
  if (!ebayMessageNoticesEnabled()) return new Set()
  const rows = await prisma.webhookEvent.findMany({ where: { channel: 'EBAY', eventType: EBAY_MESSAGE_TOPIC, status: 'done', processedAt: { gte: new Date(now.getTime() - 7 * DAY) }, connectionId: { not: null } }, distinct: ['connectionId'], select: { connectionId: true } })
  return new Set(rows.map((row) => row.connectionId!))
}

/** The address the mails of this business leave from; null = it has none yet. */
export async function senderOfTheBusiness(): Promise<string | null> {
  try {
    const found = await resolveBusinessIdentity()
    return found.ok === false ? null : bare(sendsAs(found.identity.emailFrom).from) || null
  } catch (error) {
    logger.warn('messages: the shop address could not be read', { kind: error instanceof Error ? error.name : 'unknown' })
    return null
  }
}

/** Every account with its facts: the rows that stand, then the connected accounts that have none yet. */
export async function readSourceFacts(now = new Date()): Promise<SourceFacts[]> {
  const [rows, accounts, mails, pushed, sender] = await Promise.all([
    prisma.messageSource.findMany({ orderBy: [{ kind: 'asc' }, { label: 'asc' }], include: { connection: { select: { authStatus: true, isActive: true, grantedScopes: true, ebaySignInName: true } } } }),
    listActiveConnections().then((all) => all.filter(isOwnConnection)),
    openMails(now), pushedAccounts(now), senderOfTheBusiness(),
  ])
  const mailOn = envEnabled(INBOUND_MAIL_SWITCH)
  const common = (kind: SourceKind) => ({ readOn: kind === 'META_API' ? undefined : isMailSource(kind) ? mailOn : ebayReadOn(), sendOn: routeIsLive(SEND_ROUTE[kind]), shopSender: sender })
  const stand = rows.map((row): SourceFacts => {
    const kind = row.kind as SourceKind
    const account = row.connection
    return {
      ...common(kind), id: row.id, kind, label: row.label, isOn: row.isOn, lastInAt: row.lastInAt, lastReadAt: row.lastReadAt, lastReadError: row.lastReadError, lastFailureAt: row.lastFailureAt, lastFailureWords: row.lastFailureWords,
      silentAfterHours: row.silentAfterHours, connectionId: row.connectionId, markets: row.markets, address: row.address, sendingAddress: row.sendingAddress, testAskedAt: row.testAskedAt, testOkAt: row.testOkAt,
      stepsDone: row.stepsDone && typeof row.stepsDone === 'object' && !Array.isArray(row.stepsDone) ? row.stepsDone as Record<string, unknown> : {},
      connectionStatus: account ? (account.isActive ? account.authStatus : 'disconnected') : null, signInName: account?.ebaySignInName ?? null,
      ...(kind === 'EBAY_API' && account ? { hasRight: account.grantedScopes.includes(EBAY_MESSAGE_SCOPE), pushed: pushed.has(row.connectionId!) } : {}),
      ...(isMailSource(kind) ? mails.get(row.id) : {}),
    }
  })
  const empty = (kind: SourceKind, account: ConnectionRow, markets: string[], label: string): SourceFacts => ({
    ...common(kind), id: newSourceId(kind, account.id, markets), kind, label, isOn: true, lastInAt: null, lastReadAt: null, lastReadError: null, lastFailureAt: null, lastFailureWords: null, silentAfterHours: 48,
    connectionId: account.id, markets, address: null, sendingAddress: null, testAskedAt: null, testOkAt: null, stepsDone: {}, connectionStatus: account.authStatus, signInName: account.ebaySignInName ?? null,
    ...(kind === 'EBAY_API' ? { hasRight: account.grantedScopes.includes(EBAY_MESSAGE_SCOPE) } : { notSetUp: true, mailReady: mailDomain() !== null }),
  })
  const read = new Set(rows.filter((row) => row.kind === 'EBAY_API').map((row) => row.connectionId))
  return [
    ...stand,
    ...(await missingMailSources(accounts, rows)).map(({ kind, account, markets }) => empty(kind, account, markets, accountName(account, 'Main'))),
    ...accounts.filter((account) => account.channelType === 'EBAY' && !read.has(account.id)).map((account) => empty('EBAY_API', account, [], accountName(account, 'eBay'))),
  ]
}

const ORDER: SourceKind[] = ['AMAZON_MAIL', 'EBAY_API', 'SHOP_MAIL', 'ETSY_MAIL', 'META_API']
export async function readSources(now = new Date()): Promise<{ sources: SourceView[]; band: HealthView[] }> {
  const facts = (await readSourceFacts(now)).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
  return { sources: facts.map((row) => sourceView(row, now)), band: bandHealth(facts, now) }
}

/**
 * Messages › Settings — the accounts Nexus reads and answers, with their health, what they read and send, and the steps
 * still to do. READ ONLY: a connected account that nobody set up yet shows as a row whose id starts with "new:"; nothing
 * is written before somebody presses (source-store.ts).
 */
import type { HealthView, SourceKind, SourceView } from '@nexus/shared/messages'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { resolveBusinessIdentity } from '../business-identity.service.js'
import { isOwnConnection, listActiveConnections, type ConnectionRow } from '../connection-resolver.service.js'
import { EBAY_MESSAGE_SCOPE } from '../cx/connectors/ebay/scopes.js'
import { EBAY_MESSAGE_TOPIC } from '../cx/ingress/ebay-message-notice.js'
import { ebayMessageNoticesEnabled } from '../cx/ingress/ebay-processing-policy.js'
import { sendsAs } from '../email/transport.js'
import { readSwitches, routeState } from './message-ways.js'
import { bandHealth, isMailSource, sourceView, type SourceFacts } from './source-health.js'
import { ebayReadOn } from './sources/ebay-read.js'
import { MAIL_EVENT } from './sources/mail/mail-event.js'
import { mailDomain, readsMails } from './sources/mail/own-box.js'
import { missingRights, mayRead } from './meta-window.js'
import { META_KIND, isMetaKind, metaChatAccounts, platformOf } from './sources/meta-accounts.js'
import { metaReadOn } from './sources/meta-read.js'
import { accountName, missingMailSources, newSourceId } from './sources/source-store.js'
import { doorUrl, verifyWordOf, WHATSAPP_KIND } from './sources/whatsapp/whatsapp-setup.js'

const DAY = 86_400_000
const SEND_ROUTE = { AMAZON_MAIL: 'AMAZON_MAIL', EBAY_API: 'EBAY', SHOP_MAIL: 'EMAIL', ETSY_MAIL: 'ETSY', INSTAGRAM_API: 'INSTAGRAM', MESSENGER_API: 'MESSENGER', WHATSAPP_API: 'WHATSAPP' } as const satisfies Record<SourceKind, string>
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
    return found.ok === false ? null : bare((await sendsAs(found.identity.emailFrom)).from) || null
  } catch (error) {
    logger.warn('messages: the shop address could not be read', { kind: error instanceof Error ? error.name : 'unknown' })
    return null
  }
}

/** Every account with its facts: the rows that stand, then the connected accounts that have none yet. */
export async function readSourceFacts(now = new Date()): Promise<SourceFacts[]> {
  const [rows, accounts, mails, pushed, sender, switches] = await Promise.all([
    prisma.messageSource.findMany({ orderBy: [{ kind: 'asc' }, { label: 'asc' }], include: { connection: { select: { authStatus: true, isActive: true, grantedScopes: true, ebaySignInName: true } } } }),
    listActiveConnections().then((all) => all.filter(isOwnConnection)),
    openMails(now), pushedAccounts(now), senderOfTheBusiness(), readSwitches(),
  ])
  const [mailOn, domain, chosen] = await Promise.all([readsMails(), mailDomain(), metaChatAccounts()])
  const metaIds = rows.filter((row) => isMetaKind(row.kind)).map((row) => row.id)
  const wrote = new Map(metaIds.length ? (await prisma.buyerThread.groupBy({ by: ['sourceId'], where: { sourceId: { in: metaIds }, lastInAt: { not: null } }, _count: { _all: true } })).map((row) => [row.sourceId, row._count._all]) : [])
  const common = (kind: SourceKind) => ({ readOn: isMailSource(kind) ? mailOn : kind === 'EBAY_API' ? ebayReadOn() : metaReadOn(), sendOn: routeState(SEND_ROUTE[kind], switches).open, shopSender: sender })
  // A Page or an Instagram account that nobody chooses any more, and a WhatsApp door without its Meta account: the chats stay, the row is history.
  // A row of a kind that this version does not know (an older or a newer one wrote it) is no account to show: it must not break the page.
  const current = rows.filter((row) => row.kind in SEND_ROUTE).filter((row) => (isMetaKind(row.kind) ? chosen.some((account) => account.sourceKey === row.sourceKey) : row.kind !== WHATSAPP_KIND || row.connection?.isActive))
  const stand = current.map((row): SourceFacts => {
    const kind = row.kind as SourceKind
    const account = row.connection
    return {
      ...common(kind), id: row.id, kind, label: row.label, isOn: row.isOn, lastInAt: row.lastInAt, lastReadAt: row.lastReadAt, lastReadError: row.lastReadError, lastFailureAt: row.lastFailureAt, lastFailureWords: row.lastFailureWords,
      silentAfterHours: row.silentAfterHours, connectionId: row.connectionId, markets: row.markets, address: row.address, sendingAddress: row.sendingAddress, testAskedAt: row.testAskedAt, testOkAt: row.testOkAt,
      stepsDone: row.stepsDone && typeof row.stepsDone === 'object' && !Array.isArray(row.stepsDone) ? row.stepsDone as Record<string, unknown> : {},
      connectionStatus: account ? (account.isActive ? account.authStatus : 'disconnected') : null, signInName: account?.ebaySignInName ?? null,
      ...(kind === 'EBAY_API' && account ? { hasRight: account.grantedScopes.includes(EBAY_MESSAGE_SCOPE), pushed: pushed.has(row.connectionId!) } : {}),
      ...(isMailSource(kind) ? mails.get(row.id) : {}),
      ...(isMetaKind(kind) && account ? { ...metaRights(kind, account.grantedScopes), people: wrote.get(row.id) ?? 0 } : {}),
      ...(kind === WHATSAPP_KIND ? { door: row.address ? doorOf(row.address) : null } : {}),
    }
  })
  const empty = (kind: SourceKind, account: ConnectionRow, markets: string[], label: string): SourceFacts => ({
    ...common(kind), id: newSourceId(kind, account.id, markets), kind, label, isOn: true, lastInAt: null, lastReadAt: null, lastReadError: null, lastFailureAt: null, lastFailureWords: null, silentAfterHours: 48,
    connectionId: account.id, markets, address: null, sendingAddress: null, testAskedAt: null, testOkAt: null, stepsDone: {}, connectionStatus: account.authStatus, signInName: account.ebaySignInName ?? null,
    ...(kind === 'EBAY_API' ? { hasRight: account.grantedScopes.includes(EBAY_MESSAGE_SCOPE) } : { notSetUp: true, mailReady: domain !== null }),
  })
  const read = new Set(rows.filter((row) => row.kind === 'EBAY_API').map((row) => row.connectionId))
  const metaAccount = accounts.find((account) => account.channelType === 'META')
  return [
    ...stand,
    ...(await missingMailSources(accounts, rows)).map(({ kind, account, markets }) => empty(kind, account, markets, accountName(account, 'Main'))),
    ...accounts.filter((account) => account.channelType === 'EBAY' && !read.has(account.id)).map((account) => empty('EBAY_API', account, [], accountName(account, 'eBay'))),
    // Chosen a moment ago: its row is written by the first read, within 5 minutes.
    ...chosen.filter((own) => !rows.some((row) => row.sourceKey === own.sourceKey)).flatMap((own) => {
      const account = accounts.find((row) => row.id === own.connectionId)
      const kind = META_KIND[own.platform]
      return account ? [{ ...empty(kind, account, [], own.label), id: `new:${own.sourceKey}`, notSetUp: false, ...metaRights(kind, own.granted), people: 0 }] : []
    }),
    ...(metaAccount && !current.some((row) => row.kind === WHATSAPP_KIND) ? [{ ...empty(WHATSAPP_KIND, metaAccount, [], 'WhatsApp'), door: doorOf('wa-') }] : []),
  ]
}
const metaRights = (kind: 'INSTAGRAM_API' | 'MESSENGER_API', granted: string[]) => ({ hasRight: mayRead(platformOf(kind), granted), missingRights: missingRights(platformOf(kind), granted) })
function doorOf(door: string): { url: string; word: string } | null {
  const url = doorUrl(door)
  return url && { url, word: verifyWordOf(door) }
}

const ORDER: SourceKind[] = ['AMAZON_MAIL', 'EBAY_API', 'SHOP_MAIL', 'ETSY_MAIL', 'INSTAGRAM_API', 'MESSENGER_API', 'WHATSAPP_API']
export async function readSources(now = new Date()): Promise<{ sources: SourceView[]; band: HealthView[] }> {
  const facts = (await readSourceFacts(now)).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
  return { sources: facts.map((row) => sourceView(row, now)), band: bandHealth(facts.filter((row) => !(row.kind === WHATSAPP_KIND && row.notSetUp)), now) }
}

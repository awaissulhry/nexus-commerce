/**
 * Channels — the accounts at the left ("Is all well?") and the facts of the open one. READ ONLY.
 *
 * The state is the worst true thing Nexus knows, in this order: the sign-in ended · problems to solve · the last calls failed ·
 * a sign-in or a key that ends within 30 days · OK. An account that was never checked says so; it is never green.
 * The ads accounts stand in the list with the state that Advertising reads for them; their work stays in Advertising.
 */
import { durationWords } from '@nexus/shared/message-clock'
import { placeName } from '@nexus/shared/listing-readiness'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { listingsOfAccount } from './different.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { listAccountRows, type AccountRow } from '../accounts/account-rows.service.js'
import { listAppSecrets } from '../cx/app-secret-expiry.js'
import { listChannelSpecs } from '../cx/catalog.js'
import { SIGN_IN_ENDED_STATES, signInState } from '../cx/sign-in-ended.service.js'
import { notTakenByAccount } from '../orders/not-taken/store.js'
import { channelName } from './cause.js'
import { kindOfSync, readFaults, SHOPS, type FaultGroup } from './faults.js'

const DAY = 24 * 3600_000
export const ENDS_SOON_DAYS = 30
/** A change that waits longer than this is not normal: the queue takes a few minutes. */
const NORMAL_WAIT_MS = 15 * 60_000

export type Tone = 'success' | 'danger' | 'warning' | 'neutral'
export type AccountState = 'SIGN_IN_ENDED' | 'PROBLEMS' | 'WEAK' | 'ENDS_SOON' | 'OK' | 'NOT_CHECKED' | 'NOT_CONNECTED'
export interface DeskAccount {
  id: string
  channel: string
  channelName: string
  /** The name of the account here; empty for a channel without one. */
  name: string
  kind: 'shop' | 'ads'
  isMain: boolean
  color: string | null
  sub: string
  state: AccountState
  word: string
  tone: Tone
  problems: number
  /** Orders of it that Nexus could not take in (Orders › Needs you); counted in `problems`. null = that could not be read. */
  ordersNotTaken: number | null
  /** Another business owns it: its sign-in and its name are changed there. */
  ownedElsewhere: boolean
}

const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : more}`
const isAds = (channel: string) => !(SHOPS as readonly string[]).includes(channel) && channel !== 'WOOCOMMERCE'
/** The app key a channel's sign-in rests on. */
const APP_KEY: Record<string, string> = { AMAZON: 'AMAZON_SP', AMAZON_ADS: 'AMAZON_ADS', EBAY: 'EBAY', SHOPIFY: 'SHOPIFY', ETSY: 'ETSY', GOOGLE: 'GOOGLE', META: 'META' }
export const appKeyOf = (channel: string) => APP_KEY[channel] ?? channel

export interface Ending { what: 'Sign-in' | 'Key'; at: string; days: number }
/** The first end within 30 days: of the sign-in, or of the app key behind it. */
export function nextEnding(account: Pick<AccountRow, 'channel' | 'refreshTokenExpiresAt'>, secrets: ReadonlyArray<{ channelKey: string; environment: string; secretExpiresAt: string | null }>, now: Date): Ending | null {
  const key = secrets.find((s) => s.environment === 'production' && s.channelKey === appKeyOf(account.channel))?.secretExpiresAt ?? null
  const ends = ([['Sign-in', account.refreshTokenExpiresAt], ['Key', key]] as const).flatMap(([what, at]) => (at ? [{ what, at, days: Math.ceil((Date.parse(at) - now.getTime()) / DAY) }] : []))
  return ends.filter((e) => e.days <= ENDS_SOON_DAYS).sort((a, b) => a.at.localeCompare(b.at))[0] ?? null
}
const dayWords = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/Rome' })

function stateOf(account: AccountRow, problems: number, ending: Ending | null): Pick<DeskAccount, 'state' | 'word' | 'tone'> {
  if (SIGN_IN_ENDED_STATES.includes(account.authStatus) || !account.isActive) return { state: 'SIGN_IN_ENDED', word: 'Sign-in ended', tone: 'danger' }
  if (problems > 0) return { state: 'PROBLEMS', word: many(problems, 'problem'), tone: 'danger' }
  if (account.authStatus === 'degraded') return { state: 'WEAK', word: 'Bad answers', tone: 'warning' }
  if (ending) return { state: 'ENDS_SOON', word: ending.days <= 0 ? `${ending.what} ended` : `${ending.what} ends ${dayWords(ending.at)}`, tone: ending.days <= 0 ? 'danger' : 'warning' }
  if (isAds(account.channel) && account.health !== 'ok' && account.health !== 'unknown') return { state: 'WEAK', word: account.health === 'error' ? 'Does not work' : 'Look at it', tone: account.health === 'error' ? 'danger' : 'warning' }
  if (account.authStatus !== 'connected') return { state: 'NOT_CHECKED', word: 'Not checked yet', tone: 'neutral' }
  return { state: 'OK', word: 'OK', tone: 'success' }
}

/** Nobody could read if an order of it is missing: then it is not called OK. */
const notKnown = (state: Pick<DeskAccount, 'state' | 'word' | 'tone'>, ordersNotTaken: number | null): Pick<DeskAccount, 'state' | 'word' | 'tone'> =>
  ordersNotTaken === null && state.state === 'OK' ? { state: 'NOT_CHECKED', word: 'Not checked', tone: 'neutral' } : state

export interface DeskView {
  accounts: DeskAccount[]
  /** Channels that Nexus knows and this business has no account of. */
  toConnect: Array<{ channel: string; channelName: string }>
  /** Problems and ended sign-ins to act on: the number beside "Channels". */
  toSolve: number
  readAt: string
}

async function listingsByAccount(accounts: readonly AccountRow[]): Promise<Map<string, { listings: number; markets: string[] }>> {
  const rows = await prisma.channelListing.groupBy({ by: ['channel', 'marketplace', 'channelConnectionId'], where: { listingStatus: 'ACTIVE', product: { deletedAt: null } }, _count: { _all: true } })
  const out = new Map<string, { listings: number; markets: string[] }>()
  for (const row of rows) {
    // A listing without an account belongs to the main account of its channel.
    const id = row.channelConnectionId ?? accounts.find((a) => a.channel === row.channel && a.isPrimary)?.id ?? accounts.find((a) => a.channel === row.channel)?.id
    if (!id) continue
    const now = out.get(id) ?? { listings: 0, markets: [] }
    out.set(id, { listings: now.listings + row._count._all, markets: now.markets.includes(row.marketplace) ? now.markets : [...now.markets, row.marketplace] })
  }
  return out
}

function subOf(account: AccountRow, used: { listings: number; markets: string[] } | undefined): string {
  if (isAds(account.channel)) {
    const reads = account.scopes.filter((s) => s.kind === 'profile' || s.kind === 'ad_account' || s.kind === 'customer')
    const live = reads.filter((s) => /writes on/i.test(s.state ?? '')).length
    return reads.length === 0 ? account.healthReason ?? 'No ads account chosen' : `${many(reads.length, account.channel === 'AMAZON_ADS' ? 'market' : 'ads account')}${account.channel === 'AMAZON_ADS' ? ` · may change live ads in ${live}` : ''}`
  }
  const n = used?.listings ?? 0
  const markets = used?.markets ?? []
  const where = account.channel === 'SHOPIFY' || account.channel === 'ETSY' ? '1 shop' : markets.length === 1 ? placeName('', markets[0]).trim() + ' only' : many(markets.length, 'market')
  return markets.length === 0 && where !== '1 shop' ? 'No live listing' : `${many(n, 'listing')} · ${where}`
}

export async function readDesk(now = new Date()): Promise<{ view: DeskView; rows: AccountRow[]; faults: FaultGroup[] }> {
  const [{ accounts: rows }, faults, secrets, away, here] = await Promise.all([
    listAccountRows({ includeDisconnected: false }), readFaults({ now }), listAppSecrets(now.getTime()),
    notTakenByAccount().catch((error: unknown) => { logger.error('channel-desk: the orders that were not taken in could not be read', { error: error instanceof Error ? error.name : 'unknown' }); return null }), Promise.resolve(workspaceIdForQuery()),
  ])
  const [used, owners] = await Promise.all([listingsByAccount(rows), prisma.channelConnection.findMany({ where: { id: { in: rows.map((r) => r.id) } }, select: { id: true, workspaceId: true } })])
  const openOf = (id: string) => faults.filter((f) => f.accountId === id && f.state === 'open').length
  const accounts = rows.map((a): DeskAccount => {
    const ordersNotTaken = away && (away.get(a.id) ?? 0)
    const problems = openOf(a.id) + (ordersNotTaken ?? 0)
    return {
      id: a.id, channel: a.channel, channelName: channelName(a.channel), name: a.labelIsPlaceholder ? '' : a.label, kind: isAds(a.channel) ? 'ads' : 'shop', isMain: a.isPrimary, color: a.accountColor,
      sub: subOf(a, used.get(a.id)), ...notKnown(stateOf(a, problems, nextEnding(a, secrets, now)), ordersNotTaken), problems, ordersNotTaken, ownedElsewhere: owners.some((o) => o.id === a.id && o.workspaceId !== here),
    }
  })
  const has = new Set(rows.map((r) => r.channel as string))
  return {
    rows, faults,
    view: {
      accounts,
      toConnect: listChannelSpecs().filter((s) => s.available && !has.has(s.channelType)).map((s) => ({ channel: s.channelType, channelName: channelName(s.channelType) })),
      toSolve: accounts.reduce((sum, a) => sum + a.problems + (a.state === 'SIGN_IN_ENDED' ? 1 : 0), 0),
      readAt: now.toISOString(),
    },
  }
}

export interface Fact { id: 'signIn' | 'sent' | 'waiting' | 'order' | 'different' | 'calls'; label: string; value: string; at: string | null; sub: string; tone: 'good' | 'bad' | 'plain' }
export interface Waiting { total: number; stock: number; price: number; other: number; oldestAt: string | null; words: string; stopped: boolean }
export interface SignInCard { endedAt: string; name: string; why: string; effects: Array<{ what: string; title: string; words: string }>; waiting: number }
export interface AccountDetail { account: DeskAccount; facts: Fact[]; waiting: Waiting; signIn: SignInCard | null; checkedAt: string | null; lastGoodAt: string | null; /** Listings with another value on the channel, by the last comparison only. */ compared: number }

type Of = Pick<DeskAccount, 'id' | 'channel' | 'isMain'>
/** The changes of an account; one that names no account goes to the main one of its channel. */
const changesOf = ({ id, channel, isMain }: Of): Prisma.OutboundSyncQueueWhereInput =>
  isMain ? { OR: [{ channelConnectionId: id }, { channelConnectionId: null, targetChannel: channel as never }] } : { channelConnectionId: id }
const waitsOf = (account: Of, now: Date): Prisma.OutboundSyncQueueWhereInput => ({
  AND: [changesOf(account), { isDead: false, OR: [{ syncStatus: { in: ['PENDING', 'IN_PROGRESS'] } }, { syncStatus: 'FAILED', errorCode: 'AUTH_REQUIRED' }, { syncStatus: 'FAILED', nextRetryAt: { gt: now } }] }],
})

/** Everything above the tabs of one account. Null = this business has no such account. */
export async function readAccount(id: string, now = new Date()): Promise<AccountDetail | null> {
  const { view, rows, faults } = await readDesk(now)
  const account = view.accounts.find((a) => a.id === id), row = rows.find((r) => r.id === id)
  if (!account || !row) return null
  const day = new Date(now.getTime() - DAY)
  // The ads accounts have no row in this queue: their channel is no name of it.
  const shop: Of = account.kind === 'shop' ? account : { ...account, isMain: false }
  const [sent, waits, oldest, order, compared, different, calls, failedCalls, ended] = await Promise.all([
    prisma.outboundSyncQueue.findFirst({ where: { AND: [changesOf(shop), { syncStatus: 'SUCCESS', syncedAt: { not: null } }] }, orderBy: { syncedAt: 'desc' }, select: { syncedAt: true, syncType: true, channelListing: { select: { marketplace: true } } } }),
    prisma.outboundSyncQueue.groupBy({ by: ['syncType'], where: waitsOf(shop, now), _count: { _all: true } }),
    prisma.outboundSyncQueue.findFirst({ where: waitsOf(shop, now), orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    prisma.order.findFirst({ where: { channelConnectionId: id, deletedAt: null }, orderBy: { createdAt: 'desc' }, select: { purchaseDate: true, createdAt: true, marketplace: true } }),
    prisma.channelDrift.findFirst({ where: { channelListing: listingsOfAccount(account) }, orderBy: { lastCheckedAt: 'desc' }, select: { lastCheckedAt: true } }),
    prisma.channelDrift.findMany({ where: { channelListing: listingsOfAccount(account), driftCount: { gt: 0 } }, select: { channelListingId: true } }),
    prisma.outboundApiCallLog.count({ where: { connectionId: id, createdAt: { gte: day } } }),
    prisma.outboundApiCallLog.count({ where: { connectionId: id, createdAt: { gte: day }, success: false } }),
    account.state === 'SIGN_IN_ENDED' ? signInState(true) : null,
  ])
  const kinds = { price: 0, stock: 0, other: 0 }
  for (const w of waits) kinds[kindOfSync(w.syncType)] += w._count._all
  const total = kinds.price + kinds.stock + kinds.other
  const age = oldest ? now.getTime() - oldest.createdAt.getTime() : 0
  const stopped = account.state === 'SIGN_IN_ENDED'
  const name = account.channelName
  const waiting: Waiting = {
    total, stock: kinds.stock, price: kinds.price, other: kinds.other, oldestAt: oldest?.createdAt.toISOString() ?? null, stopped,
    words: total === 0 ? 'Nothing waits.' : stopped ? `Stopped. The oldest waits ${durationWords(age)}.` : `The oldest waits ${durationWords(age)}. ${age > NORMAL_WAIT_MS ? 'That is longer than normal.' : 'This is normal.'}`,
  }

  // What the channel shows and we do not: a refused price, a change that did not arrive, a value that the last comparison found.
  const groups = faults.filter((f) => f.accountId === id)
  const refusedPrices = new Set<string>(), notArrived = new Set<string>(), all = new Set(different.map((d) => d.channelListingId))
  for (const g of groups) for (const m of g.members) for (const c of m.changes) { const key = m.listingId ?? c.rowId; all.add(key); (c.kind === 'price' && !g.cause.again ? refusedPrices : notArrived).add(key) }
  for (const key of refusedPrices) notArrived.delete(key)
  const read = all.size - refusedPrices.size - notArrived.size
  const parts = [refusedPrices.size && many(refusedPrices.size, 'price'), notArrived.size && `${notArrived.size} not arrived`, read > 0 && `${read} found by the comparison`].filter(Boolean)

  const place = (market: string | null | undefined) => (account.channel === 'SHOPIFY' || account.channel === 'ETSY' ? name : market && !/GLOBAL$/i.test(market) ? `${name} ${market.replace(/^(EBAY|AMAZON)[-_ ]/i, '')}` : name)
  const orderAt = order ? order.purchaseDate ?? order.createdAt : null
  const facts: Fact[] = [
    stopped ? { id: 'signIn', label: 'Sign-in', value: 'Ended', at: ended?.ended.find((e) => e.accountId === id)?.endedAt ?? row.lastErrorAt, sub: '', tone: 'bad' }
      : row.authStatus === 'connected' || row.authStatus === 'degraded' ? { id: 'signIn', label: 'Sign-in', value: 'Good', at: null, sub: row.refreshTokenExpiresAt ? `until ${new Date(row.refreshTokenExpiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Rome' })}` : 'no end date', tone: 'good' }
      : { id: 'signIn', label: 'Sign-in', value: 'Not known', at: null, sub: 'not checked yet', tone: 'plain' },
    { id: 'sent', label: 'Last good send', value: sent ? '' : 'Not known', at: sent?.syncedAt?.toISOString() ?? null, sub: sent ? `${{ price: 'price', stock: 'stock', other: 'texts and data' }[kindOfSync(sent.syncType)]}, ${place(sent.channelListing?.marketplace)}` : 'nothing arrived yet', tone: stopped ? 'bad' : 'plain' },
    { id: 'waiting', label: 'Waiting to go', value: String(total), at: null, sub: total ? `oldest ${durationWords(age)}` : 'nothing waits', tone: stopped && total > 0 ? 'bad' : 'plain' },
    { id: 'order', label: 'Last order in', value: orderAt ? '' : 'Not known', at: orderAt?.toISOString() ?? null, sub: account.ordersNotTaken ? `${many(account.ordersNotTaken, 'order')} could not be read` : order ? place(order.marketplace) : 'no order yet', tone: account.ordersNotTaken ? 'bad' : 'plain' },
    { id: 'different', label: `Not the same on ${name}`, value: String(all.size), at: null, sub: parts.length ? parts.slice(0, 2).join(', ') : compared ? 'compared' : 'as far as Nexus knows', tone: all.size > 0 ? 'bad' : 'plain' },
    { id: 'calls', label: 'Calls, 24 hours', value: calls.toLocaleString('en-GB'), at: null, sub: calls === 0 ? 'no call' : `${failedCalls.toLocaleString('en-GB')} failed`, tone: 'plain' },
  ]
  if (parts.length === 0 && compared) facts[4].at = compared.lastCheckedAt.toISOString()

  const end = ended?.ended.find((e) => e.accountId === id)
  const waitTitle = (n: number) => (n === 0 ? 'Nothing waits' : `${many(n, 'change')} ${n === 1 ? 'waits' : 'wait'}`)
  return {
    account, facts, waiting, checkedAt: row.lastHeartbeatAt, lastGoodAt: sent?.syncedAt?.toISOString() ?? null, compared: read,
    signIn: stopped ? {
      endedAt: end?.endedAt ?? row.lastErrorAt ?? now.toISOString(), name, waiting: total,
      why: `${name} ended it. This happens when somebody changes the ${name} password or takes the right away. Nothing goes out and nothing comes in before you sign in.`,
      effects: [
        { what: 'Stock', title: waitTitle(kinds.stock), words: kinds.stock > 0 ? `${name} shows older stock. You can sell too much.` : `New stock numbers do not reach ${name}.` },
        { what: 'Prices', title: waitTitle(kinds.price), words: kinds.price > 0 ? `The old prices are still on ${name}.` : `New prices do not reach ${name}.` },
        { what: 'Texts and photos', title: waitTitle(kinds.other), words: 'No hurry.' },
        { what: 'New orders', title: 'Not known', words: 'Nexus reads them right after the sign-in.' },
      ],
    } : null,
  }
}

/** For somebody who may not change connections: the same accounts, without the day on which a sign-in or a key ends. That a sign-in ENDED stands on every page. */
export const withoutKeyDates = <T extends Pick<DeskAccount, 'state' | 'word' | 'tone'>>(account: T): T => (account.state === 'ENDS_SOON' && account.tone === 'warning' ? { ...account, word: 'Ends soon' } : account)
export const detailWithoutKeyDates = (detail: AccountDetail): AccountDetail => ({
  ...detail, account: withoutKeyDates(detail.account), facts: detail.facts.map((f) => (f.id === 'signIn' && f.value === 'Good' ? { ...f, sub: '' } : f)),
})

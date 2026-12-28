/**
 * ISR v2 ST-14 — the Routes & policies tab (board S16), as pure functions. No React: the tests import it in Node.
 *
 *   FOLLOW_STEPS          "Where a Follow number comes from — first match wins" (the core's order, ST-1 §2.2)
 *   policyTableRows       one row per channel (its all-markets default when it has no policy) + every real policy
 *   policyLastChange      "held 9 Dec by sara · photos being redone" from the history, else the row's own date
 *   policyDialogWords     the hold / release / new-listing confirm (its sentence, the board's three points)
 *   policyMarketChoices   All markets + the markets the channel's listings are on (Etsy: All markets only)
 *   accountChoices        All accounts + the channel's accounts (GET /api/connections?all=true)
 *   listingsInScope       how many listings a policy covers now
 *   ownListWords          "Amazon BE DE ES FR IT · eBay IT" — the markets with a Sells from list of their own
 *   sellsFromRows         one row per market (Amazon EU = one row for the group), its list or "no own list"
 *   routeTokens / routeSaveWords   the location routes edit and its confirm words (the old words)
 */
import { CONTROL_HELP } from '../sync-control/sync-control-shared'
import {
  CHANNEL_ORDER, channelWord, marketCode, policyAuditName, sortMarkets,
  type Row, type SyncAuditRow, type SyncLocation, type SyncPolicy,
} from './syncModel'

export interface PolicyPatch { pushesPaused?: boolean; newListingDefaultMode?: 'FOLLOW' | 'PAUSED' }

/** The confirm of a policy change, in plain words (2026-12-24: "KILL-SWITCH … AMAZON:all markets … recascades to pool truth" said it in code). */
export function policyConfirmWords(channel: string, marketplace: string, patch: PolicyPatch): { title: string; description: string; scope: string } {
  const scope = marketplace === '*' ? `${channelWord(channel)} (all markets)` : `${channelWord(channel)} ${marketplace}`
  const description =
    patch.pushesPaused === true
      ? `Nexus sends no stock number to ${scope} until you release it. Buyers keep seeing the numbers of now.`
      : patch.pushesPaused === false
        ? `Nexus sends stock numbers to ${scope} again, and sends the right number of every product there now.`
        : patch.newListingDefaultMode === 'PAUSED'
          ? `Listings made on ${scope} from now on send no stock number until you release them. Listings that exist do not change.`
          : `Listings made on ${scope} from now on follow your stock at once.`
  return { title: `Policy · ${scope}`, description, scope }
}

// ── How the number is chosen ──

export const FOLLOW_STEPS: ReadonlyArray<{ n: number; title: string; sub: string }> = [
  { n: 1, title: 'The listing’s own Sells from', sub: 'set per product in the Matrix' },
  { n: 2, title: 'The market’s Sells from', sub: 'ordered list, below' },
  { n: 3, title: 'Location routes', sub: 'warehouses whose routes cover the channel + market' },
  { n: 4, title: 'None of these', sub: 'Uncounted: nothing is pushed, never a made-up 0' },
]

// ── Channel policies ──

export interface PolicyRow extends SyncPolicy {
  /** No policy row exists: the channel's default (sending, new listings follow). The switch creates the policy. */
  isDefault: boolean
}

const isAll = (m: string) => m === '*' || m === ''

/** One row per channel that has no channel-wide policy (its default), then every real policy, channel by channel. */
export function policyTableRows(policies: readonly SyncPolicy[], rows: readonly Pick<Row, 'channel'>[] = []): PolicyRow[] {
  const channels = [...new Set<string>([...CHANNEL_ORDER, ...rows.map((r) => r.channel), ...policies.map((p) => p.channel)])]
    .filter((c) => (CHANNEL_ORDER as readonly string[]).includes(c))
  const out: PolicyRow[] = []
  for (const channel of CHANNEL_ORDER.filter((c) => channels.includes(c))) {
    const mine = policies.filter((p) => p.channel === channel)
    if (!mine.some((p) => isAll(p.marketplace) && !p.channelConnectionId)) {
      out.push({ channel, marketplace: '*', channelConnectionId: null, pushesPaused: false, newListingDefaultMode: 'FOLLOW', isDefault: true })
    }
    const order = sortMarkets(mine.map((p) => marketCode(p.marketplace)))
    const sorted = [...mine].sort((a, b) =>
      Number(!isAll(a.marketplace)) - Number(!isAll(b.marketplace)) ||
      order.indexOf(marketCode(a.marketplace)) - order.indexOf(marketCode(b.marketplace)) ||
      Number(!!a.channelConnectionId) - Number(!!b.channelConnectionId))
    for (const p of sorted) out.push({ ...p, isDefault: false })
  }
  return out
}

export const policyRowKey = (p: Pick<SyncPolicy, 'channel' | 'marketplace' | 'channelConnectionId'>): string => policyAuditName(p)

/** "All markets" or the market's code. */
export const policyMarketWords = (marketplace: string): string => (isAll(marketplace) ? 'All markets' : marketCode(marketplace))

/** An actor as History names it: `excel:sara@x.it` → "Excel · sara", `sara@x.it` → "sara", `system:end-times` as is. */
export function actorWords(actor: string): string {
  const a = actor.trim()
  if (a.startsWith('excel:')) return `Excel · ${actorWords(a.slice(6))}`
  if (a.startsWith('system:')) return a
  const at = a.indexOf('@')
  return at > 0 ? a.slice(0, at) : a
}

/**
 * The policy's last change: the newest History row of that policy ("held 9 Dec 17:02 by sara · photos being redone"),
 * else the row's own date ("set 2 Oct"); a channel default reads "default — no policy".
 */
export function policyLastChange(p: PolicyRow, audit: readonly SyncAuditRow[], day: (iso: string) => string): string {
  if (p.isDefault) return 'default — no policy'
  const name = policyAuditName(p)
  const last = audit.find((a) => a.scopeType === 'POLICY' && a.scopeName === name)
  if (last) {
    const held = last.field === 'pushesPaused' && !!last.after && typeof last.after === 'object' && (last.after as { pushesPaused?: unknown }).pushesPaused === true
    const why = last.reason ? ` · “${last.reason}”` : ''
    return `${held ? 'held' : 'set'} ${day(last.createdAt)} by ${actorWords(last.actor)}${why}`
  }
  return p.updatedAt ? `set ${day(p.updatedAt)}` : '—'
}

export interface PolicyAsk {
  channel: string
  marketplace: string
  channelConnectionId?: string | null
  patch: PolicyPatch
  /** A new policy row (Add policy…, or a channel default's switch). */
  isNew?: boolean
  /** The account's name, when the policy names one. */
  accountName?: string | null
  /** The listings it covers now (null: not read). */
  listings?: number | null
}

export interface PolicyDialogWords {
  title: string
  subtitle: string
  /** What the change does, one sentence each (policyConfirmWords). */
  sentences: string[]
  /** The board's numbered points (a hold). */
  points: string[]
  confirmLabel: string
  tone: 'warning' | 'primary'
  /** The notice's scope words ("AMAZON:GB"). */
  scope: string
}

/** "Amazon GB", "Etsy (all markets)", "eBay DE · DE outlet". */
export function policyWhere(a: Pick<PolicyAsk, 'channel' | 'marketplace' | 'accountName' | 'channelConnectionId'>): string {
  const where = isAll(a.marketplace) ? `${channelWord(a.channel)} (all markets)` : `${channelWord(a.channel)} ${marketCode(a.marketplace)}`
  return a.channelConnectionId ? `${where} · ${a.accountName ?? 'one account'}` : where
}

const shortWhere = (a: Pick<PolicyAsk, 'channel' | 'marketplace'>) =>
  isAll(a.marketplace) ? channelWord(a.channel) : `${channelWord(a.channel)} ${marketCode(a.marketplace)}`

export function policyDialogWords(a: PolicyAsk): PolicyDialogWords {
  const { patch } = a
  const sentences: string[] = []
  if (patch.pushesPaused !== undefined) sentences.push(policyConfirmWords(a.channel, a.marketplace, { pushesPaused: patch.pushesPaused }).description)
  if (patch.newListingDefaultMode !== undefined) sentences.push(policyConfirmWords(a.channel, a.marketplace, { newListingDefaultMode: patch.newListingDefaultMode }).description)
  const scope = policyConfirmWords(a.channel, a.marketplace, patch).scope
  if (a.listings != null && patch.pushesPaused === true) sentences.push(`It covers ${a.listings} ${a.listings === 1 ? 'listing' : 'listings'} now.`)
  const where = policyWhere(a)
  const subtitle = [
    a.isNew ? 'New policy' : 'Policy',
    isAll(a.marketplace) ? 'all markets' : '1 market',
    a.channelConnectionId ? (a.accountName ?? 'one account') : 'all accounts',
  ].join(' · ')
  if (patch.pushesPaused === true) {
    return {
      title: `Hold stock sync of ${where}?`, subtitle, sentences,
      points: [
        'It never stops selling: buyers still see the last number.',
        'FBA stays Amazon-managed regardless.',
        'Undo: the same switch, Release. Releasing sends the right number of every product listed there.',
      ],
      confirmLabel: `Hold ${shortWhere(a)}`, tone: 'warning', scope,
    }
  }
  if (patch.pushesPaused === false) {
    return { title: `Release stock sync of ${where}?`, subtitle, sentences, points: [], confirmLabel: `Release ${shortWhere(a)}`, tone: 'primary', scope }
  }
  const held = patch.newListingDefaultMode === 'PAUSED'
  return {
    title: held ? `New listings on ${where} start held?` : `New listings on ${where} follow?`,
    subtitle, sentences, points: [], confirmLabel: 'Apply policy', tone: held ? 'warning' : 'primary', scope,
  }
}

/** The Add policy… row's market: All markets + the markets the channel's listings are on (Etsy sells in one market). */
export function policyMarketChoices(channel: string, rows: readonly Pick<Row, 'channel' | 'marketplace'>[]): Array<{ value: string; label: string }> {
  const all = { value: '*', label: 'All markets' }
  if (channel === 'ETSY') return [all]
  const seen = rows.filter((r) => r.channel === channel).map((r) => marketCode(r.marketplace)).filter((m) => m !== 'GLOBAL' && m !== 'DEFAULT')
  return [all, ...sortMarkets(['IT', 'DE', 'FR', 'ES', ...seen]).map((m) => ({ value: m, label: m }))]
}

export interface SyncConnection { id: string; channel: string; sellerName?: string | null; accountLabel?: string | null; isActive?: boolean }

export const accountName = (c: Pick<SyncConnection, 'id' | 'accountLabel' | 'sellerName'>): string => c.accountLabel || c.sellerName || c.id

/** All accounts + the channel's accounts. */
export function accountChoices(connections: readonly SyncConnection[], channel: string): Array<{ value: string; label: string }> {
  return [{ value: '', label: 'All accounts' }, ...connections.filter((c) => c.channel === channel).map((c) => ({ value: c.id, label: accountName(c) }))]
}

/** The account's name for a policy row ("All accounts" when none). */
export function policyAccountWords(id: string | null | undefined, connections: readonly SyncConnection[]): string {
  if (!id) return 'All accounts'
  const c = connections.find((x) => x.id === id)
  return c ? accountName(c) : 'One account'
}

/** The listings (not FBA, not shared variants) a policy covers now. */
export function listingsInScope(rows: readonly Row[], channel: string, marketplace: string, accountId?: string | null): number {
  return rows.filter((r) => r.lane === 'LISTING' && r.mode !== 'FBA' && r.channel === channel &&
    (isAll(marketplace) || marketCode(r.marketplace) === marketCode(marketplace)) &&
    (!accountId || r.channelConnectionId === accountId)).length
}

// ── Sells from, per market ──

export interface SellsFromEntry { channel: string; marketplace: string; sourceLocationCodes: string[] }

const EU = ['BE', 'DE', 'ES', 'FR', 'IT', 'NL', 'PL', 'SE', 'IE']
const isEu = (channel: string, market: string) => channel === 'AMAZON' && EU.includes(marketCode(market))

/** "Amazon BE DE ES FR IT · eBay IT": the markets that sell from a warehouse list of their own. */
export function ownListWords(sellsFrom: readonly SellsFromEntry[]): string {
  const by = new Map<string, Set<string>>()
  for (const e of sellsFrom) if (e.sourceLocationCodes.length) by.set(e.channel, (by.get(e.channel) ?? new Set<string>()).add(marketCode(e.marketplace)))
  return [...by].sort((a, b) => CHANNEL_ORDER.indexOf(a[0] as never) - CHANNEL_ORDER.indexOf(b[0] as never))
    .map(([channel, markets]) => `${channelWord(channel)} ${[...markets].sort().join(' ')}`).join(' · ')
}

export interface SellsFromRow {
  key: string
  channel: string
  /** "Amazon EU", "eBay IT", "Shopify". */
  label: string
  /** The group's markets (Amazon EU), else []. */
  groupMarkets: string[]
  /** What POST /sync-control/market-sources names: 'EU' for the Amazon EU group, else the market. */
  marketplace: string
  /** The list, in sale order; [] = no own list (the location routes decide). */
  codes: string[]
}

const marketLabel = (channel: string, market: string) =>
  market === 'GLOBAL' || market === 'DEFAULT' ? channelWord(channel) : `${channelWord(channel)} ${market}`

/**
 * One row per market the listings are on, and per market that keeps a list: Amazon's EU markets are one row (one list
 * for the group). Markets with a list first, then the rest ("no own list → location routes").
 */
export function sellsFromRows(sellsFrom: readonly SellsFromEntry[], rows: readonly Pick<Row, 'channel' | 'marketplace' | 'mode' | 'lane'>[]): SellsFromRow[] {
  const out = new Map<string, SellsFromRow>()
  const add = (channel: string, market: string, codes: string[]) => {
    if (!(CHANNEL_ORDER as readonly string[]).includes(channel)) return
    const m = marketCode(market)
    if (isEu(channel, m)) {
      const row = out.get('AMAZON:EU') ?? { key: 'AMAZON:EU', channel, label: 'Amazon EU', groupMarkets: [], marketplace: 'EU', codes: [] }
      if (!row.groupMarkets.includes(m)) row.groupMarkets.push(m)
      if (codes.length && !row.codes.length) row.codes = codes
      out.set('AMAZON:EU', row)
      return
    }
    const key = `${channel}:${m}`
    const row = out.get(key) ?? { key, channel, label: marketLabel(channel, m), groupMarkets: [], marketplace: m, codes: [] }
    if (codes.length && !row.codes.length) row.codes = codes
    out.set(key, row)
  }
  for (const e of sellsFrom) add(e.channel, e.marketplace, e.sourceLocationCodes)
  for (const r of rows) if (r.lane === 'LISTING' && r.mode !== 'FBA') add(r.channel, r.marketplace, [])
  for (const r of out.values()) r.groupMarkets = [...r.groupMarkets].sort()
  return [...out.values()].sort((a, b) =>
    Number(!a.codes.length) - Number(!b.codes.length) ||
    CHANNEL_ORDER.indexOf(a.channel as never) - CHANNEL_ORDER.indexOf(b.channel as never) ||
    a.label.localeCompare(b.label))
}

// ── Location routes ──

/** The typed routes, as the server reads them: comma-separated, trimmed, upper case. */
export const routeTokens = (draft: string): string[] => draft.split(',').map((t) => t.trim().toUpperCase()).filter(Boolean)

/** The same routes as before: nothing is asked, and no number is sent again. */
export const sameRoutes = (draft: string, now: readonly string[]): boolean => [...routeTokens(draft)].sort().join() === [...routeTokens(now.join())].sort().join()

/** "AMAZON:IT" → "Amazon IT", "EBAY" → "eBay". */
const tokenWords = (token: string): string => { const [channel, market] = token.split(':'); return [channelWord(channel), market].filter(Boolean).join(' ') }

/** The save's confirm (the old words). */
export function routeSaveWords(code: string, tokens: readonly string[]): string {
  return tokens.length
    ? `The stock of ${code} counts only for ${tokens.map(tokenWords).join(', ')}. The numbers of every product stocked here are sent again now.`
    : `The stock of ${code} counts for every channel again. The numbers of every product stocked here are sent again now.`
}

export const ROUTE_HELP = CONTROL_HELP.routeInput

/** A location's type in words. */
export function locationTypeWords(type: string): string {
  switch (type) {
    case 'WAREHOUSE': return 'Warehouse'
    case 'AMAZON_FBA': return 'Amazon FBA'
    case 'SHOPIFY_LOCATION': return 'Shopify location'
    case 'CHANNEL_RESERVED': return 'Channel reserved'
    default: return type
  }
}

/** Why a location is not a sync source ("not a sync source · Amazon-managed"). */
export function notSourceWords(type: string): string {
  if (type === 'AMAZON_FBA') return 'not a sync source · Amazon-managed'
  if (type === 'SHOPIFY_LOCATION') return 'not a sync source · mirror, never added'
  return 'not a sync source'
}

/** Warehouses first (A–Z), then the rest. */
export function sortLocations(locations: readonly SyncLocation[]): SyncLocation[] {
  return [...locations].sort((a, b) => Number(a.type !== 'WAREHOUSE') - Number(b.type !== 'WAREHOUSE') || a.code.localeCompare(b.code))
}

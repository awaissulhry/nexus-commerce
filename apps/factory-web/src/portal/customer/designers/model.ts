import { DESIGNER_SHARE_WHATS, type DesignerShareWhat } from '@nexus/factory-domain/brand-privacy/rules'
import { isApiError } from '../../../lib/api/errors'
import type { Params, Translate } from '../../../lib/i18n/messages'
import type { DesignerShare, DesignerShares } from './api'

/**
 * N22 (session 6) — the rules of "What designers see" and of an order's "Designers see", without a screen: the three rows and whether each
 * is shared, why a switch or a button waits, who the designers are, the history in words, and what a press of the window's button does.
 * Words are keys of `portal-designers` (with their parameters); a date is written by the caller's `day`.
 */

export const DESIGNERS_NS = 'portal-designers'

/** A message key and its words. */
export interface Phrase {
  readonly key: string
  readonly params?: Params
}
export const say = (t: Translate, phrase: Phrase | null): string | null => (phrase ? t(phrase.key, phrase.params) : null)

// ── why a switch or a button waits ───────────────────────────────────────────────────────────────────────────────────────────────

export interface HeldFacts {
  /** The server's word: the person may share and stop (the brand's Admin). */
  readonly mayManage: boolean
  /** The office looks at the portal as the customer sees it. */
  readonly preview: boolean
  readonly offline: boolean
  /** A share or a stop is on its way. */
  readonly saving: boolean
  /** The Admins by name, when the page knows them. */
  readonly admins?: readonly string[]
}

/** Why nothing can be changed now, or null: a preview first, then who may, then the connection, then the one on its way. */
export function heldOf(facts: HeldFacts): Phrase | null {
  if (facts.preview) return { key: 'held.preview' }
  if (!facts.mayManage) return facts.admins && facts.admins.length > 0 ? { key: 'held.notAdminNamed', params: { names: facts.admins.join(', ') } } : { key: 'held.notAdmin' }
  if (facts.offline) return { key: 'held.offline' }
  return facts.saving ? { key: 'held.saving' } : null
}

// ── the three rows ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ShareRow {
  readonly what: DesignerShareWhat
  /** The open "always" share: the switch is on; null: off. */
  readonly always: DesignerShare | null
  /** On how many orders it is open by itself (the row says it, so "Hidden" is never said of something a designer sees). */
  readonly orders: number
}

/** Prices · addresses · the customers' details, each with its open shares. */
export function shareRowsOf(shares: DesignerShares): ShareRow[] {
  return DESIGNER_SHARE_WHATS.map((what) => {
    const open = [...shares.history, ...shares.onOrder].filter((share) => share.what === what && share.endedAt === null && share.order !== null)
    return { what, always: shares.always.find((share) => share.what === what) ?? null, orders: new Set(open.map((share) => `${share.order!.recordType}:${share.order!.recordId}`)).size }
  })
}

/** What the row says under its name. */
export const rowWordsOf = (row: ShareRow): Phrase[] => [{ key: `card.${row.always ? 'shared' : 'hidden'}.${row.what}` }, ...(!row.always && row.orders > 0 ? [{ key: 'card.onOrders', params: { count: row.orders } }] : [])]

// ── who the designers are ────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface DesignerNames {
  /** The brand's own. */
  readonly yours: readonly string[]
  /** The factory's, of the people it gave the brand. */
  readonly factory: readonly string[]
}
export const NO_NAMES: DesignerNames = { yours: [], factory: [] }

/** The designers among the brand's active people and the factory's people for the brand (its role in words: "Designer"). */
export function designerNamesOf(people: readonly { readonly name: string; readonly roleKey: string | null; readonly status: string }[], factory: readonly { readonly name: string; readonly role: string }[]): DesignerNames {
  return {
    yours: people.filter((person) => person.roleKey === 'customer-designer' && person.status === 'ACTIVE').map((person) => person.name),
    factory: factory.filter((person) => /designer/i.test(person.role)).map((person) => person.name),
  }
}

/** "Your designer (Dario) and the factory designer (Dina) never see these, unless you share them."; a name not known: the general word. */
export function describeWords(names: DesignerNames, t: Translate): string {
  const who = (side: 'yours' | 'factory') => (names[side].length > 0 ? t(`card.${side}`, { count: names[side].length, names: names[side].join(', ') }) : t(`card.${side}None`))
  return t('card.describe', { yours: who('yours'), factory: who('factory') })
}

/** The window's first line: both by name, else the general words. */
export const introWords = (names: DesignerNames, t: Translate): string =>
  names.yours.length > 0 && names.factory.length > 0 ? t('window.intro', { yours: names.yours.join(', '), factory: names.factory.join(', ') }) : t('window.introAll')

// ── the history ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The most rows one answer carries (the API's): a full list says that it holds the newest only. */
export const HISTORY_ROWS = 50

type HistoryShare = Pick<DesignerShare, 'sharedAt' | 'sharedByName' | 'endedAt' | 'endedByName'>

/** "Shared since 12/12/2026 by Anna · stopped 15/12/2026 by Marco". */
export function historyWords(share: HistoryShare, t: Translate, day: (iso: string) => string): string {
  const since = share.sharedByName ? t('history.since', { date: day(share.sharedAt), name: share.sharedByName }) : t('history.sinceNoName', { date: day(share.sharedAt) })
  if (!share.endedAt) return since
  return `${since} · ${share.endedByName ? t('history.stopped', { date: day(share.endedAt), name: share.endedByName }) : t('history.stoppedNoName', { date: day(share.endedAt) })}`
}

/** Where it was shared: "Always", "Your order 13", else the order's subject or the brand's own reference. */
export function whereWords(order: DesignerShare['order'], t: Translate): string {
  if (!order) return t('history.always')
  if (order.yourNumber !== null) return t('history.order', { seq: order.yourNumber })
  return order.subject?.trim() || order.customerRef?.trim() || t('history.noNumber')
}

// ── one order: the fact and its window ───────────────────────────────────────────────────────────────────────────────────────────

/** One thing the designers see on this order: always, or by a share on it (`open`: what a stop ends). */
export interface SeenItem {
  readonly what: DesignerShareWhat
  readonly always: boolean
  readonly open: readonly DesignerShare[]
}

/** What the designers see on this order, in the order of the three; empty: nothing private. */
export function seenItemsOf(shares: DesignerShares): SeenItem[] {
  return DESIGNER_SHARE_WHATS.flatMap((what): SeenItem[] => {
    const open = shares.onOrder.filter((share) => share.what === what)
    if (shares.always.some((share) => share.what === what)) return [{ what, always: true, open }]
    return open.length > 0 ? [{ what, always: false, open }] : []
  })
}

/** "shared since 17/12/2026 by Bianca" (the newest open share), or "always shared (Your people)". */
export function seenWords(item: SeenItem, t: Translate, day: (iso: string) => string): string {
  const share = item.open[0]
  if (item.always || !share) return t('fact.always')
  return share.sharedByName ? t('fact.since', { date: day(share.sharedAt), name: share.sharedByName }) : t('fact.sinceNoName', { date: day(share.sharedAt) })
}

/** The window still has something to offer: one of the three is not shared always. */
export const mayShareOnOrder = (shares: DesignerShares): boolean => DESIGNER_SHARE_WHATS.some((what) => !shares.always.some((share) => share.what === what))

/** What is ticked when the window opens: what is shared on this order now. */
export const tickedOf = (shares: DesignerShares): DesignerShareWhat[] => seenItemsOf(shares).filter((item) => !item.always).map((item) => item.what)

export interface SharePlan {
  readonly share: readonly DesignerShareWhat[]
  readonly stop: readonly DesignerShare[]
}

/** What the window's button does: share what was newly ticked, stop what was unticked; a thing shared always is left as it is. */
export function planOf(shares: DesignerShares, ticked: readonly DesignerShareWhat[]): SharePlan {
  const now = seenItemsOf(shares)
  return {
    share: DESIGNER_SHARE_WHATS.filter((what) => ticked.includes(what) && !now.some((item) => item.what === what)),
    stop: now.filter((item) => !item.always && !ticked.includes(item.what)).flatMap((item) => item.open),
  }
}

/** Why the window's button waits: the reasons of every switch, then a window in which nothing is ticked or changed. */
export function planHeldOf(facts: HeldFacts, shares: DesignerShares, ticked: readonly DesignerShareWhat[]): Phrase | null {
  const held = heldOf(facts)
  if (held) return held
  const plan = planOf(shares, ticked)
  if (plan.share.length + plan.stop.length > 0) return null
  return { key: tickedOf(shares).length > 0 ? 'held.unchanged' : 'held.nothing' }
}

/** What the live line says after it went through. */
export const saidOf = (plan: SharePlan): string => (plan.stop.length === 0 ? 'said.shared' : plan.share.length === 0 ? 'said.stopped' : 'said.saved')

// ── a refusal in our words ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** A failed share or stop, as a key (never the API's English). */
export function failedKeyOf(error: unknown): string {
  if (!isApiError(error)) return 'failed.network'
  if (error.kind === 'conflict') return 'failed.conflict'
  if (error.kind === 'forbidden' || error.kind === 'step_up') return 'failed.forbidden'
  if (error.kind === 'not_found') return 'failed.gone'
  if (error.kind === 'rate_limited') return 'failed.wait'
  return error.kind === 'signed_out' ? 'failed.signedOut' : 'failed.network'
}

/** After these the page reads again: what it shows is older than what the server holds. */
export const readsAgain = (error: unknown): boolean => isApiError(error) && (error.kind === 'conflict' || error.kind === 'not_found')

/** A read the person or this server does not offer (no right, not there): nothing is drawn; any other failure says so. */
export const notOffered = (error: unknown): boolean => isApiError(error) && (error.kind === 'forbidden' || error.kind === 'not_found')

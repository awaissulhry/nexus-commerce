import { createElement } from 'react'
import { ArrowDownRight, RotateCw } from 'lucide-react'
import { readinessMeta } from '@/design-system/grid/renderers/readiness'
import type { ScopeBarDetail, ScopeBarItem, ScopeBarReadiness } from '@/design-system/patterns/ScopeBar'
import type { ReadinessVerdict } from '@nexus/shared/listing-readiness'
import { draftStartSentence, notListedTitle } from './draftListing'
import { connectionScopePolicy } from './presence/connection'
import { channelLabel, languageLabel } from './scopes'
import { sharedReadiness } from './sharedReadiness'
import { MASTER_SCOPE, type ChannelOption, type MarketplaceLite, type ScopeReadiness, type ScopeReadinessQuery, type StudioSaveState } from './types'
import type { DestinationState } from './useWorkspaceDestination'

/**
 * A-55 (SR1) — the scope bar's items: one per scope, each with the readiness word it can PROVE.
 *
 * Moved out of `StudioBar.tsx` so the rules are testable in node, as `sharedReadiness.ts` was. It said "Not set up"
 * for almost every channel, for three reasons, and each rule below closes one of them. "Not set up" (`absent`) now
 * comes from exactly two places: a stamped participation refusal, or the server's own `absent`.
 *
 * 2026-12-24 — the words are the server's (`ReadinessVerdict`): "1 of 21 products blocked: Brand is required by eBay
 * Italy". Nothing here rewords them; it adds the card's one action (Show the row, Try again).
 */

type Participation = Pick<MarketplaceLite, 'isParticipating' | 'participationStatus' | 'participationCheckedAt'>

/**
 * Participation is an Amazon SP-API MEASUREMENT (`amazon-participations.service.ts`). The column defaults to `false`
 * (`schema.prisma`), so `false` is a fact only once the refresher has stamped it with its check time. eBay, Shopify,
 * Etsy and WooCommerce rows are never stamped. Production 2026-09-24: all 28 such rows in both businesses read
 * `false` with no check time — and every one of those channels read "Not set up" while the server held a real verdict.
 * `UNKNOWN` (SP-API returned the market without a participation flag) is not a measured "no" either.
 */
export function measuredNonParticipation(row?: Participation): boolean {
  return row?.isParticipating === false && row.participationCheckedAt != null && row.participationStatus !== 'UNKNOWN'
}

/** The Market list's suffix, by the same rule — never "(not participating)" on a default nobody measured. */
export const participationSuffix = (row?: Participation): string => (measuredNonParticipation(row) ? ' (not participating)' : '')

/**
 * A-55 arm B (Owner Q1 (a)) — the verdict a channel·market has in its OWN first language, for when the chosen language
 * is not one it sells. The Shared product reads in Italian. Amazon·DE sells German only, so its Italian answer is
 * `notComputed`, and it can never be computed. The server already sends the German verdict in `languages`, so it is
 * read verbatim from there. No mapping, no number of our own.
 *
 * `undefined` when the chosen language IS sold there: the server's answer is then the answer, even if it is
 * `notComputed`. Also `undefined` when the market's language has no verdict either: `notComputed` is then the truth.
 */
export function ownLanguageVerdict(value: ScopeReadiness, sold: readonly string[], locale: string | null) {
  if (!locale || !sold.length || sold.includes(locale)) return undefined
  return value.languages?.find(entry => entry.language === sold[0])
}

/**
 * Publish sends every language of a place together, and one text that cannot go out holds them all back. So a place is never
 * green while another of its languages is blocked: that language gives the answer. `undefined`: no other language blocks.
 */
export function blockingLanguage(value: Pick<ScopeReadiness, 'languages'>, shown: string | null, state: ScopeReadiness['state'], sold: readonly string[] = []) {
  if (state !== 'ready' && state !== 'warn') return undefined
  return value.languages?.find(entry => entry.language !== shown && entry.state === 'blocked' && entry.verdict && (!sold.length || sold.includes(entry.language)))
}

/** The rows a dot is about, in the language it was read in: what "Show the row" opens. */
export type ShowRows = (scope: string, show: NonNullable<ReadinessVerdict['show']>, language: string | null) => void

export interface ScopeItemsInput {
  channels: ChannelOption[]
  market: string | null
  marketplaces: MarketplaceLite[]
  readiness: ScopeReadinessQuery
  scope: string
  save: StudioSaveState
  locale: string | null
  discoveryFailed: boolean
  destination: DestinationState['status']
  /**
   * The open channel scope has no listing on this market (its destination resolved with none). Step 4 (D2): the chip
   * then says what the sheet's notice says — "Not listed yet" — instead of an unmeasured "Not computed".
   */
  unlisted?: boolean
  /** Opens the sheet of that scope with only those rows. */
  onShow?: ShowRows
  /** Reads the dots again. */
  onRetry?: () => void
}

/** The chip on a channel · market with no listing and no verdict: the row pill's words, the sheet notice's short form. */
export const NOT_LISTED_SUMMARY = readinessMeta('unlisted', 'row').label

/**
 * The market a channel's dot is about while the page is on `market`: that one, or GLOBAL for a channel that has no markets
 * (Shopify, Etsy) — the server answers for it whatever market is open, and its dot was blank (2026-12-24). `null`: the
 * channel is not in this market.
 */
export function dotMarket(channel: Pick<ChannelOption, 'markets'>, market: string | null): string | null {
  if (!market) return null
  if (channel.markets.includes(market)) return market
  return channel.markets.length > 0 && channel.markets.every(m => m === 'GLOBAL') ? 'GLOBAL' : null
}

const clock = (at: number) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(at)

/** The verdict as the bar draws it: its short words, and the card with its one action. */
export function verdictReadiness(verdict: ReadinessVerdict, state: ScopeBarReadiness['state'], act: { onShow?: () => void; before?: string[]; after?: string[] } = {}): ScopeBarReadiness {
  const { items, more, show } = verdict
  const detail: ScopeBarDetail = {
    headline: verdict.headline,
    ...(items.length ? { items: items.map((item, i) => ({ id: `${item.productId}:${i}`, title: item.sku || item.label, text: item.text, imageUrl: item.imageUrl })) } : {}),
    notes: [...(act.before ?? []), ...(more ? [`And ${more} more ${more === 1 ? 'product' : 'products'}.`] : []), ...verdict.details, ...(act.after ?? [])],
    ...(show && act.onShow ? { action: { label: show.rows.length === 1 ? 'Show the row' : `Show the ${show.rows.length} rows`, icon: createElement(ArrowDownRight, { size: 13, 'aria-hidden': true }), onSelect: act.onShow } } : {}),
  }
  return { pct: null, state, summary: verdict.summary, detail }
}

export function scopeItems(i: ScopeItemsInput): ScopeBarItem[] {
  const { market, marketplaces, readiness, scope, save, locale } = i
  const retry = i.onRetry ? { action: { label: 'Try again', icon: createElement(RotateCw, { size: 13, 'aria-hidden': true }), onSelect: i.onRetry } } : {}
  /** One sentence and nothing to do about it here, or one retry. */
  const plain = (state: ScopeBarReadiness['state'], summary: string, sentence: string, action: { action?: ScopeBarDetail['action'] } = {}): ScopeBarReadiness =>
    ({ pct: null, state, summary, note: sentence, detail: { headline: sentence, ...action } })
  const scored = (id: string, market: string | null): ScopeBarItem['readiness'] => {
    const participation = marketplaces.find(m => m.channel === id && m.code === market)
    const place = `${channelLabel(id)}${market && market !== 'GLOBAL' ? ` · ${market}` : ''}`
    if (measuredNonParticipation(participation)) return plain('absent', readinessMeta('absent', 'scope').label, `${place} is not participating (checked ${participation?.participationCheckedAt?.slice(0, 10)}).`)
    if (id === scope && save.kind === 'error') return plain('blocked', 'Not saved', save.message)
    if (id === scope && save.kind === 'saving') return 'loading'
    if (readiness.status === 'loading') return 'loading'
    // Step 4 (D2) — no listing here and no verdict: ONE wording with the sheet's notice.
    const notListed = id === scope && id !== MASTER_SCOPE && i.unlisted && market
      ? plain('notComputed', NOT_LISTED_SUMMARY, `${notListedTitle(id, market)}. ${draftStartSentence(id, 'edit')}`) : null
    if (readiness.status === 'ready') {
      const value = readiness.byScope[id]
      // R-LX-9 — a scope the response did not score is unmeasured, not empty.
      if (!value) return notListed ?? plain('notComputed', readinessMeta('notComputed', 'scope').label, `Nexus has not checked ${id === MASTER_SCOPE ? 'the Shared product' : place} yet.`)
      // A re-read failed (2026-12-24): the earlier colour is not the answer now, so it does not stay without a word.
      if (readiness.refreshError) return plain('notComputed', `Not checked since ${clock(readiness.at)}`, `Nexus could not check this again. The last answer is from ${clock(readiness.at)}. ${readiness.refreshError}`, retry)
      // Being checked again since a save: its numbers predate that save, so the chip says "Checking…" (re-read shortly).
      if (value.pendingSince) return 'loading'
      if (notListed && value.state === 'notComputed' && value.pct == null) return notListed
      const others = (shown: string | null) => value.languages?.filter(entry => entry.language !== shown)
        .map(entry => entry.verdict ? `${languageLabel(entry.language)}: ${entry.verdict.summary}.` : `${entry.language.toUpperCase()}: ${readinessMeta(entry.state, 'scope').label} ${entry.pct === null ? '—' : `${entry.pct}%`}`) ?? []
      const own = id === MASTER_SCOPE ? undefined : ownLanguageVerdict(value, participation?.languages ?? [], locale)
      const shownIn = own ? `Shown in ${languageLabel(own.language)}: ${languageLabel(locale ?? '')} is not sold on ${place}.` : null
      const verdict = own ? own.verdict : value.verdict
      const holds = id === MASTER_SCOPE ? undefined : blockingLanguage(value, own?.language ?? locale, own?.state ?? value.state, participation?.languages)
      if (verdict && holds?.verdict) {
        const { show } = holds.verdict, name = languageLabel(holds.language)
        return verdictReadiness({ ...holds.verdict, summary: `${name}: ${holds.verdict.summary}` }, 'blocked', { onShow: show && i.onShow ? () => i.onShow!(id, show, holds.language) : undefined,
          before: [`Publish sends all languages of ${place} together, and ${name} cannot go out.`], after: others(holds.language) })
      }
      if (verdict) {
        const { show } = verdict, language = own?.language ?? locale
        // A market with a second language says that answer too: Publish sends every language of the market.
        return verdictReadiness(verdict, own?.state ?? value.state, { onShow: show && i.onShow ? () => i.onShow!(id, show, language) : undefined,
          before: shownIn ? [shownIn] : [], after: id === MASTER_SCOPE ? [] : others(language) })
      }
      // An API from before the verdicts: its state word and its number, as they were.
      if (own) return { pct: own.pct, state: own.state, note: [shownIn, ...others(own.language)].join(' · ') }
      return { ...value, note: [`${locale?.toUpperCase() ?? 'Selected language'}: ${value.note ?? ''}`, ...others(locale)].join(' · ') }
    }
    // A-55 arm C — a channel scope asks for readiness only once its destination (account/listing) is resolved. Until
    // then the query answers "No market selected." That is a wait, not a verdict (~0.5–1 s measured in production).
    if (readiness.status === 'unavailable' && scope !== MASTER_SCOPE && i.destination === 'loading') return 'loading'
    // A failed or unavailable read measured nothing. Its reason is the card, verbatim, with a way to ask again.
    return readiness.status === 'unavailable' ? plain('notComputed', readinessMeta('notComputed', 'scope').label, readiness.reason)
      : plain('notComputed', readinessMeta('notComputed', 'scope').label, readiness.message, retry)
  }
  const channelItems: ScopeBarItem[] = i.channels.map(c => {
    const policy = connectionScopePolicy(c.health, c.label, i.discoveryFailed)
    // TOOLBAR REBUILD (2026-09-27) — each channel's verdict here is for ONE market; the item names it ("Amazon · BE") so
    // the answer is never read as the channel's everywhere. Named on every scope since the words name the market too.
    const label = market && market !== 'GLOBAL' && c.markets.includes(market) ? `${c.label} · ${market}` : c.label
    return { id: c.id, label, disabled: policy.disabled, disabledReason: policy.disabledReason ?? undefined,
      readiness: policy.disabled || !dotMarket(c, market) ? undefined : scored(c.id, dotMarket(c, market)) }
  })
  return [{ id: MASTER_SCOPE, label: 'Shared product', readiness: sharedReadiness(scored(MASTER_SCOPE, market), scope === MASTER_SCOPE && save.kind === 'error') }, ...channelItems]
}

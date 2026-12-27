/**
 * The address names a place that does not exist here (an old link, a language the channel does not use): what is wrong, in
 * plain words, and the one step that shows something (2026-12-24). It was a grey line — "Choose an available scope. Choose
 * a supported content language for this scope: en." — on an empty page: Etsy has one language, so there was no control to
 * choose it with, and the page was a dead end.
 */
import { channelLabel } from '@nexus/shared/channel-label'
import { languageLabel, marketLabel } from './scopes'
import { MASTER_SCOPE, type StudioScopeId, type StudioScopeOptions } from './types'

export interface ScopeProblem {
  title: string
  message: string
  /** The step out: its words and the address keys it changes (`undefined` removes one). */
  fix: { label: string; patch: Record<string, string | undefined> } | null
}
export interface ScopeAddress {
  /** What the address asks for … */
  asked: { scope: string | null; market: string | null; locale: string | null; locales: readonly string[] | null; listing: boolean }
  /** … and what the page can show of it. */
  scope: StudioScopeId
  market: string | null
  options: StudioScopeOptions
  /** The languages the place accepts, its first one first. */
  languages: readonly string[]
  /** The channels and markets could not be read: nothing can be said about the address. */
  unread?: boolean
}

const NO_LANGUAGE = { locale: undefined, locales: undefined }
const SHARED = { scope: undefined, account: undefined, listing: undefined, ...NO_LANGUAGE }

export function scopeProblem({ asked, scope, market, options, languages, unread }: ScopeAddress): ScopeProblem | null {
  if (unread && ((asked.scope && asked.scope !== scope) || (asked.market && asked.market !== market)))
    return { title: 'Your channels and markets could not be read', message: 'The page opens when the list is here.', fix: null }
  if (asked.scope && asked.scope !== scope) {
    const channel = options.channels.find(c => c.id === asked.scope)
    const name = channelLabel(asked.scope)
    if (!channel?.markets.length) return { title: `${name} is not connected here`, message: `This business has no ${name} account that sells, so there is no ${name} page for this product.`, fix: { label: 'Show the shared product', patch: SHARED } }
    return { title: `${name} does not sell in ${market ? marketLabel(market) : 'this market'}`, message: 'Choose a market this channel sells in.',
      fix: { label: `Show ${name} · ${marketLabel(channel.markets[0])}`, patch: { market: channel.markets[0], ...NO_LANGUAGE } } }
  }
  if (asked.market && asked.market !== market) return { title: `${asked.market} is not a market of this business`, message: 'The link names a market that is not switched on.',
    fix: market ? { label: `Show ${marketLabel(market)}`, patch: { market, ...NO_LANGUAGE } } : null }
  if (scope === MASTER_SCOPE && asked.listing) return { title: 'A listing belongs to a channel', message: 'The link names a listing but no channel.', fix: { label: 'Show the shared product', patch: { listing: undefined } } }
  const wrong = (asked.locales ?? (asked.locale ? [asked.locale] : [])).filter(code => !languages.includes(code))
  if (!wrong.length && !(asked.locales && !asked.locales.length)) return null
  const place = scope === MASTER_SCOPE ? 'The shared product' : `${channelLabel(scope)}${market && market !== 'GLOBAL' ? ` · ${market}` : ''}`
  return {
    title: wrong.length ? `${place} has no text in ${wrong.map(languageLabel).join(', ')}` : 'No language is chosen',
    message: languages.length ? `The languages here: ${languages.map(languageLabel).join(', ')}.` : 'No language is set for this market. Choose one in Settings → Channels.',
    fix: languages.length ? { label: `Show it in ${languageLabel(languages[0])}`, patch: { locale: languages[0], locales: undefined } } : null,
  }
}

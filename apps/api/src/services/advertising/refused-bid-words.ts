/**
 * Amazon refused the old bids of a stop for good, twice, hours apart: what a person reads. Which ad it is in the words of the
 * pages, what the bid is and was in the money of its market, Amazon's reason, and what to do. Pure.
 *
 * The month limit lowers Display that pays for clicks too. A Display ad has no keywords: it aims at products, categories and
 * groups of buyers. Its text is empty when Amazon's own list brought it in; the whole aim stands beside it.
 */
import { keywordWords } from '@nexus/shared/ads-manager'
import type { RefusedBid } from './low-bid-memory.js'
import { sdExpressionInWords } from './sd/sd-expression-words.js'

/** What of a keyword or target says what it aims at. */
export const AIM = { kind: true, expressionValue: true, expressionJson: true, resolvedExpressionJson: true } as const
/** A target that Nexus made and has not read back yet has only its text: "exactProduct lookback=30". Whether people looked or bought is not in it. */
const TEXT: Readonly<Record<string, string>> = { exactProduct: 'the advertised products', similarProduct: 'products similar to the advertised products', relatedProduct: 'products related to the advertised products' }
function textWords(text: string): string {
  const [, aim, days] = /^(exactProduct|similarProduct|relatedProduct)(?: lookback=(\d+))?$/.exec(text) ?? []
  return aim ? `${TEXT[aim]!}${days ? `, last ${days} days` : ''}` : keywordWords(text)
}
/** What it aims at, in the words of a person. Never empty. */
export const aimWords = (t: { kind: string; expressionValue: string; expressionJson: unknown; resolvedExpressionJson: unknown }): string =>
  sdExpressionInWords(t.expressionJson, t.resolvedExpressionJson) ?? (t.expressionValue.trim() ? textWords(t.expressionValue) : t.kind.replace(/_/g, ' ').toLowerCase())

/** The list of the bids that are low now: there a person sees each one, why it is low, and can set it. */
export const LOW_LIST = '/marketing/ads/rules-automation/bid?view=keywords&show=low'
export interface RefusedLine extends RefusedBid { campaignId: string; campaign: string; /** Of the campaign's day budget; null: euros. */ currency?: string | null; /** Sponsored Display. */ display?: boolean }

const MOST = 10
const CURRENCIES: ReadonlySet<string> = new Set((Intl as typeof Intl & { supportedValuesOf(key: 'currency'): string[] }).supportedValuesOf('currency'))
/** A code that is no currency reads as euro: `Intl` throws for some of them, and that ended the whole look. */
export const cash = (cents: number, currency: string | null | undefined) => {
  const code = currency?.trim().toUpperCase() ?? ''
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency: CURRENCIES.has(code) ? code : 'EUR' }).format(cents / 100)
}
/** Amazon's reason out of its raw answer: the message it carries, else the answer itself, short. */
export const amazonSays = (error: string): string => (/"message"\s*:\s*"([^"]+)"/.exec(error)?.[1] ?? error.replace(/^amazon_rejected:\s*/, '')).slice(0, 160)

/** At Amazon it is archived, for ever: its ad is over, and no bid brings it back. */
const isOver = (r: RefusedLine): boolean => /archived/i.test(amazonSays(r.why))
/** What a person does. The pages change the bids of Sponsored Products; those of Display only Amazon does (ads-mutation.service.ts adProductRefused). */
function toDo(list: readonly RefusedLine[], oneCampaign: boolean): string {
  const left = list.filter((r) => !isOver(r)), here = left.filter((r) => !r.display), groups = here.filter((r) => r.entity === 'AD_GROUP').length, it = (n: number) => (n === 1 ? 'the bid' : 'the bids')
  if (!left.length) return `${list.length === 1 ? 'It is' : 'They are'} archived at Amazon: there is nothing to do.`
  return [
    `${left.length === 1 ? 'It stays' : 'They stay'} low until a person sets a bid that Amazon takes.`,
    !here.length ? '' : !oneCampaign ? `Open the page Bids and set ${it(here.length)} there.` : groups === here.length ? 'Open the campaign, “Ad groups”, and set the start bid there.' : `Open the campaign, “Keywords”, and set ${it(here.length)} there.`,
    groups && (groups < here.length || !oneCampaign) ? 'The start bid of an ad group stands under “Ad groups” of its campaign.' : '',
    here.length < left.length ? `Nexus cannot change ${it(left.length - here.length)} of ${left.length - here.length === 1 ? 'a Display ad' : 'Display ads'} by hand: set ${left.length - here.length === 1 ? 'it' : 'them'} at Amazon.` : '',
  ].filter(Boolean).join(' ')
}
/** `hide`: for a person who may not see what the ads cost. No bid stands in it then, and Amazon's reason comes back from it without its amounts. */
export function refusedNotice(list: readonly RefusedLine[], hide?: (reason: string) => string): { title: string; body: string; href: string } {
  const n = list.length, display = list.filter((r) => r.display).length, oneCampaign = new Set(list.map((r) => r.campaignId)).size === 1
  const bids = (r: RefusedLine) => { const own = `nobody knows an older bid: set the bid${r.display ? ' at Amazon' : ' by hand'}`; return hide ? `very low now${r.unknown ? `, and ${own}` : ''}` : `${cash(r.bidCents, r.currency)} now, ${r.unknown ? `Amazon refuses ${cash(r.wantCents, r.currency)}, and ${own}` : `${cash(r.wantCents, r.currency)} before`}` }
  const line = (r: RefusedLine) => `${[r.campaign, ...(r.display && r.group ? [r.group] : []), r.name].join(' · ')}: ${bids(r)}. Amazon says: ${hide ? hide(amazonSays(r.why)) : amazonSays(r.why)}`
  return {
    title: `Amazon refuses the old bid of ${n} ${display === n ? 'Display ad' : display ? 'ad' : 'keyword'}${n === 1 ? '' : 's'}: ${n === 1 ? 'it stays' : 'they stay'} low`,
    body: [...list.slice(0, MOST).map(line), ...(n > MOST ? [`and ${n - MOST} more`] : []), toDo(list, oneCampaign)].join('\n'),
    // The low bids of its own campaign; the start bid of an ad group stands in another tab, where the filter knows only stops.
    href: oneCampaign ? `/marketing/ads/campaigns/${encodeURIComponent(list[0]!.campaignId)}?tab=${list.every((r) => r.entity === 'AD_GROUP') ? 'groups' : 'keywords&low=yes'}` : LOW_LIST,
  }
}

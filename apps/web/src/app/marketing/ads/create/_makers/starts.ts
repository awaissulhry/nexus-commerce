/** The words of a start of before, and what the page where campaigns begin makes of the list. Pure. */
import { isEbayMaker, type AdsMaker, type AdsMakerDraft, type AdsStart } from '@nexus/shared/ads-makers'
import { money, whenCap } from '../../campaigns/_manager/format'

/** The makers by the name a person knows, and the last part of their address. */
export const MAKER: Readonly<Record<AdsMaker, { name: string; path: string }>> = {
  simple: { name: 'Simple', path: 'simple' }, 'super-wizard': { name: 'SP Super Wizard', path: 'super-wizard' }, quick: { name: 'Quick', path: 'quick' }, guided: { name: 'Guided', path: 'guided' }, single: { name: 'Single campaign', path: 'single' },
  replicate: { name: 'Copy what works', path: 'replicate' }, 'sponsored-brands': { name: 'Sponsored Brands', path: 'sponsored-brands' }, 'sponsored-display': { name: 'Sponsored Display', path: 'sponsored-display' }, 'ai-goal': { name: 'AI goal', path: '../ai-advertising/new-goal' },
  'ebay-general': { name: 'eBay General', path: 'ebay-general' }, 'ebay-priority': { name: 'eBay Priority, my keywords', path: 'ebay-priority' }, 'ebay-smart': { name: 'eBay Priority, eBay picks', path: 'ebay-smart' },
}
export const makerName = (m: AdsStart['maker']): string => (m === 'playbook' ? 'Playbook' : m === 'claude' ? 'Claude' : MAKER[m].name)
export const makerHref = (root: string, m: AdsMaker, q = ''): string => `${m === 'ai-goal' ? root.replace(/\/create$/, '/ai-advertising/new-goal') : `${root}/${MAKER[m].path}`}${q}`
export const channelOf = (m: AdsMaker): 'amazon' | 'ebay' => (isEbayMaker(m) ? 'ebay' : 'amazon')

export const BIDS: Readonly<Record<AdsStart['bids'], string>> = { low: 'Very low', full: 'Full bids', paused: 'Paused', mixed: 'Some very low', gone: 'Taken back' }
type Tone = 'positive' | 'warning' | 'danger' | 'neutral' | 'info'
export function stateOf(s: AdsStart): { words: string; tone: Tone } {
  if (s.state === 'building') return { words: 'Is being built', tone: 'info' }
  if (s.state === 'stopped') return { words: 'It broke off', tone: 'danger' }
  if (s.state === 'none') return { words: 'Nothing arrived', tone: 'danger' }
  if (s.arrived < s.asked) return { words: `${s.arrived} of ${s.asked} arrived`, tone: 'warning' }
  return s.state === 'part' ? { words: 'Only a part', tone: 'warning' } : { words: s.asked === 1 ? 'Arrived' : `${s.arrived} of ${s.asked} arrived`, tone: 'positive' }
}
/** The name with its market, once: many names say the market themselves. */
export const startName = (s: Pick<AdsStart, 'name' | 'market'>): string => (!s.market || s.name.split(/[^\p{L}\p{N}]+/u).includes(s.market) ? s.name : `${s.name} ${s.market}`)
export const byWords = (s: AdsStart): string => (s.by.you ? 'You' : s.by.name ?? 'Not known')
/** eBay General has no budget: it costs a part of each sale. No number at all: it is hidden from this person, or not known. */
export const dayWords = (s: Pick<AdsStart, 'channel' | 'maker' | 'dailyBudgetCents' | 'currency'>): string => (s.dailyBudgetCents != null ? money(s.dailyBudgetCents, s.currency) : s.channel === 'ebay' && s.maker !== 'ebay-priority' && s.maker !== 'ebay-smart' ? 'Per sale' : '–')

/** The last start that still wants something from the person: not all arrived, or its bids are still low. Not older than two weeks. */
export function openStart(list: readonly AdsStart[], now = Date.now()): { start: AdsStart; says: string } | null {
  const start = list.find((s) => now - Date.parse(s.at) < 14 * 86_400_000 && (s.finish || (s.mine && s.live > 0 && (s.arrived < s.asked || s.state === 'part' || s.bids === 'low' || s.bids === 'paused'))))
  return start ? { start, says: `Built ${whenCap(start.at, new Date(now)).replace(/^./, (x) => x.toLowerCase())}, ${start.state === 'stopped' ? 'it broke off in the middle' : start.bids === 'low' ? 'its bids are still very low' : start.bids === 'paused' ? 'it is still paused' : 'something is missing'}` } : null
}
/** The maker this business uses most, when there is a clear one: at least three starts, and more than any other. */
export function mostUsed(list: readonly AdsStart[]): AdsMaker | null {
  const n = new Map<AdsMaker, number>()
  for (const s of list) if (s.maker !== 'playbook' && s.maker !== 'claude') n.set(s.maker, (n.get(s.maker) ?? 0) + 1)
  const [a, b] = [...n.entries()].sort((x, y) => y[1] - x[1])
  return a && a[1] >= 3 && a[1] > (b?.[1] ?? 0) ? a[0] : null
}
export const draftWords = (d: AdsMakerDraft, ago: string): string => [MAKER[d.maker].name, d.step && d.step.replace(/^./, (x) => x.toLowerCase()), ago].filter(Boolean).join(' · ')

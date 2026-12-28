/**
 * "Apply rules" is the part Campaigns of the Control room now. An old link keeps the market, the words, the portfolio, the product, the
 * status and the campaign it asked for, in the words of that page (`control-room/_camps/Campaigns.tsx`). Pure.
 */
import { marketToWhere } from '../../_where/oldMarket'

type Asked = Record<string, string | string[] | undefined>
const BY: Readonly<Record<string, string>> = { portfolio: 'portfolio', line: 'product', market: 'market' }
const STATUS: Readonly<Record<string, string>> = { ENABLED: 'on', PAUSED: 'paused', ARCHIVED: 'archived' }

export function applyRulesMoved(asked: Asked): { to: string; asked: Record<string, string> } {
  const one = (k: string): string => { const v = asked[k]; return (Array.isArray(v) ? v.join(',') : v ?? '').trim() }, out = new URLSearchParams()
  const put = (k: string, v: string) => { if (v) out.set(k, v) }, some = one('portfolio') || one('line') || one('campaign'), by = some ? '' : BY[one('grain')] ?? ''
  put('by', by); put('q', one('q')); put('po', one('portfolio')); put('pr', one('line'))
  put('st', one('status').split(',').flatMap((s) => STATUS[s] ?? []).join(','))
  // The campaign it was about, or the line whose window was open: only a line of a campaign has a window there.
  put('open', one('campaign') || (by ? '' : one('row')))
  put('market', one('market')); marketToWhere(out)
  // The old page knew only Amazon.
  if (out.has('mks')) out.set('chs', 'amazon')
  return { to: '/marketing/ads/rules-automation/control-room?tab=campaigns', asked: Object.fromEntries(out) }
}

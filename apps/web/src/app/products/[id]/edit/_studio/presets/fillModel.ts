/** "Fill from a preset": the wire of `/api/wizard-templates/:id/listing`, and how its lines read. Pure. */
import { plural } from '../../../../_tabs/places'

/** One place of one product; `place`: how the sheet names it. */
export interface PresetTarget { productId: string; channel: string; market: string; accountId: string; place: string }
export interface PresetRow { id: string; name: string; description: string | null; builtIn: boolean; categoryHint: string | null }
/** `NEW` is filled; the others only say why not. `sku`: which size. */
export interface PresetLine { key: string; what: string; sku: string | null; was: string; value: string; state: 'NEW' | 'SAME' | 'KEEPS' | 'LEFT'; note: string | null }
export interface PresetPlan { preset: { id: string; name: string }; product: { id: string; name: string; sku: string }; place: { name: string; account: string }; listing: 'NONE' | 'DRAFT' | 'LIVE'; lines: PresetLine[]; left: string[]; token: string }

export const listPath = (t: PresetTarget, search: string, offset = 0) => `/wizard-templates?${new URLSearchParams({ channel: t.channel, market: t.market, limit: '50', offset: String(offset), ...(search.trim() ? { search: search.trim() } : {}) })}`
export const askBody = ({ productId, channel, market, accountId }: PresetTarget) => ({ productId, channel, market, accountId })
export const freshLines = (plan: PresetPlan) => plan.lines.filter((l) => l.state === 'NEW')
/** What stays, once for each reason: "12 fields have this value already". */
export function staysWords(plan: PresetPlan): string[] {
  const same = plan.lines.filter((l) => l.state === 'SAME').length, by = new Map<string, PresetLine[]>()
  for (const l of plan.lines.filter((x) => x.state === 'KEEPS' || x.state === 'LEFT')) { const why = l.note ?? 'It stays'; by.set(why, [...(by.get(why) ?? []), l]) }
  const who = (l: PresetLine) => `${l.what}${l.sku && l.what !== 'SKU of the product' ? ` ${l.sku}` : ''}${l.state === 'LEFT' && l.value ? ` (${l.value})` : ''}`
  return [...(same ? [`${plural(same, 'field')} ${same === 1 ? 'has' : 'have'} this value already`] : []), ...[...by].map(([why, lines]) => `${lines.slice(0, 4).map(who).join(', ')}${lines.length > 4 ? ` and ${lines.length - 4} more` : ''}: ${why}`), ...plan.left.map((x) => x.replace(/\.$/, ''))]
}
export const nothingWords = (plan: PresetPlan) => (plan.listing === 'LIVE' ? 'This listing stands at the shop already. A preset fills drafts only.' : 'Every field of this preset is filled here already, or does not fit. The lines below say why.')
export const filledWords = (n: number) => `${plural(n, 'field')} of the draft filled. Nothing was sent.`
export const keptWords = (kept: number) => (kept ? { said: `${plural(kept, 'field')} ${kept === 1 ? 'was' : 'were'} changed after the preset. ${kept === 1 ? 'It stays' : 'They stay'}, the rest is as it was.` } : null)

/** A harvest rule in plain words and all its settings, as the rule maker reads them (`_maker/draft.ts`): the list, the window and the maker say the same. Pure. */
import { draftOf, type StoredAnswer } from '../../_maker/draft'
import { KINDS, metricOf, OPS, signOf } from '../../_maker/kinds'

export interface HarvestWords { when: string[][]; days: number | null; does: string; most: string; settings: Array<{ label: string; value: string; hint?: string }> }
const WORD: Readonly<Record<string, string>> = { 'PPC Orders': 'orders from ads', ACOS: 'ACoS' }
const BID: Readonly<Record<string, string>> = { cpc: 'The price of a click', cpcPlus: 'The price of a click plus', adGroupDefault: 'The usual bid of the ad group', fixed: 'Always' }

export function harvestWords(answer: StoredAnswer, market: string | null): HarvestWords {
  const d = draftOf('keyword-harvesting', answer), k = KINDS['keyword-harvesting'], sign = signOf(market), shown = (v: string, unit: string) => (unit === 'eur' ? `${sign}${v}` : unit === 'pct' ? `${v}%` : v)
  const when = d.parts.map((p) => p.checks.map((c) => { const m = metricOf(k, c.metric); return `${WORD[c.metric] ?? m.label.toLowerCase()} ${OPS.find((o) => o.op === c.op)?.say ?? c.op} ${shown(c.value.trim() || '…', m.unit)}` })).filter((c) => c.length)
  const days = Number(/\d+/.exec(d.days)?.[0]) || null, types = d.paths.flatMap((p) => p.groups.map((g) => g.types)), phrase = types.some((t) => t.P) && !types.some((t) => t.E)
  const does = d.closed?.does.length ? d.closed.does.join(' and ').replace(/^./, (x) => x.toLowerCase()) : `make it ${phrase ? 'a phrase' : 'an exact'} keyword${d.negateInSource ? ' and block it where it was found' : ''}`
  const looks = d.paths.flatMap((p) => p.groups).filter((g) => g.look && !g.paused).length, bid = d.numbers.bidValue.trim()
  return {
    when, days, does, most: d.numbers.things,
    settings: [
      ...(days ? [{ label: 'Looks at', value: `${days} days` }] : []),
      ...(looks ? [{ label: 'Reads', value: `${looks} ad ${looks === 1 ? 'group' : 'groups'}` }] : []),
      ...(d.closed ? [] : [
        { label: 'Makes', value: phrase ? 'Phrase keyword' : 'Exact keyword' },
        { label: 'First bid', value: d.bidMode === 'fixed' && bid ? `Always ${sign}${bid}` : d.bidMode === 'cpcPlus' && bid ? `The price of a click plus ${bid}%` : BID[d.bidMode] ?? d.bidMode },
        { label: 'Block where found', value: d.negateInSource ? 'Yes' : 'No' },
        { label: 'Never make twice', value: d.dedupe ? 'On' : 'Off' },
        { label: 'Only words with', value: d.terms.length ? d.terms.map((t) => t.term).join(', ') : 'All words' },
        { label: 'Never words with', value: d.brand.length ? d.brand.join(', ') : 'No word is left out' },
      ]),
    ],
  }
}

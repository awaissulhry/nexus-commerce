/** A negative rule in plain words and all its settings, as the rule maker reads them (`_maker/draft.ts`): the list, the window and the maker say the same. Pure. */
import { draftOf, type StoredAnswer } from '../../_maker/draft'
import { KINDS, metricOf, OPS, signOf } from '../../_maker/kinds'
import { plural } from '../../bid/rules/bidRulesModel'
import type { WasteTest } from './ruleTypes'

export interface NegWords { /** Each part: every check of one part has to be true. */ when: string[][]; days: number | null; does: string; own: boolean; settings: Array<{ label: string; value: string; hint?: string }> }
const WORD: Readonly<Record<string, string>> = { 'PPC Orders': 'orders from ads', ACOS: 'ACoS' }
const LEVEL: Readonly<Record<string, string>> = { adgroup: 'In the ad group', campaign: 'In the whole campaign', both: 'In the ad group and the whole campaign' }

export function negativeWords(answer: StoredAnswer, market: string | null, test: WasteTest | null): NegWords {
  const d = draftOf('negative-targeting', answer), k = KINDS['negative-targeting'], sign = signOf(market), shown = (v: string, unit: string) => (unit === 'eur' ? `${sign}${v}` : unit === 'pct' ? `${v}%` : v)
  const own = test?.kind === 'PAUSE_KEYWORD', groups = d.paths.flatMap((p) => p.groups), looks = groups.filter((g) => g.look && !g.paused).length, types = groups.map((g) => g.types), phrase = types.some((t) => t.P), exact = !types.length || types.some((t) => t.E), how = phrase && exact ? 'exact and phrase' : phrase ? 'phrase' : 'exact'
  const when = test ? [['no sale', `at least ${test.minClicks} clicks`, `cost at least ${test.cpaMultiple === 1 ? '' : `${test.cpaMultiple} times `}what one sale may cost`]] : d.parts.map((p) => p.checks.map((c) => { const m = metricOf(k, c.metric), v = c.value.trim(); return `${Number(v.replace(',', '.')) === 0 && c.op === 'eq' ? 'no' : ''} ${WORD[c.metric] ?? m.label.toLowerCase()}${Number(v.replace(',', '.')) === 0 && c.op === 'eq' ? '' : ` ${OPS.find((o) => o.op === c.op)?.say ?? c.op} ${shown(v || '…', m.unit)}`}`.trim() })).filter((c) => c.length)
  const days = test?.windowDays ?? (Number(/\d+/.exec(d.days)?.[0]) || null), level = LEVEL[d.negationLevel] ?? LEVEL.adgroup!, only = d.terms.filter((t) => t.op === 'contains').map((t) => t.term), never = [...d.terms.filter((t) => t.op !== 'contains').map((t) => t.term), ...d.brand]
  const does = own ? 'pause it and keep it paused' : d.closed?.does.length ? d.closed.does.join(' and ').replace(/^./, (x) => x.toLowerCase()) : `block it, ${how}, ${level.replace(/^./, (x) => x.toLowerCase())}`, limit = (v: string) => (v.trim() ? v.trim() : 'No limit')
  return {
    when, days, does, own,
    settings: [
      ...(days ? [{ label: 'Looks at', value: `${days} days`, hint: 'days without stock are left out' }] : []),
      ...(looks ? [{ label: 'Reads', value: plural(looks, 'ad group') }] : []),
      ...(own || d.closed ? [] : [
        { label: 'Blocks', value: how.replace(/^./, (x) => x.toUpperCase()), hint: level },
        { label: 'Never block twice', value: d.dedupe ? 'On' : 'Off' },
        { label: 'Never one that sold', value: d.protectConverting ? 'On' : 'Off', ...(d.protectConverting ? { hint: `in the last ${d.numbers.protect.trim() || '30'} days` } : {}) },
        { label: 'Only searches with', value: only.length ? only.join(', ') : 'All searches' },
        { label: 'Never searches with', value: never.length ? never.join(', ') : 'Only your protected words' },
        ...(d.competitorOnly ? [{ label: 'Only product pages', value: 'Of other sellers' }] : []),
      ]),
      { label: own ? 'Keywords a day, at most' : 'Finds a day, at most', value: limit(d.numbers.things) }, { label: 'Changes a day, at most', value: limit(d.numbers.writes) },
    ],
  }
}

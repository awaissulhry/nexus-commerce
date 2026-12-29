'use client'

/** The window of a rule about our share or about searches: the window of a bid rule, with what is different said in it. */
import { Banner } from '@/design-system/components'
import { Tiles } from '../../../_parts/money/Tiles'
import { Button } from '@/design-system/primitives'
import { plural } from '../../_searches/words'
import { RuleWindow, type RuleWindowProps } from '../../bid/rules/RuleWindow'
import { pct, points, weekWords } from '../rank'
import type { RulesNumbers } from '../rankTypes'
import { isShareRule, needsPlaces } from './rankPage'

export function RankRuleWindow({ numbers, onFile, ...p }: Omit<RuleWindowProps, 'more' | 'place' | 'places'> & { numbers: RulesNumbers | null; onFile: () => void }) {
  const r = p.rule, e = numbers?.effects[r.id], days = numbers?.strip.periods[0]?.maxAgeDays ?? 14, by = e ? points((e.to - e.from) * 100) : null
  return <RuleWindow {...p} place={null} places={0} more={{
    plain: needsPlaces(r) ? <Banner tone="warning" title="It finds nothing without a file of yours" action={<Button size="sm" onClick={onFile}>Load a file…</Button>}>Amazon gives nobody the place in the normal results. This rule works only with places that you load. A rule about our share says almost the same, and Amazon has that number.</Banner>
      : <p className="ads-muted">It finds something new only when a new Amazon report comes: once a week. A report older than {days} days moves no bid. A word without a number is left alone.</p>,
    settings: [{ label: 'Our sales and spend', value: 'The last 30 days', hint: 'without the newest ones, which still change' }, { label: isShareRule(r) ? 'Our share' : 'Searches a week', value: 'The newest full week' }],
    help: e ? <><Tiles size="sm" metrics={[{ label: 'Our share before', value: pct(e.from), hint: 'the last full week before its first change' }, { label: 'Our share now', value: pct(e.to), hint: `week ${weekWords(e.week)}`, ...(by ? { delta: { value: `${by > 0 ? '+' : '−'}${Math.abs(by).toFixed(1)} pts`, positive: by > 0 } } : {}) }, { label: 'Searches it changed', value: e.searches, hint: 'with a share in both weeks' }]} /><p className="ads-sub">Only {plural(e.searches, 'search', 'searches')} that this rule changed. The season also moves the share, so read it as a sign, not as a proof.</p></>
      : <p className="ads-sub">Our share before and after is not known yet: it needs a full week of Amazon after a change.</p>,
  }} />
}

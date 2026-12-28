/** One change of the log in the words of a person: what, who, from what to what, and what became of it. Pure (`change.vitest.test.ts`). */
import type { AdsOneChange } from '@nexus/shared/ads-one'
import { ADS_TODAY_FATE, type AdsTodayChange, type AdsTodayHelp, type AdsTodayMaker, type AdsTodayWent } from '@nexus/shared/ads-today'
import { fromTo, whatWords } from '../campaigns/_one/history'
import { keywordWords } from '../campaigns/_manager/levels'
import { whyWords } from '../campaigns/_manager/why'
import { evidenceValue, isThin, type Evidence } from '../changelog/evidence'
import { dayWords, money, percent } from '../campaigns/_manager/format'
import { serverWords } from '../_shared/serverWords'

/** What a list of changes could not read: lines that are missing, or only what became of them. Null: all was read. Pure. */
export function notReadOf(unread: readonly string[]): { what: string; more: string } | null {
  const gone = unread.filter((x) => x !== ADS_TODAY_FATE), fate = gone.length < unread.length
  if (gone.length) return { what: `The changes of ${gone.join(', ')}`, more: `They are not in this list. This does not mean that nothing changed there.${fate ? ' For the others it is not known what became of them.' : ''}` }
  return fate ? { what: 'What became of the changes', more: 'The changes are all here, but not whether they arrived. What is on its way and what did not arrive is not known now.' } : null
}

export const MAKER: Readonly<Record<AdsTodayMaker, string>> = { you: 'By hand', rule: 'Rule', plan: 'Hourly plan', brain: 'Brain', schedule: 'Schedule', budget: 'Budget Manager', goal: 'AI goal', claude: 'Claude', engine: 'Nexus', shop: 'The shop' }
/** Under who did it: the person, the rule or the plan. */
export const makerName = (c: Pick<AdsTodayChange, 'maker' | 'by' | 'channel'>): string => c.by ?? (c.maker === 'you' ? 'Nobody wrote down who' : c.maker === 'shop' ? `Changed at ${shopOf(c)}, not here` : c.maker === 'rule' || c.maker === 'plan' ? 'Its name is not known any more' : MAKER[c.maker])
export const shopOf = (c: Pick<AdsTodayChange, 'channel'>): 'Amazon' | 'eBay' => (c.channel === 'ebay' ? 'eBay' : 'Amazon')

/** Arrived · on its way · held back by Nexus' own check · refused by the shop · … Different things, so different words. */
export const WENT: Readonly<Record<AdsTodayWent, { word: string; tone: 'positive' | 'info' | 'warning' | 'danger' | 'neutral'; says?: string }>> = {
  arrived: { word: 'Arrived', tone: 'positive' }, on_its_way: { word: 'On its way', tone: 'info' }, held: { word: 'Held back', tone: 'warning', says: 'A check of Nexus said no: nothing was sent' }, refused: { word: 'Refused', tone: 'danger', says: 'The shop said no' },
  stopped: { word: 'Stopped', tone: 'neutral', says: 'Stopped before it was sent' }, replaced: { word: 'Replaced', tone: 'neutral', says: 'A newer change came before this one was sent' }, not_known: { word: 'Not known', tone: 'warning', says: 'Nobody wrote down if the shop took it' },
  test: { word: 'Test, not sent', tone: 'neutral', says: 'Test mode: nothing goes to the shop' }, nexus: { word: 'In Nexus', tone: 'neutral', says: 'It stays in Nexus: the shop does not need it' }, changed_there: { word: 'Changed there', tone: 'warning', says: 'Somebody changed it at the shop' }, note: { word: 'A note', tone: 'neutral' },
}
export const HELP: Readonly<Record<AdsTodayHelp, { word: string; tone: 'positive' | 'neutral' | 'danger' }>> = { better: { word: 'Better', tone: 'positive' }, same: { word: 'Same', tone: 'neutral' }, worse: { word: 'Worse', tone: 'danger' }, few: { word: 'Too few', tone: 'neutral' } }
/** "ACoS 31% → 47%"; null when the judge kept no numbers. */
export const helpWords = (h: NonNullable<AdsTodayChange['help']>): string | null => (h.was == null && h.is == null ? null : `ACoS ${h.was == null ? 'no sale' : percent(h.was, 0)} → ${h.is == null ? 'no sale' : percent(h.is, 0)}`)

/** The words of a kind of change are the ones of a campaign's history. */
const THERE: Readonly<Record<string, string>> = { ad: 'An ad', gone: 'Gone' }
const there = (c: AdsTodayChange, v: string | null): string | null => (c.went === 'changed_there' && v != null ? THERE[v] ?? v : v)
const asOne = (c: AdsTodayChange): AdsOneChange => ({ ...c, before: there(c, c.before), after: there(c, c.after), about: c.name && c.name !== c.campaign?.name ? keywordWords(c.name) : null, who: { kind: 'engine', name: c.by }, shop: 'nexus', back: { can: 'no', why: '' } }) as AdsOneChange
/** A note is its first line; the rest stands in its window. */
export const noteLines = (c: AdsTodayChange): [string, string] => { const [first = '', ...rest] = c.name.split('\n'); return [first, rest.join('\n').trim()] }
export const titleOf = (c: AdsTodayChange): string => (c.went === 'note' ? noteLines(c)[0] : keywordWords(c.name) || c.campaign?.name || whatWords(asOne(c)))
/** "Bid · Lamp exact": under the title. */
export function underOf(c: AdsTodayChange): string {
  if (c.went === 'note') return c.campaign?.name ? `Note · ${c.campaign.name}` : 'Note'
  const what = whatWords({ ...asOne(c), about: null }), at = c.campaign?.name && c.campaign.name !== titleOf(c) ? c.campaign.name : ''
  return [what, at].filter(Boolean).join(' · ')
}
export const changeWords = (c: AdsTodayChange): string => (c.went === 'note' ? '–' : fromTo(asOne(c)))
/** Nobody wrote down a value of before: a new thing was not there, a place had no percent, of the rest it is not known. */
const noBefore = (c: AdsTodayChange): string => (/_new$|^(?:block|keywords|found|copied|listings_in)$/.test(c.what) ? 'Nothing' : /^place/.test(c.what) ? 'Not set' : 'Not known')
export const beforeAfter = (c: AdsTodayChange): [string, string] => { const w = changeWords(c); if (w === '–') return ['–', '–']; if (c.before == null) return [noBefore(c), w.replace(/^→\s*/, '')]; const [a, b] = w.split(' → '); return [a!.trim(), b?.trim() ?? '–'] }
export const whyOf = (c: AdsTodayChange): string => whyWords(c.why, { currency: c.currency, shop: shopOf(c) })
export const errorOf = (c: AdsTodayChange): string => (c.error ? serverWords(c.error, { currency: c.currency, shop: shopOf(c) }) : '')
/** A change that rests on few numbers says so. */
export const thinOf = (c: Pick<AdsTodayChange, 'evidence'>): string | null => (c.evidence && isThin(c.evidence as Evidence) ? `It rests on ${onWords(c.evidence as Evidence) ?? 'few numbers'}` : null)
const onWords = (e: Evidence): string | null => (e.sampleSize == null ? null : `${e.sampleSize} ${e.sampleUnit === 'impressions' ? 'views' : e.sampleUnit === 'days' ? (e.sampleSize === 1 ? 'day' : 'days') : 'lines of numbers'}`)
/** What its maker wrote down: measured, limit, on how much, until which day. */
export function factsOf(c: AdsTodayChange): Array<{ label: string; value: string }> {
  // A person looked at nothing that Nexus measured: what is written there is only the new value once more.
  const all = (c.evidence ?? {}) as Evidence, e: Evidence = c.maker === 'you' && all.observed == null ? { ...all, metric: undefined, threshold: undefined } : all, day = e.dataDay ?? e.brain?.dataDay ?? e.week
  const say = (v: number | string | null | undefined) => (v == null ? null : /cents$/i.test(e.metric ?? '') && typeof v === 'number' ? money(v, c.currency) : evidenceValue(e.metric, v))
  const name = e.metric ? (/acos/i.test(e.metric) ? 'ACoS' : e.metric.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/ cents$/, '').replace(/^./, (x) => x.toUpperCase())) : null
  return ([['What it looked at', name], ['Measured', say(e.observed)], ['Its limit', say(e.threshold)], ['On', onWords(e)], ['Days it looked at', e.windowDays != null ? String(e.windowDays) : null], ['Numbers until', day && /^\d{4}-\d{2}-\d{2}/.test(day) ? dayWords(day.slice(0, 10)) : null]] as const).flatMap(([label, value]) => (value ? [{ label, value }] : []))
}
/** What a taken back change says instead of a button; empty when there is a button. */
export function backWords(c: AdsTodayChange): string {
  const b = c.back
  return b.can === 'done' ? 'Taken back' : c.went === 'note' || b.can !== 'no' ? '' : c.went !== 'arrived' ? '' : /older|window|24|7 day/i.test(b.why) ? 'Too late' : b.why ? 'No way back' : ''
}
/** Did the shop never get it? */
export const failed = (c: Pick<AdsTodayChange, 'went'>): boolean => c.went === 'held' || c.went === 'refused' || c.went === 'not_known'
/** The one that did it runs by itself: it may do the same again. */
export const mayAgain = (c: Pick<AdsTodayChange, 'maker'>): boolean => c.maker !== 'you' && c.maker !== 'shop' && c.maker !== 'claude'

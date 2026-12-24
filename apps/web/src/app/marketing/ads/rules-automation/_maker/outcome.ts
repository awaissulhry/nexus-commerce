/** What a test says, in words: why nothing is found (and the one button that helps), how far things come, and why a line stays. */
import { readKey, type RuleMiss, type RuleTryAnswer, type RuleTryRow } from '@nexus/shared/ads-rule-maker'
import { OPS, PLACES, metricOf, plural, type Kind } from './kinds'
import type { TryState } from './tryRun'

export type Why = 'wrong' | 'pick' | 'bar' | 'market' | 'numbers' | 'source' | 'fit' | 'notRead' | 'refused'
/** null: something fits. `picked`: places the rule looks in. */
export function whyOf(run: TryState, o: { wrong: boolean; picked: number }): Why | null {
  if (!o.picked) return 'pick'
  if (o.wrong) return 'wrong'
  if (run.state === 'notRead') return 'notRead'
  if (run.state === 'refused') return 'refused'
  if (run.state !== 'ready') return null
  const a = run.answer
  if (a.noSource) return 'source'
  if (!a.seen) return a.kind === 'sov' || a.kind === 'keyword-tracker' ? 'numbers' : 'bar'
  if (!a.inMarket) return 'market'
  return a.fits ? null : 'fit'
}
export interface Reason { title: string; text: string; fix?: string }
export function reasonOf(k: Kind, why: Why, o: { answer: RuleTryAnswer | null; market: string; days: number; daysMay: boolean; words?: string }): Reason {
  const places = k.groups ? 'ad groups' : 'campaigns', a = o.answer
  switch (why) {
    case 'wrong': return { title: 'A number is wrong', text: 'Repair the red numbers first. Then Nexus can test the rule.' }
    case 'pick': return { title: `No ${places} yet`, text: `Add ${places} first. Then Nexus can test the rule.`, fix: `Add ${places}` }
    case 'notRead': return { title: 'The test did not work', text: 'Nexus could not read the numbers. Your rule is safe on this page.', fix: 'Try again' }
    case 'refused': return { title: 'Nexus cannot test this rule', text: o.words || 'The server did not take it.' }
    case 'source': return { title: `“${a?.noSource ? metricOf(k, a.noSource).label : 'This number'}” has no numbers`, text: 'Amazon gives no such number. It works only with a file you load, so today this check finds nothing.', fix: 'Take this check out' }
    case 'numbers': return k.kind === 'sov'
      ? { title: 'Amazon gave no share yet', text: 'Amazon gives the share once a week, and not for every keyword.' }
      : { title: 'No search numbers yet', text: 'Nexus reads them each day from Amazon’s report of the week. For these campaigns there are none.' }
    case 'bar': return a?.total === 0
      ? { title: `No ${k.things} here`, text: `Nexus finds no ${k.things} in the ${places} you added.`, fix: `Change ${places}` }
      : { title: `None of them ${k.floor.none}`, text: `None of the ${(a?.total ?? 0).toLocaleString('en-GB')} ${k.things} ${k.floor.none} in these ${o.days} days, so Nexus never looks at them. Your checks are not the problem.`, ...(o.daysMay && o.days < 90 ? { fix: 'Look at 90 days' } : {}) }
    case 'market': return { title: `None of them is in ${o.market}`, text: `${plural(a?.seen ?? 0, k.thing, k.things)} ${a?.seen === 1 ? 'has' : 'have'} numbers, but in another market.`, fix: 'Use all markets' }
    case 'fit': return { title: 'None of them fits your checks', text: `Nexus looked at ${plural(a?.inMarket ?? 0, k.thing, k.things)}. The rule is fine: it works as soon as one fits.` }
  }
}

export interface FunnelStep { n: number; words: string }
/** How far things come; it ends at the first step where none is left. */
export function funnelOf(k: Kind, a: RuleTryAnswer, market: string): { steps: FunnelStep[]; stop: number } {
  const all: FunnelStep[] = [
    { n: a.total, words: `${k.things} in your ${k.groups ? 'ad groups' : 'campaigns'}` }, { n: a.seen, words: k.floor.none },
    ...(market && a.inMarket !== a.seen ? [{ n: a.inMarket, words: `are in ${market}` }] : []), { n: a.fits, words: a.fits === 1 ? 'fits your checks' : 'fit your checks' },
  ]
  const stop = all.findIndex((s) => !s.n)
  return { steps: stop < 0 ? all : all.slice(0, stop + 1), stop }
}

const unitOf = (k: Kind, metric: string) => metricOf(k, metric).unit
/** A number of a check, as the page writes it. No number is a dash, never 0. */
export function numberSaid(k: Kind, metric: string, v: number | null | undefined, sign: string): string {
  if (v == null || !Number.isFinite(v)) return '–'
  const u = unitOf(k, metric)
  if (u === 'eur') return `${sign}${v.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const digits = metric === 'Share of Voice' ? 2 : u === 'pct' ? (Math.abs(v) < 10 ? 1 : 0) : metric === 'ROAS' ? 2 : 0
  return `${v.toLocaleString('en-GB', { maximumFractionDigits: digits })}${u === 'pct' ? '%' : ''}`
}
const placeSay = (scope?: string | null) => (scope && scope !== 'campaign' ? PLACES.find((p) => p.key === scope)?.say ?? scope : '')
/** Which numbers a check stopped, in a few words: "too few clicks", "ACoS not over 35%", "no sale, so no ACoS". */
export function missSaid(k: Kind, m: RuleMiss, sign: string): Array<{ n: number; words: string }> {
  const name = metricOf(k, m.metric), at = placeSay(m.scope), where = at ? ` in ${at}` : '', more = m.op === 'gt' || m.op === 'gte'
  const sold = m.metric === 'Sales' || m.metric === 'Orders' || m.metric === 'PPC Orders'
  const v = name.unit === 'eur' ? `${sign}${m.value}` : name.unit === 'pct' ? `${m.value}%` : m.value
  const no = sold && m.op === 'eq' && Number(m.value) === 0 ? 'they sold something' : more && m.metric === 'Clicks' ? 'too few clicks' : more && m.metric === 'Spend' ? 'too little spend' : more && sold && m.metric !== 'Sales' ? 'too few orders'
    : `${name.label} not ${OPS.find((o) => o.op === m.op)?.say ?? m.op} ${v}`
  const none = m.metric === 'ACOS' ? 'no sale, so no ACoS' : `no ${name.small ?? name.label.toLowerCase()}`
  return [...(m.no ? [{ n: m.no, words: no + where }] : []), ...(m.none ? [{ n: m.none, words: none + where }] : [])]
}
export interface Column { key: string; metric: string; label: string }
/** A number that explains a line although no check asks for it, when the server sends it. */
const EXPLAINS: Partial<Record<Kind['kind'], string>> = { bid: 'ACOS', budget: 'Budget Utilization', sov: 'Share of Voice', 'keyword-tracker': 'Search Volume' }
/** The columns of the test: the numbers the checks read, at most three. "No sale" is left out: it is the same on every line. */
export function columnsOf(k: Kind, parts: ReadonlyArray<{ checks: ReadonlyArray<{ metric: string; op: string; value: string; scope?: string }> }>, first?: RuleTryRow): Column[] {
  const out = new Map<string, Column>()
  const put = (metric: string, scope?: string) => { const key = readKey(metric, scope), at = placeSay(scope); if (!out.has(key)) out.set(key, { key, metric, label: `${metricOf(k, metric).label}${at ? `, ${at}` : ''}` }) }
  const also = EXPLAINS[k.kind]
  if (also && first && also in first.reads) put(also)
  for (const p of parts) for (const c of p.checks) if (!(c.op === 'eq' && Number(c.value) === 0)) put(c.metric, c.scope)
  return [...out.values()].slice(0, 3)
}
const SAID: Record<string, (s: string, v: number) => string> = {
  ACOS: (s) => `ACoS ${s}`, Sales: (s) => `${s} sold`, Clicks: (s, v) => `${s} ${v === 1 ? 'click' : 'clicks'}`, Spend: (s) => `${s} spent`, Orders: (s, v) => `${s} ${v === 1 ? 'order' : 'orders'}`, 'PPC Orders': (s, v) => `${s} ${v === 1 ? 'order' : 'orders'}`,
  'Budget Utilization': (s) => `${s} used`, 'Share of Voice': (s) => `share ${s}`, 'Search Volume': (s) => `${s} searches a week`, Impressions: (s) => `${s} views`, CTR: (s) => `${s} clicks per 100 views`,
}
/** Why a line is here: "ACoS 48%, 41 clicks". */
export function lineWhy(k: Kind, r: RuleTryRow, checks: ReadonlyArray<{ metric: string; scope?: string }>, sign: string): string {
  const keys = checks.map((c) => ({ metric: c.metric, key: readKey(c.metric, c.scope) })), also = EXPLAINS[k.kind]
  if (also && also in r.reads && !keys.some((x) => x.key === also)) keys.push({ metric: also, key: also })
  return keys.slice(0, 3).flatMap(({ metric, key }) => {
    const v = r.reads[key]
    if (v == null) return []
    if (v === 0 && metric === 'Sales') return ['no sale']
    const said = numberSaid(k, metric, v, sign)
    return [(SAID[metric] ?? ((s: string) => `${metricOf(k, metric).label} ${s}`))(said, v)]
  }).join(', ')
}

/** Why a line that fits stays as it is. */
export function staySaid(k: Kind, r: RuleTryRow): string {
  switch (r.stays) {
    case 'limit': return 'At your limit already'
    case 'same': return 'Has this number already'
    case 'noAnswer': return 'No answer: no sale in these days'
    case 'low': return 'Low on purpose, left alone'
    case 'waits': return 'Changed a short time ago. It waits'
    case 'there': return k.moves === 'negative' ? 'Blocked already' : 'It is there already'
    case 'filter': return 'Your words leave it out'
    case 'sold': return 'It sold before. Never blocked'
    case 'locked': return 'Nexus may not change it'
    default: return r.words || 'Nexus does not do this'
  }
}
/** Why the safe part of a negative rule asks first, in a few words; the server's own sentence when it is another reason. */
const ASKS: ReadonlyArray<[RegExp, string]> = [
  [/matches the protected term/, 'It is a protected word'], [/^No protected term/, 'No word of your brand is protected here yet'], [/^Skipped by/, 'A person said: not now'], [/^This .* sold \d/, 'It sold in these days'],
  [/is a keyword of ours/, 'It is one of our keywords'], [/served nowhere/, 'The search has no other place then'], [/^This keyword is .*(old|age)/, 'Its keyword is younger than 30 days'], [/^The place it lands/, 'Its ad group is younger than 14 days'],
  [/^Several products|^No single product/, 'Its campaign has more than one product'],
]
export const askSaid = (words: string): string => ASKS.find(([r]) => r.test(words))?.[1] ?? words
export interface TagSaid { words: string; tone: 'info' | 'warning' | 'neutral' }
export function tagSaid(r: RuleTryRow): TagSaid | null {
  switch (r.tag) {
    case 'limit': return { words: 'Stops at your limit', tone: 'warning' }
    case 'strategy': return { words: 'Stops at the limits of its plan', tone: 'neutral' }
    case 'plan': return { words: 'Hourly plan decides', tone: 'warning' }
    case 'brain': return { words: 'Brain works here', tone: 'neutral' }
    case 'asks': return { words: 'Asks you first', tone: 'info' }
    default: return null
  }
}
const now = (r: RuleTryRow) => r.nowCents ?? r.nowPct ?? null, next = (r: RuleTryRow) => r.nextCents ?? r.nextPct ?? null
export const moveOf = (r: RuleTryRow): 'up' | 'down' | 'none' => { const a = now(r), b = next(r); return a == null || b == null || a === b ? 'none' : b > a ? 'up' : 'down' }
/**
 * Lines that move AGAINST what the rule says, because a limit of the rule pulls them: "raise by 20%", but the budget is
 * over the highest one, so it goes down. A limit is not only a stop, and the page must say so before it is saved.
 */
export function againstLimits(rows: readonly RuleTryRow[], parts: ReadonlyArray<{ op: string }>): { down: number; up: number } {
  const of = (ops: string[], move: 'up' | 'down') => rows.filter((r) => !r.stays && moveOf(r) === move && ops.includes(parts[r.part]?.op ?? '')).length
  return { down: of(['incPct', 'incAbs'], 'down'), up: of(['decPct', 'decAbs'], 'up') }
}

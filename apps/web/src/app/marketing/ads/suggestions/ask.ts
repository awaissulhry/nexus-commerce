/**
 * A question of Nexus in the words of a person: its line in the list, what a yes does, and why it is asked. Pure
 * (`ask.vitest.test.ts`). The questions come from five places in one shape (@nexus/shared/ads-today).
 */
import type { AdsTodayAsk, AdsTodayKind } from '@nexus/shared/ads-today'
import { count, dayWords, money, percent } from '../campaigns/_manager/format'
import { lowestOf } from '../campaigns/_manager/lowest'
import { plainWords, serverWords } from '../_shared/serverWords'
import { LANE, plural, valueWords } from '../_today/values'
import { leavesWords, limitsFrom } from '../_shared/leaves'

export const KIND_LABEL: Readonly<Record<AdsTodayKind, string>> = { bid: 'Bids', budget: 'Budgets', place: 'Placements', new: 'New keywords', block: 'Blocked words', ai: 'AI goals', other: 'Other' }
export const KIND_ONE: Readonly<Record<AdsTodayKind, string>> = { bid: 'Bid', budget: 'Budget a day', place: 'Place', new: 'New keyword', block: 'Block a search', ai: 'AI goal', other: 'Question' }
export const WHO: Readonly<Record<AdsTodayAsk['by']['kind'], string>> = { rule: 'Rule', ebay_rule: 'eBay rule', goal: 'AI goal', claude: 'Claude', brain: 'Brain', idea: 'Nexus idea', helper: 'Helper' }
/** Its rule, goal or helper, to group and to filter by. */
export const byName = (a: AdsTodayAsk): string => a.by.name || WHO[a.by.kind]
/** "Rule: Too dear", "Goal: Lamps", "Claude". */
export const byWords = (a: AdsTodayAsk): string => (a.by.name && (a.by.kind === 'rule' || a.by.kind === 'ebay_rule' || a.by.kind === 'goal') ? `${a.by.kind === 'goal' ? 'Goal' : 'Rule'}: ${a.by.name}` : a.by.name || WHO[a.by.kind])

const places = (a: AdsTodayAsk) => [...new Set(a.lands.flatMap((l) => (l.campaign ? [l.campaign] : [])))]
export const nameWords = (a: AdsTodayAsk): string => (a.does === 'sweep' ? (a.lands.length ? `${plural(a.lands.length, 'search', 'searches')} of one look` : 'One look of the rule') : a.name || byName(a))
/** Under the name: what changes, and where. */
export function whereWords(a: AdsTodayAsk): string {
  const at = a.campaign?.name || (a.channel === 'ebay' ? 'eBay' : 'its campaign'), to = places(a)
  switch (a.does) {
    case 'bid': return `Bid in ${at}`
    case 'rate': return `Rate in ${at}`
    case 'budget': return 'Budget a day'
    case 'place': return LANE[a.lane ?? ''] ?? 'A place in the search'
    case 'keyword': return to.length > 1 ? `New keyword in ${to.length} campaigns` : `New keyword in ${to[0] ?? at}`
    case 'block': return `Block in ${to.length > 1 ? `${to.length} campaigns` : to[0] ?? at}`
    case 'pause': return `Pause the keyword in ${at}`
    case 'start': return a.kind === 'bid' ? `Start the keyword again in ${at}` : `Start it again in ${at}`
    case 'ad_out': return `Take it out of ${at}`
    case 'low': return 'All its bids to the lowest'
    case 'goal': return a.set ? `One yes: all ${a.set} bids of this campaign` : LANE[a.lane ?? ''] ?? 'A bid of the goal'
    case 'sweep': return byName(a)
    default: return a.campaign?.name && a.campaign.name !== a.name ? a.campaign.name : KIND_ONE[a.kind]
  }
}

const acosOf = (a: AdsTodayAsk): number | null => { const n = a.numbers; return n?.spendCents != null && n.salesCents ? (n.spendCents / n.salesCents) * 100 : null }
/** "ACoS 52%, 31 clicks, 14 days": the numbers when there are any, else the asker's own sentence. */
export function whyWords(a: AdsTodayAsk): string {
  const n = a.numbers, acos = acosOf(a)
  const said = n?.clicks ? [acos != null ? `ACoS ${percent(acos, 0)}` : n.salesCents === 0 ? 'No sale' : null, plural(n.clicks, 'click'), n.orders ? plural(n.orders, 'order') : null, `${n.days} days`].filter(Boolean).join(', ') : null
  return said ?? (plainWords(a.why, { currency: a.currency, shop: shopName(a) }) || (a.does === 'sweep' ? 'One look over many searches' : 'It asks without numbers'))
}
export const shopName = (a: Pick<AdsTodayAsk, 'channel'>): 'Amazon' | 'eBay' => (a.channel === 'ebay' ? 'eBay' : 'Amazon')

const NO_YES: Readonly<Record<string, string>> = {
  goal_off: 'The goal is off: switch it on first', goal_only_says: 'A goal can only tell this: it has no way to do it. Do it by hand, or say no', only_an_idea: 'Only an idea: there is nothing to send. Do it by hand, or say no',
  ebay_has_no_way: 'Nexus cannot change this at eBay yet. Do it there, or say no', needs_code: 'It needs your code: answer it in Approvals', not_yours: 'Somebody else has to say yes to this', no_money: 'You may not see the money, so you cannot say yes',
}
/** Why there is no yes; null: there is one. */
/**
 * Why a person may not press, before the press. Every answer to a question of eBay, yes and no, needs the right of the rules, because
 * eBay's own door asks for it; one of Amazon does not. Null: free. Pure.
 */
export const heldOf = (asks: readonly Pick<AdsTodayAsk, 'from'>[], held: string | null, heldRules: string | null): string | null => held ?? (asks.some((a) => a.from === 'ebay') ? heldRules : null)
export const noYesWords = (a: AdsTodayAsk): string | null => (a.from === 'asked' ? NO_YES[a.noYes ?? ''] ?? 'This one is answered in Approvals' : a.noYes ? NO_YES[a.noYes] ?? serverWords(a.noYes, { currency: a.currency }) : null)

/** The month: the number, and the word under it. */
export function monthWords(a: AdsTodayAsk): { sum: string; under: string } | null {
  const m = a.money
  if (!m) return null
  return { sum: `${m.way === 'less' ? '−' : m.way === 'more' ? '+' : ''}${money(m.cents, a.currency, true)}`, under: m.pure ? 'pure waste' : m.way === 'move' ? 'moves with it' : m.way === 'more' ? 'at most' : m.most ? 'less, at most' : 'less spend' }
}

/** Searches a week are of one week at the market, and it says which. Without its week, or never counted: nothing, never 0. */
export const volumeOf = (a: Pick<AdsTodayAsk, 'volume'>): { n: number; week: string } | null => (a.volume && a.volume.week && /^\d{4}-\d{2}-\d{2}/.test(a.volume.week) ? { n: a.volume.n, week: dayWords(a.volume.week.slice(0, 10)) } : null)

// ── a number of one's own ───────────────────────────────────────────────────────────────────────

/** What stands in the box from the start: "0.58", "24". */
/** The new value was taken out: this person may not see money. */
export const hiddenNext = (a: AdsTodayAsk): boolean => !a.next && (a.own || a.noYes === 'no_money')
export const boxStart = (a: AdsTodayAsk): string => (!a.next || typeof a.next.v !== 'number' ? '' : a.next.unit === 'money' ? (a.next.v / 100).toFixed(2) : String(a.next.v))
const MOST = { bid: 100_000, budget: 10_000_000, place: 900 }
/** The number a person wrote, in the unit of the question; why it cannot be sent. Null number: nothing was written, or it is the same one. */
export function ownOf(a: AdsTodayAsk, text: string | undefined): { own: number | null; bad: string | null } {
  if (!a.own || text === undefined || text.trim() === boxStart(a)) return { own: null, bad: null }
  const s = text.replace(/[€£$%\s+]/g, '').replace(',', '.'), n = /^(\d+(\.\d*)?|\.\d+)$/.test(s) ? Number(s) : NaN
  if (!Number.isFinite(n)) return { own: null, bad: 'Not a number' }
  if (a.next?.unit === 'percent') return n > MOST.place ? { own: null, bad: 'At most 900%' } : { own: Math.round(n), bad: null }
  const cents = Math.round(n * 100), what = a.does === 'budget' ? 'budget' : 'bid', least = lowestOf({ channel: 'AMAZON', market: a.market, currency: a.currency }, what) ?? 1
  if (cents < least) return { own: null, bad: `The lowest ${what} is ${money(least, a.currency)}` }
  if (cents > MOST[what]) return { own: null, bad: 'That is too much' }
  return cents === a.next?.v ? { own: null, bad: null } : { own: cents, bad: null }
}
/** From what to what, in words: "€0.35", "€0.42". Null: it has no value that moves. */
export function stepWords(a: AdsTodayAsk, own: number | null): { now: string; next: string } | null {
  return a.now && a.next && a.now.unit !== 'word' && !hiddenNext(a) ? { now: valueWords(a.now, a.currency, a.does === 'place'), next: `${a.does === 'goal' ? 'about ' : ''}${nextWords(a, own)}` } : null
}
/** The number a yes sends, in words. */
export const nextWords = (a: AdsTodayAsk, own: number | null): string => (own === null || !a.next ? valueWords(a.next, a.currency, a.does === 'place') : valueWords({ unit: a.next.unit, v: own }, a.currency, a.does === 'place'))

// ── what a yes does ─────────────────────────────────────────────────────────────────────────────

const WITHOUT_NUMBERS = {
  bid: (a: AdsTodayAsk) => `“${a.name}” gets another bid.`, rate: (a: AdsTodayAsk) => `“${a.name}” gets another ad rate.`, budget: () => 'The campaign gets another budget a day.',
  place: (a: AdsTodayAsk) => `For “${LANE[a.lane ?? ''] ?? 'this place'}” you pay another part on top of the bid. The bid itself stays, and the other places stay too.`,
} as const
export function yesDoes(a: AdsTodayAsk, own: number | null): string {
  const to = nextWords(a, own), now = valueWords(a.now, a.currency, a.does === 'place'), at = a.campaign?.name || 'its campaign', shop = shopName(a), up = typeof a.now?.v === 'number' && typeof (own ?? a.next?.v) === 'number' && Number(own ?? a.next!.v) > a.now.v
  // Who may not see money reads what a yes would do, without a number on either side.
  if (hiddenNext(a) && a.does in WITHOUT_NUMBERS) return WITHOUT_NUMBERS[a.does as keyof typeof WITHOUT_NUMBERS](a)
  switch (a.does) {
    case 'bid': return !a.next ? `The rule sets a new bid for “${a.name}”.` : `You pay at most ${to} for a click on “${a.name}” instead of ${now}. ${up ? 'You are seen more often.' : 'You may be seen a little less.'}`
    case 'rate': return `eBay takes ${to} of the price when “${a.name}” is sold over this ad, instead of ${now}. ${up ? 'It may be shown more often.' : 'It may be shown a little less.'}`
    case 'budget': return up ? `The campaign may spend up to ${to} a day instead of ${now}. It spends more only when people click.` : `The campaign may spend at most ${to} a day instead of ${now}.`
    case 'place': return a.next ? `For “${LANE[a.lane ?? ''] ?? 'this place'}” you pay ${to} on top of the bid instead of ${now}. The bid itself stays, and the other places stay too.` : `The rule moves what you pay on top of the bid for “${LANE[a.lane ?? ''] ?? 'this place'}”. The number comes with the yes, inside the limits of the rule.`
    case 'keyword': return places(a).length > 1 ? `“${a.name}” becomes a keyword of its own in ${places(a).length} campaigns, each with its own start bid.` : `“${a.name}” becomes a keyword of its own${a.next?.unit === 'money' ? `. It starts with a bid of ${to}` : ''}.`
    case 'block': return `Your ads ${places(a).length > 1 ? `in ${places(a).length} campaigns ` : a.campaign ? `in ${at} ` : ''}are no longer shown for ${a.next?.v === 'block_phrase' ? `searches with “${a.name}” in them` : `the search “${a.name}”`}. All other searches stay.`
    case 'pause': return `The keyword “${a.name}” stops at ${shop} until you start it again. The lowest bid does almost the same, and it comes back in a minute.`
    case 'start': return `“${a.name}” is shown again, as before.`
    case 'ad_out': return `“${a.name}” leaves the campaign ${at}. The listing itself stays for sale.`
    case 'low': return 'All bids of this campaign go to the lowest. The ads stay on and cost almost nothing, until the old bids come back.'
    case 'goal': return a.set ? `The goal counts all ${a.set} bids of this campaign again, with the numbers of that moment.` : 'The goal counts this place again, with the numbers of that moment.'
    case 'sweep': return a.lands.length ? `One yes for the whole look of the rule: ${plural(a.lands.length, 'search', 'searches')}. The rule chooses the campaign of each one.` : 'One yes for the whole look of the rule.'
    case 'look': return plainWords(a.why, { currency: a.currency }) || 'Nexus saw this. There is nothing to send.'
    default: return plainWords(a.why, { currency: a.currency }) || 'The change its asker describes.'
  }
}
/** More to know before the yes, one sentence each. */
export function yesNotes(a: AdsTodayAsk): string[] {
  const n = a.numbers, out: string[] = []
  if (a.money?.pure) out.push('It never sold, so this is pure waste: you lose no sale.')
  else if (a.money?.way === 'less' && n?.salesCents && a.does !== 'budget') out.push(`It still sold ${money(n.salesCents, a.currency, true)} in ${n.days} days: a little of that may go.`)
  if (a.does === 'goal' || a.from === 'goal') out.push('You cannot write a number of your own here: a goal counts it itself.')
  const leaves = limitsFrom(a.leavesPct, a.leavesTax)
  if (leaves) out.push(leavesWords(leaves))
  // The listing has no number of now: the one the rule had when it asked.
  else if (a.channel === 'ebay' && a.goal) out.push(`A sale left ${percent(a.goal.pct, 0)} for ads when it was asked.`)
  return out
}
/** The words on the button "Yes". */
export function yesWord(a: AdsTodayAsk, own: number | null): string {
  const to = nextWords(a, own)
  switch (a.does) {
    case 'pause': return 'Yes, pause it'
    case 'start': return 'Yes, start it again'
    case 'ad_out': return 'Yes, take it out'
    case 'low': return 'Yes, to the lowest'
    case 'goal': return 'Yes, count them again'
    case 'block': return 'Yes, block it'
    case 'sweep': return a.lands.length ? `Yes, do all ${a.lands.length}` : 'Yes, do it'
    case 'keyword': return places(a).length > 1 ? `Yes, make ${places(a).length} keywords` : 'Yes, make the keyword'
    case 'bid': case 'rate': case 'budget': case 'place': return a.next ? `Yes, change to ${to}` : 'Yes, change it'
    default: return 'Yes'
  }
}

// ── why it asks ─────────────────────────────────────────────────────────────────────────────────

export interface Proof { what: string; is: string; wants: string; ok: boolean | null }
const METRIC: ReadonlyArray<readonly [RegExp, string, (a: AdsTodayAsk) => string | null]> = [
  [/^(ppc )?acos$/i, 'ACoS', (a) => { const v = acosOf(a); return v != null ? percent(v, 0) : a.numbers?.salesCents === 0 ? 'No sale' : null }], [/^(ppc )?orders$|sold_qty/i, 'Orders', (a) => (a.numbers?.orders != null ? count(a.numbers.orders) : null)],
  [/^clicks$/i, 'Clicks', (a) => (a.numbers?.clicks != null ? count(a.numbers.clicks) : null)], [/^(spend|ad_fees_cents)$/i, 'Ads cost', (a) => (a.numbers?.spendCents != null ? money(a.numbers.spendCents, a.currency) : null)],
  [/^(sales|sales_cents)$/i, 'Sales', (a) => (a.numbers?.salesCents != null ? money(a.numbers.salesCents, a.currency) : null)], [/^impressions$/i, 'Views', (a) => (a.numbers?.views != null ? count(a.numbers.views) : null)],
  [/budget utili[sz]ation/i, 'Budget used', () => null], [/fee_pct_of_sales/i, 'Ads cost out of sales', () => null], [/ctr/i, 'Clicks per 100 views', () => null], [/rate_minus_breakeven/i, 'Rate over what it earns', () => null],
]
const OP: Readonly<Record<string, string>> = { '≥': 'at least', '>=': 'at least', gte: 'at least', '≤': 'at most', '<=': 'at most', lte: 'at most', '>': 'more than', gt: 'more than', '<': 'less than', lt: 'less than', '=': '', eq: '' }
const wants = (op: string, v: string) => (v === '0' && (op === '=' || op === 'eq') ? 'none' : `${OP[op] ?? op} ${v}`.trim())
/** What its rule checks, beside what is true now: "ACoS · 52% · more than 40%". An eBay rule keeps its own answers. */
export function proofOf(a: AdsTodayAsk): Proof[] {
  if (!a.checks) return []
  if (a.checks.startsWith('[')) return ebayProof(a)
  const out = a.checks.split(/ and |, (?=[A-Z])/i).flatMap((part): Proof[] => {
    const m = /^(.+?)\s*(>=|<=|≥|≤|>|<|=)\s*(.+)$/.exec(part.trim())
    if (!m) return []
    const known = METRIC.find(([r]) => r.test(m[1]!.trim()))
    return [{ what: known?.[1] ?? m[1]!.trim(), is: known?.[2](a) ?? 'Not known', wants: wants(m[2]!, m[3]!.trim()), ok: known?.[2](a) != null ? true : null }]
  })
  return a.over ? [...out, { what: 'Days it looked at', is: a.over, wants: '', ok: null }] : out
}
interface Checked { metric?: string; op?: string; value?: number | string | null; actual?: number | string | null; threshold?: number | string | null; compared?: number | string | null; met?: boolean; pass?: boolean }
function ebayProof(a: AdsTodayAsk): Proof[] {
  let rows: Checked[]
  try { rows = JSON.parse(a.checks!) as Checked[] } catch { return [] }
  return rows.flatMap((c): Proof[] => {
    const name = String(c.metric ?? ''), known = METRIC.find(([r]) => r.test(name)), say = (v: unknown) => (v == null ? 'Not known' : /cents$/.test(name) && Number.isFinite(Number(v)) ? money(Number(v), a.currency) : /pct|breakeven/.test(name) && Number.isFinite(Number(v)) ? percent(Number(v), 1) : String(v))
    if (!name) return []
    const limit = c.threshold ?? c.compared ?? null
    return [{ what: known?.[1] ?? name.replace(/_/g, ' '), is: say(c.actual ?? c.value), wants: limit == null ? '' : wants(String(c.op ?? ''), say(limit)), ok: c.met ?? c.pass ?? null }]
  })
}

/**
 * Quiet holds the whole keyword, or the whole campaign, for every rule (a goal: its campaign). So these questions go quiet, and wake
 * up, together with the ones a person chose.
 */
export function alsoQuiet(asks: readonly AdsTodayAsk[], all: readonly AdsTodayAsk[]): AdsTodayAsk[] {
  const key = (a: AdsTodayAsk): string | null => (a.from === 'rule' ? (a.target ? `t:${a.target}` : (a.does === 'budget' || a.does === 'place') && a.campaign ? `c:${a.campaign.id}` : null) : a.from === 'goal' && a.campaign ? `g:${a.campaign.id}` : null)
  const mine = new Set(asks.map((a) => a.id)), held = new Set(asks.flatMap((a) => key(a) ?? []))
  return all.filter((a) => !mine.has(a.id) && held.has(key(a) ?? ''))
}

// ── the list ────────────────────────────────────────────────────────────────────────────────────

const low = (s: string | null | undefined) => (s ?? '').trim().toLowerCase()
export const searchIn = (a: AdsTodayAsk): string => [nameWords(a), whereWords(a), a.campaign?.name, a.group?.name, a.product?.name, a.portfolio?.name, byName(a), a.why].filter(Boolean).join(' ')
/** The most money first; of two the same, the one that brought no sale; then the oldest. */
export const byMoney = (a: AdsTodayAsk, b: AdsTodayAsk): number => (b.money?.cents ?? -1) - (a.money?.cents ?? -1) || Number(!!b.money?.pure) - Number(!!a.money?.pure) || a.askedAt.localeCompare(b.askedAt)
/**
 * One question once. An idea of Nexus about the same thing as a question of a rule or a goal stands behind it (`twins`: the ideas
 * behind each question), and the same yes or no answers both.
 */
export function once(all: readonly AdsTodayAsk[]): { lines: AdsTodayAsk[]; twins: ReadonlyMap<string, AdsTodayAsk[]> } {
  const key = (a: AdsTodayAsk, campaign: boolean) => `${a.kind}|${campaign ? a.campaign?.id ?? '' : ''}|${a.does === 'budget' ? '' : low(a.name)}`
  const asked = new Map<string, AdsTodayAsk>(), twins = new Map<string, AdsTodayAsk[]>()
  for (const a of all) if (a.from === 'rule' && a.does !== 'sweep') { asked.set(key(a, true), a); if (!a.campaign && a.does !== 'budget') asked.set(key(a, false), a) }
  const lines = all.filter((a) => {
    if (a.from !== 'idea' || a.does === 'look') return true
    const first = asked.get(key(a, true)) ?? (a.does === 'budget' ? undefined : asked.get(key(a, false)))
    if (!first) return true
    twins.set(first.id, [...(twins.get(first.id) ?? []), a])
    return false
  })
  return { lines, twins }
}

export interface Range { min: string; max: string }
export const NO_RANGE: Range = { min: '', max: '' }
const inside = (v: number | null, r: Range): boolean => {
  const n = (s: string) => { const x = Number(s.replace(',', '.')); return s.trim() && Number.isFinite(x) ? x : null }, min = n(r.min), max = n(r.max)
  return (min === null && max === null) || (v !== null && (min === null || v >= min) && (max === null || v <= max))
}
export interface Choice { product: string[]; who: string[]; rule: string[]; portfolio: string[]; campaign: string[]; group: string[]; strong: string[]; market: string[]; money: Range; cost: Range; sales: Range; acos: Range; age: Range; waste: boolean }
export const ALL: Choice = { product: [], who: [], rule: [], portfolio: [], campaign: [], group: [], strong: [], market: [], money: NO_RANGE, cost: NO_RANGE, sales: NO_RANGE, acos: NO_RANGE, age: NO_RANGE, waste: false }
export const NO_PORTFOLIO = 'Without a portfolio'
export const STRONG: Readonly<Record<string, string>> = { high: 'High', medium: 'Medium', low: 'Low' }
/** The word of a question under each filter; the same one fills its list. */
export const partOf: Readonly<Record<'product' | 'who' | 'rule' | 'portfolio' | 'campaign' | 'group' | 'strong' | 'market', (a: AdsTodayAsk) => string | null>> = {
  product: (a) => a.product?.name ?? null, who: (a) => WHO[a.by.kind], rule: byName, portfolio: (a) => a.portfolio?.name ?? (a.channel === 'amazon' && a.campaign ? NO_PORTFOLIO : null), campaign: (a) => a.campaign?.name || null, group: (a) => a.group?.name || null,
  strong: (a) => (a.strong ? STRONG[a.strong]! : null), market: (a) => a.market,
}
export function chosen(a: AdsTodayAsk, c: Choice, now = new Date()): boolean {
  for (const k of Object.keys(partOf) as Array<keyof typeof partOf>) if (c[k].length && !c[k].includes(partOf[k](a) ?? '')) return false
  const eur = (v: number | null | undefined) => (v == null ? null : v / 100)
  return (!c.waste || !!a.money?.pure) && inside(eur(a.money?.cents), c.money) && inside(eur(a.numbers?.spendCents), c.cost) && inside(eur(a.numbers?.salesCents), c.sales) && inside(acosOf(a), c.acos) && inside((now.getTime() - Date.parse(a.askedAt)) / 86_400_000, c.age)
}
export const isChosen = (c: Choice): boolean => JSON.stringify(c) !== JSON.stringify(ALL)

export type Group = 'none' | 'rule' | 'campaign' | 'kind'
export const groupOf = (a: AdsTodayAsk, g: Group): string => (g === 'rule' ? byName(a) : g === 'campaign' ? a.campaign?.name || 'No campaign' : g === 'kind' ? KIND_LABEL[a.kind] : '')
/** The groups with the most money first, and inside each the most money first. */
export function grouped(lines: readonly AdsTodayAsk[], g: Group): AdsTodayAsk[] {
  const sorted = [...lines].sort(byMoney)
  if (g === 'none') return sorted
  const sums = new Map<string, number>()
  for (const a of sorted) sums.set(groupOf(a, g), (sums.get(groupOf(a, g)) ?? 0) + (a.money?.cents ?? 0))
  return sorted.sort((a, b) => { const x = groupOf(a, g), y = groupOf(b, g); return x === y ? byMoney(a, b) : sums.get(y)! - sums.get(x)! || x.localeCompare(y) })
}
export { acosOf }

// ── the keys and the links ──

/** What a key does in a list: the questions that wait take an answer; what was said no to, went away or is quiet can come back. */
export function keyDoes(key: string, view: string): 'next' | 'back' | 'yes' | 'no' | 'quiet' | 'again' | null {
  if (view === 'alone') return null
  if (key === 'j' || key === 'k') return key === 'j' ? 'next' : 'back'
  if (view === 'waiting') return key === 'a' ? 'yes' : key === 'e' ? 'no' : key === 'p' ? 'quiet' : null
  return key === 'r' && view !== 'you' ? 'again' : null
}
const LINKED = { campaign: 'this campaign', group: 'this ad group', portfolio: 'this portfolio', product: 'this product' } as const
export type Linked = Partial<Record<keyof typeof LINKED, string | null>>
/** A link asked for one campaign (or ad group, portfolio, product) and nothing in the list is of it: which one, in words; null: it was found, or not asked. */
export const linkedToNothing = (asked: Linked, all: readonly AdsTodayAsk[]): string | null => {
  const key = (Object.keys(LINKED) as Array<keyof typeof LINKED>).find((k) => asked[k] && !all.some((a) => a[k]?.id === asked[k]))
  return key ? LINKED[key] : null
}

// ── the address ─────────────────────────────────────────────────────────────────────────────────

const OLD_TAB: Readonly<Record<string, string>> = { ai: 'ai', bids: 'bid', 'new-keywords': 'new', negatives: 'block', budget: 'budget', placement: 'place', recommendations: 'all', other: 'other' }
const OLD_STATUS: Readonly<Record<string, string>> = { pending: 'waiting', proposed: 'waiting', applied: 'you', dismissed: 'no', expired: 'old', muted: 'quiet' }
/** A saved link of the page before: its words as the ones of today. `market` stays for the bar "Where" (`mks`). */
export function fromOld(p: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams(p), view = p.get('view') ?? '', move = (from: string, to: string) => { const v = p.get(from); if (v) { if (!out.has(to)) out.set(to, v); out.delete(from) } }
  if (OLD_TAB[view] !== undefined && !p.has('tab')) { if (OLD_TAB[view] !== 'all') out.set('tab', OLD_TAB[view]!); out.delete('view'); if (view === 'recommendations') out.set('who', WHO.idea) }
  const status = p.get('status')
  if (status) { out.delete('status'); const v = OLD_STATUS[status.toLowerCase()]; if (v && v !== 'waiting') out.set('view', v); else if (!v || v === 'waiting') { if (OLD_TAB[view] !== undefined) out.delete('view') } }
  move('row', 'open')
  const market = p.get('market')
  if (market) { out.delete('market'); if (!out.has('mks') && /^[A-Z]{2}$/.test(market)) out.set('mks', market) }
  return out
}

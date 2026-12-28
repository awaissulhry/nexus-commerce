/** What the Brain would do in one product, from its own views, as one list a person can read. Pure (`would.vitest.test.ts`). */
import { money, percent } from '../../campaigns/_manager/format'
import type { Part } from './brainWords'

export interface Would { id: string; part: Part; what: string; why: string; now: string; next: string; /** It asked already: the question waits on Suggestions. */ asked: boolean }
/** One view: its lines, and how many the Brain holds back itself (a limit, a lock, too little data). */
export interface WouldList { lines: Would[]; held: number }
const NONE: WouldList = { lines: [], held: 0 }

interface MoneyView { plan?: { campaigns?: Array<{ campaignId: string; name: string; action: string; money?: { todayCents?: number | null; stepCents?: number | null; targetCents?: number | null; acosPct?: number | null; usagePct?: number | null } }>; portfolioCap?: { portfolios?: Array<{ portfolioId: string; name: string | null; action: string; money?: { capCents?: number | null; todayCapCents?: number | null } }> } } }
export function wouldMoney(v: MoneyView, currency: string): WouldList {
  const all = v.plan?.campaigns ?? [], moves = all.filter((c) => c.action === 'raise' || c.action === 'lower'), sum = (c: number | null | undefined) => (c === undefined ? 'Hidden' : c === null ? '–' : money(c, currency))
  return {
    held: 0,
    lines: [...moves.map((c): Would => ({
      id: `m:${c.campaignId}`, part: 'budgets', what: `${c.action === 'raise' ? 'Give' : 'Take'} “${c.name}” ${c.action === 'raise' ? 'more money' : 'some money'}`, now: sum(c.money?.todayCents), next: `${sum(c.money?.stepCents)} a day`, asked: false,
      why: [c.money?.usagePct != null ? `it uses ${percent(c.money.usagePct, 0)} of its budget` : null, c.money?.acosPct != null ? `ACoS ${percent(c.money.acosPct, 0)}` : null].filter(Boolean).join(', ') || (c.action === 'raise' ? 'It sells well and runs out of budget' : 'It costs more than it brings'),
    })), ...(v.plan?.portfolioCap?.portfolios ?? []).filter((p) => p.action === 'set' || p.action === 'raise' || p.action === 'lower').map((p): Would => ({ id: `p:${p.portfolioId}`, part: 'portfolioCap', what: `Month limit of the portfolio${p.name ? ` “${p.name}”` : ''}`, why: 'A last stop at Amazon, over the money of the month', now: sum(p.money?.todayCapCents), next: sum(p.money?.capCents), asked: false }))],
  }
}
interface NegativesView { adds?: Array<{ status: string; heldBy: string | null; negative: { text: string; match: string; campaignId: string; adGroupId: string | null }; evidence?: { clicks?: number; orders?: number; windowDays?: number } }>; revives?: Array<{ status: string; heldBy: string | null; negative: { text: string; campaignId: string; adGroupId: string | null } }> }
const numbers = (e: { clicks?: number | null; orders?: number | null; windowDays?: number | null } | undefined, else_: string): string => (e?.clicks == null ? else_ : `${e.clicks} clicks, ${e.orders ? `${e.orders} ${e.orders === 1 ? 'order' : 'orders'}` : 'no order'}${e.windowDays ? ` in ${e.windowDays} days` : ''}`)
/** One word in several places is one line: a person decides about the word. */
export function wouldNegatives(v: NegativesView): WouldList {
  const open = (x: { status: string; heldBy: string | null }) => !x.heldBy && ['SHADOW', 'PLANNED', 'PROPOSED'].includes(x.status), adds = (v.adds ?? []).filter(open), by = new Map<string, typeof adds>()
  for (const a of adds) by.set(a.negative.text, [...(by.get(a.negative.text) ?? []), a])
  return {
    held: (v.adds ?? []).filter((a) => a.heldBy).length,
    lines: [...[...by].map(([text, list]): Would => ({ id: `n:${text}`, part: 'negatives', what: `Block “${text}”`, why: numbers(list[0]!.evidence, 'It costs, or another campaign has this word'), now: 'Runs', next: list.length > 1 ? `Blocked in ${list.length} places` : 'Blocked', asked: list.some((x) => x.status === 'PROPOSED') })),
      ...(v.revives ?? []).filter(open).map((r): Would => ({ id: `r:${r.negative.text}:${r.negative.adGroupId ?? r.negative.campaignId}`, part: 'negatives', what: `Open “${r.negative.text}” again`, why: 'It sold where it is blocked, or it is your own word', now: 'Blocked', next: 'Runs', asked: r.status === 'PROPOSED' }))],
  }
}
interface HarvestView { harvests?: Array<{ term: string; status: string; heldBy: string | null; destination?: { kind?: string }; evidence?: { clicks?: number | null; orders?: number | null; windowDays?: number | null }; money?: { bidCents?: number | null } }> }
export function wouldHarvest(v: HarvestView, currency: string): WouldList {
  const all = v.harvests ?? [], open = all.filter((h) => !h.heldBy && ['SHADOW', 'PROPOSED', 'CAMPAIGN_PROPOSED'].includes(h.status))
  return { held: all.filter((h) => h.status === 'HELD' || (h.heldBy && h.status === 'SHADOW')).length, lines: open.map((h) => ({ id: `h:${h.term}`, part: 'harvest', what: `Make “${h.term}” a keyword${h.destination?.kind === 'NEW_CAMPAIGN' ? ', in a new campaign' : ''}`, why: numbers(h.evidence, 'It sold as a search'), now: 'None', next: h.money === undefined ? 'Exact' : h.money.bidCents == null ? 'Exact' : `${money(h.money.bidCents, currency)}, exact`, asked: h.status !== 'SHADOW' })) }
}
interface StateView { campaigns?: Array<{ campaignId: string; name: string; action: string; cause: string; hold?: string | null; outcome?: string }> }
const CAUSE: Readonly<Record<string, string>> = { stock: 'Nothing is in stock', dead: 'Nobody has seen it for weeks', monthly_cap: 'The money of the month is used', playbook: 'Your plan for this product says stop', declared: 'You asked for a long stop', none: 'The reason of its stop is over' }
export function wouldState(v: StateView): WouldList {
  const all = v.campaigns ?? [], moves = all.filter((c) => c.action === 'pause' || c.action === 'resume')
  return { held: moves.filter((c) => c.hold).length, lines: moves.filter((c) => !c.hold).map((c) => ({ id: `s:${c.campaignId}`, part: 'state', what: `${c.action === 'pause' ? 'Pause' : 'Start'} “${c.name}”${c.action === 'pause' ? '' : ' again'}`, why: CAUSE[c.cause] ?? 'Its stop will be a long one', now: c.action === 'pause' ? 'On' : 'Paused', next: c.action === 'pause' ? 'Paused' : 'On', asked: c.outcome === 'waiting' })) }
}
interface HoursView { status?: string; painted?: { held: string | null; changes: unknown[]; moreChanges?: number } | null }
export function wouldHours(v: HoursView): WouldList {
  const p = v.painted, n = p ? p.changes.length + (p.moreChanges ?? 0) : 0
  return !p || !n ? NONE : p.held ? { lines: [], held: 1 } : { held: 0, lines: [{ id: 'hours', part: 'hours', what: `Paint ${n} ${n === 1 ? 'hour' : 'hours'} of the week again`, why: 'Your buyers come at other hours now', now: 'Your plan of today', next: 'A new plan, for your yes', asked: v.status === 'PROPOSED' }] }
}
interface StructureView { decidedNow?: Array<{ kind: string; key: string; term?: string; does: string }> }
export function wouldStructure(v: StructureView): WouldList {
  const all = v.decidedNow ?? [], held = (d: { does: string }) => d.does === 'held'
  return { held: all.filter(held).length, lines: all.filter((d) => !held(d)).map((d) => ({ id: `b:${d.key}`, part: 'structure', ...(d.kind === 'SKC' ? { what: `Give “${d.term ?? 'one word'}” a campaign of its own`, why: 'It brings many of the orders of this product', now: 'With other words', next: 'Its own campaign' } : d.kind === 'SPLIT' ? { what: 'Split a campaign that several products share', why: 'Then each product has its own budget and goal', now: 'Shared', next: 'One for each' } : { what: 'Put the campaigns of this product into one portfolio', why: 'Then one month limit holds all of them', now: 'Several', next: 'One' }), asked: d.does === 'asks a person' })) }
}
/** Questions first, then by part in the order of the page. */
export const joined = (lists: readonly WouldList[]): WouldList => ({ lines: lists.flatMap((l) => l.lines).sort((a, b) => Number(b.asked) - Number(a.asked)), held: lists.reduce((n, l) => n + l.held, 0) })

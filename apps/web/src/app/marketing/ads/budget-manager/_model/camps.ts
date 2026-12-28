/**
 * The campaigns of the Budget Manager: one line of the Ad Manager's list with what the page of the budgets knows beside it
 * (start value, what its product earns up to), what a person changed on it, and the steps that send it. The steps are the Ad
 * Manager's own (`campaigns/_manager/changes.ts`), so a budget changed here goes the same way, with the same gate, the same
 * question about one's own limits, the same Stop and the same way back. Pure.
 */
import type { AdsManagerAnswer, AdsManagerCampaignLine, AdsManagerGroupLine } from '@nexus/shared/ads-manager'
import type { ReviewChange } from '@/design-system/patterns'
import { budgetPast, heldWhy, isTest, planOf, shopHeldWhy, type Step } from '../../campaigns/_manager/changes'
import { budgetFault, euro } from '../../_parts/money/format'
import type { AdsTaxPair } from '@nexus/shared/ads-places'

// ── a line ─────────────────────────────────────────────────────────────────────

/** What `GET money-pages/budgets` says of a campaign, as far as it is not in the list of the Ad Manager. */
export interface BoardCampaign { id: string; startCents: number | null; limitAcosPct: number | null; limitAcosTax?: AdsTaxPair; outNow: boolean }
export interface Camp {
  id: string
  line: AdsManagerCampaignLine
  budget: number
  /** undefined: not read yet, or the channel has no such thing. */
  start: number | null | undefined
  low: number | null
  high: number | null
  /** Percent of the day's budget, and of which day. */
  used: { pct: number; day: 'today' | 'yesterday' } | null
  /** All of it is gone now. */
  empty: boolean
  /** Up to this ACoS its product earns; null: nobody knows its cost. */
  earnsTo: number | null
  /** The same with the tax in the price and without it. */
  earnsToTax?: AdsTaxPair
  who: WhoSets
  locked: boolean
  /** Nexus may change the budget by itself. */
  may: boolean
  /** Why a person cannot change it here. */
  held: string | null
  /** Its bids are held very low now. */
  sleeps: { since: string; by: string } | null
}
export interface WhoSets { word: string; name: string | null }
/** Who sets the budget now, in one word, and the name of the rule or schedule. */
export function whoSets(l: AdsManagerCampaignLine): WhoSets {
  if (heldWhy(l)) return { word: 'Only read', name: null }
  const s = l.auto?.budgetSetBy
  switch (s?.kind) {
    case 'rule': return { word: 'Rule', name: s.name }
    case 'plan': return { word: 'Schedule', name: s.name }
    case 'brain': return { word: 'Brain', name: s.name }
    case 'engine': return { word: /pool|shared/i.test(s.name ?? '') ? 'Shared money' : /manager|month|pace|pacing/i.test(s.name ?? '') ? 'Budget Manager' : s.name ?? 'Nexus', name: null }
    case 'person': return { word: 'You', name: null }
    case 'shop': return { word: 'The shop', name: null }
    default: return { word: 'Nobody', name: null }
  }
}
export const WHOS = ['Brain', 'Schedule', 'Budget Manager', 'Shared money', 'Rule', 'You', 'Nobody', 'Only read'] as const

/** Only campaigns with a day budget: a General campaign of eBay pays a rate and has none. */
export function campsOf(answer: Pick<AdsManagerAnswer<AdsManagerCampaignLine>, 'lines'>, board: ReadonlyMap<string, BoardCampaign> | null): Camp[] {
  return answer.lines.flatMap((l): Camp[] => {
    const s = l.settings, b = board?.get(l.id)
    if (s?.budgetCents == null) return []
    const amazon = l.channel === 'AMAZON', locked = !!l.auto?.locks.includes('budget') || !!l.auto?.ebay?.protected, low = l.low && !l.low.goingBack ? l.low : null
    return [{
      id: l.key, line: l, budget: s.budgetCents, start: amazon ? (board ? b?.startCents ?? null : undefined) : undefined, low: s.minBudgetCents ?? null, high: s.maxBudgetCents ?? null,
      used: l.delivery?.budgetUsed ? { pct: l.delivery.budgetUsed.pct, day: l.delivery.budgetUsed.day } : null, empty: b?.outNow ?? l.delivery?.shop === 'budget_used_up', earnsTo: b?.limitAcosPct ?? null, earnsToTax: b?.limitAcosTax,
      who: whoSets(l), locked, may: (l.access.mayWrite === 'yes' || isTest(l)) && !locked, held: shopHeldWhy(l), sleeps: low ? { since: low.since, by: low.by.name ?? ({ person: 'you', plan: 'an hourly plan', brain: 'the Brain', rule: 'a rule' } as Record<string, string>)[low.by.kind] ?? 'Nexus' } : null,
    }]
  })
}
/** Does it lose money? null: nobody knows, because the cost of its product is missing or it sold nothing. */
export const loses = (c: Camp): boolean | null => { const a = c.line.numbers.acos; return c.earnsTo == null ? null : a == null ? ((c.line.numbers.spendCents ?? 0) > 0 ? true : null) : a > c.earnsTo }

// ── what a person changed ───────────────────────────────────────────────────────────

export type CampField = 'budget' | 'start' | 'low' | 'high' | 'may'
export type CampDraft = Readonly<Record<string, number | boolean | null>>
export const campKey = (id: string, f: CampField): string => `${id}|${f}`
export const partsOfKey = (key: string): [string, CampField] => { const i = key.lastIndexOf('|'); return [key.slice(0, i), key.slice(i + 1) as CampField] }
const stored = (c: Camp, f: CampField): number | boolean | null => (f === 'budget' ? c.budget : f === 'start' ? c.start ?? null : f === 'low' ? c.low : f === 'high' ? c.high : c.may)
export const valueOf = <T extends number | boolean | null>(c: Camp, f: CampField, d: CampDraft): T => (campKey(c.id, f) in d ? d[campKey(c.id, f)] : stored(c, f)) as T
export function changed(d: CampDraft, c: Camp, f: CampField, v: number | boolean | null): CampDraft {
  const { [campKey(c.id, f)]: _was, ...rest } = d
  return Object.is(stored(c, f), v) ? rest : { ...rest, [campKey(c.id, f)]: v }
}
/** What is wrong with a number that was typed, in one sentence. A stored number is not judged. */
export function faultOf(c: Camp, f: CampField, d: CampDraft): string | null {
  if (f === 'may' || !(campKey(c.id, f) in d)) return null
  const v = valueOf<number | null>(c, f, d)
  if (f === 'budget') return budgetFault(v)
  if (v == null) return null
  const bad = budgetFault(v), lo = valueOf<number | null>(c, 'low', d), hi = valueOf<number | null>(c, 'high', d)
  return bad ?? (f !== 'start' && lo != null && hi != null && lo > hi ? 'The lowest is over the highest' : null)
}
export function faultsOf(camps: readonly Camp[], d: CampDraft): Array<{ camp: Camp; words: string }> {
  return Object.keys(d).flatMap((k) => { const [id, f] = partsOfKey(k), camp = camps.find((c) => c.id === id), words = camp && faultOf(camp, f, d); return camp && words ? [{ camp, words }] : [] })
}

/** The locks have an address of their own: the one of the limits drops them in silence and says "ok". */
const pins = (c: Camp, pinBudget: boolean) => ({ method: 'PATCH' as const, path: `/api/advertising/campaigns/${encodeURIComponent(c.line.id)}/pins`, body: { pinBudget } })
const guard = (c: Camp, body: Record<string, unknown>) => ({ method: 'PATCH' as const, path: `/api/advertising/campaigns/${encodeURIComponent(c.line.id)}/guardrails`, body })
const say = (c: Camp, cents: number | null) => (cents == null ? 'None' : euro(cents, c.line.currency))
export function startStep(c: Camp, cents: number | null): Step {
  return { id: `start:${c.id}`, kind: 'limits', line: c.line, what: 'Start value', now: say(c, c.start ?? null), next: say(c, cents), note: 'Only in Nexus. Rules count their % from here', to: 'nexus', req: guard(c, { budgetBaselineCents: cents }), back: guard(c, { budgetBaselineCents: c.start ?? null }) }
}
/** Nexus may change the budget, or not: the lock of the budget. A campaign that is closed for Nexus altogether is opened first. */
export function maySteps(c: Camp, on: boolean): Step[] {
  if (c.line.channel === 'EBAY') { const p = planOf(c.line, 'may', { may: { on, lowFirst: false } }); return p.state === 'change' ? [{ ...p.step, what: 'Nexus may' }] : [] }
  const lock = (locked: boolean): Step => ({ id: `lock:${c.id}`, kind: 'limits', line: c.line, what: 'Nexus may change the budget', now: locked ? 'Yes' : 'No', next: locked ? 'No' : 'Yes', note: locked ? 'You still can' : undefined, to: 'nexus', req: pins(c, locked), back: pins(c, !locked) })
  if (!on) return c.locked ? [] : [lock(true)]
  const open = c.line.access.mayWrite === 'only_you' ? planOf(c.line, 'may', { may: { on: true, lowFirst: false } }) : null
  return [...(open?.state === 'change' ? [{ ...open.step, what: 'Nexus may write', note: 'Rules and helpers can change it then' }] : []), ...(c.locked ? [lock(false)] : [])]
}
/** The steps of a draft, campaign by campaign; one step for the lowest and highest together. */
export function stepsOf(camps: readonly Camp[], d: CampDraft): Step[] {
  return camps.flatMap((c) => {
    const has = (f: CampField) => campKey(c.id, f) in d, out: Step[] = [], unit = 100
    if (has('budget')) { const p = planOf(c.line, 'budget', { budget: { mode: 'set', value: valueOf<number>(c, 'budget', d) / unit } }); if (p.state === 'change') out.push(withNewLimits(c, d, p.step)) }
    if (has('start')) out.push(startStep(c, valueOf<number | null>(c, 'start', d)))
    if (has('low') || has('high')) { const lo = valueOf<number | null>(c, 'low', d), hi = valueOf<number | null>(c, 'high', d), p = planOf(c.line, 'limits', { limits: { min: lo == null ? null : lo / unit, max: hi == null ? null : hi / unit } }); if (p.state === 'change') out.push({ ...p.step, what: 'Lowest and highest', note: 'Only in Nexus' }) }
    if (has('may')) out.push(...maySteps(c, valueOf<boolean>(c, 'may', d)))
    return out
  })
}
/** The question about one's own limits is asked against the limits that are saved together with the budget. */
function withNewLimits(c: Camp, d: CampDraft, s: Step): Step {
  const l = { ...c.line, settings: c.line.settings && { ...c.line.settings, minBudgetCents: valueOf<number | null>(c, 'low', d), maxBudgetCents: valueOf<number | null>(c, 'high', d) } }, { past: _past, ...rest } = s, past = budgetPast(l, valueOf<number>(c, 'budget', d))
  const same = l.settings?.minBudgetCents === c.low && l.settings?.maxBudgetCents === c.high
  // New limits must be there before the budget is asked for, else the old ones refuse it.
  return { ...rest, ...(past ? { past } : {}), ...(same ? {} : { after: `limits:${c.line.key}` }) }
}
export const reviewSteps = (steps: readonly Step[]): ReviewChange[] => steps.map((s) => ({ id: s.id, where: s.line.name, what: s.what ?? WHAT[s.kind] ?? 'Setting', now: s.now, next: s.next, note: s.past ?? (s.to === 'nexus' ? s.note ?? 'Only in Nexus' : s.note) }))
export const WHAT: Readonly<Record<string, string>> = { budget: 'Budget a day', onoff: 'Runs', acos: 'Goal ACoS', limits: 'Lowest and highest', places: 'Places', type: 'Bidding type', may: 'Nexus may write', bid: 'Bid', run: 'Status' }

// ── sums ───────────────────────────────────────────────────────────────────────

/** The day budgets of the campaigns that are on, one amount for each currency. */
export function daySums(camps: readonly Camp[], of: (c: Camp) => number | null = (c) => c.budget): Array<{ currency: string; cents: number }> {
  const out = new Map<string, number>()
  for (const c of camps) { const v = of(c); if (c.line.status !== 'paused' && c.line.currency && v != null) out.set(c.line.currency, (out.get(c.line.currency) ?? 0) + v) }
  return [...out].map(([currency, cents]) => ({ currency, cents })).sort((a, b) => b.cents - a.cents)
}
/** A name without the words that its group says already. */
export const shortName = (name: string, group: string): string => { const parts = name.split(/\s*\|\s*/), left = parts.filter((p) => p && !group.toLowerCase().includes(p.toLowerCase())); return (left.length ? left : parts).join(' · ') }

// ── the map ────────────────────────────────────────────────────────────────────

export interface Rect { x: number; y: number; w: number; h: number }
/** Squarified treemap (Bruls, Huizing, van Wijk): tiles as square as they can be, so that a name fits. */
export function tiles(values: readonly number[], box: Rect): Rect[] {
  const sum = values.reduce((a, b) => a + b, 0), out: Rect[] = []
  if (!(sum > 0) || box.w <= 0 || box.h <= 0) return values.map(() => ({ x: box.x, y: box.y, w: 0, h: 0 }))
  const area = values.map((v) => (v * box.w * box.h) / sum); let { x, y, w, h } = box, i = 0
  const worst = (row: number[], side: number) => { const s = row.reduce((a, b) => a + b, 0); return Math.max(...row.map((a) => (a > 0 ? Math.max((side * side * a) / (s * s), (s * s) / (side * side * a)) : 0))) }
  while (i < area.length) {
    const side = Math.min(w, h), row = [area[i]!]; let j = i + 1
    while (j < area.length && worst([...row, area[j]!], side) <= worst(row, side)) row.push(area[j++]!)
    const s = row.reduce((a, b) => a + b, 0), thick = side > 0 ? s / side : 0; let o = 0
    for (const a of row) { const len = thick > 0 ? a / thick : 0; out.push(w >= h ? { x, y: y + o, w: thick, h: len } : { x: x + o, y, w: len, h: thick }); o += len }
    if (w >= h) { x += thick; w -= thick } else { y += thick; h -= thick }
    i = j
  }
  return out
}
/** Ad groups as tiles of the same map: each stands with its own money, and earns or loses by what the product of its campaign earns. */
export function groupTiles(groups: readonly AdsManagerGroupLine[], camps: readonly Camp[]): Camp[] {
  const by = new Map(camps.map((c) => [`${c.line.channel}:${c.line.id}`, c]))
  return groups.flatMap((g): Camp[] => { const c = by.get(`${g.channel}:${g.campaign.id}`); return c ? [{ ...c, id: g.key, budget: 0, empty: false, sleeps: g.status === 'sleeping' ? c.sleeps : null, line: { ...c.line, key: g.key, id: g.id, name: g.name, status: g.status, numbers: g.numbers } }] : [] })
}
/** The size of each tile: what it spent. One that spent nothing gets a small one, so that it can be pressed. */
export function inGroups(list: readonly Camp[]): number[] {
  const spent = list.map((c) => c.line.numbers.spendCents ?? 0), all = spent.reduce((a, b) => a + b, 0) || 1, least = all * Math.min(0.005, 0.3 / Math.max(1, list.length))
  return spent.map((v) => Math.max(v, least))
}
/** 0 earns well · 1 earns · 2 close to break-even · 3 loses · 4 not known */
export const earnBand = (c: Camp): 0 | 1 | 2 | 3 | 4 => { const a = c.line.numbers.acos, l = c.earnsTo; return loses(c) ? 3 : a == null || l == null ? 4 : a > l * 0.85 ? 2 : a > l * 0.55 ? 1 : 0 }
export const EARN = [{ w: 'Earns well', c: 'var(--nds-viz-good)', m: '46%' }, { w: 'Earns', c: 'var(--nds-viz-good)', m: '20%' }, { w: 'Close to break-even', c: 'var(--nds-viz-warn)', m: '34%' }, { w: 'Loses money', c: 'var(--nds-viz-bad)', m: '44%' }, { w: 'Not known', c: 'var(--nds-viz-neutral)', m: '18%' }] as const

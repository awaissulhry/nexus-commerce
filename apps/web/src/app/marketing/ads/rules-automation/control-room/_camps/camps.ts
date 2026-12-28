/**
 * The tab Campaigns of the Control room: how far Nexus may go in each campaign. A row is a line of the Ad Manager with its own bid
 * limit and its locks; every edit is a draft until "Look and save". Pure (`camps.vitest.test.ts`): the steps are those of the Ad Manager.
 *
 *   The order for one campaign: closing it for Nexus first (a brake), then its limits and locks, its rules, its status, and opening it
 *   last, and only when nothing before it was refused.
 */
import { isAlone } from '@nexus/shared/ads-manager'
import type { AdsRoomCampaigns, AdsRoomStep } from '@nexus/shared/ads-room'
import { roomRank } from '@nexus/shared/ads-room'
import type { ReviewChange } from '@/design-system/patterns'
import { money, percent } from '../../../campaigns/_manager/format'
import { heldWhy, isEbay, planOf, shopHeldWhy, type Line, type OnOff, type Req, type Step } from '../../../campaigns/_manager/changes'
import type { Outcome } from '../../../campaigns/_manager/send'

export type Part = 'bids' | 'places' | 'budget'
export const PARTS: ReadonlyArray<{ key: Part; field: 'pinBids' | 'pinPlacement' | 'pinBudget'; name: string; says: string }> = [
  { key: 'bids', field: 'pinBids', name: 'Bids', says: 'No rule, plan, Brain or Claude may raise or change them' }, { key: 'places', field: 'pinPlacement', name: 'Places', says: 'The % for top of search, rest of search, product pages' }, { key: 'budget', field: 'pinBudget', name: 'Budget', says: 'The budget a day' },
]
export type NumField = 'target' | 'lo' | 'hi' | 'bmin' | 'bmax' | 'own'
export interface Camp {
  /** The key of its line. */
  id: string
  line: Line
  ebay: boolean
  may: boolean
  /** Why nothing of it can be changed here; null: it can. */
  held: string | null
  /** This person may not see its bids, budgets and target: they are not told, which is not "None". */
  hidden: boolean
  /** Percent; cents; cents; cents; cents; times the usual price of a click. Null: none. */
  target: number | null; lo: number | null; hi: number | null; bmin: number | null; bmax: number | null; own: number | null
  locks: Readonly<Record<Part, boolean>>
  lock: { by: string | null; at: string | null; note: string | null } | null
  /** Who works there by itself, by name, each once. */
  helpers: readonly string[]
  /** The ids of its budget rules; null: not read yet. */
  rules: readonly string[] | null
  low: { since: string; by: string } | null
}
export interface Edit { may?: boolean; target?: number | null; lo?: number | null; hi?: number | null; bmin?: number | null; bmax?: number | null; own?: number | null; locks?: Partial<Record<Part, boolean>>; note?: string; rules?: Record<string, boolean>; status?: OnOff }
export type CampDraft = Readonly<Record<string, Edit>>

const BY: Readonly<Record<string, string>> = { plan: 'an hourly plan', brain: 'the Brain', rule: 'a rule', person: 'you', engine: 'Nexus', shop: 'the shop' }
/** The rules, the plan, the Brain and the engines that are set up to write here. A person and the shop are no helpers. */
export function helpersOf(l: Pick<Line, 'auto' | 'setBy'>): string[] {
  const out = new Map<string, string>()
  for (const r of l.auto?.rules ?? []) out.set(`rule:${r.id}`, r.name)
  for (const s of [l.setBy, l.auto?.budgetSetBy]) for (const w of s ? [s, ...s.also] : []) if (w.kind !== 'person' && w.kind !== 'shop' && w.kind !== 'nobody') { const key = w.id ? `${w.kind}:${w.id}` : `${w.kind}:${w.name ?? ''}`; if (!out.has(key)) out.set(key, w.name ?? { plan: 'Hourly plan', brain: 'Brain', rule: 'Rule', engine: 'Nexus' }[w.kind]) }
  return [...out.values()]
}
export function campsOf(lines: readonly Line[], room: AdsRoomCampaigns | null, rulesOf: ((id: string) => readonly string[]) | null): Camp[] {
  return lines.map((l) => {
    const s = l.settings, ebay = isEbay(l), locked = l.auto?.locks ?? []
    return {
      id: l.key, line: l, ebay, may: l.access.mayWrite === 'yes', held: heldWhy(l), hidden: !!s && s.minBidCents === undefined && s.targetAcosPct === undefined, target: s?.targetAcosPct ?? null, lo: s?.minBidCents ?? null, hi: s?.maxBidCents ?? null, bmin: s?.minBudgetCents ?? null, bmax: s?.maxBudgetCents ?? null, own: ebay ? null : room?.own[l.id] ?? null,
      locks: { bids: locked.includes('bids'), places: locked.includes('places'), budget: locked.includes('budget') }, lock: room?.locks[l.id] ?? null, helpers: helpersOf(l), rules: ebay ? [] : rulesOf ? rulesOf(l.id) : null,
      low: l.low && !l.low.goingBack ? { since: l.low.since, by: l.low.by.name ?? BY[l.low.by.kind] ?? 'Nexus' } : null,
    }
  })
}
export const lockWords = (l: Readonly<Record<Part, boolean>>): string => PARTS.filter((p) => l[p.key]).map((p) => p.name).join(', ')

// ── the draft ────────────────────────────────────────────────────────────────────────────────────────

const FIELDS = ['may', 'target', 'lo', 'hi', 'bmin', 'bmax', 'own'] as const
/** What a campaign has at all: eBay has no target, no limits and no locks here. */
export const canHave = (c: Pick<Camp, 'ebay'>, k: keyof Edit): boolean => !c.ebay || k === 'may' || k === 'status'
/** What is the same as now leaves the draft; a campaign without a change is not in it. */
export function edit(d: CampDraft, c: Camp, e: Edit): CampDraft {
  if (c.held) return d
  const was = d[c.id] ?? {}, m: Edit = { ...was, ...e, ...(was.locks || e.locks ? { locks: { ...was.locks, ...e.locks } } : {}), ...(was.rules || e.rules ? { rules: { ...was.rules, ...e.rules } } : {}) }, out: Edit = {}
  for (const k of FIELDS) if (m[k] !== undefined && canHave(c, k) && !Object.is(m[k], c[k])) Object.assign(out, { [k]: m[k] })
  const locks = canHave(c, 'locks') ? Object.fromEntries(Object.entries(m.locks ?? {}).filter(([k, on]) => c.locks[k as Part] !== on)) : {}, rules = c.rules && canHave(c, 'rules') ? Object.fromEntries(Object.entries(m.rules ?? {}).filter(([id, on]) => c.rules!.includes(id) !== on)) : {}
  if (Object.keys(locks).length) out.locks = locks
  if (Object.keys(rules).length) out.rules = rules
  if (m.note !== undefined && canHave(c, 'locks') && m.note.trim() !== (c.lock?.note ?? '') && (out.locks || lockWords(c.locks))) out.note = m.note.trim()
  if (m.status && !(m.status === 'on' && c.line.status === 'on') && !(m.status === 'sleep' && c.line.status === 'sleeping') && !(m.status === 'pause' && c.line.status === 'paused')) out.status = m.status
  const { [c.id]: _gone, ...rest } = d
  return Object.keys(out).length ? { ...rest, [c.id]: out } : rest
}
export const editMany = (d: CampDraft, list: readonly Camp[], e: Edit): CampDraft => list.reduce((x, c) => edit(x, c, e), d)
export const valueOf = (c: Camp, k: NumField, d: CampDraft): number | null => { const v = d[c.id]?.[k]; return v === undefined ? c[k] : v }
export const mayOf = (c: Camp, d: CampDraft): boolean => d[c.id]?.may ?? c.may
export const locksOf = (c: Camp, d: CampDraft): Readonly<Record<Part, boolean>> => ({ ...c.locks, ...d[c.id]?.locks })
/** After a new reading: what is saved leaves, what was refused stays. A campaign that is not in the list any more keeps nothing. */
export const retidy = (d: CampDraft, list: readonly Camp[]): CampDraft => { const by = new Map(list.map((c) => [c.id, c])); return Object.entries(d).reduce<CampDraft>((x, [id, e]) => { const c = by.get(id); return c ? edit(x, c, e) : x }, {}) }

const OVER = 'The lowest is over the highest'
/** What is wrong with a number a person typed; null: nothing. A stored number is not judged. */
export function faultOf(c: Camp, k: NumField, d: CampDraft): string | null {
  const e = d[c.id]
  if (!e || e[k] === undefined) return null
  const v = valueOf(c, k, d)
  if (v === null) return null
  if (Number.isNaN(v)) return 'Type a number'
  if (k === 'target') return v < 1 || v > 300 ? 'From 1% to 300%' : null
  if (k === 'own') return v < 1 || v > 10 ? 'From 1 to 10 times' : null
  if (v < 2) return `At least ${money(2, c.line.currency)}`
  const [lo, hi] = k === 'lo' || k === 'hi' ? [valueOf(c, 'lo', d), valueOf(c, 'hi', d)] : [valueOf(c, 'bmin', d), valueOf(c, 'bmax', d)]
  return lo !== null && hi !== null && lo > hi ? OVER : null
}
export const faultsIn = (list: readonly Camp[], d: CampDraft): Array<{ name: string; words: string }> => list.flatMap((c) => (d[c.id] ? (['target', 'lo', 'hi', 'bmin', 'bmax', 'own'] as const).flatMap((k) => { const words = faultOf(c, k, d); return words ? [{ name: c.line.name, words }] : [] }).slice(0, 1) : []))

// ── what is sent ─────────────────────────────────────────────────────────────────────────────────────

export interface CampStep extends Step { camp: string; /** More may happen after it. */ raise?: true; /** Sent last, and only when nothing else of this campaign was refused. */ last?: true; /** It closes the campaign for Nexus: it goes back last. */ shuts?: true }
const patch = (c: Camp, path: string, body: Record<string, unknown>): Req => ({ method: 'PATCH', path: `/api/advertising/campaigns/${encodeURIComponent(c.line.id)}/${path}`, body })
const looser = (was: number | null, next: number | null, up: boolean): boolean => (next === null ? was !== null : was !== null && (up ? next > was : next < was))
const STATUS_NOTE: Partial<Record<OnOff, string>> = { sleep: 'The old bids are kept', pause: 'After a start they learn again for some days', archive: 'For good: Amazon cannot bring it back' }

export function stepsOf(list: readonly Camp[], d: CampDraft, rules: ReadonlyMap<string, { name: string; level: string }>): CampStep[] {
  return list.flatMap((c) => {
    const e = d[c.id]; if (!e) return []
    const l = c.line, out: CampStep[] = [], cents = (v: number | null) => (v === null ? 'None' : money(v, l.currency)), own = (v: number | null) => (v === null ? 'Off' : `${v} ×`)
    const nexus = (id: string, what: string, now: string, next: string, req: Req, back: Req, more: Partial<CampStep> = {}) => out.push({ id: `${id}:${c.id}`, kind: 'limits', camp: c.id, line: l, what, now, next, to: 'nexus', req, back, ...more })
    const plan = (p: ReturnType<typeof planOf>, what: string, more: Partial<CampStep> = {}) => { if (p.state === 'change') { if (p.first) out.push({ ...p.first, camp: c.id, what: 'Low bids' }); out.push({ ...p.step, camp: c.id, what, ...more }) } }
    if (e.may === false) plan(planOf(l, 'may', { may: { on: false, lowFirst: true } }), 'Nexus may change it', { shuts: true, ...(c.low ? { note: 'The old bids come back first' } : {}) })
    if (e.target !== undefined) plan(planOf(l, 'acos', { acos: e.target }), 'Target ACoS', looser(c.target, e.target, true) ? { raise: true } : {})
    const range = (k: 'bids' | 'budgets', a: 'lo' | 'bmin', b: 'hi' | 'bmax', fields: readonly [string, string]) => {
      const words = { lo: 'Lowest bid', hi: 'Highest bid', bmin: 'Lowest budget', bmax: 'Highest budget' }
      for (const [f, field, up] of [[a, fields[0], false], [b, fields[1], true]] as const) { const next = e[f]; if (next !== undefined) nexus(`${k}-${f}`, words[f], cents(c[f]), cents(next), patch(c, 'guardrails', { [field]: next }), patch(c, 'guardrails', { [field]: c[f] }), looser(c[f], next, up) ? { raise: true } : {}) }
    }
    range('bids', 'lo', 'hi', ['minBidCents', 'maxBidCents']); range('budgets', 'bmin', 'bmax', ['minBudgetCents', 'maxBudgetCents'])
    const ownBody = (v: number | null) => (v === null ? { enabled: false } : { enabled: true, multiple: v })
    if (e.own !== undefined) nexus('own', 'Limit for your own bids', own(c.own), own(e.own), patch(c, 'cpc-ceiling', ownBody(e.own)), patch(c, 'cpc-ceiling', ownBody(c.own)), { note: 'For you and Claude, not for the helpers', ...(looser(c.own, e.own, true) ? { raise: true } : {}) })
    if (e.locks || e.note !== undefined) {
      const parts = PARTS.filter((p) => e.locks?.[p.key] !== undefined), body = (of: (p: Part) => boolean, note: string | null) => ({ ...Object.fromEntries(parts.map((p) => [p.field, of(p.key)])), ...(e.note !== undefined ? { pinNote: note || null } : {}) }), next = { ...c.locks, ...e.locks }
      nexus('locks', parts.length ? 'Locked parts' : 'Note of the lock', parts.length ? lockWords(c.locks) || 'Nothing' : c.lock?.note || 'None', parts.length ? lockWords(next) || 'Nothing' : e.note || 'None', patch(c, 'pins', body((p) => next[p], e.note ?? null)), patch(c, 'pins', body((p) => c.locks[p], c.lock?.note ?? null)), parts.some((p) => c.locks[p.key]) ? { raise: true } : {})
    }
    if (e.rules && c.rules) {
      const on = Object.keys(e.rules).filter((id) => e.rules![id]), off = Object.keys(e.rules).filter((id) => !e.rules![id]), name = (id: string) => rules.get(id)?.name ?? 'a rule'
      plan(planOf(l, 'rule', { rule: e.rules }, { budgetRules: c.rules }), 'Budget rules', { note: [on.length ? `On: ${on.map(name).join(', ')}` : '', off.length ? `Off: ${off.map(name).join(', ')}` : ''].filter(Boolean).join('. '), ...(on.some((id) => rules.get(id)?.level === 'AUTO') ? { raise: true, last: true } : {}) })
    }
    if (e.status) plan(planOf(l, 'onoff', { onoff: e.status }), 'Status', { ...(e.status === 'on' ? { raise: true, last: true } : {}), ...(STATUS_NOTE[e.status] ? { note: STATUS_NOTE[e.status] } : {}) })
    if (e.may === true) plan(planOf(l, 'may', { may: { on: true, lowFirst: false } }), 'Nexus may change it', { raise: true, last: true })
    return out
  })
}
export const linesOf = (steps: readonly CampStep[]): ReviewChange[] => steps.map((s) => ({ id: s.id, where: s.line.name, what: s.what, now: s.now, next: s.next, ...(s.past ?? s.note ? { note: s.past ?? s.note } : {}), ...(s.raise ? { raise: true } : {}) }))
const bad = (o: Outcome): boolean => o.state !== 'on_its_way' && o.state !== 'saved' && o.state !== 'nothing'
/** What lets more happen in a campaign (Nexus, a rule on Auto, a start) waits for the rest of it: when a limit was refused, it is not sent until a person looks again. */
export async function sendCamps(steps: readonly CampStep[], send: (s: readonly CampStep[]) => Promise<Outcome[]>): Promise<Outcome[]> {
  const first = await send(steps.filter((s) => !s.last)), refused = new Set(first.filter(bad).map((o) => (o.step as CampStep).camp)), last = steps.filter((s) => s.last)
  const then = await send(last.filter((s) => !refused.has(s.camp))), left = last.filter((s) => refused.has(s.camp)).map((step): Outcome => ({ step, state: 'refused', why: 'Not sent: another change of this campaign has to be saved first' }))
  const by = new Map([...first, ...then, ...left].map((o) => [o.step.id, o]))
  return steps.flatMap((s) => by.get(s.id) ?? [])
}
/** The way back, the other way round: what let more happen goes first, then the limits, and what closed a campaign for Nexus last. Each one only when the one before it is back. */
export async function backCamps(out: readonly Outcome[], take: (o: readonly Outcome[]) => Promise<Outcome[]>): Promise<Outcome[]> {
  const by = new Map(out.map((o) => [o.step.id, o])), stuck = new Set<string>(), step = (o: Outcome) => o.step as CampStep, there = (o: Outcome) => o.state === 'on_its_way' || o.state === 'saved'
  const go = async (list: readonly Outcome[]) => {
    const held = list.filter((o) => stuck.has(step(o).camp)), went = list.filter((o) => !stuck.has(step(o).camp))
    for (const o of held) by.set(o.step.id, { ...o, state: 'refused', why: 'Not put back: another change of this campaign has to go back first' })
    for (const o of went.length ? await take(went) : []) { by.set(o.step.id, o.state === 'back' ? o : { ...o, state: 'refused', why: o.why ?? 'It did not go back' }); if (o.state !== 'back') stuck.add(step(o).camp) }
  }
  // Nobody knows if a line without an answer stands there: it is asked to go back too.
  await go(out.filter((o) => step(o).last && (there(o) || o.state === 'failed')).map((o) => (o.state === 'failed' ? { ...o, state: 'saved' as const } : o)))
  await go(out.filter((o) => !step(o).last && !step(o).shuts && there(o)))
  await go(out.filter((o) => step(o).shuts && there(o)))
  return out.map((o) => by.get(o.step.id)!)
}
/** Why a status cannot be changed for these; null: it can. */
export const statusHeld = (list: readonly Camp[]): string | null => { const why = list.map((c) => shopHeldWhy(c.line)); return why.length && why.every(Boolean) ? why[0]! : null }

// ── the filters and the groups ───────────────────────────────────────────────────────────────────────

/** `none`: the number on top of the page and this filter ask the same question (`ALONE`). */
export const GAPS = { none: 'Nobody sets the bids', lo: 'No lowest bid', hi: 'No highest bid', both: 'No bid limit at all', low: 'Bids held low', locked: 'Something locked' } as const
export const ALONE_SAYS = 'No plan, goal, rule or person sets them. A rule that only watches, or asks you first, does not count.'
export type Gap = keyof typeof GAPS
export const hasGap = (c: Camp, g: Gap): boolean => (g === 'none' ? isAlone(c.line) : g === 'low' ? !!c.low : g === 'locked' ? !!lockWords(c.locks) : c.ebay || c.hidden ? false : g === 'lo' ? c.lo === null : g === 'hi' ? c.hi === null : c.lo === null && c.hi === null)
export const mayWord = (c: Camp): 'yes' | 'no' | 'read' => (c.held ? 'read' : c.may ? 'yes' : 'no')

export type GroupBy = 'portfolio' | 'product' | 'market'
export const NO_GROUP = '-'
/** The portfolio of a campaign, by id and name. eBay has none: its campaigns stand together under their own name. */
export const folderOf = (c: Camp): [string, string] => (c.line.portfolio ? [c.line.portfolio.id, c.line.portfolio.name] : c.ebay ? ['ebay', 'eBay campaigns'] : [NO_GROUP, 'No portfolio'])
export interface CampGroup { id: string; name: string; n: number; on: number; may: number; limits: number; shows: number; locked: number; none: number; budgets: Array<{ currency: string; cents: number }> }
/** Every campaign stands in each of its groups: one with two products in both. A product that is not among the first three named is not known here. */
export function groupsOf(list: readonly Camp[], by: GroupBy, marketName: (m: string) => string): CampGroup[] {
  const out = new Map<string, { name: string; camps: Camp[] }>(), put = (id: string, name: string, c: Camp) => { const g = out.get(id); if (g) g.camps.push(c); else out.set(id, { name, camps: [c] }) }
  for (const c of list) {
    if (by === 'portfolio') put(...folderOf(c), c)
    else if (by === 'market') put(`${c.line.channel.toLowerCase()}-${c.line.market ?? NO_GROUP}`, `${c.ebay ? 'eBay' : 'Amazon'} ${c.line.market ? marketName(c.line.market) : 'without a market'}`, c)
    else if (c.line.products.first.length) for (const p of c.line.products.first) put(p.id, p.name, c); else put(NO_GROUP, 'Product not known', c)
  }
  return [...out].map(([id, g]) => {
    const n = (k: (c: Camp) => boolean) => g.camps.filter(k).length, sums = new Map<string, number>()
    for (const c of g.camps) if (c.line.currency && c.line.settings?.budgetCents != null && c.line.status === 'on') sums.set(c.line.currency, (sums.get(c.line.currency) ?? 0) + c.line.settings.budgetCents)
    return { id, name: g.name, n: g.camps.length, on: n((c) => c.line.status === 'on'), may: n((c) => c.may && !c.held), limits: n((c) => c.lo !== null && c.hi !== null), shows: n((c) => c.line.delivery?.shop === 'shows'), locked: n((c) => !!lockWords(c.locks)), none: n((c) => hasGap(c, 'none')), budgets: [...sums].map(([currency, cents]) => ({ currency, cents })) }
  }).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
}
export const inGroup = (c: Camp, by: GroupBy, id: string): boolean => (by === 'portfolio' ? folderOf(c)[0] === id : by === 'market' ? `${c.line.channel.toLowerCase()}-${c.line.market ?? NO_GROUP}` === id : id === NO_GROUP ? !c.line.products.first.length : c.line.products.first.some((p) => p.id === id))
export const targetWords = (v: number | null): string => (v === null ? 'None' : percent(v, Number.isInteger(v) ? 0 : 1))

const SAID: Readonly<Record<NumField, string>> = { target: 'target ACoS', lo: 'lowest bid', hi: 'highest bid', bmin: 'lowest budget', bmax: 'highest budget', own: 'limit for your own bids' }
/** What somebody else changed under the draft since this page read it: said before it is written over. */
export function movedOf(before: readonly Camp[], now: readonly Camp[], d: CampDraft): string[] {
  const by = new Map(now.map((c) => [c.id, c]))
  return before.flatMap((c) => {
    const e = d[c.id]; if (!e) return []
    const x = by.get(c.id), name = c.line.name; if (!x) return [`${name} is not in this list any more`]
    const say = (k: NumField, v: number | null) => (v === null ? 'none' : k === 'target' ? targetWords(v) : k === 'own' ? `${v} ×` : money(v, c.line.currency))
    return [
      ...(e.may !== undefined && x.may !== c.may ? [`${name}: “Nexus may change it” is ${x.may ? 'Yes' : 'No'} now`] : []), ...(['target', 'lo', 'hi', 'bmin', 'bmax', 'own'] as const).flatMap((k) => (e[k] !== undefined && !Object.is(x[k], c[k]) ? [`${name}, ${SAID[k]}: it was ${say(k, c[k])}, now it is ${say(k, x[k])}`] : [])),
      ...(e.locks && PARTS.some((p) => e.locks![p.key] !== undefined && x.locks[p.key] !== c.locks[p.key]) ? [`${name}: its locks were changed`] : []), ...(e.status && x.line.status !== c.line.status ? [`${name}: its status was changed`] : []),
    ]
  })
}

// ── the map ──────────────────────────────────────────────────────────────────────────────────────────

/** The highest step of what reaches a campaign: `stepOf` says how far each rule goes now. A plan, the Brain and an engine work alone. */
export function helpsOf(c: Camp, stepOf: ReadonlyMap<string, AdsRoomStep>): AdsRoomStep {
  if (!c.may || c.held) return 'OFF'
  const steps = [...(c.line.auto?.rules ?? []).map((r) => stepOf.get(`rule:${r.id}`) ?? 'OFF'), ...[c.line.setBy, c.line.auto?.budgetSetBy].flatMap((s) => (s ? [s, ...s.also] : [])).filter((s) => s.kind === 'plan' || s.kind === 'brain' || s.kind === 'engine').map((): AdsRoomStep => 'AUTO')]
  return steps.reduce<AdsRoomStep>((a, b) => (roomRank(b) > roomRank(a) ? b : a), 'OFF')
}
export interface Sum { spendCents: number; salesCents: number; orders: number; clicks: number; views: number; /** Two currencies are never added. */ currency: string | null; mixed: boolean; unread: number; /** This person may not see the money. */ hidden: boolean }
export function sumOf(list: readonly Camp[]): Sum {
  const sums = new Set(list.filter((c) => c.line.numbers.spendCents).map((c) => c.line.currency)), add = (k: 'spendCents' | 'salesCents' | 'orders' | 'clicks' | 'views') => list.reduce((s, c) => s + (c.line.numbers[k] ?? 0), 0)
  return { spendCents: add('spendCents'), salesCents: add('salesCents'), orders: add('orders'), clicks: add('clicks'), views: add('views'), currency: sums.size === 1 ? [...sums][0]! : list[0]?.line.currency ?? null, mixed: sums.size > 1, hidden: list.some((c) => c.line.numbers.spendCents === undefined), unread: list.filter((c) => c.line.numbers.spendCents === null).length }
}
export const acosOf = (s: Pick<Sum, 'spendCents' | 'salesCents' | 'mixed'>): number | null => (s.mixed || !s.salesCents ? null : (s.spendCents / s.salesCents) * 100)
export const acosTone = (a: number | null): 'good' | 'mid' | 'bad' => (a === null || a > 30 ? 'bad' : a > 22 ? 'mid' : 'good')
export interface MapBox { id: string; name: string; camps: Camp[]; sum: Sum }
/** Markets of a shop, the one that costs most first, each with its portfolios. */
export function mapOf(list: readonly Camp[], marketName: (m: string) => string): Array<{ id: string; name: string; camps: Camp[]; sum: Sum; boxes: MapBox[] }> {
  const by = <K extends string>(cs: readonly Camp[], key: (c: Camp) => K) => { const m = new Map<K, Camp[]>(); for (const c of cs) m.set(key(c), [...(m.get(key(c)) ?? []), c]); return [...m] }
  return by(list, (c) => `${c.line.channel.toLowerCase()}-${c.line.market ?? NO_GROUP}`).map(([id, cs]) => ({
    id, name: `${cs[0]!.ebay ? 'eBay' : 'Amazon'} ${cs[0]!.line.market ? marketName(cs[0]!.line.market) : 'without a market'}`, camps: cs, sum: sumOf(cs),
    boxes: by(cs, (c) => folderOf(c)[0]).map(([p, xs]) => ({ id: `${id}|${p}`, name: folderOf(xs[0]!)[1], camps: xs, sum: sumOf(xs) })).sort((a, b) => b.sum.spendCents - a.sum.spendCents),
  })).sort((a, b) => b.sum.spendCents - a.sum.spendCents)
}

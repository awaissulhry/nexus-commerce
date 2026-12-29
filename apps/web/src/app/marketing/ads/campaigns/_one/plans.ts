/**
 * Changes only the page of one campaign makes: its name, its last day, a rate of eBay and its limits, a blocked word. They are
 * the same steps as in the Ad Manager (`_manager/changes.ts`), so they are shown, sent, stopped and taken back the same way.
 * Pure (`one.vitest.test.ts`).
 */
import type { AdsOneBlocked, AdsOneChange } from '@nexus/shared/ads-one'
import { heldWhy, isEbay, notForYouWhy, shopHeldWhy, type StepLine, type Line, type Plan, type Req, type Step } from '../_manager/changes'
import { dayWords, money, percent } from '../_manager/format'
import { AT_ONCE, HELD } from '../../_parts/stopTime'

const A = '/api/advertising', E = '/api/ebay-ads'
const amazon = (l: Line, body: Record<string, unknown>): Req => ({ method: 'PATCH', path: `${A}/campaigns/${encodeURIComponent(l.id)}`, body: { ...body, ...HELD, reason: 'Page of the campaign' } })
const ebay = (l: Line, path: string, body: Record<string, unknown>, method: Req['method'] = 'POST'): Req => ({ method, path: `${E}/campaigns/${encodeURIComponent(l.id)}/${path}`, body })
const step = (l: Line, kind: Step['kind'], id: string, now: string, next: string, req: Req, more: Partial<Step> = {}): Plan => ({ state: 'change', step: { id: `${id}:${l.key}`, kind, line: l, now, next, to: 'shop', req, ...more } })

export function campaignNamePlan(l: Line, name: string): Plan {
  const now = l.name, next = name.trim(), why = shopHeldWhy(l)
  if (why) return { state: 'out', now, why }
  if (!next || next === now) return { state: 'same', now }
  const req = (n: string) => (isEbay(l) ? ebay(l, 'identification', { name: n }, 'PATCH') : amazon(l, { name: n }))
  return step(l, 'name', 'name', now, next, req(next), { back: req(now) })
}

const days = (day: string | null | undefined) => (day ? `${dayWords(day)} ${day.slice(0, 4)}` : 'Never')
export function lastDayPlan(l: Line, day: string | null): Plan {
  const was = l.settings?.ends ?? null, now = days(was), why = shopHeldWhy(l)
  if (why) return { state: 'out', now, why }
  if (day === was) return { state: 'same', now }
  const req = (d: string | null) => (isEbay(l) ? ebay(l, 'identification', { endDate: d }, 'PATCH') : amazon(l, { endDate: d }))
  return step(l, 'name', 'end', now, days(day), req(day), { what: 'Last day', back: req(was), ...(day ? { note: 'It shows nothing after that day' } : {}) })
}

export type RateWay = { by: 'fixed'; pct: number } | { by: 'shop'; cap: number }
/** How a General campaign sets its rate: one of your own, or eBay's up to a limit. `loses`: over it a sale loses money. */
export function rateWayPlan(l: Line, now: RateWay, want: RateWay, loses: number | null): Plan {
  const words = (w: RateWay) => (w.by === 'shop' ? `eBay’s rate, up to ${percent(w.cap, 1)}` : `Your own, ${percent(w.pct, 1)}`), why = heldWhy(l) ?? notForYouWhy(l, 'rate')
  if (why) return { state: 'out', now: words(now), why }
  if (JSON.stringify(now) === JSON.stringify(want)) return { state: 'same', now: words(now) }
  const req = (w: RateWay) => ebay(l, 'rate-strategy', w.by === 'shop' ? { adRateStrategy: 'DYNAMIC', capPct: w.cap } : { adRateStrategy: 'FIXED', ratePct: w.pct })
  const top = want.by === 'shop' ? want.cap : want.pct
  return step(l, 'rate', 'way', words(now), words(want), req(want), { what: 'How the rate is set', back: req(now), ...(loses != null && top > loses && !(top < (now.by === 'shop' ? now.cap : now.pct)) ? { past: `${percent(top, 1)} can cost more than a sale earns, ${percent(loses, 0)}` } : {}) })
}
/** The lowest and highest rate a rule may set; they stay in Nexus. */
export function rateLimitsPlan(l: Line, was: { min: number | null; max: number | null }, want: { min: number | null; max: number | null }): Plan {
  const words = (x: typeof was) => (x.min == null && x.max == null ? 'No limit' : `${x.min == null ? 'none' : percent(x.min, 1)} – ${x.max == null ? 'none' : percent(x.max, 1)}`), now = words(was)
  if (was.min === want.min && was.max === want.max) return { state: 'same', now }
  const req = (x: typeof was) => ebay(l, 'automation-policy', { rateFloorPct: x.min, rateCapPct: x.max }, 'PUT')
  return step(l, 'rates', 'rates', now, words(want), req(want), { to: 'nexus', back: req(was) })
}
export type Posture = 'INHERIT' | 'OFF' | 'SUGGEST' | 'AUTO'
export const POSTURE_WORDS: Record<Posture, string> = { INHERIT: 'Like all of eBay', AUTO: 'Auto', SUGGEST: 'Ask me', OFF: 'Off' }
export function posturePlan(l: Line, was: Posture, want: Posture): Plan {
  if (was === want) return { state: 'same', now: POSTURE_WORDS[was] }
  const req = (p: Posture) => ebay(l, 'automation-policy', { posture: p }, 'PUT')
  return step(l, 'may', 'posture', POSTURE_WORDS[was], POSTURE_WORDS[want], req(want), { what: 'What rules may do', to: 'nexus', back: req(was) })
}

/** Lock only a part: bids, places or the budget are the person's alone. */
export type Part = 'bids' | 'places' | 'budget'
const PIN: Record<Part, string> = { bids: 'pinBids', places: 'pinPlacement', budget: 'pinBudget' }
export function lockPlan(l: Line, part: Part, on: boolean): Plan {
  const was = l.auto?.locks.includes(part) ?? false, words = (x: boolean) => (x ? 'Locked, only you' : 'Open'), why = heldWhy(l)
  if (why) return { state: 'out', now: words(was), why }
  if (was === on) return { state: 'same', now: words(was) }
  const req = (x: boolean): Req => ({ method: 'PATCH', path: `${A}/campaigns/${encodeURIComponent(l.id)}/pins`, body: { [PIN[part]]: x } })
  return step(l, 'may', `lock-${part}`, words(was), words(on), req(on), { what: `Your lock: ${part}`, to: 'nexus', back: req(was) })
}

/** let: the ads may show for it again, and the block is gone for ever · pause · again: the block works again. */
export type BlockDo = 'let' | 'pause' | 'again'
const BLOCK_WORDS = { on: 'Blocked', paused: 'Block is paused', archived: 'Shows again' } as const
export function blockPlan(b: AdsOneBlocked, l: Line, to: BlockDo): Plan {
  const now = BLOCK_WORDS[b.status], why = shopHeldWhy(l) ?? (b.channel === 'EBAY' ? 'Nexus cannot take a blocked word of eBay away yet. Do it in Seller Hub' : b.status === 'archived' ? 'It is gone already' : null)
  if (why) return { state: 'out', now, why }
  const next = ({ let: 'archived', pause: 'paused', again: 'on' } as const)[to]
  if (next === b.status) return { state: 'same', now }
  const req = (s: 'on' | 'paused' | 'archived'): Req => ({ method: 'PATCH', path: `${A}/ad-targets/${encodeURIComponent(b.id)}`, body: { status: { on: 'ENABLED', paused: 'PAUSED', archived: 'ARCHIVED' }[s], ...AT_ONCE, reason: 'Page of the campaign' } })
  return { state: 'change', step: { id: `block:${b.id}`, kind: 'run', line: { key: `blocked:${b.id}`, id: b.id, name: b.word, channel: b.channel, access: l.access }, now, next: BLOCK_WORDS[next], to: 'shop', req: req(next), ...(to === 'again' ? { stops: true } : {}), ...(to === 'let' ? {} : { back: req(b.status === 'archived' ? 'on' : b.status) }) } }
}

/** "Send again" after a refusal, and "Set it back to 7.0%" where a shop keeps no way back: a new change by hand, with the same or the old number. */
export function resendStep(c: AdsOneChange, l: Pick<StepLine, 'channel' | 'access'>): Step | null {
  const r = c.resend, at = c.campaign?.id
  if (!r || !at) return null
  const n = Number(r.value), line: StepLine = { key: c.id, id: r.id, name: c.about ?? c.campaign!.name, channel: l.channel, access: l.access }, show = (v: string | null) => (v == null ? '–' : c.what === 'rate' ? percent(Number(v.replace('%', '')), 1) : money(Number(v), c.currency))
  const base = { id: `resend:${c.id}`, line, now: show(r.way === 'again' ? c.before : c.after), next: show(r.value), to: 'shop' as const, note: r.way === 'again' ? 'The shop refused it the last time' : 'The number of before' }
  if (l.channel === 'EBAY') return c.what === 'budget' ? { ...base, kind: 'budget', req: { method: 'POST', path: `${E}/campaigns/${encodeURIComponent(at)}/budget`, body: { dailyBudgetCents: n } } }
    : c.what === 'rate' ? { ...base, kind: 'rate', req: { method: 'POST', path: `${E}/campaigns/${encodeURIComponent(at)}/ad-rates`, body: { items: [{ listingId: r.id, ratePct: n }] } } } : null
  const held = { ...HELD, reason: 'Page of the campaign, sent again' }
  switch (c.what) {
    case 'budget': return { ...base, kind: 'budget', req: { method: 'PATCH', path: `${A}/campaigns/${encodeURIComponent(r.id)}`, body: { dailyBudget: n / 100, ...held } } }
    case 'start_bid': return { ...base, kind: 'bid', what: 'Start bid', req: { method: 'PATCH', path: `${A}/ad-groups/${encodeURIComponent(r.id)}`, body: { defaultBidCents: n, ...held } } }
    case 'bid': return { ...base, kind: 'bid', req: { method: 'POST', path: `${A}/ad-targets/bulk-bid`, body: { entries: [{ adTargetId: r.id, bidCents: n }], ...held } }, many: 'bids' }
    default: return null
  }
}

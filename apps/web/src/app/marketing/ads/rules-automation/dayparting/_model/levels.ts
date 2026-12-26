/**
 * What a level does to a campaign in the hours painted with it. Pure.
 *
 *   row       the level's standard, `RankTarget` as the API sends it: the same for every plan.
 *   own       fields that differ for one plan or one campaign (`targetOverrides`), laid over the row field by field as the
 *             engine does (apps/api ad-rank-defend.job.ts `applyTargetOverrides`).
 *   Level     what a person sees of it: a % for each place, the bid itself, the highest price of a click.
 *
 * How the engine reads a level, and so what the words here may say:
 *   · one place     that place gets its %; of Top and Rest of search the other one goes to 0; product pages stay.
 *   · a blend       two or three places at once (`lanes`): every place that is not in it goes to 0.
 *   · Min bid       every bid at the lowest bid, never paused, and at most ONE place. No place = the % of the hour before stays.
 *   · the bid       keep · ± % · one fixed standard bid for the ad groups · as low as possible (2 cents). Each goes back after
 *                   the hour.
 *   · highest price the % goes down until bid × (1 + %) stays under it.
 */
export type Place = 'top' | 'rest' | 'page'
export type Base = 'keep' | 'pct' | 'set' | 'floor'
export const PLACES: ReadonlyArray<{ id: Place; key: string; name: string; short: string; start: number }> = [
  { id: 'top', key: 'PLACEMENT_TOP', name: 'Top of search', short: 'Top', start: 100 },
  { id: 'rest', key: 'PLACEMENT_REST_OF_SEARCH', name: 'Rest of search', short: 'Rest', start: 50 },
  { id: 'page', key: 'PLACEMENT_PRODUCT_PAGE', name: 'Product pages', short: 'Product pages', start: 30 },
]
const placeOf = (key: string) => PLACES.find((p) => p.key === key)
export const LIMITS = { place: [0, 900], pct: [-95, 300], floor: [2, 10_000], fixed: [2, 100_000] } as const
/** Amazon takes no lower bid, and the engine's own lowest bid. */
export const LOWEST_CENTS = 2

export interface Lane { placement: string; biasPct: number | null; [more: string]: unknown }
export interface LevelRow {
  id: string; key: string; name: string; placement: string; biasPct: number | null; maxCpcCents: number | null; pause: boolean; floorBidCents: number | null
  lanes?: Lane[] | null; bidMode?: string | null; bidValueCents?: number | null; bidDeltaPct?: number | null
  color: string | null; builtIn: boolean; scopeProductId?: string | null; scopeCampaignId?: string | null
}
/** Fields of one level that differ. Fields this page does not show stay as they are stored. */
export type Own = Record<string, unknown>
export type OwnValues = Record<string, Own>

export interface Level {
  key: string; name: string; color: string
  /** "Min bid": every bid goes down for these hours. */
  low: boolean
  places: Record<Place, number | null>
  blend: boolean
  base: Base
  pct: number
  fixedCents: number
  floorCents: number
  capCents: number | null
  /** Made by a person, not by Nexus. */
  mine: boolean
  /** Made for one campaign only. */
  scoped: boolean
  /** The plan names a level that somebody deleted: these hours hold nothing. */
  gone?: boolean
  /** It has a bid of its own, and this person may not see it. */
  hidden?: boolean
}
const GREY = 'var(--nds-text-3)'
const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.max(lo, Math.min(hi, Math.round(v)))
const lanesOf = (v: unknown): Lane[] => (Array.isArray(v) ? v.filter((l): l is Lane => l != null && typeof l === 'object' && !!placeOf(String((l as Lane).placement))) : [])

/** The row with own values over it: later ones win, a missing or empty number is no value (as the engine reads it). */
export function withOwn(row: LevelRow, ...owns: Array<Own | null | undefined>): LevelRow {
  let out = row
  for (const o of owns) {
    if (!o) continue
    const n = (k: 'biasPct' | 'maxCpcCents' | 'floorBidCents') => (o[k] != null ? { [k]: o[k] as number } : {})
    const v = (k: 'bidMode' | 'bidValueCents' | 'bidDeltaPct') => (o[k] !== undefined ? { [k]: o[k] } : {})
    out = { ...out, ...n('biasPct'), ...n('maxCpcCents'), ...n('floorBidCents'), ...(Array.isArray(o.lanes) ? { lanes: o.lanes as Lane[] } : {}), ...v('bidMode'), ...v('bidValueCents'), ...v('bidDeltaPct') }
  }
  return out
}

export function levelOf(row: LevelRow, ...owns: Array<Own | null | undefined>): Level {
  const r = withOwn(row, ...owns)
  const lanes = r.pause ? [] : lanesOf(r.lanes)
  const places: Level['places'] = { top: null, rest: null, page: null }
  if (lanes.length) for (const l of lanes) places[placeOf(l.placement)!.id] = clamp(l.biasPct ?? 0, LIMITS.place)
  else if (!r.pause || r.biasPct != null) places[placeOf(r.placement)?.id ?? 'top'] = clamp(r.biasPct ?? 0, LIMITS.place)
  const base: Base = r.pause || r.bidMode === 'suppress' ? 'floor' : r.bidMode === 'deltaPct' && r.bidDeltaPct != null ? 'pct' : r.bidMode === 'absolute' && (r.bidValueCents ?? 0) > 0 ? 'set' : 'keep'
  return {
    key: r.key, name: r.name, color: r.color ?? GREY, low: r.pause, places, blend: lanes.length > 0, base,
    pct: r.bidDeltaPct ?? 0, fixedCents: r.bidValueCents ?? 0,
    floorCents: r.pause ? clamp(r.floorBidCents ?? LOWEST_CENTS, LIMITS.floor) : LOWEST_CENTS,
    capCents: r.maxCpcCents ?? null, mine: !r.builtIn, scoped: !!r.scopeCampaignId || !!r.scopeProductId,
    ...((r.bidMode === 'deltaPct' && r.bidDeltaPct === undefined) || (r.bidMode === 'absolute' && r.bidValueCents === undefined) ? { hidden: true } : {}),
  }
}

/** "All other hours" may hold nothing: Nexus leaves the bids as they are. */
export const NOTHING: Level = { key: '', name: 'Nothing', color: GREY, low: false, places: { top: null, rest: null, page: null }, blend: false, base: 'keep', pct: 0, fixedCents: 0, floorCents: LOWEST_CENTS, capCents: null, mine: false, scoped: false }
const deleted = (key: string): Level => ({ ...NOTHING, key, name: 'Deleted level', gone: true })
/** The level of a key, also for hours without one and for a level that is gone. */
export const levelIn = (levels: readonly Level[], key: string): Level => (key ? levels.find((l) => l.key === key) ?? deleted(key) : NOTHING)

export const ticked = (l: Level) => PLACES.filter((p) => l.places[p.id] != null)
/** Bids go down to the lowest bid: Min bid, or a blend with "as low as possible". */
export const isLow = (l: Level) => l.base === 'floor'
/** An hour where the plan pushes: a place above 0 %, or bids above the normal ones. */
export const pushes = (l: Level) => !isLow(l) && (PLACES.some((p) => (l.places[p.id] ?? 0) > 0) || (l.base === 'pct' && l.pct > 0))

// ── in words ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** An amount in cents → words ("€0.45"); null when the person may not see it or nobody knows the currency yet. */
export type Money = (cents: number) => string
/** A level's name inside a sentence: "own top of search"; a word in capitals ("DE") stays. */
export const nameInText = (name: string) => name.split(' ').map((w) => (/^[^a-z]{2,}$/.test(w) ? w : w.toLowerCase())).join(' ')
const signed = (v: number) => `${v < 0 ? '−' : '+'}${Math.abs(v)}%`

export function levelSays(l: Level, money: Money): string {
  if (l.gone) return 'These hours hold nothing'
  if (l.key === '') return 'Leave my bids as they are'
  const on = ticked(l), many = on.length > 1
  const places = on.filter((p) => many || (l.places[p.id] ?? 0) > 0).map((p) => `${many ? p.short : p.name} +${l.places[p.id]}%`)
  if (l.base === 'floor') return [`Bids at ${money(l.floorCents)}, never paused`, ...places].join(' · ')
  const bid = l.hidden ? 'a bid of its own' : l.base === 'pct' ? `my bids ${signed(l.pct)}` : l.base === 'set' ? `bid ${money(l.fixedCents)}` : ''
  return [...places, bid].filter(Boolean).join(' · ') || 'Normal bids'
}
/** For a narrow cell: "80·40·20", "+100%", "€0.02". */
export function levelShort(l: Level, money: Money): string {
  if (l.gone || l.key === '') return '–'
  if (l.base === 'floor') return money(l.floorCents)
  return ticked(l).length > 1 ? PLACES.map((p) => l.places[p.id] ?? 0).join('·') : signed(Math.max(...PLACES.map((p) => l.places[p.id] ?? 0)))
}
/** What the engine does with a place that has no tick, and one word more about it. */
export function without(l: Level, place: Place): [string, string] {
  if (l.low) return ticked(l).length ? ['not in this level', 'a low level has one place'] : ['as the hour before', 'tick it and choose 0%']
  const alone = ticked(l)[0]?.id
  const stays = !l.blend && (place === 'page' || alone === 'page')
  return stays ? ['stays as it is', 'not changed by this level'] : ['goes to 0%', 'in the hours of this level']
}

// ── what a click costs ──────────────────────────────────────────────────────────────────────────────────────────────

/** The bid itself in these hours, from a normal bid (the plan's middle one). */
export const bidIn = (l: Level, normal: number) => (l.base === 'floor' ? l.floorCents : l.base === 'set' ? l.fixedCents : l.base === 'pct' ? normal * (1 + l.pct / 100) : normal)
/** About what a click costs at one place: the bid × (1 + its %), never over the highest price. */
export const clickAt = (l: Level, place: Place, normal: number) => Math.min(l.capCents && l.base !== 'floor' ? l.capCents : Infinity, bidIn(l, normal) * (1 + (l.places[place] ?? 0) / 100))
export const clickCosts = (l: Level, normal: number) => Math.max(...PLACES.map((p) => clickAt(l, p.id, normal)))

/** What a price is said with: a plan's middle normal bid, and how its money is written. Either can be unknown. */
export interface PriceKit { normal: number | null; money: Money | null }
/** "€0.90"; "×2" when the normal bid or the money is not known (or the person may not see it); '' when neither says anything. */
export function priceWords(l: Level, { normal, money }: PriceKit, place?: Place): string {
  const free = money ? l : { ...l, capCents: null }, of = (n: number) => (place ? clickAt(free, place, n) : clickCosts(free, n))
  if (money && (normal != null || l.base === 'floor' || l.base === 'set')) return money(of(normal ?? 0))
  if (l.base === 'floor' || l.base === 'set') return ''
  return `×${of(1).toFixed(1).replace(/\.0$/, '')}`
}

// ── changes ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `standard`: the level for every plan. `own`: for this plan or one campaign, on top of `under`. */
export type Reach = 'standard' | 'own'
export type LevelEdit = { place: Place; pct: number | null } | { base: Base } | { pct: number } | { fixedCents: number } | { floorCents: number } | { capCents: number | null }

/** Why this change is not possible here; null when it is. `under`: what the own value lies on. */
export function editHeld(under: LevelRow, own: Own | null, edit: LevelEdit, reach: Reach): string | null {
  const now = levelOf(under, own)
  if ('place' in edit) {
    if (edit.pct === null && !now.low && ticked(now).length === 1) return 'A level sets at least one place. Choose 0% for normal bids.'
    if (now.low && reach === 'own') {
      const its = placeOf(under.placement)?.id ?? 'top'
      if (edit.place !== its) return `This low level can set ${PLACES.find((p) => p.id === its)!.name} only. Change it for all plans to use another place.`
      if (edit.pct === null && under.biasPct != null) return 'The standard sets this place. Choose another %, or change it for all plans.'
    }
  }
  if ('capCents' in edit && edit.capCents === null && reach === 'own' && under.maxCpcCents != null) return 'The standard has a highest price. Here you can choose another one, not take it away.'
  return null
}

/** The fields one change writes. `undefined` = take the field out of the own values. */
export function editFields(under: LevelRow, own: Own | null, edit: LevelEdit, reach: Reach): Own {
  const row = withOwn(under, own), now = levelOf(row)
  if ('base' in edit) {
    if (edit.base === 'pct') return { bidMode: 'deltaPct', bidDeltaPct: now.pct || 15, bidValueCents: null }
    if (edit.base === 'set') return { bidMode: 'absolute', bidValueCents: now.fixedCents || 50, bidDeltaPct: null }
    return { bidMode: edit.base === 'floor' ? 'suppress' : 'hold', bidValueCents: null, bidDeltaPct: null }
  }
  if ('pct' in edit && !('place' in edit)) return { bidDeltaPct: clamp(edit.pct, LIMITS.pct) }
  if ('fixedCents' in edit) return { bidValueCents: clamp(edit.fixedCents, LIMITS.fixed) }
  if ('floorCents' in edit) return { floorBidCents: clamp(edit.floorCents, LIMITS.floor) }
  if ('capCents' in edit) return { maxCpcCents: edit.capCents === null ? (reach === 'own' ? undefined : null) : Math.max(LOWEST_CENTS, Math.round(edit.capCents)) }

  const { place, pct } = edit as { place: Place; pct: number | null }
  const key = PLACES.find((p) => p.id === place)!.key, value = pct === null ? null : clamp(pct, LIMITS.place)
  if (now.low) {
    if (reach === 'own') return { biasPct: value ?? undefined }
    return value === null ? { biasPct: null } : { ...(key === row.placement ? {} : { placement: key }), biasPct: value }
  }
  const places = { ...now.places, [place]: value }, on = PLACES.filter((p) => places[p.id] != null)
  if (on.length === 1) {
    const one = on[0]!, was = now.blend || lanesOf(under.lanes).length > 0
    if (one.key === row.placement) return { biasPct: places[one.id]!, ...(was ? { lanes: [] } : {}) }
    if (reach === 'standard') return { placement: one.key, biasPct: places[one.id]!, ...(was ? { lanes: [] } : {}) }
  }
  // A lane keeps fields this page does not show.
  const had = new Map(lanesOf(row.lanes).map((l) => [l.placement, l]))
  return { lanes: on.map((p) => ({ ...had.get(p.key), placement: p.key, biasPct: places[p.id]! })) }
}

const same = (field: string, a: unknown, b: unknown): boolean => {
  if (field === 'bidMode') return (a ?? 'hold') === (b ?? 'hold')
  if (field === 'lanes') { const f = (v: unknown) => JSON.stringify(lanesOf(v).map((l) => [l.placement, l.biasPct ?? 0]).sort()); return f(a) === f(b) }
  return (a ?? null) === (b ?? null)
}
const SHOWN = ['biasPct', 'maxCpcCents', 'floorBidCents', 'lanes', 'bidMode', 'bidValueCents', 'bidDeltaPct'] as const

/** Own values after one change: fields that say the same as what lies under them are taken out again. Empty = null. */
export function changeOwn(under: LevelRow, own: Own | null, edit: LevelEdit): Own | null {
  const next: Own = { ...own }
  for (const [k, v] of Object.entries(editFields(under, own, edit, 'own'))) { if (v === undefined) delete next[k]; else next[k] = v }
  for (const f of SHOWN) if (f in next && same(f, next[f], under[f])) delete next[f]
  // The two numbers of the bid belong to its kind.
  return Object.keys(next).length ? next : null
}

/** What is different here, in words: "Top of search +90% (standard +100%) · never more than €1.10 (standard no limit)". */
export function ownWords(under: LevelRow, own: Own | null | undefined, money: Money): string {
  if (!own) return ''
  const a = levelOf(under), b = levelOf(under, own), out: string[] = []
  const pct = (v: number | null) => (v == null ? 'not set' : `+${v}%`)
  for (const p of PLACES) if (a.places[p.id] !== b.places[p.id]) out.push(`${p.name} ${pct(b.places[p.id])} (standard ${pct(a.places[p.id])})`)
  const bid = (l: Level) => (l.base === 'keep' ? 'my own bids' : l.base === 'pct' ? `my bids ${signed(l.pct)}` : l.base === 'set' ? `bid ${money(l.fixedCents)}` : `bids at ${money(l.floorCents)}`)
  if (!a.low && bid(a) !== bid(b)) out.push(`${bid(b)} (standard ${bid(a)})`)
  if (a.low && a.floorCents !== b.floorCents) out.push(`lowest bid ${money(b.floorCents)} (standard ${money(a.floorCents)})`)
  if (a.capCents !== b.capCents) out.push(`never more than ${b.capCents ? money(b.capCents) : 'no limit'} (standard ${a.capCents ? money(a.capCents) : 'no limit'})`)
  return out.join(' · ')
}

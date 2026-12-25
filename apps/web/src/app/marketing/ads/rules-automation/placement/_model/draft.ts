/** New percents a person typed, before they are sent: one entry for each campaign and place. Pure. */
import { at, clickAt, MOST, PLACES, shutOf, type PlaceCamp, type PlaceKey } from '../_data/places'

/** `null`: the box is empty. NaN: the text is no number. */
export type Draft = Readonly<Record<string, number | null>>
export const keyOf = (id: string, k: PlaceKey) => `${id}:${k}`
export const typed = (d: Draft, c: PlaceCamp, k: PlaceKey): number | null => { const key = keyOf(c.id, k); return key in d ? d[key]! : at(c, k).pct }
export function put(d: Draft, c: PlaceCamp, k: PlaceKey, v: number | null): Draft { const { [keyOf(c.id, k)]: _was, ...rest } = d; return v === at(c, k).pct ? rest : { ...rest, [keyOf(c.id, k)]: v } }
export const pctFault = (v: number | null): string | null => (v == null ? 'Type a %: 0 means the bid itself' : !Number.isFinite(v) || !Number.isInteger(v) ? 'Type a whole number' : v < 0 ? '0% is the lowest' : v > MOST ? `Amazon takes ${MOST}% at most` : null)

export interface Edit { key: string; c: PlaceCamp; place: PlaceKey; from: number; to: number | null; fault: string | null }
export function editsOf(d: Draft, byId: ReadonlyMap<string, PlaceCamp>): Edit[] {
  return Object.entries(d).flatMap(([key, to]) => { const i = key.lastIndexOf(':'), c = byId.get(key.slice(0, i)), place = key.slice(i + 1) as PlaceKey; return c ? [{ key, c, place, from: at(c, place).pct, to, fault: shutOf(c, place) ?? pctFault(to) }] : [] })
}
/** One line of the request for each campaign: the places of one campaign go in one write. */
export function requestOf(edits: ReadonlyArray<Pick<Edit, 'c' | 'place' | 'to'>>): Array<{ id: string; top?: number; rest?: number; page?: number }> {
  const out = new Map<string, { id: string; top?: number; rest?: number; page?: number }>()
  for (const e of edits) out.set(e.c.id, { ...(out.get(e.c.id) ?? { id: e.c.id }), [e.place]: e.to! })
  return [...out.values()]
}
export type How = 'set' | 'up' | 'down'
export const afterOf = (how: How, now: number, v: number): number => Math.min(MOST, Math.max(0, how === 'set' ? v : how === 'up' ? now + v : now - v))
export interface Many { c: PlaceCamp; /** Why nothing goes for it. */ out: string | null; changes: Array<{ place: PlaceKey; from: number; to: number }>; /** Ticked places left out in this campaign, with why. */ held: Array<{ place: PlaceKey; why: string }> }
/** The same change for many campaigns: what each gets, and who is left out and why. */
export function manyOf(cs: readonly PlaceCamp[], how: How, on: readonly PlaceKey[], values: Readonly<Record<PlaceKey, number | null>>): Many[] {
  return cs.map((c) => {
    const places = PLACES.filter((p) => on.includes(p.key)), held = places.flatMap((p) => { const why = shutOf(c, p.key); return why ? [{ place: p.key, why }] : [] })
    const changes = places.filter((p) => !held.some((h) => h.place === p.key)).flatMap((p) => { const from = at(c, p.key).pct, to = afterOf(how, from, values[p.key] ?? from); return to === from ? [] : [{ place: p.key, from, to }] })
    return { c, held, changes, out: changes.length || !on.length ? null : held.length === places.length ? held[0]!.why : 'It has these already' }
  })
}
/** "A click there costs up to €0.68, now €0.45". */
export function costSay(c: PlaceCamp, from: number, to: number, money: (cents: number) => string): string { const a = clickAt(c, from), b = clickAt(c, to); return a == null || b == null ? '' : `A click there costs up to ${money(b)}, now ${money(a)}` }

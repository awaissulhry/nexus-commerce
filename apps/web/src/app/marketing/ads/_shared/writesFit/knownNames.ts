/**
 * The server drops a field that a write route does not know, and answers "ok": the page says "saved" and nothing is. So no page of ours
 * may send one that is not in the list of its route (`known-fields.ts` of the API), and the list holds just the names that the code of
 * the route reads.
 */
import { routeFor } from './fits'
import type { Route } from './routeBodies'
import type { Shape } from './shape'
import type { Write } from './webWrites'

export type Names = ReadonlyMap<string, Names | null>
/** The list of the server and its reader. The test reads them from the code of the API: the web is built without it. */
export interface Known { TAKES: Readonly<Record<string, string>>; namesOf: (line: string) => Names }

const OF_ALL = new Set(['pressId', 'stopWindow'])
/** In the list, and not read by the code of the route, on purpose. */
const TOLERATED: Readonly<Record<string, string>> = { 'POST /advertising/budget-manager/scenario/commit applyImmediately': 'an older page still sends it with a stop; a stop goes at once anyway' }
/** Sent as the code reads, never as it runs. Each with its reason. */
const NEVER: ReadonlyArray<[place: string, name: string, why: string]> = [
  ['campaigns/_manager/small.ts PATCH /api/advertising/ad-groups/:x', 'releaseKeptPaused', 'sent for a keyword only'], ['campaigns/_manager/small.ts PATCH /api/advertising/product-ads/:x', 'releaseKeptPaused', 'sent for a keyword only'],
  ['rules-automation/bid/bids/bidsApi.ts PATCH /api/advertising/campaigns/:x/pins', 'confirmOwnLimits', '"Send anyway" goes only after the server asked, and this route never asks'], ['_today/back.ts POST /api/ebay-ads/reconciliation/repair', 'confirmOwnLimits', '"Send anyway" goes only after the server asked, and this route never asks'],
  ['_overview/_windows/GapWindow.tsx POST /api/advertising/../ebay-ads/automation/rules/:x', 'why', 'an answer with a reason is never sent: the page stops before'],
]
const each = (s: Shape | null | undefined): Shape[] => (!s ? [] : s.t === 'any of' ? (s.of ?? []).flatMap(each) : s.t === 'list' ? each(s.el) : [s])
/** What stands in a body and not in the list, with its place. Where the list says nothing about the inside, anything may stand. */
const strangers = (s: Shape | null, names: Names, at = ''): string[] => each(s).flatMap((x) => Object.entries(x.k ?? {}).flatMap(([k, v]) => { const inside = names.get(k); return inside === undefined ? (!at && OF_ALL.has(k) ? [] : [`${at}${k}`]) : inside ? strangers(v, inside, `${at}${k}.`) : [] }))
const keyOf = (r: Route): string => `${r.method} ${r.path.replace(/^\/api/, '')}`

/** Where the list and the code of a route do not say the same. */
export function listFaults(routes: readonly Route[], { TAKES, namesOf }: Known): string[] {
  const at = new Map(routes.map((r) => [keyOf(r), r])), wrong: string[] = []
  for (const [key, line] of Object.entries(TAKES)) {
    const r = at.get(key), names = namesOf(line); if (!r) { wrong.push(`${key}: no such route`); continue }
    wrong.push(...strangers(r.body, names).map((n) => `${key}: the code reads “${n}”, and the list does not have it`))
    const read = new Set(each(r.body).flatMap((x) => Object.keys(x.k ?? {}))), open = !r.body || each(r.body).some((x) => x.rest || x.t === 'open')
    if (!open) for (const n of names.keys()) if (!read.has(n) && !TOLERATED[`${key} ${n}`]) wrong.push(`${key}: “${n}” stands in the list, and the code does not read it`)
  }
  return wrong
}
/** What the pages send and the server would drop; `seen`: the routes of the list that a page writes to. */
export function droppedSends(writes: readonly Write[], routes: readonly Route[], { TAKES, namesOf }: Known): { no: string[]; seen: number } {
  const seen = new Set<string>(), no = writes.flatMap((w) => {
    const r = routeFor(w, routes), key = r && keyOf(r), line = key ? TAKES[key] : undefined
    if (!key || line === undefined) return []
    seen.add(key)
    const place = `${w.at.replace(/:\d+$/, '')} ${w.method} ${w.path}`
    return strangers(w.body, namesOf(line)).filter((n) => !NEVER.some(([p, name]) => place.endsWith(p) && name === n)).map((n) => `${place}: ${n}`)
  })
  return { no, seen: seen.size }
}

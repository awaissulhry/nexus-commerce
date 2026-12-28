import { blindSpots, misfits, type Shape } from './shape'
import type { Route } from './routeBodies'
import type { Write } from './webWrites'

const parts = (path: string) => path.replace(/:[A-Za-z_]\w*/g, ':x').replace(/\/+$/, '').split('/')
/** A short address is one of these; "../products/costs" steps out of the ads. */
const BASES = ['/api/advertising/', '/api/', '/api/ebay-ads/']
const whole = (path: string): string[] => (path.startsWith('/api/') ? [path] : BASES.map((b) => b + path.replace(/^\//, ''))).map((p) => { const out: string[] = []; for (const x of p.split('/')) if (x === '..') out.pop(); else out.push(x); return out.join('/') })

export function routeFor(write: Pick<Write, 'method' | 'path' | 'maybe'>, routes: readonly Route[]): Route | null {
  const near = (loose: boolean) => { for (const p of whole(write.path)) { const a = parts(p), r = routes.find((x) => { const b = parts(x.path); return (write.maybe || x.method === write.method) && a.length === b.length && a.every((s, i) => s === b[i] || (loose && i > 2 && b[i] === ':x')) }); if (r) return r } return null }
  return near(false) ?? near(true)
}
/** What a press adds to every write; one hook of the server reads them for all routes. */
const PRESS = ['pressId', 'stopWindow']
export interface Checked { faults: string[]; /** Seen, but a part of the body has no names on one of the two sides. */ blind: string[]; seen: number }
/** Without its line, which moves with every change of the file. */
export const named = (line: string): string => line.replace(/^(\S+?):\d+ /, '$1 ')
/** The place of a line: file, method and address. */
export const placeOf = (line: string): string => named(line).split(': ')[0]!
const bare = (s: Shape): Shape => (s.t === 'any of' ? { ...s, of: s.of!.map(bare) } : s.k ? { ...s, k: Object.fromEntries(Object.entries(s.k).filter(([k]) => !PRESS.includes(k))) } : s)
export function check(writes: readonly Write[], routes: readonly Route[]): Checked {
  const out: Checked = { faults: [], blind: [], seen: 0 }
  for (const w of writes) {
    const r = routeFor(w, routes), at = `${w.at} ${w.method} ${w.path}`
    if (!r) { if (!w.maybe) out.faults.push(`${at}: the server has no such route`); continue }
    out.seen++
    if (!w.body) { const need = Object.entries(r.body?.t === 'object' ? r.body.k ?? {} : {}).filter(([, v]) => !v.opt && v.t !== 'open').map(([k]) => k); if (need.length) out.faults.push(`${at}: nothing is sent, the server needs ${need.join(', ')} (${r.at})`); continue }
    if (!r.body) { if (w.body.t !== 'object' || Object.keys(w.body.k ?? {}).length || w.body.rest) out.blind.push(`${at}: the code of the server does not say what it takes (${r.at})`); continue }
    out.faults.push(...misfits(bare(w.body), r.body).map((m) => `${at}: ${m} (${r.at})`))
    const spots = blindSpots(w.body); if (spots.length) out.blind.push(`${at}: the page does not say what is in ${spots.join(', ')}`)
  }
  return out
}

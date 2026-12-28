/** What a body holds, on both sides of a request. Only the test of the writes uses this folder (`writesFit.vitest.test.ts`). */
export interface Shape {
  /** 'object' · 'list' · 'words' (one of `v`) · 'any of' (one of `of`) · 'string', 'number', 'boolean' · 'open' (nobody can say). */
  t: string
  k?: Record<string, Shape>
  el?: Shape
  of?: Shape[]
  v?: Array<string | number | boolean>
  /** Any other name may stand there too, with this. */
  rest?: Shape
  opt?: boolean
  nul?: boolean
  /** The server refuses a name that it does not know. Else it drops it in silence, which is worse: the page says "saved". */
  strict?: boolean
}
export const OPEN: Shape = { t: 'open' }

const each = (s: Shape): Shape[] => (s.t === 'any of' ? (s.of ?? []).flatMap(each) : [s])
const KIND: Readonly<Record<string, string>> = { string: 'a text', number: 'a number', boolean: 'yes or no', list: 'a list', object: 'a group' }
const kindOf = (s: Shape): string | undefined => KIND[s.t === 'words' ? typeof s.v?.[0] : s.t]

/** What does not fit, in words. Empty: all of it fits, as far as both sides say what they are. */
export function misfits(sent: Shape, taken: Shape, at = 'body'): string[] {
  const ways = each(taken)
  if (!ways.length || ways.some((w) => w.t === 'open')) return []
  return [...new Set(each(sent).flatMap((s) => (s.t === 'open' ? [] : ways.map((w) => one(s, w, at)).sort((a, b) => a.length - b.length)[0]!)))]
}
function one(s: Shape, w: Shape, at: string): string[] {
  if (s.t === 'object' && w.t === 'object') {
    const has = s.k ?? {}, takes = w.k ?? {}
    return [
      ...Object.entries(has).flatMap(([k, v]) => (takes[k] ? misfits(v, takes[k], `${at}.${k}`) : w.rest ? misfits(v, w.rest, `${at}.${k}`) : [`${at}.${k}: the server ${w.strict ? 'refuses this name' : 'does not read this name'}`])),
      ...Object.entries(takes).flatMap(([k, v]) => (has[k] || v.opt || v.t === 'open' || s.rest ? [] : [`${at}.${k}: the server needs it, and it is not sent`])),
    ]
  }
  if (s.t === 'list' && w.t === 'list') return misfits(s.el ?? OPEN, w.el ?? OPEN, `${at}[]`)
  if (s.t === 'words' && w.t === 'words' && kindOf(s) === kindOf(w)) { const no = s.v!.filter((v) => !w.v!.includes(v)); return no.length ? [`${at}: the server does not know ${no.map((v) => `“${v}”`).join(', ')}`] : [] }
  const a = kindOf(s), b = kindOf(w)
  return a && b && a !== b ? [`${at}: ${a} is sent, the server wants ${b}`] : []
}
/** Where a body does not say its names: the check is blind there. */
export const blindSpots = (s: Shape, at = 'body'): string[] => [
  ...(s.t === 'open' ? [at] : []), ...(s.rest && blindSpots(s.rest).length ? [`${at}.*`] : []),
  ...Object.entries(s.k ?? {}).flatMap(([k, v]) => blindSpots(v, `${at}.${k}`)), ...(s.el ? blindSpots(s.el, `${at}[]`) : []), ...(s.of ?? []).flatMap((x) => blindSpots(x, at)),
]

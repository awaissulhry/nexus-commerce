import type { z } from 'zod'
import type { AnsweringRoute } from '../answers/routes'
import type { Prop, Shape, WebAsk } from './calls'

/**
 * Does the API take what the web asks? Each word of a query and of a body is held against the route's own contract (zod). A fault is what the
 * contract refuses whatever a person typed: a word it does not know, one it needs and does not get, an empty value (`null`) where it takes none, a
 * word outside its list, another kind of value. A length or a pattern is no fault: that is the person's text.
 */
export interface Fault {
  /** `size`, `lines[].size` … */
  readonly at: string
  readonly what: string
  /** The value may also come without it (an optional field, one of several callers). */
  readonly perhaps: boolean
  readonly from: string
}
type Any = any
const defOf = (schema: Any): Any => schema?._zod?.def ?? {}
const takes = (schema: z.ZodType, value: unknown): boolean => {
  try {
    return schema.safeParse(value).success
  } catch {
    return true
  }
}

interface Inner {
  readonly schema: Any
  readonly def: Any
}
/** The rule inside the wrappers; null: it takes anything, or decides in code. */
function inner(schema: Any): Inner | null {
  let one = schema
  for (let deep = 0; deep < 20 && one; deep += 1) {
    const def = defOf(one)
    if (['optional', 'nullable', 'default', 'prefault', 'readonly', 'nonoptional'].includes(def.type)) one = def.innerType
    else if (def.type === 'lazy') one = def.getter()
    else if (def.type === 'pipe') one = defOf(def.in).type === 'transform' ? def.out : def.in
    else if (['catch', 'any', 'unknown', 'transform', 'custom', 'success', 'promise'].includes(def.type)) return null
    else return { schema: one, def }
  }
  return null
}
/** A pipe that first turns the value into another in code: only its words count, never its kind. */
function turned(schema: Any): boolean {
  let one = schema
  for (let deep = 0; deep < 20 && one; deep += 1) {
    const def = defOf(one)
    if (def.type === 'pipe') return defOf(def.in).type === 'transform' || turned(def.in)
    if (!def.innerType) return false
    one = def.innerType
  }
  return false
}

const optionsOf = (shape: Shape): readonly Shape[] => (shape.t === 'either' ? shape.of : [shape])
const say = (shape: Shape): string => (shape.t === 'word' ? JSON.stringify(shape.value) : shape.t === 'list' ? 'a list' : shape.t === 'object' ? 'an object' : `a ${shape.t}`)

function check(shape: Shape, schema: Any, at: string, query: boolean, perhaps: boolean, from: string, out: Fault[], deep = 0): void {
  if (deep > 9) return
  // `[]`: a list of nothing asks nothing.
  const options = optionsOf(shape)
  for (const option of options) one(option, schema, at, query, perhaps || options.length > 1, from, out, deep)
}

function one(shape: Shape, schema: Any, at: string, query: boolean, perhaps: boolean, from: string, out: Fault[], deep: number): void {
  const fault = (what: string) => void out.push({ at, what, perhaps, from: shape.t === 'object' ? shape.at : from })
  if (shape.t === 'any') return
  if (shape.t === 'undefined' || (query && shape.t === 'word' && shape.value === null)) {
    if (!takes(schema, undefined)) out.push({ at, what: 'is needed and does not come', perhaps, from })
    return
  }
  if (shape.t === 'word' && shape.value === null) {
    if (!takes(schema, null)) fault('comes empty (null)')
    return
  }
  const rule = inner(schema)
  if (!rule) return
  const { def } = rule
  if (def.type === 'union') {
    let best: Fault[] | null = null
    for (const option of def.options as Any[]) {
      const tried: Fault[] = []
      one(shape, option, at, query, perhaps, from, tried, deep)
      if (tried.length === 0) return
      const mark = def.discriminator && shape.t === 'object' ? shape.props.get(def.discriminator)?.shape : undefined
      const own = mark?.t === 'word' ? takes(defOf(inner(option)?.schema).shape?.[def.discriminator] ?? option, mark.value) : false
      if (own) {
        best = tried
        break
      }
      if (best === null || tried.length < best.length) best = tried
    }
    out.push(...(best ?? []))
    return
  }
  if (def.type === 'intersection') return
  if (shape.t === 'object') {
    if (def.type === 'record') return
    if (def.type !== 'object') return turned(schema) ? undefined : fault(`is ${say(shape)}, wanted ${def.type}`)
    fields(shape, rule, at, query, perhaps, out, deep)
    return
  }
  if (turned(schema) && shape.t !== 'word') return
  if (shape.t === 'list') {
    if (query) return fault('is a list')
    if (def.type === 'array') return check(shape.of, def.element, `${at}[]`, query, perhaps, from, out, deep + 1)
    if (def.type !== 'set' && def.type !== 'tuple') fault(`is a list, wanted ${def.type}`)
    return
  }
  if (shape.t === 'word') {
    const value = query ? String(shape.value) : shape.value
    if (def.type === 'enum' || def.type === 'literal' || def.type === 'boolean' || def.type === 'number' || (def.type === 'string' && typeof value !== 'string') || ['array', 'object'].includes(def.type)) {
      if (!takes(schema, value)) fault(`is ${JSON.stringify(value)}: ${def.type === 'enum' || def.type === 'literal' ? 'not one of its words' : `wanted ${def.type}`}`)
    }
    return
  }
  const kind = query ? 'string' : shape.t
  if (def.type === 'array' || def.type === 'object') return fault(`is ${say(shape)}, wanted ${def.type}`)
  if ((def.type === 'number' || def.type === 'boolean') && def.type !== kind && !def.coerce) return fault(`is ${query ? 'text (a query is always text)' : say(shape)}, wanted ${def.type}`)
  if (def.type === 'string' && kind !== 'string' && !def.coerce) return fault(`is ${say(shape)}, wanted text`)
  if (def.type === 'enum' && kind === 'string' && shape.t === 'string') return fault('is any text, wanted one of its words')
}

function fields(shape: Extract<Shape, { t: 'object' }>, rule: Inner, at: string, query: boolean, perhaps: boolean, out: Fault[], deep: number): void {
  const known = rule.def.shape as Record<string, Any>
  const catchall = rule.def.catchall ? defOf(rule.def.catchall).type : 'drop'
  const under = (name: string) => (at ? `${at}.${name}` : name)
  for (const [name, prop] of shape.props as ReadonlyMap<string, Prop>) {
    if (prop.shape.t === 'undefined') continue
    const wanted = known[name]
    if (!wanted) {
      if (query && prop.shape.t === 'word' && prop.shape.value === null) continue
      if (catchall === 'never') out.push({ at: under(name), what: 'is a word it does not know', perhaps: perhaps || prop.maybe, from: shape.at })
      else if (catchall === 'drop') out.push({ at: under(name), what: 'is a word it drops', perhaps: perhaps || prop.maybe, from: shape.at })
      continue
    }
    check(prop.shape, wanted, under(name), query, perhaps || prop.maybe, shape.at, out, deep + 1)
    if (prop.maybe && !takes(wanted, undefined)) out.push({ at: under(name), what: 'is needed and may not come', perhaps: true, from: shape.at })
  }
  for (const [name, wanted] of Object.entries(known)) if (!shape.props.has(name) && !takes(wanted, undefined)) out.push({ at: under(name), what: 'is needed and does not come', perhaps, from: shape.at })
}

/** The routes an address can belong to: `*` stands for one part. Fewest named parts first. */
export function routesOf(routes: readonly AnsweringRoute[], method: string | null, path: string): AnsweringRoute[] {
  const parts = path.split('?')[0]!.split('/')
  const fits = routes.filter((route) => {
    const own = route.url.split('/')
    return (method === null || route.method === method) && own.length === parts.length && own.every((part, index) => part.startsWith(':') || part === parts[index] || (parts[index]!.includes('*') && new RegExp(`^${parts[index]!.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`).test(part)))
  })
  const clash = (route: AnsweringRoute) => route.url.split('/').filter((part, index) => part !== parts[index] && !(part.startsWith(':') && parts[index]!.includes('*'))).length
  const least = Math.min(...fits.map(clash))
  return fits.filter((route) => clash(route) === least)
}

export interface Refused {
  readonly route: string
  readonly part: 'query' | 'body'
  readonly fault: Fault
}
/** What the API refuses of one call; `nowhere`: an address no route has. */
export function refusedOf(ask: WebAsk, routes: readonly AnsweringRoute[]): { refused: Refused[]; nowhere: string[] } {
  const nowhere: string[] = []
  const places = ask.to.flatMap(({ method, path }) => {
    if (path.startsWith('*')) return []
    const fits = routesOf(routes, method, path)
    if (fits.length === 0) nowhere.push(`${method} ${path}`)
    return fits.map((route) => ({ route, path }))
  })
  // Two routes can refuse a body with as many words each: the first by its address is named. In the order the checker gives them, which changes with
  // any file, the same request was another line from one day to the next.
  places.sort((a, b) => (a.route.url < b.route.url ? -1 : a.route.url > b.route.url ? 1 : 0))
  const refused: Refused[] = []
  const bodies: readonly (Shape | null)[] = ask.body?.t === 'either' ? ask.body.of : [ask.body]
  for (const body of bodies) {
    let best: Refused[] | null = null
    for (const { route, path } of places) {
      const made = held({ ...ask, body }, route, path, bodies.length > 1)
      if (best === null || made.length < best.length) best = made
    }
    refused.push(...(best ?? []))
  }
  return { refused, nowhere: nowhere.length === ask.to.length ? nowhere : [] }
}

function held(ask: WebAsk, route: AnsweringRoute, path: string, several: boolean): Refused[] {
  const made: Refused[] = []
  const hold = (part: 'query' | 'body', shape: Shape | null, schema: Any) => {
    const out: Fault[] = []
    const none = shape === null || shape.t === 'undefined'
    if (!schema) {
      if (shape && shape.t === 'object' && shape.props.size > 0) out.push({ at: [...shape.props.keys()].join(), what: 'goes to a route that takes none', perhaps: several, from: shape.at })
    } else if (!none) check(shape!, schema, '', part === 'query', several && part === 'body', ask.at, out)
    else if (!takes(schema, part === 'query' ? {} : undefined)) out.push({ at: '', what: 'is needed and does not come at all', perhaps: several, from: ask.at })
    for (const fault of out) made.push({ route: `${route.method} ${route.url}`, part, fault })
  }
  // Words written into the address itself count as its query.
  const written = path.includes('?') ? [...new URLSearchParams(path.split('?')[1])] : []
  const added = new Map<string, Prop>(written.filter(([name]) => name !== '*').map(([name, value]) => [name, { shape: value.includes('*') ? { t: 'string' as const } : { t: 'word' as const, value }, maybe: false }]))
  // A query that is not there is an empty one.
  const bare = (shape: Shape | null): Shape | null => (shape?.t === 'undefined' ? null : shape?.t === 'either' ? { t: 'either', of: shape.of.map((entry) => bare(entry) ?? { t: 'object', props: new Map(), at: ask.at }) } : shape)
  hold('query', added.size > 0 ? { t: 'object', props: new Map([...added, ...(ask.query?.t === 'object' ? ask.query.props : [])]), at: ask.at } : bare(ask.query), route.querystring)
  if (route.method !== 'GET') hold('body', ask.body, route.body)
  return made
}

/**
 * ISR v2 W0-3 — the address of an area's ONE window (DetailModal), lifted from Outbound v2's `orderParam.ts`:
 * `?<key>=<id>` opens the window on a row, `&<tabKey>=` names its tab, and `with` keys (Outbound: `parcel`) only mean
 * something while it is open. Old keys still open the right window: a `rename` key holds the same id under an old name
 * (Outbound `?drawer=`); a `lookup` key holds another id the host first reads to find the row (Outbound `?id=<shipment>`).
 *
 * Pure functions: the tests import them in Node; `WindowHost` reads and writes the address through them.
 */

export type SearchInput = string | URLSearchParams | Record<string, string | string[] | undefined>

export interface WindowSpec {
  /** The key that opens the window: `order`, `shipment`, `sku`, `po` … */
  key: string
  /** Keys that only mean something while the window is open (dropped with it). */
  with?: readonly string[]
  /** The key of the window's tab. Default `tab`; `section` where the page's own tabs already use `tab`. */
  tabKey?: string
  /** Old keys, read only while no window is open; always dropped when the address is written. */
  legacy?: readonly { key: string; resolve: 'rename' | 'lookup' }[]
}

export interface WindowParam {
  /** The row the window shows; null: closed. */
  id: string | null
  /** The `with` keys' values (only with an id). */
  extras: Record<string, string | null>
  /** The window's tab (only with an id). */
  tab: string | null
  /** The first old key found while closed: the host replaces it. */
  legacy: { key: string; value: string; resolve: 'rename' | 'lookup' } | null
}

export function toParams(input: SearchInput): URLSearchParams {
  if (input instanceof URLSearchParams) return new URLSearchParams(input)
  if (typeof input === 'string') return new URLSearchParams(input.startsWith('?') ? input.slice(1) : input)
  const out = new URLSearchParams()
  for (const [key, value] of Object.entries(input)) {
    const first = Array.isArray(value) ? value[0] : value
    if (typeof first === 'string') out.set(key, first)
  }
  return out
}

const clean = (value: string | null): string | null => (value && value.trim() ? value.trim() : null)
const tabKeyOf = (spec: WindowSpec) => spec.tabKey ?? 'tab'

export function parseWindowParam(spec: WindowSpec, search: SearchInput): WindowParam {
  const p = toParams(search)
  const id = clean(p.get(spec.key))
  const extras: Record<string, string | null> = {}
  for (const key of spec.with ?? []) extras[key] = id ? clean(p.get(key)) : null
  let legacy: WindowParam['legacy'] = null
  if (!id) {
    for (const old of spec.legacy ?? []) {
      const value = clean(p.get(old.key))
      if (value) { legacy = { key: old.key, value, resolve: old.resolve }; break }
    }
  }
  return { id, extras, tab: id ? clean(p.get(tabKeyOf(spec))) : null, legacy }
}

/**
 * The query with the window on `id` (and its `extras`, `tab`), or closed when `id` is null. The window's keys and every
 * old key always go first; every other key stays where it was. Returns the query without '?', '' when empty.
 */
export function withWindow(
  spec: WindowSpec, search: SearchInput, id: string | null,
  extras?: Record<string, string | null | undefined>, tab?: string | null,
): string {
  const p = toParams(search)
  for (const key of [spec.key, ...(spec.with ?? []), tabKeyOf(spec), ...(spec.legacy ?? []).map(l => l.key)]) p.delete(key)
  if (id) {
    p.set(spec.key, id)
    for (const key of spec.with ?? []) { const value = extras?.[key]; if (value) p.set(key, value) }
    if (tab) p.set(tabKeyOf(spec), tab)
  }
  return p.toString()
}

/** `path` with the window open on `id` (workspace-free in, workspace-free out; the app's Link adds `/w/<id>`). */
export function windowHref(spec: WindowSpec, path: string, id: string, extras?: Record<string, string | null | undefined>, tab?: string | null): string {
  const [base, query = ''] = path.split('?')
  const qs = withWindow(spec, query, id, extras, tab)
  return qs ? `${base}?${qs}` : base
}

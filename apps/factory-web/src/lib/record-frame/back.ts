/**
 * owb-of5 step 1 (design plan § 5p point 2 "Back goes where you came from") — the band's Back SAYS where it goes ("‹ Orders",
 * "‹ Seed Racing", "‹ Design desk") and goes there, on the tab the person was on. Pure: the page before this one in the tab's own
 * history (use-back.ts reads it) → the place to go back to; nothing before (a link from outside, a new tab) → null, and the page's
 * band keeps its list ("‹ Orders"). A change of tab on the same page is not a step: entries of this same record are skipped.
 */

/** Where Back goes: the address (path + search, the tab kept), what it is, and the name a customer page carries. */
export interface BackPlace {
  readonly href: string
  readonly kind: BackKind
  /**
   * The place's own name: the name it gave itself when it was open (owr-b-59, place-names.ts: an order's number, a customer's name,
   * a menu page's label), or this order's customer's; absent: the kind's word says it.
   */
  readonly name?: string
}

export const BACK_KINDS = ['orders', 'customer', 'customers', 'designDesk', 'incoming', 'readyToShip', 'today', 'order', 'page'] as const
export type BackKind = (typeof BACK_KINDS)[number]

export interface BackInput {
  /** The office prefix of the page (`/w/<company>`). */
  readonly prefix: string
  /**
   * This record's own address (`/w/<company>/sales/orders/<id>`): an entry of the same path is a change of tab, never a step back.
   * owr-b-56: a record that is a QUERY on a shared page (`/w/<company>/people/structure?person=<id>`) gives that query too — an entry
   * is this same record when its path is the same AND it carries every one of those values (another tab of it still is; the unit
   * the person was opened from is not).
   */
  readonly here: string
  /** The order's customer: a step back to ITS page says its name. */
  readonly customer?: { readonly id: string; readonly name: string } | null
}

/** The page parts this band names (after the prefix); anything else of the office is "Back" (still the right address). */
const PLACES: readonly { readonly test: RegExp; readonly kind: BackKind }[] = [
  { test: /^\/sales\/orders\/?$/, kind: 'orders' },
  { test: /^\/sales\/orders\/[^/]+\/?$/, kind: 'order' },
  { test: /^\/sales\/customers\/?$/, kind: 'customers' },
  { test: /^\/sales\/customers\/[^/]+\/?$/, kind: 'customer' },
  { test: /^\/home\/design-desk\/?$/, kind: 'designDesk' },
  { test: /^\/sales\/incoming(?:\/.*)?$/, kind: 'incoming' },
  { test: /^\/warehouse\/ready-to-ship\/?$/, kind: 'readyToShip' },
  { test: /^\/home\/today\/?$/, kind: 'today' },
]

/**
 * The place to go back to among `previous` (newest first, absolute or root-relative addresses): the first one that is not this same
 * record and lies inside this office (`prefix`); null when none does.
 */
export function backPlaceOf(previous: readonly (string | null | undefined)[], input: BackInput): BackPlace | null {
  const here = new URL(input.here, 'http://office.invalid')
  const herePath = here.pathname.replace(/\/+$/, '') || '/'
  const sameRecord = (path: string, url: URL): boolean => path === herePath && [...here.searchParams].every(([key, value]) => url.searchParams.get(key) === value)
  for (const raw of previous) {
    if (!raw) continue
    let url: URL
    try {
      url = new URL(raw, 'http://office.invalid')
    } catch {
      continue
    }
    const path = url.pathname.replace(/\/+$/, '') || '/'
    if (sameRecord(path, url)) continue // a change of tab on this same record is not a step
    // owr-b-57: the prefix itself is inside too (the portal's Home is `/p/<party>`)
    if (path !== input.prefix && !path.startsWith(`${input.prefix}/`)) return null // another company, the portal, outside: the band's list
    const rest = path.slice(input.prefix.length)
    const href = `${path}${url.search}`
    const place = PLACES.find((entry) => entry.test.test(rest))
    if (!place) return { href, kind: 'page' }
    if (place.kind === 'customer') {
      const id = decodeURIComponent(rest.split('/')[3] ?? '')
      return input.customer && id === input.customer.id ? { href, kind: 'customer', name: input.customer.name } : { href, kind: 'customers' }
    }
    return { href, kind: place.kind }
  }
  return null
}

/**
 * owr-b-58 (FINISH row 1, part 3) — the office frame's own rule for a band that gives a plain Back link (`<Link href={list}>word</Link>`):
 * where it goes now. Null: the page's own link stays as it is — nothing before, or the record is a QUERY on its own Back's page (its
 * address cannot name it: `here` would be the list itself). `ownWord`: the place IS the page's own Back place (its list with the tab
 * or filter the person had), so the page's own word stays; else the place's word.
 */
export function cameFromBack(ownHref: string, pathname: string, place: BackPlace | null): { readonly href: string; readonly ownWord: boolean } | null {
  const pathOf = (href: string) => new URL(href, 'http://office.invalid').pathname.replace(/\/+$/, '') || '/'
  const own = pathOf(ownHref)
  if (!place || own === pathOf(pathname)) return null
  return { href: place.href, ownWord: pathOf(place.href) === own }
}

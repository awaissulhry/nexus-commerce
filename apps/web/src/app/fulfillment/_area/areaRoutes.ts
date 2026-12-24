/**
 * ISR v2 W0-2 — the route table of ONE fulfillment area (Outbound, Inbound, Stock, Replenishment), lifted from Outbound
 * v2's `outboundRoutes.ts`. An area gives its rows and groups (`AreaDef`); `areaTable` derives from the `live` rows the
 * menu rows, the crumbs, the page title, the frame kind and the Cmd+K commands.
 *
 * A row is `live` only when its page exists and works (honest UI: no row leads to an empty page). `liveRoutes.vitest`
 * pins "live ⇔ page.tsx on disk" for every area table.
 *
 * Crumbs follow the boards: "Fulfillment › <Area>" on the area's home (the row at the area root), "› <row>" on a work
 * page, "› <group> › <row>" in a group that shows as a crumb, a parent row before its child, and a last crumb for a page
 * under a row. A page may name its own last crumb; the shell passes it.
 *
 * Framework-free (no React): the tests import it in Node.
 */
import type { LucideIcon } from 'lucide-react'
import type { NavBadgeTone } from '@/design-system/patterns/navBadgeTone'

export type AreaFrameKind = 'sheet' | 'page'

export interface AreaSubPage {
  /** A path under the row's own path, starting with '/'. A segment `[x]` matches any one segment. */
  match: string
  /** The last crumb (and the title while the page names none). */
  label: string | ((path: string) => string)
  frame?: AreaFrameKind
}

export interface AreaRoute<Id extends string = string, Group extends string = string, Count extends string = string> {
  id: Id
  label: string
  /** Workspace-free path of the row's own page. */
  path: string
  group: Group
  icon: LucideIcon
  /** The frame the page draws in (AreaFrame kind). A sub-page may say otherwise. */
  frame: AreaFrameKind
  /** The permission the API checks for the page's own read (apps/api permissions-manifest.ts). */
  permission: string
  /** The page exists and works: the row is in the menu, the crumbs and Cmd+K. */
  live: boolean
  /** "Later" on the board's menu row (a page that holds what Nexus cannot do yet). */
  badge?: 'later'
  /** A smaller line under the menu row's label (Stock board S00: "Read only", "Stockouts · slow movers · write-off"). */
  description?: string
  /**
   * The row is a tab of the area's phone bottom bar (Stock board S00P: Stock · Transfers · Counts · Lots · More), with
   * this word under its icon. At most 4 rows; More opens the area menu. No row has it: no bottom bar.
   */
  phoneTab?: string
  /** The menu count this row shows (only when > 0). */
  count?: Count
  countTone?: NavBadgeTone
  /** The row this one sits under in the crumbs (FBA shipments › FNSKU labels). */
  parent?: Id
  /** The row owns its own address only, never the pages under it (the home at the area root). */
  exact?: boolean
  subPages?: readonly AreaSubPage[]
  /** The Cmd+K command. `chord` keeps the keys people already know (g f, g k). */
  palette?: { label: string; chord?: string; keywords?: string }
  /** More Cmd+K commands into views of the row's own page (`query` is added to its path). */
  morePalette?: readonly { id: string; label: string; query: Record<string, string>; keywords?: string }[]
}

export interface AreaGroup<Group extends string = string> {
  id: Group
  label: string
  /** The group's name stays off the screen (a screen reader still hears it). */
  hideLabel: boolean
  /** The group shows as a crumb (the boards: "Amazon ships", "Settings"). */
  crumb: boolean
}

export interface AreaDef<Id extends string = string, Group extends string = string, Count extends string = string> {
  /** The area's key: Cmd+K ids are `goto-<key>-<row id>`. */
  key: string
  /** Where the area lives (workspace-free), e.g. /fulfillment/outbound. */
  root: string
  title: string
  subtitle: string
  /** Every row, in menu order. */
  routes: readonly AreaRoute<Id, Group, Count>[]
  /** The menu groups, in order. */
  groups: readonly AreaGroup<Group>[]
  /**
   * `low`: ONE 48 px row holds the area's name, its live pages as visible tabs and the page's buttons (the rebuild's
   * areas: Messages, Orders, Pricing, Insights, Content, Channels). Default: the page header with crumbs, title and
   * subtitle (Fulfillment's four areas).
   */
  band?: 'low'
  /** `false`: the low band shows "Area › Page" and the page's one sentence instead of tabs (Settings: its pages stand in a list at the left). */
  bandTabs?: false
  /** Menu groups after the area's own: doors to other places (Replenishment board R00: Amazon, Elsewhere in Nexus). */
  menuExtras?: readonly AreaMenuExtra[]
}

/** A menu row that leads out of the area (never the current page). */
export interface AreaMenuLink {
  label: string
  /** Workspace-free address. Hidden from a person without the page permission of where it goes. */
  href: string
  icon?: LucideIcon
  description?: string
}

/** A menu group after the area's own groups: a link card, outside links, or both (card first). */
export interface AreaMenuExtra {
  id: string
  label: string
  /** A small card (R00 "Send to FBA"): title, words and one action link. */
  card?: { title: string; words: string; action: string; href: string }
  links?: readonly AreaMenuLink[]
}

export interface AreaLocation<R extends AreaRoute = AreaRoute> {
  /** The route that owns the address (live or not). */
  route: R
  /** The sub-page under it, when the address is one. */
  subPage?: AreaSubPage
  /** The address is the route's own page. */
  onRoute: boolean
}

export interface AreaCrumb {
  label: string
  /** Absent: words, no link. */
  href?: string
  /** This crumb is the page shown (aria-current). */
  current: boolean
}

export interface AreaCommand {
  id: string
  label: string
  href: string
  icon: LucideIcon
  chord?: string
  keywords?: string
  /** The row's own permission (the API's read rule): Cmd+K hides the command without it, like the area menu. */
  permission: string
}

/** The path of a (workspace-free) address without its query, hash and trailing slash. */
export function areaPath(address: string): string {
  return address.split(/[?#]/)[0].replace(/\/+$/, '') || '/'
}

/** `path` is `prefix` or a page under it. Never a bare prefix: `/fulfillment/outbound` does not own `/fulfillment/outboundx`. */
function under(prefix: string, path: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`)
}

function labelOf(sub: AreaSubPage, path: string): string {
  return typeof sub.label === 'function' ? sub.label(path) : sub.label
}

export interface AreaTable<Id extends string, Group extends string, Count extends string> {
  def: AreaDef<Id, Group, Count>
  route(id: Id): AreaRoute<Id, Group, Count>
  liveRoutes(): AreaRoute<Id, Group, Count>[]
  href(id: Id, query?: Record<string, string | undefined>): string
  location(address: string): AreaLocation<AreaRoute<Id, Group, Count>> | undefined
  /** The LIVE menu row an address belongs to. None → undefined. */
  find(address: string): AreaRoute<Id, Group, Count> | undefined
  crumbTrail(address: string, lastLabel?: string): AreaCrumb[]
  title(address: string): string
  frame(address: string): AreaFrameKind
  commands(): AreaCommand[]
}

const TABLES = new WeakMap<AreaDef, AreaTable<string, string, string>>()

/** The derived reads of one area's table (built once per area). */
export function areaTable<Id extends string, Group extends string, Count extends string>(
  def: AreaDef<Id, Group, Count>,
): AreaTable<Id, Group, Count> {
  const known = TABLES.get(def as AreaDef)
  if (known) return known as unknown as AreaTable<Id, Group, Count>
  const table = buildTable(def)
  TABLES.set(def as AreaDef, table as unknown as AreaTable<string, string, string>)
  return table
}

function buildTable<Id extends string, Group extends string, Count extends string>(
  def: AreaDef<Id, Group, Count>,
): AreaTable<Id, Group, Count> {
  type Route = AreaRoute<Id, Group, Count>
  const byId = new Map<Id, Route>(def.routes.map(route => [route.id, route]))
  const isHome = (route: Route) => route.path === def.root

  const route = (id: Id): Route => {
    const found = byId.get(id)
    if (!found) throw new Error(`Unknown ${def.key} route ${id}`)
    return found
  }
  const liveRoutes = () => def.routes.filter(r => r.live)

  /** The sub-page `rest` (the path after the row's own, '/…') is, or undefined. `[x]` matches one segment. */
  const matchSubPage = (r: Route, rest: string): AreaSubPage | undefined => {
    const parts = rest.split('/').filter(Boolean)
    return r.subPages?.find(sub => {
      const want = sub.match.split('/').filter(Boolean)
      return want.length === parts.length && want.every((w, i) => (w.startsWith('[') && w.endsWith(']')) || w === parts[i])
    })
  }

  /** How long the path a route claims `path` with is (0: it does not). The longest claim wins. */
  const claim = (r: Route, path: string): number => {
    if (r.exact) return path === r.path ? r.path.length : 0
    return under(r.path, path) ? r.path.length : 0
  }

  const location = (address: string): AreaLocation<Route> | undefined => {
    const path = areaPath(address)
    let best: Route | undefined
    let bestLength = 0
    for (const r of def.routes) {
      const length = claim(r, path)
      if (length > bestLength) { best = r; bestLength = length }
    }
    if (!best) return undefined
    const onRoute = path === best.path
    return { route: best, onRoute, subPage: onRoute ? undefined : matchSubPage(best, path.slice(best.path.length)) }
  }

  /** The first live row of a group: where its crumb goes. */
  const groupHref = (group: Group): string => def.routes.find(r => r.group === group && r.live)?.path ?? def.root

  return {
    def,
    route,
    liveRoutes,

    /** A row's address, workspace-free, with the query parts that have a value. */
    href(id, query) {
      const path = route(id).path
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined && value !== '') params.set(key, value)
      const qs = params.toString()
      return qs ? `${path}?${qs}` : path
    },

    location,

    find(address) {
      const at = location(address)
      return at?.route.live ? at.route : undefined
    },

    /**
     * The crumbs for a (workspace-free) address, as the boards draw them. `lastLabel` names the last crumb of a sub-page
     * when the page knows better. On a row's own page it adds a last crumb for a view the page opened by its query
     * (`?batch=` → "Pick lists › B-0912"); the row's crumb then links back.
     */
    crumbTrail(address, lastLabel) {
      const path = areaPath(address)
      const at = location(address)
      const trail: AreaCrumb[] = [
        // Words, no link: "Fulfillment" is no page of its own any more (its tiles only repeated the menu; `/fulfillment` leads to Today).
        { label: 'Fulfillment', current: false },
        { label: def.title, href: def.root, current: path === def.root },
      ]
      if (!at || isHome(at.route) || !at.route.live) return trail

      const group = def.groups.find(g => g.id === at.route.group)
      if (group?.crumb) trail.push({ label: group.label, href: groupHref(group.id), current: false })
      const parent = at.route.parent ? route(at.route.parent) : undefined
      if (parent?.live) trail.push({ label: parent.label, href: parent.path, current: false })
      const queryView = !at.subPage && at.onRoute && !!lastLabel
      trail.push({ label: at.route.label, href: at.route.path, current: at.onRoute && !queryView })
      if (queryView) trail.push({ label: lastLabel!, href: path, current: true })
      if (at.subPage) trail.push({ label: lastLabel ?? labelOf(at.subPage, path), href: path, current: true })
      return trail
    },

    /** The page's title when it names none (a loading page): the last crumb's words, else the area's title. */
    title(address) {
      const at = location(address)
      if (!at) return def.title
      if (isHome(at.route)) return at.route.label
      if (!at.route.live) return def.title
      return at.subPage ? labelOf(at.subPage, areaPath(address)) : at.route.label
    },

    /** The frame a (workspace-free) address draws in: the sub-page's, else its row's; 'page' when no row owns it. */
    frame(address) {
      const at = location(address)
      if (!at) return 'page'
      return at.subPage?.frame ?? at.route.frame
    },

    /** The Cmd+K commands of the area: one per live row with a palette entry, in menu order. */
    commands() {
      return liveRoutes().flatMap(r => [
        ...(r.palette
          ? [{ id: `goto-${def.key}-${r.id}`, label: r.palette.label, href: r.path, icon: r.icon, chord: r.palette.chord, keywords: r.palette.keywords, permission: r.permission }]
          : []),
        ...(r.morePalette ?? []).map(m => ({ id: `goto-${def.key}-${m.id}`, label: m.label, href: `${r.path}?${new URLSearchParams(m.query).toString()}`, icon: r.icon, keywords: m.keywords, permission: r.permission })),
      ])
    },
  }
}

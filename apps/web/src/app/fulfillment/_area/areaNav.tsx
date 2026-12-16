/**
 * ISR v2 W0-2 — the menu panel of a fulfillment area (lifted from Outbound v2's outbound-nav, outbound-navigation and
 * outboundCounts). The panel the heading button opens draws the area table's live rows (`areaRoutes.ts`); add or move a
 * page in the area's table and the panel, the crumbs and Cmd+K follow.
 *
 * Only `live` rows are drawn (honest UI: no row leads to an empty page). Rows a person may not open are dropped, and a
 * group left empty is dropped with them. Native links keep the business (`/w/<id>/…`), so a copied link or a new tab
 * opens the same business; exactly one row is the current page.
 */
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import type { NavBadgeTone } from '@/design-system/patterns/navBadgeTone'
import type { WorkspaceNavGroup, WorkspaceNavItem } from '@/design-system/patterns/WorkspaceSubheader'
import { navPagePermission } from '@/lib/auth/nav-permissions'
import { withoutWorkspace, workspaceFromPath, workspaceHref } from '@/lib/workspaces/paths'
import { areaTable, type AreaDef, type AreaMenuExtra } from './areaRoutes'

export interface AreaNavItem<Id extends string = string, Count extends string = string> {
  id: Id
  label: string
  /** Where the row goes (workspace-free). */
  href: string
  icon: LucideIcon
  /** The permission the API checks for this page's read. */
  permission: string
  /** "Later" on the row. */
  badge?: 'later'
  count?: Count
  countTone?: NavBadgeTone
  description?: string
}

export interface AreaNavGroup<Id extends string = string, Count extends string = string> {
  id: string
  /** Always a name for a screen reader, even when `hideLabel` keeps it off the screen. */
  label: string
  hideLabel?: boolean
  items: readonly AreaNavItem<Id, Count>[]
}

/** The menu counts, by the rows' `count` key. A count shows only above 0. */
export type AreaCounts<Count extends string = string> = Partial<Record<Count, number>>

/** What a menu row shows: the count above 0, else nothing (an unknown count shows no count). */
export function countBadge<Count extends string>(counts: AreaCounts<Count>, key: Count | undefined): number | undefined {
  const value = key ? counts[key] : undefined
  return value !== undefined && value > 0 ? value : undefined
}

interface AreaNavModel<Id extends string, Count extends string> {
  groups: readonly AreaNavGroup<Id, Count>[]
  find(address: string): AreaNavItem<Id, Count> | undefined
}

const MODELS = new WeakMap<AreaDef, AreaNavModel<string, string>>()

/** The area's menu rows (live rows only, in menu order; a group with none is left out) and its row finder. */
export function areaNavModel<Id extends string, Group extends string, Count extends string>(
  def: AreaDef<Id, Group, Count>,
): AreaNavModel<Id, Count> {
  const known = MODELS.get(def as AreaDef)
  if (known) return known as unknown as AreaNavModel<Id, Count>
  const table = areaTable(def)
  const items = new Map<Id, AreaNavItem<Id, Count>>(table.liveRoutes().map(route => [route.id, {
    id: route.id, label: route.label, href: route.path, icon: route.icon, permission: route.permission,
    badge: route.badge, count: route.count, countTone: route.countTone, description: route.description,
  }]))
  const model: AreaNavModel<Id, Count> = {
    groups: def.groups.map(group => ({
      id: group.id,
      label: group.label,
      hideLabel: group.hideLabel,
      items: def.routes.filter(route => route.group === group.id && route.live).map(route => items.get(route.id)!),
    })).filter(group => group.items.length > 0),
    /** The ONE menu row a (workspace-free) address belongs to, query included. None → undefined. */
    find(address) {
      const route = table.find(address)
      return route ? items.get(route.id) : undefined
    },
  }
  MODELS.set(def as AreaDef, model as unknown as AreaNavModel<string, string>)
  return model
}

/** May this person open the row? Its own permission (the API's read rule) and the page permission of where it goes. */
export function areaNavItemAllowed(item: AreaNavItem, has: (permission: string) => boolean): boolean {
  const page = navPagePermission(item.href.split(/[?#]/)[0])
  return (!item.permission || has(item.permission)) && (page === null || has(page))
}

/** How the shell draws a menu card (`AreaMenuExtra.card`; its `href` is workspace-free, the shell's link adds the business). */
export type AreaMenuCardRenderer = (card: NonNullable<AreaMenuExtra['card']>) => ReactNode

/**
 * The panel of the area's sub-sidebar (DS WorkspaceSubheader). `address` is the address WITH its business prefix, query
 * included. `counts`: the menu counts; a row shows its count only above 0. After the area's own groups come its
 * `menuExtras` (outside links, never current; a link the person may not open is dropped, and a card whose place they
 * may not open too); `renderCard` draws a card (none: the card is left out).
 */
export function buildAreaNavigation<Id extends string, Group extends string, Count extends string>(
  def: AreaDef<Id, Group, Count>,
  address: string,
  hasPermission?: (permission: string) => boolean,
  counts: AreaCounts<Count> = {},
  renderCard?: AreaMenuCardRenderer,
): WorkspaceNavGroup[] {
  const model = areaNavModel(def)
  const workspaceId = workspaceFromPath(address.split(/[?#]/)[0])
  const active = model.find(withoutWorkspace(address))
  const allowed = (item: AreaNavItem<Id, Count>) => !hasPermission || areaNavItemAllowed(item, hasPermission)
  const row = (item: AreaNavItem<Id, Count>): WorkspaceNavItem => {
    const Icon = item.icon
    const count = countBadge(counts, item.count)
    return {
      id: item.href,
      href: workspaceHref(workspaceId, item.href),
      label: item.label,
      icon: <Icon size={16} aria-hidden />,
      active: active === item,
      ...(item.description ? { description: item.description } : {}),
      // A count only above 0, in the row's tone (O-01: Ship queue blue, Shipments yellow, Tracking red).
      ...(count !== undefined ? { badge: count, badgeTone: item.countTone } : {}),
      // A row the board marks "Later" shows the neutral "Later" tag (lead RULING 03:54).
      ...(item.badge === 'later' ? { badge: 'Later' } : {}),
    }
  }
  const mayOpen = (href: string) => {
    if (!hasPermission) return true
    const page = navPagePermission(href.split(/[?#]/)[0])
    return page === null || hasPermission(page)
  }
  const own = model.groups.map(group => ({
    id: group.id,
    label: group.label,
    hideLabel: group.hideLabel,
    items: group.items.filter(allowed).map(row),
  })).filter(group => group.items.length > 0)
  const extras = (def.menuExtras ?? []).map((extra): WorkspaceNavGroup => {
    const card = extra.card && renderCard && mayOpen(extra.card.href)
      ? renderCard(extra.card)
      : undefined
    return {
      id: `extra-${extra.id}`,
      label: extra.label,
      items: (extra.links ?? []).filter(link => mayOpen(link.href)).map(link => {
        const Icon = link.icon
        return {
          id: link.href,
          href: workspaceHref(workspaceId, link.href),
          label: link.label,
          ...(Icon ? { icon: <Icon size={16} aria-hidden /> } : {}),
          ...(link.description ? { description: link.description } : {}),
        }
      }),
      ...(card != null ? { content: card } : {}),
    }
  }).filter(group => group.items.length > 0 || group.content != null)
  return [...own, ...extras]
}

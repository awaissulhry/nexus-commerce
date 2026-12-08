/**
 * The app shell's parts: the main-sidebar rail, the area-navigation manifest type and the crumbs above a page's title.
 * Re-exported by the patterns barrel. An app's root chrome may import this narrower barrel (`patterns/shell`) instead:
 * it reaches only these files, not every pattern (the grid, its CSS) the patterns barrel brings.
 *
 * The rail's stylesheet is `app-rail.css` in this folder; the app loads it (the rail component does not import it).
 */
export {
  AppRail,
  type AppRailProps,
  type RailLinkComponent,
  type RailLinkProps,
  type RailMarketItem,
  type RailNavItem,
  type RailSubItem,
} from './AppRail'
// B-W2b-F41: the rail's words (its optional `labels` prop); English defaults.
export { APP_RAIL_LABELS, type AppRailLabels } from './AppRailLabels'
export { hrefMatchesPath, resolveActiveNav, type ActiveNavMatch, type ActiveNavNode } from './app-rail-active'
export {
  AREA_NAV_VIEWS,
  areaNavForPerson,
  areaRailItems,
  areaSubNavGroups,
  findAreaNavPlace,
  type AreaNav,
  type AreaNavAccess,
  type AreaNavArea,
  type AreaNavItem,
  type AreaNavPlace,
  type AreaNavSection,
  type AreaNavView,
  type AreaSubNavOptions,
} from './area-nav'
// Bulk operations SHELL-1 (2026-12-08): the trail above a page's title, in the PageHeader eyebrow.
export { Breadcrumbs, type BreadcrumbLinkComponent, type BreadcrumbLinkProps, type BreadcrumbsProps } from './Breadcrumbs'
export { breadcrumbParts, type BreadcrumbItem, type BreadcrumbPart } from './breadcrumbsModel'
export { BREADCRUMBS_LABELS, type BreadcrumbsLabels } from './BreadcrumbsLabels'
// owr-b-7 (D8): the colours a page row's count may take (`AreaNavItem.badgeTone`).
export type { NavBadgeTone } from '../navBadgeTone'

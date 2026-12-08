/**
 * The crumbs a page shows above its title (Bulk operations SHELL-1, 2026-12-08): "Products › Bulk operations › History".
 * Framework-free: `Breadcrumbs.tsx` draws what this returns, and the tests read it in Node.
 *
 * Each crumb is a link to its page. A separator goes before every crumb but the first. At most ONE crumb is the page
 * shown (`aria-current="page"`): the deepest one the host marks `current`. A record under a page (a rule, an order)
 * ends on that page with nothing marked: the page is then a way back, not where the person is.
 */

/** One crumb, as the host gives it. The area's own nav source builds these (one source for the sub-sidebar and crumbs). */
export interface BreadcrumbItem {
  label: string
  /** Where the crumb goes, in the form the host's link takes (the web passes it without the `/w/<id>` prefix). */
  href: string
  /** This crumb is the page shown. */
  current?: boolean
}

/** One crumb, ready to draw. */
export interface BreadcrumbPart {
  /** Stable and unique in the trail (the position, then the label). */
  key: string
  label: string
  href: string
  /** The page shown: `aria-current="page"` on its link. */
  current: boolean
  /** A " › " goes before it (every crumb but the first). */
  separator: boolean
}

/** The crumbs to draw, in order. No item: none (the host draws no trail). */
export function breadcrumbParts(items: readonly BreadcrumbItem[]): BreadcrumbPart[] {
  let currentAt = -1
  items.forEach((item, index) => { if (item.current) currentAt = index })
  return items.map((item, index) => ({
    key: `${index}:${item.label}`,
    label: item.label,
    href: item.href,
    current: index === currentAt,
    separator: index > 0,
  }))
}

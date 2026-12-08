/**
 * Breadcrumbs — the trail above a page's title, in the `PageHeader` eyebrow (Bulk operations SHELL-1, 2026-12-08):
 *
 *   <PageHeader eyebrow={<Breadcrumbs items={crumbs} LinkComponent={Link} />} title="History" />
 *
 * It replaced two hand copies (Reviews `reviews-crumbs.tsx`, Listings `ScopeCrumbs`) and draws their markup: a
 * `<nav aria-label="Breadcrumb">`, one `<span>` per crumb, a hidden " › " before every crumb but the first, and the
 * page shown with `aria-current="page"` (`breadcrumbsModel.ts` decides which). The links take the colour of the eyebrow
 * (`.nds-breadcrumbs`, patterns.css).
 *
 * It knows no router, like `AppRail`: the app passes the link it navigates with (`LinkComponent`; the web's workspace
 * `Link` keeps the `/w/<id>` prefix). Without one, a plain `<a>`.
 */
import type { ComponentType, ReactNode } from 'react'
import { mergeLabels } from '../../lib/labels'
import { breadcrumbParts, type BreadcrumbItem } from './breadcrumbsModel'
import { BREADCRUMBS_LABELS, type BreadcrumbsLabels } from './BreadcrumbsLabels'

/** What the trail passes to the app's link: the crumb's address, current-page state and label. */
export interface BreadcrumbLinkProps {
  href: string
  'aria-current'?: 'page'
  children?: ReactNode
}

/** The app's own link (Next's `Link`, or one that keeps a workspace prefix). It must render an `<a>` with the props it is given. */
export type BreadcrumbLinkComponent = ComponentType<BreadcrumbLinkProps>

export interface BreadcrumbsProps {
  /** The trail, outermost first. Empty: nothing is drawn. */
  items: readonly BreadcrumbItem[]
  /** The link drawn for every crumb. Default: a plain `<a>`. */
  LinkComponent?: BreadcrumbLinkComponent
  /** The trail's words in the person's language; a word left out stays English. */
  labels?: Partial<BreadcrumbsLabels>
}

function PlainLink({ href, children, ...rest }: BreadcrumbLinkProps) {
  return <a {...rest} href={href}>{children}</a>
}

export function Breadcrumbs({ items, LinkComponent = PlainLink, labels }: BreadcrumbsProps) {
  const parts = breadcrumbParts(items)
  if (parts.length === 0) return null
  const words = mergeLabels(BREADCRUMBS_LABELS, labels)
  return (
    <nav aria-label={words.navigation} className="nds-breadcrumbs">
      {parts.map(part => (
        <span key={part.key}>
          {part.separator && <span aria-hidden> › </span>}
          <LinkComponent href={part.href} aria-current={part.current ? 'page' : undefined}>{part.label}</LinkComponent>
        </span>
      ))}
    </nav>
  )
}

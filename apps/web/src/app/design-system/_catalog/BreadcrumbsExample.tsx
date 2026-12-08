'use client'
import { useMemo, useState } from 'react'
import { PageHeader, WorkspaceSubheader } from '@/design-system/patterns'
import { Breadcrumbs, type BreadcrumbItem, type BreadcrumbLinkProps } from '@/design-system/patterns/shell'

const PAGES = [
  { label: 'Edit in bulk', href: '/bulk-operations' },
  { label: 'History', href: '/bulk-operations/history' },
  { label: 'Exports', href: '/bulk-operations/exports' },
] as const

function trail(path: string): BreadcrumbItem[] {
  const page = PAGES.find(p => p.href === path)
  const crumbs: BreadcrumbItem[] = [
    { label: 'Products', href: '/products' },
    { label: 'Bulk operations', href: '/bulk-operations', current: path === '/bulk-operations' },
  ]
  if (page && page.href !== '/bulk-operations') crumbs.push({ label: page.label, href: page.href, current: true })
  return crumbs
}

/**
 * The trail above a page's title, in the PageHeader eyebrow, here in the band of a subheader that is NOT pinned (the
 * Bulk operations way: the toggle right before the title). The specimen's link moves the example's page instead of
 * leaving the catalog, so a click on a crumb or a row shows the current crumb moving.
 */
export function BreadcrumbsExample() {
  const [path, setPath] = useState('/bulk-operations/history')
  const SpecimenLink = useMemo(
    () =>
      function SpecimenLink({ href, children, ...rest }: BreadcrumbLinkProps) {
        return <a {...rest} href={`#${href}`} onClick={(event) => { event.preventDefault(); setPath(href) }}>{children}</a>
      },
    [],
  )
  const title = PAGES.find(p => p.href === path)?.label ?? 'Products'
  return <section id="breadcrumbs-example">
    <h3>Breadcrumbs · the trail above a page title</h3>
    <p>
      One crumb per level, outermost first; the page shown carries <code>aria-current=&quot;page&quot;</code>. The app
      passes its own link (<code>LinkComponent</code>). The area&apos;s nav source builds the crumbs, so the sub-sidebar and
      the trail never disagree. Inside a subheader band that is not pinned, the PageHeader takes the band&apos;s room.
    </p>
    <WorkspaceSubheader
      navigationLabel="Bulk operations navigation"
      title="Bulk operations"
      subtitle="All products"
      onNavigate={(event, item) => { event.preventDefault(); setPath(item.href) }}
      groups={[{ id: 'pages', label: 'Bulk operations', hideLabel: true, items: PAGES.map(p => ({ id: p.href, label: p.label, href: p.href, active: p.href === path })) }]}
      header={<PageHeader eyebrow={<Breadcrumbs items={trail(path)} LinkComponent={SpecimenLink} />} title={title} subtitle="The page's own words" />}
    />
  </section>
}

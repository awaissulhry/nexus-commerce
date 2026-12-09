'use client'
import { useState } from 'react'
import { AreaFrame, PageHeader, WorkspaceSubheader, type AreaFrameKind } from '@/design-system/patterns'
import { SegmentedControl } from '@/design-system/primitives'

const PAGES = [
  { label: 'Edit in bulk', href: '/bulk-operations' },
  { label: 'History', href: '/bulk-operations/history' },
] as const

/**
 * The frame of an area's page: the area's band (a WorkspaceSubheader that is NOT pinned, with the page's PageHeader), then
 * the page. `page` gives the content the boards' room; `sheet` runs full width, pins the band at the top of the app's
 * scroll container and stamps the measured dock (`--nds-grid-sheet-dock`) for a DS GridSheet inside. The app passes the
 * subheader in (its navigation, crumbs and router): the frame is app-free.
 */
export function AreaFrameExample() {
  const [kind, setKind] = useState<AreaFrameKind>('page')
  const [path, setPath] = useState<string>('/bulk-operations/history')
  return <section id="area-frame-example">
    <h3>AreaFrame · an area page&apos;s band and room</h3>
    <p>
      <code>kind=&quot;page&quot;</code>: 26 px on top, 54 px at the sides and the bottom (16 px on a phone).
      <code> kind=&quot;sheet&quot;</code>: no room, the band stays pinned while the page scrolls, and a DS sheet inside
      docks right under it. Used by Bulk operations.
    </p>
    <SegmentedControl ariaLabel="Frame kind" size="sm" value={kind} onChange={(value) => setKind(value as AreaFrameKind)}
      options={[{ value: 'page', label: 'page' }, { value: 'sheet', label: 'sheet' }]} />
    <AreaFrame
      kind={kind}
      subheader={
        <WorkspaceSubheader
          navigationLabel="Example area navigation"
          title="Bulk operations"
          subtitle="All products"
          onNavigate={(event, item) => { event.preventDefault(); setPath(item.href) }}
          groups={[{ id: 'pages', label: 'Bulk operations', hideLabel: true, items: PAGES.map(p => ({ id: p.href, label: p.label, href: p.href, active: p.href === path })) }]}
          header={<PageHeader title={PAGES.find(p => p.href === path)?.label ?? 'Bulk operations'} subtitle="The page's own words" />}
        />
      }
    >
      <p>The page&apos;s own content.</p>
    </AreaFrame>
  </section>
}

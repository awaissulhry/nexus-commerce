'use client'

import { useEffect, useState, type MouseEvent, type RefObject } from 'react'
import { useSearchParams } from 'next/navigation'
import { usePathname, useRouter } from '@/lib/workspaces/navigation'
import { WorkspaceSubheader, type WorkspaceNavItem, type WorkspaceSubheaderProps } from '@/design-system/patterns'
import { useStudioScope } from './contracts'
import { channelTasks, visibleTabs } from './scopes'
import { STUDIO_TAB_ICONS, STUDIO_TAB_LABELS } from './navigation'
import { studioChannelViewHref, studioViewHref } from './navigationHref'
import { StudioHeader } from './StudioHeader'
import { StudioBar } from './StudioBar'

export function StudioSubheader({ frameRef }: { frameRef: RefObject<HTMLDivElement | null> }) {
  const pathname = usePathname()
  const search = useSearchParams()
  const router = useRouter()
  const { scope, tab, market, options, setTab } = useStudioScope()
  const [chrome, setChrome] = useState<WorkspaceSubheaderProps['chrome']>()
  useEffect(() => {
    setChrome({
      header: document.querySelector<HTMLElement>('.nds-topbar'),
      primaryNavigation: frameRef.current?.closest('.h10-shell')?.querySelector<HTMLElement>('.h10-rail') ?? null,
    })
  }, [frameRef])

  // THIS PRODUCT holds the shared tasks; a channel's own tasks live in its own group below.
  const views = visibleTabs('master').map(id => ({
    id, label: STUDIO_TAB_LABELS[id], icon: STUDIO_TAB_ICONS[id], active: tab === id,
    href: studioViewHref(pathname, search.toString(), id),
  }))
  const channelGroups = options.channels.filter(channel => ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'].includes(channel.id)).map(channel => {
    const tasks = channelTasks(channel.id).map(tab => ({ tab, label: tab === 'sheet' ? 'Listing information' : STUDIO_TAB_LABELS[tab] }))
    return { id: channel.id, label: channel.label, collapsible: true, items: tasks.map(task => ({
      id: `${channel.id}:${task.tab}`, label: task.label, icon: STUDIO_TAB_ICONS[task.tab],
      active: scope === channel.id && tab === task.tab, channel: channel.id, tab: task.tab,
      href: studioChannelViewHref(pathname, search.toString(), scope, market, channel, task.tab),
    })) }
  })
  const navigate = (event: MouseEvent<HTMLAnchorElement>, item: WorkspaceNavItem) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    const view = views.find(view => view.id === item.id)
    const channelView = channelGroups.flatMap(group => group.items).find(view => view.id === item.id)
    if (view) setTab(view.id)
    else if (channelView) setTab(channelView.tab, channelView.channel)
    else router.push(item.href)
  }

  return <>
    <WorkspaceSubheader
      header={<StudioHeader />}
      chrome={chrome}
      navigationLabel="Product navigation"
      groups={[
        { id: 'workspace', label: 'THIS PRODUCT', items: views },
        ...channelGroups,
        { id: 'context', label: 'CATALOG', items: [
          { id: 'products', label: 'Return to Products', href: '/products' },
        ] },
      ]}
      onNavigate={navigate}
    />
    <StudioBar />
  </>
}

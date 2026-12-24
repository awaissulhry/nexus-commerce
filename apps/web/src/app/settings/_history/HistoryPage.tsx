'use client'

/** Settings › Change history: all changes, the changes of settings, what products went through, and everything that was deleted. */
import { useState } from 'react'
import { Download } from 'lucide-react'
import { Tabs } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { usePathname, useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { download, query, useRead } from '../../channels/_lib/api'
import type { DeletedPage } from '../../channels/_lib/types'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { SettingsPage } from '../_shell/SettingsShell'
import { Changes, daysOf } from './Changes'
import { Deleted } from './Deleted'
import { ProductEvents } from './ProductEvents'
import s from './history.module.css'

const TABS = ['all', 'settings', 'product', 'deleted'] as const
export type HistoryTab = (typeof TABS)[number]
export function HistoryPage() {
  const params = useSearchParams(), router = useRouter(), pathname = usePathname()
  const asked = params.get('tab') as HistoryTab, tab: HistoryTab = TABS.includes(asked) ? asked : 'all'
  const deleted = useRead<DeletedPage>('/deleted?pageSize=1')
  const { failed } = useUndo(false)
  const [busy, setBusy] = useState(false)
  const file = async () => {
    setBusy(true)
    const p = Object.fromEntries(params.entries())
    const no = await download(tab === 'deleted' ? query('/deleted/export', { kind: p.kind, q: p.q }) : query('/change-history/export', { kind: tab === 'settings' ? 'settings' : p.kind, q: p.q, person: p.person, channel: p.channel, since: daysOf(p.days) }))
    setBusy(false)
    if (no) failed(no)
  }
  return (
    <SettingsPage flush title="Change history" subtitle={tab === 'deleted' ? 'Everything that was deleted. Bring it back with one press.' : 'Who changed what, from what to what. Undo it where that is possible.'}
      actions={tab !== 'product' ? <Button size="sm" heldReason={busy ? 'The file is being made…' : null} onClick={() => void file()}><Download size={13} aria-hidden /> Export</Button> : undefined}>
      <div className={s.tabs}>
        <Tabs ariaLabel="Parts of change history" size="sm" overflow="scroll" active={tab} onChange={(t) => router.replace(t === 'all' ? pathname : `${pathname}?tab=${t}`, { scroll: false })}
          tabs={[{ id: 'all', label: 'All changes' }, { id: 'settings', label: 'Settings' }, { id: 'product', label: 'Product events' }, { id: 'deleted', label: 'Deleted', count: deleted.data?.counts.all }]} />
      </div>
      {tab === 'deleted' ? <Deleted onChanged={() => void deleted.reload()} /> : tab === 'product' ? <ProductEvents /> : <Changes key={tab} only={tab === 'settings' ? 'settings' : null} />}
    </SettingsPage>
  )
}

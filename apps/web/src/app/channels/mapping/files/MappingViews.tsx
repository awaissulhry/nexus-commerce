'use client'

/**
 * Field mapping: one page, four parts, switched by `?view=`.
 *
 *   Push rules         (no `view`)   the rules for each field that shape what is sent
 *   Values and sizes   (`values`)    how our words become the words of each market
 *   File mappings      (`files`)     which column of a channel's file goes into which field
 *   eBay look          (`look`)      the frame around the text on eBay, and the order of colours and sizes
 */
import type { ReactNode } from 'react'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { History as HistoryIcon } from 'lucide-react'
import { Tabs } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { AreaPage } from '../../../fulfillment/_area/AreaShell'
import { query, useRead } from '../../_lib/api'
import { historyHref } from '../../_lib/channelsRoutes'
import type { ValuesHead } from '../../_lib/types'
import { EbayLook } from '../_look/EbayLook'
import { ValuesView } from '../_values/ValuesView'
import { FileMappingsView } from './FileMappingsView'
import { mappingViewHref, readMappingView, type MappingView } from './urls'
import styles from './files.module.css'

/** The frame of every part: title, the part's own buttons in the band, the four tabs. */
export function MappingFrame({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  const router = useRouter(), search = useSearchParams()
  const active = readMappingView(search.get('view'))
  const values = useRead<ValuesHead>('/channel-desk/values')
  return (
    <AreaPage title="Field mapping" kind="sheet" actions={actions ?? <Button asChild size="sm"><Link href={query(historyHref, { kind: 'channels' })}><HistoryIcon size={13} aria-hidden /> History</Link></Button>}>
      <div className={styles.frame} data-channels-area="">
        <div className={styles.viewTabs}>
          <Tabs ariaLabel="Parts of field mapping" size="sm" overflow="scroll" active={active}
            tabs={[{ id: 'rules', label: 'Push rules' }, { id: 'values', label: 'Values and sizes', count: values.data?.missing || undefined }, { id: 'files', label: 'File mappings' }, { id: 'look', label: 'eBay look' }]}
            onChange={(id) => { if (id !== active) router.replace(mappingViewHref(search.toString(), id as MappingView), { scroll: false }) }} />
        </div>
        {children}
      </div>
    </AreaPage>
  )
}

export function MappingViews({ rules }: { rules: ReactNode }) {
  const view = readMappingView(useSearchParams().get('view'))
  return <>{view === 'files' ? <FileMappingsView /> : view === 'values' ? <ValuesView /> : view === 'look' ? <EbayLook /> : rules}</>
}

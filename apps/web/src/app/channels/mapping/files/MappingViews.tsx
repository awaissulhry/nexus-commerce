'use client'

/**
 * Field mapping: one page, four parts, switched by `?view=`.
 *
 *   Push rules         (no `view`)   the rules for each field that shape what is sent
 *   Values and sizes   (`values`)    how our words become the words of each market
 *   File mappings      (`files`)     which column of a channel's file goes into which field
 *   eBay look          (`look`)      the frame around the text on eBay, and the order of colours and sizes
 *
 * `?feed=1` opens the rules of the product file for Google and Meta over any part (before: a page of Marketing).
 */
import { PageMark } from '@/app/_shared/PageMark'
import { useState, type ReactNode } from 'react'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { History as HistoryIcon } from 'lucide-react'
import { Tabs, useNarrow } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { AreaPage } from '../../../fulfillment/_area/AreaShell'
import { query, useRead } from '../../_lib/api'
import { historyHref } from '../../_lib/channelsRoutes'
import type { ValuesHead } from '../../_lib/types'
import { FeedRules } from '../_feed/FeedRules'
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
  const [feed, setFeed] = useState(search.get('feed') === '1')
  const narrow = useNarrow()
  const own = actions ?? <Button asChild size="sm"><Link href={query(historyHref, { kind: 'channels' })}><HistoryIcon size={13} aria-hidden /> History</Link></Button>
  return (
    <AreaPage title="Field mapping" kind="sheet" actions={own}>
      <div className={styles.frame} data-channels-area=""><PageMark is="blue-states" />
        <div className={styles.viewTabs}>
          <Tabs ariaLabel="Parts of field mapping" size="sm" overflow="scroll" active={active}
            tabs={[{ id: 'rules', label: 'Push rules' }, { id: 'values', label: 'Values and sizes', count: values.data?.missing || undefined }, { id: 'files', label: 'File mappings' }, { id: 'look', label: 'eBay look' }]}
            onChange={(id) => { if (id !== active) router.replace(mappingViewHref(search.toString(), id as MappingView), { scroll: false }) }} />
          {!narrow && <Button size="sm" variant="quiet" onClick={() => setFeed(true)}>Rules for Google and Meta</Button>}
        </div>
        {/* The band of a phone holds the tabs only: its buttons stand here. */}
        {narrow && <div className={styles.phoneDo}>{own}<Button size="sm" onClick={() => setFeed(true)}>Rules for Google and Meta</Button></div>}
        {children}
      </div>
      {feed && <FeedRules onClose={() => { setFeed(false); if (search.get('feed')) router.replace(mappingViewHref(search.toString(), active), { scroll: false }) }} />}
    </AreaPage>
  )
}

export function MappingViews({ rules }: { rules: ReactNode }) {
  const view = readMappingView(useSearchParams().get('view'))
  return <>{view === 'files' ? <FileMappingsView /> : view === 'values' ? <ValuesView /> : view === 'look' ? <EbayLook /> : rules}</>
}

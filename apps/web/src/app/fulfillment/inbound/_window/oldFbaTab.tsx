'use client'

/**
 * ISR v2 IN-6 — an old FBA shipment (board I18 WindowOldFba): read only. The banner with the one link to Outbound › FBA
 * shipments, and the Lines tab (Product · Sent · Amazon received · Read only). No Receive, no edits, no FNSKU buttons:
 * nothing here changes an Amazon quantity.
 */
import { ArrowRight, Info } from 'lucide-react'
import { Banner, Card, useNarrow } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/lib/density'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { Product } from './linesTab'
import { OLD_FBA_WORDS, OUTBOUND_FBA_HREF, oldFbaLines } from './oldFbaModel'
import type { WindowShipment } from './windowModel'
import s from './window.module.css'

export function OldFbaBanner() {
  const narrow = useNarrow()
  return (
    <Banner tone="info" icon={<Info size={16} aria-hidden />} title={OLD_FBA_WORDS.title}
      action={<Button size="sm" touch={narrow} asChild><Link href={OUTBOUND_FBA_HREF}>{OLD_FBA_WORDS.link} <ArrowRight size={14} aria-hidden /></Link></Button>}>
      {OLD_FBA_WORDS.body}
    </Banner>
  )
}

export function OldFbaLinesTab({ shipment }: { shipment: WindowShipment }) {
  const lines = new Map(oldFbaLines(shipment).map((l) => [l.id, l]))
  return (
    <Card header="Lines" headingLevel={3}>
      <GridDensityProvider value="compact">
        <div role="table" aria-label="Lines" className={s.table}>
          <div role="row" className={`${s.tr} ${s.fbaRow} ${s.th}`}>
            <span role="columnheader">Product</span>
            <span role="columnheader" className={s.right}>Sent</span>
            <span role="columnheader" className={s.right}>Amazon received</span>
            <span role="columnheader"><span className="nds-vh">Read only</span></span>
          </div>
          {shipment.items.map((l) => (
            <div key={l.id} role="row" className={`${s.tr} ${s.fbaRow}`}>
              <span role="cell"><Product line={l} /></span>
              <span role="cell" className={s.right}><b>{lines.get(l.id)?.sent ?? 0}</b></span>
              <span role="cell" className={s.right}><b>{lines.get(l.id)?.received ?? 0}</b></span>
              <span role="cell"><Tag tone="neutral">Read only</Tag></span>
            </div>
          ))}
        </div>
      </GridDensityProvider>
    </Card>
  )
}

'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import type { MenuItemDef } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import type { ReadPictures } from '../../../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../../../lib/record-picture/view/RecordPicture' // the order's picture (the ONE part)
import { word } from '../../../../orders/record/money/word'
import { copyLinkTo } from '../../../../orders/record/shipments/view/hrefs'
import { LineMenuButton } from '../../../../orders/record/view/LineMenu'
import { PartFailed, PartReading, Section } from '../../../../../../lib/record-sections/Kit'
import { COLLECT_SHOWN, type CollectItem, type CollectModel, type CollectRow, type StopInvoice } from '../../money/collect'
import { kitId } from '../../money/sections'
import type { CustomerSay } from '../../money/say'
import type { DockPick } from '../WorkTab'
import { markOf } from '../marks' // owr-s2-10b step 3 (O10): the design's section marks

/**
 * owr-s2-32 step 5c (C-O10c; prototype rec.js:225 To collect, v2.css:884 .linkrow) — section 2, To collect (#collect), in the design's
 * face: ONE row per order in work — its picture, its number in bold, one small line of its payment steps ("Deposit € 168: open · On
 * the invoice € 392: not due yet"), the arrow — and the row OPENS that order's Money tab, where the payment acts are. Beside it, the
 * row's More actions menu keeps what has no place there (the Owner's D12 rule): Promise to pay / dispute… (Finance's stop form, one per
 * open invoice of the order), Show in the thread, Copy link. Ten rows at first, then "Show n more rows" in place. Draws its model
 * (money/collect.ts); reads nothing (the pictures' batch read is the container's, handed as `pictures`).
 */

export interface CollectSectionProps {
  readonly model: CollectModel
  readonly sayIn: (currency: string) => CustomerSay
  readonly unit: string
  /** The company the rows are of (a row's order docks with it). */
  readonly companyId: string | null
  /** The head's More actions menu: doors (built by the layout from the rights). */
  readonly menu: readonly MenuItemDef[]
  readonly onRetry: () => void
  /** Show in the thread: docks the row's ORDER thread beside the tab (the page's own dock). */
  readonly onPick?: (pick: DockPick) => void
  /** Promise to pay / dispute… on one open invoice of the row's order: Finance's stop form (absent: not drawn). */
  readonly onStop?: (invoice: StopInvoice) => void
  /** The orders' pictures (the page's ONE batch read); none: the placeholder. */
  readonly pictures?: ReadPictures | null
}

export function CollectSection({ model, sayIn, unit, companyId, menu, onRetry, onPick, onStop, pictures }: CollectSectionProps) {
  const say = sayIn(unit)
  const [all, setAll] = useState(false)
  const title = say(word('cm.collect.title'))
  const items: MenuItemDef[] = [...menu, { id: 'link', label: say(word('cm.linkTo', { params: { section: title } })), onSelect: () => copyLinkTo('collect') }]
  const head = { id: kitId('collect'), ...markOf('collect'), title, info: <p>{say(word('cm.collect.info'))}</p>, more: <LineMenuButton label={say(word('cm.collect.more'))} items={items} /> }
  if (model.reading)
    return (
      <Section {...head} answer={say(word('cm.collect.reading'))}>
        <PartReading rows={3} height={44} />
      </Section>
    )
  if (model.problem)
    return (
      <Section {...head}>
        <PartFailed part={say(word('cm.collect.part'))} problem={model.problem} onRetry={onRetry} />
      </Section>
    )
  const shown = all ? model.rows : model.rows.slice(0, COLLECT_SHOWN)
  const more = model.rows.length - shown.length
  return (
    <Section {...head}>
      <ul className="fw-cm-orders" aria-label={title}>
        {shown.map((row) => (
          <OrderRow key={row.anchor} row={row} say={sayIn(row.currency)} companyId={companyId} pictures={pictures ?? null} {...(onPick ? { onPick } : {})} {...(onStop ? { onStop } : {})} />
        ))}
      </ul>
      {more > 0 || (all && model.rows.length > COLLECT_SHOWN) ? (
        <Button size="sm" variant="quiet" className="fw-cm-more" onClick={() => setAll((now) => !now)}>
          {all ? say(word('cm.more.fewer')) : say(word('cm.more.rows', { params: { count: more } }))}
        </Button>
      ) : null}
    </Section>
  )
}

function OrderRow({ row, say, companyId, pictures, onPick, onStop }: { row: CollectRow; say: CustomerSay; companyId: string | null; pictures: ReadPictures | null; onPick?: (pick: DockPick) => void; onStop?: (invoice: StopInvoice) => void }) {
  const itemOf = (item: CollectItem): MenuItemDef | null => {
    if (item.id === 'stop') return onStop && item.invoice ? { id: `stop-${item.invoice.id}`, label: say(item.label), onSelect: () => onStop(item.invoice!) } : null
    if (item.id === 'show') return onPick ? { id: 'show', label: say(item.label), onSelect: () => onPick({ type: 'SalesOrder', id: row.order.id, label: row.order.number, companyId }) } : null
    return { id: 'link', label: say(item.label), onSelect: () => copyLinkTo(row.anchor) }
  }
  const items = row.more.map(itemOf).filter((item): item is MenuItemDef => item !== null)
  return (
    <li className="fw-cm-orow" id={row.anchor} tabIndex={-1}>
      <Link className="fw-cm-olink" href={row.order.href}>
        <RecordPicture source="order" recordId={row.order.id} number={row.order.number} size="cell" read={pictures} />
        <span className="fw-cm-ogrow">
          <b className="fw-om-num">{row.order.number}</b>
          <small>{row.steps.map((step) => say(step.words)).join(' · ')}</small>
        </span>
        <ChevronRight size={16} aria-hidden />
      </Link>
      <LineMenuButton label={say(word('cm.collect.rowMore', { params: { row: row.order.number } }))} items={items} />
    </li>
  )
}

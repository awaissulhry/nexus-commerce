'use client'

/**
 * Outbound v2 — an order's lines in one cell (P1-wave1 §1b, O33): thumbnail · title · "SKU × qty · variant". More than
 * one line → the title ends in a "+n more" trigger that opens, on hover AND on click (and Enter / Space), a panel with
 * every line and its thumbnail. Words in `_lib/orderLineModel.ts`.
 *
 * The panel is the DS `DetailPopover`, not `HoverCard`: HoverCard takes text / key-value rows only and opens on the
 * mouse only (role="tooltip"); DetailPopover is the DS's hover-or-click panel that holds any content.
 *
 * `size="row"` (default): the grid's thumbnail (density size). `size="card"`: the 48 px thumbnail of a phone card.
 */
import type { MouseEvent } from 'react'
import { DetailPopover, Thumbnail } from '@/design-system/components'
import { IdentityCell } from '@/design-system/grid'
import { lineRest, lineTitle, orderLineWords, type OrderLineItem } from '../_lib/orderLineModel'

export interface OrderLineProps {
  lines: readonly OrderLineItem[]
  size?: 'row' | 'card'
}

/** A click on the trigger opens the panel; it must not also open the row it sits in. */
const keepInCell = (e: MouseEvent) => e.stopPropagation()

function LineSub({ line }: { line: OrderLineItem }) {
  return <><span className="nds-cell-sku" title={line.sku}>{line.sku}</span><span>{lineRest(line)}</span></>
}

function MoreLines({ lines, more }: { lines: readonly OrderLineItem[]; more: number }) {
  return (
    <span onClick={keepInCell}>
      <DetailPopover
        trigger={`+${more} more`}
        triggerLabel={`Show all ${lines.length} lines of this order`}
        label={`All ${lines.length} lines of this order`}
        panelClassName="nds-detailpop-scroll"
      >
        <div className="nds-detailpop-h">{lines.length} lines</div>
        <ul className="nds-detailpop-list">
          {lines.map((line, i) => (
            <li key={`${line.sku}-${i}`} className="nds-detailpop-item">
              <IdentityCell image={line.image ?? null} title={lineTitle(line)} titleAttr={lineTitle(line)} sub={<LineSub line={line} />} />
            </li>
          ))}
        </ul>
      </DetailPopover>
    </span>
  )
}

export function OrderLine({ lines, size = 'row' }: OrderLineProps) {
  const w = orderLineWords(lines)
  const first = lines[0]
  if (!first) return <IdentityCell noImage title="—" />
  const title = (
    <>
      <span title={w.firstTitle}>{w.firstTitle}</span>
      {w.more > 0 && <MoreLines lines={lines} more={w.more} />}
    </>
  )
  const sub = <LineSub line={first} />
  if (size === 'card') {
    return <IdentityCell noImage leading={<Thumbnail size="lg" src={w.image} alt={w.firstTitle} />} title={title} sub={sub} />
  }
  return <IdentityCell image={w.image} title={title} sub={sub} />
}

'use client'

/**
 * Outbound v2 — an order's lines in one cell (P1-wave1 §1b): thumbnail · title · sub-line. More than one line → a
 * "+n more" trigger that opens, on hover AND on click (and Enter / Space), a panel with every line and its thumbnail
 * (O33 build note). Words in `_lib/orderLineModel.ts`.
 *
 * `form` (lead ruling 2026-12-10, each screen matches ITS board):
 *   'list'  (default; O18–O23, O33)  sub "SKU · variant · × qty · +n more" — the trigger ends the sub-line
 *   'queue' (O02 family)             the trigger follows the title; sub "SKU × qty · variant"
 * The first title ends in an ellipsis (`.nds-cell-value-text`), so the trigger never leaves the cell.
 *
 * The panel is the DS `DetailPopover`, not `HoverCard`: HoverCard takes text / key-value rows only and opens on the
 * mouse only (role="tooltip"); DetailPopover is the DS's hover-or-click panel that holds any content.
 *
 * `size="row"` (default): the grid's thumbnail (density size). `size="card"`: the 48 px thumbnail of a phone card.
 */
import type { MouseEvent, ReactNode } from 'react'
import { DetailPopover, Thumbnail } from '@/design-system/components'
import { IdentityCell } from '@/design-system/grid'
import { lineRest, lineTitle, orderLineWords, type OrderLineForm, type OrderLineItem } from '../_lib/orderLineModel'

export interface OrderLineProps {
  lines: readonly OrderLineItem[]
  size?: 'row' | 'card'
  form?: OrderLineForm
}

/** A click on the trigger opens the panel; it must not also open the row it sits in. */
const keepInCell = (e: MouseEvent) => e.stopPropagation()

/** The SKU in its mono span, then the rest; `tail` (the list form's "+n more") ends the rest's span after " · ". */
function LineSub({ line, form, tail }: { line: OrderLineItem; form: OrderLineForm; tail?: ReactNode }) {
  return (
    <>
      <span className="nds-cell-sku" title={line.sku}>{line.sku}</span>
      <span>{lineRest(line, form)}{tail ? <>{' · '}{tail}</> : null}</span>
    </>
  )
}

/** The "+n more" trigger and its panel of every line; a screen that draws its own first line (Pack home) ends it with this. */
/** `triggerClassName`: a phone card passes its 44 px hit area (R-V5). */
export function MoreLines({ lines, more, form = 'list', triggerClassName }: { lines: readonly OrderLineItem[]; more: number; form?: OrderLineForm; triggerClassName?: string }) {
  return (
    <span onClick={keepInCell}>
      <DetailPopover
        trigger={`+${more} more`}
        triggerClassName={triggerClassName}
        triggerLabel={`Show all ${lines.length} lines of this order`}
        label={`All ${lines.length} lines of this order`}
        panelClassName="nds-detailpop-scroll"
      >
        <div className="nds-detailpop-h">{lines.length} lines</div>
        <ul className="nds-detailpop-list">
          {lines.map((line, i) => (
            <li key={`${line.sku}-${i}`} className="nds-detailpop-item">
              <IdentityCell image={line.image ?? null} title={lineTitle(line)} titleAttr={lineTitle(line)} sub={<LineSub line={line} form={form} />} />
            </li>
          ))}
        </ul>
      </DetailPopover>
    </span>
  )
}

export function OrderLine({ lines, size = 'row', form = 'list' }: OrderLineProps) {
  const w = orderLineWords(lines, form)
  const first = lines[0]
  if (!first) return <IdentityCell noImage title="—" />
  const more = w.more > 0 ? <MoreLines lines={lines} more={w.more} form={form} /> : null
  const title = (
    <>
      <span className="nds-cell-value-text" title={w.firstTitle}>{w.firstTitle}</span>
      {form === 'queue' && more}
    </>
  )
  const sub = <LineSub line={first} form={form} tail={form === 'list' ? more : null} />
  if (size === 'card') {
    return <IdentityCell noImage leading={<Thumbnail size="lg" src={w.image} alt={w.firstTitle} />} title={title} sub={sub} />
  }
  return <IdentityCell image={w.image} title={title} sub={sub} />
}

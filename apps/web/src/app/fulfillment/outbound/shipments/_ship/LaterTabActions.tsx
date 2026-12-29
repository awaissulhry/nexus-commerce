'use client'

/**
 * Outbound › Shipments — a row's Action on Label printed, In transit and Delivered (boards O19, O19c, O19d), for the
 * sheet's Action cell (a phone card has its own button: ShipmentCards):
 *
 *   Label printed  [Mark shipped] [⎙ Reprint]   (no row menu: board O19 draws none; Void is tick + bulk bar)
 *   In transit     [Mark delivered]  (asks first)
 *   Delivered      Open (the order)
 *
 * Held while the page is read-only for the person, while the row's step runs, while any other step runs on the page,
 * until the next read after a step that did not answer, and — kept across reads — while a void's outcome is unknown.
 */
import { PackageCheck, Printer, Truck } from 'lucide-react'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { PRINTED_HELD } from './printedModel'
import type { ShipGridContext } from './shipmentColumns'
import { waitHeld, type ShipRow } from './shipmentsModel'
import s from './shipments.module.css'

export function LaterTabActions({ row, ctx }: { row: ShipRow; ctx: ShipGridContext }) {
  const ref = row.order?.channelOrderId || 'this parcel'
  if (ctx.tab === 'label_printed') {
    // Its own reason first (being worked on, a void with no known outcome …), then "a step is running" on the page.
    const held = ctx.heldReason ?? ctx.blocked[row.id] ?? waitHeld(row) ?? (ctx.running ? PRINTED_HELD.running : null)
    return (
      <span className={s.actions}>
        <Button size="sm" variant="primary" onClick={() => ctx.ship(row)} heldReason={held}>
          <Truck size={13} aria-hidden /> Mark shipped
        </Button>
        <Button size="sm" aria-label={`Reprint the label for ${ref}`} onClick={() => ctx.reprint(row)} heldReason={held ?? (row.labelUrl ? null : PRINTED_HELD.noLabel)}>
          <Printer size={13} aria-hidden />
        </Button>
      </span>
    )
  }
  if (ctx.tab === 'in_transit') {
    return (
      <span className={s.actions}>
        <Button size="sm" onClick={() => ctx.deliver(row)} heldReason={ctx.heldReason ?? ctx.blocked[row.id] ?? (ctx.running ? PRINTED_HELD.running : null)}><PackageCheck size={13} aria-hidden /> Mark delivered</Button>
      </span>
    )
  }
  if (ctx.tab === 'delivered' && row.orderId) {
    return (
      <span className={s.actions}>
        <Button size="sm" asChild><Link href={ctx.orderLink(row.orderId)} scroll={false}>Open</Link></Button>
      </span>
    )
  }
  return null
}

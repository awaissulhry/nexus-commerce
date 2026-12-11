'use client'

/**
 * Outbound › Shipments — a row's Action on Label printed, In transit and Delivered (boards O19, O19c, O19d), for the
 * sheet's Action cell and the phone card alike:
 *
 *   Label printed  [Mark shipped] [⎙ Reprint] [⋯ Void label… · Open the order]
 *   In transit     [Mark delivered]  held: Coming later (no parcel-level delivered route)
 *   Delivered      Open (the order)
 *
 * Held while the page is read-only for the person, while the row's step runs, while any other step runs on the page,
 * until the next read after a step that did not answer, and — kept across reads — while a void's outcome is unknown.
 */
import { MoreHorizontal, PackageCheck, Printer, Truck } from 'lucide-react'
import { Menu } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { PRINTED_HELD } from './printedModel'
import type { ShipGridContext } from './shipmentColumns'
import type { ShipRow } from './shipmentsModel'
import s from './shipments.module.css'

export function LaterTabActions({ row, ctx, phone = false }: { row: ShipRow; ctx: ShipGridContext; phone?: boolean }) {
  const size = phone ? undefined : 'sm'
  const cls = phone ? s.phoneActions : s.actions
  const ref = row.order?.channelOrderId || 'this parcel'
  if (ctx.tab === 'label_printed') {
    // Its own reason first (being worked on, a void with no known outcome …), then "a step is running" on the page.
    const held = ctx.heldReason ?? ctx.blocked[row.id] ?? (ctx.running ? PRINTED_HELD.running : null)
    return (
      <span className={cls}>
        <Button size={size} variant="primary" onClick={() => ctx.ship(row)} heldReason={held}>
          <Truck size={13} aria-hidden /> Mark shipped
        </Button>
        <Button size={size} aria-label={`Reprint the label for ${ref}`} onClick={() => ctx.reprint(row)} heldReason={held ?? (row.labelUrl ? null : PRINTED_HELD.noLabel)}>
          <Printer size={13} aria-hidden />
        </Button>
        <Menu
          label={<MoreHorizontal size={16} aria-hidden />}
          align="right"
          triggerProps={{ className: phone ? 'nds-btn' : 'nds-btn sm', 'aria-label': `More actions for ${ref}` }}
          items={[
            held
              ? { id: 'void', label: 'Void label…', disabled: true, description: held }
              : { id: 'void', label: 'Void label…', tone: 'danger', onSelect: () => ctx.voidOne(row) },
            ...(row.orderId ? [{ id: 'order', label: 'Open the order', onSelect: () => ctx.openOrder(row.orderId as string) }] : []),
          ]}
        />
      </span>
    )
  }
  if (ctx.tab === 'in_transit') {
    return (
      <span className={cls}>
        <Button size={size} heldReason={PRINTED_HELD.deliver}><PackageCheck size={13} aria-hidden /> Mark delivered</Button>
      </span>
    )
  }
  if (ctx.tab === 'delivered' && row.orderId) {
    return (
      <span className={cls}>
        <Button size={size} asChild><Link href={ctx.orderLink(row.orderId)} scroll={false}>Open</Link></Button>
      </span>
    )
  }
  return null
}

'use client'

/**
 * Outbound › Shipments — a row's Action on Exceptions and Trash (boards O20Exceptions, O21Trash), for the sheet's Action
 * cell (a phone card has its own button: ShipmentCards):
 *
 *   Exceptions  [Mark shipped | Retry tracking | Track | Void label…]  or, for a returned parcel, [Open order]   [⋯]
 *               ⋯  Void label… (label printed) · Retry tracking (a failed upload) · Release (held: "Only for held
 *                  parcels (Ship queue, On hold tab)" unless the parcel is on hold) · Contact customer… · Open the order ·
 *                  — · Open the return (opens Returns in Nexus), for a returned parcel
 *   Trash       [Restore]
 *
 * A write is held while the page is read-only for the person, while the row's step runs, while any other step runs on
 * the page, and until the next read after a step that did not answer. The menu is the DS Menu: a held item stays
 * reachable and says why under its label; Esc and a choice give the focus back to the ⋯ of the row.
 */
import { MoreHorizontal, Undo2 } from 'lucide-react'
import { Menu, type MenuItemDef } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { crossLinkHref } from '../../../_area/links'
import { CONTACT_NO_ORDER, EXC_WORDS, canRelease, canRetry, canVoid, excKind, excMain, isReturned } from './exceptionsModel'
import { PRINTED_HELD } from './printedModel'
import type { ShipGridContext } from './shipmentColumns'
import type { ShipRow } from './shipmentsModel'
import s from './shipments.module.css'

/** Why a row's writes are held now (null = free). */
const writeHeld = (row: ShipRow, ctx: ShipGridContext) => ctx.heldReason ?? ctx.blocked[row.id] ?? (ctx.running ? PRINTED_HELD.running : null)

/** The ⋯ menu of an Exceptions row, in the board's order. */
export function excMenuItems(row: ShipRow, ctx: ShipGridContext): MenuItemDef[] {
  const held = writeHeld(row, ctx)
  const write = (onSelect: () => void, why: string | null = held): Pick<MenuItemDef, 'onSelect' | 'disabled' | 'description'> =>
    (why ? { disabled: true, description: why } : { onSelect })
  const items: MenuItemDef[] = []
  if (canVoid(row)) items.push({ id: 'void', label: 'Void label…', tone: 'danger', ...write(() => ctx.voidOne(row)) })
  if (row.exceptionReason === 'LABEL_STILL_PAID') items.push({ id: 'settled', label: 'It is void at the carrier…', ...write(() => ctx.labelSettled(row)) })
  if (row.exceptionReason === 'LABEL_OUTDATED') items.push({ id: 'right', label: 'The label is right', ...write(() => ctx.labelRight(row)) })
  if (canRetry(row)) items.push({ id: 'retry', label: 'Retry tracking', ...write(() => ctx.retry(row)) })
  items.push(canRelease(row)
    ? { id: 'release', label: EXC_WORDS.release, ...write(() => ctx.release(row)) }
    : { id: 'release', label: EXC_WORDS.release, disabled: true, description: EXC_WORDS.releaseDesc })
  items.push(row.order
    ? { id: 'contact', label: 'Contact customer…', onSelect: () => ctx.contact(row) }
    : { id: 'contact', label: 'Contact customer…', disabled: true, description: CONTACT_NO_ORDER })
  if (row.orderId) items.push({ id: 'order', label: 'Open the order', href: ctx.orderLink(row.orderId) })
  if (isReturned(row)) {
    items.push({ id: 'sep', separator: true }, { id: 'return', label: 'Open the return (opens Returns in Nexus)', href: crossLinkHref('returns') })
  }
  return items
}

export function ExcTrashActions({ row, ctx }: { row: ShipRow; ctx: ShipGridContext }) {
  const ref = row.order?.channelOrderId || 'this parcel'
  const held = writeHeld(row, ctx)
  if (ctx.tab === 'trash') {
    return (
      <span className={s.actions}>
        <Button size="sm" onClick={() => ctx.restore(row)} heldReason={held}><Undo2 size={13} aria-hidden /> Restore</Button>
      </span>
    )
  }
  if (ctx.tab !== 'exceptions') return null
  const main = excMain(row)
  const kind = excKind(row)
  return (
    <span className={s.actions}>
      {main && (
        <Button
          size="sm"
          variant="primary"
          heldReason={kind === 'track' ? main.held : held ?? main.held}
          onClick={() => (kind === 'labelpaid' || kind === 'address' ? ctx.voidOne(row) : kind === 'nopickup' ? ctx.ship(row) : kind === 'upload' ? ctx.retry(row) : ctx.openTracking(row))}
        >
          {main.label}
        </Button>
      )}
      {!main && row.orderId && <Button size="sm" variant="primary" asChild><Link href={ctx.orderLink(row.orderId)} scroll={false}>Open order</Link></Button>}
      <Menu
        label={<MoreHorizontal size={14} aria-hidden />}
        align="right"
        items={excMenuItems(row, ctx)}
        triggerProps={{ className: 'nds-btn sm', 'aria-label': `More actions for ${ref}` }}
      />
    </span>
  )
}

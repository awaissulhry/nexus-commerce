'use client'

/**
 * Outbound › Shipments — a row's Action on Exceptions and Trash (boards O20Exceptions, O21Trash), for the sheet's Action
 * cell and the phone card alike:
 *
 *   Exceptions  [Mark shipped | Retry tracking | Track]  or, for a returned parcel, [Open order]   [⋯]
 *               ⋯  Void label… (label printed) · Retry tracking (a failed upload) · Release (held: "Only for held
 *                  parcels (Ship queue, On hold tab)" unless the parcel is on hold) · Contact buyer… · Open the order ·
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
import { crossLinkHref } from '../../_lib/outboundLinks'
import { EXC_WORDS, canRelease, canRetry, canVoid, excKind, excMain, isReturned } from './exceptionsModel'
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
  if (canRetry(row)) items.push({ id: 'retry', label: 'Retry tracking', ...write(() => ctx.retry(row)) })
  items.push(canRelease(row)
    ? { id: 'release', label: EXC_WORDS.release, ...write(() => ctx.release(row)) }
    : { id: 'release', label: EXC_WORDS.release, disabled: true, description: EXC_WORDS.releaseDesc })
  items.push({ id: 'contact', label: 'Contact buyer…', onSelect: () => ctx.contact(row) })
  if (row.orderId) items.push({ id: 'order', label: 'Open the order', href: ctx.orderLink(row.orderId) })
  if (isReturned(row)) {
    items.push({ id: 'sep', separator: true }, { id: 'return', label: 'Open the return (opens Returns in Nexus)', href: crossLinkHref('returns') })
  }
  return items
}

export function ExcTrashActions({ row, ctx, phone = false }: { row: ShipRow; ctx: ShipGridContext; phone?: boolean }) {
  const size = phone ? undefined : 'sm'
  const cls = phone ? s.phoneActions : s.actions
  const ref = row.order?.channelOrderId || 'this parcel'
  const held = writeHeld(row, ctx)
  if (ctx.tab === 'trash') {
    return (
      <span className={cls}>
        <Button size={size} onClick={() => ctx.restore(row)} heldReason={held}><Undo2 size={13} aria-hidden /> Restore</Button>
      </span>
    )
  }
  if (ctx.tab !== 'exceptions') return null
  const main = excMain(row)
  const kind = excKind(row)
  return (
    <span className={cls}>
      {main && (
        <Button
          size={size}
          variant="primary"
          heldReason={kind === 'track' ? main.held : held ?? main.held}
          onClick={() => (kind === 'nopickup' ? ctx.ship(row) : kind === 'upload' ? ctx.retry(row) : ctx.openTracking(row))}
        >
          {main.label}
        </Button>
      )}
      {!main && row.orderId && <Button size={size} variant="primary" asChild><Link href={ctx.orderLink(row.orderId)} scroll={false}>Open order</Link></Button>}
      <Menu
        label={<MoreHorizontal size={14} aria-hidden />}
        align="right"
        touch={phone}
        items={excMenuItems(row, ctx)}
        triggerProps={{ className: phone ? 'nds-btn' : 'nds-btn sm', 'aria-label': `More actions for ${ref}` }}
      />
    </span>
  )
}

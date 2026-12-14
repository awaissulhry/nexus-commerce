/**
 * ISR v2 IN-6 — an old FBA shipment in the window (board I18 WindowOldFba). Pure: no React, no fetch.
 *
 * Read only: no Receive, no edits, no FNSKU buttons, nothing that changes an Amazon quantity. Lines (Sent · Amazon
 * received · Read only) and History; one link to Outbound › FBA shipments, where sending to Amazon lives now (R-4).
 * The receive service refuses these shipments with FBA_MOVED.
 */
import type { MilestoneStep } from '@/design-system/components/MilestoneTracker'
import { shortDay } from '../_arrivals/arrivalsModel'
import type { WindowShipment } from './windowModel'

export const OUTBOUND_FBA_HREF = '/fulfillment/outbound/fba?view=shipments'

export const OLD_FBA_WORDS = {
  title: 'Old FBA shipment · read only',
  body: 'Sending stock to Amazon lives in Outbound › FBA shipments now. Nothing here changes an Amazon quantity.',
  link: 'Open Outbound › FBA shipments',
}

export const OLD_FBA_TABS = ['lines', 'history'] as const

export function isOldFba(s: Pick<WindowShipment, 'type'>): boolean {
  return s.type === 'FBA'
}

/** "IT-MAIN → Amazon · 1 line · 48 units" (the marketplace is not on the old row). */
export function oldFbaSubtitle(s: WindowShipment): string {
  const units = s.items.reduce((n, l) => n + Math.max(0, l.quantityExpected), 0)
  const from = s.warehouse?.code ?? 'Warehouse'
  return `${from} → Amazon · ${s.items.length} line${s.items.length === 1 ? '' : 's'} · ${units} unit${units === 1 ? '' : 's'}`
}

function reached(s: WindowShipment, status: string): string | null {
  return (s.history ?? []).find((h) => h.action === 'status' && (h.after as { status?: string } | null)?.status === status)?.at ?? null
}

/** Expected (created) → In transit (shipped) → Receiving (Amazon checked in) → Quality check (not used) → Done (closed). */
export function oldFbaMilestones(s: WindowShipment, now: number = Date.now()): MilestoneStep[] {
  const day = (x: string | null | undefined) => (x ? shortDay(x, now).replace(/^\w/, (c) => c.toUpperCase()) : null)
  const closed = s.status === 'CLOSED' || s.status === 'RECEIVED' || s.status === 'RECONCILED' || s.status === 'CANCELLED'
  const shipped = reached(s, 'IN_TRANSIT')
  const checkedIn = s.arrivedAt ?? reached(s, 'RECEIVED')
  const state = (done: boolean): MilestoneStep['state'] => (done || closed ? 'done' : 'todo')
  return [
    { id: 'expected', label: 'Expected', state: 'done', note: s.createdAt ? `Created ${day(s.createdAt)}` : null },
    { id: 'transit', label: 'In transit', state: state(!!shipped || !!checkedIn), note: shipped ? `Shipped ${day(shipped)}` : 'Not marked' },
    { id: 'receiving', label: 'Receiving', state: state(!!checkedIn), note: checkedIn ? `Amazon checked in ${day(checkedIn)}` : null },
    { id: 'qc', label: 'Quality check', state: state(false), note: 'Not used for FBA' },
    { id: 'done', label: 'Done', state: closed ? 'done' : 'todo', note: s.status === 'CANCELLED' ? 'Cancelled' : s.closedAt ? `Closed ${day(s.closedAt)}` : null },
  ]
}

export interface OldFbaLine { id: string; sent: number; received: number }

export function oldFbaLines(s: WindowShipment): OldFbaLine[] {
  return s.items.map((l) => ({ id: l.id, sent: l.quantityExpected, received: l.quantityReceived }))
}

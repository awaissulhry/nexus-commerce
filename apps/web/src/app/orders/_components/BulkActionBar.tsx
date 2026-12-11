'use client'

/**
 * Orders › All orders — what the ticked rows can do (Outbound v2 U17; board O33OrdersList): the grid toolbar's selection
 * actions and their confirms. Shipping moved to Outbound, so Create shipments and Print packing slips are gone from
 * here; Mark shipped stays until the Owner decides (lead ruling Q5, 2026-12-11).
 *
 *   Orders   Issue invoices (POST /api/orders/bulk-issue-invoices) · Request reviews (/bulk-request-reviews) ·
 *            Mark shipped… → "Mark n orders shipped?" (/bulk-mark-shipped) ·
 *            Move to Trash… → "Move n orders to Trash?" (/bulk-soft-delete)
 *   Trash    Restore (/bulk-restore) · Delete permanently… → typed DELETE confirm (/bulk-hard-delete)
 *
 * Every write is keyed (`sendCommand(commandKeyFor('orders:<verb>:<ids>'))`): a retry after a lost answer reuses the key.
 * Each step's answer comes back to the page as a banner (`onDone(notice)`). A step the person may not take is HELD with
 * its reason (Button `heldReason`), never plain disabled.
 */
import { useRef, useState } from 'react'
import { FileText, Package, Star, Trash2, Undo2 } from 'lucide-react'
import { ConfirmPhraseField, Modal } from '@/design-system/components'
import { GridSelectionActions, SelectionLabel } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import {
  MARK_SHIPPED_CONFIRM, TRASH_CONFIRM, failedNotice, markShippedNotice, invoiceNotice, purgeNotice, restoreNotice, reviewNotice, trashNotice, type Notice,
} from '../_lib/ordersListOutbound'

export interface BulkHeld {
  /** Why Issue invoices / Trash / Restore / Delete cannot run (no orders.edit). */
  edit: string | null
  /** Why Request reviews cannot run (neither orders.edit nor reviews.manage). */
  reviews: string | null
}

interface BulkActionBarProps {
  selectedIds: string[]
  /** The rows are in Trash: Restore and Delete permanently instead. */
  showDeleted: boolean
  held: BulkHeld
  /** A step finished (or failed): the page shows its banner, clears the ticks and reads the list again. */
  onDone: (notice: Notice) => void
}

const PURGE_PHRASE = 'DELETE'

/** One keyed write: the same verb on the same ticked orders reuses its key until an answer settles it. */
async function post(verb: string, path: string, ids: readonly string[], body: unknown): Promise<{ ok: boolean; data: any }> {
  const slot = commandKeyFor(`orders:${verb}:${[...ids].sort().join(',')}`)
  const { response, body: data, conflict } = await sendCommand<any>(slot, `${getBackendUrl()}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (conflict) return { ok: false, data: { error: commandConflictMessage(conflict, verb) } }
  return { ok: response.ok, data }
}

export function BulkActionBar({ selectedIds, showDeleted, held, onDone }: BulkActionBarProps) {
  const [busy, setBusy] = useState<string | null>(null)
  const [ask, setAsk] = useState<'trash' | 'purge' | 'ship' | null>(null)
  const [phrase, setPhrase] = useState('')
  // A ref, not the state: two clicks in one frame both see busy === null, and the second would send again.
  const inFlight = useRef(false)
  const n = selectedIds.length

  const run = async (step: string, path: string, body: unknown, words: (data: any) => Notice) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(step)
    try {
      const { ok, data } = await post(step, path, selectedIds, body)
      onDone(ok ? words(data ?? {}) : failedNotice(step, data?.error ?? (typeof data?.held === 'string' ? data.held : null)))
      setAsk(null)
    } catch (e) {
      onDone(failedNotice(step, e instanceof Error ? e.message : null))
      setAsk(null)
    } finally {
      inFlight.current = false
      setBusy(null)
    }
  }

  const busyHeld = busy ? `${busy}…` : null
  const issueInvoices = () => run('Issue invoices', '/api/orders/bulk-issue-invoices', { orderIds: selectedIds }, invoiceNotice)
  const requestReviews = () => run('Request reviews', '/api/orders/bulk-request-reviews', { orderIds: selectedIds }, reviewNotice)
  const markShipped = () => run('Mark shipped', '/api/orders/bulk-mark-shipped', { orderIds: selectedIds }, (d) => markShippedNotice(d, n))
  const moveToTrash = () => run('Move to Trash', '/api/orders/bulk-soft-delete', { ids: selectedIds }, trashNotice)
  const restore = () => run('Restore', '/api/orders/bulk-restore', { ids: selectedIds }, restoreNotice)
  const purge = () => run('Delete permanently', '/api/orders/bulk-hard-delete', { ids: selectedIds }, purgeNotice)

  return (
    <>
      <GridSelectionActions>
        {showDeleted ? (
          <>
            <Button size="sm" onClick={restore} heldReason={held.edit ?? busyHeld}>
              <Undo2 size={13} aria-hidden /> <SelectionLabel>Restore</SelectionLabel>
            </Button>
            <Button size="sm" variant="danger-outline" onClick={() => { setPhrase(''); setAsk('purge') }} heldReason={held.edit ?? busyHeld}>
              <Trash2 size={13} aria-hidden /> <SelectionLabel>Delete permanently…</SelectionLabel>
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" onClick={issueInvoices} heldReason={held.edit ?? busyHeld}>
              <FileText size={13} aria-hidden /> <SelectionLabel>Issue invoices</SelectionLabel>
            </Button>
            <Button size="sm" onClick={requestReviews} heldReason={held.reviews ?? busyHeld}>
              <Star size={13} aria-hidden /> <SelectionLabel>Request reviews</SelectionLabel>
            </Button>
            <Button size="sm" onClick={() => setAsk('ship')} heldReason={held.edit ?? busyHeld}>
              <Package size={13} aria-hidden /> <SelectionLabel>Mark shipped…</SelectionLabel>
            </Button>
            <Button size="sm" variant="danger-outline" onClick={() => setAsk('trash')} heldReason={held.edit ?? busyHeld}>
              <Trash2 size={13} aria-hidden /> <SelectionLabel>Move to Trash…</SelectionLabel>
            </Button>
          </>
        )}
      </GridSelectionActions>

      <Modal
        open={ask === 'trash'}
        onClose={() => setAsk(null)}
        size="sm"
        sheet
        title={TRASH_CONFIRM.title(n)}
        subtitle={TRASH_CONFIRM.subtitle}
        closeHeld={busy ? 'Moving to Trash…' : null}
        footer={(
          <>
            <Button data-autofocus onClick={() => setAsk(null)} heldReason={busyHeld}>{TRASH_CONFIRM.keep}</Button>
            <Button variant="danger" onClick={moveToTrash} heldReason={busyHeld}>{TRASH_CONFIRM.confirm}</Button>
          </>
        )}
      >
        <p>{TRASH_CONFIRM.body}</p>
      </Modal>

      <Modal
        open={ask === 'ship'}
        onClose={() => setAsk(null)}
        size="sm"
        sheet
        title={MARK_SHIPPED_CONFIRM.title(n)}
        subtitle={MARK_SHIPPED_CONFIRM.subtitle}
        closeHeld={busy ? 'Marking shipped…' : null}
        footer={(
          <>
            <Button data-autofocus onClick={() => setAsk(null)} heldReason={busyHeld}>{MARK_SHIPPED_CONFIRM.keep}</Button>
            <Button variant="primary" onClick={markShipped} heldReason={busyHeld}>{MARK_SHIPPED_CONFIRM.confirm}</Button>
          </>
        )}
      >
        <p>{MARK_SHIPPED_CONFIRM.body}</p>
      </Modal>

      <Modal
        open={ask === 'purge'}
        onClose={() => setAsk(null)}
        size="sm"
        sheet
        title={`Delete ${n} ${n === 1 ? 'order' : 'orders'} permanently?`}
        subtitle="They cannot be restored. Nothing is sent to the channels: each channel keeps its own copy."
        closeHeld={busy ? 'Deleting…' : null}
        footer={(
          <>
            <Button onClick={() => setAsk(null)} heldReason={busyHeld}>Keep them</Button>
            <Button
              variant="danger"
              onClick={() => { if (phrase === PURGE_PHRASE) void purge() }}
              heldReason={busyHeld ?? (phrase === PURGE_PHRASE ? null : `Type ${PURGE_PHRASE} to confirm`)}
            >
              Delete permanently
            </Button>
          </>
        )}
      >
        <ConfirmPhraseField phrase={PURGE_PHRASE} value={phrase} onChange={setPhrase} autoFocus />
      </Modal>
    </>
  )
}

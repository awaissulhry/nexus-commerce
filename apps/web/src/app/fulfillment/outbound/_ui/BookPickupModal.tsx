'use client'

/**
 * Book a pickup, as a modal (board O34EndOfDay's "Book a pickup"): the same form as the carrier window's Pickups tab
 * (`carriers/_carriers/BookPickupForm.tsx`), in a DS Modal. It reads the Sendcloud pickup carriers and the warehouses
 * when it opens, and books through POST /api/fulfillment/carriers/SENDCLOUD/pickups with an Idempotency-Key.
 *
 *   <BookPickupModal open={…} onClose={…} heldReason={…} onBooked={(notice) => …} />
 *
 * `onBooked` gets what to say on the page (booked, or an unknown outcome) after Nexus answered; the modal closes when it
 * was booked and stays open on a refusal (the refusal is in the form).
 */
import { useCallback, useEffect, useState } from 'react'
import { Banner, Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { BookPickupForm, PICKUP_PATH, useBookPickup } from '../carriers/_carriers/BookPickupForm'
import type { BookNotice, PickupCarrier, PickupWarehouse } from '../carriers/_carriers/pickupForm'

export interface BookPickupModalProps {
  open: boolean
  onClose: () => void
  /** Why booking is held (no permission); null when it may be pressed. */
  heldReason?: string | null
  /** What Nexus answered, for the page's notice; `done` when the pickup was booked. */
  onBooked?: (notice: BookNotice, done: boolean) => Promise<unknown> | void
}

interface Read { carriers: PickupCarrier[]; carriersError: string | null; warehouses: PickupWarehouse[] }

export function BookPickupModal({ open, onClose, heldReason = null, onBooked }: BookPickupModalProps) {
  const [data, setData] = useState<Read | null>(null)
  const [error, setError] = useState<string | null>(null)

  const read = useCallback(async () => {
    setError(null)
    try {
      const get = (path: string) => fetch(`${getBackendUrl()}${path}`, { cache: 'no-store' })
      const [p, w] = await Promise.all([get(PICKUP_PATH), get('/api/fulfillment/warehouses?shared=include')])
      const pb = (await p.json().catch(() => null)) as { carriers?: PickupCarrier[]; carriersError?: string; error?: string } | null
      const wb = (await w.json().catch(() => null)) as { items?: PickupWarehouse[]; error?: string } | null
      if (!p.ok) throw new Error(pb?.error ?? `Nexus answered ${p.status}.`)
      if (!w.ok) throw new Error(wb?.error ?? `Nexus answered ${w.status}.`)
      setData({ carriers: pb?.carriers ?? [], carriersError: pb?.carriersError ?? null, warehouses: wb?.items ?? [] })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Nexus did not answer.')
    }
  }, [])
  useEffect(() => { if (open) void read() }, [open, read])

  const booking = useBookPickup({
    carriers: data?.carriers ?? [],
    carriersError: data?.carriersError ?? null,
    warehouses: data?.warehouses ?? [],
    heldReason: heldReason ?? (error ? 'The pickup carriers could not be read.' : !data ? 'Reading the warehouses…' : null),
    onWarehouse: (w) => setData((d) => (d ? { ...d, warehouses: d.warehouses.map((x) => (x.id === w.id ? w : x)) } : d)),
    onBooked: async (notice, done) => {
      await onBooked?.(notice, done)
      if (done) onClose()
    },
  })

  const close = () => { booking.reset(); onClose() }

  return (
    <Modal
      open={open}
      onClose={close}
      title="Book a pickup"
      subtitle="A one-time Sendcloud pickup is asked of Sendcloud at once; a weekly one is booked each morning of its days."
      size="md"
      closeHeld={booking.busy ? 'Booking…' : null}
      footer={(
        <>
          <Button onClick={close} heldReason={booking.busy ? 'Booking…' : null}>Cancel</Button>
          <Button variant="primary" onClick={() => void booking.submit()} heldReason={booking.held}>Book pickup</Button>
        </>
      )}
    >
      {error
        ? <Banner tone="danger" title="The pickup carriers could not be read" action={<Button size="sm" onClick={() => void read()}>Try again</Button>}>{error}</Banner>
        : <BookPickupForm {...booking.form} />}
    </Modal>
  )
}

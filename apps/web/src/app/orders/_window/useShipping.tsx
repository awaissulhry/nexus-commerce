'use client'

/**
 * The shipping side of an order, from Outbound's own read and its own purchase (parcels, rates, labels, tracking). It opens with
 * the window for an order we ship: the next step of an order that waits for nothing is Outbound's ("Print label · €5.90").
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useActionConfirm } from '@/design-system/components'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { PriceChangedModal, sendKeyed, useParcels, type Flash, type ParcelOrder, type ParcelsControl } from '../../fulfillment/outbound/_order/ParcelsTab'
import { refusalBanner, type RefusalBody } from '../../fulfillment/outbound/_order/refusals'
import { heroOf, type Hero, type HeroAction, type WindowOrder } from '../../fulfillment/outbound/_order/windowModel'
import { get, send } from '../../messages/_lib/api'
import * as act from './acts'
import { changedOrder, ORDER_CHANGED } from './useOrder'

export interface Shipping {
  data: WindowOrder | null
  reading: boolean
  /** Why it could not be read; a person without the right to ship reads the plain list of parcels instead. */
  error: { words: string; status: number } | null
  again: () => void
  flash: Flash | null
  setFlash: (flash: Flash | null) => void
  busy: boolean
  run: (step: () => Promise<Flash | null>) => Promise<void>
  parcels: ParcelsControl
  /** Outbound's next step; null while the order is read, or when Amazon ships it. */
  hero: Hero | null
  /** Carries out the next step; false = it is a link or a purchase the button does itself. */
  step: (action: HeroAction) => void
  create: () => void
  windows: ReactNode
}
const at = encodeURIComponent
/** Nothing takes "delivered" back, and it is said of the whole order. */
const DELIVER_ASK = (parcels: number, ownCourier: boolean) => ({
  level: 'confirm' as const, title: parcels > 1 ? 'Did the buyer get all parcels?' : 'Did the buyer get the parcel?', confirmLabel: 'Yes, delivered',
  consequences: [`${parcels > 1 ? `All ${parcels} parcels of this order are` : 'The order is'} marked delivered today. You cannot take it back.`, ownCourier ? 'Your own courier tells Nexus nothing: look at their page first.' : 'The carrier tells Nexus by itself when a parcel arrives: press this only when it did not.'],
})

export function useShipping(id: string, on: boolean, channel: string, to: { parcels: () => void; address: () => void; answer: () => void; anyway: () => void }): Shipping {
  const [read, setRead] = useState<{ id: string; data: WindowOrder | null; error: Shipping['error'] } | null>(null)
  const [flash, setFlash] = useState<Flash | null>(null)
  const [busy, setBusy] = useState(false)
  const turn = useRef(0)
  const load = useCallback(async () => {
    const mine = ++turn.current
    const answer = await get<WindowOrder>(`/fulfillment/outbound/orders/${at(id)}`)
    if (mine !== turn.current) return
    setRead((old) => ({ id, data: answer.data ?? (old?.id === id ? old.data : null), error: answer.data ? null : { words: answer.error, status: answer.status } }))
  }, [id])
  useEffect(() => { setFlash(null); if (on) void load() }, [id, on, load])
  useInvalidationChannel([...ORDER_CHANGED], (event) => { const about = event.meta?.orderId; if (on && (typeof about !== 'string' || about === id)) void load() })

  const run = useCallback(async (step: () => Promise<Flash | null>) => {
    setBusy(true)
    try { const out = await step(); if (out) setFlash(out) } catch {
      setFlash({ tone: 'danger', title: 'Nexus did not answer', desc: 'It may or may not have happened: look at the order before you press again.', reload: true })
    } finally { setBusy(false); changedOrder(id) }
  }, [id])
  const data = read?.id === id ? read.data : null
  const parcels = useParcels(data as unknown as ParcelOrder | null, run, channel)
  const confirm = useActionConfirm()
  const said = (problem: act.Problem, done: Flash): Flash => (problem ? { tone: 'danger', title: problem, desc: 'Nothing was changed.' } : done)

  const create = useCallback(() => { to.parcels(); void run(async () => said(await act.createParcel(id), { tone: 'success', title: 'The parcel is made', desc: 'Pick a price and buy the label, or let the warehouse pick it.' })) }, [id, run, to])
  const step = (action: HeroAction) => {
    switch (action.kind) {
      case 'create': case 'create_anyway': create(); return
      case 'ship_what_we_have': to.parcels(); void run(async () => said(await act.shipPart(id), { tone: 'success', title: 'Two parcels', desc: 'The first can leave now. The rest waits for the stock.' })); return
      case 'release': case 'end_wait': void run(async () => said(await act.release([id]), { tone: 'success', title: 'Released', desc: 'It can ship now.' })); return
      case 'wake': void run(async () => said(await act.wake([id]), { tone: 'success', title: 'Back in the ship queue' })); return
      case 'ship_anyway': to.anyway(); return
      case 'settle_cancel': to.answer(); return
      case 'edit_address': to.address(); return
      case 'tracking': to.parcels(); setTrack(action.shipmentId); return
      case 'check_void': to.parcels(); return
      // It takes the place of "Mark shipped" as soon as that is done: a second press there must never deliver a parcel that just left.
      case 'deliver': void (async () => {
        const live = (data?.shipments ?? []).filter((p) => p.status !== 'CANCELLED')
        if (!(await confirm.ask(DELIVER_ASK(live.length, live.some((p) => p.carrierCode === 'MANUAL'))))) return
        await run(async () => said(await act.markDelivered(id), { tone: 'success', title: 'Delivered', desc: 'Set by hand now. This date stays, also when the carrier says another one.' }))
      })(); return
      case 'send_missing': void run(async () => {
        const r = await sendKeyed(`send-missing:${action.shipmentIds.join(',')}`, 'POST', '/fulfillment/outbound/tracking-uploads/send-missing', { shipmentIds: action.shipmentIds })
        if (!r.ok) return r.status == null ? { tone: 'warning', title: 'Not sure the tracking was queued', desc: 'Press again: it cannot be queued twice.', reload: true } : refusalBanner(r.status, r.body as RefusalBody | null, { channel })
        const body = r.body as { queued?: number; results?: Array<{ queued: boolean; reason?: string }> } | null
        return body?.queued ? { tone: 'success', title: `The tracking goes to ${channel}`, desc: 'In the next few minutes.' } : { tone: 'warning', title: 'Nothing was sent', desc: body?.results?.find((x) => !x.queued)?.reason ?? 'Nexus found no tracking to send.' }
      }); return
      case 'ship': void run(async () => {
        let done = 0
        for (const parcel of action.ids) {
          const r = await send('POST', `/fulfillment/shipments/${at(parcel)}/mark-shipped`, {})
          if (r.error) return { tone: 'danger', title: r.error, desc: done ? `${done} of ${action.ids.length} parcels are marked shipped.` : 'Nothing was changed.' }
          done += 1
        }
        return { tone: 'success', title: done > 1 ? `${done} parcels are shipped` : 'Shipped', desc: `Nexus sends the tracking to ${channel} in the next few minutes.` }
      })
    }
  }
  // "Enter tracking": the field takes the focus when the parcel is drawn.
  const [track, setTrack] = useState<string | null>(null)
  useEffect(() => {
    if (!track) return
    let tries = 0
    const timer = window.setInterval(() => {
      const field = document.getElementById(`tr-${track}-n`)
      tries += 1
      if (field || tries > 40) { window.clearInterval(timer); setTrack(null); field?.focus() }
    }, 50)
    return () => window.clearInterval(timer)
  }, [track])

  return {
    data, reading: on && !data && read?.id !== id, error: read?.id === id ? read.error : null, again: () => void load(), flash, setFlash, busy, run, parcels, hero: data ? heroOf(data, { now: Date.now(), channel }) : null, step, create,
    windows: <><PriceChangedModal ctl={parcels} busy={busy} />{confirm.element}</>,
  }
}

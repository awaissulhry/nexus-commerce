'use client'

import { useCallback, useEffect, useState } from 'react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useOfficeApi } from '../../../../lib/session/context'
import { readShipmentPrice, type ShipmentPrice } from './api'
import { SetPriceWindow } from './SetPriceWindow'
import { usePriceWords } from './words'

/**
 * "4 lines have no price yet", on the windows where goods are packed and handed over: a warning, it stops nobody. Who sets prices has the button
 * here; the others read who does. Nothing to say, or not to be read: nothing is shown. Of several shipments each order stands once.
 */
export function GoodsWithoutPrice({ shipmentId, shipmentIds }: { readonly shipmentId?: string; readonly shipmentIds?: readonly string[] }) {
  const ids = (shipmentIds ?? (shipmentId ? [shipmentId] : [])).join()
  const api = useOfficeApi()
  const p = usePriceWords()
  const [found, setFound] = useState<ShipmentPrice['orders']>([])
  const [open, setOpen] = useState<string | null>(null)
  const load = useCallback(
    async (signal?: AbortSignal) => {
      const orders = new Map<string, ShipmentPrice['orders'][number]>()
      const reads = await Promise.all(ids.split(',').filter(Boolean).map((id) => readShipmentPrice(api, id, signal).catch(() => null)))
      for (const order of reads.flatMap((read) => read?.orders ?? [])) if ((orders.get(order.orderId)?.missing ?? 0) < order.missing) orders.set(order.orderId, order)
      if (!signal?.aborted) setFound([...orders.values()])
    },
    [api, ids],
  )
  useEffect(() => {
    const abort = new AbortController()
    void load(abort.signal)
    return () => abort.abort()
  }, [load])
  return (
    <>
      {found.map((order) => (
        <Banner
          key={order.orderId}
          tone="warning"
          title={p('leaves.title', { count: order.missing, number: order.number })}
          action={
            order.mine ? (
              <Button size="sm" onClick={() => setOpen(order.orderId)}>
                {p('card.press')}
              </Button>
            ) : undefined
          }
        >
          {order.mine || order.who.length === 0 ? p('leaves.words') : `${p('leaves.words')} ${p('leaves.who', { who: order.who.join(p('leaves.or')), count: order.who.length })}`}
        </Banner>
      ))}
      {open ? <SetPriceWindow of={{ kind: 'ORDER', recordId: open }} onClose={() => setOpen(null)} onDone={() => void load()} /> : null}
    </>
  )
}

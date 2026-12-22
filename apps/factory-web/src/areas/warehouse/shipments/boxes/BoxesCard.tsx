'use client'

import { useCallback, useEffect, useState } from 'react'
import { fetchBoxes, type Boxes } from '../../../../lib/box-receipt/api'
import { useBoxActs } from '../../../../lib/box-receipt/use-boxes'
import { useOfficeApi } from '../../../../lib/session/context'
import { useLive } from '../hooks'
import { BoxesCardView } from './view/BoxesCardView'

/**
 * The shipment's boxes on the record's Carrier & tracking tab: what is in each, which were received, by whom and when, "Received",
 * "Undo" and "All received" (`GET|POST /shipping/shipments/:id/boxes…`; shipping.view reads, shipping.manage acts). Read again on every
 * live event of this shipment and when the page holds a newer `version` of it; after a press here `onChanged` tells the page to read again
 * itself, so its header and this card say the same without waiting for the event. No boxes: nothing is drawn.
 */
export function BoxesCard({ shipmentId, version, onChanged }: { shipmentId: string; version: number; onChanged: () => void }) {
  const api = useOfficeApi()
  const [read, setRead] = useState<{ of: string; boxes: Boxes } | null>(null)
  const [failed, setFailed] = useState(false)
  const boxes = read?.of === shipmentId ? read.boxes : null

  const load = useCallback(() => {
    fetchBoxes(api, shipmentId)
      .then((next) => {
        setFailed(false)
        setRead({ of: shipmentId, boxes: next })
      })
      .catch(() => setFailed(true))
  }, [api, shipmentId])

  useEffect(load, [load, version])
  useLive((change) => {
    if (change.fields.shipmentId === shipmentId) load()
  }, load)

  const { busy, failure, act } = useBoxActs({
    api,
    door: 'office',
    onBoxes: (next) => {
      setRead({ of: next.shipmentId, boxes: next })
      onChanged()
    },
    onRefused: () => {
      load()
      onChanged()
    },
  })
  return <BoxesCardView model={{ boxes, failed: failed && boxes === null, busy, failure: failure?.why ?? null }} actions={{ onRetry: load, onAct: (what) => act(shipmentId, what) }} />
}

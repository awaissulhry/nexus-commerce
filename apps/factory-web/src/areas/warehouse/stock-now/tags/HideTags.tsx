'use client'

import { useCallback, useEffect, useState } from 'react'
import { useOfficeApi } from '../../../../lib/session/context'
import { getReceipt, receiptLots } from '../../receipts/api'
import { HideTagsView, type HideTagsModel } from './view/HideTagsView'

/** The labels of the hides a delivery brought, read once: the hide's own code, what it is, its area and its lot. */
export function HideTags({ receiptId }: { readonly receiptId: string }) {
  const api = useOfficeApi()
  const [model, setModel] = useState<HideTagsModel>({ status: 'loading' })
  const load = useCallback(async () => {
    setModel({ status: 'loading' })
    try {
      const [receipt, lots] = [await getReceipt(api, receiptId), await receiptLots(api, receiptId)]
      const things = new Map(receipt.lines.map((line) => [line.seq, [line.item.name, line.colour?.name].filter(Boolean).join(', ')]))
      setModel({
        status: 'ready',
        number: receipt.number,
        supplier: receipt.supplier.name,
        tags: lots.flatMap((lot) => lot.hides.map((hide) => ({ id: hide.id, code: hide.code, thing: things.get(lot.lineSeq) ?? '', area: hide.area, uom: hide.areaUom, lot: lot.code }))),
      })
    } catch {
      setModel({ status: 'error' })
    }
  }, [api, receiptId])
  useEffect(() => void load(), [load])
  return <HideTagsView model={model} onRetry={() => void load()} />
}

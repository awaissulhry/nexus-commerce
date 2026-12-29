'use client'

import { useCallback, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import type { ApiClient } from '../../../../lib/api/client'
import { useStockWords } from '../words'
import { readDeliveries, type Coming } from './api'
import { useCameWindow } from './use-came'
import { useLooseWindow } from './use-loose'
import { PickWindow } from './view/PickWindow'

/** "Goods came in…" on a page that does not show the deliveries: which order it is (or none), then the window of that order. */
export function useGoodsCame({ api, companyId, onChanged }: { readonly api: ApiClient; readonly companyId: string | null; readonly onChanged: () => void }) {
  const t = useStockWords()
  const { toast } = useToast()
  const [rows, setRows] = useState<readonly Coming[] | null>(null)
  const [busy, setBusy] = useState(false)
  const came = useCameWindow({ api, onChanged })
  const loose = useLooseWindow({ api, companyId, onChanged, onOrder: came.open })

  const openCame = came.open
  const open = useCallback(() => {
    setBusy(true)
    readDeliveries(api, {})
      .then((list) => {
        const mine = list.coming.filter((row) => row.mayReceive)
        if (mine.length === 1) openCame(mine[0]!.purchaseOrderId)
        else setRows(mine)
      })
      .catch(() => toast(t('readFailed'), 'danger'))
      .finally(() => setBusy(false))
  }, [api, openCame, t, toast])
  const element: ReactNode = (
    <>
      {rows ? (
        <PickWindow
          rows={rows}
          onPick={(id) => {
            setRows(null)
            openCame(id)
          }}
          onLoose={() => {
            setRows(null)
            void loose.open()
          }}
          onClose={() => setRows(null)}
        />
      ) : null}
      {came.element}
      {loose.element}
    </>
  )
  return { open, busy, element }
}

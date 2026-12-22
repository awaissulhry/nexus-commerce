'use client'

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button } from '@nexus/ui/primitives'
import { RowCard } from '../../../../lib/orders-sheet/view/OfficeCards'
import { pictureReader } from '../../../../lib/record-picture/api'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { officeDraftHref } from '../../../sales/customers/record/drafts/model'
import { orderHref } from '../../../sales/orders/list/sheet/model'
import { readPricesWaiting, type PriceWaiting } from '../../../sales/orders/price/api'
import { setsPrices } from '../../../sales/orders/price/model'
import { SetPriceWindow } from '../../../sales/orders/price/SetPriceWindow'
import { usePriceWords } from '../../../sales/orders/price/words'

/** The orders whose price this person has to set; none for anybody else (they are never asked, so nothing is read). */
export function usePriceCards(): { readonly rows: readonly PriceWaiting[]; readonly reload: () => void } {
  const api = useOfficeApi()
  const { permissions } = useOfficeSession()
  const mine = setsPrices(permissions)
  const [rows, setRows] = useState<readonly PriceWaiting[]>([])
  const load = useCallback((signal?: AbortSignal) => (mine ? readPricesWaiting(api, signal).then(setRows, () => undefined) : undefined), [api, mine])
  useEffect(() => {
    const abort = new AbortController()
    void load(abort.signal)
    return () => abort.abort()
  }, [load])
  return { rows, reload: () => void load() }
}

/** One card of Today: "Set the price" opens its window here (`onOpen`); the person stays on Today. `more`: what else waits on the same order. */
export function PriceCard({ row, onOpen, more }: { readonly row: PriceWaiting; readonly onOpen: (row: PriceWaiting) => void; readonly more?: ReactNode }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const prefix = companyPrefix(session.company?.code ?? '')
  const p = usePriceWords()
  const pictures = useMemo(() => pictureReader(api), [api])
  return (
    <RowCard
      tone={row.state === 'TOO_HIGH' || row.left ? 'red' : 'emerald'}
      picture={<RecordPicture source={row.kind === 'ORDER' ? 'order' : 'portalOrder'} recordId={row.recordId} number={row.number ?? ''} size="phone" read={pictures} />}
      title={[p(row.left && row.state === 'MISSING' ? 'card.LEFT' : `card.${row.state}`), row.subject || null].filter(Boolean).join(': ')}
      sub={p('card.sub', { number: row.number ?? p('noNumber'), customer: row.customer, count: row.pieces })}
      href={row.kind === 'ORDER' ? orderHref(prefix, { id: row.recordId }) : officeDraftHref(prefix, row.recordId)}
    >
      <PriceButton row={row} onOpen={onOpen} />
      {more}
    </RowCard>
  )
}

/** "Set the price…": on its own card, or in the row of its order beside the next act. */
export function PriceButton({ row, onOpen, beside = false }: { readonly row: PriceWaiting; readonly onOpen: (row: PriceWaiting) => void; readonly beside?: boolean }) {
  const p = usePriceWords()
  return (
    <Button size="sm" variant={beside ? 'secondary' : 'primary'} onClick={() => onOpen(row)}>
      {p(row.state === 'NOT_AGREED' ? 'card.look' : 'card.press')}
    </Button>
  )
}

/** The price window of the card that was pressed. */
export function PriceWindow({ of, onClose, onDone }: { readonly of: PriceWaiting | null; readonly onClose: () => void; readonly onDone: () => void }) {
  return of ? <SetPriceWindow of={{ kind: of.kind, recordId: of.recordId }} onClose={onClose} onDone={onDone} /> : null
}

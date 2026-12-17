'use client'

import { useMemo, useState, type ReactNode } from 'react'
import type { ApiClient } from '../../../../lib/api/client'
import { useT } from '../../../../lib/i18n/provider'
import { ownColumnsPort } from '../../../../lib/order-lines/api'
import { OwnColumnsWindow } from '../../../../lib/order-lines/own-columns/OwnColumnsWindow'
import { OWN_COLUMNS_MAX } from '../../../../lib/order-lines/own-columns/rules'
import type { OwnColumn } from '../../../../lib/order-lines/schema'
import type { Order } from '../api'
import { isFinal, isShippedInFull, writeProblem, type OrderAbilities } from '../model'

/**
 * owr-s2-f2a (finish row 5; prototype rec.js:372, :385 "Add a column…" / "Columns · n…", oplus.js:100-140 the window): the customer's
 * own columns on a confirmed order — the Sent page's ONE window and port (lib/order-lines; OfficeDraftPage.tsx owr-s2-fl2), the office
 * door on the ORDER (`PUT /sales/orders/:id/own-columns`, `PUT /sales/own-values` ORDER_LINE): which of them this order shows. Their
 * values are typed in the Lines grid and saved at once (lines/use-lines-reads.ts), then the order is read again.
 */
export interface OrderOwnColumnsActions {
  readonly onColumns: () => void
}

/** Who changes them, and until when: orders.manage (Owner, Sales — P `lcMay`), until the order left the factory (P rec.js:326). */
export const ownColumnsWritable = (order: Pick<Order, 'status'>, can: Pick<OrderAbilities, 'manage'>): boolean => can.manage && !isShippedInFull(order) && !isFinal(order)

export function useOrderOwnColumns(input: {
  readonly api: ApiClient
  readonly order: Order | null
  readonly can: OrderAbilities
  readonly load: () => Promise<void>
}): { readonly actions: OrderOwnColumnsActions | undefined; readonly window: ReactNode } {
  const t = useT('orders')
  const { api, order, can, load } = input
  const partyId = order?.partyId ?? null
  const port = useMemo(() => (partyId ? ownColumnsPort(api, 'office', partyId) : null), [api, partyId])
  const [win, setWin] = useState<{ columns: OwnColumn[] | null; busy: boolean; refused: string | null } | null>(null)
  const writes = order !== null && ownColumnsWritable(order, can)
  const said = (error: unknown): string => {
    const problem = writeProblem(error)
    return t(problem.key, problem.params)
  }
  const readColumns = (): Promise<void> =>
    port
      ? port
          .list()
          .then((columns) => setWin((now) => (now ? { ...now, columns } : now)))
          .catch(() => setWin((now) => (now ? { ...now, columns: [], refused: t('problem.read.unavailable') } : now)))
      : Promise.resolve()
  const switchColumns = async (ids: string[], dropValues: boolean): Promise<void> => {
    if (!order || !port) return
    setWin((now) => (now ? { ...now, busy: true, refused: null } : now))
    let failed: string | null = null
    try {
      await port.useOnOrder(order.id, { columnIds: ids, ...(dropValues ? { dropValues: true } : {}) })
      await load()
    } catch (error) {
      failed = said(error)
    }
    setWin((now) => (now ? { ...now, busy: false, refused: failed } : now))
  }
  const usedIds = (order?.ownColumns?.used ?? []).map((column) => column.id)
  const actions: OrderOwnColumnsActions | undefined =
    order && port && writes
      ? {
          onColumns: () => {
            setWin({ columns: null, busy: false, refused: null })
            void readColumns()
          },
        }
      : undefined
  const window =
    win && order && port ? (
      <OwnColumnsWindow
        model={{ open: true, door: 'office', columns: win.columns, used: usedIds, values: order.ownColumns?.values ?? {}, busy: win.busy, refused: win.refused, writeHeld: null }}
        actions={{
          onClose: () => setWin(null),
          onUse: (ids, dropValues) => void switchColumns(ids, dropValues),
          onCreate: (body) => {
            setWin((now) => (now ? { ...now, busy: true, refused: null } : now))
            port
              .create(body)
              .then(async (column) => {
                await readColumns()
                if (usedIds.length < OWN_COLUMNS_MAX) await switchColumns([...usedIds, column.id], false)
                else setWin((now) => (now ? { ...now, busy: false } : now))
              })
              .catch((error: unknown) => setWin((now) => (now ? { ...now, busy: false, refused: said(error) } : now)))
          },
          onCloseColumn: (column) => {
            port
              .close(column.id, column.version)
              .then(() => readColumns())
              .catch((error: unknown) => setWin((now) => (now ? { ...now, refused: said(error) } : now)))
          },
        }}
      />
    ) : null
  return { actions, window }
}

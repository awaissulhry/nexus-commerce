'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '../../../../../lib/api/client'
import type { AgreedSheet } from '../../../../../lib/agreed-grid/schema'
import { useCellFiles } from '../../../../../lib/files-cell/use-cell-files'
import { layoutForDraft } from '../../../../../lib/lines-grid/draft/model'
import { askCellFilesOf } from '../../../../../lib/lines-grid/order/schema'
import { addressLine } from '../../../../../lib/address-line'
import type { ShipToOption } from '../../../../../lib/order-draft/model'
import { ownColumnsPort } from '../../../../../lib/order-lines/api'
import type { ModelStyle } from '../../../../../lib/order-lines/model'
import { readAgreed } from '../../../../finance/agreed-prices/api'
import { findCustomerStyles } from '../../../inquiries/api'
import { mapStylesOf } from '../../../inquiries/catalogue-model'
import { listShipToAddresses, type Order } from '../../api'
import { readNewLines, type NewLinesRead } from '../../confirm-row/new-lines-api'
import { useLive } from '../../hooks'
import { writeProblem, type OrderAbilities } from '../../model'
import type { LinesReads, LinesTabActions } from '../lines-tab-model'
import { saveOfficeLayout } from './api'

/** The live events of the new lines a customer asks for after Confirm. */
const ASK_EVENTS = 'order_line_ask.'

/**
 * Session 2 PR 4 (design 4) — what the office's Lines tab reads for itself while it is open, and the small things it saves at once: the new
 * lines asked (again with every read of the order and every live event of theirs), this customer's products and addresses (only for a person
 * who changes the lines; the brand wall: each list is this customer's own route), the customer's agreed prices (only for a person who sees
 * prices and changes the price lists: nobody else asks for them). Mounted by OrderRecord.tsx.
 */
export function useLinesReads(input: { readonly api: ApiClient; readonly orderId: string; readonly order: Order | null; readonly can: OrderAbilities; readonly permissions: readonly string[]; /** The Lines tab shows. */ readonly open: boolean; readonly load: () => Promise<void> }): { readonly reads: LinesReads; readonly acts: Pick<LinesTabActions, 'onAsksAgain' | 'onOwnValue' | 'onLayout'> } {
  const { api, orderId, order, can, permissions, open, load } = input
  const partyId = order?.partyId ?? null

  // ---- the new lines asked ----
  const [asks, setAsks] = useState<NewLinesRead | null>(null)
  const [asksFailed, setAsksFailed] = useState(false)
  const turn = useRef(0)
  const readAsks = useCallback(() => {
    const mine = ++turn.current
    readNewLines(api, orderId)
      .then((read) => {
        if (mine !== turn.current) return
        setAsks(read)
        setAsksFailed(false)
      })
      .catch(() => mine === turn.current && setAsksFailed(true))
  }, [api, orderId])
  const ready = order !== null
  useEffect(() => {
    if (open && ready) readAsks()
  }, [open, ready, order, readAsks])
  useLive((change) => change.type.startsWith(ASK_EVENTS) && change.fields.orderId === orderId && readAsks(), readAsks, open && ready)

  // ---- this customer's products and addresses ----
  const changes = open && can.manage && partyId !== null
  const [products, setProducts] = useState<readonly ModelStyle[]>([])
  const [addresses, setAddresses] = useState<readonly ShipToOption[]>([])
  useEffect(() => {
    if (!changes) return
    const control = new AbortController()
    // The lines stand without either list: a product, a colour or an address is picked once it is here.
    findCustomerStyles(api, partyId!, control.signal)
      .then((all) => setProducts(mapStylesOf(all, partyId!).map((style) => ({ id: style.id, code: style.code, name: style.name, ownLabel: !!style.brand, status: style.status, brand: style.brand ?? null, sizes: style.sizes, productType: style.productType ?? null, kindName: style.typeName ?? null, picture: style.thumbnail ? `/api/product/pictures/${encodeURIComponent(style.thumbnail.fileId)}` : null }))))
      .catch(() => undefined)
    if (permissions.includes('parties.view'))
      listShipToAddresses(api, partyId!, control.signal)
        .then((rows) => setAddresses(rows.map((row) => ({ id: row.id, name: row.name, line: addressLine({ ...row, line2: row.line2 ?? null, province: row.province ?? null }), isDefault: row.isDefaultShipTo, state: 'OK' as const }))))
        .catch(() => undefined)
    return () => control.abort()
  }, [api, changes, partyId, permissions])

  // ---- the customer's agreed prices (D6): the tick "Keep as the agreed price" ----
  const keeps = open && can.manage && can.price && permissions.includes('pricelists.view') && permissions.includes('pricelists.manage') && partyId !== null
  const [agreed, setAgreed] = useState<AgreedSheet | null>(null)
  const version = order?.version ?? null
  useEffect(() => {
    if (!keeps) return setAgreed(null)
    const control = new AbortController()
    readAgreed(api, { partyId: partyId! }, control.signal)
      .then((read) => setAgreed(read.sheets.find((sheet) => sheet.party.id === partyId) ?? null))
      .catch(() => undefined) // no tick: the price is typed as on any order
    return () => control.abort()
    // A save may have changed them: read again with the order's version.
  }, [api, keeps, partyId, version])

  // ---- the files of the lines asked ----
  const fileRows = useMemo(() => (asks?.asks ?? []).map((ask) => askCellFilesOf(ask)), [asks])
  const files = useCellFiles(api, fileRows)

  // ---- saved at once: a value of the customer's own column, the grid's columns ----
  const port = useMemo(() => (partyId ? ownColumnsPort(api, 'office', partyId) : null), [api, partyId])
  const versions = useRef(new Map<string, number>())
  const now = useRef(order)
  now.current = order
  const onOwnValue = useCallback<NonNullable<LinesTabActions['onOwnValue']>>(
    async (lineId, columnId, value) => {
      const at = `${lineId}:${columnId}`
      const known = Math.max(versions.current.get(at) ?? -1, now.current?.ownColumns?.values[lineId]?.[columnId]?.version ?? -1)
      try {
        const saved = await port!.putValue({ line: { kind: 'ORDER_LINE', id: lineId }, columnId, value, ...(known >= 0 ? { version: known } : {}) })
        versions.current.set(at, saved.version)
        await load()
        return null
      } catch (error) {
        void load()
        return writeProblem(error)
      }
    },
    [port, load],
  )
  const onLayout = useCallback<NonNullable<LinesTabActions['onLayout']>>((next) => saveOfficeLayout(api, orderId, layoutForDraft(next)).then(() => true, () => false), [api, orderId])
  return {
    reads: { asks, asksFailed, products, addresses, agreed, withPictures: files.withPictures, filesDoor: files.door },
    acts: { onAsksAgain: readAsks, onOwnValue, onLayout },
  }
}

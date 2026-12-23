'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import { useLocale } from '../../../../lib/i18n/provider'
import type { ApiClient } from '../../../../lib/api/client'
import { listRequests, type BuyRequest } from '../../requests/api'
import { useAskToBuy } from '../../requests/ask/AskToBuy'
import type { Uom } from '../api'
import { useAskPerson } from '../ask/use-ask-person'
import { asTyped, buyingRights, linesOf } from '../model'
import { useBuyingWords } from '../words'
import { thingOf, useOrderWindow } from './use-order-window'

/** One material somebody looks at (the stock, an order's page), and how much of it is missing there. */
export interface BuyMaterial {
  readonly companyId: string
  readonly siteId: string
  readonly item: { readonly id: string; readonly code: string }
  readonly colourId: string | null
  /** What a person calls it. */
  readonly name: string
  readonly supplier: { readonly id: string } | null
  /** In its base unit; null: nothing is missing, the number is still to type. */
  readonly missing: string | null
  readonly uom: Uom
  /** Who asks sends these along: the day it is needed, and why. */
  readonly needDate?: string | null
  readonly reason?: string | null
}
/** ORDER: this person orders. ASK: asks to buy it. TELL: gives the buyer a task. Null: none of them. */
export type BuyWay = 'ORDER' | 'ASK' | 'TELL' | null
export const buyWayOf = (permissions: readonly string[]): BuyWay => {
  const rights = buyingRights(permissions)
  return rights.order ? 'ORDER' : rights.ask ? 'ASK' : rights.tasks ? 'TELL' : null
}

/**
 * "Buy…" beside one material, for every page that shows one. Who orders gets the "Order from …" window with it: the line the list "To buy" has
 * of it already (so that line is done with the order), with what is still to buy, else the material with what is missing. Who may not order asks, in the window that is
 * filled in for them.
 */
export function useBuyMaterial(input: { readonly api: ApiClient; readonly prefix: string; readonly companyId: string | null; readonly permissions: readonly string[]; readonly onChanged: () => void }) {
  const { api, prefix, companyId, permissions, onChanged } = input
  const t = useBuyingWords()
  const comma = useLocale() === 'it'
  const { toast } = useToast()
  const rights = useMemo(() => buyingRights(permissions), [permissions])
  const way = useMemo(() => buyWayOf(permissions), [permissions])
  const [busy, setBusy] = useState(false)
  const order = useOrderWindow({ api, prefix, companyId, seesCost: rights.cost, maySend: rights.order, onChanged })
  const ask = useAskToBuy({ api, prefix, permissions, onAsked: onChanged })
  const person = useAskPerson({ api })

  const buy = async (material: BuyMaterial) => {
    if (way === 'ASK') return ask.open(null, { siteId: material.siteId, itemId: material.item.id, itemColourId: material.colourId, quantity: asTyped(material.missing, comma), uom: material.uom, ...(material.needDate ? { needDate: material.needDate } : {}), ...(material.reason ? { reason: material.reason } : {}) })
    if (way === 'TELL') return person.open({ act: 'BUY', companyId: material.companyId, siteId: material.siteId, words: t('person.wordsBuy', { thing: material.name }) })
    if (way === null || busy) return
    setBusy(true)
    try {
      const { requests } = await listRequests(api, { status: 'OPEN', siteId: material.siteId, q: material.item.code, limit: 100 })
      const listed = requests.filter((row) => row.item.id === material.item.id && (row.colour?.id ?? null) === material.colourId)
      const short = material.missing !== null
      const waiting = linesOf(listed.filter((row) => row.supplier), short, comma).rows
      const supplierId = waiting[0]?.supplier?.id ?? material.supplier?.id
      const quantity = asTyped(material.missing, comma)
      const refs = (rows: readonly BuyRequest[]) => rows.map((row) => ({ kind: row.kind, id: row.refId }))
      // Never bought before: the person says from whom, and the window opens with the thing in it.
      if (!supplierId) {
        const lines = linesOf(listed, short, comma)
        return void order.openNew({ companyId: material.companyId, siteId: material.siteId, name: material.name, requests: refs(lines.rows), typed: lines.typed, item: material.item, colourId: material.colourId, quantity, uom: material.uom })
      }
      const place = { companyId: material.companyId, siteId: material.siteId, supplierId }
      const mine = linesOf(waiting.filter((row) => row.supplier!.id === supplierId), short, comma)
      if (mine.rows.length > 0) return order.open({ place, requests: refs(mine.rows), typed: mine.typed })
      const things = await thingOf(api, { ...material, quantity }, supplierId)
      if (things.length === 0) return void toast(t('notBought', { thing: material.name }), 'warning')
      order.open({ place, requests: [], things })
    } catch {
      toast(t('readFailed'), 'danger')
    } finally {
      setBusy(false)
    }
  }
  const element: ReactNode = (
    <>
      {order.element}
      {ask.element}
      {person.element}
    </>
  )
  return { way, busy, buy: (material: BuyMaterial) => void buy(material), element }
}

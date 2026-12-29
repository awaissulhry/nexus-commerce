'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { buyingRights } from '../../purchasing/buying/model'
import { readPriceFacts, takePriceBack, writePrice, type PricePressed } from '../../purchasing/buying/price-after/model'
import { companyToday } from '../_shared/model'
import { useCoalesced, useLive } from '../_shared/hooks'
import { MoneyTop } from '../money/top/MoneyTop'
import { asksOldList } from '../money/to-pay/model'
import { ToPayPage } from '../money/to-pay/ToPayPage'
import {
  approveMany,
  createForeign,
  findSuppliers,
  getCounts,
  getSdiStatus,
  listInvoices,
  pickUpNow,
  uploadInvoicePdf,
  type InvoiceCounts,
  type InvoiceRow,
  type PickupAnswer,
  type SdiStatus,
} from './api'
import { goodsLines, goodsNet, otherCurrency, pickedOf, pricesSaid, readGoodsHere } from './goods/typed'
import {
  addressOf,
  amountOf,
  EMPTY_FOREIGN,
  foreignProblems,
  invoiceHref,
  liveTouches,
  PAYABLES_NAMESPACE,
  payablesCanOf,
  payablesHref,
  queryOf,
  readProblem,
  refusalPhrase,
  writeProblem,
  type PayablesAddress,
} from './model'
import { PayablesListView, type BulkAnswer, type ForeignModel, type PayablesListModel, type Part } from './view/PayablesListView'
// B-W2b-417: Self-invoices TD17/18/19 (design sec:selfinv).
import { SelfInvoices } from './self-invoices/SelfInvoices'
// B-W2b-GB02: the SDI inbox (the deliveries the pickup could not record).
import { SdiInbox } from './inbox/SdiInbox'
// B-W2b-425: the band's Payment proposal and its pop-up.
import { PaymentProposal } from './proposal/PaymentProposal'
import { useUpdates } from '../../../shell/live/use-updates'

const EMPTY_WINDOW: ForeignModel = { draft: EMPTY_FOREIGN, suppliers: null, problems: null, busy: false, deliveries: [], prices: false }
const SLOW_MS = 1000
const SEARCH_MS = 300

/**
 * `/w/<company>/finance/payables` (SCR-153): reads the tiles (`GET /payables/invoices/counts`), the SDI pickup state
 * (`GET /payables/sdi`) and the invoices of the address (`?f=&tile=&q=`, 50 a page with Show more; N33: `f` is the filter bar, under which the tiles count too); counts the live
 * supplier-invoice events behind "N updates · Show" (the tiles are read again at once). Writes: the bulk approval (each
 * invoice its own command; the answer per row in words), Pick up now, and "Add foreign invoice" (the PDF put on the
 * supplier, then ONE registration that copies it onto the invoice; the new record opens). Without payables.view it asks
 * the API nothing (the view says why).
 */
/** What we must pay; every older address of the list of all supplier invoices (a filter, a search, a window) still opens that list. */
export function PayablesPage() {
  if (!asksOldList(useSearchParams())) return <ToPayPage />
  return (
    <WithMessages namespaces={[PAYABLES_NAMESPACE]}>
      <AllSupplierInvoices />
    </WithMessages>
  )
}

function AllSupplierInvoices() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const prefix = pathname.replace(/\/finance\/payables\/?$/, '')
  const can = useMemo(() => payablesCanOf(session.permissions), [session.permissions])
  const t = useT(PAYABLES_NAMESPACE)
  const { doneWithUndo } = useUndo()
  /** Buys, sends orders and sees costs: writes what goods cost. */
  const prices = useMemo(() => {
    const rights = buyingRights(session.permissions)
    return rights.order && rights.cost
  }, [session.permissions])
  const address = useMemo(() => addressOf(params), [params])
  const companyId = session.company?.id ?? null
  const today = companyToday()

  const [counts, setCounts] = useState<Part<InvoiceCounts>>({ value: null, problem: null })
  const [sdi, setSdi] = useState<Part<SdiStatus>>({ value: null, problem: null })
  const [list, setList] = useState<{ problem: string | null; slow: boolean }>({ problem: null, slow: false })
  const [rows, setRows] = useState<InvoiceRow[] | null>(null)
  const [count, setCount] = useState<number | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [readAt, setReadAt] = useState<number | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<PayablesListModel['notice']>(null)
  const [bulk, setBulk] = useState<BulkAnswer | null>(null)
  const [pickup, setPickup] = useState<PickupAnswer | null>(null)
  const [foreign, setForeign] = useState<ForeignModel>(EMPTY_WINDOW)
  const pdf = useRef<File | null>(null)
  const foreignKey = useRef(newIdempotencyKey())
  const asked = useRef(address)
  asked.current = address

  // N33: an answer of filters that no longer stand is dropped (the list's and the tiles' reads each have their number).
  const countsId = useRef(0)
  const loadCounts = useCallback(async () => {
    if (!can.view) return
    const id = ++countsId.current
    try {
      const value = await getCounts(api, queryOf(asked.current, companyId))
      if (id === countsId.current) setCounts({ value, problem: null })
    } catch (error) {
      if (id === countsId.current) setCounts((current) => ({ value: current.value, problem: readProblem(error) }))
    }
  }, [api, can.view, companyId])
  const loadSdi = useCallback(async () => {
    if (!can.view) return
    try {
      setSdi({ value: await getSdiStatus(api, companyId), problem: null })
    } catch (error) {
      setSdi({ value: null, problem: readProblem(error) })
    }
  }, [api, can.view, companyId])
  const loadTiles = useCallback(async () => {
    await Promise.all([loadCounts(), loadSdi()])
  }, [loadCounts, loadSdi])

  const readId = useRef(0)
  const loadList = useCallback(async () => {
    if (!can.view) return
    const id = ++readId.current
    const slow = setTimeout(() => setList((current) => ({ ...current, slow: true })), SLOW_MS)
    try {
      const page = await listInvoices(api, queryOf(asked.current, companyId))
      if (id !== readId.current) return
      setRows(page.items)
      setCount(page.count)
      setCursor(page.nextCursor)
      setList({ problem: null, slow: false })
      setReadAt(Date.now())
      setUpdates(0)
    } catch (error) {
      if (id === readId.current) {
        setRows(null)
        setList({ problem: readProblem(error), slow: false })
      }
    } finally {
      clearTimeout(slow)
    }
  }, [api, can.view, companyId])

  const filterKey = `${address.f}|${address.tile}|${address.q}`
  useEffect(() => {
    setRows(null)
    setCursor(null) // N33: "Show more" waits for the new filter's own first page
    setList({ problem: null, slow: false })
    void loadList()
  }, [loadList, filterKey])
  useEffect(() => {
    void loadCounts()
  }, [loadCounts, address.f, address.q])
  useEffect(() => {
    void loadSdi()
  }, [loadSdi])

  // "Add foreign invoice" opened: the suppliers and workshops are listed at once (the search narrows them).
  useEffect(() => {
    if (!address.adding || !can.manage || foreign.suppliers !== null) return
    findSuppliers(api, '')
      .then((found) => setForeign((current) => ({ ...current, suppliers: found })))
      .catch(() => setForeign((current) => ({ ...current, suppliers: [] })))
  }, [address.adding, can.manage, api])

  // What came from the chosen supplier and has no invoice yet: this one may be for it.
  const typedFor = address.adding && can.manage && companyId && foreign.draft.country !== 'IT' ? foreign.draft.partyId : null
  useEffect(() => {
    setForeign((current) => ({ ...current, deliveries: [], prices }))
    if (!typedFor || !companyId) return
    let gone = false
    readGoodsHere(api, companyId, typedFor)
      .then((deliveries) => (gone ? undefined : setForeign((current) => ({ ...current, deliveries }))))
      .catch(() => undefined) // The invoice is typed as before; its goods can be named on its page.
    return () => {
      gone = true
    }
  }, [api, companyId, prices, typedFor])

  const tilesAgain = useCoalesced(() => void loadTiles(), 800)
  const live = useLive(
    (change) => {
      if (!liveTouches(change)) return
      news(change)
      tilesAgain()
    },
    () => {
      void loadTiles()
      void loadList()
    },
    can.view,
  )

  const go = (next: Partial<PayablesAddress>) => router.replace(payablesHref(prefix, { ...asked.current, ...next }, params), { scroll: false })
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const supplierTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (searchTimer.current) clearTimeout(searchTimer.current)
      if (supplierTimer.current) clearTimeout(supplierTimer.current)
    },
    [],
  )

  const more = async () => {
    if (!cursor) return
    const id = readId.current
    try {
      const page = await listInvoices(api, queryOf(asked.current, companyId, cursor))
      if (id !== readId.current) return
      setRows((current) => [...(current ?? []), ...page.items.filter((row) => !current?.some((seen) => seen.id === row.id))])
      setCursor(page.nextCursor)
    } catch (error) {
      if (id === readId.current) setNotice({ tone: 'danger', phrases: writeProblem(error).phrases })
    }
  }

  const closeForeign = () => {
    pdf.current = null
    foreignKey.current = newIdempotencyKey()
    setForeign({ ...EMPTY_WINDOW, prices })
    go({ adding: false })
  }

  const submitForeign = async () => {
    const draft = foreign.draft
    const deliveries = draft.kind === 'INVOICE' ? foreign.deliveries : []
    const goods = pickedOf(deliveries, draft.goods)
    const sum = goods.length > 0 ? goodsNet(deliveries, draft.goods) : null
    if (!companyId || !draft.partyId || !pdf.current || foreignProblems(draft, today, goods.length > 0 ? { net: sum, otherCurrency: otherCurrency(deliveries, draft.goods, draft.currency) } : null).length > 0) return
    setForeign((current) => ({ ...current, busy: true, problems: null }))
    try {
      const fileId = await uploadInvoicePdf(api, { companyId, partyId: draft.partyId }, pdf.current)
      const net = sum ?? amountOf(draft.net)!
      const vat = amountOf(draft.vat, true)!
      const rate = draft.vatRate.trim().replace(',', '.')
      const zero = Number(rate) === 0
      const created = await createForeign(
        api,
        {
          companyId,
          partyId: draft.partyId,
          kind: draft.kind,
          number: draft.number.trim(),
          issueDate: draft.issueDate,
          currency: draft.currency,
          dueDate: draft.dueDate || null,
          netTotal: net,
          vatTotal: vat,
          grossTotal: net + vat,
          fileId,
          internalNote: draft.note.trim() || null,
          lines: goods.length > 0 ? goodsLines(deliveries, draft.goods, draft.currency, { vatRatePct: rate, vatNature: zero ? draft.vatNature.trim() : null }) : [
            {
              kind: 'SERVICE',
              description: draft.description.trim(),
              itemCode: null,
              quantity: null,
              uom: null,
              unitPrice: null,
              netAmount: net,
              vatRatePct: rate,
              vatNature: zero ? draft.vatNature.trim() : null,
            },
          ],
        },
        foreignKey.current,
      )
      // What the invoice asks is the price of goods that wait for one. It did not go? The invoice's own page asks for it.
      const written: PricePressed[] = []
      for (const one of prices ? goods.filter((entry) => entry.waitsForPrice) : []) {
        try {
          const facts = await readPriceFacts(api, { ...(one.order ? { purchaseOrderId: one.order.id } : { receiptId: one.receipt.id }), invoiceId: created.id })
          const lines = pricesSaid(facts, one, draft.goods)
          if (lines) written.push(await writePrice(api, { ...(facts.receipt ? { receiptId: facts.receipt.id } : { purchaseOrderId: facts.order!.id }), version: (facts.receipt ?? facts.order)!.version, lines }, newIdempotencyKey()))
        } catch {
          // Said on the invoice's page.
        }
      }
      if (written.length > 0) {
        doneWithUndo({
          message: t('foreign.goods.done', { number: created.number }),
          undone: t('foreign.goods.undone'),
          undo: async (undoKey) => {
            for (const [index, done] of written.entries()) await takePriceBack(api, done, `${undoKey}-${index}`)
          },
        })
      }
      pdf.current = null
      foreignKey.current = newIdempotencyKey()
      setForeign({ ...EMPTY_WINDOW, prices })
      router.push(invoiceHref(prefix, created.id, 'lines'))
    } catch (error) {
      setForeign((current) => ({ ...current, busy: false, problems: writeProblem(error).phrases }))
    }
  }

  const model: PayablesListModel = {
    prefix,
    can,
    today,
    address,
    counts,
    sdi,
    list,
    rows,
    count,
    more: cursor !== null,
    readAt,
    live,
    updates,
    busy,
    notice,
    bulk,
    pickup,
    foreign: address.adding && can.manage ? foreign : null,
  }

  return (
    <PayablesListView
      model={model}
      top={<MoneyTop tab="pay" />}
      selfInvoices={<SelfInvoices />}
      inbox={<SdiInbox />}
      proposal={<PaymentProposal prefix={prefix} />}
      actions={{
        onAddress: go,
        onSearch: (text) => {
          if (searchTimer.current) clearTimeout(searchTimer.current)
          searchTimer.current = setTimeout(() => go({ q: text.trim() || null }), SEARCH_MS)
        },
        onRetry: (part) => {
          if (part === 'list') void loadList()
          else void loadTiles()
        },
        onMore: () => void more(),
        onShowUpdates: () => {
          void loadList()
          void loadTiles()
        },
        onOpen: (row) => router.push(invoiceHref(prefix, row.id)),
        onApprove: (picked, clear) => {
          if (busy || picked.length === 0) return
          setBusy(true)
          setNotice(null)
          setBulk(null)
          void (async () => {
            try {
              const answer = await approveMany(
                api,
                picked.map((row) => ({ id: row.id, version: row.version })),
              )
              const numbers = new Map(picked.map((row) => [row.id, row.number]))
              setBulk({
                approved: answer.approved,
                refused: answer.results
                  .filter((result) => !result.approved)
                  .map((result) => ({
                    id: result.id,
                    number: numbers.get(result.id) ?? result.id,
                    phrases: result.refusals.length > 0 ? result.refusals.map((entry) => refusalPhrase(entry.code)) : [{ key: 'refusal.other' }],
                  })),
              })
              clear()
              await Promise.all([loadList(), loadTiles()])
            } catch (error) {
              setNotice({ tone: 'danger', phrases: writeProblem(error).phrases })
            } finally {
              setBusy(false)
            }
          })()
        },
        onPickUp: () => {
          if (busy || !companyId) return
          setBusy(true)
          setNotice(null)
          setPickup(null)
          void (async () => {
            try {
              setPickup(await pickUpNow(api, companyId))
              await Promise.all([loadList(), loadTiles()])
            } catch (error) {
              setNotice({ tone: 'danger', phrases: writeProblem(error).phrases })
            } finally {
              setBusy(false)
            }
          })()
        },
        onDismissNotice: () => setNotice(null),
        onDismissBulk: () => setBulk(null),
        onDismissPickup: () => setPickup(null),
        foreign: {
          onChange: (draft) => setForeign((current) => ({ ...current, draft, problems: null })),
          onSupplierQuery: (text) => {
            if (supplierTimer.current) clearTimeout(supplierTimer.current)
            supplierTimer.current = setTimeout(() => {
              findSuppliers(api, text)
                .then((found) => setForeign((current) => ({ ...current, suppliers: found })))
                .catch((error: unknown) => setForeign((current) => ({ ...current, suppliers: [], problems: [{ key: readProblem(error) }] })))
            }, SEARCH_MS)
          },
          onFile: (file) => {
            pdf.current = file
            setForeign((current) => ({ ...current, draft: { ...current.draft, fileName: file ? file.name : null } }))
          },
          onSubmit: () => void submitForeign(),
          onClose: closeForeign,
        },
      }}
    />
  )
}

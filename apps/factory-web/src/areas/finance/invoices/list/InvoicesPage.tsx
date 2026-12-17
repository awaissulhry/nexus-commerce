'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { getSdi, invoiceFromDdts, invoiceFromShipment, listInvoices, shippedNotInvoiced, type InvoiceRow } from '../../_shared/api' // B-W2b-GB02 (G148): + invoiceFromShipment
import { fromDdtsOfAddress } from './list-model' // B-TH-244
import { downloadText, useCoalesced, useLive } from '../../_shared/hooks'
import { abilitiesOf, INVOICES_BAR, invoicesAddressOf, invoicesAddressWith, invoicesCsv, invoicesTouched, readProblem, romeToday, tilesUnder, writeProblem, type InvoicesAddress } from '../../_shared/model' // N33: the address of the two filter bars
import { createDeferred, deferredDue, draftReturnCredit, returnCredit as readReturnCredit, type Deferred } from '../daily/api'
import { shippedViewOf, type ShippedView } from '../daily/model'
import type { InvoicesListModel } from './list-model'
import { InvoicesListView } from './view/InvoicesListView'
// B-W2b-417: invoices in depth — the test-mode banner, New ▾ (credit note · debit note), Monthly invoice run, Stamp duty this quarter.
import { DebitNote } from '../debit-note/DebitNote'
import type { NewKind } from '../debit-note/model'
import { NewMenu } from '../debit-note/view/NewMenu'
import { MonthlyRun } from '../monthly-run/MonthlyRun'
import { StampDutyQuarters } from '../stamp-duty/StampDutyQuarters'
import { DEPTH } from '../test-mode/depth'
import { TestModeBanner } from '../test-mode/TestModeBanner'
import { DepthWord } from '../test-mode/view/DepthWord'
// B-W2b-GB02 (G152): the declarations of intent (Invoices' ⋯, a declaration's link).
import { Declarations } from '../intent/Declarations'
import { IntentWord } from '../intent/view/IntentWord'

/**
 * `/w/<company>/finance/invoices` (SCR-080): reads the invoices the filter bar leaves (N33: `?f=`, with the older
 * `?status=REJECTED`, `?docType=TD04` read into it — Home › Today's links land here), 50 a page with "Show more" (cursor),
 * the tiles (one read per tile, each up to 200, under the same bar without its status), the rejected invoices with their SDI
 * deadline (never narrowed by the bar), and the DDTs shipped and not invoiced (read whole; their own bar `?f2=`); keeps them live (an invoice issued, sent, delivered or rejected, a payment placed, goods shipped: rows
 * wait behind "N updates · Show", the tiles and the shipped list follow at once). "Invoice shipped goods" makes one draft
 * from DDTs and opens it. Export N = CSV of the selected rows.
 */
export function InvoicesPage() {
  return (
    <WithMessages namespaces={['finance', 'finance-daily', DEPTH, 'lists']}>
      <InvoicesContainer />
    </WithMessages>
  )
}

const TILE_LIMIT = 200

/** owr-gh-s2-held-reads: what a refused read says (readProblem of a 403), said at once without the read. */
const NOT_YOURS = 'problem.read.forbidden'

function InvoicesContainer() {
  const t = useT('finance')
  const locale = useLocale()
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const prefix = pathname.replace(/\/finance\/invoices\/?$/, '')
  const can = useMemo(() => abilitiesOf(session.permissions), [session.permissions])
  // ---- N33: the two filter bars of the page, in its address
  const address = useMemo(() => invoicesAddressOf(params), [params])
  const term = INVOICES_BAR.term(address)
  const under = tilesUnder(address)
  const go = useCallback((next: Partial<InvoicesAddress>) => router.replace(`${pathname}${invoicesAddressWith(params?.toString() ?? '', next)}`, { scroll: false }), [router, pathname, params])
  // ---- end N33

  // owr-gh-s2-held-reads (glitch hunt, BASE sweep P3): without invoices.view every read here is refused (403: the list, the tiles,
  // the shipped goods, the deferred invoices, a return's credit notes): the page says so at once and asks nothing.
  const mayRead = can.viewInvoices
  const [list, setList] = useState<InvoicesListModel['list']>({ items: null, more: false, problem: mayRead ? null : NOT_YOURS })
  const [cursor, setCursor] = useState<string | null>(null)
  const [tiles, setTiles] = useState<InvoicesListModel['tiles']>(null)
  const [queue, setQueue] = useState<InvoicesListModel['queue']>({ value: null, problem: mayRead ? null : NOT_YOURS })
  const [rejected, setRejected] = useState<InvoicesListModel['rejected']>([])
  const [asOf, setAsOf] = useState<string | null>(null)
  const [updates, setUpdates] = useState(0)
  const [notice, setNotice] = useState<InvoicesListModel['notice']>(null)
  const returnId = params?.get('return') ?? null
  // B-TH-244: `?new=1&ddts=…&party=…` (Sales › Orders' "Invoice shipped goods for N") opens the dialog with those DDTs chosen.
  const [dialog, setDialog] = useState<InvoicesListModel['dialog']>(fromDdtsOfAddress(params) ?? (returnId ? { kind: 'returnCredit', returnId } : null))
  // B-W2a-80: the deferred invoices due (tile + saved filter), a return's credit notes (`?return=<id>`).
  const shippedView = shippedViewOf(params)
  const [deferred, setDeferred] = useState<Deferred | null>(null)
  const [returnCredit, setReturnCredit] = useState<NonNullable<InvoicesListModel['returnCredit']>>({ value: null, problem: null })
  const [dialogProblem, setDialogProblem] = useState<InvoicesListModel['dialogProblem']>(null)
  const [busy, setBusy] = useState(false)
  // B-W2b-417: the in-depth dialog open (the monthly run, the stamp duty quarters, New ▾'s credit or debit note).
  // B-W2b-GB02 (G146): `?stamp=<quarter>` (a stamp duty alert's record) opens the quarters at once.
  // B-W2b-GB02 (G152): `?intent=<declaration>` (a declaration's link) opens the declarations of intent on it.
  const [depthDialog, setDepthDialog] = useState<'run' | 'stamp' | 'intent' | NewKind | null>(params?.get('stamp') ? 'stamp' : params?.get('intent') ? 'intent' : null)
  const readId = useRef(0)
  const countsId = useRef(0) // N33: the tiles of an older filter never take the place of the new ones

  const readTiles = useCallback(async () => {
    if (!mayRead) return
    const id = ++countsId.current
    try {
      const [drafts, atSdi, rejectedPage, notDelivered] = await Promise.all(
        (['DRAFT', 'SENT', 'REJECTED', 'NOT_DELIVERABLE'] as const).map((status) => listInvoices(api, { status, f: under, limit: TILE_LIMIT })),
      )
      if (id !== countsId.current) return
      setTiles({ drafts: drafts!.invoices.length, atSdi: atSdi!.invoices.length, rejected: rejectedPage!.invoices.length, notDelivered: notDelivered!.invoices.length })
      // The rejected notice: the newest three with SDI's deadline to send them again (one read each). N33: of every invoice, whatever the bar says.
      const shown = (under ? await listInvoices(api, { status: 'REJECTED', limit: 3 }) : rejectedPage!).invoices.slice(0, 3)
      const withDeadline = await Promise.all(
        shown.map(async (row) => {
          try {
            const sdi = await getSdi(api, row.id)
            return { id: row.id, number: row.number, partyName: row.partyName, deadline: sdi.deadline?.deadline ?? null, overdue: sdi.deadline?.overdue ?? false }
          } catch {
            return { id: row.id, number: row.number, partyName: row.partyName, deadline: null, overdue: false }
          }
        }),
      )
      if (id === countsId.current) setRejected(withDeadline)
    } catch {
      if (id === countsId.current) setTiles(null)
    }
  }, [api, mayRead, under])

  const readQueue = useCallback(async () => {
    if (!mayRead) return
    // The deferred invoices due come from the same DDTs: read beside them ("—" on the tile when it fails).
    deferredDue(api)
      .then(setDeferred)
      .catch(() => setDeferred(null))
    try {
      setQueue({ value: await shippedNotInvoiced(api), problem: null })
    } catch (error) {
      setQueue({ value: null, problem: readProblem(error) })
    }
  }, [api, mayRead])

  const readReturn = useCallback(
    async (id: string) => {
      if (!mayRead) {
        setReturnCredit({ value: null, problem: NOT_YOURS })
        return
      }
      setReturnCredit({ value: null, problem: null })
      try {
        setReturnCredit({ value: await readReturnCredit(api, id), problem: null })
      } catch (error) {
        setReturnCredit({ value: null, problem: readProblem(error) })
      }
    },
    [api, mayRead],
  )
  useEffect(() => {
    if (returnId) void readReturn(returnId)
  }, [returnId, readReturn])

  const load = useCallback(async () => {
    if (!mayRead) return
    const id = ++readId.current
    void readTiles()
    setList((current) => ({ ...current, problem: null }))
    try {
      const page = await listInvoices(api, { f: term })
      if (id !== readId.current) return
      setList({ items: page.invoices, more: page.nextCursor !== null, problem: null })
      setCursor(page.nextCursor)
      setAsOf(new Date().toISOString())
      setUpdates(0)
    } catch (error) {
      if (id !== readId.current) return
      setList({ items: null, more: false, problem: readProblem(error) })
    }
  }, [api, term, readTiles, mayRead])

  useEffect(() => {
    if (!mayRead) return
    setList({ items: null, more: false, problem: null })
    void load()
  }, [load, mayRead])
  // N33: the shipped goods are read whole: a change of either bar does not read them again.
  useEffect(() => void readQueue(), [readQueue])
  const loadAll = useCallback(() => {
    void load()
    void readQueue()
  }, [load, readQueue])

  const more = useCallback(async () => {
    if (!cursor) return
    const id = readId.current // N33: a page of an older filter never joins the new rows
    try {
      const page = await listInvoices(api, { f: term, cursor })
      if (id !== readId.current) return
      setList((current) => ({ items: [...(current.items ?? []), ...page.invoices.filter((row) => !current.items?.some((seen) => seen.id === row.id))], more: page.nextCursor !== null, problem: null }))
      setCursor(page.nextCursor)
    } catch (error) {
      if (id !== readId.current) return
      setNotice({ tone: 'danger', words: { key: readProblem(error) } })
    }
  }, [api, cursor, term])

  // Live: an invoice or payment event, goods shipped → "N updates · Show"; the tiles and the shipped list follow at once.
  const recount = useCoalesced(() => {
    void readTiles()
    void readQueue()
  }, 800)
  const live = useLive(
    (change) => {
      if (!invoicesTouched(change)) return
      if (change.type.startsWith('invoice.') || change.type.startsWith('payment.')) setUpdates((count) => count + 1)
      recount()
    },
    loadAll,
  )

  const exportRows = useCallback(
    (ids: string[]) => {
      const picked = (list.items ?? []).filter((row: InvoiceRow) => ids.includes(row.id))
      downloadText(`invoices-${romeToday()}.csv`, invoicesCsv(picked, can.price, { header: (column) => t(`csv.${column}`), docType: (docType) => t(`docType.${docType}`), status: (status) => t(`invoiceStatus.${status}`) }, locale))
    },
    [list.items, can.price, t, locale],
  )

  const create = useCallback(
    async (input: { ddtIds: string[]; docType: 'TD01' | 'TD24' }) => {
      if (busy) return
      setBusy(true)
      setDialogProblem(null)
      try {
        const answer = await invoiceFromDdts(api, input, newIdempotencyKey())
        setDialog(null)
        router.push(`${prefix}/finance/invoices/${answer.invoice.id}?tab=lines`)
      } catch (error) {
        const words = writeProblem(error)
        setDialogProblem(words)
        if (words.reload) void readQueue()
      } finally {
        setBusy(false)
      }
    },
    [api, busy, prefix, router, readQueue],
  )

  // ---- B-W2b-GB02 (G148): the immediate invoice of a shipment that left without a DDT; a refusal shows as the notice.
  const createFromShipment = useCallback(
    async (shipmentId: string) => {
      if (busy) return
      setBusy(true)
      setNotice(null)
      try {
        const answer = await invoiceFromShipment(api, shipmentId, newIdempotencyKey())
        router.push(`${prefix}/finance/invoices/${answer.invoice.id}?tab=lines`)
      } catch (error) {
        const words = writeProblem(error)
        setNotice({ tone: 'danger', words: words.params ? { key: words.key, params: words.params } : { key: words.key } })
        if (words.reload) void readQueue()
      } finally {
        setBusy(false)
      }
    },
    [api, busy, prefix, router, readQueue],
  )
  // ---- end B-W2b-GB02

  const createMonth = useCallback(
    async (group: { companyId: string; partyId: string; month: string }) => {
      if (busy) return
      setBusy(true)
      setDialogProblem(null)
      try {
        const invoice = await createDeferred(api, group, newIdempotencyKey())
        setDialog(null)
        router.push(`${prefix}/finance/invoices/${invoice.id}?tab=lines`)
      } catch (error) {
        const words = writeProblem(error)
        setDialogProblem(words)
        if (words.reload) void readQueue()
      } finally {
        setBusy(false)
      }
    },
    [api, busy, prefix, router, readQueue],
  )

  const createReturnCredit = useCallback(
    async (lineIds: string[] | null) => {
      if (busy || !returnId) return
      setBusy(true)
      setDialogProblem(null)
      try {
        const answer = await draftReturnCredit(api, returnId, lineIds, newIdempotencyKey())
        setDialog(null)
        const first = answer.creditNotes[0]
        if (first) router.push(`${prefix}/finance/invoices/${first.id}?tab=lines`)
        else void readReturn(returnId)
      } catch (error) {
        const words = writeProblem(error)
        setDialogProblem(words)
        if (words.reload) void readReturn(returnId)
      } finally {
        setBusy(false)
      }
    },
    [api, busy, prefix, returnId, router, readReturn],
  )

  const model: InvoicesListModel = { prefix, can, today: romeToday(), filter: term, shippedFilter: address.f2, list, tiles, queue, deferred, shippedView, returnCredit, rejected, asOf, live, updates, notice, dialog, dialogProblem, busy }

  const closeDepth = () => setDepthDialog(null)
  return (
    <InvoicesListView
      model={model}
      depth={{
        banner: <TestModeBanner />,
        newMenu: <NewMenu can={can} paymentsHref={`${prefix}/finance/payments?new=1`} onNew={setDepthDialog} />,
        more: [
          { id: 'run', label: <DepthWord k="more.run" />, onSelect: () => setDepthDialog('run') },
          { id: 'stamp', label: <DepthWord k="more.stamp" />, onSelect: () => setDepthDialog('stamp') },
          // B-W2b-GB02 (G152): the customers' declarations of intent.
          { id: 'intent', label: <IntentWord k="menu" />, onSelect: () => setDepthDialog('intent') },
        ],
        dialogs:
          depthDialog === 'run' ? (
            <MonthlyRun onClose={closeDepth} />
          ) : depthDialog === 'stamp' ? (
            <StampDutyQuarters onClose={closeDepth} />
          ) : depthDialog === 'intent' ? (
            // B-W2b-GB02 (G152)
            <Declarations openId={params?.get('intent') ?? null} onClose={closeDepth} />
          ) : depthDialog ? (
            <DebitNote kind={depthDialog} onClose={closeDepth} />
          ) : null,
      }}
      actions={{
        // N33
        onFilter: (next) => go(INVOICES_BAR.change(address, next)),
        onShippedFilter: (next) => go({ f2: next }),
        onMore: () => void more(),
        onRetry: () => void load(),
        onRetryQueue: () => void readQueue(),
        onShowUpdates: loadAll,
        onOpen: (id) => router.push(`${prefix}/finance/invoices/${id}`),
        onExport: exportRows,
        onDialog: (next) => {
          if (!next && dialog?.kind === 'returnCredit') {
            const search = new URLSearchParams(params?.toString() ?? '')
            search.delete('return')
            const text = search.toString()
            router.replace(text ? `${pathname}?${text}` : pathname)
          }
          setDialog(next)
          setDialogProblem(null)
        },
        onCreateFromDdts: (input) => void create(input),
        onCreateFromShipment: (shipmentId) => void createFromShipment(shipmentId), // B-W2b-GB02 (G148)
        onShippedView: (next: ShippedView) => {
          const search = new URLSearchParams(params?.toString() ?? '')
          if (next === 'deferred') search.set('shipped', 'deferred')
          else search.delete('shipped')
          const text = search.toString()
          router.replace(text ? `${pathname}?${text}` : pathname)
        },
        onCreateDeferred: (group) => void createMonth(group),
        onRetryReturnCredit: () => returnId && void readReturn(returnId),
        onCreateReturnCredit: (lineIds) => void createReturnCredit(lineIds),
        onDismissNotice: () => setNotice(null),
      }}
    />
  )
}


'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { sellsAbroad } from '../../../../lib/session/session'
import { WithMessages } from '../../../../record-panels/i18n'
import { listInvoices, type InvoiceRow } from '../../_shared/api'
import { downloadText, useLive } from '../../_shared/hooks'
import { abilitiesOf, INVOICES_BAR, invoicesAddressOf, invoicesAddressWith, invoicesCsv, invoicesTouched, readProblem, companyToday, writeProblem, type InvoicesAddress } from '../../_shared/model' // N33: the address of the two filter bars
import { draftReturnCredit, returnCredit as readReturnCredit } from '../daily/api'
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
import type { ReactNode } from 'react'
import { withAsk } from '@nexus/factory-domain/views/filters/spec'
import type { MenuItemDef } from '@nexus/ui/components'
import { InvoicesDesk } from '../desk/InvoicesDesk'
import { deskAddressOf, PAYMENT_OF, type DeskTab } from '../desk/model'
import { useUpdates } from '../../../../shell/live/use-updates'

/** What the page around the list of invoices takes from it (../desk/InvoicesDesk): the list in one of its tabs, the menus, the windows. */
export interface InvoicesPageParts {
  readonly list: (tab: Exclude<DeskTab, 'todo'>) => ReactNode
  readonly newMenu: ReactNode
  readonly more: readonly MenuItemDef[]
  readonly banner: ReactNode
  readonly windows: ReactNode
}

/**
 * `/w/<company>/finance/invoices`: the list of invoices of its tabs Not paid, Paid and All (what waits is ../desk): the invoices the filter
 * bar leaves (N33: `?f=`, with the older `?status=REJECTED`, `?docType=TD04` read into it — Home › Today's links land here), 50 a page with
 * "Show more" (cursor), kept live (rows wait behind "N updates · Show"); a return's credit notes (`?return=`); Export N = CSV of the selected
 * rows; and the page's windows (New ▾, the monthly run, stamp duty, the declarations of intent).
 */
export function InvoicesPage() {
  return (
    <WithMessages namespaces={['finance', 'finance-daily', DEPTH, 'lists']}>
      <InvoicesContainer />
    </WithMessages>
  )
}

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
  // ---- N33: the filter bar, in the page's address; the tabs Not paid and Paid ask for their own payment states
  const address = useMemo(() => invoicesAddressOf(params), [params])
  const tab = deskAddressOf(params).tab ?? 'todo'
  const paid = tab === 'todo' ? null : PAYMENT_OF[tab]
  const term = paid ? withAsk(INVOICES_BAR.term(address), 'payment', { kind: 'choice', values: [...paid] }) : INVOICES_BAR.term(address)
  const go = useCallback((next: Partial<InvoicesAddress>) => router.replace(`${pathname}${invoicesAddressWith(params?.toString() ?? '', next)}`, { scroll: false }), [router, pathname, params])
  // ---- end N33

  // owr-gh-s2-held-reads (glitch hunt, BASE sweep P3): without invoices.view every read here is refused (403: the list, a return's
  // credit notes): the page says so at once and asks nothing.
  const mayRead = can.viewInvoices
  const [list, setList] = useState<InvoicesListModel['list']>({ items: null, more: false, problem: mayRead ? null : NOT_YOURS })
  const [cursor, setCursor] = useState<string | null>(null)
  const [asOf, setAsOf] = useState<string | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const [notice, setNotice] = useState<InvoicesListModel['notice']>(null)
  const returnId = params?.get('return') ?? null
  const [dialog, setDialog] = useState<InvoicesListModel['dialog']>(returnId ? { kind: 'returnCredit', returnId } : null)
  // B-W2a-80: a return's credit notes (`?return=<id>`).
  const [returnCredit, setReturnCredit] = useState<NonNullable<InvoicesListModel['returnCredit']>>({ value: null, problem: null })
  const [dialogProblem, setDialogProblem] = useState<InvoicesListModel['dialogProblem']>(null)
  const [busy, setBusy] = useState(false)
  // B-W2b-417: the in-depth dialog open (the monthly run, the stamp duty quarters, New ▾'s credit or debit note).
  // B-W2b-GB02 (G146): `?stamp=<quarter>` (a stamp duty alert's record) opens the quarters at once.
  // B-W2b-GB02 (G152): `?intent=<declaration>` (a declaration's link) opens the declarations of intent on it.
  const [depthDialog, setDepthDialog] = useState<'run' | 'stamp' | 'intent' | NewKind | null>(params?.get('stamp') ? 'stamp' : params?.get('intent') ? 'intent' : null)
  const readId = useRef(0)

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
  }, [api, term, mayRead])

  // What waits stands on a tab of its own: the list is read when a tab of it is open.
  const listed = tab !== 'todo'
  useEffect(() => {
    if (!mayRead) return
    setList({ items: null, more: false, problem: null })
    if (listed) void load()
  }, [load, mayRead, listed])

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

  // Live: an invoice or a payment event → "N updates · Show".
  const live = useLive(
    (change) => {
      if (listed && invoicesTouched(change) && (change.type.startsWith('invoice.') || change.type.startsWith('payment.'))) news(change)
    },
    () => {
      if (listed) void load()
    },
  )

  const exportRows = useCallback(
    (ids: string[]) => {
      const picked = (list.items ?? []).filter((row: InvoiceRow) => ids.includes(row.id))
      downloadText(`invoices-${companyToday()}.csv`, invoicesCsv(picked, can.price, { header: (column) => t(`csv.${column}`), docType: (docType) => t(`docType.${docType}`), status: (status) => t(`invoiceStatus.${status}`) }, locale))
    },
    [list.items, can.price, t, locale],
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

  const model: InvoicesListModel = { prefix, tabAlone: paid && INVOICES_BAR.term(address) === '' && (tab === 'unpaid' || tab === 'paid') ? tab : null, goodsHref: session.permissions.includes('shipping.view') ? `${prefix}/warehouse/ready-to-ship` : null, can, abroad: sellsAbroad(session.company), today: companyToday(), filter: term, list, returnCredit, asOf, live, updates, notice, dialog, dialogProblem, busy }

  const closeDepth = () => setDepthDialog(null)
  const table = (
    <InvoicesListView
      model={model}
      actions={{
        // N33
        onFilter: (next) => go(INVOICES_BAR.change(address, next)),
        onMore: () => void more(),
        onRetry: () => void load(),
        onShowUpdates: () => void load(),
        onOpen: (id) => router.push(`${prefix}/finance/invoices/${id}`),
        onExport: exportRows,
        onDialog: () => {
          const search = new URLSearchParams(params?.toString() ?? '')
          search.delete('return')
          const text = search.toString()
          router.replace(text ? `${pathname}?${text}` : pathname)
          setDialog(null)
          setDialogProblem(null)
        },
        onRetryReturnCredit: () => returnId && void readReturn(returnId),
        onCreateReturnCredit: (lineIds) => void createReturnCredit(lineIds),
        onDismissNotice: () => setNotice(null),
      }}
    />
  )
  return (
    <InvoicesDesk
      parts={{
        list: () => table,
        banner: <TestModeBanner />,
        newMenu: <NewMenu can={can} paymentsHref={`${prefix}/finance/payments?new=1`} onNew={setDepthDialog} />,
        more: [
          { id: 'run', label: <DepthWord k="more.run" />, onSelect: () => setDepthDialog('run') },
          { id: 'stamp', label: <DepthWord k="more.stamp" />, onSelect: () => setDepthDialog('stamp') },
          // B-W2b-GB02 (G152): the customers' declarations of intent.
          { id: 'intent', label: <IntentWord k="menu" />, onSelect: () => setDepthDialog('intent') },
          { id: 'settings', label: <DepthWord k="more.settings" />, href: `${prefix}/finance/settings` },
        ],
        windows:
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
    />
  )
}

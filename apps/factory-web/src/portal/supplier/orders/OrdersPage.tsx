'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { SUPPLIER_STATE_WORDS, type SupplierState } from '@nexus/factory-domain/purchasing/portal-orders/views'
import { PORTAL_PURCHASE_ORDERS_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal-supplier'
import { newIdempotencyKey } from '../../../lib/api/client'
import { listFilter, termOfAddress } from '../../../list-frame/filters/model'
import { isApiError } from '../../../lib/api/errors'
import { WithMessages } from '../../../record-panels/i18n'
import { usePortalApi, usePortalBand, usePortalFrame, usePortalLive } from '../../shell/frame'
import { NS as CLAIMS_NS } from '../claims/model'
import { useClaimsTab } from '../claims/use-tab'
import { listBandOf } from './band'
import { confirmOrder, fetchOrder, fetchOrders, isOrderChip, type OrderChip, type OrderRow, type OrdersRead } from './api'
import { confirmAllBody, listQuery, MAX_REF, NS, ordersCsv, problemOf, recordHref, windowAfter } from './model'
import { mayApprove, NotInAccessHere, saveText, useOffline } from './parts'
import { OrdersListView } from './view/OrdersListView'
import type { ConfirmAllModel } from './view/Dialogs'
import { useOrderWords } from './words'
import { useUpdates } from '../../../shell/live/use-updates'

/**
 * `/p/<party>/orders` for a supplier (B-W2b-179; design portal.supplier.orders): reads GET /portal/purchase-orders with the
 * chip and the search of the address, fills the band (Confirm waiting orders, Export this view), keeps the selection, runs
 * "Confirm as asked" for the selected orders (one command per order, each its own Idempotency-Key and version), and tells
 * of changes on the live channel without moving the rows.
 */
export function SupplierOrdersPage() {
  return (
    <WithMessages namespaces={[NS, CLAIMS_NS, 'ds-words']}>
      <OrdersContainer />
    </WithMessages>
  )
}

function OrdersContainer() {
  const frame = usePortalFrame()
  const api = usePortalApi()
  const router = useRouter()
  const pathname = usePathname() ?? ''
  const search = useSearchParams()
  const words = useOrderWords()
  const { t, locale } = words
  const offline = useOffline()
  const chipParam = search?.get('chip') ?? null
  const chip: OrderChip | null = isOrderChip(chipParam) ? chipParam : null
  const q = search?.get('q') ?? ''
  // N33 F3: the filter bar's term (`?f=`); the server keeps the orders and counts the chips under it.
  const f = termOfAddress(search)
  const allowed = frame.me.permissions.includes('portal.purchaseOrders.view')
  // The approve capability (B-W2b-162): known once the frame read My access; the API refuses in words anyway.
  const mayAnswer = mayApprove(frame)

  const [read, setRead] = useState<OrdersRead | null>(null)
  const [state, setState] = useState<'loading' | 'error' | 'ready' | 'forbidden'>('loading')
  const [selected, setSelected] = useState<string[]>([])
  const [updates, setUpdates, news] = useUpdates()
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState<ConfirmAllModel | null>(null)
  const dialogIds = useRef<string[]>([])
  /** The version whose lines stand in the window (one order). */
  const versionRead = useRef<number | null>(null)
  const reading = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    reading.current?.abort()
    const control = new AbortController()
    reading.current = control
    try {
      const next = await fetchOrders(api, { chip, q, f }, control.signal)
      if (control.signal.aborted) return
      setRead(next)
      setState('ready')
      setUpdates(0)
      setSelected((current) => current.filter((id) => next.items.some((row) => row.id === id)))
    } catch (error) {
      if (control.signal.aborted) return
      setState(isApiError(error) && error.kind === 'forbidden' ? 'forbidden' : 'error')
    }
  }, [api, chip, q, f])

  useEffect(() => {
    if (!allowed) return
    setState((current) => (current === 'ready' ? current : 'loading'))
    void load()
    return () => reading.current?.abort()
  }, [load, allowed])

  usePortalLive({ onChange: (change) => (read?.live.events.includes(change.type) ? news(change) : undefined), onReconnect: () => news({}) }, allowed)

  const go = (nextChip: OrderChip | null, nextQ: string, nextF: string = f) => router.replace(`${pathname}${listQuery(nextChip, nextQ, nextF)}`, { scroll: false })
  // N33 F3: the bar above the orders (the chips stay beside it); its choices are this supplier's own articles.
  const bar = listFilter(PORTAL_PURCHASE_ORDERS_FILTERS, {
    term: f,
    onTerm: (next) => go(chip, q, next),
    words: { state: (value) => SUPPLIER_STATE_WORDS[value as SupplierState]?.[locale] ?? value },
    labels: { state: t('col.status'), delivery: t('col.delivery'), sent: t('col.sentOn') },
  })
  const rows = read?.items ?? []
  const waiting = read?.counts.toConfirm ?? 0

  const openConfirm = useCallback(
    (ids: readonly string[]) => {
      const picked = (read?.items ?? []).filter((row) => ids.includes(row.id) && row.canAnswer)
      if (picked.length === 0) return
      dialogIds.current = picked.map((row) => row.id)
      const one = picked.length === 1 ? picked[0]! : null
      versionRead.current = null
      setDialog({ orders: picked.map((row) => ({ id: row.id, documentNumber: row.documentNumber, lines: null, lineCount: row.lines })), supplierRef: '', person: frame.me.user.displayName, busy: false, loading: one !== null, heldReason: one ? t('held.reading') : null, problem: null })
      if (!one) return
      // One order: its lines stand in the window before anybody says yes to them, and the yes is for the version that was read.
      const still = () => dialogIds.current.length === 1 && dialogIds.current[0] === one.id
      const page = () => router.push(recordHref(frame.prefix, one.id, 'confirm'))
      fetchOrder(api, one.id).then(
        (read) => {
          if (!still()) return
          if (!read.answer.canAnswer) {
            setDialog(null)
            return page()
          }
          versionRead.current = read.order.version
          setDialog((current) => (current ? { ...current, orders: [{ ...current.orders[0]!, lines: read.lines }], loading: false, heldReason: null } : current))
        },
        () => {
          // It could not be read here: the order's own page says why, and answers.
          if (!still()) return
          setDialog(null)
          page()
        },
      )
    },
    [api, read, frame.me.user.displayName, frame.prefix, router, t],
  )

  const confirmGo = async () => {
    const ids = dialogIds.current
    const picked = (read?.items ?? []).filter((row) => ids.includes(row.id))
    if (picked.length === 0 || busy) return
    setBusy(true)
    setDialog((current) => (current ? { ...current, busy: true, heldReason: t('held.busy') } : current))
    let confirmed = 0
    let refused = 0
    let problem: string | null = null
    for (const row of picked) {
      try {
        await confirmOrder(api, row.id, picked.length === 1 ? confirmAllBody(versionRead.current ?? row.version, dialog?.supplierRef) : confirmAllBody(row.version), newIdempotencyKey())
        confirmed++
      } catch (error) {
        refused++
        problem = isApiError(error) ? error.kind : 'internal'
      }
    }
    if (picked.length === 1 && refused === 1) {
      const said = problemOf(problem)
      // Too late: the order is read again before the window asks once more.
      const now = said === 'changed' ? await fetchOrder(api, picked[0]!.id).catch(() => null) : null
      if (now) versionRead.current = now.order.version
      const after = windowAfter(said, now && { canAnswer: now.answer.canAnswer, state: now.order.state })
      setDialog((current) => (current ? { ...current, busy: false, heldReason: null, ...after, orders: now ? [{ ...current.orders[0]!, documentNumber: now.order.documentNumber, lines: now.lines }] : current.orders } : current))
    } else {
      setDialog((current) => (current ? { ...current, busy: false, heldReason: null, result: { confirmed, refused } } : current))
      if (picked.length === 1) setDialog(null)
    }
    setBusy(false)
    setSelected([])
    frame.refreshTasks()
    void load()
  }

  // `c` on a focused order: confirm it as asked (asks first).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'c' || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.closest('[role="dialog"], [role="menu"]'))) return
      const id = (document.activeElement?.closest('[row-id]') as HTMLElement | null)?.getAttribute('row-id') ?? (selected.length === 1 ? selected[0] : null)
      if (!id) return
      event.preventDefault()
      openConfirm([id])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openConfirm, selected])

  const exportRows = (ids: readonly string[] | null) => {
    const shown = ids ? rows.filter((row) => ids.includes(row.id)) : rows
    saveText(`${t('list.fileName')}.csv`, ordersCsv(shown, t, locale))
  }

  const onWaitingChip = chip === 'TO_CONFIRM' || (chip === null && read?.chip === 'TO_CONFIRM')
  const tabs = useClaimsTab('orders')
  usePortalBand(
    allowed && state !== 'forbidden'
      ? {
          tabs,
          ...listBandOf({
            t,
            locale,
            asOf: read?.asOf ?? null,
            waiting,
            onWaitingChip,
            confirmHeld: frame.me.preview ? t('held.preview') : !mayAnswer ? t('held.mayAnswer') : offline ? t('held.offline') : null,
            rows: rows.length,
            onConfirm: () => openConfirm(rows.filter((row) => row.canAnswer).map((row) => row.id)),
            onChip: (next) => go(next, ''),
            onExport: () => exportRows(null),
          }),
        }
      : { title: t('list.title') },
  )

  if (!allowed || state === 'forbidden') return <NotInAccessHere />

  const open = (row: OrderRow) => router.push(recordHref(frame.prefix, row.id, row.canAnswer ? 'confirm' : 'lines'))

  return (
    <OrdersListView
      model={{
        state: state === 'loading' && !read ? 'loading' : state === 'error' ? 'error' : 'ready',
        read,
        chip,
        q,
        filter: bar,
        prefix: frame.prefix,
        selected,
        facts: { mayAnswer, preview: frame.me.preview, offline },
        busy,
        dialog,
        updates,
      }}
      actions={{
        onChip: (next) => go(next, q),
        onSearch: (next) => go(chip, next),
        onSelect: setSelected,
        onOpen: open,
        onRetry: () => {
          setState('loading')
          void load()
        },
        onShowUpdates: () => void load(),
        onConfirm: openConfirm,
        onConfirmGo: () => void confirmGo(),
        onCloseDialog: () => {
          if (busy) return
          dialogIds.current = []
          setDialog(null)
        },
        onDialogRef: (supplierRef) => setDialog((current) => (current ? { ...current, supplierRef, heldReason: current.loading ? current.heldReason : supplierRef.trim().length > MAX_REF ? t('held.ref') : null } : current)),
        onExport: exportRows,
      }}
    />
  )
}

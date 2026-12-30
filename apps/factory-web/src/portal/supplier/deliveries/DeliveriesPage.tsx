'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { PORTAL_SHIP_NOTICES_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal-supplier'
import { newIdempotencyKey } from '../../../lib/api/client'
import { listFilter } from '../../../list-frame/filters/model'
import { isApiError } from '../../../lib/api/errors'
import { WithMessages } from '../../../record-panels/i18n'
import { usePortalApi, usePortalBand, usePortalFrame, usePortalLive } from '../../shell/frame'
import { NotInAccessHere, saveText, useOffline } from '../orders/parts'
import { cancelNotice, fetchNotices, type NoticeRow, type NoticeState, type NoticesRead } from './api'
import { listBandOf } from './band'
import { cancelHeld, chipOfAddress, DELIVERIES_BAR, deliveriesAddressOf, listQuery, noticesCsv, NS, problemOf, rowHref, writeHeld, type DeliveriesAddress } from './model'
import { DeliveriesListView } from './view/DeliveriesListView'
import type { CancelModel } from './view/Dialogs'
import { useDeliveryWords } from './words'
import { useUpdates } from '../../../shell/live/use-updates'

/**
 * `/p/<party>/deliveries` for a supplier (B-W2b-186; design portal.supplier.asn): reads GET /portal/ship-notices with the state
 * and the search of the address, fills the band (Announce delivery, ⋯ the packing list template), keeps the selection
 * (Export N), cancels a notice before receipt from its ⋯ (one command, its Idempotency-Key and version), and tells of
 * changes on the live channel (a receipt posted by our warehouse) without moving the rows.
 */
export function SupplierDeliveriesPage() {
  return (
    <WithMessages namespaces={[NS, 'ds-words']}>
      <DeliveriesContainer />
    </WithMessages>
  )
}

function DeliveriesContainer() {
  const frame = usePortalFrame()
  const api = usePortalApi()
  const router = useRouter()
  const pathname = usePathname() ?? ''
  const search = useSearchParams()
  const words = useDeliveryWords()
  const { t, locale } = words
  const offline = useOffline()
  // N33 F3: one filter — the state chip IS the bar's one state (`?state=`, old links too); the rest of the bar is `?f=`. The server
  // keeps the notices by both and counts each state under the rest of the bar.
  const address = deliveriesAddressOf(search)
  const chip: NoticeState | null = chipOfAddress(address)
  const q = search?.get('q') ?? ''
  const f = address.f
  const allowed = frame.me.permissions.includes('portal.shipNotices.view')

  const [read, setRead] = useState<NoticesRead | null>(null)
  const [state, setState] = useState<'loading' | 'error' | 'ready' | 'forbidden'>('loading')
  const [selected, setSelected] = useState<string[]>([])
  const [updates, setUpdates, news] = useUpdates()
  const [dialog, setDialog] = useState<Omit<CancelModel, 'heldReason'> | null>(null)
  const reading = useRef<AbortController | null>(null)
  const cancelKey = useRef<string | null>(null)

  const load = useCallback(async () => {
    reading.current?.abort()
    const control = new AbortController()
    reading.current = control
    try {
      const next = await fetchNotices(api, { state: chip, q, f }, control.signal)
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

  const facts = { mayWrite: read?.mayWrite ?? true, preview: frame.me.preview, offline, busy: dialog?.busy ?? false }
  usePortalBand(allowed && state !== 'forbidden' ? listBandOf({ t, locale, asOf: read?.asOf ?? null, prefix: frame.prefix, announceHeld: (() => { const held = writeHeld({ ...facts, busy: false }); return held ? t(held) : null })() }) : { title: t('list.title') })

  if (!allowed || state === 'forbidden') return <NotInAccessHere />

  const go = (nextState: NoticeState | null, nextQ: string, nextF: string = f) => router.replace(`${pathname}${listQuery(nextState, nextQ, nextF)}`, { scroll: false })
  const goTo = (next: Partial<DeliveriesAddress>) => {
    const to = { ...address, ...next }
    go(chipOfAddress(to), q, to.f)
  }
  // N33 F3: the bar above the notices (its orders are this supplier's own); a state picked there is its chip, and the other way round.
  const bar = listFilter(PORTAL_SHIP_NOTICES_FILTERS, {
    term: DELIVERIES_BAR.term(address),
    onTerm: (next) => goTo(DELIVERIES_BAR.change(address, next)),
    words: { state: (value) => t(`state.${value}`) },
    labels: { state: t('col.status'), order: t('col.order') },
  })
  const rows = read?.items ?? []

  const openCancel = (row: NoticeRow) => {
    cancelKey.current = null
    setDialog({ target: { id: row.id, number: row.number, status: row.status, version: row.version, orderNumber: row.purchaseOrder.number }, reason: '', busy: false, problem: null })
  }

  const confirmCancel = async () => {
    if (!dialog || dialog.busy) return
    if (cancelHeld(dialog.target, dialog.reason, facts)) return
    const body = { version: dialog.target.version, reason: dialog.reason.trim() === '' ? null : dialog.reason.trim() }
    cancelKey.current ??= newIdempotencyKey()
    setDialog({ ...dialog, busy: true, problem: null })
    try {
      await cancelNotice(api, dialog.target.id, body, cancelKey.current)
      cancelKey.current = null
      setDialog(null)
      void load()
    } catch (error) {
      setDialog((current) => (current ? { ...current, busy: false, problem: problemOf(isApiError(error) ? error.kind : null) } : current))
    }
  }

  const exportRows = (ids: readonly string[] | null) => {
    const shown = ids ? rows.filter((row) => ids.includes(row.id)) : rows
    saveText(`${t('list.fileName')}.csv`, noticesCsv(shown, t))
  }

  return (
    <DeliveriesListView
      model={{
        state: state === 'loading' && !read ? 'loading' : state === 'error' ? 'error' : 'ready',
        read,
        chip,
        q,
        filter: bar,
        prefix: frame.prefix,
        selected,
        facts: { preview: frame.me.preview, offline },
        busy: dialog?.busy ?? false,
        dialog: dialog ? { ...dialog, heldReason: cancelHeld(dialog.target, dialog.reason, facts) } : null,
        updates,
      }}
      actions={{
        onChip: (next) => goTo(DELIVERIES_BAR.view(address, next ?? 'all')),
        onSearch: (next) => go(chip, next),
        onSelect: setSelected,
        onOpen: (row) => router.push(rowHref(frame.prefix, row)),
        onRetry: () => {
          setState('loading')
          void load()
        },
        onShowUpdates: () => void load(),
        onCancel: openCancel,
        onExport: exportRows,
        dialog: {
          onReason: (reason) => setDialog((current) => (current ? { ...current, reason, problem: null } : current)),
          onConfirm: () => void confirmCancel(),
          onClose: () => setDialog((current) => (current?.busy ? current : null)),
        },
      }}
    />
  )
}

'use client'

import { useEffect, type ReactNode } from 'react'
import Link from 'next/link'
import { FileText, FileX, ShieldOff, Truck, Undo2 } from 'lucide-react'
import { Banner, Card, EmptyState, Tabs, type MenuItemDef, type TabItem } from '@nexus/ui/components'
import { Button, Skeleton, Spinner, Tag } from '@nexus/ui/primitives'
import { actionHeld, emptyShipDraft, lifecycleOf, listHref, RECORD_TABS, recordHref, receiveDraftOf, type TransferView } from '../../model'
import { isPageKey, LifecyclePill, NoticeLine, TransfersMessages, useWords } from '../../parts'
import type { TransferRecordActions, TransferRecordModel } from '../view-model'
import { RecordDialogs } from './Dialogs'
import { LinesTab } from './LinesTab'
import { ReceivedTab } from './ReceivedTab'
import { TransitTab } from './TransitTab'
// ---- owr-b-6c (plan § 3 D12, pattern M): the transfer on the shared record frame (the design band in the shell's band row) ----
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip'

export type { TransferRecordActions, TransferRecordModel } from '../view-model'

/**
 * SCR-361 — a transfer's record (design warehouse.transfers "Record: Transfer", opens as a record page): ‹ Transfers,
 * "Transfer TRF-… · A1 → B1", the companies when two, the lifecycle pill (Draft / In transit / Partly received / Received /
 * Closed / Cancelled), the freshness; actions Print DDT and the primary of the moment — Ship, or "It left" once its paper is made (held until every line is
 * placed and in stock) while a draft, Receive while in transit — and ⋯ Cancel (draft only), Copy number. Tabs: Lines (autosave
 * per cell while a draft, the stock picker), In transit (the DDT and the transport), Received (what arrived, the
 * differences, Settle). Keys: s ship, r receive, p print DDT, a add from stock.
 */
export function TransferRecordView({ model, actions }: { model: TransferRecordModel; actions?: TransferRecordActions }) {
  return (
    <TransfersMessages>
      <Body model={model} actions={actions} />
    </TransfersMessages>
  )
}

function Problem({ title, body, back, onRetry, icon }: { title: string; body: string; back: ReactNode; onRetry?: () => void; icon: ReactNode }) {
  const { t } = useWords()
  return (
    <div className="fw-trf">
      <Card padded>
        <EmptyState
          icon={icon}
          title={title}
          description={body}
          action={
            <span className="fw-trf-actions">
              {back}
              {onRetry && (
                <Button size="sm" onClick={onRetry}>
                  {t('common.retry')}
                </Button>
              )}
            </span>
          }
        />
      </Card>
    </div>
  )
}

function Body({ model, actions }: { model: TransferRecordModel; actions?: TransferRecordActions }) {
  const { t, say, day, locale } = useWords()
  const list = listHref(model.prefix)
  const back = (
    <Button size="sm" asChild>
      <Link href={list}>{t('record.backToList')}</Link>
    </Button>
  )
  const transfer = model.loaded.status === 'ready' ? model.loaded.transfer : null
  const offline = model.live === 'offline'

  // s ship, r receive, p print the DDT, a add from stock — never while typing or in a dialog.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isPageKey(event) || model.dialog || !transfer || model.busy) return
      if (event.key === 's' && !actionHeld(transfer.actions.ship, offline)) {
        event.preventDefault()
        actions?.onDialog?.({ kind: 'ship', draft: emptyShipDraft(transfer), busy: false, notice: null, lines: [] })
      } else if (event.key === 'r' && !actionHeld(transfer.actions.receive, offline)) {
        event.preventDefault()
        actions?.onDialog?.({ kind: 'receive', draft: receiveDraftOf(transfer, locale), scan: '', scanNote: null, busy: false, notice: null, lines: [] })
      } else if (event.key === 'p' && transfer.ddt?.fileId) {
        event.preventDefault()
        actions?.onOpenDdt?.()
      } else if (event.key === 'a' && !actionHeld(transfer.actions.lines, offline)) {
        event.preventDefault()
        actions?.onDialog?.({ kind: 'pick', picker: { q: '', locationId: transfer.fromLocation?.id ?? null, stock: null, problem: null, picked: {}, busy: false, notice: null } })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [model.dialog, model.busy, transfer, offline, actions])

  // owr-b-6c (plan § 3 D12, pattern M; brief owr-b-6 § 5 row 35; R1): the states before the read draw the same design band as once it is
  // read (‹ Transfers and the state's title, a Skeleton while it reads), with today's card under it.
  if (!model.can.view || model.loaded.status === 'forbidden')
    return (
      <Waiting list={list} title={t('noAccess.title')}>
        <Problem icon={<ShieldOff size={24} aria-hidden />} title={t('noAccess.title')} body={t('noAccess.body')} back={back} />
      </Waiting>
    )
  if (model.loaded.status === 'loading')
    return (
      <Waiting list={list} title={<Skeleton width={260} height={22} />}>
        <div className="fw-trf" aria-busy="true">
          <p className="fw-trf-hint" role="status">
            <Spinner size={14} /> {t('record.loading')}
          </p>
          <Skeleton height={36} width="40%" />
          <Skeleton height={28} width="60%" />
          <Skeleton height={240} />
        </div>
      </Waiting>
    )
  if (model.loaded.status === 'notFound')
    return (
      <Waiting list={list} title={t('record.notFoundTitle')}>
        <Problem icon={<FileX size={24} aria-hidden />} title={t('record.notFoundTitle')} body={t('record.notFoundBody')} back={back} />
      </Waiting>
    )
  if (model.loaded.status === 'error')
    return (
      <Waiting list={list} title={t('record.failedTitle')}>
        <Problem icon={<FileX size={24} aria-hidden />} title={t('record.failedTitle')} body={t(model.loaded.problem)} back={back} onRetry={() => actions?.onRetry?.()} />
      </Waiting>
    )
  const r = transfer as TransferView
  const lifecycle = lifecycleOf(r.status, r.totals.openDifferences, r.prepared)

  const tabs: TabItem[] = RECORD_TABS.map((tab) => ({
    id: tab,
    href: recordHref(model.prefix, r.id, tab),
    label: t(`tab.${tab}`),
    count: tab === 'lines' ? r.lines.length : tab === 'transit' ? (r.totals.inTransitLines > 0 ? r.totals.inTransitLines : null) : r.totals.openDifferences > 0 ? r.totals.openDifferences : null,
  }))

  const cancelHeld = say(actionHeld(r.actions.cancel, offline))
  const ddtHeld = r.ddt ? (r.ddt.fileId ? (offline ? t('held.offline') : null) : t('held.pdfMissing')) : t('refusal.NO_DDT')
  // ONE main: Ship (a draft) │ Receive (in transit) — today's primary. Print DDT (a paper, `p`) is the ⋯'s TOP line, held with its reason
  // as its description; then today's lines: Copy number, All transfers, Cancel (a draft only, danger).
  const menu: MenuItemDef[] = [
    { id: 'ddt', label: t('record.printDdt'), icon: <FileText size={14} aria-hidden />, disabled: ddtHeld !== null, ...(ddtHeld ? { description: ddtHeld } : {}), onSelect: () => actions?.onOpenDdt?.() },
    { id: 'copy', label: t('record.copyNumber'), onSelect: () => actions?.onCopy?.() },
    { id: 'list', label: t('record.backToList'), href: list },
    ...(r.status === 'DRAFT' ? [{ id: 'cancel', label: t('record.cancel'), tone: 'danger' as const, disabled: !!cancelHeld, description: cancelHeld ?? undefined, onSelect: () => actions?.onDialog?.({ kind: 'cancel', reason: '', busy: false, notice: null }) }] : []),
  ]
  const busy = model.busy ? t('common.working') : null
  const primary =
    r.prepared ? (
      <Button size="sm" variant="primary" heldReason={busy ?? say(actionHeld(r.actions.leave, offline))} onClick={() => actions?.onLeave?.()}>
        <Truck size={14} aria-hidden /> {t('record.leave')}
      </Button>
    ) : r.status === 'DRAFT' ? (
      <Button size="sm" variant="primary" heldReason={busy ?? say(actionHeld(r.actions.ship, offline))} onClick={() => actions?.onDialog?.({ kind: 'ship', draft: emptyShipDraft(r), busy: false, notice: null, lines: [] })} aria-keyshortcuts="s">
        <Truck size={14} aria-hidden /> {t('record.ship')}
      </Button>
    ) : r.status === 'SHIPPED' || r.status === 'PARTLY_RECEIVED' ? (
      <Button size="sm" variant="primary" heldReason={busy ?? say(actionHeld(r.actions.receive, offline))} onClick={() => actions?.onDialog?.({ kind: 'receive', draft: receiveDraftOf(r, locale), scan: '', scanNote: null, busy: false, notice: null, lines: [] })} aria-keyshortcuts="r">
        {t('record.receive')}
      </Button>
    ) : undefined

  return (
    <RecordFrame
      recordType="TransferOrder"
      personId={null}
      thread={null /* a transfer has no conversation of its own */}
      threadLabel={t('record.title', { number: r.number })}
      band={{
        back: <Link href={list}>{t('record.back')}</Link>,
        // owr-b-6c (plan § 3 D12, pattern M): ‹ Transfers · "Transfer TRF-…" · "A1 → B1" in plain words (was "· A1 → B1" in the title) ·
        // ONE pill (its lifecycle) · Ship │ Receive · ⋯ (the shell's Print INSIDE it, the Keyboard line). The freshness word left the
        // band (W12).
        // owr-b-22b (B2/B3): no chip beside the ONE status (none of them a state): the companies left for the Lines tab's facts (From
        // site / To site with their companies, added), its DDT for the In transit tab (its DDT card's number, already there).
        // owr-b-31 (look B-24, B5): "Trasferimento TRF-…" did not fit beside "‹ Trasferimenti" on an Italian phone (4 rows with the late
        // flag) — the number is the title, as every record's (the back word already says Transfers); the thread keeps "Transfer TRF-…".
        title: r.number,
        ref: t('record.route', { from: r.from.code, to: r.to.code }),
        status: <LifecyclePill lifecycle={lifecycle} flag />,
        // owr-b-28 (28.6; look B-24 (2), B2): the ONE state flag — late, in red, only while it is late (the body's banner says it too),
        // in the list row's words ("Late: expected <day>").
        meta: r.late ? (
          <Tag tone="danger" className={chipClassOf('danger')}>
            {t('row.late', { day: day(r.expectedOn) })}
          </Tag>
        ) : undefined,
        primary,
        more: menu,
        moreLabel: t('record.more'),
        design: true,
      }}
    >
    <div className="fw-trf">
      <Tabs ariaLabel={t('record.tabs')} tabs={tabs} active={model.tab} />
      {offline && <Banner tone="warning" title={t('record.offline')} />}
      {model.stale && (
        <Banner
          tone="warning"
          title={t('record.stale', { time: model.stale })}
          action={
            <Button size="sm" variant="quiet" onClick={() => actions?.onReload?.()}>
              {t('record.reload')}
            </Button>
          }
        />
      )}
      {r.status === 'CANCELLED' && <Banner tone="info" title={t('record.cancelledBanner', { reason: r.cancelReason ?? '—' })} />}
      {r.prepared && !model.notice && <Banner tone="info" title={t('record.paperBanner', { ddt: r.ddt?.number ?? '' })} />}
      {model.leftUndo && (
        <Banner
          tone="success"
          title={t('record.left')}
          action={
            <Button size="sm" variant="secondary" heldReason={busy ?? (offline ? t('held.offline') : null)} onClick={() => actions?.onLeaveBack?.()}>
              <Undo2 size={14} aria-hidden /> {t('record.undo')}
            </Button>
          }
        />
      )}
      {r.late && <Banner tone="warning" title={t('record.lateBanner', { day: day(r.expectedOn) })} />}
      <NoticeLine notice={model.notice} lines={model.lines} onDismiss={actions?.onDismissNotice} />
      {model.tab === 'lines' && <LinesTab transfer={r} model={model} actions={actions} />}
      {model.tab === 'transit' && <TransitTab transfer={r} model={model} actions={actions} />}
      {model.tab === 'received' && <ReceivedTab transfer={r} model={model} actions={actions} />}
      <RecordDialogs transfer={r} model={model} actions={actions} />
    </div>
    </RecordFrame>
  )
}

/** owr-b-6c (pattern M): the page's states before the transfer is read — the design band (‹ Transfers, the state's title), no thread. */
function Waiting({ list, title, children }: { list: string; title: ReactNode; children: ReactNode }) {
  const { t } = useWords()
  return (
    <RecordFrame recordType="TransferOrder" personId={null} thread={null} threadLabel={t('record.back')} band={{ back: <Link href={list}>{t('record.back')}</Link>, title, moreLabel: t('record.more'), design: true }}>
      {children}
    </RecordFrame>
  )
}

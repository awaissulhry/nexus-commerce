'use client'

import { useEffect, type ReactNode } from 'react'
import Link from 'next/link'
import { CheckCheck, CreditCard, ExternalLink, FileX, ShieldOff } from 'lucide-react'
import { Banner, Card, EmptyState, Tabs, type MenuItemDef, type TabItem } from '@nexus/ui/components'
import { Button, Pill, Skeleton, Spinner, Tag } from '@nexus/ui/primitives'
import { formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { SupplierInvoice } from '../../api'
import { actionHeld, MATCH_TONE, PAYABLES_NAMESPACE, RECORD_TABS, STATUS_TONE, xmlHref, type Phrase, type RecordTab } from '../../model'
import type { SupplierInvoiceActions, SupplierInvoiceModel } from '../record-model'
import { RecordDialogs } from './Dialogs'
import { approveHeldOf, ApprovalTab, LinesTab, MatchTab, PaymentTab, type SupplierInvoiceDepth } from './RecordTabs'
import '../../payables.css'
import '../../../_shared/finance.css'
// ---- B-TH-268: the supplier invoice on RecordFrame (the band in the shell's row, the docked thread, one notice) ----
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { RecordNotices } from '../../../../../lib/record-frame/RecordNotices'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip' // owr-b-6a: the band's chips in the design's flag look (owr-b-16)

export type { SupplierInvoiceActions, SupplierInvoiceModel } from '../record-model'

/** owr-b-22b (B2): the match states the band flags — what waits or is wrong; Matched and No PO draw no flag. */
const MATCH_FLAG: ReadonlySet<SupplierInvoice['matchStatus']> = new Set<SupplierInvoice['matchStatus']>(['PENDING', 'DIFFERENCES', 'WAITING_GOODS'])

/**
 * SCR-153 — a supplier invoice's record (design finance.payables "Record: Supplier invoice", `/finance/payables/<id>?tab=…`), on
 * RecordFrame (B-TH-268; the rule of picture 38, the tabs of 08-tabs O-FIN-PAY): the band in the shell's band row (‹ Supplier
 * invoices, "<number> · <supplier>", ONE pill — its state —, in its details the match in words, where it came from (SDI · e-mail ·
 * typed), the dates and the company; the next step as the primary — Approve, held with the reason in words (e.g. "You entered this
 * invoice, so someone else approves it"); Mark paid once approved — beside "As received" (the XML and PDF in a new tab); the Thread
 * button ⌘J, the frame's; ⋯ Match again, Send to buyer, Reject with reason, Reopen, Withdraw approval, Void a typed one, the PDF,
 * Copy number, its Keyboard line with the record's own key "a"), the docked thread beside every tab (the supplier's own; Activity's
 * tools in its "⋯", R-ACT), the tabs 5 → 3: Lines (mapped to PO lines, autosave per cell), Match (MatchPanel), Approval & payment
 * (who approves and why it waits, then when and how it is paid). Every banner in the ONE notice of the body column.
 */
// B-TH-268: `thread` the docked thread (the office's OfficeRecordThread, or a design case's).
export function SupplierInvoiceView({ model, actions, thread, depth }: { model: SupplierInvoiceModel; actions?: SupplierInvoiceActions; thread?: ReactNode; /** B-W2b-425: the area check, dual approval and the payment batch. */ depth?: SupplierInvoiceDepth }) {
  return (
    <WithMessages namespaces={[PAYABLES_NAMESPACE, 'lists', 'records', 'stock']}>
      <Record model={model} actions={actions} thread={thread} depth={depth} />
    </WithMessages>
  )
}

function Record({ model, actions, thread, depth }: { model: SupplierInvoiceModel; actions?: SupplierInvoiceActions; thread?: ReactNode; depth?: SupplierInvoiceDepth }) {
  const t = useT(PAYABLES_NAMESPACE)
  const listHref = `${model.prefix}/finance/payables`
  // B-TH-268: no right, loading, a failed read and not found inside the frame, with no thread.
  const frame = (title: ReactNode, body: ReactNode) => (
    // owr-b-6a (D12): the states before the read draw the same design band (no jump once the invoice is read).
    <RecordFrame recordType="SupplierInvoice" personId={model.personId ?? null} band={{ back: <Link href={listHref}>{t('record.back')}</Link>, title, moreLabel: t('record.more'), design: true }} thread={null} threadLabel={t('record.dockLabel')}>
      {body}
    </RecordFrame>
  )
  if (!model.can.view) return frame(t('record.title'), <EmptyState icon={<ShieldOff size={24} aria-hidden />} title={t('noAccess.title')} description={t('noAccess.body')} />)
  const loaded = model.invoice
  if (loaded.status !== 'ready') {
    return frame(
      loaded.status === 'loading' ? <Skeleton width={260} height={22} /> : t('record.title'),
      <>
        {loaded.status === 'loading' ? (
          <Card padded aria-busy="true">
            <p className="fw-fpy-muted" role="status">
              <Spinner size={14} /> {t('record.loading')}
            </p>
            <div className="fw-fpy-stack">
              {Array.from({ length: 6 }, (_, index) => (
                <Skeleton key={index} height={22} />
              ))}
            </div>
          </Card>
        ) : (
          <Card padded>
            <EmptyState
              icon={loaded.status === 'forbidden' ? <ShieldOff size={24} aria-hidden /> : <FileX size={24} aria-hidden />}
              title={t(`record.state.${loaded.status}.title`)}
              description={loaded.status === 'error' ? t(loaded.problem) : t(`record.state.${loaded.status}.body`)}
              action={
                loaded.status === 'error' ? (
                  <Button size="sm" onClick={() => actions?.onRetry?.()}>
                    {t('common.retry')}
                  </Button>
                ) : (
                  <Button size="sm" asChild>
                    <Link href={listHref}>{t('record.backToList')}</Link>
                  </Button>
                )
              }
            />
          </Card>
        )}
      </>,
    )
  }
  return <Ready invoice={loaded.value} model={model} actions={actions} thread={thread} depth={depth} />
}

function Ready({ invoice, model, actions, thread, depth }: { invoice: SupplierInvoice; model: SupplierInvoiceModel; actions?: SupplierInvoiceActions; thread?: ReactNode; depth?: SupplierInvoiceDepth }) {
  const t = useT(PAYABLES_NAMESPACE)
  const locale = useLocale()
  const recordHref = `${model.prefix}/finance/payables/${invoice.id}`
  const can = model.can
  const words = (phrase: Phrase | null) => (phrase ? t(phrase.key, phrase.params) : null)
  const approveHeld = approveHeldOf(invoice, model)
  const credit = invoice.kind === 'CREDIT_NOTE'
  const payHeld: Phrase | null = !can.pay ? { key: 'held.pay' } : actionHeld(invoice, 'pay')
  const manage = (action: 'dispute' | 'reopen' | 'void' | 'map'): Phrase | null => (!can.manage ? { key: 'held.manage' } : actionHeld(invoice, action))
  const outside = invoice.matches.some((entry) => entry.verdict !== 'WITHIN' && !entry.accepted)

  // Keys: a approves (held when you entered it; never while typing, inside a dialog or a menu, nor from inside the docked thread, whose
  // own single keys answer there); ⌘J is the frame's (the thread). "a" is listed in the frame's ONE Keyboard window (band.keys).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing = !!target && (!!target.closest('input, textarea, select, [contenteditable="true"]') || target.isContentEditable)
      if (typing || target?.closest('[role="dialog"], [role="menu"], .fw-rcf-dock') || model.dialog || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'a' && invoice.status === 'RECEIVED' && !approveHeld) {
        event.preventDefault()
        actions?.onDialog?.({ kind: 'approve', note: '' })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // B-TH-268: the merged tab says both its jobs ("Approval & payment"; R-6); its address stays `approval`.
  const tabWords = (tab: RecordTab) => t(tab === 'approval' ? 'tab.approvalPayment' : `tab.${tab}`)
  const tabs: TabItem[] = RECORD_TABS.map((tab: RecordTab) => ({
    id: tab,
    href: `${recordHref}?tab=${tab}`,
    label:
      (tab === 'match' && outside) || (tab === 'approval' && invoice.status === 'RECEIVED' && invoice.approval.ready) ? (
        <span className="fw-fin-tablabel">
          {tabWords(tab)}
          <span className="fw-fin-dot" aria-label={t(tab === 'match' ? 'tab.differences' : 'tab.ready')} role="img" />
        </span>
      ) : (
        tabWords(tab)
      ),
    count: tab === 'lines' ? invoice.lines.length : tab === 'match' ? invoice.matches.length : null,
  }))

  const primary =
    invoice.status === 'RECEIVED' ? (
      <Button size="sm" variant="primary" heldReason={words(approveHeld)} onClick={() => actions?.onDialog?.({ kind: 'approve', note: '' })} aria-keyshortcuts="a">
        <CheckCheck size={14} aria-hidden /> {t('approval.approve')}
      </Button>
    ) : invoice.status === 'APPROVED' && credit ? (
      // Never "paid": it comes off what we pay, and the one job is to say of which invoice.
      invoice.creditOf || !can.manage ? null : (
        <Button size="sm" variant="primary" heldReason={model.busy ? t('held.busy') : null} onClick={() => actions?.onDialog?.({ kind: 'names', creditOfId: '' })}>
          {t('record.names')}
        </Button>
      )
    ) : invoice.status === 'APPROVED' ? (
      <Button size="sm" variant="primary" heldReason={words(payHeld) ?? (model.busy ? t('held.busy') : null)} onClick={() => actions?.onDialog?.({ kind: 'pay', paidOn: model.today, paymentRef: '' })}>
        <CreditCard size={14} aria-hidden /> {t('payment.markPaid')}
      </Button>
    ) : null

  const item = (id: string, label: string, held: Phrase | null, onSelect: () => void, tone?: 'danger'): MenuItemDef => ({
    id,
    label,
    disabled: !!held,
    description: words(held) ?? undefined,
    onSelect,
    ...(tone ? { tone } : {}),
  })
  // owr-b-6a (plan § 3 D12, R6): "As received" (the XML and PDF as the supplier sent them, in a new tab) was a second button beside the
  // main: the TOP line of the ⋯ while Approve or Mark paid leads; with no step due it stays the ONE main (R7: a lone button).
  const asReceived = { href: xmlHref(model.prefix, invoice.id), label: t('record.asReceived') }
  const asReceivedLine: MenuItemDef[] = primary ? [{ id: 'asReceived', label: asReceived.label, icon: <ExternalLink size={15} aria-hidden />, href: asReceived.href, target: '_blank' }] : []
  const more: MenuItemDef[] = [
    ...asReceivedLine,
    ...(invoice.matches.some((entry) => entry.stale) ? [item('match', t('match.again'), manage('map'), () => actions?.onMatchAgain?.())] : []),
    ...(outside ? [item('buyer', t('match.sendToBuyer'), manage('map'), () => actions?.onDialog?.({ kind: 'sendToBuyer', message: '' }))] : []),
    ...(invoice.status === 'RECEIVED' ? [item('dispute', t('approval.reject'), manage('dispute'), () => actions?.onDialog?.({ kind: 'dispute', reason: '' }))] : []),
    ...(invoice.status === 'DISPUTED' ? [item('reopen', t('approval.reopen'), manage('reopen'), () => actions?.onDialog?.({ kind: 'reopen', reason: '' }))] : []),
    ...(invoice.status === 'APPROVED'
      ? [item('withdraw', t('approval.withdraw'), !can.approve ? { key: 'held.approve' } : actionHeld(invoice, 'withdraw'), () => actions?.onDialog?.({ kind: 'withdraw', reason: '' }))]
      : []),
    ...(invoice.source !== 'SDI' && (invoice.status === 'RECEIVED' || invoice.status === 'DISPUTED')
      ? [item('void', t('record.void'), manage('void'), () => actions?.onDialog?.({ kind: 'void', reason: '' }), 'danger')]
      : []),
    ...(credit && invoice.status === 'APPROVED' && can.pay ? [item('moneyBack', t('credit.moneyBack'), null, () => actions?.onDialog?.({ kind: 'moneyBack', paidOn: model.today, paymentRef: '' }))] : []),
    ...(invoice.status === 'PAID' && can.pay && invoice.settled !== 'WITH_INVOICE' ? [item('unpay', t(credit ? 'credit.unpay' : 'payment.unpay'), null, () => actions?.onDialog?.({ kind: 'unpay', reason: '' }))] : []),
    ...(invoice.files.pdf ? [{ id: 'pdf', label: t('record.downloadPdf'), onSelect: () => actions?.onDownload?.(invoice.files.pdf!.id) }] : []),
    {
      id: 'copy',
      label: t('record.copyNumber'),
      onSelect: () => {
        void navigator.clipboard?.writeText(invoice.number).catch(() => undefined)
      },
    },
  ]

  return (
    <>
      <RecordFrame
        recordType="SupplierInvoice"
        personId={model.personId ?? null}
        threadLabel={t('record.dockLabel')}
        thread={thread ?? null}
        record={thread ? { type: 'SupplierInvoice', id: invoice.id } : undefined /* owr-b-6a (D12, R8): the page names its record — its conversation lives in the office chat panel (the top bar's Chat), so the band draws no Chat */}
        band={{
          back: <Link href={`${model.prefix}/finance/payables`}>{t('record.back')}</Link>,
          // owr-b-6a (plan § 3 D12; the band rule ui.js:164-168, as the invoice sample): ‹ Supplier invoices · the number · its supplier in
          // plain words · ONE pill · the chips (today's details) · ONE main · ⋯ (As received, the moves, the PDF, Copy number, the shell's
          // Print INSIDE it, the Keyboard line). No Chat, no picture (the design draws them for no supplier invoice), no Live word (W12).
          title: <span className="fw-fin-title">{invoice.number}</span>,
          ref: invoice.supplier.name,
          // ONE pill: its state; the match in words travels with the identity (a Tag of its tone).
          // owr-b-22b (B2/B3; brief owr-b-22): ONE status + ONE state flag — the match, only while it waits or is wrong (not mapped yet,
          // differences, waiting goods; the list's own Match column). Matched │ No PO draw no flag (B2: a flag only while true): the match
          // in words is the first tab's fact. The source, the kind, the SDI type, the dates, the company and the credited invoice left the
          // band for the first tab's facts too (RecordTabs.tsx InvoiceFacts): ONE row at 1440, ≤ 3 rows on a phone.
          status: <Pill tone={STATUS_TONE[invoice.status]} className={chipClassOf(STATUS_TONE[invoice.status])}>{t(credit && invoice.status === 'PAID' ? 'credit.settled' : `status.${invoice.status}`)}</Pill>,
          ...(MATCH_FLAG.has(invoice.matchStatus) ? { meta: <Tag tone={MATCH_TONE[invoice.matchStatus]} className={chipClassOf(MATCH_TONE[invoice.matchStatus])}>{t(`match.${invoice.matchStatus}`)}</Tag> } : {}),
          primary: primary ?? (
            <Button size="sm" asChild>
              <Link href={asReceived.href} target="_blank" rel="noopener">
                <ExternalLink size={14} aria-hidden /> <span>{asReceived.label}</span>
              </Link>
            </Button>
          ),
          more,
          moreLabel: t('record.more'),
          // PR-14: the record's own key in the frame's ONE Keyboard window.
          keys: [{ keys: ['A'], label: t('keys.approve') }],
          design: true, // owr-b-6a
        }}
      >
        <Tabs ariaLabel={t('record.tabsLabel')} tabs={tabs} active={model.tab} size="sm" overflow="scroll" />

        {/* B-TH-268: ONE notice in the body column, the most serious first; the rest behind "N more notices". */}
        <RecordNotices>
          {/* End check (B-TH-268): the answer to the person's own action first, as on every other record; the rest behind "N more notices". */}
          {model.notice && (
            <Banner
              tone={model.notice.tone}
              title={model.notice.phrases.map((phrase) => t(phrase.key, phrase.params)).join(' ')}
              action={
                actions?.onDismissNotice ? (
                  <Button size="sm" variant="quiet" onClick={actions.onDismissNotice}>
                    {t('common.dismiss')}
                  </Button>
                ) : undefined
              }
            />
          )}
          {model.changed && (
            <Banner
              tone="info"
              title={t('record.changed', { time: formatTime(model.changed.at, { locale }) })}
              action={
                <Button size="sm" onClick={() => actions?.onReload?.()}>
                  {t('record.reload')}
                </Button>
              }
            />
          )}
          {!can.manage && !can.approve && !can.pay && !can.accept && <Banner tone="info" title={t('record.readOnly')} />}
        </RecordNotices>
        {depth?.need}
        {depth?.goods}
        {depth?.claims}

        <div className="fw-fin-main">
          {model.tab === 'lines' && <LinesTab invoice={invoice} model={model} actions={actions} />}
          {model.tab === 'match' && <MatchTab invoice={invoice} model={model} actions={actions} depth={depth} />}
          {/* B-TH-268: Approval & payment — who approves and why it waits, then when and how it is paid (both tabs' work, in that order). */}
          {model.tab === 'approval' && (
            <div className="fw-fpy-stack">
              <ApprovalTab invoice={invoice} model={model} actions={actions} depth={depth} />
              <PaymentTab invoice={invoice} model={model} actions={actions} depth={depth} />
            </div>
          )}
        </div>
      </RecordFrame>

      <RecordDialogs invoice={invoice} model={model} actions={actions} />
    </>
  )
}

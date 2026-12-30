'use client'

import { useEffect, type ReactNode } from 'react'
import Link from 'next/link'
import { FileX, Mail, ShieldOff } from 'lucide-react'
import { Banner, Card, Disclosure, EmptyState, type MenuItemDef } from '@nexus/ui/components'
import { Button, Pill, Skeleton, Spinner, Tag } from '@nexus/ui/primitives'
import { StepUpModal } from '../../../../../lib/i18n/ds-parts'
import { formatDate, formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { hasRecordPage, recordAddress } from '../../../../../lib/records/record-links'
import { WithMessages } from '../../../../../record-panels/i18n'
import { OFFICE_PAGES } from '../../../../../shell/nav/office-nav'
import type { Invoice } from '../../../_shared/api'
import { creditHeld, dayInstant, knownName, nextStepOf, ofItaly, PAY_TONE, payStateOf, SDI_TONE, sdiCodeOf, STATUS_TONE, dueDateOf } from '../../../_shared/model'
import { refundHref, xmlHref } from '../../daily/model'
import { RECORD_TABS, type InvoiceDepthSlots, type InvoiceRecordActions, type InvoiceRecordModel, type RecordTab } from '../record-model'
import { DEPTH } from '../../test-mode/depth'
import { keptHere } from '../front/model'
import { InvoiceDialogs } from './Dialogs'
import { DocumentsTab } from './DocumentsTab'
import { LinesTab } from './LinesTab'
import { MoneyTab } from './MoneyTab'
import { SdiTab } from './SdiTab'
import '../../../_shared/finance.css'
// ---- B-TH-268: the invoice on RecordFrame (the band in the shell's row, the docked thread, one notice) ----
import { RecordFrame, useRecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { RecordNotices } from '../../../../../lib/record-frame/RecordNotices'

export type { InvoiceDepthSlots, InvoiceRecordActions, InvoiceRecordModel } from '../record-model'

/**
 * SCR-081 — one invoice, on RecordFrame (B-TH-268): the band in the shell's band row (‹ Invoices, the number or "Draft", its customer, ONE
 * pill, in its details the type, whether it is paid, the deadlines; ONE main by state — a draft: "Invoice and send", or Undo while it is
 * on its way; rejected: Fix and resend with the same number and date; open: Record payment —; ⋯ the files, the credit note, the debit
 * note, Delete a draft, Copy number), the docked thread, the ONE notice, and the front (../front): the paper with everything a person does
 * with the invoice beside it. Its parts one by one stand under it, closed, open where the address names one (`?tab=lines|money|sdi`): lines
 * and tax with the checks and the totals, deposits and payments, the tax office and the files. An issued invoice never changes.
 */
// B-TH-268: `thread` the docked thread (the office's OfficeRecordThread, or a design case's).
export function InvoiceRecordView({ model, actions, thread, depth }: { model: InvoiceRecordModel; actions?: InvoiceRecordActions; thread?: ReactNode; /** B-W2b-417. */ depth?: InvoiceDepthSlots }) {
  return (
    <WithMessages namespaces={['finance', 'finance-daily', 'finance-desk', DEPTH, 'lists', 'records']}>
      <InvoiceRecord model={model} actions={actions} thread={thread} depth={depth} />
    </WithMessages>
  )
}

function InvoiceRecord({ model, actions, thread, depth }: { model: InvoiceRecordModel; actions?: InvoiceRecordActions; thread?: ReactNode; depth?: InvoiceDepthSlots }) {
  const t = useT('finance')
  const listHref = `${model.prefix}/finance/invoices`
  const loaded = model.invoice
  if (loaded.status !== 'ready') {
    // B-TH-268: loading, a failed read, not found and no right inside the frame, with no thread.
    return (
      <RecordFrame
        recordType="Invoice"
        personId={model.personId ?? null}
        // owr-b-5a (D12): the states before the read draw the same design band (no jump to another band once the invoice is read).
        band={{ back: <Link href={listHref}>{t('record.back')}</Link>, title: loaded.status === 'loading' ? <Skeleton width={260} height={22} /> : t('record.title'), moreLabel: t('record.more'), design: true }}
        thread={null}
        threadLabel={t('record.dockLabel')}
      >
        {loaded.status === 'loading' ? (
          <Card padded aria-busy="true">
            <p className="fw-fin-hint" role="status">
              <Spinner size={14} /> {t('record.loading')}
            </p>
            <div className="fw-fin-stack">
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
      </RecordFrame>
    )
  }
  return <ReadyRecord invoice={loaded.value} model={model} actions={actions} thread={thread} depth={depth} />
}

function ReadyRecord({ invoice, model, actions, thread, depth }: { invoice: Invoice; model: InvoiceRecordModel; actions?: InvoiceRecordActions; thread?: ReactNode; depth?: InvoiceDepthSlots }) {
  const t = useT('finance')
  const d = useT('finance-daily')
  const desk = useT('finance-desk')
  const locale = useLocale()
  const checks = model.checks?.value ?? null
  const sdi = model.sdi?.value ?? null
  // Without a connection to the tax office nothing is sent there from here: the next step is the money.
  const noTaxOffice = depth?.taxOffice === 'none' || depth?.taxOffice === 'accountant' || depth?.taxOffice === null
  const step = nextStepOf(invoice, sdi, model.can, checks, noTaxOffice)
  const stepHeld = step.held ? t(step.held.key, step.held.params) : model.busy ? t('held.busy') : null
  const day = (value: string | null) => (value ? formatDate(dayInstant(value), { locale }) : '—')

  /** A draft goes with one press that waits on the server; the others ask first. */
  const goStep = () => (step.kind === 'issue' ? depth?.send?.run?.() : actions?.onDialog?.({ kind: step.kind === 'fix' ? 'fix' : 'send' }))

  // Keys: ⌘↵ the next step (never while typing or inside a dialog, nor from inside the docked thread, whose ⌘↵ sends); ⌘J is the
  // frame's (the thread).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing = !!target && (!!target.closest('input, textarea, select, [contenteditable="true"]') || target.isContentEditable)
      if (target?.closest('[role="dialog"], .fw-rcf-dock') || model.dialog) return
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !typing && step.kind && !stepHeld) {
        event.preventDefault()
        if (step.kind === 'recordPayment') depth?.money?.()
        else goStep()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const rejected = invoice.status === 'REJECTED'
  const sectionWords = (tab: RecordTab) => t(tab === 'sdi' ? (noTaxOffice ? 'tab.documentsOnly' : 'tab.sdiDocuments') : `tab.${tab}`)
  const primaryLabel = step.kind === 'issue' ? desk(invoice.docType === 'TD04' ? 'go.credit' : 'go.send') : step.kind === 'recordPayment' ? desk('late.money') : step.kind ? t(`step.${step.kind}`) : null
  const primary =
    step.kind === 'recordPayment' ? (
      <Button size="sm" variant="primary" heldReason={stepHeld} onClick={() => depth?.money?.()} aria-keyshortcuts="Meta+Enter Control+Enter">
        {primaryLabel}
      </Button>
    ) : step.kind === 'issue' && depth?.send?.undo ? (
      // It is on its way: the main is the way back.
      <Button size="sm" variant="primary" disabled={depth.send.busy} onClick={depth.send.undo}>
        {desk('undo.go')}
      </Button>
    ) : step.kind ? (
      <Button size="sm" variant="primary" heldReason={stepHeld ?? (step.kind === 'issue' ? depth?.send?.held : null) ?? (step.kind === 'issue' && !depth?.send?.run ? t('held.checksReading') : null)} disabled={step.kind === 'issue' && depth?.send?.busy} aria-busy={(step.kind === 'issue' && depth?.send?.busy) || undefined} onClick={goStep} aria-keyshortcuts="Meta+Enter Control+Enter">
        {primaryLabel}
      </Button>
    ) : null

  const draft = invoice.status === 'DRAFT'
  const creditWait = creditHeld(invoice, model.can)
  // B-W2a-80: an issued credit note is refunded from Finance › Payments (the ONE Refund dialog, preset with it).
  const refundable = invoice.docType === 'TD04' && !draft && invoice.status !== 'REJECTED'
  // ---- owr-b-5a (plan § 3 D12, sample band 2): ONE main — the next step by state (today's primary); an issued credit note's Refund is
  // the main only while no step is due (then it IS its next step), else a line of the ⋯ (held in words without payments.view).
  const refundMain = refundable && !primary
  const refundLine: MenuItemDef[] = refundable && !refundMain ? [{ id: 'refund', label: d('refundLink.go'), ...(model.can.viewPayments ? { href: refundHref(model.prefix, invoice.id) } : { disabled: true, description: d('refundLink.noRight') }) }] : []
  // ---- end owr-b-5a
  const more: MenuItemDef[] = [
    ...(invoice.xmlFileId ? [{ id: 'xml-view', label: d('xml.open'), href: xmlHref(model.prefix, invoice.id), target: '_blank' as const }] : []),
    ...(invoice.xmlFileId ? [{ id: 'xml', label: t('action.downloadXml'), onSelect: () => actions?.onDownload?.(invoice.xmlFileId!) }] : []),
    ...(invoice.pdfFileId ? [{ id: 'pdf', label: t('action.downloadPdf'), onSelect: () => actions?.onDownload?.(invoice.pdfFileId!) }] : []),
    ...(invoice.filesPending && model.can.issueInvoices ? [{ id: 'files', label: t('action.makeFiles'), onSelect: () => actions?.onMakeFiles?.() }] : []),
    ...(!draft && invoice.docType !== 'TD04' ? [{ id: 'credit', label: t('action.creditNote'), disabled: !!creditWait, description: creditWait ? t(creditWait.key) : undefined, onSelect: () => actions?.onDialog?.({ kind: 'credit' }) }] : []),
    // B-W2b-417: Debit note (an issued TD01/TD24).
    ...(depth?.more ?? []),
    ...refundLine, // owr-b-5a: B-W2a-80's Refund, when the next step is the main
    ...(draft ? [{ id: 'delete', label: t('action.deleteDraft'), tone: 'danger' as const, disabled: !model.can.manageInvoices, description: model.can.manageInvoices ? undefined : t('held.noManage'), onSelect: () => actions?.onDialog?.({ kind: 'delete' }) }] : []),
    ...(invoice.number
      ? [
          {
            id: 'copy',
            label: t('action.copyNumber'),
            onSelect: () => {
              void navigator.clipboard?.writeText(invoice.number!).catch(() => undefined)
            },
          },
        ]
      : []),
  ]

  const pay = payStateOf({ ...invoice, dueDate: dueDateOf(invoice) }, model.today)
  const sdiCode = sdi?.state.code ?? sdiCodeOf(invoice.status)
  const copyWanted = sdi?.state.next.action === 'CHECK_COPY'

  return (
    <>
      <RecordFrame
        recordType="Invoice"
        personId={model.personId ?? null}
        threadLabel={t('record.dockLabel')}
        thread={thread ?? null}
        record={{ type: 'Invoice', id: invoice.id } /* owr-b-12 (12.3; BASE look B-8 (1)): the page names its record, as the work order does — its conversation lives in the office chat panel (the top bar's Chat), so the band draws no Chat (the design draws none here) */}
        band={{
          back: <Link href={`${model.prefix}/finance/invoices`}>{t('record.back')}</Link>,
          // owr-b-5a (plan § 3 D12, sample band 2; R2 § 3 F3): the design band — ‹ Invoices · the number (a draft: "Draft · <type>") · its
          // customer in plain words (a link where the reader may open the customer) · ONE pill · the chips · ONE main · ⋯ (the files, the
          // credit and debit notes, Refund, Delete a draft, Copy number, the shell's Print INSIDE it, the Keyboard line). No Chat in this
          // band (the design draws none: the top bar's Chat opens its conversation once it lives in the chat panel), no Live (W12).
          title: <span className="fw-fin-title">{invoice.number ?? t('record.draftTitle', { type: t(`docType.${invoice.docType}`) })}</span>,
          ref:
            hasRecordPage('Party', OFFICE_PAGES) && model.can.viewParties ? (
              <Link className="fw-fin-link" href={`${model.prefix}${recordAddress({ type: 'Party', id: invoice.buyerPartyId }, OFFICE_PAGES)}`}>
                {knownName(invoice.party)}
              </Link>
            ) : (
              knownName(invoice.party)
            ),
          // ONE pill: a draft's state, else where it is at SDI.
          status: draft || (noTaxOffice && invoice.status === 'ISSUED') ? <Pill tone={draft ? STATUS_TONE[invoice.status] : 'success'}>{t(`invoiceStatus.${invoice.status}`)}</Pill> : <Pill tone={SDI_TONE[sdiCode]}>{t(`sdi.state.${sdiCode}`)}</Pill>,
          // owr-b-5a: today's details as the band's chips — the type, paid / late, the deadlines.
          // owr-b-12 (12.3; BASE look B-8 (3); the design's band rule: ONE status + its flags, ONE row at 1440): "Issued <date>" and the
          // order links left the chips — the issue day stands in the body already (Lines & VAT's "Issued <date>: it cannot change" notice,
          // SDI & documents' "Number and date"), the orders are the Lines card's "Orders" fact (LinesTab).
          meta: (
            <>
              <Tag tone="neutral">{ofItaly(invoice) ? t('record.typeChip', { type: t(`docType.${invoice.docType}`), code: invoice.docType }) : t(`docType.${invoice.docType}`)}</Tag>
              {model.can.price && pay && pay.state !== 'NONE' && <Tag tone={PAY_TONE[pay.state]}>{t(`pay.${pay.state}`, { count: pay.days })}</Tag>}
              {rejected && sdi?.deadline && <Tag tone="danger">{t(sdi.deadline.overdue ? 'record.resendOverdue' : 'record.resendBy', { date: day(sdi.deadline.deadline), count: sdi.deadline.workingDaysLeft })}</Tag>}
              {draft && invoice.deadline && (
                <Tag tone={invoice.deadline.state === 'LATE' ? 'danger' : invoice.deadline.state === 'DUE_SOON' ? 'warning' : 'neutral'}>
                  {d(invoice.deadline.state === 'LATE' ? 'deferred.issueLate' : 'deferred.issueBy', { date: day(invoice.deadline.dueBy), count: Math.abs(invoice.deadline.daysLeft), type: invoice.deadline.docType })}
                </Tag>
              )}
            </>
          ),
          primary:
            primary ??
            (refundMain ? (
              // B-W2a-80: an issued credit note is refunded from Finance › Payments (the ONE Refund dialog, preset with it).
              model.can.viewPayments ? (
                <Button size="sm" variant="primary" asChild>
                  <Link href={refundHref(model.prefix, invoice.id)}>{d('refundLink.go')}</Link>
                </Button>
              ) : (
                <Button size="sm" variant="primary" heldReason={d('refundLink.noRight')}>
                  {d('refundLink.go')}
                </Button>
              )
            ) : undefined),
          more,
          moreLabel: t('record.more'),
          design: true, // owr-b-5a
        }}
      >
        {/* B-TH-268: ONE notice in the body column, the most serious first; the rest behind "N more notices". */}
        <RecordNotices>
          {/* End check (B-TH-268): the answer to the person's own action first, as on every other record (a refusal never waits
              behind the test-mode banner, a "Sent to SDI" is seen); the standing notices behind "N more notices". */}
          {model.notice && (
            <Banner
              tone={model.notice.tone}
              title={t(model.notice.words.key, model.notice.words.params)}
              action={
                actions?.onDismissNotice ? (
                  <Button size="sm" variant="quiet" onClick={actions.onDismissNotice}>
                    {t('common.dismiss')}
                  </Button>
                ) : undefined
              }
            />
          )}
          {/* B-W2b-417: the test-mode banner. */}
          {depth?.banner}
          {/* SDI could not deliver it: the customer gets a copy from the thread (its "Reply to", with the courtesy PDF). */}
          {copyWanted && thread && <SendCopyNotice can={model.can.email} />}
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
          {!model.can.manageInvoices && !model.can.issueInvoices && !model.can.recordPayments && <Banner tone="info" title={t('record.readOnly')} />}
        </RecordNotices>

        {/* The paper and everything a person does with the invoice; its parts one by one stand under it, open where the address names one. */}
        {depth?.front}
        <div className="fw-fin-stack">
          {RECORD_TABS.map((tab) => (
            <Disclosure key={`${tab}|${model.tab === tab}`} open={model.tab === tab || undefined} summary={sectionWords(tab)}>
              {tab === 'lines' && <LinesTab invoice={invoice} model={model} actions={actions} depth={depth} />}
              {tab === 'money' && <MoneyTab invoice={invoice} model={model} actions={actions} depth={depth} />}
              {/* B-TH-268: SDI & documents — where it is at SDI, then its files (both tabs' work, in that order). */}
              {tab === 'sdi' && (
                <div className="fw-fin-stack">
                  {/* A company without a connection to the tax office reads nothing of sending there. */}
                  {noTaxOffice ? depth?.taxOffice != null && <p className="fw-fin-hint">{desk(depth.taxOffice !== 'accountant' ? 'tax.none' : invoice.status === 'ISSUED' && keptHere(sdi) ? 'front.did.taxNot' : 'tax.accountant')}</p> : <SdiTab invoice={invoice} model={model} actions={actions} />}
                  <DocumentsTab invoice={invoice} model={model} actions={actions} />
                </div>
              )}
            </Disclosure>
          ))}
        </div>
      </RecordFrame>

      <InvoiceDialogs invoice={invoice} model={model} actions={actions} depth={depth} />
      {depth?.dialogs}
      <StepUpModal
        open={model.stepUp.open}
        title={t('stepUp.title')}
        sentence={model.stepUp.sentence ? t(model.stepUp.sentence) : ''}
        busy={model.stepUp.busy}
        error={model.stepUp.problem ? t(model.stepUp.problem) : null}
        onSubmit={(code) => actions?.onStepUpSubmit?.(code)}
        onClose={() => actions?.onStepUpCancel?.()}
        confirmLabel={t('stepUp.confirm')}
      />
    </>
  )
}

/**
 * B-TH-268: when SDI could not deliver the invoice, the notice says so and Send copy shows the docked thread (the frame's showThread),
 * where "Reply to <the customer>" e-mails the copy with the courtesy PDF attached (held without the e-mail right). Docked: the thread
 * shows; narrower: it opens full width (Back returns to the tab).
 */
function SendCopyNotice({ can }: { can: boolean }) {
  const t = useT('finance')
  const frame = useRecordFrame()
  const show = () => frame?.showThread?.()
  return (
    <Banner
      tone="warning"
      title={t('record.sendCopyNotice')}
      action={
        <Button size="sm" heldReason={can ? null : t('held.noEmail')} onClick={show} title={t('record.sendCopyHint')}>
          <Mail size={14} aria-hidden /> <span>{t('action.sendCopy')}</span>
        </Button>
      }
    />
  )
}

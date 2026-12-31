'use client'

import { useEffect, type ReactNode } from 'react'
import Link from 'next/link'
import { Copy, ExternalLink, FileX, Lock, ShieldOff } from 'lucide-react'
import { Banner, Card, EmptyState, Tabs, type MenuItemDef, type TabItem } from '@nexus/ui/components'
import { Button, Pill, Skeleton, Spinner, Tag } from '@nexus/ui/primitives'
import { formatDate, formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { DocumentSendView, type DocumentSendActions, type SendParts } from '../../../../_shared/document-send/view/DocumentSendView'
import { previewHref, type QuoteDetail } from '../../api'
import { daysUntil, isWideTab, mayWriteCost, nextStep, onlyCostAsks, QUOTE_TABS, readOnlyReason, requestWords, ruleWord, STATUS_TONE, type QuoteTab, offerEnded } from '../../model'
// TH-6 part B (B-TH-257 follow-up): beside the customer's "Withdrawn" (B-TH-095), the office reads when they withdrew the request.
import { requestWithdrawnOf } from '../../model'
import { needsApprovalKey } from '../../model' // B-CP-012
import { PROOF_ID, type QuoteRecordActions, type QuoteRecordViewModel } from '../record-model'
import type { QuoteDepthSlots } from '../lines-depth/slots'
import { DuplicateDialog } from '../../duplicate/view/DuplicateDialog'
import { ApprovalTab } from './ApprovalTab'
import { CostWindow } from './CostWindow'
import { QuoteDialogs } from './Dialogs'
import { DocumentsTab } from './DocumentsTab'
import { LinesTab } from './LinesTab'
import { PriceTab } from './PriceTab'
import { TermsTab } from './TermsTab'
import { VersionsTab } from './VersionsTab'
// ---- B-TH-257: the quote on RecordFrame (the band in the shell's row, the docked thread, one notice) ----
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { LinkOnce } from '../../../../../lib/link-once/LinkOnce'
import { RecordNotices } from '../../../../../lib/record-frame/RecordNotices'
import '../../quotes.css'
// owr-b-5b (plan § 3 D12; owr-b-12's rule): every band chip is the design's flag in its tone — the ONE flag part (prototype v2.css:78 `.flag`).
import { chipClassOf } from '../../../../_shared/record-frame/band-chip'
import { ActLine } from '../../../../../lib/undo/ActLine'
import { staysOpen } from '../../../../../lib/undo/stays'

/** Done, but the words say what comes next (the lines are frozen, change the new version and send it, the order's number): they stay until they are closed. */
const STAYS = ['notice.asked', 'notice.revised', 'notice.orderMade']

export type { QuoteRecordViewModel, QuoteRecordActions } from '../record-model'

/**
 * SCR-035 — the quote record (design sales.quotes "Record: Quote"; 00 §2.2 record studio; Owner L1: the tabs always in view), on
 * RecordFrame (B-TH-257; threads plan O-SAL-QUO-REC, the rule of picture 38). The band in the shell's band row: ‹ Quotes,
 * the number, its customer as the ref, ONE status pill, then at most 2 state flags (owr-b-22a: the request withdrawn · the validity ·
 * the revision from r2 — the contact, the price list, "Made from …", "Customer sees …" and the order live in the body), the save words; the
 * next step as the primary (by state, held with its reason), the Thread button (⌘J), ⋯ with its Keyboard line. The thread is docked
 * beside every tab (40 %; one third on Lines under 1600 px); Activity's tools are in the thread's "⋯" (R-ACT), its files in the
 * Files view. The tabs 7 → 5: Lines (style blocks: colour × size grids typed from the keyboard, autosaved per block; the summary
 * rail beside them), Price & margin, Terms & delivery (explicit save), Revisions, Approval & sending (the rules and requests, then
 * the PDF — live draft or frozen sent —, the accept link and what it did, the evidence, the proofs, the deposit). ONE notice in the
 * body column, the most serious first, the rest behind "N more notices". Money follows the person's grains: cost and margin columns
 * are absent, never zero. It draws one view model and fetches nothing (QuoteRecord.tsx loads it).
 */
// B-TH-257: `thread` the docked thread (the office's OfficeRecordThread, or a design case's). owr-s2-25: no print form of it (research A6).
type Slots = { thread?: ReactNode; /** The reader's own ask that nobody else could decide: what they may do about it (lib/alone). */ alone?: ReactNode; /** The mail that carried the quote waits, or did not go (record-panels/PaperMailState). */ mailState?: ReactNode; /** B-TH-280: the custom fields (the container passes them on Lines only). */ fields?: ReactNode; sendActions?: DocumentSendActions; /** B-W2b-165: Approval & sending › Proofs (the container mounts it). */ proofs?: ReactNode; /** B-W2b-316: the W2b parts (lines-depth/slots.ts). */ depth?: QuoteDepthSlots; /** B-W2b-432: the send panel's language and message template. */ sendParts?: SendParts; /** owr-s4-ov4a (A21, A41): the send's "Do it anyway…" window (the container's). */ anyway?: ReactNode }

export function QuoteRecordView({ model, actions, ...slots }: { model: QuoteRecordViewModel; actions?: QuoteRecordActions } & Slots) {
  return (
    <WithMessages namespaces={['sales', 'records']}>
      <QuoteRecord model={model} actions={actions} {...slots} />
    </WithMessages>
  )
}

function QuoteRecord({ model, actions, ...slots }: { model: QuoteRecordViewModel; actions?: QuoteRecordActions } & Slots) {
  const t = useT('sales')
  const listHref = `${model.prefix}/sales/quotes`
  const loaded = model.quote

  if (loaded.status !== 'ready') {
    return (
      <RecordFrame
        recordType="Quote"
        personId={model.personId ?? null}
        // owr-b-5b (plan § 3 D12; brief owr-b-5 R1): the states before the read draw the same design band (no jump once the quote is read).
        band={{ back: <Link href={listHref}>{t('record.back')}</Link>, title: loaded.status === 'loading' ? <Skeleton width={220} height={22} /> : t('record.title'), moreLabel: t('record.more'), design: true }}
        thread={null}
        threadLabel={t('record.dockLabel')}
      >
        {loaded.status === 'loading' ? (
          <Card padded aria-busy="true">
            <p className="fw-quo-hint" role="status">
              <Spinner size={14} /> {t('record.loading')}
            </p>
            <div className="fw-quo-skeleton">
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
  return <ReadyRecord quote={loaded.value} model={model} actions={actions} {...slots} />
}

function ReadyRecord({ quote, model, actions, alone, thread, mailState, fields, sendActions, proofs, depth, sendParts, anyway }: { quote: QuoteDetail; model: QuoteRecordViewModel; actions?: QuoteRecordActions } & Slots) {
  const t = useT('sales')
  const locale = useLocale()
  const recordHref = `${model.prefix}/sales/quotes/${quote.id}`
  const tabHref = (tab: QuoteTab) => `${recordHref}?tab=${tab}`
  const step = nextStep(quote, model.me, model.can, model.grains /* F-CP-146: the priced PDF is sent by someone who sees prices */)
  const readOnly = readOnlyReason(quote, model.can)
  const status = quote.current.status
  const pendingRequest = quote.approval.requests.find((request) => request.status === 'PENDING') ?? null

  // Keys (00 §3.17 + the page's own): ⌘↵ opens Send, a asks for an approval — never while typing. ⌘J is the frame's (the thread).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing = !!target && (!!target.closest('input, textarea, select, [contenteditable="true"]') || target.isContentEditable)
      const inDialog = !!target?.closest('[role="dialog"]')
      if (inDialog || model.dialog || model.send) return
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !typing && step.step === 'send' && !step.held) {
        event.preventDefault()
        actions?.onOpenSend?.()
        return
      }
      if (!typing && !event.metaKey && !event.ctrlKey && !event.altKey && event.key === 'a' && step.step === 'askApproval' && !step.held) {
        event.preventDefault()
        actions?.onDialog?.('ask')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const issueCount = quote.issues.filter((issue) => issue.severity === 'BLOCKS' || issue.severity === 'BLOCKS_SEND').length
  // B-TH-257: the five tabs, each counting what it lists (Approval & sending: the approval rounds).
  const tabs: TabItem[] = QUOTE_TABS.map((tab) => ({
    id: tab,
    href: tabHref(tab),
    label: tab === 'lines' && issueCount > 0 ? (
      <span className="fw-quo-tablabel">
        {t(`tab.${tab}`)}
        <span className="fw-quo-dot" aria-label={t('tab.problems', { count: issueCount })} role="img" />
      </span>
    ) : (
      t(`tab.${tab}`)
    ),
    count: tab === 'lines' ? quote.lines.length : tab === 'versions' ? quote.currentRevision : tab === 'approval' ? (quote.approval.needed || quote.approval.requests.length > 0 ? quote.approval.requests.length : null) : null,
  }))

  const validity = status === 'SENT' && quote.current.validUntil ? daysUntil(quote.current.validUntil, model.today) : null

  // ---- owr-b-5b (plan § 3 D12; brief owr-b-5 R6): ONE main by the next step; the button that stood beside it today is the TOP line of
  // the ⋯ with the same act, words, held reason and tone — askApproval: the held "Send" (its reasons as the line's description) beside
  // Ask for approval; decide: "Reject" (danger) beside Approve.
  const { primary, stepLines } = ((): { primary: ReactNode; stepLines: MenuItemDef[] } => {
    const held = step.held ? t(step.held.key, step.held.params) : model.busy ? t('held.busy') : null
    // B-CP-012: the broken rules this person reads (a money flag of a grain they lack is left out by the API).
    const reasons = quote.approval.rules.filter((rule) => rule.broken).map((rule) => t(ruleWord(rule))).join(' · ')
    switch (step.step) {
      case 'send':
        return {
          primary: (
            <Button size="sm" variant="primary" heldReason={held} onClick={() => actions?.onOpenSend?.()} aria-keyshortcuts="Meta+Enter Control+Enter">
              {t('action.send')}
            </Button>
          ),
          stepLines: [],
        }
      case 'askApproval':
        // Only the cost is missing, and this person may write it: that is the next step; asking stays the first line of the ⋯.
        if (onlyCostAsks(quote) && mayWriteCost(quote, model.can, model.grains)) {
          return {
            primary: (
              <Button size="sm" variant="primary" onClick={() => actions?.onCostWindow?.(true)}>
                {t('lines.costWrite')}
              </Button>
            ),
            stepLines: [{ id: 'ask', label: t('action.ask'), disabled: !!held, description: held ?? undefined, onSelect: () => actions?.onDialog?.('ask') }],
          }
        }
        return {
          primary: (
            <Button size="sm" variant="primary" heldReason={held} onClick={() => actions?.onDialog?.('ask')} aria-keyshortcuts="a">
              {t('action.ask')}
            </Button>
          ),
          stepLines: [{ id: 'send', label: t('action.send'), disabled: true, description: t(needsApprovalKey(reasons, 'held') /* B-CP-012 */, { reasons }) }],
        }
      case 'decide':
        return {
          primary: (
            <Button size="sm" variant="primary" heldReason={held} onClick={() => actions?.onDialog?.('approve')}>
              {t('action.approve')}
            </Button>
          ),
          stepLines: [{ id: 'reject', label: t('action.reject'), tone: 'danger', disabled: !!held, description: held ?? undefined, onSelect: () => actions?.onDialog?.('reject') }],
        }
      case 'withdraw':
        return {
          primary: (
            <Button size="sm" heldReason={held} onClick={() => actions?.onDialog?.('withdraw')}>
              {t('action.withdraw')}
            </Button>
          ),
          stepLines: [],
        }
      case 'answer':
        return {
          primary: (
            <Button size="sm" variant="primary" heldReason={held} onClick={() => actions?.onTheirAnswer?.()}>
              {t('action.theirAnswer')}
            </Button>
          ),
          stepLines: model.can.manage ? [{ id: 'revise', label: t('action.revise', { next: quote.currentRevision + 1 }), onSelect: () => actions?.onDialog?.('revise') }] : [],
        }
      case 'revise':
        return {
          primary: (
            <Button size="sm" variant="primary" heldReason={held} onClick={() => actions?.onDialog?.('revise')}>
              {t('action.revise', { next: quote.currentRevision + 1 })}
            </Button>
          ),
          stepLines: [],
        }
      default:
        return { primary: null, stepLines: [] }
    }
  })()
  // ---- end owr-b-5b

  const canCancel = model.can.manage && ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT'].includes(status)
  const more: MenuItemDef[] = [
    ...stepLines, // owr-b-5b (R6): the step's second button, first in the ⋯
    { id: 'preview', label: t('action.previewPdf'), icon: <ExternalLink size={14} aria-hidden />, href: previewHref(quote.id, quote.current.language === 'en' ? 'en' : 'it'), target: '_blank' as const },
    ...(status === 'APPROVED' && model.can.manage ? [{ id: 'reopen', label: t('action.reopen'), onSelect: () => actions?.onDialog?.('reopen') }] : []),
    // F-CQ-204 (Q1-B2): a new link mails the priced PDF — only for a reader who may send quotes AND sees prices (the API refuses the others).
    ...(status === 'SENT' && model.can.send && model.grains.price ? [{ id: 'newLink', label: t('action.newLink'), disabled: offerEnded(quote, model.today), description: offerEnded(quote, model.today) ? t('action.newLinkEnded') : undefined, onSelect: () => actions?.onDialog?.('newLink') }] : []),
    // B-W2a-49 (SAL-155): a new draft copied from a version of this quote, for this customer or another.
    { id: 'duplicate', label: t('action.duplicate'), icon: <Copy size={14} aria-hidden />, disabled: !model.can.manage, description: model.can.manage ? undefined : t('held.noManage'), onSelect: () => actions?.onDuplicateStart?.() },
    {
      id: 'copy',
      label: t('action.copyNumber'),
      onSelect: () => {
        void navigator.clipboard?.writeText(quote.number).catch(() => undefined)
      },
    },
    // Cancel last (it revokes the accept link: its dialog says so).
    ...(canCancel ? [{ id: 'cancel', label: t('action.cancel'), tone: 'danger' as const, onSelect: () => actions?.onDialog?.('cancel') }] : []),
  ]

  const saveWords =
    model.save.state === 'saving' ? (
      <span className="fw-quo-save" role="status">
        <Spinner size={12} /> {t('save.saving')}
      </span>
    ) : model.save.state === 'failed' ? (
      <span className="fw-quo-save is-failed" role="status">
        {t('save.failed')}{' '}
        <Button size="sm" variant="quiet" onClick={() => actions?.onRetrySave?.()}>
          {t('save.retry')}
        </Button>
      </span>
    ) : model.save.at ? (
      <span className="fw-quo-save" role="status">
        {t('save.saved', { time: formatTime(model.save.at, { locale }) })}
      </span>
    ) : (
      <span className="fw-quo-save" role="status" />
    )

  // ---- B-TH-257 (B-TH-078's API): where the quote went (owr-b-22a: where it came from, what the customer sees and its order moved to
  // the Lines summary, LinesTab.tsx QuoteTrail) ----
  const withdrawn = requestWithdrawnOf(quote) // TH-6 part B
  const order = quote.order ?? null
  const orderWaits = order?.state === 'WAITS' ? order : null
  const makeHeld = !model.orders?.make ? t('held.noOrders') : model.busy ? t('held.busy') : null
  const flags = [
    withdrawn ? (
      <Tag key="withdrawn" tone="warning" className={chipClassOf('warning')}>
        {t('record.withdrawnFlag') /* owr-b-22a (22a.5): the design's short state word; when, in the Lines summary (QuoteTrail) */}
      </Tag>
    ) : null,
    validity !== null ? (
      <Tag key="validity" tone={validity < 0 ? 'danger' : validity <= 7 ? 'warning' : 'info'} className={chipClassOf(validity < 0 ? 'danger' : validity <= 7 ? 'warning' : 'info')}>
        {validity < 0 ? t('record.validEnded') : t('record.validLeft', { count: validity })}
      </Tag>
    ) : null,
    quote.currentRevision >= 2 ? (
      <Tag key="version" tone="neutral" className={chipClassOf('neutral')}>
        {t('record.versionChip', { revision: quote.currentRevision })}
      </Tag>
    ) : null,
  ]
    .filter((flag) => flag !== null)
    .slice(0, 2)

  return (
    <>
      <RecordFrame
        recordType="Quote"
        personId={model.personId ?? null}
        threadLabel={t('record.dockLabel')}
        thread={thread ?? null}
        fields={fields /* B-TH-280 */}
        defaultWidth={isWideTab(model.tab) ? 'grid' : undefined /* F-SA-263 */}
        record={thread ? { type: 'Quote', id: quote.id } : undefined /* owr-b-5b (R8): its conversation lives in the office chat panel — no Chat in this band */}
        band={{
          back: <Link href={quotesHref(model.prefix)}>{t('record.back')}</Link>,
          // owr-b-5b (plan § 3 D12; brief owr-b-5 § 1, row 1; prototype ui.js bandHTML): the design band — ‹ Quotes · the number · its customer
          // in plain words · ONE pill · the chips (today's details in today's order, each the design's flag in its tone) · the save words ·
          // ONE main by the next step · ⋯ (the step's second button first, then today's lines, the shell's Print inside, the Keyboard line).
          title: <span className="fw-quo-title">{quote.number}</span>,
          ref: quote.party.legalName,
          status: (
            <Pill tone={STATUS_TONE[status]} className={chipClassOf(STATUS_TONE[status])}>
              {t(`status.${status}`)}
            </Pill>
          ),
          // owr-b-22a (brief owr-b-22 B2): ONE pill + at most 2 state flags — the first two of: the customer withdrew the request (a
          // problem) · a sent quote's validity (late / it waits on the customer) · the version word from r2 (the list's rule F-CQ-102: "r1" is
          // never drawn). B3: the contact (Terms & delivery), the price list (Price & margin), "Made from …", "Customer sees …" and the order
          // (the Lines summary, QuoteTrail) left the band.
          meta: flags.length > 0 ? <>{flags}</> : undefined,
          save: saveWords /* F-OP-302 follow-up (cp-fx9): the save state never folds behind "+N" */,
          primary,
          more,
          moreLabel: t('record.more'),
          design: true, // owr-b-5b
        }}
      >
        <Tabs ariaLabel={t('record.tabsLabel')} tabs={tabs} active={model.tab} size="sm" overflow="scroll" />

        {/* B-TH-257: ONE notice in the body column, the most serious first; the rest behind "N more notices". */}
        <RecordNotices>
          {model.notice && (
            <ActLine
              said={model.notice}
              tone={model.notice.tone}
              title={t(model.notice.key, model.notice.params)}
              onSaid={model.notice.linkOnce || staysOpen(STAYS, model.notice) ? undefined : actions?.onDismissNotice}
              action={
                actions?.onDismissNotice ? (
                  <Button size="sm" variant="quiet" onClick={actions.onDismissNotice}>
                    {t('common.dismiss')}
                  </Button>
                ) : undefined
              }
            >
              {/* gh-s1-mail-links: a link made while no mail could go, once, with Copy. */}
              {model.notice.linkOnce ? <LinkOnce url={model.notice.linkOnce} /> : null}
            </ActLine>
          )}
          {mailState}
          {/* B-W2b-316: a W2b part's notice. */}
          {depth?.notice}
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
          {status === 'PENDING_APPROVAL' && pendingRequest && (
            <Banner tone="warning" title={t('record.waitingApproval', { reasons: requestWords(pendingRequest.reasons, quote.approval.rules).map((key) => t(key)).join(' · ') })}>
              {pendingRequest.createdById === model.me ? t('record.waitingYours') : t('record.waitingWho')}
            </Banner>
          )}
          {/* B-TH-257 (O-SAL-QUO-REC.band-F03): the customer accepted, no order exists yet — why, and the door when nothing else holds it. */}
          {orderWaits?.reason && (
            <Banner
              tone={model.noOrder?.said ? 'info' : 'warning'}
              title={model.noOrder?.said ?? t(`record.orderWaits.${orderWaits.reason}`)}
              action={
                <span className="fw-quo-waits">
                  {model.noOrder?.button}
                  {/* owr-s2-ov3 (BLOCKS A16, A17): on hold or without its PO number the office makes it too — the press asks why ("Do it anyway…"). */}
                  {orderWaits.reason !== 'NO_SALES_ORDER_SERIES' ? (
                    <Button size="sm" variant={model.noOrder?.said ? 'secondary' : 'primary'} heldReason={makeHeld} onClick={() => actions?.onMakeOrder?.()}>
                      {t('record.makeOrder')}
                    </Button>
                  ) : null}
                </span>
              }
            />
          )}
          {status === 'ACCEPTED' && (
            <Banner
              tone="success"
              title={t('record.accepted')}
              action={
                order?.state === 'MADE' && order.id && order.number && model.orders?.view ? (
                  <Button size="sm" variant="primary" asChild>
                    <Link href={`${model.prefix}/sales/orders/${encodeURIComponent(order.id)}`}>{t('record.openOrder', { number: order.number })}</Link>
                  </Button>
                ) : undefined
              }
            >
              <Link href={`${tabHref('approval')}#${PROOF_ID}`}>{t('record.acceptedProof')}</Link>
            </Banner>
          )}
          {readOnly && (model.tab === 'lines' || model.tab === 'terms') && status !== 'PENDING_APPROVAL' && (
            <Banner tone="info" title={<span className="fw-quo-inline"><Lock size={14} aria-hidden /> {t(readOnly, { revision: quote.currentRevision, next: quote.currentRevision + 1, date: quote.current.validUntil ? formatDate(quote.current.validUntil, { locale }) : '—' })}</span>} />
          )}
        </RecordNotices>

        <div className="fw-quo-main">
          {model.tab === 'lines' && <LinesTab quote={quote} model={model} actions={actions} step={step} depth={depth} />}
          {model.tab === 'price' && <PriceTab quote={quote} model={model} depth={depth?.price} /* B-W2b-343 */ pricing={depth?.pricing} />}
          {model.tab === 'terms' && <TermsTab quote={quote} model={model} actions={actions} depth={depth} />}
          {model.tab === 'versions' && <VersionsTab quote={quote} model={model} actions={actions} depth={depth?.versionsList} />}
          {/* B-TH-257: Approval & sending — the approval, then the quote's way to the customer (the PDF, the link, the evidence, the proofs, the deposit). */}
          {model.tab === 'approval' && (
            <div className="fw-quo-merged">
              <ApprovalTab quote={quote} model={model} actions={actions} alone={alone} />
              <DocumentsTab quote={quote} model={model} actions={actions} proofs={proofs} depositActions={depth?.depositActions} />
            </div>
          )}
        </div>
      </RecordFrame>

      <QuoteDialogs quote={quote} model={model} actions={actions} linesHref={tabHref('lines')} alone={alone} />
      {model.costOpen && <CostWindow quote={quote} seesMargin={model.grains.margin} busy={model.busy} onClose={() => actions?.onCostWindow?.(false)} onSave={actions?.onCosts} />}
      {depth?.overlay}
      {model.duplicate && <DuplicateDialog model={model.duplicate} canManage={model.can.manage} actions={actions} />}
      {model.send && <DocumentSendView open model={model.send} actions={sendActions} parts={sendParts} />}
      {anyway}
    </>
  )
}

const quotesHref = (prefix: string) => `${prefix}/sales/quotes`

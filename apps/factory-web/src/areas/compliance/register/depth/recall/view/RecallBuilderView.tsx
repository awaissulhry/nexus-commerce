'use client'

import { useRef, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Lock, Megaphone, Siren, X } from 'lucide-react'
import { Banner, EmptyState, Field, KeyValue, ProgressBar, SummaryTable } from '@nexus/ui/components'
import { Builder } from '@nexus/ui/patterns'
import { TraceTree, type TraceNode } from '@nexus/ui/patterns/trace-tree/index'
import { Button, Checkbox, Input, SegmentedControl, Select, Skeleton } from '@nexus/ui/primitives'
import { Textarea, useDsWords } from '../../../../../../lib/i18n/ds-parts'
import { useTypedForm } from '../../../../../../lib/typed-cell/use-typed-form'
import { formatDate, formatDateTime } from '../../../../../../lib/i18n/format'
import { useLocale, useScopedT, useT } from '../../../../../../lib/i18n/provider'
import { useStateOf } from '../../../../../../lib/use-state-of'
import { NoticeBanner, QUALITY_WAITING } from '../../../../../quality/_shared/parts'
// owr-b-6b (D12, pattern M): on the SHARED record frame — its design band in the shell's band row (no head of its own in the body).
import { RecordFrame } from '../../../../../_shared/record-frame/RecordFrame'
import { RecordWaiting } from '../../../../../_shared/record-frame/pattern-m' // owr-b-19 (19.1): the ONE pattern-M parts
import type { Notice, Read } from '../../../../../quality/_shared/model'
import type { PickerReason } from '../../../../../_shared/reasons/api'
import { RegisterMessages } from '../../../view/parts'
import type { HoldsAnswer, ProgressRow, PublicWords, RecallDetail } from '../../api'
import {
  blankWords,
  percentBack,
  pickLanguage,
  progressCounts,
  progressFormOf,
  publicNoticeChanged,
  publicNoticeProblems,
  readerChain,
  recallHeld,
  recallPrimary,
  scopeBody,
  scopeFormOf,
  scopeProblems,
  splitCodes,
  type DepthCan,
  type ProgressForm,
  type RecallAction,
  type ScopeForm,
} from '../../model'
import { DistributorsSection } from '../../view/ActionsDepth'
import { DepthDialogs } from '../../view/DepthDialogs'
import { DepthDialog, Law, NS, RecallStatus } from '../../view/parts'
import type { DepthActions, DepthModel } from '../../view/types'

/**
 * SCR-328 — Recall or withdrawal (design compliance.register › pop:rg-recall, W2b; PRD-388; Reg. (EU) 2016/425 art. 8(8),
 * Reg. (EU) 2023/988 art. 35-36; B-W2b-271 on B-W2b-260's API): the DS Builder in page mode, one section per step — 1 Scope
 * (what it calls back, from the entry's trace: the TraceTree of work orders and the customers who got garments), 2 Block
 * stock (holds on what is still here), 3 Customers and notices (a notice per recipient, reviewed one by one, one send with
 * a fresh code), 4 Returns, remedy, disposal (per customer and shipment, a ProgressBar of what came back), the public
 * safety notice (words per language, published with a fresh code: first on the public DoC page), and Review → "Start
 * recall of 126 garments". A started recall only widens; it closes with how it ended. Fetches nothing: RecallPage.tsx. owr-b-6b (D12):
 * under the DESIGN band of the shared record frame (prototype ui.js:164-168 bandHTML): ‹ the entry's Actions · the number · "<kind> ·
 * <style code>" in plain words · ONE status pill and no chip (owr-b-22b: the style's name and the day it started are Review's facts) ·
 * ONE main — Start recall of N, or
 * Close… (the Review step keeps its own copy) — · ⋯ the shell's Print and the Keyboard line. The Builder stays the body.
 */

export type RecallDialog = 'hold' | 'close' | 'cancel' | 'withdrawNotice'

export interface RecallPageModel {
  readonly prefix: string
  readonly can: DepthCan
  readonly recall: Read<RecallDetail>
  /** The entry's depth parts (the distributors' log and its dialogs, the step-up). */
  readonly depth: DepthModel | null
  readonly reasons: Read<readonly PickerReason[]> | null
  readonly dialog: RecallDialog | null
  readonly busy: boolean
  readonly problem: { key: string; lines: readonly string[] } | null
  readonly notice: Notice | null
  readonly holdResult: Pick<HoldsAnswer, 'placed' | 'alreadyHeld'> | null
  readonly today: string
}

export interface RecallPageActions {
  onRetry?(): void
  onDialog?(dialog: RecallDialog | null): void
  onScope?(body: { wholeStyle?: boolean; batchNumbers?: string[]; serials?: string[] }): void
  onHold?(input: { reasonCode: string; reasonNote: string }): void
  onPublicWords?(words: Readonly<Record<string, PublicWords>>): void
  onPublish?(words: Readonly<Record<string, PublicWords>> | null): void
  onWithdrawNotice?(): void
  onProgress?(row: ProgressRow, counts: { unitsReturned: number; unitsRepaired: number; unitsDestroyed: number }): void
  onStart?(): void
  onClose?(note: string): void
  onCancel?(reason: string): void
  onDismissNotice?(): void
  depth?: DepthActions
  depthNotice?: Notice | null
  onDismissDepthNotice?(): void
}

export function RecallBuilderView({ model, actions }: { model: RecallPageModel; actions?: RecallPageActions }) {
  return (
    <RegisterMessages>
      <RecallBuilder model={model} actions={actions} />
    </RegisterMessages>
  )
}

function RecallBuilder({ model, actions }: { model: RecallPageModel; actions?: RecallPageActions }) {
  const d = useT(NS)
  const q = useT('quality')
  const s = useScopedT(NS)
  const locale = useLocale()
  const read = model.recall
  // owr-b-6b (D12, R1): before the recall is read — failed or missing, loading — the same design band (the way back to the register,
  // the state's title) and today's state card in the body, with the same words.
  const register = { href: `${model.prefix}/compliance/register`, label: d('builder.backRegister') }
  if (read.problem && !read.value) return <RecordWaiting look={QUALITY_WAITING} recordType="RecallAction" back={register} problem={read.problem} onRetry={() => actions?.onRetry?.()} />
  if (!read.value) return <RecordWaiting look={QUALITY_WAITING} recordType="RecallAction" back={register} />
  const recall = read.value
  const held = (action: RecallAction) => {
    const key = recallHeld(action, recall, model.can)
    return key ? d(key) : null
  }
  const primary = recallPrimary(recall)
  const primaryHeld = primary ? held(primary.action) ?? (model.busy ? d('dialog.saving') : null) : null
  const onPrimary = () => (primary?.action === 'start' ? actions?.onStart?.() : actions?.onDialog?.('close'))
  const back = `${model.prefix}/compliance/register/${encodeURIComponent(recall.entryId)}?tab=actions`
  const primaryButton = primary ? (
    <Button size="sm" variant="primary" heldReason={primaryHeld} onClick={onPrimary}>
      <Siren size={14} aria-hidden /> {d(primary.key, { count: primary.count })}
    </Button>
  ) : null

  const sections = [
    { id: 'scope', label: d('builder.step.scope'), title: d('builder.step.scope'), content: <ScopeStep model={model} recall={recall} actions={actions} held={held} /> },
    { id: 'holds', label: d('builder.step.holds'), title: d('builder.step.holds'), content: <HoldsStep model={model} recall={recall} actions={actions} held={held} />, badge: recall.holds.length > 0 ? String(recall.holds.length) : undefined },
    {
      id: 'customers',
      label: d('builder.step.customers'),
      title: d('builder.step.customers'),
      content: model.depth ? <DistributorsSection model={model.depth} actions={actions?.depth} /> : <Skeleton height={60} />,
      badge: `${recall.distributors.told}/${recall.distributors.of}`,
    },
    { id: 'returns', label: d('builder.step.returns'), title: d('builder.step.returns'), content: <ReturnsStep recall={recall} actions={actions} held={held} busy={model.busy} /> },
    { id: 'notice', label: d('builder.step.notice'), title: d('builder.step.notice'), content: <PublicStep model={model} recall={recall} actions={actions} held={held} /> },
    { id: 'review', label: d('builder.step.review'), title: d('builder.step.review'), content: <ReviewStep model={model} recall={recall} actions={actions} held={held} primary={primaryButton} /> },
  ]

  return (
    <RecordFrame
      recordType="RecallAction"
      personId={null}
      thread={null}
      threadLabel={recall.number}
      band={{
        back: <Link href={back}>{d('builder.back', { reference: recall.entry.reference })}</Link>,
        title: <span className="fw-q-code">{recall.number}</span>,
        ref: `${d(`recallKind.${recall.kind}`)} · ${recall.style.code}`, // owr-b-6b (R2): the title's sub-part in plain words
        // owr-b-6b: ONE pill, outlined in its tone (band-chip.ts). owr-b-22b (B2/B3; brief owr-b-22): no chip — the style's name and the
        // day it started are no state flags: they left the band for the recall's facts (Review: Style, Started).
        status: <RecallStatus recall={recall} flag />,
        primary: primaryButton ?? undefined,
        moreLabel: q('record.more'), // owr-b-6b (R10): the area's "More actions" (the ⋯ holds the shell's Print and the Keyboard line)
        design: true, // owr-b-6b (D12)
      }}
    >
      <NoticeBanner notice={model.notice} namespace={NS} onDismiss={actions?.onDismissNotice} />
      <NoticeBanner notice={actions?.depthNotice} namespace={NS} onDismiss={actions?.onDismissDepthNotice} />
      {model.problem && !model.dialog && (
        <Banner tone="danger" title={s(model.problem.key)}>
          {model.problem.lines.length > 0 && (
            <ul className="fw-q-lines">
              {model.problem.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
        </Banner>
      )}
      {read.problem && <Banner tone="warning" title={d('builder.reloadFailed')} />}
      {recall.status === 'CLOSED' && <Banner tone="success" title={d('builder.closed', { date: recall.closedAt ? formatDateTime(recall.closedAt, { locale }) : '—' })}>{recall.closeNote}</Banner>}
      {recall.status === 'CANCELLED' && <Banner tone="neutral" title={d('builder.cancelled')}>{recall.cancelReason}</Banner>}
      <Builder mode="page" sections={sections} navLabel={d('builder.steps')} />
      <RecallDialogs model={model} recall={recall} actions={actions} held={held} />
      {model.depth && <DepthDialogs model={model.depth} actions={actions?.depth} />}
    </RecordFrame>
  )
}

type Held = (action: RecallAction) => string | null

function ScopeStep({ model, recall, actions, held }: { model: RecallPageModel; recall: RecallDetail; actions?: RecallPageActions; held: Held }) {
  const d = useT(NS)
  const s = useScopedT(NS)
  const ds = useDsWords()
  const read = { wholeStyle: scopeFormOf(recall).wholeStyle, batches: recall.scope.batchNumbers.join(', '), serials: recall.serials.join(', ') }
  // A recall is read again with every hold and every row of its progress: the numbers half typed stay.
  const form = useTypedForm<typeof read>({
    read,
    of: recall.id,
    same: (field, one, other) => (field === 'wholeStyle' ? one.wholeStyle === other.wholeStyle : splitCodes(one[field]).join() === splitCodes(other[field]).join()),
    named: (field, says) => (field === 'wholeStyle' ? [d('scope.wholeStyle', { style: recall.style.code }), says.wholeStyle] : [d(`scope.${field}`), says[field]]),
    onSave: (now) => actions?.onScope?.(scopeBody({ wholeStyle: now.wholeStyle, batchNumbers: splitCodes(now.batches), serials: splitCodes(now.serials) }, recall)),
  })
  const { wholeStyle, batches, serials } = form.draft ?? read
  const typed: ScopeForm = { wholeStyle, batchNumbers: splitCodes(batches), serials: splitCodes(serials) }
  const body = scopeBody(typed, recall)
  const changed = Object.keys(body).length > 0 && (recall.status !== 'DRAFT' || JSON.stringify(body) !== JSON.stringify({ wholeStyle: recall.scope.wholeStyle, batchNumbers: recall.scope.batchNumbers, serials: recall.serials }))
  const problems = scopeProblems(typed, recall)
  const saveHeld = held('scope') ?? (!changed ? d('scope.nothingChanged') : problems[0] ? s(problems[0]) : model.busy ? d('dialog.saving') : null)
  const c = recall.trace.counts
  const roots: TraceNode[] = useMemo(
    () => [
      {
        id: 'made',
        label: recall.style.code,
        kind: d('tree.style'),
        meta: d('tree.garments', { count: c.concerned }),
        children: [
          ...recall.workOrders.map((order) => ({
            id: `wo-${order.id}`,
            label: order.number,
            kind: d('tree.workOrder'),
            href: `${model.prefix}/production/work-orders/${encodeURIComponent(order.id)}`,
            meta: order.batchNumber ? d('tree.batch', { batch: order.batchNumber }) : undefined,
          })),
          // The batches the scope names by number (their work orders are found by the trace, not named).
          ...recall.scope.batchNumbers
            .filter((batch) => !recall.workOrders.some((order) => order.batchNumber === batch))
            .map((batch) => ({ id: `b-${batch}`, label: batch, kind: d('tree.batchKind') })),
          ...(recall.serials.length > 0 ? [{ id: 'serials', label: d('tree.serials', { count: recall.serials.length }), kind: d('tree.serialKind') }] : []),
        ],
      },
      {
        id: 'customers',
        label: d('tree.customers'),
        meta: d('tree.garments', { count: c.shipped }),
        children: recall.trace.customers.map((customer) => ({
          id: `c-${customer.partyId}`,
          label: customer.name,
          kind: d('tree.customer'),
          meta: d('tree.garments', { count: customer.garments }),
          children: customer.shipmentNumbers.map((number) => ({ id: `s-${customer.partyId}-${number}`, label: number, kind: d('tree.shipment') })),
        })),
      },
    ],
    [recall, c.concerned, c.shipped, d, model.prefix],
  )
  return (
    <div className="fw-q-stack">
      <p className="fw-q-hint">{recall.status === 'DRAFT' ? d('scope.subDraft') : d('scope.subStarted')}</p>
      <TraceTree
        label={d('tree.label', { number: recall.number })}
        roots={roots}
        labels={ds.traceTree}
        levels={[
          { id: 'wo', label: d('tree.levelWorkOrders', { count: c.workOrders }) },
          { id: 'garments', label: d('tree.levelGarments', { count: c.concerned }) },
          { id: 'shipped', label: d('tree.levelShipped', { count: c.shipped }) },
          { id: 'customers', label: d('tree.levelCustomers', { count: c.customers }) },
        ]}
        before={
          recall.trace.problems.length > 0 ? (
            <Banner tone="warning" title={d('scope.traceProblems', { count: recall.trace.problems.length })}>
              <ul className="fw-q-lines">
                {recall.trace.problems.map((problem) => (
                  <li key={`${problem.path}-${problem.code}`}>{problem.message}</li>
                ))}
              </ul>
            </Banner>
          ) : undefined
        }
        empty={<p className="fw-q-hint">{d('scope.nothingTraced')}</p>}
      />
      <div className="fw-rgd-form">
        <Checkbox checked={wholeStyle} disabled={recall.status === 'ACTIVE' && recall.scope.wholeStyle} onChange={(event) => form.setDraft((now) => ({ ...now, wholeStyle: event.target.checked }))} label={d('scope.wholeStyle', { style: recall.style.code })} />
        <div className="fw-q-form-two">
          <Field label={d('scope.batches')} hint={recall.status === 'ACTIVE' ? d('scope.widenHint') : d('scope.codesHint')}>
            <Input value={batches} onChange={(event) => form.setDraft((now) => ({ ...now, batches: event.target.value }))} />
          </Field>
          <Field label={d('scope.serials')} hint={recall.status === 'ACTIVE' ? d('scope.widenHint') : d('scope.codesHint')}>
            <Input value={serials} onChange={(event) => form.setDraft((now) => ({ ...now, serials: event.target.value }))} />
          </Field>
        </div>
        <p className="fw-q-hint">{d('scope.alsoNamed', { workOrders: recall.workOrders.length, shipments: recall.shipments.length })}</p>
        <div>
          <Button size="sm" heldReason={saveHeld} onClick={form.save}>
            {recall.status === 'ACTIVE' ? d('scope.widen') : d('scope.save')}
          </Button>
        </div>
      </div>
    </div>
  )
}

function HoldsStep({ model, recall, actions, held }: { model: RecallPageModel; recall: RecallDetail; actions?: RecallPageActions; held: Held }) {
  const d = useT(NS)
  const h = recall.holdable
  return (
    <div className="fw-q-stack">
      <p className="fw-q-hint">{d('holds.sub')}</p>
      <KeyValue
        items={[
          { label: d('holds.workOrders'), value: String(h.workOrders) },
          { label: d('holds.serials'), value: String(h.serials) },
          { label: d('holds.shipments'), value: String(h.shipments) },
        ]}
        labelCase="sentence"
        columns={3}
      />
      {model.holdResult && (
        <Banner tone="success" title={d('holds.placed', { count: model.holdResult.placed.length, already: model.holdResult.alreadyHeld })} />
      )}
      {recall.holds.length > 0 ? (
        <SummaryTable
          label={d('holds.table')}
          columns={[d('holds.col.hold'), d('holds.col.what'), d('holds.col.count'), d('holds.col.status')]}
          rows={recall.holds.map((hold) => ({
            id: hold.id,
            cells: [<span key="n" className="fw-q-code">{hold.number ?? '—'}</span>, d(`holds.subject.${['WorkOrder', 'GarmentSerial', 'Shipment', 'Lot'].includes(hold.subjectType) ? hold.subjectType : 'OTHER'}`), hold.subjects, d(`holds.status.${hold.status === 'ACTIVE' || hold.status === 'RELEASED' ? hold.status : 'OTHER'}`)],
          }))}
          stackOnPhone
        />
      ) : (
        <p className="fw-q-hint">{d('holds.none')}</p>
      )}
      <div>
        <Button size="sm" heldReason={held('hold')} onClick={() => actions?.onDialog?.('hold')}>
          <Lock size={13} aria-hidden /> {d('holds.action')}
        </Button>
      </div>
    </div>
  )
}

function ReturnsStep({ recall, actions, held, busy }: { recall: RecallDetail; actions?: RecallPageActions; held: Held; busy: boolean }) {
  const d = useT(NS)
  const p = recall.progress
  if (recall.status === 'DRAFT') return <p className="fw-q-hint">{d('progress.afterStart')}</p>
  return (
    <div className="fw-q-stack">
      <div className="fw-rgd-progress">
        <ProgressBar ariaLabel={d('recalls.progressLabel', { number: recall.number })} value={percentBack(p)} showValue />
        <p className="fw-rgd-counts">{d('recalls.counts', { sent: p.unitsSent, returned: p.unitsReturned, repaired: p.unitsRepaired, destroyed: p.unitsDestroyed, out: p.unitsStillOut })}</p>
      </div>
      {recall.progressRows.length === 0 ? (
        <EmptyState title={d('progress.noRows')} description={d('progress.noRowsBody')} />
      ) : (
        <ProgressTable recall={recall} actions={actions} held={held} busy={busy} />
      )}
    </div>
  )
}

/** The progress per customer and shipment: returned, remedied (repaired), disposed (destroyed) typed per row, saved per row. */
function ProgressTable({ recall, actions, held, busy }: { recall: RecallDetail; actions?: RecallPageActions; held: Held; busy: boolean }) {
  const d = useT(NS)
  const s = useScopedT(NS)
  const read = Object.fromEntries(recall.progressRows.flatMap((row) => Object.entries(progressFormOf(row)).map(([field, count]) => [`${row.id}|${field}`, count])))
  /** Whose Save is pressed: each customer's row is saved alone, the counts typed in the others wait. */
  const pressed = useRef<{ readonly row: ProgressRow; readonly counts: { unitsReturned: number; unitsRepaired: number; unitsDestroyed: number } } | null>(null)
  const table = useTypedForm<Record<string, string>>({
    read,
    of: recall.id,
    named: (key, says) => {
      const [id, field] = key.split('|')
      return [`${recall.progressRows.find((row) => row.id === id)?.party.name ?? ''} ${d(`progress.${field}`)}`, says[key]]
    },
    onSave: () => {
      if (pressed.current) actions?.onProgress?.(pressed.current.row, pressed.current.counts)
    },
  })
  const typed = table.draft ?? read
  const rows = recall.progressRows.map((row) => {
    const start = progressFormOf(row)
    const form: ProgressForm = { returned: typed[`${row.id}|returned`] ?? start.returned, repaired: typed[`${row.id}|repaired`] ?? start.repaired, destroyed: typed[`${row.id}|destroyed`] ?? start.destroyed }
    const result = progressCounts(form, row.unitsSent)
    const changed = form.returned !== String(row.unitsReturned) || form.repaired !== String(row.unitsRepaired) || form.destroyed !== String(row.unitsDestroyed)
    const rowHeld = held('progress') ?? ('problem' in result ? s(result.problem) : !changed ? d('progress.nothingChanged') : busy ? d('dialog.saving') : null)
    const input = (field: keyof ProgressForm, label: string): ReactNode => (
      <Input
        key={field}
        size="sm"
        inputMode="numeric"
        className="fw-rgd-num"
        value={form[field]}
        aria-label={`${label} · ${row.party.name}${row.shipment ? ` · ${row.shipment.number}` : ''}`}
        onChange={(event) => table.setDraft((now) => ({ ...now, [`${row.id}|${field}`]: event.target.value }))}
        disabled={recall.status !== 'ACTIVE'}
      />
    )
    return {
      id: row.id,
      cells: [
        <span key="p" className="fw-q-cell">
          <span>{row.party.name}</span>
          <span className="fw-q-hint">{row.shipment ? row.shipment.number : d('progress.wholeCustomer')}</span>
        </span>,
        row.unitsSent,
        input('returned', d('progress.returned')),
        input('repaired', d('progress.repaired')),
        input('destroyed', d('progress.destroyed')),
        'stillOut' in result ? result.stillOut : row.unitsStillOut,
        <Button key="b" size="sm" heldReason={rowHeld} onClick={() => {
            if (!('counts' in result)) return
            pressed.current = { row, counts: result.counts }
            table.saveOnly((key) => key.startsWith(`${row.id}|`))
          }}>
          {d('progress.save')}
        </Button>,
      ] as ReactNode[],
    }
  })
  return (
    <SummaryTable
      label={d('progress.table')}
      columns={[d('progress.customer'), d('progress.sent'), d('progress.returned'), d('progress.repaired'), d('progress.destroyed'), d('progress.stillOut'), d('col.actions')]}
      rows={rows}
      align={[undefined, 'right', 'right', 'right', 'right', 'right', 'right']}
      widths={['24%', '10%', '13%', '13%', '13%', '10%', '17%']}
      density="roomy"
      stackOnPhone
    />
  )
}

const NOTICE_WORDS: Readonly<Record<keyof PublicWords, string>> = { title: 'public.title', problem: 'public.wrong', action: 'public.action', contact: 'public.contact' }
/** The public notice one field beside the other ("it|title"), and back. */
const flatNotice = (words: Readonly<Record<string, PublicWords>>): Record<string, string> => Object.fromEntries(Object.entries(words).flatMap(([code, notice]) => Object.entries(notice).map(([field, text]) => [`${code}|${field}`, text])))
function noticeOf(flat: Readonly<Record<string, string>>): Record<string, PublicWords> {
  const words: Record<string, PublicWords> = {}
  for (const [key, text] of Object.entries(flat)) {
    const [code = '', field = ''] = key.split('|')
    words[code] = { ...(words[code] ?? blankWords()), [field]: text }
  }
  return words
}

function PublicStep({ model, recall, actions, held }: { model: RecallPageModel; recall: RecallDetail; actions?: RecallPageActions; held: Held }) {
  const d = useT(NS)
  const s = useScopedT(NS)
  const locale = useLocale()
  const published = !!recall.notice.publishedAt
  const read = useMemo(() => flatNotice(recall.publicNotice ?? {}), [recall.publicNotice])
  // Field by field: these are words the public reads. A telephone number somebody else corrected is never written back with an old one unseen.
  const form = useTypedForm<Record<string, string>>({
    read,
    of: recall.id,
    named: (key, says) => {
      const [code = '', field = 'title'] = key.split('|')
      return [`${d(NOTICE_WORDS[field as keyof PublicWords])} (${code.toUpperCase()})`, says[key]]
    },
    onSave: (typed) => actions?.onPublicWords?.(noticeOf(typed)),
  })
  const words = useMemo(() => noticeOf(form.draft ?? read), [form.draft, read])
  const setWords = (next: (words: Record<string, PublicWords>) => Record<string, PublicWords>) => form.setDraft((now) => flatNotice(next(noticeOf(now))))
  const [newLanguage, setNewLanguage] = useState('')
  const languages = Object.keys(words)
  const [language, setLanguage] = useState<string | null>(() => pickLanguage(languages, readerChain(locale)))
  const shown = language && languages.includes(language) ? language : pickLanguage(languages, readerChain(locale))
  const changed = publicNoticeChanged(recall.publicNotice, words)
  const problems = publicNoticeProblems(words)
  const frozen = published && !!shown && !!recall.publicNotice?.[shown]
  const editHeld = held('scope') ?? (!changed ? d('public.nothingChanged') : problems[0] ? s(problems[0]) : null)
  const publishHeld = held('publish') ?? (changed ? d('public.saveFirst') : problems[0] ? s(problems[0]) : null)
  const set = (field: keyof PublicWords, value: string) => shown && setWords((current) => ({ ...current, [shown]: { ...(current[shown] ?? blankWords()), [field]: value } }))
  const text = shown ? (words[shown] ?? blankWords()) : null
  return (
    <div className="fw-q-stack">
      <Law law={recall.law.publicNotice} plain={d('law.publicNotice')} />
      <p className="fw-q-hint">{d('public.sub')}</p>
      {published ? (
        <Banner tone={recall.notice.live ? 'danger' : 'neutral'} title={recall.notice.live ? d('public.live', { date: formatDate(recall.notice.publishedAt!, { locale }) }) : d('public.down', { date: recall.notice.withdrawnAt ? formatDate(recall.notice.withdrawnAt, { locale }) : '—' })}>
          {recall.notice.publishedBy ? d('public.by', { name: recall.notice.publishedBy.name }) : null}
        </Banner>
      ) : null}
      <div className="fw-q-cell-row">
        {languages.length > 0 && <SegmentedControl ariaLabel={d('public.language')} size="sm" options={languages.map((code) => ({ value: code, label: code.toUpperCase() }))} value={shown ?? ''} onChange={setLanguage} />}
        <Input size="sm" value={newLanguage} onChange={(event) => setNewLanguage(event.target.value.toLowerCase())} maxLength={3} aria-label={d('notice.addLanguage')} placeholder={d('notice.addLanguagePlaceholder')} />
        <Button
          size="sm"
          heldReason={held('scope') ?? (!/^[a-z]{2,3}$/.test(newLanguage) ? d('notice.languageCode') : words[newLanguage] ? d('notice.languageThere') : null)}
          onClick={() => {
            setWords((current) => ({ ...current, [newLanguage]: blankWords() }))
            setLanguage(newLanguage)
            setNewLanguage('')
          }}
        >
          {d('notice.addLanguage')}
        </Button>
        {!published && shown && languages.length > 1 && (
          <Button
            size="sm"
            variant="quiet"
            onClick={() =>
              setWords((current) => {
                const next = { ...current }
                delete next[shown]
                return next
              })
            }
          >
            <X size={13} aria-hidden /> {d('notice.removeLanguage', { language: shown.toUpperCase() })}
          </Button>
        )}
      </div>
      {text && shown ? (
        <div className="fw-rgd-form">
          {frozen && <p className="fw-q-hint">{d('public.frozen')}</p>}
          <Field label={d('public.title')} required>
            <Input value={text.title} onChange={(event) => set('title', event.target.value)} maxLength={200} disabled={frozen} />
          </Field>
          <div className="fw-q-form-two">
            <Field label={d('public.wrong')} required hint={d('public.problemHint')}>
              <Textarea value={text.problem} onChange={(event) => set('problem', event.target.value)} rows={4} limit={2000} disabled={frozen} />
            </Field>
            <Field label={d('public.action')} required hint={d('public.actionHint')}>
              <Textarea value={text.action} onChange={(event) => set('action', event.target.value)} rows={4} limit={2000} disabled={frozen} />
            </Field>
          </div>
          <Field label={d('public.contact')} required hint={d('public.contactHint')}>
            <Textarea value={text.contact} onChange={(event) => set('contact', event.target.value)} rows={2} limit={1000} disabled={frozen} />
          </Field>
        </div>
      ) : (
        <p className="fw-q-hint">{d('public.none')}</p>
      )}
      <div className="fw-q-cell-row">
        <Button size="sm" heldReason={editHeld ?? (model.busy ? d('dialog.saving') : null)} onClick={form.save}>
          {published ? d('public.addLanguages') : d('public.save')}
        </Button>
        {!published && (
          <Button size="sm" variant="danger" heldReason={publishHeld ?? (model.busy ? d('dialog.saving') : null)} onClick={() => actions?.onPublish?.(null)}>
            <Megaphone size={13} aria-hidden /> {d('public.publish')}
          </Button>
        )}
        {published && recall.notice.live && (
          <Button size="sm" heldReason={held('withdrawNotice')} onClick={() => actions?.onDialog?.('withdrawNotice')}>
            {d('public.withdraw')}
          </Button>
        )}
      </div>
    </div>
  )
}

function ReviewStep({ model, recall, actions, held, primary }: { model: RecallPageModel; recall: RecallDetail; actions?: RecallPageActions; held: Held; primary: ReactNode }) {
  const d = useT(NS)
  const locale = useLocale()
  const c = recall.trace.counts
  const cancelHeld = held('cancel')
  return (
    <div className="fw-q-stack">
      <KeyValue
        items={[
          { label: d('review.kind'), value: d(`recallKind.${recall.kind}`) },
          // owr-b-22b (B3; brief owr-b-22): the style's name and the day it started left the band — the recall's facts say them.
          { label: d('tree.style'), value: `${recall.style.code} · ${recall.style.name}` },
          { label: d('review.started'), value: recall.startedAt ? formatDate(recall.startedAt, { locale }) : d('recalls.notStarted') },
          { label: d('review.scope'), value: recall.scope.wholeStyle ? d('recalls.scopeStyle', { style: recall.style.code }) : d('recalls.scopeParts', { batches: recall.scope.batchNumbers.length, serials: recall.scope.serialCount, workOrders: recall.scope.workOrderCount, shipments: recall.scope.shipmentCount }) },
          { label: d('review.garments'), value: d('tree.garments', { count: c.concerned }) },
          { label: d('review.shipped'), value: d('review.shippedValue', { count: c.shipped, customers: c.customers }) },
          { label: d('review.holds'), value: recall.holds.length > 0 ? d('review.holdsValue', { count: recall.holds.length }) : d('holds.none') },
          { label: d('review.told'), value: d('told.count', { told: recall.distributors.told, of: recall.distributors.of }) },
          { label: d('review.notice'), value: recall.notice.live ? d('review.noticeLive') : recall.notice.publishedAt ? d('review.noticeDown') : d('review.noticeNot') },
        ]}
        labelCase="sentence"
        columns={2}
      />
      <Law law={recall.law.correctiveAction} plain={d('law.correctiveAction')} />
      {recall.status === 'DRAFT' && <p className="fw-q-hint">{d('review.startSays', { count: c.concerned })}</p>}
      <div className="fw-q-cell-row">
        {primary}
        {recall.status === 'DRAFT' && (
          <Button size="sm" variant="quiet" heldReason={cancelHeld ?? (model.busy ? d('dialog.saving') : null)} onClick={() => actions?.onDialog?.('cancel')}>
            {d('review.cancel')}
          </Button>
        )}
      </div>
    </div>
  )
}

function RecallDialogs({ model, recall, actions, held }: { model: RecallPageModel; recall: RecallDetail; actions?: RecallPageActions; held: Held }) {
  const d = useT(NS)
  const locale = useLocale()
  const of = [model.dialog, model.reasons]
  const [text, setText] = useStateOf(of, '')
  const [reason, setReason] = useStateOf<string>(of, model.reasons?.value?.[0]?.code ?? '')
  const close = () => actions?.onDialog?.(null)
  const reasons = model.reasons?.value ?? []
  if (model.dialog === 'hold')
    return (
      <DepthDialog
        open
        title={d('holds.dialogTitle', { number: recall.number })}
        sub={d('holds.dialogSub', { workOrders: recall.holdable.workOrders, serials: recall.holdable.serials, shipments: recall.holdable.shipments })}
        confirm={d('holds.confirm')}
        held={held('hold') ?? (!reason ? d('holds.needsReason') : null)}
        busy={model.busy}
        problem={model.problem}
        onConfirm={() => actions?.onHold?.({ reasonCode: reason, reasonNote: text.trim() })}
        onClose={close}
      >
        <Field label={d('holds.reason')} required hint={model.reasons?.problem ? d('holds.reasonsFailed') : undefined}>
          <Select value={reason} onChange={(event) => setReason(event.target.value)}>
            <option value="">{d('holds.chooseReason')}</option>
            {reasons.map((item) => (
              <option key={item.id} value={item.code}>
                {locale === 'it' ? item.labelIt : item.labelEn}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={d('holds.note')}>
          <Textarea value={text} onChange={(event) => setText(event.target.value)} rows={2} limit={500} />
        </Field>
      </DepthDialog>
    )
  if (model.dialog === 'close')
    return (
      <DepthDialog
        open
        title={d('builder.closeTitle', { number: recall.number })}
        sub={d('builder.closeSub', { count: recall.progress.unitsStillOut })}
        confirm={d('builder.closeConfirm')}
        held={held('close') ?? (!text.trim() ? d('builder.needsCloseNote') : null)}
        busy={model.busy}
        problem={model.problem}
        onConfirm={() => actions?.onClose?.(text.trim())}
        onClose={close}
      >
        {recall.progress.unitsStillOut > 0 && <Banner tone="warning" title={d('builder.stillOut', { count: recall.progress.unitsStillOut })} />}
        <Field label={d('builder.closeNote')} required hint={d('builder.closeNoteHint')}>
          <Textarea value={text} onChange={(event) => setText(event.target.value)} rows={3} limit={2000} />
        </Field>
      </DepthDialog>
    )
  if (model.dialog === 'cancel')
    return (
      <DepthDialog
        open
        tone="danger"
        title={d('builder.cancelTitle', { number: recall.number })}
        sub={d('builder.cancelSub')}
        confirm={d('builder.cancelConfirm')}
        held={held('cancel') ?? (!text.trim() ? d('dialog.needsReason') : null)}
        busy={model.busy}
        problem={model.problem}
        onConfirm={() => actions?.onCancel?.(text.trim())}
        onClose={close}
      >
        <Field label={d('dialog.reason')} required>
          <Textarea value={text} onChange={(event) => setText(event.target.value)} rows={2} limit={500} />
        </Field>
      </DepthDialog>
    )
  if (model.dialog === 'withdrawNotice')
    return (
      <DepthDialog open title={d('public.withdrawTitle')} sub={d('public.withdrawSub')} confirm={d('public.withdraw')} held={held('withdrawNotice')} busy={model.busy} problem={model.problem} onConfirm={() => actions?.onWithdrawNotice?.()} onClose={close} />
    )
  return null
}

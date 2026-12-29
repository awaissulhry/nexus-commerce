'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Banner, SummaryTable } from '@nexus/ui/components'
import { Pill, Tag } from '@nexus/ui/primitives'
import { formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { dash, Facts, Section } from '../../../_shared/parts'
// owr-b-6b (D12, pattern M): on the SHARED record frame — its design band in the shell's band row (no head of its own in the body).
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip'
import { RecordTabs } from '../../../../_shared/record-frame/pattern-m' // owr-b-19 (19.1): the ONE pattern-M parts
import type { StepUpState } from '../../../_shared/hooks'
import type { Inline } from '../../depth/api'
import { labelIn, otherStatusOf, type DepthCan } from '../../depth/model'
import { DepthMessages, DepthStepUp, useDepthT } from '../../depth/parts'
import type { AmendmentsState } from '../../depth/use-amendments'
import { AmendmentsSection, type AmendmentsActions } from '../../depth/view/AmendmentsSection'

export const INLINE_TABS = ['check', 'decision'] as const
export type InlineTab = (typeof INLINE_TABS)[number]

/** SCR-076-inline — an in-process check's record (B-W2b-99; the list's in-line rows open it). */
export interface InlineRecordModel {
  readonly prefix: string
  readonly tab: InlineTab
  readonly read: Inline
  readonly depth: DepthCan
  readonly workOrdersView: boolean
  readonly amendments: AmendmentsState
}

export interface InlineRecordActions extends AmendmentsActions {
  onStepUpSubmit?: (code: string) => void
  onStepUpCancel?: () => void
}

const OUTCOME_TONE = { PASS: 'success', FAIL: 'danger', NOT_APPLICABLE: 'neutral' } as const

/**
 * An in-process check (design quality.inspections "In-line (W2b)"; B-W2b-99, recorded on the line tablet SCR-176): what was
 * checked — first piece, cutting, roving or end of line — on which work order, bundle, operation and line; pieces looked at,
 * defective pieces, defects and the DHU; a first piece holding the run; the plan's checks with each answer; who checked in
 * words (a worker named only behind the site's legal gate, never the operator in a list); the signature; the Amendments
 * once decided. Read here: the line answers it. owr-b-6b (D12): the DESIGN band of the shared record frame (prototype ui.js:164-168
 * bandHTML): ‹ Inspections · what was checked ("First piece", "Cutting", …) · where, in plain words · ONE pill · at most 2 flags
 * (owr-b-22b: amended, holds the run) · no main · ⋯ the shell's Print and the Keyboard line.
 */
export function InlineRecordView({ model, actions, stepUp, alone }: { model: InlineRecordModel; actions?: InlineRecordActions; stepUp?: StepUpState; /** Their own correction that nobody else could sign: what they may do about it (lib/alone). */ alone?: ReactNode }) {
  return (
    <DepthMessages>
      <Record model={model} actions={actions} stepUp={stepUp} alone={alone} />
    </DepthMessages>
  )
}

function Record({ model, actions, stepUp, alone }: { model: InlineRecordModel; actions?: InlineRecordActions; stepUp?: StepUpState; alone?: ReactNode }) {
  const td = useDepthT()
  const t = useT('quality')
  const locale = useLocale()
  const check = model.read
  const base = `${model.prefix}/quality/inspections/inline/${encodeURIComponent(check.id)}`
  const status = otherStatusOf({ key: '', kind: 'INLINE', id: check.id, createdAt: check.createdAt, row: check })
  const amended = model.amendments.read?.value?.record.amended ?? false
  const where = check.workOrder?.number ?? check.line?.code ?? ''
  const inspector = check.inspector.workerHidden ? td('inline.inspectorHidden') : check.inspector.name ?? td(check.inspector.kind === 'FLOOR' ? 'who.bench' : 'who.office')
  const when = (iso: string | null) => (iso ? formatDateTime(iso, { locale }) : null)
  // owr-b-6b (R2): the title is what was checked; where (the work order, else the line) is its plain words after it.
  const title = td(`new.inline.kind.${check.kind}`)
  return (
    <RecordFrame
      recordType="InProcessCheck"
      personId={null}
      thread={null}
      threadLabel={where ? `${title} · ${where}` : title}
      band={{
        back: <Link href={`${model.prefix}/quality/inspections?kind=inline`}>{t('record.back')}</Link>,
        title,
        ref: where || undefined,
        status: (
          <Pill tone={status.tone} dot className={chipClassOf(status.tone)}>
            {td(status.key)}
          </Pill>
        ),
        // owr-b-6b (R3, R4) → owr-b-22b (B2/B3; brief owr-b-22, the work order model): ONE pill and at most 2 STATE flags, each only
        // while it is true, outlined in its own tone — Amended (the version word) and Holds the run (it blocks the line). The line, the
        // operation and the bundle left the band: "What was checked" says them (the operation and the bundle added there).
        meta: (
          <>
            {amended && (
              <Tag tone="info" className={chipClassOf('info')}>
                {td('status.AMENDED')}
              </Tag>
            )}
            {check.holdsRun && (
              <Tag tone="warning" className={chipClassOf('warning')}>
                {td('inline.holdsRun')}
              </Tag>
            )}
          </>
        ),
        moreLabel: t('record.more'),
        design: true, // owr-b-6b (D12)
      }}
    >
      <RecordTabs ns="quality" tabs={INLINE_TABS.map((tab) => ({ id: tab, label: td(`inline.tab.${tab}`) }))} active={model.tab} tabHref={(tab) => `${base}?tab=${tab}`} />
      {check.status === 'OPEN' && <Banner tone="info" title={td(check.kind === 'FIRST_PIECE' ? 'inline.openFirstPiece' : 'inline.openOnLine')} />}
      {model.tab === 'check' ? (
        <div className="fw-q-stack">
          <div className="fw-qd-two">
            <Section id="facts" title={td('inline.facts')}>
              <Facts
                items={[
                  { label: td('inline.kind'), value: td(`new.inline.kind.${check.kind}`) },
                  { label: td('subject.label'), value: check.workOrder ? model.workOrdersView ? <Link className="fw-q-link" href={`${model.prefix}/production/work-orders/${encodeURIComponent(check.workOrder.id)}`}>{check.workOrder.number}</Link> : check.workOrder.number : '—' },
                  { label: td('inline.line'), value: check.line ? `${check.line.code} · ${check.line.name}` : '—' },
                  // owr-b-22b (B3): the operation and the bundle left the band — said here, where the line is.
                  ...(check.operation ? [{ label: t('evidence.operation'), value: `${check.operation.seq} · ${check.operation.name}` }] : []),
                  ...(check.bundle ? [{ label: td('new.inline.bundle'), value: check.bundle.code }] : []),
                  { label: td('inline.pieces'), value: check.pieces },
                  { label: td('inline.defective'), value: check.defectivePieces },
                  { label: td('inline.defects'), value: check.defects },
                  { label: td('inline.dhuLabel'), value: check.dhu ? td('inline.dhu', { dhu: check.dhu }) : '—' },
                  { label: td('inline.defect'), value: check.defect ? `${check.defect.code} · ${labelIn(check.defect, locale)}` : '—' },
                  ...(check.suggested ? [{ label: td('inline.suggested'), value: td(`outcome.${check.suggested}`) }] : []),
                ]}
              />
            </Section>
            <Section id="plan" title={td('plan.label')}>
              <Facts
                items={[
                  { label: td('plan.label'), value: check.plan ? <Link className="fw-q-link" href={`${model.prefix}/quality/plans/${encodeURIComponent(check.plan.planId)}`}>{td('plan.version', { code: check.plan.code, number: check.plan.number })}</Link> : td('plan.none') },
                  { label: td('col.sample'), value: check.sample ? td('inline.sample', { profile: check.sample.profileCode, letter: check.sample.codeLetter ?? '—', sample: check.sample.sampleSize ?? '—' }) : '—' },
                  { label: td('inline.inspector'), value: inspector },
                  { label: td('inline.operator'), value: check.operator ? check.operator.name : check.operatorHidden ? td('inline.operatorHidden') : '—' },
                ]}
              />
            </Section>
          </div>
          <Section id="checks" title={td('inline.checks')}>
            {check.checks.length === 0 ? (
              <p className="fw-q-hint">{td('inline.noChecks')}</p>
            ) : (
              <SummaryTable
                label={td('inline.checks')}
                columns={[td('inline.col.check'), td('inline.col.class'), td('inline.col.answers')]}
                rows={check.checks.map((entry) => {
                  const answers = check.results.filter((result) => result.code === entry.code)
                  return {
                    id: entry.id,
                    cells: [
                      <span key="c" className="fw-q-cell">
                        <span>{labelIn(entry, locale)}</span>
                        <span className="fw-q-hint">
                          {entry.code}
                          {entry.mandatory ? ` · ${td('checks.mandatory')}` : ''}
                        </span>
                      </span>,
                      entry.checkClass ? td(`class.${entry.checkClass}`) : '—',
                      answers.length === 0 ? (
                        <span key="a" className="fw-q-hint">
                          {td('checks.answer.none')}
                        </span>
                      ) : (
                        <span key="a" className="fw-q-cell-row">
                          {answers.map((result) => (
                            <Tag key={result.id} tone={OUTCOME_TONE[result.outcome]}>
                              {td('inline.answer', { unit: result.sampleIndex, answer: td(`checks.answer.${result.outcome}`) })}
                              {result.value ? ` · ${result.value}` : ''}
                            </Tag>
                          ))}
                        </span>
                      ),
                    ],
                  }
                })}
                stackOnPhone
              />
            )}
          </Section>
        </div>
      ) : (
        <div className="fw-q-stack">
          <Section id="decision" title={td('inline.decisionHeading')}>
            {check.status === 'OPEN' ? (
              <p className="fw-q-hint">{td('inline.notDecided')}</p>
            ) : check.status === 'CANCELLED' ? (
              <p className="fw-q-hint">{td('incoming.cancelled', { reason: check.cancelReason ?? '—' })}</p>
            ) : (
              <Facts
                items={[
                  { label: td('inline.outcome'), value: td(status.key) },
                  { label: td('incoming.signedAt'), value: dash(when(check.decidedAt)) },
                  { label: td('incoming.signature'), value: <span className="fw-q-code">{check.signatureSha256 ? `${check.signatureSha256.slice(0, 16)}…` : td('inline.noSignature')}</span> },
                  { label: td('inline.note'), value: dash(check.note) },
                ]}
              />
            )}
          </Section>
          {check.status === 'DECIDED' ? (
            <AmendmentsSection state={model.amendments} can={model.depth} actions={actions} alone={alone} />
          ) : (
            <Section id="amendments" title={td('amend.heading')}>
              <p className="fw-q-hint">{td('amend.notSigned')}</p>
            </Section>
          )}
        </div>
      )}
      {stepUp && <DepthStepUp state={stepUp} onSubmit={(code) => actions?.onStepUpSubmit?.(code)} onCancel={() => actions?.onStepUpCancel?.()} />}
    </RecordFrame>
  )
}

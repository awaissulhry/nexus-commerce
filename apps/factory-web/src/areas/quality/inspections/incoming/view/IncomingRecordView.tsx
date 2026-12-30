'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Hand } from 'lucide-react'
import { Banner, SummaryTable } from '@nexus/ui/components'
import { Button, Pill, Tag } from '@nexus/ui/primitives'
import { formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { AqlSummary } from '../../../_shared/aql/AqlSummary'
import type { Notice, QualityCan } from '../../../_shared/model'
import { dash, Facts, NoticeBanner, Section } from '../../../_shared/parts'
// owr-b-6b (D12, pattern M): on the SHARED record frame — its design band in the shell's band row (no head of its own in the body).
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip'
import { RecordTabs } from '../../../../_shared/record-frame/pattern-m' // owr-b-19 (19.1): the ONE pattern-M parts
import type { StepUpState } from '../../../_shared/hooks'
import type { Incoming } from '../../depth/api'
import { decisionWords, labelIn, quantityWords, type DepthCan } from '../../depth/model'
import { ClassTag, DepthMessages, DepthStepUp, useDepthT, useSay } from '../../depth/parts'
import type { AmendmentsState } from '../../depth/use-amendments'
import { AmendmentsSection, type AmendmentsActions } from '../../depth/view/AmendmentsSection'
import { AqlResultTable } from '../../depth/view/AqlTab'

export const INCOMING_TABS = ['units', 'decision'] as const
export type IncomingTab = (typeof INCOMING_TABS)[number]

/** SCR-076-incoming — the incoming inspection record's view model (B-W2b-98's record; the list's incoming rows open it). */
export interface IncomingRecordModel {
  readonly prefix: string
  readonly tab: IncomingTab
  readonly read: Incoming
  readonly can: QualityCan
  readonly depth: DepthCan
  readonly amendments: AmendmentsState
  readonly notice?: Notice | null
}

export interface IncomingRecordActions extends AmendmentsActions {
  onPlaceHold?: () => void
  onDismissNotice?: () => void
  onStepUpSubmit?: (code: string) => void
  onStepUpCancel?: () => void
}

const DECISION_TONE = { ACCEPTED: 'success', REJECTED: 'danger', TO_SORT: 'warning' } as const
const AREA_TONE = { WITHIN: 'success', SHORT: 'danger', OVER: 'info' } as const

/**
 * An incoming inspection (design quality.inspections: one list with Incoming, In-line, Final; B-W2b-98, B-W2b-111): the lot,
 * its material and supplier, the plan version, the sample (ISO 2859-1 from the profile, drawn by AqlSummary) with the result
 * per class; hide by hide — area measured against the tannery's, shade group, grade, the worst defect, the decision — and the
 * lot's area check; the plan's checks; Decision & signature — computed result, the split (accepted · rejected · to sort), the
 * next step in words (the lot moves only by the lab's release, never by this decision), Place hold on the rejected and to-sort
 * hides, the signature — and the Amendments after signing. Recorded on the floor's Incoming inspection; read here. owr-b-6b (D12): the
 * DESIGN band of the shared record frame (prototype ui.js:164-168 bandHTML): ‹ Inspections · "Incoming inspection <number>" · ONE pill
 * · at most 2 flags (owr-b-22b: amended) · no main (Place hold stays in the body) · ⋯
 * the shell's Print and the Keyboard line.
 */
export function IncomingRecordView({ model, actions, stepUp, alone }: { model: IncomingRecordModel; actions?: IncomingRecordActions; stepUp?: StepUpState; /** Their own correction that nobody else could sign: what they may do about it (lib/alone). */ alone?: ReactNode }) {
  return (
    <DepthMessages>
      <Record model={model} actions={actions} stepUp={stepUp} alone={alone} />
    </DepthMessages>
  )
}

function Record({ model, actions, stepUp, alone }: { model: IncomingRecordModel; actions?: IncomingRecordActions; stepUp?: StepUpState; alone?: ReactNode }) {
  const td = useDepthT()
  const t = useT('quality')
  const say = useSay()
  const locale = useLocale()
  const { read } = model
  const inspection = read.inspection
  const base = `${model.prefix}/quality/inspections/incoming/${encodeURIComponent(inspection.id)}`
  const status = inspection.status === 'OPEN' ? { key: 'status.OPEN', tone: 'info' as const } : inspection.status === 'CANCELLED' ? { key: 'status.CANCELLED', tone: 'neutral' as const } : inspection.computedResult === 'FAIL' ? { key: 'status.DECIDED_FAIL', tone: 'danger' as const } : { key: 'status.DECIDED_PASS', tone: 'success' as const }
  const amended = model.amendments.read?.value?.record.amended ?? false
  const holdHides = read.next?.holdPrefill?.subjectIds.length ?? 0
  // B-W2b-GF5 (G367): what it did not accept is held at the decision; the button holds what is not held yet.
  const heldAtDecision = read.next?.held.holds ?? []
  const holdHeld = !model.can.holdsPlace ? t('held.noHoldPlace') : holdHides === 0 ? td(heldAtDecision.length > 0 ? 'incoming.held.allHeld' : 'incoming.held.noHides') : null
  const when = (iso: string | null) => (iso ? formatDateTime(iso, { locale }) : null)
  const inspector = read.inspector.hidden ? td('incoming.inspectorHidden') : read.inspector.name ?? td(read.inspector.kind === 'FLOOR' ? 'who.bench' : read.inspector.kind === 'OFFICE' ? 'who.office' : 'who.nobody')
  const title = td('incoming.title', { number: inspection.number })
  return (
    <RecordFrame
      recordType="IncomingInspection"
      personId={null}
      thread={null}
      threadLabel={title}
      band={{
        back: <Link href={`${model.prefix}/quality/inspections?kind=incoming`}>{t('record.back')}</Link>,
        title,
        status: (
          <Pill tone={status.tone} dot className={chipClassOf(status.tone)}>
            {td(status.key)}
          </Pill>
        ),
        // owr-b-6b (R3, R4) → owr-b-22b (B2/B3; brief owr-b-22, the work order model): ONE pill and at most 2 STATE flags, each only
        // while it is true — Amended (the version word, as the list row's status cell). The plan version, the lot, the material, the
        // supplier and the workshop left the band: "What is inspected" says them (the workshop added there).
        meta: amended ? (
          <Tag tone="info" className={chipClassOf('info')}>
            {td('status.AMENDED')}
          </Tag>
        ) : undefined,
        moreLabel: t('record.more'),
        design: true, // owr-b-6b (D12)
      }}
    >
      <RecordTabs ns="quality" tabs={INCOMING_TABS.map((tab) => ({ id: tab, label: td(`incoming.tab.${tab}`) }))} active={model.tab} tabHref={(tab) => `${base}?tab=${tab}`} />
      <NoticeBanner notice={model.notice} onDismiss={actions?.onDismissNotice} />
      {inspection.status === 'OPEN' && <Banner tone="info" title={td('incoming.openOnFloor')} />}
      {model.tab === 'units' ? (
        <div className="fw-q-stack">
          <div className="fw-qd-two">
            <Section id="facts" title={td('incoming.facts')}>
              <Facts
                items={[
                  { label: td('incoming.lot'), value: read.lot ? <Link className="fw-q-link" href={`${model.prefix}/warehouse/lots/${encodeURIComponent(read.lot.id)}`}>{read.lot.code}</Link> : '—' },
                  { label: td('incoming.material'), value: read.lot ? `${read.lot.item.code} · ${read.lot.item.name}` : '—' },
                  { label: td('col.supplier'), value: dash(read.lot?.supplier?.name ?? null) },
                  { label: td('plan.label'), value: read.plan ? <Link className="fw-q-link" href={`${model.prefix}/quality/plans/${encodeURIComponent(read.plan.planId)}`}>{td('plan.version', { code: read.plan.code, number: read.plan.number })}</Link> : '—' },
                  // owr-b-22b (B3): the workshop it came back from left the band — said here (the list's Subject column words).
                  ...(read.receipt ? [{ label: td('col.subject'), value: td('incoming.workshopOf', { workOrder: read.receipt.workOrder.number, workshop: read.receipt.workshop?.name ?? '—' }) }] : []),
                  { label: td('col.lot'), value: say(quantityWords(inspection.lotSize, inspection.uom)) },
                  { label: td('col.sample'), value: td('sample.nOf', { done: read.progress.done, sample: read.progress.sampleSize }) },
                  { label: td('incoming.inspector'), value: inspector },
                  { label: td('incoming.due'), value: dash(when(inspection.dueAt)) },
                ]}
              />
            </Section>
            <Section id="sample" title={td('aql.heading')} sub={td(`incoming.method.${read.sampling.method}`)}>
              {read.sampling.plan ? <AqlSummary plan={read.sampling.plan} source={read.sampling.profile ? td('aql.profile.named', { code: read.sampling.profile.code, name: read.sampling.profile.name }) : undefined} title={td('aql.derivation')} headingLevel={4} compact /> : <p className="fw-q-hint">{td(`incoming.method.${read.sampling.method}`)}</p>}
              <AqlResultTable result={read.result} />
            </Section>
          </div>
          {inspection.byHide && (
            <Section id="hides" title={td('incoming.hides')} sub={td('incoming.hidesSub', { done: read.progress.done, sample: read.progress.sampleSize, accepted: read.progress.accepted, rejected: read.progress.rejected, toSort: read.progress.toSort })}>
              {read.hides.length === 0 ? (
                <p className="fw-q-hint">{td('incoming.noHides')}</p>
              ) : (
                <SummaryTable
                  label={td('incoming.hides')}
                  columns={[td('incoming.col.hide'), td('incoming.col.area'), td('incoming.col.check'), td('incoming.col.shade'), td('incoming.col.grade'), td('incoming.col.worst'), td('incoming.col.decision')]}
                  rows={read.hides.map((hide) => ({
                    id: hide.id,
                    cells: [
                      <span key="h" className="fw-q-code">
                        {hide.code}
                      </span>,
                      <span key="a" className="fw-q-cell">
                        {/* owr-gh-s2-nl-quality (V08-P08): the area in its unit's words ("52.4 ft²", as the NCR list), never "52.4 FT2". */}
                        <span>{say(quantityWords(hide.measuredArea, hide.areaUom))}</span>
                        <span className="fw-q-hint">{hide.measured ? td('incoming.measuredHere') : td('incoming.received')}</span>
                      </span>,
                      hide.areaCheck ? (
                        <Tag key="c" tone={AREA_TONE[hide.areaCheck.outcome]}>
                          {td(`incoming.areaCheck.${hide.areaCheck.outcome}`, { percent: Number(hide.areaCheck.differencePercent) })}
                        </Tag>
                      ) : (
                        '—'
                      ),
                      hide.shadeGroup ? `${hide.shadeGroup.label}${hide.shadeGroup.outOfShade ? ` · ${td('incoming.outOfShade')}` : ''}` : '—',
                      hide.grade?.code ?? '—',
                      hide.worstClass ? <ClassTag key="w" klass={hide.worstClass} /> : <span key="w" className="fw-q-hint">{td('incoming.noDefect')}</span>,
                      hide.decision ? (
                        <Tag key="d" tone={DECISION_TONE[hide.decision]}>
                          {td(`incoming.decision.${hide.decision}`)}
                        </Tag>
                      ) : (
                        '—'
                      ),
                    ],
                  }))}
                  stackOnPhone
                />
              )}
              {read.areaCheck?.outcome && (
                <p className="fw-q-hint">
                  {td(`incoming.lotArea.${read.areaCheck.outcome}`, { percent: Number(read.areaCheck.differencePercent ?? 0), tolerance: Number(read.areaCheck.tolerancePercent), hides: read.areaCheck.hides })}
                  {read.areaCheck.opensClaim ? ` ${td('incoming.claim')}` : ''}
                </p>
              )}
            </Section>
          )}
          {read.checks.length > 0 && (
            <Section id="checks" title={td('incoming.checks')}>
              <ul className="fw-qd-checks">
                {read.checks.map((check) => {
                  const pass = check.answers.filter((entry) => entry.outcome === 'PASS').length
                  const fail = check.answers.filter((entry) => entry.outcome === 'FAIL').length
                  const na = check.answers.filter((entry) => entry.outcome === 'NOT_APPLICABLE').length
                  return (
                    <li key={check.id} className="fw-qd-check">
                      <span className="fw-q-cell-row">
                        <strong>{labelIn(check, locale)}</strong>
                        <ClassTag klass={check.checkClass} />
                        {check.mandatory && <Tag tone="neutral">{td('checks.mandatory')}</Tag>}
                      </span>
                      <span className="fw-q-hint">{check.answers.length === 0 ? td('checks.answer.none') : td('incoming.answers', { pass, fail, na })}</span>
                      <span className="fw-q-hint">{check.answers.map((entry) => entry.note).filter(Boolean).join(' · ')}</span>
                    </li>
                  )
                })}
              </ul>
            </Section>
          )}
        </div>
      ) : (
        <div className="fw-q-stack">
          <div className="fw-qd-two">
            <Section id="decision" title={td('incoming.decisionHeading')}>
              {inspection.status === 'OPEN' ? (
                <p className="fw-q-hint">{td('incoming.notDecided')}</p>
              ) : inspection.status === 'CANCELLED' ? (
                <p className="fw-q-hint">{td('incoming.cancelled', { reason: inspection.cancelReason ?? '—' })}</p>
              ) : (
                <Facts
                  items={[
                    { label: td('incoming.computed'), value: inspection.computedResult ? td(`result.short.${inspection.computedResult}`) : '—' },
                    { label: td('incoming.split'), value: (() => { const words = decisionWords(inspection.decision, inspection.uom); return words ? say(words) : '—' })() },
                    { label: td('incoming.override'), value: dash(inspection.overrideReason) },
                    { label: td('incoming.signedAt'), value: dash(when(inspection.decidedAt)) },
                    { label: td('incoming.signature'), value: <span className="fw-q-code">{inspection.signatureSha256 ? `${inspection.signatureSha256.slice(0, 16)}…` : '—'}</span> },
                    { label: td('incoming.inspector'), value: inspector },
                  ]}
                />
              )}
            </Section>
            <Section id="next" title={td('incoming.next')}>
              {read.next ? (
                <>
                  <p>{locale.startsWith('it') ? read.next.words.it : read.next.words.en}</p>
                  {read.next.rejectedHides.length > 0 && <p className="fw-q-hint">{td('incoming.rejectedHides', { hides: read.next.rejectedHides.map((hide) => hide.code).join(', ') })}</p>}
                  {read.next.toSortHides.length > 0 && <p className="fw-q-hint">{td('incoming.toSortHides', { hides: read.next.toSortHides.map((hide) => hide.code).join(', ') })}</p>}
                  {heldAtDecision.length > 0 && (
                    <p className="fw-q-hint">
                      {td('incoming.heldBy')} 
                      {heldAtDecision.map((hold, index) => (
                        <span key={hold.id}>
                          {index > 0 ? ', ' : ''}
                          <Link className="fw-q-link" href={`${model.prefix}/quality/holds?open=${encodeURIComponent(hold.id)}`}>
                            {hold.number ?? hold.id.slice(0, 8)}
                          </Link>
                        </span>
                      ))}
                    </p>
                  )}
                  <span className="fw-q-actions">
                    <Button size="sm" onClick={() => actions?.onPlaceHold?.()} heldReason={holdHeld}>
                      <Hand size={13} aria-hidden /> {td('incoming.placeHold', { count: holdHides })}
                    </Button>
                    {read.lot && (
                      <Button size="sm" variant="quiet" asChild>
                        <Link href={`${model.prefix}/warehouse/lots/${encodeURIComponent(read.lot.id)}`}>{td('incoming.lotRelease')}</Link>
                      </Button>
                    )}
                  </span>
                </>
              ) : (
                <p className="fw-q-hint">{td('incoming.nextAfter')}</p>
              )}
            </Section>
          </div>
          {inspection.status === 'DECIDED' ? (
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

'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Pencil } from 'lucide-react' // F-OP-114: the check's icons went with the check list (lib)
import { Banner, Card, Field, KeyValue, ProgressBar } from '@nexus/ui/components'
import { SizeGridEditor, SizeGridView } from '@nexus/ui/grid'
import { Button, Checkbox, Input, Spinner, Tag } from '@nexus/ui/primitives'
import { DateField } from '../../../../../lib/i18n/ds-parts'
import { formatDate, formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { useTypedForm } from '../../../../../lib/typed-cell/use-typed-form'
import type { WorkOrder } from '../../../_shared/api'
import { sizeGridCopy } from '../../../_shared/grid-copy'
import { cellOf, checkItems, draftGrid, flatGrid, gridChanged, gridOf, mayEditDetails, onlyMaterialShort, percentOf, releasePassable, sizeRunOf, sizesFromRound, stepTotals } from '../../../_shared/model'
import type { WorkOrderRecordActions, WorkOrderRecordModel } from '../record-model'
import { PartState } from './WorkOrderRecordView'
import { beforeRelease, readinessView } from '../../daily/model'
import { HoldsCard, ReadinessLine } from '../../daily/view/DailyParts'
import { SHIFT_NAMESPACE } from '../../every-shift/model'
// B-W2b-245: 'Compare with the current master' (wo-frozen) and the size run's frozen banner (wo-sizegrid).
import { FrozenSpecLine, SizeRunFrozen } from '../../spec/view/SpecParts'
// ---- F-PR-05a: Gates & readiness, ONE progress table, Health with Raise to At risk ----
import { GatesCard } from '../gates/view/GatesCard'
import { HealthCard } from '../../../../../lib/production/health/view/HealthCard' // F-SA-235: moved to lib (one card)
import { ProgressTable } from '../overview/view/ProgressTable'
// ---- end F-PR-05a
// F-PR-05b: the Customer card (one block per customer of the work order).
// F-OP-114: the release check list (one copy, lib).
import { ReleaseCheckList } from '../../../../../lib/production/work-order-acts/view/ReleaseDialog'
import { CustomerCard } from '../customer/view/CustomerCard'

/**
 * Overview & release (design wo-release, wo-frozen, wo-facts, wo-sizes-mini): a draft's release check (each condition
 * in words, the failed ones with what holds them), or what the release froze; the work order's facts with its due date
 * and priority (editable until closed); a draft's sizes edited here (saved together, never more than is open).
 * F-PR-05a (06-tree A.4 tab 1, top to bottom): the release check / frozen spec · Gates & readiness (planning.view: the order's gates,
 * the material readiness, a door to Materials) · ONE progress table (the 6-way layer switch went: Ordered · Cut · In bundles · Sewn
 * · Finished · Still to finish per colourway × size) · holds as today · Health (the customer's chip, a person's raise with the
 * office's note, Raise to At risk) · facts (customer, sales order and due moved to the band).
 * F-PR-05b: the holds card shows quality and production holds (one "Put on hold" dialog); the Customer card sits before the facts.
 */
export function OverviewTab({ workOrder, model, actions }: { workOrder: WorkOrder; model: WorkOrderRecordModel; actions?: WorkOrderRecordActions }) {
  // F-PR-05a: the readiness line sits in Gates & readiness when that card is drawn (planning.view, an order), else where it was.
  const gatesShown = !!model.gates && workOrder.orders.length > 0
  const readiness = <ReadinessLine readiness={readinessView(workOrder, model.check.value, model.daily?.readiness?.value ?? null)} />
  return (
    <div className="fw-pr-stack fw-stand-still">
      {beforeRelease(workOrder) ? <ReleaseCheckCard workOrder={workOrder} model={model} actions={actions} readinessHere={!gatesShown} /> : <FrozenCard workOrder={workOrder} model={model} actions={actions} readinessHere={!gatesShown} />}
      {gatesShown && model.gates && <GatesCard part={model.gates} prefix={model.prefix} readiness={readiness} materialsHref={`${model.prefix}/production/work-orders/${workOrder.id}?tab=materials`} onRetry={actions?.onRetryGates} />}
      <SizeRunCard workOrder={workOrder} model={model} actions={actions} />
      {/* B-W2a-46 (wo-side "holds (W2a)"): the work order's holds, Put on hold / Release the hold. */}
      {model.daily && <HoldsCard workOrder={workOrder} daily={model.daily} actions={actions?.daily} />}
      {model.health && <HealthCard model={model.health} daysLate={workOrder.daysLate} actions={actions?.health} />}
      {/* F-PR-05b (06-tree A.4 O-WO-brand): what the customer asked, what we asked it, its urgency, supervisor, problems, limits. */}
      {model.customerCard && <CustomerCard workOrder={workOrder} model={model} card={model.customerCard} actions={actions} />}
      <FactsCard workOrder={workOrder} model={model} actions={actions} />
    </div>
  )
}

function ReleaseCheckCard({ workOrder, model, actions, readinessHere }: { workOrder: WorkOrder; model: WorkOrderRecordModel; actions?: WorkOrderRecordActions; readinessHere: boolean }) {
  const t = useT('production')
  const locale = useLocale()
  const check = model.check.value
  if (!check) return <PartState label={t('overview.check')} problem={model.check.problem} onRetry={() => actions?.onRetryPart?.('check')} />
  const items = checkItems(check, workOrder, locale)
  const open = items.filter((item) => item.state === 'BLOCKED').length
  return (
    <Card padded className="fw-pr-card">
      <div className="fw-pr-card-head">
        <h2 className="fw-pr-h2">{t('overview.check')}</h2>
        <Tag tone={open === 0 ? 'success' : releasePassable(check) ? 'warning' : 'danger'}>{open === 0 ? t('overview.ready') : t('overview.open', { count: open })}</Tag>
      </div>
      {/* F-OP-114: ONE release check list (lib/production/work-order-acts) — this card and Release… on the order page. */}
      <ReleaseCheckList items={items} label={t('overview.check')} />
      {/* B-W2a-46 (wo-release "material available or expected (W2a readiness)"); F-PR-05a: in Gates & readiness when drawn. */}
      {readinessHere && <ReadinessLine readiness={check.readiness ?? null} />}
      {onlyMaterialShort(check) && <p className="fw-pr-hint">{t('overview.overrideHint')}</p>}
      {/* owr-ov-b1 (the override kit): checks this person may pass — Release asks why, then goes on. */}
      {!onlyMaterialShort(check) && open > 0 && releasePassable(check) && <p className="fw-pr-hint">{t('overview.anywayHint')}</p>}
      <p className="fw-pr-hint">{t('overview.notFrozen')}</p>
    </Card>
  )
}

// F-OP-114: translateParams moved with the check list (lib/production/work-order-acts/view/ReleaseDialog).

function FrozenCard({ workOrder, model, actions, readinessHere }: { workOrder: WorkOrder; model: WorkOrderRecordModel; actions?: WorkOrderRecordActions; readinessHere: boolean }) {
  const t = useT('production')
  const locale = useLocale()
  const override = workOrder.release?.materialOverride ?? null
  return (
    <Card padded className="fw-pr-card">
      <div className="fw-pr-card-head">
        <h2 className="fw-pr-h2">{t('overview.frozen')}</h2>
        {workOrder.spec.frozenAt && <span className="fw-pr-hint">{t('overview.frozenAt', { when: formatDateTime(workOrder.spec.frozenAt, { locale }) })}</span>}
      </div>
      <KeyValue
        columns={2}
        items={[
          { label: t('overview.revision'), value: workOrder.revision ? t('overview.revisionValue', { revision: workOrder.revision.revision }) : '—' },
          { label: t('overview.batch'), value: workOrder.batchNumber ?? '—', hint: t('overview.batchHint') },
          { label: t('overview.operations'), value: t('overview.operationsValue', { count: workOrder.spec.operations.length, minutes: workOrder.spec.standardMinutes.perGarment }) },
          { label: t('overview.materials'), value: t('overview.materialsValue', { count: workOrder.spec.materials.length }) },
          { label: t('overview.label'), value: workOrder.labelTemplate ? `${workOrder.labelTemplate.code} v${workOrder.labelTemplate.revision}` : '—' },
          { label: t('overview.minutesAll'), value: t('overview.minutes', { minutes: workOrder.spec.standardMinutes.allPieces }) },
        ]}
      />
      {override && <Banner tone="warning" title={t('overview.override', { reason: override.reason })} />}
      {readinessHere && <ReadinessLine readiness={readinessView(workOrder, null, model.daily?.readiness?.value ?? null)} />}
      {/* B-W2b-245: the newer spec, Compare with the current master and Change request replace W1's "a change request comes later". */}
      {model.spec ? <FrozenSpecLine model={model.spec} actions={actions?.spec} /> : <p className="fw-pr-hint">{t('overview.frozenHint')}</p>}
    </Card>
  )
}

function FactsCard({ workOrder, model, actions }: { workOrder: WorkOrder; model: WorkOrderRecordModel; actions?: WorkOrderRecordActions }) {
  const t = useT('production')
  const locale = useLocale()
  const editable = mayEditDetails(workOrder, model.can)
  const [editing, setEditing] = useState(!!model.draft?.editing)
  // B-W2b-59 (MES-009): the rush flag beside the priority.
  const ts = useT(SHIFT_NAMESPACE)
  const read = { dueDate: workOrder.dueDate ?? '', priority: String(workOrder.priority), rush: workOrder.rush ?? false }
  const [seed] = useState(() => (model.draft?.dueDate !== undefined || model.draft?.priority !== undefined ? { ...read, dueDate: model.draft.dueDate ?? read.dueDate, priority: model.draft.priority ?? read.priority } : undefined))
  // Only what is typed is this person's: a priority somebody else gives meanwhile is never sent back as it was.
  const form = useTypedForm<typeof read>({
    read,
    seed,
    of: workOrder.id,
    named: (field, says) => (field === 'dueDate' ? [t('overview.due'), says.dueDate && formatDate(says.dueDate, { locale })] : field === 'priority' ? [t('overview.priority'), says.priority] : [ts('rush.label'), says.rush]),
    onSave: async (typed) => {
      const done = (await actions?.onSaveDetails?.({ dueDate: typed.dueDate || null, priority: Number(typed.priority), rush: typed.rush })) ?? true
      if (done) setEditing(false)
      return done
    },
  })
  const { dueDate, priority, rush } = form.draft ?? read
  const priorityValue = Number(priority)
  const priorityBad = priority.trim() === '' || !Number.isInteger(priorityValue) || priorityValue < -1000 || priorityValue > 1000
  const dirty = editing && (dueDate !== (workOrder.dueDate ?? '') || priority !== String(workOrder.priority) || rush !== (workOrder.rush ?? false))
  useEffect(() => actions?.onDirty?.('details', dirty), [dirty])
  const save = () => {
    if (priorityBad || !dirty || model.busy) return
    form.save()
  }
  // ⌘S saves while editing.
  useEffect(() => {
    if (!editing) return
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        save()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const at = (value: string | null) => (value ? formatDateTime(value, { locale }) : '—')
  return (
    <Card padded className="fw-pr-card">
      <div className="fw-pr-card-head">
        <h2 className="fw-pr-h2">{t('overview.facts')}</h2>
        {!editing && (
          <Button size="sm" variant="quiet" heldReason={editable ? null : model.can.manage ? t('held.finished') : t('held.noManage')} onClick={() => setEditing(true)}>
            <Pencil size={13} aria-hidden /> {t('overview.edit')}
          </Button>
        )}
      </div>
      {editing ? (
        <div className="fw-pr-dialog">
          <Field label={t('overview.due')} hint={t('overview.dueHint')}>
            <DateField value={dueDate} onChange={(next) => form.setDraft((now) => ({ ...now, dueDate: next }))} clearable clearLabel={t('new.dueClear')} ariaLabel={t('overview.due')} />
          </Field>
          <Field label={t('overview.priority')} hint={t('overview.priorityHint')} error={priorityBad ? t('overview.priorityBad') : undefined}>
            <Input type="number" inputMode="numeric" value={priority} onChange={(event) => form.setDraft((now) => ({ ...now, priority: event.target.value }))} />
          </Field>
          <Checkbox checked={rush} onChange={(event) => form.setDraft((now) => ({ ...now, rush: event.target.checked }))} label={ts('rush.label')} />
          <div className="fw-pr-actions">
            <Button size="sm" variant="primary" heldReason={priorityBad ? t('overview.priorityBad') : !dirty ? t('held.nothingChanged') : model.busy ? t('held.busy') : null} onClick={save} aria-keyshortcuts="Meta+S Control+S">
              {model.busy ? <Spinner size={12} /> : null} {t('common.save')}
            </Button>
            <Button size="sm" variant="quiet" onClick={() => (form.discard(), setEditing(false))}>
              {t('common.discard')}
            </Button>
          </div>
        </div>
      ) : (
        <KeyValue
          columns={2}
          items={[
            { label: t('overview.style'), value: `${workOrder.style.code} · ${workOrder.style.name}`, hint: workOrder.revision ? t('overview.revisionValue', { revision: workOrder.revision.revision }) : t('overview.noRevision') },
            { label: t('overview.kind'), value: t(`kindOf.${workOrder.kind}`) },
            { label: t('overview.site'), value: `${workOrder.site.code} · ${workOrder.site.name}` },
            // owr-b-12 (12.4): the batch left the band's chips; after the release the Frozen spec card says it, before it here.
            ...(beforeRelease(workOrder) && workOrder.batchNumber ? [{ label: t('overview.batch'), value: workOrder.batchNumber, hint: t('overview.batchHint') }] : []),
            // F-PR-05a: the customer and its sales orders are the band's words (06-tree A.4 O-WO-facts). owr-b-14 (14.1): the due date is a
            // fact here again — the design's band carries a flag only when it is late (prototype ui.js:49 lateFlag "Late").
            { label: t('overview.due'), value: workOrder.dueDate ? formatDate(`${workOrder.dueDate}T12:00:00Z`, { locale }) : '—' },
            { label: t('overview.priority'), value: workOrder.rush ? ts('rush.priority', { priority: workOrder.priority }) : String(workOrder.priority) },
            ...(workOrder.splitFrom ? [{ label: ts('split.fromLabel'), value: <Link className="fw-pr-link" href={`${model.prefix}/production/work-orders/${workOrder.splitFrom.id}`}>{workOrder.splitFrom.number}</Link> }] : []),
            ...(workOrder.splits?.length ? [{ label: ts('split.toLabel'), value: <span className="fw-pr-inline">{workOrder.splits.map((split) => <Link key={split.id} className="fw-pr-link" href={`${model.prefix}/production/work-orders/${split.id}`}>{ts('split.child', { number: split.number, count: split.pieces })}</Link>)}</span> }] : []),
            { label: t('overview.released'), value: at(workOrder.release?.at ?? null) },
            { label: t('overview.started'), value: at(workOrder.startedAt) },
            { label: t('overview.completed'), value: at(workOrder.completedAt) },
            ...(workOrder.closedAt ? [{ label: t('overview.closedAt'), value: at(workOrder.closedAt) }] : []),
          ]}
        />
      )}
    </Card>
  )
}

function SizeRunCard({ workOrder, model, actions }: { workOrder: WorkOrder; model: WorkOrderRecordModel; actions?: WorkOrderRecordActions }) {
  const t = useT('production')
  const locale = useLocale()
  const copy = useMemo(() => sizeGridCopy(t), [t])
  const draft = workOrder.status === 'DRAFT'
  // F-PR-05a: a draft edits its quantities in the size grid; from the release on ONE progress table shows every step.
  const run = sizeRunOf(workOrder, 'quantity')
  const totals = stepTotals(workOrder)
  const [editing, setEditing] = useState(!!model.draft?.grid)
  const read = useMemo(() => flatGrid(draftGrid(workOrder)), [workOrder])
  const seed = useMemo(() => (model.draft?.grid ? flatGrid(model.draft.grid) : undefined), [model.draft?.grid])
  // Count by count: a size somebody else changes meanwhile follows, the counts typed here stay, and the same one is said before it is written over.
  const form = useTypedForm<Record<string, number>>({
    read,
    seed,
    of: workOrder.id,
    named: (key, says) => {
      const { colour, size } = cellOf(key)
      return [`${run.colours.find((entry) => entry.key === colour)?.label ?? colour} · ${run.sizes.find((entry) => entry.key === size)?.label ?? size}`, says[key] ?? 0]
    },
    onSave: async (typed) => {
      const done = (await actions?.onSaveSizes?.(gridOf(typed))) ?? true
      if (done) setEditing(false)
      return done
    },
  })
  const grid = useMemo(() => gridOf(form.draft ?? read), [form.draft, read])
  const changed = editing && gridChanged(workOrder, grid)
  useEffect(() => actions?.onDirty?.('sizes', changed), [changed])
  const numberLocale = locale === 'it' ? 'it-IT' : 'en-GB'
  return (
    <Card padded className="fw-pr-card">
      <div className="fw-pr-card-head">
        <h2 className="fw-pr-h2">{t('size.title')}</h2>
        {draft ? (
          !editing && (
            <Button size="sm" variant="quiet" heldReason={!model.can.manage ? t('held.noManage') : sizesFromRound(workOrder) ? t('held.sampleSizes') : null} onClick={() => setEditing(true)}>
              <Pencil size={13} aria-hidden /> {t('size.edit')}
            </Button>
          )
        ) : null}
      </div>
      {/* B-W2b-245 (wo-sizegrid "Released and later: read-only Banner 'Frozen at release: a change needs a change request'"). */}
      {!draft && model.spec && <SizeRunFrozen model={model.spec} actions={actions?.spec} />}
      {!draft && (
        <div className="fw-pr-steps">
          {(['cut', 'bundled', 'sewn', 'finished'] as const).map((step) => (
            <div key={step} className="fw-pr-step">
              <span className="fw-pr-step-label">{t(`size.layers.${step}`)}</span>
              <span className="fw-pr-step-value">{totals[step] === null ? t('size.notCounted') : t('size.ofTotal', { done: totals[step]!, total: workOrder.pieces })}</span>
              <ProgressBar value={percentOf(totals[step], workOrder.pieces)} height={6} ariaLabel={t(`size.layers.${step}`)} />
            </div>
          ))}
        </div>
      )}
      <div className="fw-pr-gridbox">
        {editing ? (
          <SizeGridEditor
            colours={run.colours}
            sizes={run.sizes}
            value={grid}
            onChange={(next) => form.setDraft(flatGrid(next))}
            locale={numberLocale}
            copy={copy}
            caption={t('size.title')}
          />
        ) : draft ? (
          <SizeGridView colours={run.colours} sizes={run.sizes} value={run.value} locale={numberLocale} copy={copy} caption={t('size.layers.quantity')} />
        ) : (
          <ProgressTable workOrder={workOrder} />
        )}
      </div>
      {editing && (
        <div className="fw-pr-actions">
          <Button
            size="sm"
            variant="primary"
            heldReason={!changed ? t('held.nothingChanged') : model.busy ? t('held.busy') : null}
            onClick={form.save}
          >
            {model.busy ? <Spinner size={12} /> : null} {t('size.save')}
          </Button>
          <Button size="sm" variant="quiet" onClick={() => (form.discard(), setEditing(false))}>
            {t('common.discard')}
          </Button>
          <span className="fw-pr-hint">{t('size.editHint')}</span>
        </div>
      )}
      {!draft && totals.cut === null && totals.bundled === null && totals.sewn === null && totals.finished === null && <p className="fw-pr-hint">{t('size.uncounted')}</p>}
      {draft && !editing && <p className="fw-pr-hint">{t('size.draftHint')}</p>}
      {!draft && <p className="fw-pr-hint">{t('size.frozenHint')}</p>}
    </Card>
  )
}

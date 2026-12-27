'use client'

/**
 * One "Then" step of the rule editor (AUTO-2, board Automation-editor › Then › Action n): its kind, what it changes live,
 * and the fields of that kind — a saved template with its own values and which products, a bulk job (price, stock or
 * status) on chosen products, which schedules to pause, a note to the team, or nothing (log only).
 */
import { Field, Listbox } from '@/design-system/components'
import { Input, Pill, Select, SegmentedControl } from '@/design-system/primitives'
import {
  JOB_KINDS,
  MAKE_KINDS,
  PRICE_HOWS,
  STATUSES,
  STEP_KINDS,
  STOCK_HOWS,
  liveWords,
  newStep,
  stepAsks,
  stepChanges,
  templateStep,
  type MakeKind,
  type StepForm,
  type StepType,
  type TemplateParam,
  type TemplateRow,
} from './ruleForm'
import { runType } from '../../history/historyModel'
import s from './editor.module.css'

const MAKE_LABEL: Record<MakeKind, string> = { PRICING_UPDATE: 'Price update', INVENTORY_UPDATE: 'Stock update', STATUS_UPDATE: 'Status update' }
const optionsOf2 = (list: ReadonlyArray<{ value: string; label: string }>) => list.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)
const optionsOf = (p: TemplateParam) => (p.options ?? []).map((o) => (typeof o === 'string' ? { value: o, label: o } : o))

interface Props {
  step: StepForm
  index: number
  templates: readonly TemplateRow[]
  onChange: (next: StepForm) => void
}

export function StepBody({ step, index, templates, onChange }: Props) {
  const set = (patch: Partial<StepForm>) => onChange({ ...step, ...patch })
  const at = `action-${step.key}`
  const live = liveWords(stepChanges(step, templates))
  const template = templates.find((t) => t.id === step.templateId) ?? null

  return (
    <div className={s.step}>
      <div className={s.stepHead}>
        <span className={s.stepName}>Action {index + 1}</span>
        <Select
          size="sm"
          aria-label={`Action ${index + 1}: what it does`}
          value={step.type}
          onChange={(e) => onChange({ ...newStep(e.target.value as StepType, step.key) })}>{optionsOf2(STEP_KINDS.map((k) => ({ value: k.type, label: k.name })))}</Select>
        {live && <Pill tone="warning" size="sm">{live}</Pill>}
      </div>

      {step.type === 'apply_bulk_template' && (
        <div className={s.stepFields}>
          <Field label="Template" hint={template ? `A saved bulk change · ${runType(template.actionType).toLowerCase()}` : 'A saved bulk change'}>
            <Listbox
              ariaLabel={`Action ${index + 1}: template`}
              placeholder={templates.length ? 'Pick a template' : 'No saved templates yet'}
              value={step.templateId ?? undefined}
              onChange={(id) => set({ templateId: id, params: {} })}
              options={templates.map((t) => ({ value: t.id, label: t.name, description: runType(t.actionType) }))}
            />
          </Field>
          {(template?.parameters ?? []).map((p) => {
            const value = step.params[p.name] ?? (p.defaultValue == null ? '' : String(p.defaultValue))
            const put = (v: string) => set({ params: { ...step.params, [p.name]: v } })
            const options = optionsOf(p)
            return (
              <Field key={p.name} label={p.label} required={p.required} hint={p.helpText ?? "The template's own value"} error={template && p.type === 'number' ? stepAsks(templateStep(template, value)) : undefined}>
                {p.type === 'select' && options.length <= 4 ? (
                  <div className={s.segScroll}><SegmentedControl size="sm" ariaLabel={p.label} options={options} value={value} onChange={put} /></div>
                ) : p.type === 'select' ? (
                  <Select size="sm" aria-label={p.label} value={value} onChange={(e) => put(e.target.value)}>{optionsOf2([{ value: '', label: 'Pick one' }, ...options])}</Select>
                ) : p.type === 'boolean' ? (
                  <div className={s.segScroll}><SegmentedControl size="sm" ariaLabel={p.label} options={[{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]} value={value || 'false'} onChange={put} /></div>
                ) : (
                  <Input size="sm" inputMode={p.type === 'number' ? 'decimal' : undefined} value={value} onChange={(e) => put(e.target.value)} />
                )}
              </Field>
            )
          })}
          <WhichProducts step={step} id={at} set={set} hint="Empty = the products the template names itself." />
        </div>
      )}

      {step.type === 'create_bulk_job' && (
        <div className={s.stepFields}>
          {step.jobKind ? (
            <>
              <Field label="Kind of job">
                <div className={s.segScroll}>
                  <SegmentedControl
                    size="sm"
                    ariaLabel={`Action ${index + 1}: kind of job`}
                    options={MAKE_KINDS.map((k) => ({ value: k, label: MAKE_LABEL[k] }))}
                    value={step.jobKind}
                    onChange={(k) => set({ jobKind: k as MakeKind, how: k === 'INVENTORY_UPDATE' ? 'ABSOLUTE' : 'PERCENT', value: '' })}
                  />
                </div>
              </Field>
              {step.jobKind === 'STATUS_UPDATE' ? (
                <Field label="Set the status to">
                  <div className={s.segScroll}><SegmentedControl size="sm" ariaLabel="Set the status to" options={STATUSES} value={step.status} onChange={(v) => set({ status: v })} /></div>
                </Field>
              ) : (
                <div className={s.inline}>
                  <Field label={step.jobKind === 'PRICING_UPDATE' ? 'Base price' : 'Stock'}>
                    <Select size="sm" aria-label="How it changes" value={step.how} onChange={(e) => set({ how: e.target.value })}>{optionsOf2(step.jobKind === 'PRICING_UPDATE' ? PRICE_HOWS : STOCK_HOWS)}</Select>
                  </Field>
                  {step.how !== 'ROUND_DOWN_TO_99' && (
                    <Field label="Value" required error={stepAsks(step)}>
                      <Input size="sm" inputMode="decimal" value={step.value} onChange={(e) => set({ value: e.target.value })} />
                    </Field>
                  )}
                </div>
              )}
            </>
          ) : (
            <p className={s.hint}>Kind of job: {runType(step.keptKind ?? '')}. Kept as saved; change it through the API or Claude.</p>
          )}
          <WhichProducts step={step} id={at} set={set} hint="Pick at least one. The job reaches the products that match all of them." />
        </div>
      )}

      {step.type === 'pause_schedules_matching' && (
        <div className={s.stepFields}>
          <Field label="Pause the schedules of this kind" required>
            <Select
              size="sm"
              aria-label="Pause the schedules of this kind"
              value={step.pauseKind}
              onChange={(e) => set({ pauseKind: e.target.value })}>{optionsOf2([{ value: '', label: step.raw.confirmAll === true ? 'Every schedule' : 'Pick a kind' }, ...JOB_KINDS])}</Select>
          </Field>
        </div>
      )}

      {step.type === 'notify' && (
        <div className={s.stepFields}>
          <Field label="Note to the team" hint="Shown with the run. Empty = the rule's name.">
            <Input size="sm" value={step.message} onChange={(e) => set({ message: e.target.value })} maxLength={200} />
          </Field>
        </div>
      )}

      {step.type === 'log_only' && <p className={s.hint}>Records the run in Runs and changes nothing.</p>}
    </div>
  )
}

function WhichProducts({ step, id, set, hint }: { step: StepForm; id: string; set: (patch: Partial<StepForm>) => void; hint: string }) {
  return (
    <fieldset className={s.which}>
      <legend className={s.whichLegend}>Which products</legend>
      <div className={s.inline}>
        <Field label="Product type" htmlFor={`${id}-type`}>
          <Input id={`${id}-type`} size="sm" value={step.productType} onChange={(e) => set({ productType: e.target.value })} placeholder="e.g. Helmet" />
        </Field>
        <Field label="Brand" htmlFor={`${id}-brand`}>
          <Input id={`${id}-brand`} size="sm" value={step.brand} onChange={(e) => set({ brand: e.target.value })} />
        </Field>
      </div>
      <p className={s.hint}>{hint}</p>
    </fieldset>
  )
}

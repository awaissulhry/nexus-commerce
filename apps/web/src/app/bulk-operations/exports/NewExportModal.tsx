'use client'

/**
 * Bulk operations › Exports › New export (EXP-1, board Exports-new) and New scheduled export (EXP-2: "the same Stepper
 * + cadence + delivery") — ONE window; `kind` picks the set:
 *   What        Products · Listings · Stock · Catalogue workbook
 *   Columns     the What's own columns (Products: Cost price only for a person who may see costs) · a workbook's
 *               channel sheets
 *   Which rows  status (a Listings file: the listing's own status) · brand
 *   Format      CSV · XLSX · JSON · PDF (a workbook is always XLSX)
 *   When        (schedule) every day / week / month at a time, or once
 *   Delivery    (schedule) a webhook on the allowed list, or a notification (exports are never e-mailed)
 *   Name        the name, and a summary
 * then "Start export" (`POST /api/export-jobs`: the file is made at once and downloads) or "Save schedule"
 * (`POST /api/scheduled-exports`: the server checks a webhook address and records the signed-in person, whose rights
 * every run follows). Nothing is made or saved before the last step.
 */
import { useEffect, useMemo, useState } from 'react'
import { Lock } from 'lucide-react'
import { Banner, Combobox, DateTimeField, Field, KeyValue, Listbox, Modal, Stepper } from '@/design-system/components'
import { Button, Checkbox, Input, RadioCard } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import {
  FORMATS, WHATS, WHAT_WORD, WORKBOOK_CHANNELS, WORKBOOK_FORMAT_NOTE, exportBody, formatHeld, newDraft, nextWord, offeredColumns,
  pickedColumns, statusChoices, stepHeld, stepNote, stepsFor, whichRowsWords, withWhat, type ExportDraft, type ExportJobRow,
  type WorkbookChannel,
} from './exportsModel'
import {
  CADENCES, HOUR_CHOICES, MINUTE_CHOICES, MONTH_DAY_CHOICES, TIME_ZONE_NOTE, WEEKDAY_CHOICES, deliveryFields, newScheduleDraft,
  saveErrorWords, scheduleStepHeld, scheduleSummary, whenFields, type ScheduleDraft,
} from './scheduledModel'
import { saveSchedule, startExport } from './exportsApi'
import s from './exports.module.css'

interface CommonProps {
  onClose: () => void
  /** Whether this person may see a money column of this permission (the server checks again on every run). */
  sees: (permission: string) => boolean
}

export type NewExportModalProps = CommonProps & (
  /** A one-off file: the finished (or failed) export, from the server. */
  | { kind: 'export'; onDone: (job: ExportJobRow) => void }
  /** A schedule: saved (the list reads itself again). */
  | { kind: 'schedule'; onSaved: (name: string) => void }
)

/** The brands Nexus knows (`GET /api/products/facets`); null while unknown or when the read fails (then: type a brand). */
function useBrands(): { value: string; label: string }[] | null {
  const [brands, setBrands] = useState<{ value: string; label: string }[] | null>(null)
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const res = await fetch(`${getBackendUrl()}/api/products/facets`, { cache: 'no-store' })
        if (!res.ok) return
        const body = (await res.json()) as { brands?: { value: string }[] }
        if (live && Array.isArray(body.brands)) {
          setBrands([{ value: '', label: 'Any brand' }, ...body.brands.map((b) => ({ value: b.value, label: b.value }))])
        }
      } catch {
        // A free brand field instead.
      }
    })()
    return () => { live = false }
  }, [])
  return brands
}

export function NewExportModal(props: NewExportModalProps) {
  const { kind, onClose, sees } = props
  const today = useMemo(() => new Date(), [])
  const steps = useMemo(() => stepsFor(kind), [kind])
  const [step, setStep] = useState(0)
  const [draft, setDraft] = useState<ExportDraft>(() => newDraft(today, kind))
  const [plan, setPlan] = useState<ScheduleDraft>(newScheduleDraft)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const brands = useBrands()
  const offered = useMemo(() => offeredColumns(draft.what, sees), [draft.what, sees])
  const picked = pickedColumns(draft, offered)
  // Only the Products file has a money column (Cost price); the note shows where one could be.
  const hasMoney = offeredColumns(draft.what, () => true).some((c) => c.permission)
  const seesCost = offered.some((c) => c.permission)
  const key = steps[step].key
  const working = kind === 'schedule' ? 'Saving the schedule…' : 'Making the file… this takes a few seconds.'
  const held = busy
    ? working
    : key === 'when' || key === 'delivery' ? scheduleStepHeld(key, plan) : stepHeld(key, draft, offered)
  const set = (patch: Partial<ExportDraft>) => setDraft((d) => ({ ...d, ...patch }))
  const setWhen = (patch: Partial<ScheduleDraft>) => setPlan((p) => ({ ...p, ...patch }))

  const finish = async () => {
    setBusy(true)
    setError(null)
    if (props.kind === 'export') {
      const res = await startExport(exportBody(draft, offered))
      setBusy(false)
      if ('error' in res) setError(res.error)
      else props.onDone(res.job)
      return
    }
    const body = exportBody(draft, offered)
    const res = await saveSchedule({
      name: body.jobName, format: body.format, targetEntity: body.targetEntity, columns: body.columns, filters: body.filters,
      ...whenFields(plan), ...deliveryFields(plan),
    })
    setBusy(false)
    if ('error' in res) setError(saveErrorWords(res.error))
    else props.onSaved(draft.name.trim())
  }

  const next = () => {
    if (held) return
    if (step < steps.length - 1) setStep(step + 1)
    else void finish()
  }

  const columnsWord = draft.what === 'workbook'
    ? `${draft.channels.length + 1} sheets`
    : `${picked.length} of ${offered.length}`

  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      size="lg"
      title={kind === 'schedule' ? 'New scheduled export' : 'New export'}
      subtitle={kind === 'schedule' ? 'The same file, made again and again, delivered where you say' : 'A file you can download, made from what is in Nexus now'}
      subheader={<Stepper steps={steps} current={step} onSelect={(i) => setStep(i)} />}
      footer={(
        <div className={s.foot}>
          <Button onClick={onClose} heldReason={busy ? working : undefined}>Cancel</Button>
          <span className={s.footNote}>{stepNote(kind, step)}</span>
          {step > 0 && <Button onClick={() => setStep(step - 1)} heldReason={busy ? working : undefined}>Back</Button>}
          <Button variant="primary" onClick={next} heldReason={held}>{nextWord(kind, step)}</Button>
        </div>
      )}
    >
      <div className={s.body}>
        {key === 'what' && (
          <div role="radiogroup" aria-label="What goes in the file" className={s.cards}>
            {WHATS.map((w) => (
              <RadioCard
                key={w.key}
                name="export-what"
                title={w.title}
                description={w.description}
                checked={draft.what === w.key}
                selected={draft.what === w.key}
                onChange={() => setDraft((d) => withWhat(d, w.key, today, kind))}
              />
            ))}
          </div>
        )}

        {key === 'columns' && draft.what !== 'workbook' && (
          <>
            <div className={s.columnsHead}>
              <span className={s.columnsCount}>{picked.length} of {offered.length} columns</span>
              <span className={s.columnsFor}>for {WHAT_WORD[draft.what]}</span>
              <span className={s.grow} />
              <Button size="sm" variant="link" onClick={() => set({ columns: offered.map((c) => c.id) })}>Select all</Button>
              <Button size="sm" variant="link" onClick={() => set({ columns: [] })}>Clear</Button>
            </div>
            <div role="group" aria-label="Columns in the file" className={s.columnsBox}>
              {offered.map((c) => {
                const on = draft.columns.includes(c.id)
                return (
                  <Checkbox
                    key={c.id}
                    checked={on}
                    onChange={() => set({ columns: on ? draft.columns.filter((id) => id !== c.id) : [...draft.columns, c.id] })}
                    label={c.permission ? <span className={s.moneyLabel}>{c.label}<Lock size={13} role="img" aria-label="Cost column" className={s.moneyMark} /></span> : c.label}
                  />
                )
              })}
            </div>
            {hasMoney && (
              <CostBanner
                line={seesCost ? 'You may see costs, so Cost price is offered.' : 'You may not see costs, so Cost price is not offered.'}
              />
            )}
          </>
        )}

        {key === 'columns' && draft.what === 'workbook' && (
          <>
            <div className={s.columnsHead}>
              <span className={s.columnsCount}>Sheets in the workbook</span>
              <span className={s.columnsFor}>Products, and one sheet per channel</span>
            </div>
            <div role="group" aria-label="Channel sheets in the workbook" className={s.columnsBox}>
              {WORKBOOK_CHANNELS.map((c) => {
                const on = draft.channels.includes(c.key)
                return (
                  <Checkbox
                    key={c.key}
                    checked={on}
                    onChange={() => set({ channels: on ? draft.channels.filter((k) => k !== c.key) : [...draft.channels, c.key as WorkbookChannel] })}
                    label={c.label}
                  />
                )
              })}
            </div>
            <CostBanner
              line={WORKBOOK_MONEY.every((p) => sees(p))
                ? 'You may see costs, so the workbook keeps its cost, margin and fee columns.'
                : 'The workbook leaves out the cost, margin and fee columns you may not see.'}
            />
          </>
        )}

        {key === 'rows' && (
          <>
            <div className={s.fields}>
              <Field label={draft.what === 'listings' ? 'Listing status' : 'Status'}>
                <Listbox ariaLabel={draft.what === 'listings' ? 'Listing status' : 'Status'} options={statusChoices(draft.what).map((c) => ({ value: c.value, label: c.label }))} value={draft.status} onChange={(v) => set({ status: v })} width="100%" />
              </Field>
              <Field label="Brand">
                {brands ? (
                  <Combobox options={brands} value={draft.brand} onChange={(v) => set({ brand: v })} placeholder="Any brand" />
                ) : (
                  <Input placeholder="Any brand" aria-label="Brand" value={draft.brand} onChange={(e) => set({ brand: e.target.value })} />
                )}
              </Field>
            </div>
            <p className={s.hint}>{MATCH_WORDS[draft.what]} Nexus counts the rows then; the count shows under Recent.</p>
          </>
        )}

        {key === 'format' && (
          <>
            <div role="radiogroup" aria-label="Format" className={s.cards}>
              {FORMATS.map((f) => {
                const why = formatHeld(draft.what, f.key)
                return (
                  <RadioCard
                    key={f.key}
                    name="export-format"
                    title={f.title}
                    description={f.description}
                    checked={draft.format === f.key}
                    selected={draft.format === f.key}
                    aria-disabled={why ? true : undefined}
                    aria-description={why}
                    onChange={() => { if (!why) set({ format: f.key }) }}
                  />
                )
              })}
            </div>
            <p className={s.hint}>{WORKBOOK_FORMAT_NOTE}</p>
          </>
        )}

        {key === 'when' && (
          <>
            <div role="radiogroup" aria-label="How often" className={s.cards}>
              {CADENCES.map((c) => (
                <RadioCard
                  key={c.key}
                  name="schedule-cadence"
                  title={c.title}
                  description={c.description}
                  checked={plan.cadence === c.key}
                  selected={plan.cadence === c.key}
                  onChange={() => setWhen({ cadence: c.key })}
                />
              ))}
            </div>
            {plan.cadence === 'once' ? (
              <Field label="Day and time">
                <DateTimeField value={plan.onceAt} onChange={(v) => setWhen({ onceAt: v })} min={new Date().toISOString()} stepMinutes={15} ariaLabel="Day and time" />
              </Field>
            ) : (
              <div className={s.fields}>
                {plan.cadence === 'weekly' && (
                  <Field label="Day">
                    <Listbox ariaLabel="Day" options={WEEKDAY_CHOICES} value={String(plan.weekday)} onChange={(v) => setWhen({ weekday: Number(v) })} width="100%" />
                  </Field>
                )}
                {plan.cadence === 'monthly' && (
                  <Field label="Day of the month">
                    <Listbox ariaLabel="Day of the month" options={MONTH_DAY_CHOICES} value={String(plan.monthDay)} onChange={(v) => setWhen({ monthDay: Number(v) })} width="100%" />
                  </Field>
                )}
                <Field label="Time">
                  <span className={s.timePair}>
                    <Listbox ariaLabel="Hour" options={HOUR_CHOICES} value={String(plan.hour)} onChange={(v) => setWhen({ hour: Number(v) })} width="100%" />
                    <Listbox ariaLabel="Minute" options={MINUTE_CHOICES} value={String(plan.minute)} onChange={(v) => setWhen({ minute: Number(v) })} width="100%" />
                  </span>
                </Field>
              </div>
            )}
            <p className={s.hint}>{TIME_ZONE_NOTE}</p>
          </>
        )}

        {key === 'delivery' && (
          <>
            <div role="radiogroup" aria-label="Delivery" className={s.cards}>
              <RadioCard
                name="schedule-delivery"
                title="Webhook"
                description="Sends the file to another system, at an https address on the allowed list."
                checked={plan.delivery === 'webhook'}
                selected={plan.delivery === 'webhook'}
                onChange={() => setWhen({ delivery: 'webhook' })}
              />
              <RadioCard
                name="schedule-delivery"
                title="E-mail"
                description="Saved as a notification for you: exports are not e-mailed."
                checked={plan.delivery === 'email'}
                selected={plan.delivery === 'email'}
                onChange={() => setWhen({ delivery: 'email' })}
              />
            </div>
            {plan.delivery === 'webhook' ? (
              <Field label="Webhook address" required hint="Only hosts on the allowed list. Private network addresses are always refused. Nexus checks the address when you save, and again before every send.">
                <Input value={plan.webhook} onChange={(e) => setWhen({ webhook: e.target.value })} placeholder="https://…" aria-label="Webhook address" />
              </Field>
            ) : (
              <Field label="E-mail address (optional)" hint="Kept with the schedule. Nobody gets an e-mail: each file is saved as a notification for you.">
                <Input value={plan.email} onChange={(e) => setWhen({ email: e.target.value })} placeholder="name@example.com" aria-label="E-mail address" />
              </Field>
            )}
          </>
        )}

        {key === 'name' && (
          <>
            <Field label="Name" required hint={kind === 'schedule' ? 'Shown on the Scheduled list and on each file under Recent.' : 'Shown under Recent and used as the file name.'}>
              <Input value={draft.name} onChange={(e) => set({ name: e.target.value })} aria-label="Name" />
            </Field>
            <KeyValue
              className={s.summary}
              columns={2}
              items={[
                { label: 'What', value: WHAT_WORD[draft.what] },
                { label: draft.what === 'workbook' ? 'Sheets' : 'Columns', value: columnsWord },
                { label: 'Which rows', value: whichRowsWords(draft.status, draft.brand, draft.what) },
                { label: 'Format', value: draft.what === 'workbook' ? 'XLSX workbook' : draft.format.toUpperCase() },
                ...(kind === 'schedule'
                  ? [{ label: 'When', value: scheduleSummary(plan).when }, { label: 'Delivery', value: scheduleSummary(plan).delivery }]
                  : []),
              ]}
            />
          </>
        )}

        {error && <Banner tone="danger" title={kind === 'schedule' ? 'The schedule was not saved' : 'The export did not start'}>{error}</Banner>}
      </div>
    </Modal>
  )
}

/** Which rows go in the file, by What (step 3). */
const MATCH_WORDS: Record<ExportDraft['what'], string> = {
  products: 'Every product that matches when the export runs goes in the file.',
  listings: 'Every listing that matches when the export runs goes in the file, on every channel and market.',
  stock: 'Every SKU and location of a matching product goes in the file, own warehouses and Amazon FBA.',
  workbook: 'Every product that matches when the export runs goes in the workbook.',
}

/** The money columns of a Catalogue workbook (cost, margin, fees: services/flat-file/registry). */
const WORKBOOK_MONEY = ['financials.costs.view', 'financials.margins.view', 'financials.fees.view']

/** The cost note (board: step 2). The server checks the creator's rights again on every run. */
function CostBanner({ line }: { line: string }) {
  return (
    <Banner tone="info" title="Cost columns appear only for people who may see costs.">
      {line} Every run checks the rights of the person who made the export: if they lose that right, the column is left out.
    </Banner>
  )
}

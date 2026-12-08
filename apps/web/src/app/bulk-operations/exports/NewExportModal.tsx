'use client'

/**
 * Bulk operations › Exports › New export (EXP-1, board Exports-new): a DS Modal with a Stepper —
 *   1 What        Products · Listings · Stock · Catalogue workbook
 *   2 Columns     the What's own columns (Products: Cost price only for a person who may see costs) · a workbook's
 *                 channel sheets
 *   3 Which rows  status (a Listings file: the listing's own status) · brand
 *   4 Format      CSV · XLSX · JSON · PDF (a workbook is always XLSX)
 *   5 Name        the name, and what the file will hold
 * then "Start export" (`POST /api/export-jobs`). The server makes the file at once with the rights of the person who
 * made it, and the file downloads when it is ready. Nothing is made before the last step.
 */
import { useEffect, useMemo, useState } from 'react'
import { Lock } from 'lucide-react'
import { Banner, Combobox, Field, KeyValue, Listbox, Modal, Stepper } from '@/design-system/components'
import { Button, Checkbox, Input, RadioCard } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import {
  FORMATS, NEXT_WORDS, STEP_COUNT, STEP_LABELS, STEP_NOTES, WHATS, WHAT_WORD, WORKBOOK_CHANNELS, WORKBOOK_FORMAT_NOTE,
  exportBody, formatHeld, newDraft, offeredColumns, pickedColumns, statusChoices, stepHeld, whichRowsWords, withWhat, type ExportDraft,
  type ExportJobRow, type WorkbookChannel,
} from './exportsModel'
import { startExport } from './exportsApi'
import s from './exports.module.css'

export interface NewExportModalProps {
  onClose: () => void
  /** Whether this person may see a money column of this permission (the server checks again on every run). */
  sees: (permission: string) => boolean
  /** The finished (or failed) export, from the server. */
  onDone: (job: ExportJobRow) => void
}

const STEPS = STEP_LABELS.map((label) => ({ key: label, label }))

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

export function NewExportModal({ onClose, sees, onDone }: NewExportModalProps) {
  const today = useMemo(() => new Date(), [])
  const [step, setStep] = useState(0)
  const [draft, setDraft] = useState<ExportDraft>(() => newDraft(today))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const brands = useBrands()
  const offered = useMemo(() => offeredColumns(draft.what, sees), [draft.what, sees])
  const picked = pickedColumns(draft, offered)
  // Only the Products file has a money column (Cost price); the note shows where one could be.
  const hasMoney = offeredColumns(draft.what, () => true).some((c) => c.permission)
  const seesCost = offered.some((c) => c.permission)
  const held = busy ? 'Making the file… this takes a few seconds.' : stepHeld(step, draft, offered)
  const set = (patch: Partial<ExportDraft>) => setDraft((d) => ({ ...d, ...patch }))

  const start = async () => {
    setBusy(true)
    setError(null)
    const res = await startExport(exportBody(draft, offered))
    setBusy(false)
    if ('error' in res) {
      setError(res.error)
      return
    }
    onDone(res.job)
  }

  const next = () => {
    if (held) return
    if (step < STEP_COUNT - 1) setStep(step + 1)
    else void start()
  }

  const columnsWord = draft.what === 'workbook'
    ? `${draft.channels.length + 1} sheets`
    : `${picked.length} of ${offered.length}`

  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      size="lg"
      title="New export"
      subtitle="A file you can download, made from what is in Nexus now"
      subheader={<Stepper steps={STEPS} current={step} onSelect={(i) => setStep(i)} />}
      footer={(
        <div className={s.foot}>
          <Button onClick={onClose} heldReason={busy ? 'Wait for the file to be made.' : undefined}>Cancel</Button>
          <span className={s.footNote}>{STEP_NOTES[step]}</span>
          {step > 0 && <Button onClick={() => setStep(step - 1)} heldReason={busy ? 'Wait for the file to be made.' : undefined}>Back</Button>}
          <Button variant="primary" onClick={next} heldReason={held}>{NEXT_WORDS[step]}</Button>
        </div>
      )}
    >
      <div className={s.body}>
        {step === 0 && (
          <div role="radiogroup" aria-label="What goes in the file" className={s.cards}>
            {WHATS.map((w) => (
              <RadioCard
                key={w.key}
                name="export-what"
                title={w.title}
                description={w.description}
                checked={draft.what === w.key}
                selected={draft.what === w.key}
                onChange={() => setDraft((d) => withWhat(d, w.key, today))}
              />
            ))}
          </div>
        )}

        {step === 1 && draft.what !== 'workbook' && (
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

        {step === 1 && draft.what === 'workbook' && (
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

        {step === 2 && (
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

        {step === 3 && (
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

        {step === 4 && (
          <>
            <Field label="Name" required hint="Shown under Recent and used as the file name.">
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
              ]}
            />
          </>
        )}

        {error && <Banner tone="danger" title="The export did not start">{error}</Banner>}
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

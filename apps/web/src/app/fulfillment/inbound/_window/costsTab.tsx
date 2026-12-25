'use client'

/**
 * ISR v2 IN-6 — the window's Costs tab (board I15 WindowCosts). Left: currency + "Rate to EUR" (B5), how stock is costed,
 * shipping · customs · duty · insurance, then every line's unit cost in the shipment's currency (euros beside it). Right:
 * the landed cost (DS Waterfall, euros first, the foreign amount after) and the split of the extras per unit (by value or
 * by quantity, the screen's own sum). The window footer saves it all in one PATCH with the version shown (409: the
 * server's sentence + Load the new numbers). `useCostsDraft` keeps the typing; Load the new numbers starts again from
 * the fresh numbers.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Info, Lock } from 'lucide-react'
import { Banner, Card, EmptyState, Field, useNarrow } from '@/design-system/components'
import { Waterfall } from '@/design-system/charts/waterfall'
import { GridDensityProvider } from '@/design-system/lib/density'
import { Input, SegmentedControl, Select } from '@/design-system/primitives'
import { HIDDEN_WHY, isHidden } from '../../../_shared/hidden/hiddenMoney'
import { centsWords } from '../../_lib/money'
import { Product } from './linesTab'
import {
  EXTRAS, costingWords, costsBody, costsDirty, costsDraftOf, currencyOptions, landedFormat, landedSteps, lineEuroWords,
  rateWords, splitOf, versusPo, type CostsDraft, type ExtraKey, type SplitMode,
} from './costsModel'
import type { WindowSend } from './windowWrite'
import type { WindowLine, WindowShipment } from './windowModel'
import s from './window.module.css'

type CostShipment = WindowShipment & Partial<Record<ExtraKey, number | null>>

export interface CostsDraftState {
  draft: CostsDraft
  /** The shipment the typing started from: its version goes with the save, so a change made meanwhile answers 409. */
  base: CostShipment
  set: (next: CostsDraft) => void
  dirty: boolean
  /** Start again from the shipment's numbers now (Cancel). */
  reset: () => void
  /** Start again from the next numbers that come in ("Load the new numbers" after a 409, a save); false takes it back. */
  resetOnNext: (on?: boolean) => void
}

/**
 * The form's typing, kept while the window refreshes. Untouched, it follows every refresh; touched, it keeps the
 * version it started from (a save then answers 409 if someone else changed the costs). A new shipment, Cancel, a save
 * or "Load the new numbers" start again from the server's numbers.
 */
export function useCostsDraft(shipment: CostShipment | null): CostsDraftState | null {
  const [state, setState] = useState<{ base: CostShipment; draft: CostsDraft } | null>(() => (shipment ? { base: shipment, draft: costsDraftOf(shipment) } : null))
  const force = useRef(false)
  const dirty = !!state && costsDirty(state.draft, state.base)
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty
  const was = state
  useEffect(() => {
    if (!shipment) return
    if (was && was.base.id === shipment.id && was.base.version === shipment.version) return
    if (!was || was.base.id !== shipment.id || force.current || !dirtyRef.current) {
      force.current = false
      setState({ base: shipment, draft: costsDraftOf(shipment) })
    }
  }, [shipment, was])
  const reset = useCallback(() => { if (shipment) setState({ base: shipment, draft: costsDraftOf(shipment) }) }, [shipment])
  const resetOnNext = useCallback((on = true) => { force.current = on }, [])
  const set = useCallback((draft: CostsDraft) => setState((was) => (was ? { ...was, draft } : was)), [])
  if (!state || !shipment || state.base.id !== shipment.id) return null
  return { draft: state.draft, base: state.base, set, dirty, reset, resetOnNext }
}

export const COSTS_FOOT = 'Saves all costs on this page at once'

/** The window footer's Save costs: one PATCH, the version shown. */
export async function saveCosts(state: CostsDraftState, send: WindowSend): Promise<string | null> {
  const shipment = state.base
  const out = costsBody(state.draft, shipment)
  if (!out.ok) return out.errors[0]?.error ?? 'Check the amounts.'
  if (out.changed === 0) return 'Nothing changed.'
  // A save starts the form again from the saved numbers; a 409 or a refusal keeps the typing (the banner offers the new numbers).
  state.resetOnNext(true)
  const result = await send({
    method: 'PATCH', path: `/fulfillment/inbound/${encodeURIComponent(shipment.id)}/costs`, body: out.body,
    done: () => ({ tone: 'success', title: 'Costs saved', desc: `${out.changed} change${out.changed === 1 ? '' : 's'}. The change is in the shipment's history.` }),
    failTitle: 'The costs were not saved',
  })
  if (result !== 'saved') state.resetOnNext(false)
  return null
}

export interface CostsTabProps {
  shipment: CostShipment
  state: CostsDraftState
  held: string | null
}

export function CostsTab({ shipment, state, held }: CostsTabProps) {
  const narrow = useNarrow()
  const { draft: d, set } = state
  // Nothing to type over: a field that looks empty would say "no cost".
  const hidden = shipment.items.some((l) => isHidden(l.unitCostCents))
  const [mode, setMode] = useState<SplitMode>('value')
  const out = costsBody(d, state.base)
  const errorOf = (field: string) => (out.ok ? undefined : out.errors.find((e) => e.field === field)?.error)
  const foreign = d.currency !== 'EUR'
  const steps = landedSteps(d, shipment)
  const split = splitOf(d, shipment)
  const readOnly = !!held

  if (hidden) return <EmptyState icon={<Lock size={20} aria-hidden />} title="Costs are hidden" description={HIDDEN_WHY} />

  const left = (
    <div className={s.stack}>
      <Card header={state.dirty ? 'Costs · editing' : 'Costs'} headingLevel={3}>
        <div className={s.stack}>
          <div className={s.formRow}>
            <Field label="Currency">
              <Select value={d.currency} disabled={readOnly} onChange={(e) => set({ ...d, currency: e.target.value, rate: e.target.value === 'EUR' ? '' : d.rate })}>
                {currencyOptions(d.currency).map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
              </Select>
            </Field>
            <Field label="Rate to EUR" error={errorOf('rate')} hint={rateWords(d, shipment.history)}>
              <Input inputMode="decimal" value={foreign ? d.rate : '1'} disabled={!foreign || readOnly} onChange={(e) => set({ ...d, rate: e.target.value })} />
            </Field>
          </div>
          <Banner tone="info" icon={<Info size={16} aria-hidden />} title="How stock is costed">{costingWords(d, shipment)}</Banner>
          <div className={s.extrasGrid}>
            {EXTRAS.map((e) => (
              <Field key={e.key} label={e.label} error={errorOf(e.key)}>
                <Input inputMode="decimal" suffix={symbolOf(d.currency)} value={d.extras[e.key]} disabled={readOnly}
                  onChange={(ev) => set({ ...d, extras: { ...d.extras, [e.key]: ev.target.value } })} />
              </Field>
            ))}
          </div>
        </div>
      </Card>
      <Card header="Unit costs per line" headingLevel={3}>
        <GridDensityProvider value="compact">
          <div role="table" aria-label="Unit costs per line" className={s.table}>
            <div role="row" className={`${s.tr} ${s.costRow} ${s.th}`}>
              <span role="columnheader">Product</span>
              <span role="columnheader" className={s.right}>Qty</span>
              <span role="columnheader" className={s.right}>Unit cost</span>
              <span role="columnheader">PO price ({d.currency})</span>
              {!narrow && <span role="columnheader" className={s.right}>vs PO</span>}
            </div>
            {shipment.items.map((l) => (
              <div key={l.id} role="row" className={`${s.tr} ${s.costRow}`}>
                <span role="cell"><Product line={l} /></span>
                <span role="cell" className={s.right}>{l.quantityExpected}</span>
                <span role="cell" className={s.right}><b>{lineEuroWords(d.lines[l.id] ?? '', d)}</b></span>
                <span role="cell">
                  <Input size="sm" fieldClassName={s.cellInput} inputMode="decimal" suffix={symbolOf(d.currency)} aria-label={`Unit cost of ${l.sku} in ${d.currency}`}
                    aria-invalid={errorOf(`line:${l.id}`) ? true : undefined} title={errorOf(`line:${l.id}`)} disabled={readOnly}
                    value={d.lines[l.id] ?? ''} onChange={(e) => set({ ...d, lines: { ...d.lines, [l.id]: e.target.value } })} />
                </span>
                {!narrow && <VersusPo text={d.lines[l.id] ?? ''} line={l} currency={d.currency} poCurrency={shipment.purchaseOrder?.currencyCode} />}
              </div>
            ))}
          </div>
        </GridDensityProvider>
      </Card>
    </div>
  )

  const right = (
    <div className={s.stack}>
      <Card header="Landed cost" headingLevel={3}>
        <Waterfall label="Landed cost" good="none" format={landedFormat(d, steps ?? [])} steps={(steps ?? []).map(({ foreignCents: _f, ...x }) => x)}
          heldReason={steps ? null : `No rate to EUR yet: set "Rate to EUR" to see the landed cost in euros.`} />
      </Card>
      <Card header="Split" headingLevel={3}>
        <div className={s.stack}>
          <div className={s.cardHead}>
            <b className={s.label}>Extra costs per unit</b>
            <SegmentedControl ariaLabel="Split the extra costs" size="sm" value={mode} onChange={(v) => setMode(v as SplitMode)}
              options={[{ value: 'value', label: 'By value' }, { value: 'quantity', label: 'By quantity' }]} />
          </div>
          <p className={s.para}>
            {!split ? 'No rate to EUR yet.' : mode === 'value'
              ? (split.pct == null ? 'No line costs yet: nothing to split by value.' : <>By value (+{split.pct} %): {split.byValue.map((x, i) => <span key={x.name}>{i ? ' · ' : ''}{x.name} {i === 0 ? <b>{centsWords(x.cents, 'EUR')}</b> : centsWords(x.cents, 'EUR')}</span>)}.</>)
              : <>By quantity: <b>{split.perUnit == null ? '—' : centsWords(split.perUnit, 'EUR')}</b> each ({split.units} units).</>}
          </p>
          <p className={s.note}>The screen's own sum: nothing is saved, and these extras are not in stock value yet.</p>
        </div>
      </Card>
    </div>
  )

  return narrow ? <div className={s.stack}>{right}{left}</div> : <div className={s.costsCols}>{left}{right}</div>
}

function symbolOf(currency: string): string {
  try {
    const part = new Intl.NumberFormat('en-GB', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((p) => p.type === 'currency')
    return part?.value ?? currency
  } catch {
    return currency
  }
}

function VersusPo({ text, line, currency, poCurrency }: { text: string; line: WindowLine; currency: string; poCurrency?: string | null }) {
  const v = versusPo(text, currency, line, poCurrency)
  return <span role="cell" className={`${s.right}${v.tone === 'over' ? ` ${s.over}` : v.tone === 'under' ? '' : ` ${s.muted}`}`} title={v.title}>{v.words}</span>
}

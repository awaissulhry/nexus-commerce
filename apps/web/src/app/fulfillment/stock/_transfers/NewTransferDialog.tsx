'use client'

/**
 * ISR v2 ST-6 — New transfer (board S06a), `?new=1`: from the header, or "Make a draft" in Suggested moves (the lines
 * filled in). Own warehouses only (Amazon FBA and Shopify are never offered). Add a product by typing or scanning its
 * SKU (Enter on an exact SKU adds 1; again adds 1 more). Each line shows what is available at the source; the red line
 * says the server rule INSUFFICIENT_AVAILABLE before the click (reserved units never move).
 *
 *   Save draft             POST /api/stock/transfer-orders: a DRAFT reserves nothing
 *   Save and mark ready    the same draft, then POST …/:id/ready with its version: the units are reserved at the source
 *
 * Each press sends its own Idempotency-Key (one key per dialog: a double click makes one draft).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Info, Lock, ScanLine, Save, X } from 'lucide-react'
import { Banner, Field, Modal, SummaryTable, Thumbnail, useNarrow } from '@/design-system/components'
import { Button, Input, NumberStepper, Select } from '@/design-system/primitives'
import { newRun } from '../_overview/bulkApi'
import {
  addLine, availableAt, createBody, lineProblem, linesWords, readyHeld, saveHeld, stepBody,
  type ApiTransfer, type NewForm, type NewLine, type PickProduct, type WriteResult,
} from './transferModel'
import { create, findProducts, step } from './transfersApi'
import s from './transfers.module.css'

export interface Warehouse { id: string; code: string; name: string }

export interface NewTransferStart { from?: string; to?: string; lines?: NewLine[]; reference?: string }

export interface NewTransferDone {
  transfer: ApiTransfer
  /** Save and mark ready: the answer of the ready step (null: only a draft was asked). */
  ready: WriteResult | null
}

export function NewTransferDialog({ warehouses, start, heldReason, onClose, onDone }: {
  warehouses: readonly Warehouse[]
  start?: NewTransferStart | null
  heldReason: string | null
  onClose: () => void
  onDone: (done: NewTransferDone) => void
}) {
  const narrow = useNarrow()
  const run = useRef(newRun())
  const [form, setForm] = useState<NewForm>(() => ({
    from: start?.from ?? warehouses[0]?.id ?? '',
    to: start?.to ?? warehouses.find((w) => w.id !== (start?.from ?? warehouses[0]?.id))?.id ?? '',
    lines: start?.lines ?? [],
    reference: start?.reference ?? '',
    note: '',
  }))
  // Opened straight from the address (?new=1) before the warehouses are read: fill From and To once they arrive,
  // never the same warehouse on both sides.
  useEffect(() => {
    if (!warehouses.length) return
    setForm((f) => {
      const known = (id: string) => warehouses.some((w) => w.id === id)
      const from = known(f.from) ? f.from : warehouses[0].id
      const to = known(f.to) && f.to !== from ? f.to : warehouses.find((w) => w.id !== from)?.id ?? ''
      return from === f.from && to === f.to ? f : { ...f, from, to }
    })
  }, [warehouses])
  const [query, setQuery] = useState('')
  const [picks, setPicks] = useState<PickProduct[] | null>(null)
  const [searchWords, setSearchWords] = useState<string | null>(null)
  const [busy, setBusy] = useState<'draft' | 'ready' | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  // Escape, the cross or Cancel with lines on the list asks once: scanned lines are work.
  const [leaving, setLeaving] = useState(false)
  const close = () => { if (busy) return; if (leaving || form.lines.length === (start?.lines?.length ?? 0)) onClose(); else setLeaving(true) }
  const searchRef = useRef<HTMLInputElement | null>(null)

  const source = warehouses.find((w) => w.id === form.from)
  const sourceCode = source?.code ?? 'the source'

  // Search as the person types (a pause first); Enter on an exact SKU adds it at once (a scan).
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) { setPicks(null); setSearchWords(null); return }
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => {
      findProducts(q, ctrl.signal)
        .then((found) => { setPicks(found); setSearchWords(found.length ? null : `Nothing matches “${q}”.`) })
        .catch(() => { if (!ctrl.signal.aborted) setSearchWords('The product search did not answer. Try again.') })
    }, 250)
    return () => { ctrl.abort(); window.clearTimeout(timer) }
  }, [query])

  const add = (p: PickProduct) => {
    setLeaving(false)
    setForm((f) => ({ ...f, lines: addLine(f.lines, p) }))
    setQuery('')
    setPicks(null)
    searchRef.current?.focus()
  }
  const onScan = async () => {
    const q = query.trim()
    if (!q) return
    const hit = picks?.find((p) => p.sku.toLowerCase() === q.toLowerCase())
    if (hit) { add(hit); return }
    try {
      const found = await findProducts(q)
      const exact = found.find((p) => p.sku.toLowerCase() === q.toLowerCase())
      if (exact) add(exact)
      else { setPicks(found); setSearchWords(found.length ? 'Pick the product below.' : `No product has the SKU ${q}.`) }
    } catch {
      setSearchWords('The product search did not answer. Try again.')
    }
  }
  const setUnits = (productId: string, units: number) =>
    setForm((f) => ({ ...f, lines: f.lines.map((l) => (l.productId === productId ? { ...l, units: Math.max(1, Math.floor(units) || 1) } : l)) }))
  const remove = (productId: string) => setForm((f) => ({ ...f, lines: f.lines.filter((l) => l.productId !== productId) }))

  const saveReason = saveHeld(form)
  const readyReason = readyHeld(form, sourceCode)
  const destinations = useMemo(() => warehouses.filter((w) => w.id !== form.from), [warehouses, form.from])

  const save = async (andReady: boolean) => {
    if (busy || (andReady ? readyReason : saveReason)) return
    setBusy(andReady ? 'ready' : 'draft')
    setRefusal(null)
    const made = await create(run.current, createBody(form), sourceCode)
    if (made.kind !== 'ok' || !made.transfer) {
      setBusy(null)
      setRefusal(made.kind === 'ok' ? 'The server answered without the transfer. Load the list to see it.' : made.title)
      return
    }
    const ready = andReady ? await step('ready', made.transfer, stepBody(made.transfer)) : null
    setBusy(null)
    onDone({ transfer: made.transfer, ready })
  }

  const held = heldReason ?? (busy ? 'Saving…' : null)
  return (
    <Modal
      open
      onClose={close}
      size="xl"
      title="New transfer"
      subtitle={`Draft first. Mark ready reserves the units at ${sourceCode} so no order takes them.`}
      footer={<>
        <Button touch={narrow} onClick={close}>Cancel</Button>
        <Button touch={narrow} heldReason={held ?? saveReason} onClick={() => void save(false)}><Save size={14} aria-hidden /> Save draft</Button>
        <Button touch={narrow} variant="primary" heldReason={held ?? readyReason} onClick={() => void save(true)}><Lock size={14} aria-hidden /> Save and mark ready</Button>
      </>}
    >
      <form className={s.form} onSubmit={(e) => e.preventDefault()}>
        {refusal && <Banner tone="danger" title={refusal} onDismiss={() => setRefusal(null)} />}
        {leaving && (
          <Banner tone="warning" title="Close without saving it? The products on the list are lost."
            action={<><Button size="sm" onClick={() => setLeaving(false)}>Keep editing</Button> <Button size="sm" variant="danger" onClick={onClose}>Close</Button></>} />
        )}
        <div className={s.pair}>
          <Field label="From">
            <Select touch={narrow} value={form.from} onChange={(e) => {
              const from = e.target.value
              setForm((f) => ({ ...f, from, to: f.to === from ? warehouses.find((w) => w.id !== from)?.id ?? '' : f.to }))
            }}>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
            </Select>
          </Field>
          <Field label="To">
            <Select touch={narrow} value={form.to} onChange={(e) => setForm((f) => ({ ...f, to: e.target.value }))}>
              {destinations.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
            </Select>
          </Field>
        </div>
        <span className={s.hint}><Info size={13} aria-hidden /> Only our own warehouses are offered. Amazon FBA and Shopify locations cannot send or take a transfer.</span>

        <Field label="Add a product" hint="A scan adds 1; scan again to add more.">
          <div className={s.searchRow}>
            <div className={s.searchBox}>
              <Input
                ref={searchRef}
                touch={narrow}
                type="search"
                aria-label="Scan or type a SKU or name"
                placeholder="Scan or type a SKU or name"
                leadingIcon={<ScanLine size={14} aria-hidden />}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void onScan() } }}
              />
              {picks && picks.length > 0 && (
                <ul className={s.picks} aria-label="Products found">
                  {picks.map((p) => {
                    const free = availableAt({ levels: p.stockLevels }, form.from)
                    return (
                      <li key={p.id}>
                        <Button variant="quiet" block className={s.pick} onClick={() => add(p)}>
                          <span className={s.lineProduct}>
                            <Thumbnail src={p.thumbnailUrl} alt={p.sku} />
                            <span className={s.lineText}><span>{p.name}</span><span className={s.sku}>{p.sku}</span></span>
                          </span>
                          <span className={s.sub}>{free == null ? `none at ${sourceCode}` : `${free} available at ${sourceCode}`}</span>
                        </Button>
                      </li>
                    )
                  })}
                </ul>
              )}
              {searchWords && <p className={s.note} role="status">{searchWords}</p>}
            </div>
            {!narrow && <span className={s.sub}>{linesWords(form.lines)}</span>}
          </div>
        </Field>

        {form.lines.length > 0 && (
          <SummaryTable
            label="Lines of the new transfer"
            density="roomy"
            stackOnPhone
            columns={['Product', `Available at ${sourceCode}`, 'Units', 'Remove']}
            align={['left', 'right', 'right', 'right']}
            widths={['44%', '18%', '30%', '8%']}
            rows={form.lines.map((l) => {
              const free = availableAt(l, form.from)
              const problem = lineProblem(l, form.from, sourceCode)
              return {
                id: l.productId,
                cells: [
                  <span key="p" className={s.lineProduct}>
                    <Thumbnail src={l.thumbnailUrl} alt={l.sku} />
                    <span className={s.lineText}><span>{l.title}</span><span className={s.sku}>{l.sku}</span></span>
                  </span>,
                  free ?? '—',
                  <span key="u" className={s.stepper}>
                    <NumberStepper
                      value={l.units}
                      min={1}
                      onChange={(v) => setUnits(l.productId, v)}
                      decrementLabel={`One less ${l.sku}`}
                      incrementLabel={`One more ${l.sku}`}
                    />
                    {problem && <span className={s.problem} role="alert">{problem}</span>}
                  </span>,
                  <Button key="x" size="sm" variant="quiet" touch={narrow} aria-label={`Remove ${l.sku}`} onClick={() => remove(l.productId)}><X size={14} aria-hidden /></Button>,
                ],
              }
            })}
          />
        )}
        {narrow && <span className={s.sub}>{linesWords(form.lines)}</span>}

        <div className={s.pair}>
          <Field label="Reference">
            <Input touch={narrow} value={form.reference} maxLength={500} onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))} />
          </Field>
          <Field label="Note">
            <Input touch={narrow} value={form.note} maxLength={2000} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
          </Field>
        </div>
      </form>
    </Modal>
  )
}

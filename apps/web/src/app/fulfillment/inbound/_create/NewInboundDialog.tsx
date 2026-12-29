'use client'

/**
 * ISR v2 IN-4 — New inbound (board I11NewInbound), on the DS Modal (920 px; a full sheet on a phone).
 *
 *   left     the PO note (a sent PO is already Expected) · Type · Supplier · Warehouse · Expected arrival · Reference · ASN number ·
 *            Carrier · Tracking number · Own tracking link · Currency · Rate to EUR · Shipping · Customs · Duty ·
 *            Insurance · Notes
 *   right    Lines (product, qty, unit cost in the shipment's currency) with a product search under them, "Goods …",
 *            Paste lines (SKU, quantity, unit cost; unknown SKUs are listed and nothing is added), "Not on this form"
 *   footer   "Draft · you can edit everything until the first unit is received" · Cancel · Create draft
 *
 * One POST /fulfillment/inbound. A double tap cannot make two: the button is held from the first tap until the answer
 * (a ref guards the same tick too). IB-5: each Create attempt sends one `idempotencyKey` (createAttempt): kept for
 * "Try again" after a lost answer, a new one once the form changed; a retry returns the first shipment.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Info, Plus, Search, X } from 'lucide-react'
import { Banner, Field, Listbox, Modal, Thumbnail, useNarrow } from '@/design-system/components'
import { DateField } from '@/design-system/components/DateField'
import { Button, Input, SegmentedControl, Select, Skeleton, Textarea } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { centsWords } from '../../_lib/money'
import { currencyOptions } from '../_window/costsModel'
import {
  CREATE_LOST, CREATE_TYPES, CREATE_WORDS, createAttempt, EXTRA_COSTS, carrierOptions, createBody, createRateHint, createRefusal, createTouched, emptyCreate,
  exactSku, goodsOf, matchPaste, ownLinkHint, problemsWords, productChoices, productSearchPath, skuLookupPath, readPaste, withLine,
  type CreateAttempt, type CreateDraft, type CreateField, type CreateType, type ProductChoice,
} from './createModel'
import { newTapKey } from '../_receive/receiveModel'
import s from './create.module.css'

export interface NewInboundDialogProps {
  open: boolean
  onClose: () => void
  /** Made: the new shipment's id (the page opens its window). */
  onCreated: (id: string) => void
  /** The warehouses of the Arrivals filter (null while they are read). */
  warehouses: Array<{ id: string; code: string; name: string; isDefault?: boolean }> | null
  /** The suppliers of the Arrivals filter (null while they are read). */
  suppliers: Array<{ id: string; name: string }> | null
  /** Why nothing can be made here (no "Manage inbound" right), or null. */
  held: string | null
}

const api = (path: string) => `${getBackendUrl()}/api${path}`

function symbolOf(currency: string): string {
  try {
    const part = new Intl.NumberFormat('en-GB', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((p) => p.type === 'currency')
    return part?.value ?? currency
  } catch {
    return currency
  }
}

/**
 * The SKU lookup reads the database (IB-7), so a new product is found at once. No SKU match (a name was typed) or an
 * older API: the product search, which also matches names. With a supplier: their products first; with nothing typed, theirs alone.
 */
async function searchProducts(q: string, signal?: AbortSignal, supplierId = ''): Promise<ProductChoice[]> {
  const bySku = await fetch(api(skuLookupPath(q, supplierId && !q ? 20 : 12, supplierId)), { cache: 'no-store', signal }).catch((e: unknown) => {
    if (signal?.aborted) throw e
    return null
  })
  if (bySku?.ok) {
    const hits = productChoices(await bySku.json().catch(() => null))
    if (hits.length) return hits
  }
  if (!q) return []
  const res = await fetch(api(productSearchPath(q)), { cache: 'no-store', signal })
  if (!res.ok) throw new Error(`The product search did not answer (HTTP ${res.status}).`)
  return productChoices(await res.json().catch(() => null))
}

export function NewInboundDialog({ open, onClose, onCreated, warehouses, suppliers, held }: NewInboundDialogProps) {
  const narrow = useNarrow()
  const defaultWarehouse = warehouses?.find((w) => w.isDefault)?.id ?? warehouses?.[0]?.id ?? ''
  const [d, setD] = useState<CreateDraft>(() => emptyCreate(defaultWarehouse))
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const attempt = useRef<CreateAttempt | null>(null)
  const [lost, setLost] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [carriers, setCarriers] = useState(() => carrierOptions(null))
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<ProductChoice[]>([])
  const [searching, setSearching] = useState(false)
  /** Enter was pressed in the search; the product goes on the list as soon as the answer is there. */
  const [entered, setEntered] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [paste, setPaste] = useState('')
  const [pasteNote, setPasteNote] = useState<{ tone: 'warning' | 'success'; title: string; text?: string } | null>(null)
  const [pasting, setPasting] = useState(false)
  const [leaving, setLeaving] = useState(false)

  // The warehouse list may come after the dialog opened: the default one then.
  useEffect(() => { if (!d.warehouseId && defaultWarehouse) setD((x) => ({ ...x, warehouseId: defaultWarehouse })) }, [defaultWarehouse, d.warehouseId])

  useEffect(() => {
    if (!open) return
    let live = true
    fetch(api('/fulfillment/carriers/inbound'), { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null)).then((b) => { if (live) setCarriers(carrierOptions(b)) }).catch(() => { /* the offline list stays */ })
    return () => { live = false }
  }, [open])

  // The product search, 250 ms after the last key. With a supplier chosen and nothing typed: that supplier's products.
  const supplierId = d.type === 'SUPPLIER' ? d.supplierId : ''
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2 && !(supplierId && q === '')) { setFound([]); setSearching(false); setSearchError(null); return }
    const ctrl = new AbortController()
    setSearching(true)
    setSearchError(null)
    const t = setTimeout(() => {
      searchProducts(q, ctrl.signal, supplierId)
        .then(setFound)
        .catch((e: unknown) => { if (!ctrl.signal.aborted) setSearchError(e instanceof Error ? e.message : String(e)) })
        .finally(() => { if (!ctrl.signal.aborted) setSearching(false) })
    }, q === '' ? 0 : 250)
    return () => { ctrl.abort(); clearTimeout(t) }
  }, [query, supplierId])

  const check = useMemo(() => createBody(d), [d])
  const errors: Partial<Record<CreateField, string>> = shown && !check.ok ? check.errors : {}
  const goods = goodsOf(d.lines)
  const sym = symbolOf(d.currency)
  const set = <K extends keyof CreateDraft>(k: K, v: CreateDraft[K]) => { setD((x) => ({ ...x, [k]: v })); setError(null); setLeaving(false) }

  const add = (p: ProductChoice) => { setD((x) => ({ ...x, lines: withLine(x.lines, p) })); setQuery(''); setError(null) }
  // Enter takes the product whose SKU was typed, else the first one found. A scanner's Enter comes before the answer: it waits.
  useEffect(() => {
    if (!entered || searching) return
    setEntered(false)
    const hit = exactSku(found, query.trim()) ?? found[0]
    if (hit) add(hit)
  }, [entered, searching, found, query])
  const setLine = (key: string, patch: Partial<{ qty: string; cost: string }>) => setD((x) => ({ ...x, lines: x.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }))
  const dropLine = (key: string) => setD((x) => ({ ...x, lines: x.lines.filter((l) => l.key !== key) }))

  const addPasted = async () => {
    const read = readPaste(paste)
    if (read.bad.length) { setPasteNote({ tone: 'warning', title: 'Nothing was added', text: read.bad.join(' ') }); return }
    if (!read.rows.length) { setPasteNote({ tone: 'warning', title: 'Nothing to add', text: CREATE_WORDS.pasteHint }); return }
    setPasting(true)
    setPasteNote(null)
    try {
      const skus = [...new Set(read.rows.map((r) => r.sku.toUpperCase()))]
      const map = new Map<string, ProductChoice>()
      await Promise.all(skus.map(async (sku) => {
        const hit = exactSku(await searchProducts(sku), sku)
        if (hit) map.set(sku, hit)
      }))
      const { matched, unknown } = matchPaste(read.rows, map)
      if (unknown.length) {
        setPasteNote({ tone: 'warning', title: `${unknown.length === 1 ? '1 SKU is' : `${unknown.length} SKUs are`} not in Nexus: nothing was added`, text: `${unknown.join(', ')}. Fix or remove ${unknown.length === 1 ? 'it' : 'them'}, then add again.` })
        return
      }
      setD((x) => ({ ...x, lines: matched.reduce((lines, m) => withLine(lines, m.p, String(m.row.qty), m.row.cost), x.lines) }))
      setPaste('')
      setPasteNote({ tone: 'success', title: `${matched.length === 1 ? '1 line' : `${matched.length} lines`} added` })
    } catch (e: unknown) {
      setPasteNote({ tone: 'warning', title: 'Nothing was added', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setPasting(false)
    }
  }

  const create = useCallback(async () => {
    setShown(true)
    if (!check.ok || sending.current) return
    sending.current = true
    setBusy(true)
    setError(null)
    setLost(false)
    attempt.current = createAttempt(attempt.current, check.body, () => newTapKey())
    try {
      const res = await fetch(api('/fulfillment/inbound'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...check.body, idempotencyKey: attempt.current.key }) })
      const body = await res.json().catch(() => null)
      if (!res.ok || typeof body?.id !== 'string') { setError(createRefusal(body, res.status)); return }
      onCreated(body.id)
    } catch {
      setError(CREATE_LOST)
      setLost(true)
    } finally {
      sending.current = false
      setBusy(false)
    }
  }, [check, onCreated])

  // Esc, the ×, the backdrop or Cancel with something typed: ask once (the banner on top); a second close closes.
  const close = () => { if (busy) return; if (leaving || !createTouched(d)) onClose(); else setLeaving(true) }

  const footBad = shown ? problemsWords(check.ok ? {} : check.errors) : null
  const createHeld = held ?? (busy ? 'Creating…' : null)
  const carrierLabel = carriers.find((c) => c.value === d.carrierCode)?.label ?? null
  const q = query.trim()
  const supplierWord = suppliers?.find((x) => x.id === supplierId)?.name ?? 'this supplier'
  // The supplier's list offers what is not on the lines yet; a search shows everything it found.
  const offered = q ? found : found.filter((p) => !d.lines.some((l) => l.productId === p.productId))

  const left = (
    <div className={s.stack}>
      <Banner tone="info" icon={<Info size={16} aria-hidden />} title={CREATE_WORDS.poTitle}>{CREATE_WORDS.poText}</Banner>
      <Field label="Type">
        <SegmentedControl ariaLabel="Type" options={CREATE_TYPES.map((t) => ({ value: t.value, label: t.label }))} value={d.type}
          onChange={(v) => set('type', v as CreateType)} />
      </Field>
      <Field label="Supplier (optional)" hint={d.type === 'SUPPLIER' ? CREATE_WORDS.supplierHint : 'We make it ourselves: there is no supplier.'}>
        <Listbox ariaLabel="Supplier" size="sm" width="100%" searchable value={supplierId} disabled={d.type !== 'SUPPLIER' || suppliers === null} onChange={(v) => set('supplierId', v)}
          options={[{ value: '', label: suppliers === null ? 'Reading the suppliers…' : 'Not said' }, ...(suppliers ?? []).map((x) => ({ value: x.id, label: x.name }))]} />
      </Field>
      <div className={s.pair}>
        <Field label="Warehouse" error={errors.warehouseId}>
          <Select size="sm" value={d.warehouseId} onChange={(e) => set('warehouseId', e.target.value)}>
            {!warehouses && <option value="">Reading…</option>}
            {warehouses && warehouses.length === 0 && <option value="">No warehouse</option>}
            {warehouses?.map((w) => <option key={w.id} value={w.id}>{`${w.code} · ${w.name}`}</option>)}
          </Select>
        </Field>
        <Field label="Expected arrival">
          <DateField value={d.expectedAt} onChange={(v) => set('expectedAt', v)} format="dd/mm/yyyy" clearable placeholder="No date yet" />
        </Field>
      </div>
      <div className={s.pair}>
        <Field label="Reference" hint={CREATE_WORDS.referenceHint}>
          <Input size="sm" value={d.reference} maxLength={120} onChange={(e) => set('reference', e.target.value)} />
        </Field>
        <Field label="ASN number">
          <Input size="sm" value={d.asnNumber} maxLength={120} onChange={(e) => set('asnNumber', e.target.value)} />
        </Field>
      </div>
      <div className={s.pair}>
        <Field label="Carrier">
          <Select size="sm" value={d.carrierCode} onChange={(e) => set('carrierCode', e.target.value)}>
            <option value="">None yet</option>
            {carriers.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
        </Field>
        <Field label="Tracking number">
          <Input size="sm" value={d.trackingNumber} maxLength={120} onChange={(e) => set('trackingNumber', e.target.value)} />
        </Field>
      </div>
      <Field label="Own tracking link (optional)" hint={errors.trackingUrl ? undefined : ownLinkHint(d.carrierCode, d.trackingNumber, carrierLabel)} error={errors.trackingUrl}>
        <Input size="sm" type="url" value={d.trackingUrl} maxLength={500} onChange={(e) => set('trackingUrl', e.target.value)} />
      </Field>
      <div className={s.pair}>
        <Field label="Currency">
          <Select size="sm" value={d.currency} onChange={(e) => { const c = e.target.value; setD((x) => ({ ...x, currency: c, rate: c === 'EUR' ? '1.0000' : x.currency === 'EUR' ? '' : x.rate })) }}>
            {currencyOptions(d.currency).map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
          </Select>
        </Field>
        <Field label="Rate to EUR" hint={errors.rate ? undefined : createRateHint(d)} error={errors.rate}>
          <Input size="sm" inputMode="decimal" value={d.rate} disabled={d.currency === 'EUR'} onChange={(e) => set('rate', e.target.value)} />
        </Field>
      </div>
      <div className={s.pair}>
        {EXTRA_COSTS.map((e) => (
          <Field key={e.key} label={e.label} error={errors[e.key]}>
            <Input size="sm" inputMode="decimal" suffix={sym} value={d.extras[e.key]}
              onChange={(ev) => setD((x) => ({ ...x, extras: { ...x.extras, [e.key]: ev.target.value } }))} />
          </Field>
        ))}
      </div>
      <Field label="Notes">
        <Textarea rows={3} honourRows value={d.notes} maxLength={2000} onChange={(e) => set('notes', e.target.value)} />
      </Field>
    </div>
  )

  const right = (
    <div className={s.stack}>
      <div className={s.linesHead}>
        <h3 className={s.linesTitle}>Lines · {goods.lines === 1 ? '1 product' : `${goods.lines} products`} · {goods.units === 1 ? '1 unit' : `${goods.units} units`}</h3>
      </div>
      <div role="table" aria-label="Lines" className={s.table}>
        <div role="row" className={`${s.tr} ${s.th}`}>
          <span role="columnheader">Product</span>
          <span role="columnheader" className={s.right}>Qty</span>
          <span role="columnheader" className={s.right}>Unit cost</span>
          <span role="columnheader"><span className="nds-vh">Remove</span></span>
        </div>
        {d.lines.map((l) => (
          <div key={l.key} role="row" className={s.tr}>
            <span role="cell" className="nds-cell-identity">
              <Thumbnail src={l.image} alt={l.title} hoverPreview={false} />
              <span className="nds-cell-identity-meta">
                <span className="nds-cell-title-row">{l.title}</span>
                <span className="nds-cell-sub"><span className="nds-cell-sku" title={l.sku}>{l.sku}</span></span>
              </span>
            </span>
            <span role="cell">
              <Input size="sm" inputMode="numeric" fieldClassName={s.cellInput} className={s.right} aria-label={`Quantity of ${l.sku}`} value={l.qty}
                aria-invalid={errors[`qty:${l.key}`] ? true : undefined} title={errors[`qty:${l.key}`]} onChange={(e) => setLine(l.key, { qty: e.target.value })} />
            </span>
            <span role="cell">
              <Input size="sm" inputMode="decimal" fieldClassName={s.cellInput} className={s.right} suffix={sym} aria-label={`Unit cost of ${l.sku} in ${d.currency}`} value={l.cost}
                aria-invalid={errors[`cost:${l.key}`] ? true : undefined} title={errors[`cost:${l.key}`]} onChange={(e) => setLine(l.key, { cost: e.target.value })} />
            </span>
            <span role="cell">
              <Button size="sm" variant="ghost" className="icon" aria-label={`Remove ${l.sku}`} title={`Remove ${l.sku}`} onClick={() => dropLine(l.key)}><X size={14} aria-hidden /></Button>
            </span>
            {(errors[`qty:${l.key}`] || errors[`cost:${l.key}`]) && <p className={s.error}>{errors[`qty:${l.key}`] ?? errors[`cost:${l.key}`]}</p>}
          </div>
        ))}
        <div role="row" className={s.tr}>
          <span role="cell" className={s.searchCell}>
            <Input size="sm" type="search" fieldClassName={s.cellInput} aria-label={CREATE_WORDS.find} placeholder={narrow ? CREATE_WORDS.findShort : CREATE_WORDS.find} leadingIcon={<Search size={13} aria-hidden />}
              value={query} onChange={(e) => { setEntered(false); setQuery(e.target.value) }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setEntered(true) } }} />
          </span>
        </div>
      </div>
      {errors.lines && <p className={s.error}>{errors.lines}</p>}
      {(q.length > 0 || supplierId) && (
        <div className={s.found} role="group" aria-label={q ? 'Products found' : `Products of ${supplierWord}`}>
          {!q && offered.length > 0 && <p className={`${s.foundRow} ${s.note}`}>Products of {supplierWord}. Type to find one more, also of another supplier.</p>}
          {searchError && <Banner tone="danger" title={searchError} />}
          {offered.map((p) => (
            <div key={p.productId} className={s.foundRow}>
              <span className="nds-cell-identity">
                <Thumbnail src={p.image} alt={p.title} hoverPreview={false} />
                <span className="nds-cell-identity-meta">
                  <span className="nds-cell-title-row">{p.title}</span>
                  <span className="nds-cell-sub"><span className="nds-cell-sku">{p.sku}</span>{q && p.ofSupplier ? ` · ${supplierWord}` : ''}</span>
                </span>
              </span>
              <Button size="sm" onClick={() => add(p)} aria-label={`Add ${p.sku}`}><Plus size={13} aria-hidden /> Add</Button>
            </div>
          ))}
          {searching && found.length === 0 && <div className={s.foundRow}><Skeleton height={28} /></div>}
          {!searching && !searchError && offered.length === 0 && <p className={`${s.foundRow} ${s.note}`}>{q === '' ? (found.length ? `Every product of ${supplierWord} stands on the lines.` : `No product is linked to ${supplierWord} yet. ${CREATE_WORDS.typeMore}`) : q.length < 2 ? CREATE_WORDS.typeMore : CREATE_WORDS.noMatch}</p>}
        </div>
      )}
      <p className={s.note}>
        Goods <span className={s.strong}>{goods.costed || goods.cents > 0 ? centsWords(goods.cents, d.currency, { decimals: 'always' }) : '—'}</span>
        {' · '}{goods.lines === 1 ? '1 line' : `${goods.lines} lines`} · {goods.units === 1 ? '1 unit' : `${goods.units} units`}
        {!goods.costed && goods.lines > 0 ? ' · a line has no unit cost yet' : ''}
      </p>
      <div className={s.paste}>
        <div>
          <Button size="sm" variant="quiet" aria-expanded={pasteOpen} onClick={() => setPasteOpen((o) => !o)}>
            {pasteOpen ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />} Paste lines
          </Button>
        </div>
        {pasteOpen && (
          <>
            <Textarea rows={3} honourRows aria-label="Paste lines" placeholder={'GALE-JKT-BLK-M, 24, 42.50\nGALE-JKT-BLK-L, 24, 42.50'} value={paste}
              onChange={(e) => { setPaste(e.target.value); setPasteNote(null) }} />
            <p className={s.note}>{CREATE_WORDS.pasteHint}</p>
            {pasteNote && <Banner tone={pasteNote.tone} title={pasteNote.title} onDismiss={() => setPasteNote(null)}>{pasteNote.text}</Banner>}
            <div className={s.pasteEnd}>
              <Button size="sm" onClick={() => void addPasted()} heldReason={pasting ? 'Looking up the SKUs…' : paste.trim() ? null : 'Paste some lines first.'}>Add these lines</Button>
            </div>
          </>
        )}
      </div>
      <div>
        <p className={`${s.note} ${s.strong}`}>{CREATE_WORDS.notHereTitle}</p>
        <p className={s.note}>{CREATE_WORDS.notHere}</p>
      </div>
    </div>
  )

  return (
    <Modal
      open={open}
      onClose={close}
      title={CREATE_WORDS.title}
      subtitle={CREATE_WORDS.subtitle}
      size="xl"
      sheet={narrow}
      closeHeld={busy ? 'Creating…' : null}
      footer={(
        <>
          {footBad ? <span className={s.footBad} role="status">{footBad}</span> : !narrow && <span className={s.foot}>{CREATE_WORDS.foot}</span>}
          <Button touch={narrow} onClick={close} heldReason={busy ? 'Creating…' : null}>Cancel</Button>
          <Button variant="primary" touch={narrow} onClick={() => void create()} heldReason={createHeld}>Create draft</Button>
        </>
      )}
    >
      <div className={s.stack}>
        {error && (
          <Banner tone={lost ? 'warning' : 'danger'} title={lost ? 'No answer yet' : 'Nothing was made'} onDismiss={() => { setError(null); setLost(false) }}
            action={lost ? <Button size="sm" onClick={() => void create()} heldReason={createHeld}>Try again</Button> : undefined}>{error}</Banner>
        )}
        {leaving && (
          <Banner tone="warning" title="Close without making it? What you typed is lost."
            action={<><Button size="sm" onClick={() => setLeaving(false)}>Keep editing</Button> <Button size="sm" variant="danger" onClick={onClose}>Close</Button></>} />
        )}
        <div className={s.cols}>{left}{right}</div>
      </div>
    </Modal>
  )
}

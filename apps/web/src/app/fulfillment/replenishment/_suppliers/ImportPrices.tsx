'use client'

/** Suppliers › Import: price lists of one or many suppliers in one file. Each line goes to the supplier it names. */
import { useMemo, useState } from 'react'
import { Download, Upload } from 'lucide-react'
import { Banner, Field, FileDropzone, FileRow, Listbox, Modal, SummaryTable, useNarrow, useToast } from '@/design-system/components'
import { Button, Pill } from '@/design-system/primitives'
import { typedCents } from '@/lib/typed-money'
import { SUPPLIERS_API, request, wordsOf } from '../_buying/api'
import { plural } from '../_buying/buyingWords'
import { readSheet, SHEET_MAX, SHEET_TYPES } from '../_buying/sheetFile'
import { useSupplierNames } from '../_buying/useSupplierNames'
import { readyRows, rowsOfSheet, type PriceListRow } from './priceList'
import s from '../_buying/buying.module.css'

interface Answer { summary: { total: number; created: number; updated: number; failed: number }; results: Array<{ row: number; status: string; reason?: string }> }
const SAMPLE = 'Supplier,SKU,Supplier SKU,Cost,Minimum,Carton,Days\nSupplier A,SKU-001,A-77,12.50,50,10,30\nSupplier B,SKU-010,B-4,"22,00",20,5,45'

export function ImportPrices({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const narrow = useNarrow()
  const { toast } = useToast()
  const suppliers = useSupplierNames({ all: true })
  const [file, setFile] = useState<{ name: string; size: number } | null>(null)
  const [rows, setRows] = useState<PriceListRow[] | null>(null)
  /** Lines whose price reads two ways or not at all: they stay out, and are named. */
  const [notRead, setNotRead] = useState<string[]>([])
  const [other, setOther] = useState('')
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const take = async (f: File | undefined) => {
    if (!f) return
    setFile({ name: f.name, size: f.size }); setRows(null); setAnswer(null); setError(null); setNotRead([])
    try { const found = rowsOfSheet(await readSheet(f)); if (!found.length) throw new Error('The file needs a head with "SKU" and "Cost".'); if (found.length > 5000) throw new Error('At most 5,000 lines at once. Split the file.'); const ready = readyRows(found, typedCents); setNotRead(ready.notRead); if (!ready.rows.length) throw new Error('No line has a price that can be read. Write it like 12,50.'); setRows(ready.rows) } catch (e) { setError(wordsOf(e)) }
  }
  const known = useMemo(() => new Set((suppliers ?? []).map((x) => x.name.trim().toLowerCase())), [suppliers])
  const groups = useMemo(() => { const by = new Map<string, number>(); for (const r of rows ?? []) by.set(r.supplierName?.trim() || '', (by.get(r.supplierName?.trim() || '') ?? 0) + 1); return [...by] }, [rows])
  const nameless = groups.some(([name]) => !name)
  const send = async () => {
    setBusy(true); setError(null)
    try {
      const done = await request<Answer>('POST', `${SUPPLIERS_API}/bulk-import`, { rows, ...(other ? { defaultSupplierId: other } : {}) })
      setAnswer(done); onDone()
      if (!done.summary.failed) { toast(`${plural(done.summary.updated, 'price')} changed, ${done.summary.created} new`, 'success'); onClose() }
    } catch (e) { setError(wordsOf(e)) } finally { setBusy(false) }
  }
  const sample = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([SAMPLE], { type: 'text/csv' })); a.download = 'price-list-example.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000) }
  const held = busy ? 'Saving…' : !rows ? 'Pick a file first' : nameless && !other ? 'Some lines name no supplier: pick one for them' : null
  const bad = answer?.results.filter((r) => r.status === 'error') ?? []
  return (
    <Modal open onClose={onClose} size="lg" initialFocus="dialog" busy={busy} title="Import price lists" subtitle="Products and prices, for one supplier or many. A new price counts for new orders only."
      footer={<div className={s.foot}><Button touch={narrow} className={s.footAlone} onClick={sample}><Download size={13} aria-hidden /> Example file</Button><span className={s.grow} /><Button touch={narrow} onClick={onClose}>{answer ? 'Close' : 'Cancel'}</Button>{!answer && <Button variant="primary" touch={narrow} heldReason={held} onClick={() => void send()}><Upload size={14} aria-hidden /> {busy ? 'Saving…' : rows ? `Save ${plural(rows.length, 'line')}` : 'Save the lines'}</Button>}</div>}>
      <div className={s.body}>
        {file ? <FileRow name={file.name} size={file.size} status={rows ? plural(rows.length, 'line') : undefined} tone={error ? 'danger' : 'neutral'} onRemove={() => { setFile(null); setRows(null); setAnswer(null); setError(null); setNotRead([]) }} /> : <FileDropzone onFiles={(f) => void take(f[0])} accept={SHEET_TYPES} maxBytes={SHEET_MAX} hint="Excel or CSV. Heads: Supplier, SKU, Cost; also Supplier SKU, Minimum, Carton, Days." />}
        {error && <Banner tone="danger" title="This did not work">{error}</Banner>}
        {notRead.length > 0 && <Banner tone="warning" title={`${plural(notRead.length, 'line')} left out: the price is not read`}>{notRead.slice(0, 6).map((x) => <div key={x}>{x}</div>)}{notRead.length > 6 ? `and ${notRead.length - 6} more. ` : ''}Write prices like 12,50.</Banner>}
        {rows && !answer && nameless && <Field label="Lines without a supplier go to"><Listbox ariaLabel="Supplier for lines without one" width="100%" searchable placeholder="Pick a supplier" options={(suppliers ?? []).map((x) => ({ value: x.id, label: x.name }))} value={other} onChange={setOther} /></Field>}
        {rows && !answer && <SummaryTable label="Suppliers in the file" columns={['Supplier in the file', 'Lines', '']} align={[undefined, 'right', 'right']} rows={groups.map(([name, n]) => ({ id: name || 'none', cells: [name || 'Not named', n, !name ? '' : known.has(name.toLowerCase()) ? <Pill key="k" size="sm" tone="success" dot>Found</Pill> : <Pill key="k" size="sm" tone="danger" dot>Not in your list</Pill>] }))} />}
        {answer && <Banner tone={bad.length ? 'warning' : 'success'} title={`${answer.summary.updated} changed, ${answer.summary.created} new, ${answer.summary.failed} not saved`}>{bad.length ? 'These lines were left out:' : 'All lines are saved.'}</Banner>}
        {bad.length > 0 && <SummaryTable label="Lines that were left out" columns={['Line', 'SKU', 'Why']} rows={bad.slice(0, 200).map((r) => ({ id: String(r.row), cells: [r.row + 2, rows?.[r.row]?.sku ?? '—', (r.reason ?? '').replace(/^unknown sku/, 'No product with this SKU').replace(/^unknown supplier/, 'Supplier not in your list').replace(/^costEur must.*/, 'The cost is not a number')] }))} />}
      </div>
    </Modal>
  )
}

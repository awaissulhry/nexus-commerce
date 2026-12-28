'use client'

/** Purchase orders › Import: a file with orders → what Nexus understood → drafts. Nothing is sent. */
import { useRef, useState } from 'react'
import { Download, FilePlus2 } from 'lucide-react'
import { Banner, FileDropzone, FileRow, Modal, SummaryTable, useNarrow, useToast } from '@/design-system/components'
import { Button, Pill } from '@/design-system/primitives'
import { useCommandKey, sendCommand } from '@/lib/command-key'
import { getBackendUrl } from '@/lib/backend-url'
import { typedCents } from '@/lib/typed-money'
import { ORDERS_API, request, wordsOf } from '../_buying/api'
import { amount, longDay, plural } from '../_buying/buyingWords'
import { readSheet, SHEET_MAX, SHEET_TYPES } from '../_buying/sheetFile'
import { canMake, goodLines, problemWords, SAMPLE, toServerCsv, type DayOrder, type ImportPreview, type ServerCsv } from './importModel'
import s from '../_buying/buying.module.css'

export function ImportOrders({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const narrow = useNarrow()
  const { toast } = useToast()
  const key = useCommandKey()
  const [file, setFile] = useState<{ name: string; size: number } | null>(null)
  const [csv, setCsv] = useState('')
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [failed, setFailed] = useState<Array<{ groupKey: string; error: string }>>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** "03/04/2027" is two days, and nothing in the file tells which one. */
  const [ask, setAsk] = useState<ServerCsv['ask']>(null)
  const [notRead, setNotRead] = useState<string[]>([])
  const sheet = useRef<string[][]>([])
  const turn = useRef(0)
  const take = async (f: File | undefined) => {
    if (!f) return
    const mine = ++turn.current
    setFile({ name: f.name, size: f.size }); setPreview(null); setError(null); setFailed([]); setBusy(true); setAsk(null); setNotRead([]); key.forget()
    try { sheet.current = await readSheet(f) } catch (e) { if (mine === turn.current) { setError(wordsOf(e)); setBusy(false) } return }
    if (mine === turn.current) await look(null)
  }
  const look = async (order: DayOrder | null) => {
    const mine = turn.current
    setBusy(true); setError(null)
    try {
      const { csv: text, problem, ask: two, notRead: left } = toServerCsv(sheet.current, typedCents, order)
      if (problem) throw new Error(problem)
      setAsk(two); setNotRead(left)
      if (two) return
      const read = await request<ImportPreview>('POST', `${ORDERS_API}/import-preview`, { csv: text })
      if (mine === turn.current) { setCsv(text); setPreview(read) }
    } catch (e) { if (mine === turn.current) setError(wordsOf(e)) } finally { if (mine === turn.current) setBusy(false) }
  }
  const make = async () => {
    setBusy(true); setError(null)
    try {
      const { response, body } = await sendCommand<{ created?: Array<{ poNumber: string }>; failed?: Array<{ groupKey: string; error: string }>; error?: string }>(key, `${getBackendUrl()}${ORDERS_API}/import`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv }) })
      if (!response.ok || !body?.created) throw new Error(body?.error ?? `Nexus answered ${response.status}.`)
      onDone()
      if (body.failed?.length) { setFailed(body.failed); setPreview(null); toast(`${plural(body.created.length, 'draft')} made, ${body.failed.length} not`, 'warning') } else { toast(`${plural(body.created.length, 'draft')} made. They stand in To send.`, 'success'); onClose() }
    } catch (e) { setError(wordsOf(e)) } finally { setBusy(false) }
  }
  const good = preview ? canMake(preview) : []
  const sample = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([SAMPLE], { type: 'text/csv' })); a.download = 'purchase-orders-example.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000) }
  return (
    <Modal open onClose={onClose} size="lg" initialFocus="dialog" busy={busy} title="Import purchase orders" subtitle="An Excel or CSV file. Every order becomes a draft. Nothing is sent."
      footer={<div className={s.foot}><Button touch={narrow} className={s.footAlone} onClick={sample}><Download size={13} aria-hidden /> Example file</Button><span className={s.grow} /><Button touch={narrow} onClick={onClose}>{failed.length ? 'Close' : 'Cancel'}</Button><Button variant="primary" touch={narrow} heldReason={busy ? 'One moment' : ask ? 'Say which day it is first' : !preview ? 'Pick a file first' : good.length ? null : 'No order in this file can be made'} onClick={() => void make()}><FilePlus2 size={14} aria-hidden /> {busy && preview ? 'Making…' : good.length ? `Make ${plural(good.length, 'draft')}` : 'Make drafts'}</Button></div>}>
      <div className={s.body}>
        {file ? <FileRow name={file.name} size={file.size} status={busy && !preview ? 'Reading…' : preview ? `${plural(preview.totalRows, 'line')}, ${plural(preview.groups.length, 'order')}` : undefined} tone={error ? 'danger' : 'neutral'} onRemove={() => { turn.current++; setFile(null); setPreview(null); setError(null); setFailed([]); setAsk(null); setNotRead([]) }} />
          : <FileDropzone onFiles={(files) => void take(files[0])} accept={SHEET_TYPES} maxBytes={SHEET_MAX} hint="Heads: SKU and Quantity. Better also: Order, Supplier, Cost, Currency, Date, Note." />}
        {error && <Banner tone="danger" title="This did not work">{error}</Banner>}
        {ask && <Banner tone="warning" title={`${ask.text}: which day is it?`} action={<span className={s.row}><Button size="sm" touch={narrow} onClick={() => void look('day')}>{longDay(ask.day)}</Button><Button size="sm" touch={narrow} onClick={() => void look('month')}>{longDay(ask.month)}</Button></span>}>The dates of this file read two ways. Your answer counts for all of them.</Banner>}
        {notRead.length > 0 && <Banner tone="warning" title={`${plural(notRead.length, 'price')} not read`}>{notRead.slice(0, 5).map((x) => <div key={x}>{x}</div>)}{notRead.length > 5 ? `and ${notRead.length - 5} more. ` : ''}These lines take the price of the supplier, or none.</Banner>}
        {failed.length > 0 && <Banner tone="danger" title={`${plural(failed.length, 'order')} could not be made`}>{failed.map((f) => <div key={f.groupKey}><b>{f.groupKey}</b>: {problemWords(f.error)}</div>)}</Banner>}
        {preview && (
          <SummaryTable label="What Nexus understood" stackOnPhone density="roomy" columns={['Order', 'Supplier', 'By', 'Lines', 'Pieces', 'Value', 'Look at']} align={[undefined, undefined, undefined, 'right', 'right', 'right', undefined]}
            rows={preview.groups.map((g) => {
              const lines = goodLines(g); const bad = g.lines.filter((l) => l.error)
              const words = [...(g.blocked ? [g.blocked] : []), ...g.groupErrors.map(problemWords), ...bad.slice(0, 3).map((l) => `${l.sku || 'A line'}: ${problemWords(l.error!)}`), ...(bad.length > 3 ? [`and ${bad.length - 3} more lines`] : [])]
              const unpriced = lines.filter((l) => !l.unitCostCents).length
              return { id: g.groupKey, cells: [<b key="o">{g.groupKey}</b>, g.supplierName ?? 'Not named', g.expectedDeliveryDate ? longDay(g.expectedDeliveryDate) : 'by their days', lines.length, lines.reduce((n, l) => n + l.quantityOrdered, 0), unpriced ? `their prices${g.currencyCode ? `, ${g.currencyCode}` : ''}` : !g.currencyCode ? 'currency not known' : amount(lines.reduce((n, l) => n + l.quantityOrdered * l.unitCostCents, 0), g.currencyCode), words.length ? <span key="w" className={`${s.stackLines} ${s.warn}`}>{words.map((x) => <span key={x}>{x}</span>)}</span> : <Pill key="ok" tone="success" size="sm" dot>Good</Pill>] }
            })} />
        )}
      </div>
    </Modal>
  )
}

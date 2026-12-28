'use client'

/** New products › one idea › Spec: size chart, materials, colours, how it is made. Saved when you leave a field. */
import { useState, type CSSProperties } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Card, Field } from '@/design-system/components'
import { Button, Input, Textarea } from '@/design-system/primitives'
import { fullRows, SIZE_STARTS, type Colour, type Material, type Project, type SizeChart } from './projectTypes'
import s from '../_buying/buying.module.css'
import w from './projectSpec.module.css'

export function ProjectSpec({ p, narrow, readOnly, onSave }: { p: Project; narrow: boolean; readOnly: boolean; onSave: (body: Record<string, unknown>) => void }) {
  const [notes, setNotes] = useState<string | null>(null)
  return (
    <>
      <Chart value={p.sizeChart} narrow={narrow} readOnly={readOnly} onSave={(sizeChart) => onSave({ sizeChart })} />
      <div className={s.half}>
        <Rows<Material> title="Materials" words="What the factory buys." empty={{ component: '', material: '', spec: '' }} add="Add material" fields={[['component', 'Part', 'Outside'], ['material', 'Material', 'Polyester 600D'], ['spec', 'Quality', '240 g/m²']]} value={p.materials} narrow={narrow} readOnly={readOnly} onSave={(materials) => onSave({ materials })} />
        <Rows<Colour> title="Colours" words="With the Pantone number, or a colour from the screen." empty={{ name: '', pantone: '', hex: '#000000' }} add="Add colour" fields={[['name', 'Colour', 'Black'], ['pantone', 'Pantone', '426 C'], ['hex', 'On the screen', '#000000']]} value={p.colorways} narrow={narrow} readOnly={readOnly} onSave={(colorways) => onSave({ colorways })} />
      </div>
      <Card header="How it is made"><Textarea aria-label="How it is made" rows={5} maxLength={8000} readOnly={readOnly} placeholder="Seams, reinforcement, packing, labels" value={notes ?? p.specNotes ?? ''} onChange={(e) => setNotes(e.target.value)} onBlur={() => { if (notes !== null && notes !== (p.specNotes ?? '')) onSave({ specNotes: notes }); setNotes(null) }} /></Card>
    </>
  )
}

/** A short table of text fields; the last empty row is not saved. */
function Rows<T extends object>({ title, words, empty, add, fields, value, narrow, readOnly, onSave }: { title: string; words: string; empty: T; add: string; fields: Array<[keyof T & string, string, string]>; value: T[] | null; narrow: boolean; readOnly: boolean; onSave: (rows: T[]) => void }) {
  const [rows, setRows] = useState<T[]>(value ?? [])
  const [saved, setSaved] = useState(JSON.stringify(fullRows(value ?? [])))
  const save = (next: T[]) => { const full = fullRows(next); const now = JSON.stringify(full); if (now !== saved) { setSaved(now); onSave(full) } }
  const type = (i: number, key: string, text: string) => setRows((all) => all.map((r, k) => (k === i ? { ...r, [key]: text } : r)))
  return (
    <Card header={title} description={words} headerAction={<Button size="sm" touch={narrow} heldReason={readOnly ? 'You may look, not change' : null} onClick={() => setRows((r) => [...r, { ...empty }])}><Plus size={13} aria-hidden /> {add}</Button>}>
      {rows.length === 0 ? <span className={s.muted}>Nothing yet.</span> : (
        <div className={s.col}>
          {rows.map((r, i) => (
            <div key={i} className={w.line}>
              {fields.map(([key, label, placeholder]) => <Input key={key} size="sm" touch={narrow} readOnly={readOnly} aria-label={`${label}, line ${i + 1}`} placeholder={placeholder} maxLength={300} leadingIcon={key === 'hex' ? <span className={w.dot} style={{ background: /^#[0-9a-f]{3,8}$/i.test(String((r as Record<string, unknown>)[key] ?? '')) ? String((r as Record<string, unknown>)[key]) : 'transparent' }} /> : undefined} value={String((r as Record<string, unknown>)[key] ?? '')} onChange={(e) => type(i, key, e.target.value)} onBlur={() => save(rows)} />)}
              <Button variant="quiet" size="sm" touch={narrow} heldReason={readOnly ? 'You may look, not change' : null} aria-label={`Remove line ${i + 1} of ${title}`} onClick={() => { const next = rows.filter((_, k) => k !== i); setRows(next); save(next) }}><Trash2 size={13} aria-hidden /></Button>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

function Chart({ value, narrow, readOnly, onSave }: { value: SizeChart | null; narrow: boolean; readOnly: boolean; onSave: (c: SizeChart) => void }) {
  const [chart, setChart] = useState<SizeChart>(value ?? { columns: ['Chest', 'Length'], rows: [], tolerance: '' })
  const [saved, setSaved] = useState(JSON.stringify(value))
  const [adding, setAdding] = useState({ column: '', size: '' })
  const save = (next: SizeChart) => { const now = JSON.stringify(next); if (now !== saved) { setSaved(now); onSave(next) } }
  const put = (next: SizeChart) => { setChart(next); save(next) }
  const column = () => { const name = adding.column.trim(); if (name) { put({ ...chart, columns: [...chart.columns, name], rows: chart.rows.map((r) => ({ ...r, values: [...r.values, ''] })) }); setAdding((a) => ({ ...a, column: '' })) } }
  const size = () => { const names = adding.size.split(/[\s,;]+/).filter((x) => x && !chart.rows.some((r) => r.size === x)); if (names.length) { put({ ...chart, rows: [...chart.rows, ...names.map((x) => ({ size: x, values: chart.columns.map(() => '') }))] }); setAdding((a) => ({ ...a, size: '' })) } }
  const held = readOnly ? 'You may look, not change' : null
  return (
    <Card header="Size chart" description="In centimetres. The factory cuts after these numbers.">
      <div className={s.col}>
        {chart.rows.length === 0 && !readOnly && <div className={s.tools}><span className={s.muted}>Start with</span>{SIZE_STARTS.map(([name, sizes]) => <Button key={name} size="sm" touch={narrow} onClick={() => put({ ...chart, rows: sizes.map((x) => ({ size: x, values: chart.columns.map(() => '') })) })}>{name}</Button>)}</div>}
        {chart.rows.length > 0 && (
          <div className={w.scroll}>
            <div role="table" aria-label="Size chart" className={w.chart} style={{ '--measures': chart.columns.length } as CSSProperties}>
              <div role="row"><b role="columnheader">Size</b>{chart.columns.map((c, i) => <span role="columnheader" key={i} className={s.row}><Input size="sm" touch={narrow} readOnly={readOnly} aria-label={`Name of measure ${i + 1}`} value={c} maxLength={60} onChange={(e) => setChart({ ...chart, columns: chart.columns.map((x, k) => (k === i ? e.target.value : x)) })} onBlur={() => save(chart)} /><Button variant="quiet" size="sm" heldReason={held} aria-label={`Remove measure ${c}`} onClick={() => put({ ...chart, columns: chart.columns.filter((_, k) => k !== i), rows: chart.rows.map((r) => ({ ...r, values: r.values.filter((_, k) => k !== i) })) })}><Trash2 size={12} aria-hidden /></Button></span>)}<span role="columnheader" aria-label="Remove" /></div>
              {chart.rows.map((r, ri) => (
                <div role="row" key={r.size + ri}>
                  <b role="rowheader">{r.size}</b>
                  {chart.columns.map((c, ci) => <span role="cell" key={ci}><Input size="sm" touch={narrow} inputMode="decimal" readOnly={readOnly} aria-label={`${c}, size ${r.size}`} value={r.values[ci] ?? ''} maxLength={20} onChange={(e) => setChart({ ...chart, rows: chart.rows.map((x, k) => (k === ri ? { ...x, values: chart.columns.map((_, v) => (v === ci ? e.target.value : x.values[v] ?? '')) } : x)) })} onBlur={() => save(chart)} /></span>)}
                  <span role="cell"><Button variant="quiet" size="sm" touch={narrow} heldReason={held} aria-label={`Remove size ${r.size}`} onClick={() => put({ ...chart, rows: chart.rows.filter((_, k) => k !== ri) })}><Trash2 size={12} aria-hidden /></Button></span>
                </div>
              ))}
            </div>
          </div>
        )}
        {!readOnly && (
          <div className={s.fields}>
            <Field label="Add sizes"><span className={s.row}><Input size="sm" touch={narrow} placeholder="S M L" value={adding.size} onChange={(e) => setAdding((a) => ({ ...a, size: e.target.value }))} onKeyDown={(e) => { if (e.key === 'Enter') size() }} /><Button size="sm" touch={narrow} heldReason={adding.size.trim() ? null : 'Write a size first'} onClick={size}>Add</Button></span></Field>
            <Field label="Add a measure"><span className={s.row}><Input size="sm" touch={narrow} placeholder="Sleeve" value={adding.column} onChange={(e) => setAdding((a) => ({ ...a, column: e.target.value }))} onKeyDown={(e) => { if (e.key === 'Enter') column() }} /><Button size="sm" touch={narrow} heldReason={adding.column.trim() ? null : 'Write its name first'} onClick={column}>Add</Button></span></Field>
            <Field label="May differ by"><Input size="sm" touch={narrow} placeholder="± 1 cm" value={chart.tolerance ?? ''} maxLength={60} onChange={(e) => setChart({ ...chart, tolerance: e.target.value })} onBlur={() => save(chart)} /></Field>
          </div>
        )}
      </div>
    </Card>
  )
}

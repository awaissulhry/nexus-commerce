'use client'

/**
 * ISR v2 ST-12 — the Slow movers dialogs (DS Modal; Esc closes, the focus goes back to the button that opened it).
 *
 *   MarkdownDialog   "Suggest a markdown": a note in Nexus with the % (default 10); it changes no price.
 *   MarkDialog       "Mark for write-off": a note in Nexus with the reason; it books no stock.
 * The write-off itself is Overview's Adjust dialog (../_overview/StockBulk, `writeOff`).
 */
import { useState } from 'react'
import { Info } from 'lucide-react'
import { Banner, Field, Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { markWriteOff, suggestMarkdown } from './insightsApi'
import type { SlowRow } from './insightsModel'
import s from './insights.module.css'

export function MarkdownDialog({ row, userId, onClose, onDone }: { row: SlowRow; userId: string | null; onClose: () => void; onDone: (words: string) => void }) {
  const [pct, setPct] = useState('10')
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const v = Number(pct.trim().replace(',', '.') || Number.NaN)
  const held = busy ? 'Sending…' : !Number.isFinite(v) || v <= 0 || v >= 100 ? 'Type a markdown between 1 and 99 %.' : null
  const go = async () => {
    if (held) return
    setBusy(true)
    setRefusal(null)
    const a = await suggestMarkdown(row.id, v, userId)
    setBusy(false)
    if (a.ok) onDone(`Markdown of ${v} % suggested for ${row.sku}. No price changed.`)
    else setRefusal(a.error)
  }
  return (
    <Modal open onClose={onClose} size="sm" title={`Suggest a markdown for ${row.sku}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void go()}>Suggest {Number.isFinite(v) && v > 0 ? `−${v} %` : ''}</Button></>}>
      <form className={s.form} onSubmit={(e) => { e.preventDefault(); void go() }}>
        {refusal && <Banner tone="danger" title={refusal} onDismiss={() => setRefusal(null)} />}
        <Field label="Markdown (%)"><Input inputMode="decimal" autoFocus value={pct} onChange={(e) => setPct(e.target.value)} aria-label="Markdown in per cent" /></Field>
        <p className={s.note}><Info size={13} aria-hidden /><span>Sends a note to your Nexus notifications that links to Pricing. It changes no price: prices change in Pricing, with its own checks.</span></p>
      </form>
    </Modal>
  )
}

export function MarkDialog({ row, userId, onClose, onDone }: { row: SlowRow; userId: string | null; onClose: () => void; onDone: (words: string) => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const go = async () => {
    if (busy) return
    setBusy(true)
    setRefusal(null)
    const a = await markWriteOff(row.id, reason, userId)
    setBusy(false)
    if (a.ok) onDone(`${row.sku} marked for write-off. No stock changed.`)
    else setRefusal(a.error)
  }
  return (
    <Modal open onClose={onClose} size="sm" title={`Mark ${row.sku} for write-off?`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={busy ? 'Marking…' : null} onClick={() => void go()}>Mark for write-off</Button></>}>
      <form className={s.form} onSubmit={(e) => { e.preventDefault(); void go() }}>
        {refusal && <Banner tone="danger" title={refusal} onDismiss={() => setRefusal(null)} />}
        <Field label="Why (optional)"><Input autoFocus value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} aria-label="Why" /></Field>
        <p className={s.note}><Info size={13} aria-hidden /><span>Sends a write-off note to your Nexus notifications. It books no stock.</span></p>
      </form>
    </Modal>
  )
}

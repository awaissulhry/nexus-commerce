'use client'

/**
 * The SKUs card's list and its tools (FNSKU labels plan §2 SKUs card, PR 7): the lines in print order in a DS OrderedList
 * (drag, or the grip and ↑ ↓), each with a Checkbox for the bulk tools; the selected line shows its FNSKU field (typing
 * locks it, clearing unlocks it, the old format hints). The Add tools: Search (the page's search field), Paste, Scan.
 */
import { useId, useState } from 'react'

import { Field, OrderedList, Thumbnail } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/grid'
import { Button, Checkbox, Input, NumberStepper, Tag, Textarea } from '@/design-system/primitives'

import {
  PAGE_COPY, SKU_TOOLS_COPY, fnskuHint, lineWords, qtyOf, type LabelLine,
} from './fnskuLabelsModel'
import s from './fnskuLabels.module.css'

const T = SKU_TOOLS_COPY

/** One line: its check, picture, words (a press selects it), tag and quantity. */
function Line({ l, sel, checked, onPick, onQty, onCheck }: {
  l: LabelLine; sel: boolean; checked?: boolean
  onPick: (sku: string) => void; onQty: (sku: string, n: number) => void; onCheck?: (sku: string, on: boolean) => void
}) {
  const w = lineWords(l)
  return (
    <div className={s.line} data-selected={sel ? 'true' : undefined}>
      {onCheck && <Checkbox checked={!!checked} aria-label={T.select(l.sku)} onChange={(e) => onCheck(l.sku, e.target.checked)} />}
      <Thumbnail src={l.imageUrl} alt={w.title} hoverPreview={false} />
      <Button variant="quiet" size="sm" wrap className={s.pick} aria-pressed={sel} onClick={() => onPick(l.sku)}>
        <span className={s.pickText}>
          <span className={s.title}>{w.title}</span>
          <span className={`${s.muted} ${s.sub}`}>
            <span className="nds-cell-sku">{w.sku}</span> · <span className={w.missing ? s.warn : 'nds-cell-sku'}>{w.fnsku}</span>
            {l.manuallyEdited && l.fnsku ? <> · {T.locked}</> : null}
          </span>
        </span>
      </Button>
      {w.tag && <Tag tone="neutral">{w.tag}</Tag>}
      <NumberStepper
        size="sm"
        className={s.qty}
        value={w.qty}
        min={0}
        onChange={(n) => onQty(l.sku, qtyOf(n))}
        aria-label={PAGE_COPY.qty(l.sku)}
        decrementLabel={PAGE_COPY.fewer(l.sku)}
        incrementLabel={PAGE_COPY.more(l.sku)}
      />
    </div>
  )
}

/** The selected line's FNSKU: typed it locks, cleared it is read again; the old designer's format hint under it. */
export function FnskuField({ line, onFnsku }: { line: LabelLine; onFnsku: (sku: string, value: string) => void }) {
  const [draft, setDraft] = useState<{ sku: string; value: string } | null>(null)
  const value = draft?.sku === line.sku ? draft.value : line.fnsku
  const hint = fnskuHint(value)
  const commit = () => {
    if (draft?.sku !== line.sku) return
    if (draft.value.trim().toUpperCase() !== line.fnsku) onFnsku(line.sku, draft.value)
    setDraft(null)
  }
  return (
    <Field label={`${T.fnsku} · ${line.sku}`} error={hint ?? undefined} hint={line.manuallyEdited && line.fnsku ? T.fnskuLocked : undefined}>
      <Input
        size="sm"
        className="nds-cell-sku"
        value={value}
        maxLength={20}
        spellCheck={false}
        autoComplete="off"
        placeholder="X00…"
        onChange={(e) => setDraft({ sku: line.sku, value: e.target.value.toUpperCase() })}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit() } else if (e.key === 'Escape') setDraft(null) }}
      />
    </Field>
  )
}

export function SkuList({ lines, sel, onPick, onQty, checked, onCheck, onOrder, onFnsku }: {
  lines: readonly LabelLine[]
  sel: string | null
  onPick: (sku: string) => void
  onQty: (sku: string, n: number) => void
  /** The bulk tools' checks (plan PR 7); without them the lines have no Checkbox. */
  checked?: ReadonlySet<string>
  onCheck?: (sku: string, on: boolean) => void
  /** A new print order (the shown SKUs); without it the list does not reorder. */
  onOrder?: (skus: string[]) => void
  /** The selected line's FNSKU, typed; without it no field shows. */
  onFnsku?: (sku: string, value: string) => void
}) {
  const bySku = new Map(lines.map((l) => [l.sku, l]))
  const selected = sel ? bySku.get(sel) ?? null : null
  const line = (sku: string) => {
    const l = bySku.get(sku)
    return l ? <Line l={l} sel={sku === sel} checked={checked?.has(sku)} onPick={onPick} onQty={onQty} onCheck={onCheck} /> : null
  }
  return (
    <GridDensityProvider value="compact">
      {onOrder && lines.length > 1 ? (
        <div className={s.list}>
          <OrderedList
            label={PAGE_COPY.listLabel}
            items={lines.map((l) => l.sku)}
            onChange={onOrder}
            itemLabel={(sku) => lineWords(bySku.get(sku) ?? { ...lines[0], sku }).title}
            keyboardGrip
            compact
            renderItem={line}
          />
        </div>
      ) : (
        <ul className={s.list} aria-label={PAGE_COPY.listLabel}>
          {lines.map((l) => <li key={l.sku}>{line(l.sku)}</li>)}
        </ul>
      )}
      {selected && onFnsku && <div className={s.fnskuEdit}><FnskuField line={selected} onFnsku={onFnsku} /></div>}
    </GridDensityProvider>
  )
}

/** Paste: SKUs, one per line or comma; Add reads them with the page's market and says "Added N, skipped M". */
export function PasteSkus({ onAdd, said }: { onAdd: (text: string) => void; said: string | null }) {
  const [text, setText] = useState('')
  const id = useId()
  return (
    <div className={s.addTool}>
      <Field label={T.pasteLabel}>
        <Textarea id={id} rows={4} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      </Field>
      <div className={s.addRow}>
        <Button size="sm" heldReason={text.trim() ? undefined : T.pasteEmpty} onClick={() => { onAdd(text); setText('') }}>{T.pasteAdd}</Button>
        {said && <span className={s.muted} role="status">{said}</span>}
      </div>
    </div>
  )
}

/** Scan: a scanner types the code and Enter. */
export function ScanSku({ onScan, said }: { onScan: (code: string) => void; said: string | null }) {
  const [code, setCode] = useState('')
  return (
    <div className={s.addTool}>
      <Field label={T.scanLabel} hint={T.scanHint}>
        <Input
          size="sm"
          value={code}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && code.trim()) { e.preventDefault(); onScan(code); setCode('') } }}
        />
      </Field>
      {said && <span className={s.muted} role="status">{said}</span>}
    </div>
  )
}

'use client'

/**
 * The Template card's Rows section (FNSKU labels plan §2 Rows, the old designer's per-row editor): the rows on the label,
 * top to bottom, in a DS OrderedList (drag, or the grip and ↑ ↓). Each row: badge text, what it shows (product name,
 * colour, size, gender, SKU, ASIN or custom text), show, size, case and bold; Add row and Remove.
 */
import { Plus, X } from 'lucide-react'

import { Field, OrderedList } from '@/design-system/components'
import { Button, Input, NumberStepper, Select, Toggle, ToolbarButton } from '@/design-system/primitives'

import {
  ROW_CASES, ROW_SOURCES, SECTION_COPY, addRow, pctOf, removeRow, reorderRows, rowName, rowsOf, scaleOf, updateRow,
  type TemplateLook,
} from './fnskuLabelsModel'
import type { LookUpdate } from './TemplateSections'
import s from './fnskuLabels.module.css'

const C = SECTION_COPY

export function RowsEditor({ look, onLook }: { look: TemplateLook | null; onLook: LookUpdate }) {
  const rows = rowsOf(look)
  const byId = new Map(rows.map((r) => [r.id, r]))
  return (
    <div className={s.settings}>
      <OrderedList
        label={C.rowsLabel}
        items={rows.map((r) => r.id)}
        onChange={(ids) => onLook((prev) => reorderRows(prev, ids))}
        itemLabel={(id) => (byId.get(id) ? rowName(byId.get(id)!) : id)}
        keyboardGrip
        liveDrag
        renderTrailing={(id) => (
          <ToolbarButton
            icon={<X size={14} aria-hidden />}
            label={C.removeRow(byId.get(id) ? rowName(byId.get(id)!) : id)}
            tooltip={false}
            onClick={() => onLook((prev) => removeRow(prev, id))}
          />
        )}
        renderItem={(id) => {
          const r = byId.get(id)
          if (!r) return null
          const set = (patch: Parameters<typeof updateRow>[2]) => onLook((prev) => updateRow(prev, id, patch))
          return (
            <div className={s.rowEdit} data-row={id}>
              <div className={s.pair}>
                <Field label={C.badge}>
                  <Input size="sm" maxLength={12} value={r.badgeText ?? ''} onChange={(e) => set({ badgeText: e.target.value })} />
                </Field>
                <Field label={C.rowCase}>
                  <Select size="sm" value={r.textTransform ?? 'uppercase'} onChange={(e) => set({ textTransform: e.target.value })}>
                    {ROW_CASES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </Select>
                </Field>
              </div>
              <Field label={C.source}>
                <Select size="sm" value={r.valueSource ?? 'productName'} onChange={(e) => set({ valueSource: e.target.value })}>
                  {ROW_SOURCES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
              </Field>
              {r.valueSource === 'custom' && (
                <Field label={C.customText}>
                  <Input size="sm" value={r.customValue ?? ''} onChange={(e) => set({ customValue: e.target.value })} />
                </Field>
              )}
              <div className={s.toggles}>
                <Field label={C.rowSize}>
                  <NumberStepper
                    className={s.stepper} size="sm" value={pctOf(r.fontScale)} min={50} max={200} step={5} suffix="%"
                    onChange={(n) => { if (Number.isFinite(n)) set({ fontScale: scaleOf(n) }) }}
                    decrementLabel={`Smaller ${rowName(r)}`} incrementLabel={`Bigger ${rowName(r)}`}
                  />
                </Field>
                <span className={s.switchRow}>
                  <span id={`fnsku-row-show-${id}`}>{C.showRow}</span>
                  <Toggle size="sm" checked={r.show !== false} aria-labelledby={`fnsku-row-show-${id}`} onChange={(on) => set({ show: on })} />
                </span>
                <span className={s.switchRow}>
                  <span id={`fnsku-row-bold-${id}`}>{C.bold}</span>
                  <Toggle size="sm" checked={r.boldValue !== false} aria-labelledby={`fnsku-row-bold-${id}`} onChange={(on) => set({ boldValue: on })} />
                </span>
              </div>
            </div>
          )
        }}
      />
      <Button size="sm" onClick={() => onLook((prev) => addRow(prev))}><Plus size={13} aria-hidden /> {C.addRow}</Button>
    </div>
  )
}

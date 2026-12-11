'use client'

/**
 * The Template card's option sections (FNSKU labels plan §2, Owner D3: collapsible DS Disclosure sections inside the
 * Template card, so the preview stays in view beside them): Size & layout · Text & fonts · Barcode · Logo. Every option
 * of the old designer, in DS parts only; each change shows at once in the preview and goes into the PDF and the ZPL.
 * Size & layout starts open, the rest closed (plan §6: the card gets long).
 */
import { useId, useState, type ReactNode } from 'react'

import { Banner, Disclosure, Field } from '@/design-system/components'
import { Button, Input, NumberStepper, SegmentedControl, Select, Tag, Toggle } from '@/design-system/primitives'

import {
  AMAZON_ASKS, CUSTOM_CONDITION, CUSTOM_SIZE, DPIS, FBA_CONDITIONS, FONTS, LAYOUTS, SECTION_COPY, SIZE_MAX_MM, SIZE_MIN_MM,
  conditionChoice, fontOf, isCustomSize, lookValue, pctOf, scaleOf, sizeOf, sizeOptions, sizeValue, withCustomSize, withLook,
  perSheetWords, sheetColChoices, sheetColsValue, withSize, type BarsReadout, type TemplateLook,
} from './fnskuLabelsModel'
import { RowsEditor } from './RowsEditor'
import s from './fnskuLabels.module.css'

export type LookUpdate = (update: (prev: TemplateLook | null) => TemplateLook) => void

const C = SECTION_COPY

/** A switch with its words at the left (board .kit-tog), and a warning under it when given. */
function SwitchRow({ label, checked, onChange, warn }: { label: string; checked: boolean; onChange: (on: boolean) => void; warn?: string }) {
  const id = useId()
  return (
    <div className={s.switchBlock}>
      <div className={s.switchRow}>
        <span id={id}>{label}</span>
        <Toggle size="sm" checked={checked} aria-labelledby={id} onChange={onChange} />
      </div>
      {warn && <span className={`${s.warn} ${s.hintLine}`}>{warn}</span>}
    </div>
  )
}

/** A number setting: a DS NumberStepper in a Field, clamped by the stepper. */
function Num({ label, value, min, max, step, suffix, hint, onChange }: {
  label: string; value: number; min: number; max: number; step?: number; suffix?: string; hint?: ReactNode; onChange: (n: number) => void
}) {
  return (
    <Field label={label} hint={hint}>
      <NumberStepper
        className={s.stepper}
        size="sm"
        value={value}
        min={min}
        max={max}
        step={step}
        suffix={suffix}
        onChange={(n) => { if (Number.isFinite(n)) onChange(Math.max(min, Math.min(max, n))) }}
        decrementLabel={`Lower ${label.toLowerCase()}`}
        incrementLabel={`Raise ${label.toLowerCase()}`}
      />
    </Field>
  )
}

export function TemplateSections({ look, onLook, readout, onSize, onFill, fillHeld }: {
  look: TemplateLook | null
  onLook: LookUpdate
  /** "Fill N sheets": sets the quantities so the labels fill N A4 sheets. */
  onFill?: (sheets: number) => void
  /** Why Fill waits (nothing to fill with), else undefined. */
  fillHeld?: string
  /** The barcode's readout from the preview's geometry (the selected SKU), else null. */
  readout: BarsReadout | null
  /** A size picked in the select (the page's handler, which also keeps the custom steppers' state). */
  onSize: (value: string) => void
}) {
  const set = (patch: Partial<TemplateLook>) => onLook((prev) => withLook(prev, patch))
  const z = sizeOf(look)
  const custom = isCustomSize(look) || look?.labelSize?.preset === CUSTOM_SIZE
  const twoCol = look?.layout !== 'stacked'
  const showSize = lookValue(look, 'showSizeBox') !== false
  const showTitle = lookValue(look, 'showListingTitle') !== false
  const showCond = lookValue(look, 'showCondition') !== false
  const smart = lookValue(look, 'titleTruncationMode') === 'smart'
  const condChoice = conditionChoice(look)
  const [fillN, setFillN] = useState(1)
  return (
    <div className={s.sections}>
      <Disclosure summary={C.sizeLayout} open>
        <div className={s.settings}>
          <Field label="Label size">
            <Select size="sm" value={custom ? CUSTOM_SIZE : sizeValue(look)} onChange={(e) => onSize(e.target.value)}>
              {sizeOptions(look).filter((o) => !o.label.endsWith('(this template)')).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              <option value={CUSTOM_SIZE}>{C.custom}</option>
            </Select>
          </Field>
          {custom && (
            <div className={s.pair}>
              <Num label={C.width} value={z.widthMm} min={SIZE_MIN_MM} max={SIZE_MAX_MM} step={0.5} suffix="mm" onChange={(n) => onLook((prev) => withCustomSize(prev, 'widthMm', n))} />
              <Num label={C.height} value={z.heightMm} min={SIZE_MIN_MM} max={SIZE_MAX_MM} step={0.5} suffix="mm" onChange={(n) => onLook((prev) => withCustomSize(prev, 'heightMm', n))} />
            </div>
          )}
          <Field label={C.layout}>
            <SegmentedControl
              size="sm"
              ariaLabel={C.layout}
              options={LAYOUTS.map((l) => ({ value: l.value, label: l.label }))}
              value={twoCol ? 'two-column' : 'stacked'}
              onChange={(v) => set({ layout: v === 'stacked' ? 'stacked' : 'two-column' })}
            />
          </Field>
          {twoCol && <Num label={C.split} value={lookValue(look, 'columnSplitPct')} min={15} max={55} suffix="%" onChange={(n) => set({ columnSplitPct: n })} />}
          <Num label={C.padding} value={lookValue(look, 'paddingMm')} min={0} max={5} step={0.5} suffix="mm" onChange={(n) => set({ paddingMm: n })} />
          <Num label={C.radius} value={lookValue(look, 'labelRadiusMm')} min={0} max={12} step={0.5} suffix="mm" onChange={(n) => set({ labelRadiusMm: n })} />
          {twoCol && <SwitchRow label={C.divider} checked={lookValue(look, 'showColumnDivider') !== false} onChange={(on) => set({ showColumnDivider: on })} />}
          <Field label={C.printer} hint={C.printerHint}>
            <Select size="sm" value={String(look?.dpi === 300 ? 300 : 203)} onChange={(e) => set({ dpi: e.target.value === '300' ? 300 : 203 })}>
              {DPIS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
            </Select>
          </Field>
        </div>
      </Disclosure>

      <Disclosure summary={C.text}>
        <div className={s.settings}>
          <Field label={C.font}>
            <Select size="sm" value={fontOf(look)} onChange={(e) => set({ fontFamily: e.target.value })}>
              {FONTS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
            </Select>
          </Field>
          <Num label={C.badgeSize} value={pctOf(look?.badgeFontScale)} min={50} max={200} step={5} suffix="%" onChange={(n) => set({ badgeFontScale: scaleOf(n) })} />
          <Num label={C.valueSize} value={pctOf(look?.valueFontScale)} min={50} max={200} step={5} suffix="%" onChange={(n) => set({ valueFontScale: scaleOf(n) })} />
          <Num label={C.fnskuSize} value={pctOf(look?.fnskuTextScale)} min={50} max={200} step={5} suffix="%" onChange={(n) => set({ fnskuTextScale: scaleOf(n) })} />

          <SwitchRow label={C.sizeBox} checked={showSize} onChange={(on) => set({ showSizeBox: on })} />
          {showSize && (
            <>
              <Field label={C.sizeBoxLabel}>
                <Input size="sm" maxLength={8} value={look?.sizeBoxLabel ?? 'SIZE'} onChange={(e) => set({ sizeBoxLabel: e.target.value.slice(0, 8) })} />
              </Field>
              <Num label={C.sizeHeader} value={pctOf(look?.sizeHeaderScale)} min={50} max={200} step={5} suffix="%" onChange={(n) => set({ sizeHeaderScale: scaleOf(n) })} />
              <Num label={C.sizeValue} value={pctOf(look?.sizeValueScale)} min={50} max={200} step={5} suffix="%" onChange={(n) => set({ sizeValueScale: scaleOf(n) })} />
            </>
          )}

          <SwitchRow label={C.title} checked={showTitle} onChange={(on) => set({ showListingTitle: on })} warn={showTitle ? undefined : AMAZON_ASKS} />
          {showTitle && (
            <>
              <Field label={C.truncation}>
                <SegmentedControl
                  size="sm"
                  ariaLabel={C.truncation}
                  options={[{ value: 'lines', label: C.truncLines }, { value: 'smart', label: C.truncSmart }]}
                  value={smart ? 'smart' : 'lines'}
                  onChange={(v) => set({ titleTruncationMode: v === 'smart' ? 'smart' : 'lines' })}
                />
              </Field>
              {smart ? (
                <div className={s.pair}>
                  <Num label={C.firstWords} value={lookValue(look, 'titleFirstWords')} min={1} max={10} onChange={(n) => set({ titleFirstWords: n })} />
                  <Num label={C.lastWords} value={lookValue(look, 'titleLastWords')} min={1} max={10} onChange={(n) => set({ titleLastWords: n })} />
                </div>
              ) : (
                <Num label={C.titleLines} value={lookValue(look, 'listingTitleLines')} min={1} max={4} onChange={(n) => set({ listingTitleLines: n })} />
              )}
              <Num label={C.titleSize} value={pctOf(look?.listingTitleScale)} min={50} max={200} step={5} suffix="%" onChange={(n) => set({ listingTitleScale: scaleOf(n) })} />
            </>
          )}

          <SwitchRow label={C.condition} checked={showCond} onChange={(on) => set({ showCondition: on })} warn={showCond ? undefined : AMAZON_ASKS} />
          {showCond && (
            <>
              <Field label={C.conditionWord}>
                <Select size="sm" value={condChoice} onChange={(e) => set({ condition: e.target.value === CUSTOM_CONDITION ? '' : e.target.value })}>
                  {FBA_CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                  <option value={CUSTOM_CONDITION}>{C.custom}</option>
                </Select>
              </Field>
              {condChoice === CUSTOM_CONDITION && (
                <Field label={C.customCondition} hint="Amazon expects one of its condition words: a word of your own is for your own use.">
                  <Input size="sm" value={look?.condition ?? ''} placeholder="Custom condition" onChange={(e) => set({ condition: e.target.value })} />
                </Field>
              )}
              <Num label={C.conditionSize} value={pctOf(look?.conditionScale)} min={50} max={200} step={5} suffix="%" onChange={(n) => set({ conditionScale: scaleOf(n) })} />
            </>
          )}
        </div>
      </Disclosure>

      <Disclosure summary={C.rows}>
        <RowsEditor look={look} onLook={onLook} />
      </Disclosure>

      <Disclosure summary={C.barcode}>
        <div className={s.settings}>
          <Num label={C.barHeight} value={lookValue(look, 'barcodeHeightPct')} min={10} max={55} suffix="%" onChange={(n) => set({ barcodeHeightPct: n })} />
          <Num label={C.barWidth} value={lookValue(look, 'barcodeWidthPct')} min={20} max={200} step={5} suffix="%" hint={twoCol ? C.barWidthHint : undefined} onChange={(n) => set({ barcodeWidthPct: n })} />
          {readout && <span className={s.readout} data-readout>{readout.text}</span>}
          {readout?.warn && <Banner tone="warning" title="These bars may not scan">{readout.warn}</Banner>}
        </div>
      </Disclosure>

      <Disclosure summary={C.logo}>
        <div className={s.settings}>
          <SwitchRow label={C.logoShow} checked={lookValue(look, 'showLogo') !== false} onChange={(on) => set({ showLogo: on })} />
          {lookValue(look, 'showLogo') !== false && (
            <>
              <Field label={C.logoUrl} hint={C.logoUrlHint}>
                <Input size="sm" type="url" value={look?.logoUrl ?? ''} placeholder="https://…" onChange={(e) => set({ logoUrl: e.target.value.trim() })} />
              </Field>
              <Num label={C.logoHeight} value={lookValue(look, 'logoHeightPct')} min={10} max={40} suffix="%" onChange={(n) => set({ logoHeightPct: n })} />
            </>
          )}
        </div>
      </Disclosure>
      <Disclosure summary={C.sheets}>
        <div className={s.settings}>
          <Tag tone="neutral">{perSheetWords(look)}</Tag>
          <Field label={C.sheetCols} hint={C.sheetColsHint}>
            <Select size="sm" value={sheetColsValue(look)} onChange={(e) => set({ sheetCols: e.target.value ? Number(e.target.value) : undefined })}>
              {sheetColChoices(look).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
          <div className={s.pair}>
            <Num label={C.sheetMargin} value={look?.sheetMarginMm ?? 5} min={0} max={20} step={0.5} suffix="mm" onChange={(n) => set({ sheetMarginMm: n })} />
            <Num label={C.sheetGap} value={look?.sheetGapMm ?? 2} min={0} max={10} step={0.5} suffix="mm" onChange={(n) => set({ sheetGapMm: n })} />
          </div>
          <SwitchRow label={C.cropMarks} checked={look?.showCropMarks === true} onChange={(on) => set({ showCropMarks: on })} />
          {onFill && (
            <div className={s.fillRow}>
              <Num label={C.fillN} value={fillN} min={1} max={99} onChange={setFillN} />
              <Button size="sm" heldReason={fillHeld} onClick={() => onFill(fillN)}>{C.fill(fillN)}</Button>
            </div>
          )}
        </div>
      </Disclosure>
    </div>
  )
}

/** The size select's handler: a preset sets the size; "Custom…" keeps the size and shows the W / H steppers. */
export function sizeChange(onLook: LookUpdate, value: string) {
  if (value === CUSTOM_SIZE) {
    onLook((prev) => {
      const z = sizeOf(prev)
      return withLook(prev, { labelSize: { ...(prev?.labelSize ?? {}), widthMm: z.widthMm, heightMm: z.heightMm, preset: CUSTOM_SIZE } })
    })
    return
  }
  onLook((prev) => withSize(prev, value))
}

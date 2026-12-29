'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronRight, CircleHelp, FileText, Ruler } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, FilterChip, Pill, Select } from '@nexus/ui/primitives'
import { EditModeBar } from '../../../../../lib/i18n/ds-parts'
import { useTypedForm } from '../../../../../lib/typed-cell/use-typed-form'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { AnswerLine, PartFailed, PartReading, Quiet, Section } from '../../../../../lib/record-sections/Kit'
import type { StyleView } from '../../api'
import type { RangeValue } from '../../forms'
import { mayEditSizes, rangeEffect, sizesFrozenFor } from '../../model'
import type { StyleRecordActions, StyleRecordViewModel } from '../record-model'
import { howToOf, ridersOf, sizesAnswerOf } from '../product-model'
import { useProductWords } from '../product-words'
import { PrepacksSection } from '../prepacks/view/PrepacksSection'
import { ProtectorsSection } from '../protectors/view/ProtectorsSection'
import { SpecSection } from '../spec/view/SpecSection'
import { boldFirst, SizedChips } from './SizedChips'
import { isOneSize } from '@nexus/factory-domain/product/sheet/paper' // owr-s4-f11 (walk W10)
import { LockLine } from './LockLine'
import { sized } from '../../../../../lib/size'

/**
 * SCR-041 Sizes & measurements — owb-pd4 step 4.4 (design § 5r, prototype prod.js prodSizesTab): the tab in the section kit, top to
 * bottom — the answer line · Sizes (made to measure, the range and its base size; a change says first what it does to the SKUs) · Size
 * table (points × sizes in mm, graded from the base: today's Measurement spec — "fill from the base by an increment", a typed value
 * kept, a value of 0 or less refused) · Riders' measurement sheets (a made-to-measure product: one row per open order line, the file,
 * typed, or "Not here yet", linked to the order's Files) · How to measure (one sentence per point, the words the customer reads) ·
 * Protectors (the zones and their level) · Prepacks (kept). A released revision is frozen: no field to type in (each part's own rule);
 * sales reads it all and presses nothing.
 */
export function SizesTab({ style, model, actions }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const riders = model.orders?.status === 'ready' ? ridersOf(model.orders.value.lines) : []
  const showRiders = model.orders !== undefined && (style.mtmAllowed || riders.length > 0)
  return (
    <div className="fw-pt fw-pd-sz">
      <SizesAnswer style={style} model={model} riders={riders} />
      <LockLine style={style} model={model} actions={actions} words="sizes.lock" />
      <SizesSection style={style} model={model} actions={actions} />
      {/* owb-pd5 (step 5.0; pd4s s.2): the size table, how to measure and the protectors read with the product's own right (Sales reads them). */}
      {/* owr-s4-f11 (walk W11; design prod.js:208 `const table = p.mtm ? '' : …`): a made-to-measure product has no size table. */}
      {style.mtmAllowed && style.sizes.length === 0 ? null : <SpecSection spec={model.spec} actions={actions?.spec} />}
      {showRiders ? <RidersSection model={model} actions={actions} /> : null}
      <HowToSection model={model} />
      <ProtectorsSection style={style} model={model} actions={actions?.protectors} />
      <PrepacksSection model={model} actions={actions?.prepacks} />
    </div>
  )
}

/**
 * owb-pd-lm3 (A5, prototype prodSizesTab's answer): "5 sizes, S to XXL. Base L · 7 measurement points." — made to measure: "Made to measure.
 * 7 points come with each order. 2 sheets still wait."
 */
function SizesAnswer({ style, model, riders }: { style: StyleView; model: StyleRecordViewModel; riders: readonly { state: string }[] }) {
  const { t } = useProductWords()
  const part = model.spec?.part
  const points = part?.status === 'ready' ? part.value.points.filter((point) => point.status !== 'ARCHIVED').length : null
  const waiting = riders.filter((row) => row.state === 'MISSING').length
  const pointWords = points === null ? '' : t('sizes.answerLine.points', { count: points })
  return (
    <AnswerLine icon={<Ruler size={16} />} tone="blue">
      {style.sizes.length === 0 && style.mtmAllowed ? (
        <span>
          <b>{t('sizes.answerLine.mtm')}</b> {points === null ? '' : t('sizes.answerLine.withOrder', { count: points })}
          {waiting > 0 ? ` ${t('sizes.answerLine.waiting', { count: waiting })}` : ''}
        </span>
      ) : style.sizes.length === 0 ? (
        <span>
          <b>{t('sizes.answer.none')}</b>
        </span>
      ) : style.sizes.length === 1 && isOneSize(style.sizes[0]!) ? (
        // owr-s4-f11 (walk W10; design prod.js:243 PROD_SIZES.part = ['One size']): a one-size product says "One size." (no "ONE to ONE").
        <span>
          <b>{t('sizes.answer.oneSize')}</b> {pointWords}
        </span>
      ) : (
        <span>
          <b>{t('sizes.answerLine.sizes', { count: style.sizes.length, from: sized(style.sizes[0]!), to: sized(style.sizes[style.sizes.length - 1]!) })}</b>{' '}
          {[style.baseSize ? t('sizes.answerLine.base', { base: sized(style.baseSize) }) : t('sizes.answerLine.noBase'), pointWords].filter(Boolean).join(' · ')}
        </span>
      )}
    </AnswerLine>
  )
}

/** Sizes: made to measure or in sizes, the range and its base size. product.styles.manage, or the designer while the newest revision is a draft. */
function SizesSection({ style, model, actions }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const { t } = useProductWords()
  const tp = useT('products')
  // owr-s4-f10 (W4): frozen once the newest revision is released; the person who keeps the facts applies it anyway, with a reason —
  // owr-s4-eb: the server's answer opens the record's "Do it anyway…" window (the override kit).
  const frozen = sizesFrozenFor(style, model.can)
  const may = mayEditSizes(style, model.can) || frozen
  const base = useMemo<RangeValue>(() => ({ sizeScaleId: style.sizeScale.id, sizes: [...style.sizes], baseSize: style.baseSize }), [style])
  const [saving, setSaving] = useState(false)
  // Read again under an unsaved change: what is picked here stays, the rest follows, and a range somebody else changed is said before it is written over.
  const form = useTypedForm<RangeValue>({
    read: base,
    seed: model.rangeDraft,
    of: style.id,
    named: (field, says) => {
      if (field === 'sizes') return [t('sizes.title'), says.sizes.map(sizeWord)]
      return field === 'baseSize' ? [tp('range.base'), says.baseSize && sizeWord(says.baseSize)] : [tp('range.scale'), model.libraries.scales?.find((entry) => entry.id === says.sizeScaleId)?.name]
    },
    onSave: async (typed) => {
      setSaving(true)
      const done = await actions?.onSaveRange?.(typed)
      setSaving(false)
      return done ?? true
    },
  })
  const draft = form.draft ?? base
  const setDraft = form.setDraft
  const dirty = draft.sizeScaleId !== base.sizeScaleId || draft.baseSize !== base.baseSize || draft.sizes.join(',') !== base.sizes.join(',')
  const effect = rangeEffect(style, draft.sizes)
  const held = draft.sizes.length === 0 ? tp('range.held.empty') : draft.baseSize === null ? tp('range.held.base') : saving ? tp('held.busy') : null
  const save = () => {
    if (held || !dirty) return
    form.save()
  }
  const scale = model.libraries.scales?.find((entry) => entry.id === draft.sizeScaleId) ?? null
  const codes = scale?.codes ?? draft.sizes
  const toggle = (code: string) => {
    const on = draft.sizes.includes(code)
    const sizes = codes.filter((entry) => (entry === code ? !on : draft.sizes.includes(entry)))
    setDraft({ ...draft, sizes, baseSize: draft.baseSize && sizes.includes(draft.baseSize) ? draft.baseSize : null })
  }
  const locked = style.matrix.generated
  const mtm = style.mtmAllowed && style.sizes.length === 0 // owr-s4-f11 (walk W11): made to measure (techpack/facts isMadeToMeasure)
  // owr-s4-f11 (walk W10): a one-size product answers "One size." (sizesAnswerOf), its chips say "One size" (OverviewTab's sizeWord).
  const oneSize = style.sizes.length === 1 && isOneSize(style.sizes[0]!)
  const sizeWord = (code: string) => (isOneSize(code) ? tp('list.oneSize') : sized(code))
  const answer = style.sizes.length > 0 && !oneSize ? t('sizes.answerShort', { from: sized(style.sizes[0]!), to: sized(style.sizes[style.sizes.length - 1]!), base: sized(style.baseSize) ?? '—' }) : t(sizesAnswerOf(style).key, sizesAnswerOf(style).params)
  // owb-pd-lm3 (look match A5, prototype prodSizesTab "Sizes"): How it is sized · Sizes · Base size as chips side by side; the scale the
  // sizes come from stays a choice while the product has no SKUs. A change of the range says first what it does to the SKUs, then Apply.
  return (
    <Section id="pd-sizes-range" icon={<Ruler />} tone="blue" count={style.sizes.length || null} title={t('sizes.title')} answer={boldFirst(may ? answer : `${answer} ${t('sizes.readOnly')}`)} info={<p>{t('sizes.info')}</p>}>
      <div className="fw-pd-szrow">
        <SizedChips style={style} model={model} actions={actions} unsaved={dirty} />
        {/* owr-s4-f11 (walk W11; design prod.js:207 `${p.mtm ? '' : …Sizes…Base size…}`): made to measure shows How it is sized only. */}
        {mtm ? null : (
        <>
        <div className="fw-pd-field">
          <span className="fw-pt-label" id="fw-pd-sizes-l">
            {t('sizes.sizesLabel')}
          </span>
          {/* owr-s4-20c (design prod.js:207: Sizes and Base size are `.mfield .pchip` too, as How it is sized): 34 px, 44 a phone */}
          <span className="fw-pd-chips fw-pd-mchips" role="group" aria-labelledby="fw-pd-sizes-l">
            {codes.length === 0 ? <span className="fw-st-hint">{tp('range.noSizes')}</span> : null}
            {codes.map((code) => (
              <FilterChip key={code} pressed={draft.sizes.includes(code)} disabled={!may} title={may ? undefined : t('sizes.readOnly')} onClick={() => toggle(code)}>
                {sizeWord(code)}
              </FilterChip>
            ))}
            {/* A product that comes in every size of its list: one press, not one for each size. It comes and goes, so it stands behind them: no size moves under the finger. */}
            {may && codes.length > 2 && draft.sizes.length < codes.length ? (
              <Button size="sm" onClick={() => setDraft({ ...draft, sizes: [...codes], baseSize: draft.baseSize ?? codes[Math.floor((codes.length - 1) / 2)]! })}>
                {t('sizes.all')}
              </Button>
            ) : null}
          </span>
        </div>
        {draft.sizes.length > 0 ? (
          <div className="fw-pd-field">
            <span className="fw-pt-label" id="fw-pd-base-l">
              {tp('range.base')}
            </span>
            <span className="fw-pd-chips fw-pd-mchips" role="group" aria-labelledby="fw-pd-base-l">
              {draft.sizes.map((code) => (
                <FilterChip key={code} pressed={draft.baseSize === code} disabled={!may} title={may ? undefined : t('sizes.readOnly')} onClick={() => setDraft({ ...draft, baseSize: code })}>
                  {sizeWord(code)}
                </FilterChip>
              ))}
            </span>
          </div>
        ) : null}
        {may && !locked && model.libraries.scales && model.libraries.scales.length > 1 ? (
          <Field label={tp('range.scale')}>
            <Select size="sm" value={draft.sizeScaleId} onChange={(event) => setDraft({ sizeScaleId: event.target.value, sizes: [], baseSize: null })}>
              {!scale && <option value="">{tp('range.chooseScale')}</option>}
              {model.libraries.scales.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.code} · {entry.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        </>
        )}
      </div>
      {dirty && may && (
        <>
          {(effect.added.length > 0 || effect.removed.length > 0) && (
            <Banner tone={effect.skusOff > 0 ? 'warning' : 'info'} title={tp('range.effectTitle')}>
              <ul className="fw-st-list">
                {effect.added.length > 0 && <li>{tp(style.matrix.generated ? 'range.effectAdd' : 'range.effectAddPlain', { sizes: effect.added.join(', '), count: effect.skusOn })}</li>}
                {effect.removed.length > 0 && <li>{tp(style.matrix.generated ? 'range.effectRemove' : 'range.effectRemovePlain', { sizes: effect.removed.join(', '), count: effect.skusOff })}</li>}
              </ul>
            </Banner>
          )}
          <EditModeBar message={tp('range.unsaved')} count={1} onDiscard={form.discard} onApply={save} applyLabel={tp('range.apply')} applyHeldReason={held} busy={saving} saveShortcut />
        </>
      )}
    </Section>
  )
}

/** Riders' measurement sheets: one row per open made-to-measure order line — the file, typed, or not here yet — linked to the order's Files. */
function RidersSection({ model, actions }: { model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const { t } = useProductWords()
  const part = model.orders
  const rows = part?.status === 'ready' ? ridersOf(part.value.lines) : []
  const waiting = rows.filter((row) => row.state === 'MISSING').length
  return (
    <Section
      id="pd-riders"
      icon={<FileText />}
      tone={waiting > 0 ? 'yellow' : 'emerald'}
      count={rows.length || null}
      title={t('sizes.riders.title')}
      answer={part?.status === 'ready' ? (rows.length === 0 ? t('sizes.riders.none') : waiting > 0 ? t('sizes.riders.waiting', { count: waiting }) : t('sizes.riders.allHere')) : undefined}
      info={<p>{t('sizes.riders.info')}</p>}
    >
      {!part || part.status === 'idle' || part.status === 'loading' ? (
        <PartReading rows={2} />
      ) : part.status === 'error' ? (
        <PartFailed part={t('sizes.riders.title')} problem={part.problem} onRetry={actions?.onRetryOrders} />
      ) : rows.length > 0 ? (
        // owb-pd-lm3 (A5): one row per order line — the order, the customer, Here / Waits, a chevron to its Files (the prototype's rows).
        <ul className="fw-pd-rows">
          {rows.map((row) => {
            const inner = (
              <>
                <span className="fw-pd-rowtext">
                  <span>
                    <b>{row.orderNumber}</b> · {row.customer ?? '—'}
                  </span>
                  <span className="fw-pd-rowsub">{t(`sizes.riders.state.${row.state}`)}</span>
                </span>
                <Pill tone={row.state === 'MISSING' ? 'warning' : 'success'}>{t(row.state === 'MISSING' ? 'sizes.riders.waits' : 'sizes.riders.here')}</Pill>
                {model.ordersOpen ? <ChevronRight size={16} aria-hidden /> : null}
              </>
            )
            return (
              <li key={row.lineId}>
                {model.ordersOpen ? (
                  <Link className="fw-pd-row" href={`${model.prefix}/sales/orders/${encodeURIComponent(row.orderId)}?tab=files`}>
                    {inner}
                  </Link>
                ) : (
                  <span className="fw-pd-row">{inner}</span>
                )}
              </li>
            )
          })}
        </ul>
      ) : null}
    </Section>
  )
}

/** How to measure: one plain sentence per point of the size table (the point's own words; the customer reads the same). */
function HowToSection({ model }: { model: StyleRecordViewModel }) {
  const { t } = useProductWords()
  const locale = useLocale()
  const part = model.spec?.part
  const rows = part?.status === 'ready' ? howToOf(part.value.points, locale) : []
  return (
    <Section id="pd-howto" icon={<CircleHelp />} tone="blue" count={rows.length || null} title={t('sizes.howTo.title')} answer={part?.status === 'ready' && rows.length === 0 ? t('sizes.howTo.none') : undefined} info={<p>{t('sizes.howTo.info')}</p>}>
      {!part || part.status === 'idle' || part.status === 'loading' ? (
        <PartReading rows={2} />
      ) : part.status === 'error' ? (
        <Quiet>{t('sizes.howTo.failed')}</Quiet>
      ) : rows.length > 0 ? (
        // owb-pd-lm3 (A5): two columns, "1. Chest" over its sentence, as the prototype's howgrid.
        <div className="fw-pd-howgrid">
          {rows.map((row, index) => (
            <div key={row.code} className="fw-pd-howrow">
              <b>
                {index + 1}. {row.name}
              </b>
              <span>{row.text ?? t('sizes.howTo.noWords')}</span>
            </div>
          ))}
        </div>
      ) : null}
    </Section>
  )
}

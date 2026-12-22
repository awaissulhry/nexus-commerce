'use client'

/**
 * The draft's missing unit weights (easy send, slice 8): one field for all the SKUs that have none, filled with Amazon's
 * number when it has one, the size beside it (never needed). Nothing is saved here: "Get Amazon's price" saves what is
 * shown on the products first, and says so before the press.
 */
import { Banner, Field } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'

import { WEIGHT_COPY, fieldText, typeWeight, weightNotes, type TypedFacts, type TypedKey, type WeightField } from './unitWeightModel'
import s from './sendQuantities.module.css'

export interface SendUnitWeightParts {
  fields: readonly WeightField[]
  typed: TypedFacts
  onTyped: (next: TypedFacts) => void
  /** One field a SKU, on request. */
  onSplit: () => void
  /** Why this person cannot save a weight; null = they can. */
  blocked: string | null
  /** The Amazon listing is being asked now. */
  asking: boolean
}

const SIDES = ['lengthCm', 'widthCm', 'heightCm'] as const

export function SendUnitWeight({ parts, disabled }: { parts: SendUnitWeightParts; disabled: boolean }) {
  const { fields, typed, onTyped, blocked, asking } = parts
  if (fields.length === 0) return null
  const count = fields.reduce((sum, f) => sum + f.skus.length, 0)
  const title = `${count} ${count === 1 ? 'SKU has' : 'SKUs have'} no unit weight in Nexus`
  if (blocked) {
    const stored = fields.filter((f) => f.unclear).map((f) => `${f.skus.join(', ')}: ${f.unclear}`)
    return <Banner tone="danger" title={title}>{[WEIGHT_COPY.text, `${blocked}.`, ...(stored.length ? [`${WEIGHT_COPY.stored(stored.join(' · '))}.`] : [])].join(' ')}</Banner>
  }
  const input = (f: WeightField, key: TypedKey) => (
    <Input inputMode="decimal" autoComplete="off" disabled={disabled} suffix={key === 'kg' ? 'kg' : 'cm'} value={fieldText(f, typed, key)}
      onFocus={(e) => e.currentTarget.select()} onChange={(e) => onTyped(typeWeight(typed, f, key, e.currentTarget.value))} />
  )
  return (
    <section className={s.weights} aria-label={WEIGHT_COPY.title}>
      <div className={s.options}>
        <h4 className={s.h4}>{title}</h4>
        {fields.some((f) => f.skus.length > 1) && <Button size="sm" variant="quiet" heldReason={disabled ? 'Working…' : null} onClick={parts.onSplit}>{WEIGHT_COPY.split}</Button>}
      </div>
      <p className={s.note}>{WEIGHT_COPY.text}</p>
      {fields.map((f) => {
        const notes = weightNotes(f, typed, asking)
        return (
          <div key={f.id} className={s.weight}>
            <Field label={f.label} hint={notes.weight ?? undefined} error={notes.error ?? undefined}>{input(f, 'kg')}</Field>
            <div className={s.sides}>
              {SIDES.map((side) => <Field key={side} label={WEIGHT_COPY.sides[side]}>{input(f, side)}</Field>)}
              <p className={s.note}>{notes.size}</p>
            </div>
          </div>
        )
      })}
    </section>
  )
}

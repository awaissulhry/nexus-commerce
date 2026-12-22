'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, Select } from '@nexus/ui/primitives'
import type { LeatherFacts } from '@nexus/factory-domain/product/materials/contracts'
import { useT } from '../../../../../lib/i18n/provider'
import type { ItemKind, Uom } from '../../model'
import '../quick.css'
import { codeOf, NO_FACTS, NO_LEATHER, THING_KINDS, thingHeld, unitsOfKind, withKind, type NewThing as Thing } from '../model'
import { LeatherPicks } from './LeatherPicks'

/**
 * "Not in the list yet": the material a search did not find, made here in three answers, in the place of the empty list (no second window);
 * leather asks its four facts in the same place. The name is what was searched. View only: `onMake` makes it and answers a key when it did
 * not; `facts` = what the library's leathers are, asked for (`onLeather`) once leather is said.
 */
export function NewThing({ start, may, facts, onLeather, onMake }: { readonly start: string; readonly may: boolean; readonly facts: LeatherFacts | null; readonly onLeather?: (() => void) | undefined; readonly onMake: (thing: Thing) => Promise<string | null> }) {
  const t = useT('products')
  const [thing, setThing] = useState<Thing>({ name: start.trim(), kind: null, uom: null })
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  if (!may) return <p className="fw-st-hint">{t('bom.new.mayNot')}</p>
  const held = thingHeld(thing, busy)
  const make = async () => {
    if (held) return
    setBusy(true)
    setProblem(null)
    const failed = await onMake(thing)
    setBusy(false)
    setProblem(failed)
  }
  return (
    <section className="fw-mq" aria-label={t('bom.new.title')}>
      <b>{t('bom.new.title')}</b>
      {problem ? <Banner tone="danger" title={t(problem)} /> : null}
      <Field label={t('bom.new.name')} hint={thing.name.trim() ? t('bom.new.code', { code: codeOf(thing.name) }) : undefined}>
        <Input
          value={thing.name}
          maxLength={200}
          onChange={(event) => setThing({ ...thing, name: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            void make()
          }}
        />
      </Field>
      <div className="fw-st-form-grid">
        <Field label={t('bom.new.kind')}>
          <Select
            value={thing.kind ?? ''}
            onChange={(event) => {
              if (event.target.value === 'LEATHER') onLeather?.()
              setThing(withKind(thing, event.target.value as ItemKind))
            }}
          >
            <option value="" disabled>
              {t('bom.new.choose')}
            </option>
            {THING_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`kind.${kind}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('bom.new.unit')}>
          <Select value={thing.uom ?? ''} disabled={!thing.kind} onChange={(event) => setThing({ ...thing, uom: event.target.value as Uom })}>
            {thing.kind ? null : <option value="">{t('bom.new.unitAfter')}</option>}
            {unitsOfKind(thing.kind).map((uom) => (
              <option key={uom} value={uom}>
                {t(`uom.${uom}`)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {thing.kind === 'LEATHER' ? <LeatherPicks answers={thing.leather ?? NO_LEATHER} facts={facts ?? NO_FACTS} onAnswers={(leather) => setThing({ ...thing, leather })} /> : null}
      <p className="fw-st-hint">{t('bom.new.later')}</p>
      <div className="fw-mq-act">
        <Button variant="primary" heldReason={held ? t(held) : null} onClick={() => void make()}>
          <Plus size={14} aria-hidden /> {t('bom.new.make')}
        </Button>
        {held && thing.kind && !busy ? <span className="fw-st-hint">{t(held)}</span> : null}
      </div>
    </section>
  )
}
